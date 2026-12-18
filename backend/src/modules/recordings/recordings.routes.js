import jwt from 'jsonwebtoken';
import { Router } from 'express';
import { z } from 'zod';
import {
  JOB_TYPE,
  RECORDING_STATUS,
} from '../../constants/index.js';
import {
  env,
  isCloudinaryConfigured,
  isEgressS3Configured,
  isGoogleDriveConfigured,
} from '../../config/env.js';
import {
  Meeting,
  MeetingInvitation,
  MeetingParticipant,
  Recording,
  User,
} from '../../database/models/index.js';
import { optionalAuth, requireAuth, requireMeetingAccess } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import {
  deleteCloudinaryAsset,
  getSignedAuthenticatedUrl,
} from '../../services/cloudinaryService.js';
import { buildRecordingReadyEmail } from '../../services/emailService.js';
import {
  createDriveResumableSession,
  deleteDriveFile,
  getSafeDriveSummary,
  openDriveFileDownloadStream,
  renameDriveFile,
  verifyDriveUploadedFile,
} from '../../services/googleDriveService.js';
import { enqueueJob } from '../../services/jobQueueService.js';
import {
  getWebhookReceiver,
  startLiveKitRoomRecording,
  stopLiveKitEgress,
} from '../../services/livekitService.js';
import { createNotification } from '../../services/notificationService.js';
import { logMeetingAudit } from '../../services/auditService.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { emitToMeeting } from '../../socket/emitter.js';

const startRecordingSchema = z.object({
  mode: z.enum(['video', 'audio_only']).default('video'),
  accessPolicy: z.enum(['host_only', 'participants', 'invited']).default('host_only'),
  retentionDays: z.number().int().min(1).max(365).default(30),
  destination: z.enum(['google_drive', 'app_storage']),
  folderId: z.string().trim().max(200).optional(),
  folderName: z.string().trim().max(160).optional(),
  preferClientCapture: z.boolean().optional(),
});

const driveUploadSessionSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().min(3).max(120).default('video/webm'),
});

const clientCompleteSchema = z.object({
  recordingId: z.string().min(1),
  cloudinaryPublicId: z.string().optional().default(''),
  driveFileId: z.string().optional().default(''),
  sizeBytes: z.number().int().positive(),
  durationSec: z.number().nonnegative().default(0),
  format: z.string().default('webm'),
});

const clientFailedSchema = z.object({
  recordingId: z.string().min(1),
  errorMessage: z.string().trim().min(1).max(500),
  actionRequired: z.boolean().optional().default(false),
});

const renameRecordingSchema = z.object({
  title: z.string().trim().min(1).max(160),
});

function signRecordingPlayToken(userId, recordingId) {
  return jwt.sign(
    { sub: String(userId), recId: String(recordingId), type: 'recording_play' },
    env.jwt.accessSecret,
    { expiresIn: '15m' }
  );
}

function verifyRecordingPlayToken(token, recordingId) {
  const payload = jwt.verify(token, env.jwt.accessSecret);
  if (payload.type !== 'recording_play' || String(payload.recId) !== String(recordingId)) {
    throw new Error('Invalid playback token');
  }
  return payload.sub;
}

async function authorizeRecordingAccess(rec, userId, { ownerOnly = false } = {}) {
  const meeting = await Meeting.findById(rec.meetingId);
  if (!meeting) throw ApiError.notFound('Meeting not found');

  const user = await User.findById(userId);
  if (!user || !user.isActive) throw ApiError.unauthorized('Account inactive');

  const isOwner = String(rec.startedByUserId) === String(userId);
  const isHost =
    String(meeting.hostId) === String(userId) ||
    meeting.coHostIds.some((id) => String(id) === String(userId));

  if (ownerOnly && !isOwner && !isHost) {
    throw ApiError.forbidden('Only the recording owner or meeting host can perform this action');
  }

  if (!isOwner && !isHost) {
    if (rec.accessPolicy === 'host_only') {
      throw ApiError.forbidden('This recording is restricted to the meeting host');
    }
    if (rec.accessPolicy === 'participants') {
      const participated = await MeetingParticipant.exists({
        meetingId: meeting._id,
        userId: user._id,
      });
      if (!participated) {
        throw ApiError.forbidden('Only meeting participants can access this recording');
      }
    }
    if (rec.accessPolicy === 'invited') {
      const invited = await MeetingInvitation.exists({
        meetingId: meeting._id,
        email: user.email,
      });
      if (!invited) {
        throw ApiError.forbidden('Only invited attendees can access this recording');
      }
    }
  }

  return { meeting, user, isOwner, isHost };
}

