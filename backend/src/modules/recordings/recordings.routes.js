import jwt from 'jsonwebtoken';
import { Router } from 'express';
import { EgressStatus } from 'livekit-server-sdk';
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
import { logger } from '../../config/logger.js';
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
import {
  buildRecordingReadyEmail,
} from '../../services/emailService.js';
import { handleLiveKitPresenceEvent } from '../../services/presenceService.js';
import {
  createDriveResumableSession,
  deleteDriveFile,
  findDriveFileByRecordingId,
  getSafeDriveSummary,
  getUserDriveStatus,
  openDriveFileDownloadStream,
  renameDriveFile,
  verifyDriveUploadedFile,
} from '../../services/googleDriveService.js';
import { enqueueJob } from '../../services/jobQueueService.js';
import {
  getEgressInfo,
  getWebhookReceiver,
  startLiveKitRoomRecording,
  stopLiveKitEgress,
} from '../../services/livekitService.js';
import { createNotification } from '../../services/notificationService.js';
import { getRawStoragePolicy } from '../../services/storage/storageConfigService.js';
import { getPlatformEmergencyPolicy } from '../../services/owner/securityService.js';
import {
  deleteRecordingFromStorageProvider,
  getCloudProviderImpl,
  getUserAllStorageOverview,
} from '../../services/storage/storageService.js';
import { grantRecordingSupportConsent } from '../../services/supportModeService.js';
import { logMeetingAudit } from '../../services/auditService.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { emitToMeeting } from '../../socket/emitter.js';

const startRecordingSchema = z.object({
  mode: z.enum(['video', 'audio_only']).default('video'),
  accessPolicy: z.enum(['host_only', 'participants', 'invited']).default('host_only'),
  retentionDays: z.number().int().min(1).max(365).default(30),
  destination: z.enum(['google_drive', 'onedrive', 'dropbox', 'app_storage']),
  folderId: z.string().trim().max(200).optional(),
  folderName: z.string().trim().max(160).optional(),
  preferClientCapture: z.boolean().optional(),
});

const driveUploadSessionSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().min(3).max(120).default('video/webm'),
  sizeBytes: z.number().int().nonnegative().optional().default(0),
});

