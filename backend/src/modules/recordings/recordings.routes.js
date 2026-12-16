import { Router } from 'express';
import { z } from 'zod';
import {
  ACCESS_POLICY,
  JOB_TYPE,
  RECORDING_STATUS,
} from '../../constants/index.js';
import { isEgressS3Configured, isCloudinaryConfigured } from '../../config/env.js';
import {
  Meeting,
  MeetingInvitation,
  MeetingParticipant,
  Recording,
} from '../../database/models/index.js';
import { optionalAuth, requireAuth, requireMeetingAccess } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { getSignedAuthenticatedUrl } from '../../services/cloudinaryService.js';
import { enqueueJob } from '../../services/jobQueueService.js';
import {
  getWebhookReceiver,
  startLiveKitRoomRecording,
  stopLiveKitEgress,
} from '../../services/livekitService.js';
import { logMeetingAudit } from '../../services/auditService.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { emitToMeeting } from '../../socket/emitter.js';

const startRecordingSchema = z.object({
  mode: z.enum(['video', 'audio_only']).default('video'),
  accessPolicy: z.enum(['host_only', 'participants', 'invited']).default('host_only'),
  retentionDays: z.number().int().min(1).max(365).default(30),
  preferClientCapture: z.boolean().optional(),
});

const clientCompleteSchema = z.object({
  recordingId: z.string().min(1),
  cloudinaryPublicId: z.string().min(1),
  sizeBytes: z.number().int().positive(),
  durationSec: z.number().nonnegative().default(0),
  format: z.string().default('webm'),
});

const router = Router({ mergeParams: true });

router.get(
  '/',
  optionalAuth,
  requireMeetingAccess(),
  asyncHandler(async (req, res) => {
    const recordings = await Recording.find({ meetingId: req.meeting._id }).sort({ createdAt: -1 });
    res.json({
      ok: true,
      data: {
        recordings,
        capabilities: {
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

    const { mode, accessPolicy, retentionDays, preferClientCapture } = req.body;
    const useServerEgress = !preferClientCapture && isEgressS3Configured();
    const expiresAt = new Date(Date.now() + retentionDays * 24 * 60 * 60 * 1000);

    const rec = await Recording.create({
      meetingId: req.meeting._id,
      startedByUserId: req.user?._id || req.meeting.hostId,
      title: `${req.meeting.title} (${new Date().toISOString().slice(0, 10)})`,
      mode,
      source: useServerEgress ? 'livekit_egress' : 'client_capture',
      status: RECORDING_STATUS.RECORDING,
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
        rec.errorMessage = err.message;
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
      startedBy: req.participant?.displayName || req.user?.name || 'Host',
    });

    await logMeetingAudit({
      meetingId: req.meeting._id,
      actorIdentity: req.participant?.participantIdentity || `user:${req.user?._id}`,
      actorName: req.participant?.displayName || req.user?.name || 'Host',
      action: 'recording.started',
      metadata: { mode, source: rec.source },
    });

    res.status(201).json({ ok: true, data: { recording: rec } });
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
    const { recordingId, cloudinaryPublicId, sizeBytes, durationSec, format } = req.body;
    const rec = await Recording.findOne({ _id: recordingId, meetingId: req.meeting._id });
    if (!rec) throw ApiError.notFound('Recording not found');

    rec.cloudinaryPublicId = cloudinaryPublicId;
    rec.resourceType = 'video';
    rec.deliveryType = 'authenticated';
    rec.sizeBytes = sizeBytes;
    rec.durationSec = durationSec;
    rec.format = format;
    rec.status = RECORDING_STATUS.READY;
    await rec.save();

    req.meeting.recordingState = 'idle';
    req.meeting.activeRecordingId = null;
    await req.meeting.save();

    emitToMeeting(req.meeting.meetingCode, 'recording:status_changed', {
      recordingState: 'idle',
      recording: rec,
    });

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
  '/:id/download',
  requireAuth,
  asyncHandler(async (req, res) => {
    const rec = await Recording.findById(req.params.id);
    if (!rec) throw ApiError.notFound('Recording not found');
    if (rec.status !== RECORDING_STATUS.READY) {
      throw ApiError.badRequest('Recording is not ready yet');
    }

    const meeting = await Meeting.findById(rec.meetingId);
    if (!meeting) throw ApiError.notFound('Meeting not found');

    const isHost =
      String(meeting.hostId) === String(req.user._id) ||
      meeting.coHostIds.some((id) => String(id) === String(req.user._id));

    if (!isHost) {
      if (rec.accessPolicy === 'host_only') {
        throw ApiError.forbidden('This recording is restricted to the meeting host');
      }
      if (rec.accessPolicy === 'participants') {
        const participated = await MeetingParticipant.exists({
          meetingId: meeting._id,
          userId: req.user._id,
        });
        if (!participated) throw ApiError.forbidden('Only meeting participants can access this recording');
      }
      if (rec.accessPolicy === 'invited') {
        const invited = await MeetingInvitation.exists({
          meetingId: meeting._id,
          email: req.user.email,
        });
        if (!invited) throw ApiError.forbidden('Only invited attendees can access this recording');
      }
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
      return res.json({ ok: true, data: { url, expiresInSec: 900 } });
    }

    throw ApiError.serviceUnavailable(
      'Recording file is stored in S3 Egress; configure Cloudinary ingestion or direct S3 presigning to retrieve it.'
    );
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
          rec.errorMessage = event.egressInfo.error;
          await rec.save();
        } else {
          rec.sizeBytes = Number(fileRes?.size || 0);
          rec.durationSec = Math.round(Number(fileRes?.duration || 0) / 1e9);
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