function buildApiAbsoluteBase(req) {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = req.headers['x-forwarded-host'] || req.get('host');
  return `${proto}://${host}/api/v1`;
}

async function notifyRecordingReady({ rec, meeting, userId }) {
  const user = await User.findById(userId);
  if (!user) return;
  await createNotification({
    userId: user._id,
    type: 'recording_ready',
    title: 'Meeting recording is ready',
    body:
      rec.destination === 'google_drive'
        ? `${rec.title || meeting?.title || 'Recording'} saved to Google Drive.`
        : `${rec.title || meeting?.title || 'Recording'} finished processing.`,
    link: '/recordings',
    dedupeKey: `rec-ready:${rec._id}`,
  }).catch(() => {});

  if (user.preferences?.notifications?.emailEnabled !== false) {
    const emailContent = buildRecordingReadyEmail({
      name: user.name,
      meetingTitle: meeting?.title || 'Meridian Meeting',
      recordingTitle: rec.title,
      destination: rec.destination,
      recordingsUrl: `${env.frontendUrl}/recordings`,
      driveLink: rec.driveWebViewLink,
    });
    await enqueueJob({
      type: JOB_TYPE.SEND_EMAIL,
      payload: { to: user.email, ...emailContent },
      idempotencyKey: `rec-ready-email:${rec._id}`,
    }).catch(() => {});
  }
}

const router = Router({ mergeParams: true });

router.get(
  '/',
  optionalAuth,
  requireMeetingAccess(),
  asyncHandler(async (req, res) => {
    const recordings = await Recording.find({ meetingId: req.meeting._id }).sort({ createdAt: -1 });
    const driveUser = req.user || (await User.findById(req.meeting.hostId));
    const driveSummary = getSafeDriveSummary(driveUser);
    const appStorageAvailable = isCloudinaryConfigured() || isEgressS3Configured();

    res.json({
      ok: true,
      data: {
        recordings,
        capabilities: {
          googleDriveConfigured: isGoogleDriveConfigured(),
          driveConnected: driveSummary.connected,
          driveEmail: driveSummary.email,
          driveStatus: driveSummary.status,
          driveLastError: driveSummary.lastError,
          selectedFolderId: driveSummary.selectedFolderId,
          selectedFolderName: driveSummary.selectedFolderName,
          defaultDestination: driveSummary.defaultDestination,
          appStorageAvailable,
          serverEgressAvailable: isEgressS3Configured(),
          cloudinaryConfigured: isCloudinaryConfigured(),
        },
      },
    });
  })
);