const clientCompleteSchema = z.object({
  recordingId: z.string().min(1),
  cloudinaryPublicId: z.string().optional().default(''),
  driveFileId: z.string().optional().default(''),
  uploadedViaSession: z.boolean().optional().default(false),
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

  const recOwnerId = rec.ownerId || rec.startedByUserId;
  const isOwner = String(recOwnerId) === String(userId);
  const isHost =
    String(meeting.hostId) === String(userId) ||
    meeting.coHostIds.some((id) => String(id) === String(userId));

  // Strict Section 3 rule: Only the recording owner can manage (rename, delete, retry upload) their Drive/recording asset
  if (ownerOnly && !isOwner) {
    throw ApiError.forbidden('Only the recording owner can perform this action');
  }

  if (!isOwner) {
    if (rec.accessPolicy === 'host_only') {
      throw ApiError.forbidden('This recording is private to its owner');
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

function sanitizeRecordingForCaller(rec, callerUserId) {
  const obj = typeof rec.toObject === 'function' ? rec.toObject() : { ...rec };
  const ownerId = String(obj.ownerId || obj.startedByUserId || '');
  const isOwner = Boolean(callerUserId) && ownerId === String(callerUserId);
  if (!isOwner) {
    delete obj.driveAccountEmail;
    delete obj.destinationFolderName;
    delete obj.destinationFolderId;
    delete obj.googleDriveFolderId;
    delete obj.googleDriveConnectionId;
    delete obj.uploadError;
    delete obj.errorDetails;
  }
  return obj;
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

const TERMINAL_EGRESS_STATUSES = new Set([
  EgressStatus.EGRESS_COMPLETE,
  EgressStatus.EGRESS_FAILED,
  EgressStatus.EGRESS_ABORTED,
  EgressStatus.EGRESS_LIMIT_REACHED,
  'EGRESS_COMPLETE',
  'EGRESS_FAILED',
  'EGRESS_ABORTED',
  'EGRESS_LIMIT_REACHED',
]);

export async function processEgressEndedInfo(egressInfo) {
  if (!egressInfo?.egressId) return null;

  const existing = await Recording.findOne({ egressId: egressInfo.egressId });
  if (!existing) return null;

  const claimed = await Recording.findOneAndUpdate(
    { _id: existing._id, webhookProcessedAt: null },
    {
      $set: {
        webhookProcessedAt: new Date(),
        egressStatus: String(egressInfo.status ?? ''),
      },
    },
    { new: true }
  );
  if (!claimed) {
    logger.debug({ egressId: egressInfo.egressId, recordingId: String(existing._id) }, 'Duplicate egress_ended ignored');
    return existing;
  }

  const fileRes = egressInfo.fileResults?.[0];
  const isFailureStatus =
    Boolean(egressInfo.error) ||
    egressInfo.status === EgressStatus.EGRESS_FAILED ||
    egressInfo.status === EgressStatus.EGRESS_ABORTED ||
    egressInfo.status === EgressStatus.EGRESS_LIMIT_REACHED;

  if (isFailureStatus) {
    claimed.status = RECORDING_STATUS.FAILED;
    claimed.processingStatus = RECORDING_STATUS.FAILED;
    claimed.uploadStatus = 'failed';
    claimed.errorMessage = egressInfo.error || 'LiveKit Egress did not complete successfully';
    claimed.uploadError = claimed.errorMessage;
    await claimed.save();

    await createNotification({
      userId: claimed.ownerId || claimed.startedByUserId,
      type: 'upload_failed',
      title: 'Meeting recording failed',
      body: claimed.errorMessage,
      link: '/recordings',
      dedupeKey: `egress-fail:${claimed._id}`,
    }).catch(() => {});
  } else {
    claimed.processingStatus = RECORDING_STATUS.READY;
    claimed.sizeBytes = Number(fileRes?.size || 0);
    claimed.durationSec = Math.round(Number(fileRes?.duration || 0) / 1e9);
    claimed.sourceFileUrl = fileRes?.location || '';
    if (claimed.uploadStatus === 'pending' || !claimed.uploadStatus) {
      claimed.uploadStatus = 'pending';
    }
    await claimed.save();

    await enqueueJob({
      type: JOB_TYPE.PROCESS_RECORDING,
      payload: { recordingId: String(claimed._id), location: fileRes?.location || '' },
      idempotencyKey: `process-rec:${claimed._id}`,
    });
  }

  logger.info(
    {
      recordingId: String(claimed._id),
      meetingId: String(claimed.meetingId),
      egressId: claimed.egressId,
      failed: isFailureStatus,
      destination: claimed.destination,
    },
    'Processed LiveKit Egress completion'
  );

  const meeting = await Meeting.findById(claimed.meetingId);
  if (
    meeting &&
    (!meeting.activeRecordingId || String(meeting.activeRecordingId) === String(claimed._id))
  ) {
    meeting.recordingState = 'idle';
    meeting.activeRecordingId = null;
    await meeting.save();
    emitToMeeting(meeting.meetingCode, 'recording:status_changed', {
      recordingState: 'idle',
      recording: sanitizeRecordingForCaller(claimed, null),
    });
  }
  return claimed;
}

export async function reconcileActiveRecording(meeting) {
  if (!meeting) return meeting;

  // Recover abandoned 'starting' locks (> 45s old with no activeRecordingId)
  if (
    meeting.recordingState === 'starting' &&
    !meeting.activeRecordingId &&
    meeting.updatedAt &&
    Date.now() - new Date(meeting.updatedAt).getTime() > 45_000
  ) {
    await Meeting.updateOne(
      { _id: meeting._id, recordingState: 'starting', activeRecordingId: null },
      { $set: { recordingState: 'idle' } }
    );
    meeting.recordingState = 'idle';
    return meeting;
  }

  if (meeting.activeRecordingId) {
    const rec = await Recording.findById(meeting.activeRecordingId);
    if (!rec) {
      meeting.recordingState = 'idle';
      meeting.activeRecordingId = null;
      await meeting.save();
      return meeting;
    }

    if (rec.source === 'livekit_egress' && rec.egressId) {
      const egressInfo = await getEgressInfo(rec.egressId);
      if (egressInfo && TERMINAL_EGRESS_STATUSES.has(egressInfo.status)) {
        await processEgressEndedInfo(egressInfo);
        const refreshed = await Meeting.findById(meeting._id);
        if (refreshed) {
          meeting.recordingState = refreshed.recordingState;
          meeting.activeRecordingId = refreshed.activeRecordingId;
        }
      }
    }
  }
  return meeting;
}

const router = Router({ mergeParams: true });

router.get(
  '/',
  optionalAuth,
  requireMeetingAccess(),
  asyncHandler(async (req, res) => {
    await reconcileActiveRecording(req.meeting);
    const rawRecordings = await Recording.find({ meetingId: req.meeting._id }).sort({ createdAt: -1 });
    const recordings = rawRecordings.map((r) => sanitizeRecordingForCaller(r, req.user?._id));

    // Never fall back to meeting.hostId for another caller's personal storage status
    const [driveSummary, allStorage, policy] = await Promise.all([
      req.user
        ? getUserDriveStatus(req.user._id).then((r) => r.summary)
        : Promise.resolve(getSafeDriveSummary(null, null)),
      req.user ? getUserAllStorageOverview(req.user._id) : Promise.resolve(null),
      getRawStoragePolicy(),
    ]);
    const appStorageAvailable = isCloudinaryConfigured() || isEgressS3Configured();
    const isPrimaryHost =
      Boolean(req.user) && String(req.meeting.hostId) === String(req.user._id);
    const allowCohostRecording = req.meeting.recordingPolicy?.mode === 'host_and_cohosts';
    const canStartRecording = Boolean(
      policy.allowMeetingRecording &&
        policy.allowPersistentRecordingStorage &&
        req.user &&
        (isPrimaryHost || (req.isModerator && allowCohostRecording))
    );

    res.json({
      ok: true,
      data: {
        recordings,
        capabilities: {
          allowMeetingRecording: policy.allowMeetingRecording,
          allowPersistentRecordingStorage: policy.allowPersistentRecordingStorage,
          retentionEnabled: policy.retentionEnabled,
          retentionDays: policy.retentionDays,
          googleDriveConfigured: isGoogleDriveConfigured(),
          driveConnected: driveSummary.connected,
          driveEmail: driveSummary.email,
          driveStatus: driveSummary.status,
          driveLastError: driveSummary.lastError,
          selectedFolderId: driveSummary.selectedFolderId,
          selectedFolderName: driveSummary.selectedFolderName,
          defaultDestination: allStorage?.defaultDestination || driveSummary.defaultDestination,
          cloudProviders: allStorage?.providers || {},
          appStorageAvailable,
          serverEgressAvailable: isEgressS3Configured(),
          cloudinaryConfigured: isCloudinaryConfigured(),
          isPrimaryHost,
          recordingPolicyMode: req.meeting.recordingPolicy?.mode || 'host_only',
          canStartRecording,
          recordingOwnerName: req.user?.name || '',
          recordingOwnerEmail: req.user?.email || '',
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
    if (!req.user) {
      throw ApiError.unauthorized(
        'Sign in with your personal account to authorize and start a recording.',
        'AUTH_REQUIRED'
      );
    }

    const [policy, emergencyPolicy] = await Promise.all([
      getRawStoragePolicy(),
      getPlatformEmergencyPolicy(),
    ]);
    if (!policy.allowMeetingRecording || emergencyPolicy.featureFlags?.recordingEnabled === false) {
      throw ApiError.forbidden(
        'Meeting recording is currently disabled by administrator policy.',
        'RECORDING_DISABLED_BY_POLICY'
      );
    }
    if (req.meeting.recordingPolicy?.mode === 'disabled') {
      throw ApiError.forbidden(
        'Recording has been disabled for this meeting by platform or host policy.',
        'RECORDING_DISABLED'
      );
    }
    if (!policy.allowPersistentRecordingStorage) {
      throw ApiError.forbidden(
        'Persistent recording storage is currently disabled by administrator policy. No new stored recordings can be created.',
        'RECORDING_STORAGE_DISABLED'
      );
    }

    const isPrimaryHost = String(req.meeting.hostId) === String(req.user._id);
    if (!isPrimaryHost && req.meeting.recordingPolicy?.mode !== 'host_and_cohosts') {
      throw ApiError.forbidden(
        'Only the primary meeting host can start recording under the current meeting policy.',
        'HOST_RECORDING_ONLY'
      );
    }

    await reconcileActiveRecording(req.meeting);

    const lockedMeeting = await Meeting.findOneAndUpdate(
      { _id: req.meeting._id, recordingState: 'idle' },
      { $set: { recordingState: 'starting' } },
      { new: true }
    );

    if (!lockedMeeting) {
      const latestMeeting = await Meeting.findById(req.meeting._id);
      const existingRec = latestMeeting?.activeRecordingId
        ? await Recording.findById(latestMeeting.activeRecordingId)
        : await Recording.findOne({
            meetingId: req.meeting._id,
            status: { $in: [RECORDING_STATUS.STARTING, RECORDING_STATUS.RECORDING, RECORDING_STATUS.PAUSED] },
          }).sort({ createdAt: -1 });

      if (existingRec) {
        return res.status(200).json({
          ok: true,
          data: {
            recording: sanitizeRecordingForCaller(existingRec, req.user._id),
            alreadyActive: true,
          },
        });
      }
      throw ApiError.conflict('A recording is already starting or active in this meeting');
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

    let rec = null;
    try {
      // Strict per-user ownership: always use the authenticated starter's own Drive connection
      const ownerUser = req.user;
      const { connection: driveConn, summary: driveSummary } = await getUserDriveStatus(ownerUser._id);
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
              ? 'Your Google Drive authorization expired or was revoked. Reconnect your Google account or pick another destination.'
              : 'Google Drive is not connected for your account. Connect your Google account first.',
            'GOOGLE_DRIVE_NOT_CONNECTED'
          );
        }
        resolvedFolderId = folderId || driveSummary.selectedFolderId || 'root';
        resolvedFolderName = folderName || driveSummary.selectedFolderName || 'My Drive';
        driveAccountEmail = driveSummary.email;
      } else if (destination === 'onedrive' || destination === 'dropbox') {
        const impl = getCloudProviderImpl(destination);
        const st = await impl.getStatus(ownerUser._id);
        if (!st.enabledByAdmin) {
          throw ApiError.forbidden(
            `${destination} storage is disabled by administrator policy.`,
            'PROVIDER_DISABLED'
          );
        }
        if (!st.connected) {
          throw ApiError.badRequest(
            `${destination} is not connected for your account. Connect it in Settings first.`,
            'CLOUD_PROVIDER_NOT_CONNECTED'
          );
        }
        resolvedFolderId = folderId || st.selectedFolderId || '';
        resolvedFolderName = folderName || st.selectedFolderName || destination;
        driveAccountEmail = st.accountEmail || '';
      } else if (destination === 'app_storage') {
        if (!appStorageAvailable) {
          throw ApiError.serviceUnavailable(
            'Application recording storage is not configured on this server. Connect your personal cloud drive instead.',
            'APP_STORAGE_UNAVAILABLE'
          );
        }
      }

      const useServerEgress = !preferClientCapture && isEgressS3Configured();
      const effectiveRetentionDays = policy.retentionEnabled
        ? Math.min(retentionDays, policy.retentionDays || 30)
        : retentionDays;
      const expiresAt = policy.retentionEnabled
        ? new Date(Date.now() + effectiveRetentionDays * 24 * 60 * 60 * 1000)
        : null;

      rec = await Recording.create({
        meetingId: req.meeting._id,
        ownerId: ownerUser._id,
        startedByUserId: ownerUser._id,
        createdBy: ownerUser._id,
        title: `${req.meeting.title} (${new Date().toISOString().slice(0, 10)})`,
        mode,
        source: useServerEgress ? 'livekit_egress' : 'client_capture',
        status: RECORDING_STATUS.STARTING,
        processingStatus: RECORDING_STATUS.REQUESTED,
        destination,
        storageProvider: destination,
        googleDriveConnectionId: destination === 'google_drive' ? driveConn?._id || null : null,
        destinationFolderId: resolvedFolderId,
        googleDriveFolderId: resolvedFolderId,
        destinationFolderName: resolvedFolderName,
        driveAccountEmail,
        cloudAccountEmail: driveAccountEmail,
        uploadStatus: 'pending',
        uploadProgress: 0,
        accessPolicy,
        retentionDays: effectiveRetentionDays,
        requestedAt: new Date(),
        expiresAt,
        consentAcknowledgedIdentities: req.participant
          ? [req.participant.participantIdentity]
          : [],
      });

      if (useServerEgress) {
        const egress = await startLiveKitRoomRecording({
          roomName: req.meeting.livekitRoomName,
          meetingCode: req.meeting.meetingCode,
          recordingId: String(rec._id),
          audioOnly: mode === 'audio_only',
        });
        rec.egressId = egress.egressId;
        rec.egressStatus = 'EGRESS_ACTIVE';
        rec.s3Bucket = egress.s3Bucket;
        rec.s3Key = egress.s3Key;
        rec.format = egress.format;
      }

      rec.status = RECORDING_STATUS.RECORDING;
      rec.processingStatus = RECORDING_STATUS.RECORDING;
      rec.startedAt = new Date();
      await rec.save();

      lockedMeeting.recordingState = 'recording';
      lockedMeeting.activeRecordingId = rec._id;
      await lockedMeeting.save();

      logger.info(
        {
          recordingId: String(rec._id),
          meetingId: String(req.meeting._id),
          egressId: rec.egressId || '',
          source: rec.source,
          destination: rec.destination,
        },
        'Recording started'
      );

      emitToMeeting(req.meeting.meetingCode, 'recording:status_changed', {
        recordingState: 'recording',
        recording: sanitizeRecordingForCaller(rec, null),
        startedBy: req.participant?.displayName || ownerUser.name || 'Host',
      });

      await logMeetingAudit({
        meetingId: req.meeting._id,
        actorIdentity: req.participant?.participantIdentity || `user:${ownerUser._id}`,
        actorName: req.participant?.displayName || ownerUser.name || 'Host',
        action: 'recording.started',
        metadata: { mode, source: rec.source, destination },
      });

      res.status(201).json({
        ok: true,
        data: {
          recording: rec,
          branding: policy.recordingBranding,
        },
      });
    } catch (err) {
      if (rec) {
        rec.status = RECORDING_STATUS.FAILED;
        rec.processingStatus = RECORDING_STATUS.FAILED;
        rec.uploadStatus = 'failed';
        rec.errorMessage = err.message;
        rec.uploadError = err.message;
        rec.errorDetails = err.message;
        await rec.save().catch(() => {});
      }
      await Meeting.updateOne(
        { _id: req.meeting._id, recordingState: 'starting' },
        { $set: { recordingState: 'idle', activeRecordingId: null } }
      ).catch(() => {});
      throw err;
    }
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

    const recOwnerId = String(rec.ownerId || rec.startedByUserId);
    if (!req.user || recOwnerId !== String(req.user._id)) {
      throw ApiError.forbidden(
        'Only the recording owner can authorize a Google Drive upload session'
      );
    }
    if (rec.destination !== 'google_drive') {
      throw ApiError.badRequest('Recording destination is not Google Drive');
    }

    rec.uploadStatus = 'uploading';
    rec.uploadAttempts = (rec.uploadAttempts || 0) + 1;
    rec.uploadError = '';
    rec.errorDetails = '';
    await rec.save();

    const session = await createDriveResumableSession({
      userId: recOwnerId,
      recordingId: String(rec._id),
      fileName: req.body.fileName,
      mimeType: req.body.mimeType,
      folderId: rec.destinationFolderId,
      sizeBytes: req.body.sizeBytes,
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
      try {
        await stopLiveKitEgress(rec.egressId);
      } catch (stopErr) {
        const info = await getEgressInfo(rec.egressId);
        if (info && TERMINAL_EGRESS_STATUSES.has(info.status)) {
          await processEgressEndedInfo(info);
          const refreshed = await Recording.findById(rec._id);
          return res.json({ ok: true, data: { recording: refreshed || rec } });
        }
        throw stopErr;
      }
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
    const {
      recordingId,
      cloudinaryPublicId,
      driveFileId,
      uploadedViaSession,
      sizeBytes,
      durationSec,
      format,
    } = req.body;
    const rec = await Recording.findOne({ _id: recordingId, meetingId: req.meeting._id });
    if (!rec) throw ApiError.notFound('Recording not found');

    const recOwnerId = String(rec.ownerId || rec.startedByUserId);
    if (!req.user || recOwnerId !== String(req.user._id)) {
      throw ApiError.forbidden('Only the recording owner can finalize this upload');
    }

    if (rec.destination === 'google_drive') {
      if (!driveFileId && !uploadedViaSession) {
        throw ApiError.badRequest('Google Drive file ID is required to complete Drive upload');
      }
      const verified = driveFileId
        ? await verifyDriveUploadedFile({
            userId: recOwnerId,
            fileId: driveFileId,
          })
        : await findDriveFileByRecordingId({
            userId: recOwnerId,
            recordingId: String(rec._id),
          });
      rec.driveFileId = verified.id;
      rec.googleDriveFileId = verified.id;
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
    rec.errorDetails = '';
    rec.uploadedAt = new Date();
    rec.status = RECORDING_STATUS.READY;
    await rec.save();

    req.meeting.recordingState = 'idle';
    req.meeting.activeRecordingId = null;
    await req.meeting.save();

    emitToMeeting(req.meeting.meetingCode, 'recording:status_changed', {
      recordingState: 'idle',
      recording: sanitizeRecordingForCaller(rec, null),
    });

    await notifyRecordingReady({
      rec,
      meeting: req.meeting,
      userId: recOwnerId,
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

    const recOwnerId = String(rec.ownerId || rec.startedByUserId);
    if (!req.user || recOwnerId !== String(req.user._id)) {
      throw ApiError.forbidden('Only the recording owner can update upload failure state');
    }

    rec.processingStatus = RECORDING_STATUS.READY;
    rec.uploadStatus = actionRequired ? 'action_required' : 'failed';
    rec.uploadError = errorMessage;
    rec.errorDetails = errorMessage;
    rec.status = RECORDING_STATUS.FAILED;
    await rec.save();

    req.meeting.recordingState = 'idle';
    req.meeting.activeRecordingId = null;
    await req.meeting.save();

    emitToMeeting(req.meeting.meetingCode, 'recording:status_changed', {
      recordingState: 'idle',
      recording: sanitizeRecordingForCaller(rec, null),
    });

    await createNotification({
      userId: recOwnerId,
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

    // Strict ownership isolation: Recording dashboard exposes ONLY recordings owned by req.user
    const filter = {
      $or: [{ ownerId: req.user._id }, { startedByUserId: req.user._id }],
      ...(destination !== 'all' && ['google_drive', 'onedrive', 'dropbox', 'app_storage'].includes(destination)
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
          ownerName: r.startedByUserId?.name || req.user.name || 'Owner',
          ownerEmail: r.startedByUserId?.email || req.user.email || '',
          canManage: true,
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

    const { isOwner } = await authorizeRecordingAccess(rec, req.user._id);

    if (rec.destination === 'onedrive' || rec.destination === 'dropbox') {
      if (!rec.cloudFileId || rec.uploadStatus !== 'completed') {
        throw ApiError.badRequest(
          isOwner
            ? rec.uploadError || `${rec.destination} upload is not completed yet`
            : 'Recording upload is not completed yet'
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
          ...(isOwner ? { driveWebViewLink: rec.cloudWebUrl || rec.driveWebViewLink } : {}),
          destination: rec.destination,
          expiresInSec: 900,
        },
      });
    }

    if (rec.destination === 'google_drive') {
      if (!rec.driveFileId || rec.uploadStatus !== 'completed') {
        throw ApiError.badRequest(
          isOwner
            ? rec.uploadError || 'Google Drive upload is not completed yet'
            : 'Recording upload is not completed yet'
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
          ...(isOwner ? { driveWebViewLink: rec.driveWebViewLink } : {}),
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

    if (rec.destination === 'onedrive' || rec.destination === 'dropbox') {
      if (!rec.cloudFileId) {
        throw ApiError.badRequest(`Recording has not been uploaded to ${rec.destination}`);
      }
      const impl = getCloudProviderImpl(rec.destination);
      const bodyStream = await impl.openDownloadStream(
        rec.ownerId || rec.startedByUserId,
        rec.cloudFileId
      );
      res.status(200);
      res.setHeader('Content-Type', rec.mode === 'audio_only' ? 'audio/mp4' : 'video/mp4');
      if (req.query.download === '1') {
        const safeName = `${(rec.title || 'recording').replace(/[^a-zA-Z0-9._-]+/g, '_')}.${rec.format || 'mp4'}`;
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      }
      bodyStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      return bodyStream.pipe(res);
    }

    if (rec.destination === 'google_drive') {
      if (!rec.driveFileId) {
        throw ApiError.badRequest('Recording has not been uploaded to Google Drive');
      }
      const streamInfo = await openDriveFileDownloadStream({
        userId: rec.ownerId || rec.startedByUserId,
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
    rec.fileName = `${req.body.title}.${rec.format || 'mp4'}`;
    await rec.save();

    if (rec.destination === 'google_drive' && rec.driveFileId) {
      await renameDriveFile({
        userId: rec.ownerId || rec.startedByUserId,
        fileId: rec.driveFileId,
        newName: rec.fileName,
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

    const recOwnerId = rec.ownerId || rec.startedByUserId;
    if (rec.destination === 'onedrive' || rec.destination === 'dropbox') {
      const impl = getCloudProviderImpl(rec.destination);
      const st = await impl.getStatus(recOwnerId);
      if (!st.connected) {
        throw ApiError.badRequest(
          `Your ${rec.destination} account is disconnected or revoked. Reconnect it in Settings first.`,
          'CLOUD_PROVIDER_NOT_CONNECTED'
        );
      }
      rec.cloudAccountEmail = st.accountEmail || rec.cloudAccountEmail;
    }

    if (rec.destination === 'google_drive') {
      const { summary } = await getUserDriveStatus(recOwnerId);
      if (!summary.connected) {
        throw ApiError.badRequest(
          'Your Google Drive is disconnected or revoked. Reconnect Google Drive in Settings first.',
          'GOOGLE_DRIVE_NOT_CONNECTED'
        );
      }
      if (summary.connectionId) {
        rec.googleDriveConnectionId = summary.connectionId;
        rec.driveAccountEmail = summary.email;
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
    rec.errorDetails = '';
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

recordingDownloadRouter.post(
  '/:id/support-consent',
  requireAuth,
  asyncHandler(async (req, res) => {
    const session = await grantRecordingSupportConsent({
      recordingId: req.params.id,
      supportAdminEmail: req.body?.supportAdminEmail || '',
      reason: req.body?.reason || 'Owner granted troubleshooting playback consent',
      durationMinutes: req.body?.durationMinutes || 30,
      ownerUser: req.user,
      ipAddress: req.ip || '',
    });
    res.status(201).json({ ok: true, data: { supportSession: session } });
  })
);

recordingDownloadRouter.delete(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const rec = await Recording.findById(req.params.id);
    if (!rec) throw ApiError.notFound('Recording not found');

    await authorizeRecordingAccess(rec, req.user._id, { ownerOnly: true });

    await deleteRecordingFromStorageProvider(rec).catch(() => {});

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
      await processEgressEndedInfo(event.egressInfo);
    } else if (
      ['participant_joined', 'participant_left', 'room_finished', 'track_published', 'track_unpublished'].includes(
        event.event
      )
    ) {
      await handleLiveKitPresenceEvent(event);
    }
    return res.status(200).json({ received: true });
  } catch (err) {
    return res.status(401).json({ error: err.message });
  }
}

export default router;