router.post(
  '/start',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  validate(startRecordingSchema),
  asyncHandler(async (req, res) => {
    if (req.meeting.recordingState === 'recording' || req.meeting.recordingState === 'paused') {
      throw ApiError.conflict('A recording is already active in this meeting');
    }

    const {
      mode,
      accessPolicy,
      retentionDays,
      destination,
      folderId,
      folderName,
      preferClientCapture,
    } = req.body;

    const ownerUser = req.user || (await User.findById(req.meeting.hostId));
    if (!ownerUser) throw ApiError.unauthorized('Host account required to start recording');

    const driveSummary = getSafeDriveSummary(ownerUser);
    const appStorageAvailable = isCloudinaryConfigured() || isEgressS3Configured();

    let resolvedFolderId = '';
    let resolvedFolderName = '';
    let driveAccountEmail = '';

    if (destination === 'google_drive') {
      if (!driveSummary.configured) {
        throw ApiError.serviceUnavailable(
          'Google Drive OAuth is not configured on this server. Choose Application Storage or contact the owner.',
          'GOOGLE_DRIVE_UNCONFIGURED'
        );
      }
      if (!driveSummary.connected) {
        throw ApiError.badRequest(
          driveSummary.status === 'revoked'
            ? 'Google Drive authorization expired or was revoked. Reconnect Google Drive or pick another destination.'
            : 'Google Drive is not connected. Connect your Google account or pick another destination.',
          'GOOGLE_DRIVE_NOT_CONNECTED'
        );
      }
      resolvedFolderId = folderId || driveSummary.selectedFolderId || 'root';
      resolvedFolderName = folderName || driveSummary.selectedFolderName || 'My Drive';
      driveAccountEmail = driveSummary.email;
    } else if (destination === 'app_storage') {
      if (!appStorageAvailable) {
        throw ApiError.serviceUnavailable(
          'Application recording storage is not configured on this server. Connect Google Drive instead.',
          'APP_STORAGE_UNAVAILABLE'
        );
      }
    }

    const useServerEgress = !preferClientCapture && isEgressS3Configured();
    const expiresAt = new Date(Date.now() + retentionDays * 24 * 60 * 60 * 1000);

    const rec = await Recording.create({
      meetingId: req.meeting._id,
      startedByUserId: ownerUser._id,
      title: `${req.meeting.title} (${new Date().toISOString().slice(0, 10)})`,
      mode,
      source: useServerEgress ? 'livekit_egress' : 'client_capture',
      status: RECORDING_STATUS.RECORDING,
      processingStatus: RECORDING_STATUS.RECORDING,
      destination,
      destinationFolderId: resolvedFolderId,
      destinationFolderName: resolvedFolderName,
      driveAccountEmail,
      uploadStatus: 'pending',
      uploadProgress: 0,
      accessPolicy,
      retentionDays,
      expiresAt,
      consentAcknowledgedIdentities: req.participant
        ? [req.participant.participantIdentity]
        : [],
    });

    if (useServerEgress) {
      try {
        const egress = await startLiveKitRoomRecording({
          roomName: req.meeting.livekitRoomName,
          meetingCode: req.meeting.meetingCode,
          recordingId: String(rec._id),
          audioOnly: mode === 'audio_only',
        });
        rec.egressId = egress.egressId;
        rec.s3Bucket = egress.s3Bucket;
        rec.s3Key = egress.s3Key;
        rec.format = egress.format;
        await rec.save();
      } catch (err) {
        rec.status = RECORDING_STATUS.FAILED;
        rec.processingStatus = RECORDING_STATUS.FAILED;
        rec.uploadStatus = 'failed';
        rec.errorMessage = err.message;
        rec.uploadError = err.message;
        await rec.save();
        throw err;
      }
    }

    req.meeting.recordingState = 'recording';
    req.meeting.activeRecordingId = rec._id;
    await req.meeting.save();

    emitToMeeting(req.meeting.meetingCode, 'recording:status_changed', {
      recordingState: 'recording',
      recording: rec,
      startedBy: req.participant?.displayName || ownerUser.name || 'Host',
    });

    await logMeetingAudit({
      meetingId: req.meeting._id,
      actorIdentity: req.participant?.participantIdentity || `user:${ownerUser._id}`,
      actorName: req.participant?.displayName || ownerUser.name || 'Host',
      action: 'recording.started',
      metadata: { mode, source: rec.source, destination },
    });

    res.status(201).json({ ok: true, data: { recording: rec } });
  })
);

router.post(
  '/:recordingId/drive-upload-session',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  validate(driveUploadSessionSchema),
  asyncHandler(async (req, res) => {
    const rec = await Recording.findOne({
      _id: req.params.recordingId,
      meetingId: req.meeting._id,
    });
    if (!rec) throw ApiError.notFound('Recording not found');
    if (rec.destination !== 'google_drive') {
      throw ApiError.badRequest('Recording destination is not Google Drive');
    }

    rec.uploadStatus = 'uploading';
    rec.uploadAttempts = (rec.uploadAttempts || 0) + 1;
    rec.uploadError = '';
    await rec.save();

    const session = await createDriveResumableSession({
      userId: rec.startedByUserId,
      fileName: req.body.fileName,
      mimeType: req.body.mimeType,
      folderId: rec.destinationFolderId,
      origin: req.headers.origin || '',
    });

    res.json({ ok: true, data: session });
  })
);

router.post(
  '/pause',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  asyncHandler(async (req, res) => {
    const rec = await Recording.findById(req.meeting.activeRecordingId);
    if (!rec || rec.status !== RECORDING_STATUS.RECORDING) {
      throw ApiError.badRequest('No active recording to pause');
    }
    if (rec.source === 'livekit_egress') {
      throw ApiError.badRequest(
        'LiveKit server composite egress does not support pausing mid-stream; stop recording instead.'
      );
    }

    rec.status = RECORDING_STATUS.PAUSED;
    rec.processingStatus = RECORDING_STATUS.PAUSED;
    rec.pausedAt = new Date();
    await rec.save();

    req.meeting.recordingState = 'paused';
    await req.meeting.save();

    emitToMeeting(req.meeting.meetingCode, 'recording:status_changed', {
      recordingState: 'paused',
      recording: rec,
    });

    res.json({ ok: true, data: { recording: rec } });
  })
);

router.post(
  '/resume',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  asyncHandler(async (req, res) => {
    const rec = await Recording.findById(req.meeting.activeRecordingId);
    if (!rec || rec.status !== RECORDING_STATUS.PAUSED) {
      throw ApiError.badRequest('Recording is not paused');
    }

    rec.status = RECORDING_STATUS.RECORDING;
    rec.processingStatus = RECORDING_STATUS.RECORDING;
    rec.pausedAt = null;
    await rec.save();

    req.meeting.recordingState = 'recording';
    await req.meeting.save();

    emitToMeeting(req.meeting.meetingCode, 'recording:status_changed', {
      recordingState: 'recording',
      recording: rec,
    });

    res.json({ ok: true, data: { recording: rec } });
  })
);

router.post(
  '/stop',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  asyncHandler(async (req, res) => {
    const rec = await Recording.findById(req.meeting.activeRecordingId);
    if (!rec) throw ApiError.badRequest('No active recording found');

    if (rec.source === 'livekit_egress' && rec.egressId) {
      await stopLiveKitEgress(rec.egressId);
    }

    rec.status = RECORDING_STATUS.PROCESSING;
    rec.processingStatus = RECORDING_STATUS.PROCESSING;
    rec.endedAt = new Date();
    await rec.save();

    req.meeting.recordingState = 'processing';
    req.meeting.activeRecordingId = null;
    await req.meeting.save();

    emitToMeeting(req.meeting.meetingCode, 'recording:status_changed', {
      recordingState: 'processing',
      recording: rec,
    });

    res.json({ ok: true, data: { recording: rec } });
  })
);

router.post(
  '/client-complete',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  validate(clientCompleteSchema),
  asyncHandler(async (req, res) => {
    const { recordingId, cloudinaryPublicId, driveFileId, sizeBytes, durationSec, format } = req.body;
    const rec = await Recording.findOne({ _id: recordingId, meetingId: req.meeting._id });
    if (!rec) throw ApiError.notFound('Recording not found');

    if (rec.destination === 'google_drive') {
      if (!driveFileId) {
        throw ApiError.badRequest('Google Drive file ID is required to complete Drive upload');
      }
      const verified = await verifyDriveUploadedFile({
        userId: rec.startedByUserId,
        fileId: driveFileId,
      });
      rec.driveFileId = verified.id;
      rec.driveWebViewLink = verified.webViewLink;
      rec.sizeBytes = verified.sizeBytes || sizeBytes;
    } else {
      if (!cloudinaryPublicId) {
        throw ApiError.badRequest('Cloudinary publicId is required for app storage recording');
      }
      rec.cloudinaryPublicId = cloudinaryPublicId;
      rec.resourceType = 'video';
      rec.deliveryType = 'authenticated';
      rec.sizeBytes = sizeBytes;
    }

    rec.durationSec = durationSec;
    rec.format = format;
    rec.processingStatus = RECORDING_STATUS.READY;
    rec.uploadStatus = 'completed';
    rec.uploadProgress = 100;
    rec.uploadError = '';
    rec.status = RECORDING_STATUS.READY;
    await rec.save();

    req.meeting.recordingState = 'idle';
    req.meeting.activeRecordingId = null;
    await req.meeting.save();

    emitToMeeting(req.meeting.meetingCode, 'recording:status_changed', {
      recordingState: 'idle',
      recording: rec,
    });

    await notifyRecordingReady({
      rec,
      meeting: req.meeting,
      userId: rec.startedByUserId,
    });

    res.json({ ok: true, data: { recording: rec } });
  })
);

router.post(
  '/client-upload-failed',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  validate(clientFailedSchema),
  asyncHandler(async (req, res) => {
    const { recordingId, errorMessage, actionRequired } = req.body;
    const rec = await Recording.findOne({ _id: recordingId, meetingId: req.meeting._id });
    if (!rec) throw ApiError.notFound('Recording not found');

    rec.processingStatus = RECORDING_STATUS.READY;
    rec.uploadStatus = actionRequired ? 'action_required' : 'failed';
    rec.uploadError = errorMessage;
    rec.status = RECORDING_STATUS.FAILED;
    await rec.save();

    req.meeting.recordingState = 'idle';
    req.meeting.activeRecordingId = null;
    await req.meeting.save();

    emitToMeeting(req.meeting.meetingCode, 'recording:status_changed', {
      recordingState: 'idle',
      recording: rec,
    });

    await createNotification({
      userId: rec.startedByUserId,
      type: 'upload_failed',
      title: 'Recording upload failed',
      body: errorMessage,
      link: '/recordings',
      dedupeKey: `rec-upload-fail:${rec._id}:${rec.uploadAttempts}`,
    }).catch(() => {});

    res.json({ ok: true, data: { recording: rec } });
  })
);

router.post(
  '/consent',
  optionalAuth,
  requireMeetingAccess(),
  asyncHandler(async (req, res) => {
    const rec = await Recording.findById(req.meeting.activeRecordingId);
    if (rec && req.participant) {
      await Recording.updateOne(
        { _id: rec._id },
        { $addToSet: { consentAcknowledgedIdentities: req.participant.participantIdentity } }
      );
    }
    res.json({ ok: true, data: { acknowledged: true } });
  })
);

export const recordingDownloadRouter = Router();

recordingDownloadRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const destination = String(req.query.destination || 'all');

    const [hostedMeetings, participantRecords, invitedMeetings] = await Promise.all([
      Meeting.find({
        $or: [{ hostId: req.user._id }, { coHostIds: req.user._id }],
      }).select('_id'),
      MeetingParticipant.find({ userId: req.user._id }).select('meetingId'),
      MeetingInvitation.find({ email: req.user.email }).select('meetingId'),
    ]);

    const hostedSet = new Set(hostedMeetings.map((m) => String(m._id)));
    const participantMeetingIds = participantRecords.map((p) => p.meetingId);
    const invitedMeetingIds = invitedMeetings.map((i) => i.meetingId);

    const filter = {
      $or: [
        { startedByUserId: req.user._id },
        { meetingId: { $in: [...hostedSet] } },
        { meetingId: { $in: participantMeetingIds }, accessPolicy: 'participants' },
        { meetingId: { $in: invitedMeetingIds }, accessPolicy: 'invited' },
      ],
      ...(destination === 'google_drive' || destination === 'app_storage'
        ? { destination }
        : {}),
    };

    const rawRecordings = await Recording.find(filter)
      .populate('meetingId', 'title meetingCode startedAt')
      .populate('startedByUserId', 'name email')
      .sort({ createdAt: -1 })
      .limit(100);

    const recordings = rawRecordings
      .filter((r) => {
        if (!q) return true;
        const hay = `${r.title} ${r.meetingId?.title || ''} ${r.meetingId?.meetingCode || ''}`.toLowerCase();
        return hay.includes(q);
      })
      .map((r) => {
        const obj = r.toObject();
        return {
          ...obj,
          meetingTitle: r.meetingId?.title || 'Meeting',
          meetingCode: r.meetingId?.meetingCode || '',
          meetingDate: r.meetingId?.startedAt || r.startedAt || r.createdAt,
          ownerName: r.startedByUserId?.name || 'Host',
          ownerEmail: r.startedByUserId?.email || '',
          canManage:
            String(r.startedByUserId?._id || r.startedByUserId) === String(req.user._id) ||
            hostedSet.has(String(r.meetingId?._id || r.meetingId)),
        };
      });

    res.json({ ok: true, data: { recordings } });
  })
);

recordingDownloadRouter.get(
  '/:id/download',
  requireAuth,
  asyncHandler(async (req, res) => {
    const rec = await Recording.findById(req.params.id);
    if (!rec) throw ApiError.notFound('Recording not found');

    await authorizeRecordingAccess(rec, req.user._id);

    if (rec.destination === 'google_drive') {
      if (!rec.driveFileId || rec.uploadStatus !== 'completed') {
        throw ApiError.badRequest(
          rec.uploadError || 'Google Drive upload is not completed yet'
        );
      }
      const playToken = signRecordingPlayToken(req.user._id, rec._id);
      const base = buildApiAbsoluteBase(req);
      const downloadFlag = req.query.download === '1' ? '&download=1' : '';
      const streamUrl = `${base}/recordings/${rec._id}/stream?playToken=${encodeURIComponent(
        playToken
      )}${downloadFlag}`;

      return res.json({
        ok: true,
        data: {
          url: streamUrl,
          streamUrl,
          driveWebViewLink: rec.driveWebViewLink,
          destination: 'google_drive',
          expiresInSec: 900,
        },
      });
    }

    if (rec.status !== RECORDING_STATUS.READY) {
      throw ApiError.badRequest('Recording is not ready yet');
    }

    if (rec.cloudinaryPublicId) {
      const url = getSignedAuthenticatedUrl({
        publicId: rec.cloudinaryPublicId,
        resourceType: rec.resourceType || 'video',
        deliveryType: rec.deliveryType || 'authenticated',
        format: rec.format,
        expiresInSec: 900,
        attachment: req.query.download === '1',
      });
      return res.json({
        ok: true,
        data: { url, destination: 'app_storage', expiresInSec: 900 },
      });
    }

    throw ApiError.serviceUnavailable('Recording file is unavailable');
  })
);

recordingDownloadRouter.get(
  '/:id/stream',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const rec = await Recording.findById(req.params.id);
    if (!rec) throw ApiError.notFound('Recording not found');

    let userId = req.user?._id;
    if (!userId && typeof req.query.playToken === 'string' && req.query.playToken) {
      try {
        userId = verifyRecordingPlayToken(req.query.playToken, rec._id);
      } catch {
        throw ApiError.unauthorized('Playback link expired. Request a new link.');
      }
    }
    if (!userId) {
      throw ApiError.unauthorized('Authentication required to stream recording');
    }

    await authorizeRecordingAccess(rec, userId);

    if (rec.destination === 'google_drive') {
      if (!rec.driveFileId) {
        throw ApiError.badRequest('Recording has not been uploaded to Google Drive');
      }
      const streamInfo = await openDriveFileDownloadStream({
        userId: rec.startedByUserId,
        fileId: rec.driveFileId,
        rangeHeader: req.headers.range || '',
      });

      res.status(streamInfo.status === 206 ? 206 : 200);
      res.setHeader('Content-Type', streamInfo.contentType || 'video/webm');
      res.setHeader('Accept-Ranges', 'bytes');
      if (streamInfo.contentLength) res.setHeader('Content-Length', streamInfo.contentLength);
      if (streamInfo.contentRange) res.setHeader('Content-Range', streamInfo.contentRange);
      if (req.query.download === '1') {
        const safeName = `${(rec.title || 'recording').replace(/[^a-zA-Z0-9._-]+/g, '_')}.${rec.format || 'webm'}`;
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      }

      streamInfo.bodyStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      return streamInfo.bodyStream.pipe(res);
    }

    if (rec.cloudinaryPublicId) {
      const signed = getSignedAuthenticatedUrl({
        publicId: rec.cloudinaryPublicId,
        resourceType: rec.resourceType || 'video',
        deliveryType: rec.deliveryType || 'authenticated',
        format: rec.format,
        expiresInSec: 900,
        attachment: req.query.download === '1',
      });
      return res.redirect(signed);
    }

    throw ApiError.notFound('Recording media not found');
  })
);

recordingDownloadRouter.patch(
  '/:id',
  requireAuth,
  validate(renameRecordingSchema),
  asyncHandler(async (req, res) => {
    const rec = await Recording.findById(req.params.id);
    if (!rec) throw ApiError.notFound('Recording not found');

    await authorizeRecordingAccess(rec, req.user._id, { ownerOnly: true });

    rec.title = req.body.title;
    await rec.save();

    if (rec.destination === 'google_drive' && rec.driveFileId) {
      await renameDriveFile({
        userId: rec.startedByUserId,
        fileId: rec.driveFileId,
        newName: `${req.body.title}.${rec.format || 'mp4'}`,
      }).catch(() => {});
    }

    res.json({ ok: true, data: { recording: rec } });
  })
);

recordingDownloadRouter.post(
  '/:id/retry-upload',
  requireAuth,
  asyncHandler(async (req, res) => {
    const rec = await Recording.findById(req.params.id).select('+sourceFileUrl');
    if (!rec) throw ApiError.notFound('Recording not found');

    await authorizeRecordingAccess(rec, req.user._id, { ownerOnly: true });

    if (rec.uploadStatus === 'completed') {
      return res.json({ ok: true, data: { recording: rec, message: 'Already uploaded' } });
    }

    if (rec.destination === 'google_drive') {
      const owner = await User.findById(rec.startedByUserId);
      const summary = getSafeDriveSummary(owner);
      if (!summary.connected) {
        throw ApiError.badRequest(
          'Google Drive is disconnected or revoked. Reconnect Google Drive in Settings first.',
          'GOOGLE_DRIVE_NOT_CONNECTED'
        );
      }
    }

    if (!rec.sourceFileUrl) {
      throw ApiError.badRequest(
        'No server source recording is cached for automatic retry (browser recordings require re-recording if interrupted).',
        'NO_SOURCE_FOR_RETRY'
      );
    }

    rec.uploadStatus = 'pending';
    rec.uploadError = '';
    rec.status = RECORDING_STATUS.PROCESSING;
    await rec.save();

    await enqueueJob({
      type: JOB_TYPE.PROCESS_RECORDING,
      payload: { recordingId: String(rec._id), location: rec.sourceFileUrl },
      idempotencyKey: `process-rec-retry:${rec._id}:${Date.now()}`,
    });

    res.json({ ok: true, data: { recording: rec, queued: true } });
  })
);

recordingDownloadRouter.delete(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const rec = await Recording.findById(req.params.id);
    if (!rec) throw ApiError.notFound('Recording not found');

    await authorizeRecordingAccess(rec, req.user._id, { ownerOnly: true });

    if (rec.destination === 'google_drive' && rec.driveFileId) {
      await deleteDriveFile({
        userId: rec.startedByUserId,
        fileId: rec.driveFileId,
      }).catch(() => {});
    }
    if (rec.cloudinaryPublicId) {
      await deleteCloudinaryAsset({
        publicId: rec.cloudinaryPublicId,
        resourceType: rec.resourceType || 'video',
        deliveryType: rec.deliveryType || 'authenticated',
      }).catch(() => {});
    }

    await rec.deleteOne();
    res.json({ ok: true, data: { deleted: true } });
  })
);

export async function handleLiveKitWebhook(req, res) {
  const receiver = getWebhookReceiver();
  if (!receiver) return res.status(503).send('LiveKit not configured');

  try {
    const event = await receiver.receive(req.body.toString('utf8'), req.headers.authorization);
    if (event.event === 'egress_ended' && event.egressInfo?.egressId) {
      const rec = await Recording.findOne({ egressId: event.egressInfo.egressId });
      if (rec) {
        const fileRes = event.egressInfo.fileResults?.[0];
        if (event.egressInfo.error) {
          rec.status = RECORDING_STATUS.FAILED;
          rec.processingStatus = RECORDING_STATUS.FAILED;
          rec.uploadStatus = 'failed';
          rec.errorMessage = event.egressInfo.error;
          rec.uploadError = event.egressInfo.error;
          await rec.save();

          await createNotification({
            userId: rec.startedByUserId,
            type: 'upload_failed',
            title: 'Meeting recording failed',
            body: event.egressInfo.error,
            link: '/recordings',
            dedupeKey: `egress-fail:${rec._id}`,
          }).catch(() => {});
        } else {
          rec.processingStatus = RECORDING_STATUS.READY;
          rec.sizeBytes = Number(fileRes?.size || 0);
          rec.durationSec = Math.round(Number(fileRes?.duration || 0) / 1e9);
          rec.sourceFileUrl = fileRes?.location || '';
          rec.uploadStatus = 'pending';
          await rec.save();

          await enqueueJob({
            type: JOB_TYPE.PROCESS_RECORDING,
            payload: { recordingId: String(rec._id), location: fileRes?.location || '' },
            idempotencyKey: `process-rec:${rec._id}`,
          });
        }

        const meeting = await Meeting.findById(rec.meetingId);
        if (meeting) {
          meeting.recordingState = 'idle';
          meeting.activeRecordingId = null;
          await meeting.save();
          emitToMeeting(meeting.meetingCode, 'recording:status_changed', {
            recordingState: 'idle',
            recording: rec,
          });
        }
      }
    }
    return res.status(200).json({ received: true });
  } catch (err) {
    return res.status(401).json({ error: err.message });
  }
}

export default router;
