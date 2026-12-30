import { EgressStatus } from 'livekit-server-sdk';
import {
  JOB_STATUS,
  JOB_TYPE,
  MEETING_STATUS,
  RECORDING_STATUS,
} from '../constants/index.js';
import { env, isCloudinaryConfigured } from '../config/env.js';
import { logger } from '../config/logger.js';
import { BackgroundJob, Meeting, Recording, User } from '../database/models/index.js';
import { emitToMeeting } from '../socket/emitter.js';
import { logMeetingAudit } from './auditService.js';
import { uploadRemoteFileToCloudinary } from './cloudinaryService.js';
import {
  buildRecordingReadyEmail,
  buildRecordingUploadFailedEmail,
} from './emailService.js';
import {
  findDriveFileByRecordingId,
  getUserDriveStatus,
  streamRemoteUrlToGoogleDrive,
} from './googleDriveService.js';
import { enqueueJob, WORKER_ID } from './jobQueueService.js';
import {
  getEgressInfo,
  listActiveEgress,
  stopLiveKitEgress,
} from './livekitService.js';
import { createNotification } from './notificationService.js';
import { applyMeridianRecordingBranding } from './recordingProcessorService.js';
import { getRawStoragePolicy } from './storage/storageConfigService.js';
import { getCloudProviderImpl } from './storage/storageService.js';

export const TERMINAL_EGRESS_STATUSES = new Set([
  EgressStatus.EGRESS_COMPLETE,
  EgressStatus.EGRESS_FAILED,
  EgressStatus.EGRESS_ABORTED,
  EgressStatus.EGRESS_LIMIT_REACHED,
  'EGRESS_COMPLETE',
  'EGRESS_FAILED',
  'EGRESS_ABORTED',
  'EGRESS_LIMIT_REACHED',
]);

export const ACTIVE_RECORDING_STATUSES = [
  RECORDING_STATUS.REQUESTED,
  RECORDING_STATUS.STARTING,
  RECORDING_STATUS.RECORDING,
  RECORDING_STATUS.IN_PROGRESS,
  RECORDING_STATUS.PAUSED,
  RECORDING_STATUS.STOP_REQUESTED,
  RECORDING_STATUS.STOPPING,
];

function sanitizeRecordingForBroadcast(rec) {
  const obj = typeof rec.toObject === 'function' ? rec.toObject() : { ...rec };
  delete obj.driveAccountEmail;
  delete obj.destinationFolderName;
  delete obj.destinationFolderId;
  delete obj.googleDriveFolderId;
  delete obj.googleDriveConnectionId;
  delete obj.sourceFileUrl;
  delete obj.s3Bucket;
  delete obj.s3Key;
  delete obj.uploadError;
  delete obj.errorDetails;
  return obj;
}

export async function notifyRecordingOwnerReady({ rec, meeting, userId }) {
  const ownerId = userId || rec.ownerId || rec.startedByUserId;
  if (!ownerId) return;
  const user = await User.findById(ownerId);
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

/**
 * Idempotent processor for LiveKit Egress terminal events (from webhook, REST stop, or reconciliation).
 */
export async function processEgressEndedInfo(egressInfo) {
  if (!egressInfo?.egressId) return null;

  const existing = await Recording.findOne({ egressId: egressInfo.egressId });
  if (!existing) return null;

  const claimed = await Recording.findOneAndUpdate(
    { _id: existing._id, webhookProcessedAt: null },
    {
      $set: {
        webhookProcessedAt: new Date(),
        stoppedAt: existing.stoppedAt || new Date(),
        endedAt: existing.endedAt || new Date(),
        lastEgressCheckAt: new Date(),
        egressStatus: String(egressInfo.status ?? ''),
      },
    },
    { new: true }
  );
  if (!claimed) {
    logger.debug(
      { egressId: egressInfo.egressId, recordingId: String(existing._id) },
      'Duplicate egress_ended ignored'
    );
    return existing;
  }

  // Resolve any fallback STOP_AND_RECONCILE_EGRESS job once terminal Egress state arrives
  await BackgroundJob.updateMany(
    {
      idempotencyKey: `reconcile-egress:${claimed._id}`,
      status: { $in: [JOB_STATUS.PENDING, JOB_STATUS.PROCESSING] },
    },
    {
      $set: {
        status: JOB_STATUS.COMPLETED,
        completedAt: new Date(),
        leaseExpiresAt: null,
        result: { reconciledVia: 'egress_ended' },
      },
    }
  ).catch(() => {});

  const fileRes = egressInfo.fileResults?.[0];
  const isFailureStatus =
    Boolean(egressInfo.error) ||
    egressInfo.status === EgressStatus.EGRESS_FAILED ||
    egressInfo.status === EgressStatus.EGRESS_ABORTED ||
    egressInfo.status === EgressStatus.EGRESS_LIMIT_REACHED ||
    egressInfo.status === 'EGRESS_FAILED' ||
    egressInfo.status === 'EGRESS_ABORTED' ||
    egressInfo.status === 'EGRESS_LIMIT_REACHED';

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
    claimed.status = RECORDING_STATUS.PROCESSING;
    claimed.processingStatus = RECORDING_STATUS.PROCESSING;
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
      recordingState: meeting.recordingState,
      recording: sanitizeRecordingForBroadcast(claimed),
    });
  }
  return claimed;
}

/**
 * Authoritatively stops any active recording for a meeting (on explicit host stop,
 * meeting end, admin termination, or empty-room grace expiry).
 *
 * Schedules persistent backend Egress reconciliation so processing continues even
 * if the host closes their browser immediately.
 */
export async function stopActiveRecordingForMeeting(
  meeting,
  { reason = 'meeting_ended', actorName = 'System', now = new Date() } = {}
) {
  if (!meeting) return { stoppedCount: 0, recordings: [] };

  const query = {
    meetingId: meeting._id,
    $or: [
      ...(meeting.activeRecordingId ? [{ _id: meeting.activeRecordingId }] : []),
      { status: { $in: ACTIVE_RECORDING_STATUSES } },
    ],
  };
  const activeRecs = await Recording.find(query);
  const stoppedRecordings = [];

  for (const rec of activeRecs) {
    // Skip if already reached a finalized upload or error
    if (
      rec.webhookProcessedAt ||
      rec.status === RECORDING_STATUS.READY ||
      rec.status === RECORDING_STATUS.COMPLETED ||
      rec.uploadStatus === 'completed'
    ) {
      continue;
    }

    const updatedRec = await Recording.findOneAndUpdate(
      {
        _id: rec._id,
        webhookProcessedAt: null,
      },
      {
        $set: {
          status: RECORDING_STATUS.STOP_REQUESTED,
          processingStatus: RECORDING_STATUS.STOPPING,
          stopRequestedAt: rec.stopRequestedAt || now,
          endedAt: rec.endedAt || now,
        },
      },
      { new: true }
    );
    if (!updatedRec) continue;

    if (updatedRec.source === 'livekit_egress' && updatedRec.egressId) {
      let stoppedSynchronously = false;
      try {
        const stopRes = await stopLiveKitEgress(updatedRec.egressId);
        updatedRec.status = RECORDING_STATUS.STOPPING;
        updatedRec.stoppedAt = now;
        updatedRec.lastEgressCheckAt = now;
        if (stopRes?.status) {
          updatedRec.egressStatus = String(stopRes.status);
        }
        await updatedRec.save();

        if (stopRes && TERMINAL_EGRESS_STATUSES.has(stopRes.status)) {
          await processEgressEndedInfo(stopRes);
          stoppedSynchronously = true;
        }
      } catch (stopErr) {
        const info = await getEgressInfo(updatedRec.egressId);
        if (info && TERMINAL_EGRESS_STATUSES.has(info.status)) {
          await processEgressEndedInfo(info);
          stoppedSynchronously = true;
        } else {
          updatedRec.lastEgressCheckAt = now;
          updatedRec.errorDetails = stopErr?.message || 'Egress stop requested; retrying in background';
          await updatedRec.save();
          logger.warn(
            { err: stopErr, recordingId: String(updatedRec._id), egressId: updatedRec.egressId, reason },
            'Egress stop failed synchronously; scheduled persistent reconciliation retry'
          );
        }
      }

      if (!stoppedSynchronously) {
        await enqueueJob({
          type: JOB_TYPE.STOP_AND_RECONCILE_EGRESS,
          payload: {
            recordingId: String(updatedRec._id),
            egressId: updatedRec.egressId,
            reason,
          },
          runAt: new Date(now.getTime() + 2500),
          maxAttempts: 6,
          idempotencyKey: `reconcile-egress:${updatedRec._id}`,
        }).catch(() => {});
      }
    } else {
      // Browser/client capture fallback: mark stopping so any in-flight upload may finalize
      updatedRec.status = RECORDING_STATUS.PROCESSING;
      updatedRec.processingStatus = RECORDING_STATUS.PROCESSING;
      await updatedRec.save();
    }

    stoppedRecordings.push(updatedRec);
  }

  // Also check LiveKit directly for any orphaned active Egress on this room
  if (meeting.livekitRoomName) {
    const activeEgressList = await listActiveEgress({ roomName: meeting.livekitRoomName });
    for (const eg of activeEgressList) {
      if (!eg?.egressId || TERMINAL_EGRESS_STATUSES.has(eg.status)) continue;
      const alreadyHandled = stoppedRecordings.some((r) => r.egressId === eg.egressId);
      if (!alreadyHandled) {
        await stopLiveKitEgress(eg.egressId).catch(() => {});
      }
    }
  }

  let anyAwaitingFinalization = false;
  for (const r of stoppedRecordings) {
    const fresh = await Recording.findById(r._id).select('webhookProcessedAt status');
    if (
      fresh &&
      !fresh.webhookProcessedAt &&
      [RECORDING_STATUS.STOP_REQUESTED, RECORDING_STATUS.STOPPING, RECORDING_STATUS.PROCESSING].includes(
        fresh.status
      )
    ) {
      anyAwaitingFinalization = true;
      break;
    }
  }

  const nextState = anyAwaitingFinalization ? 'processing' : 'idle';
  meeting.recordingState = nextState;
  meeting.activeRecordingId = null;
  await meeting.save();

  if (stoppedRecordings.length > 0) {
    emitToMeeting(meeting.meetingCode, 'recording:status_changed', {
      recordingState: nextState,
      stoppedBy: actorName,
      recording: sanitizeRecordingForBroadcast(stoppedRecordings[0]),
    });
    await logMeetingAudit({
      meetingId: meeting._id,
      actorIdentity: 'system:lifecycle',
      actorName,
      action: 'recording.stop_requested',
      metadata: { reason, count: stoppedRecordings.length },
    }).catch(() => {});
  }

  return { stoppedCount: stoppedRecordings.length, recordings: stoppedRecordings };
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

  if (
    meeting.status === MEETING_STATUS.ENDED ||
    meeting.status === MEETING_STATUS.ENDING ||
    meeting.status === MEETING_STATUS.CANCELLED
  ) {
    if (meeting.activeRecordingId) {
      await stopActiveRecordingForMeeting(meeting, { reason: 'meeting_already_ended' });
    }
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

/**
 * Job handler for `JOB_TYPE.STOP_AND_RECONCILE_EGRESS`.
 */
export async function executeStopAndReconcileEgressJob(job) {
  const rec = await Recording.findById(job.payload.recordingId);
  if (!rec) return { skipped: true };
  if (rec.webhookProcessedAt) {
    return { recordingId: rec._id, alreadyProcessed: true };
  }

  const egressId = rec.egressId || job.payload.egressId;
  if (!egressId) {
    return { recordingId: rec._id, skipped: true };
  }

  rec.lastEgressCheckAt = new Date();
  const info = await getEgressInfo(egressId);
  if (info && TERMINAL_EGRESS_STATUSES.has(info.status)) {
    await processEgressEndedInfo(info);
    return { recordingId: rec._id, reconciled: true, egressStatus: String(info.status) };
  }

  // Egress is still running — issue stop and let queue retry until LiveKit marks terminal
  await stopLiveKitEgress(egressId);
  const afterStop = await getEgressInfo(egressId);
  if (afterStop && TERMINAL_EGRESS_STATUSES.has(afterStop.status)) {
    await processEgressEndedInfo(afterStop);
    return { recordingId: rec._id, stoppedAndReconciled: true };
  }

  rec.status = RECORDING_STATUS.STOPPING;
  await rec.save();
  throw new Error(`Egress ${egressId} stop sent; awaiting LiveKit completion state`);
}

/**
 * Independent backend recording post-processing & cloud upload pipeline.
 * Survives immediate browser disconnect / server restarts and saves strictly
 * to the recording owner's personal storage connection.
 */
export async function processFinalizedRecordingJob(job, { extendLease } = {}) {
  const rec = await Recording.findById(job.payload.recordingId).select('+sourceFileUrl');
  if (!rec) return { skipped: true };

  const ownerUserId = rec.ownerId || rec.startedByUserId;
  const [meeting, driveStatusRes, storagePolicy] = await Promise.all([
    Meeting.findById(rec.meetingId),
    getUserDriveStatus(ownerUserId),
    getRawStoragePolicy().catch(() => null),
  ]);
  const hostUser = driveStatusRes.user;
  const location = job.payload.location || rec.sourceFileUrl;

  logger.info(
    {
      jobId: String(job._id),
      workerId: WORKER_ID,
      recordingId: String(rec._id),
      meetingId: String(rec.meetingId),
      egressId: rec.egressId || '',
      destination: rec.destination,
      attempt: job.attempts,
    },
    'Processing independent backend recording job'
  );

  // Already uploaded (strict idempotency check)
  if (rec.uploadStatus === 'completed' && (rec.driveFileId || rec.cloudFileId || rec.cloudinaryPublicId || rec.destination === 'app_storage')) {
    rec.status = RECORDING_STATUS.READY;
    rec.processingStatus = RECORDING_STATUS.COMPLETED;
    await rec.save();
    return { recordingId: rec._id, status: rec.status, deduplicated: true };
  }

  // Stage 1: Apply optional Meridian intro/watermark/outro branding before cloud upload
  let brandResult = { status: rec.brandingStatus || 'skipped', details: '', localFilePath: '', cleanup: async () => {} };
  try {
    if (rec.brandingStatus !== 'applied' && rec.brandingStatus !== 'skipped') {
      rec.processingStatus = RECORDING_STATUS.APPLYING_BRANDING;
      rec.brandingStatus = 'processing';
      await rec.save();
      await extendLease?.();

      brandResult = await applyMeridianRecordingBranding({
        recording: rec,
        meeting,
        sourceUrl: location,
        policy: storagePolicy,
      });

      rec.brandingStatus = brandResult.status || 'skipped';
      rec.brandingDetails = brandResult.details || '';
      if (brandResult.sizeBytes > 0) {
        rec.sizeBytes = brandResult.sizeBytes;
      }
      await rec.save();
    }

    rec.processingStatus = RECORDING_STATUS.UPLOAD_PENDING;
    await rec.save();
    await extendLease?.();

    if (rec.destination === 'google_drive') {
      if (rec.driveFileId) {
        rec.status = RECORDING_STATUS.READY;
        rec.processingStatus = RECORDING_STATUS.COMPLETED;
        rec.uploadStatus = 'completed';
        rec.uploadProgress = 100;
        rec.uploadedAt = rec.uploadedAt || new Date();
        await rec.save();
        return { recordingId: rec._id, status: rec.status, deduplicated: true };
      }

      const existingDriveFile = await findDriveFileByRecordingId({
        userId: ownerUserId,
        recordingId: String(rec._id),
      }).catch(() => null);
      if (existingDriveFile?.id) {
        rec.driveFileId = existingDriveFile.id;
        rec.googleDriveFileId = existingDriveFile.id;
        rec.driveWebViewLink = existingDriveFile.webViewLink;
        if (existingDriveFile.sizeBytes > 0) rec.sizeBytes = existingDriveFile.sizeBytes;
        rec.uploadStatus = 'completed';
        rec.uploadProgress = 100;
        rec.uploadError = '';
        rec.errorDetails = '';
        rec.uploadedAt = new Date();
        rec.status = RECORDING_STATUS.READY;
        rec.processingStatus = RECORDING_STATUS.COMPLETED;
        await rec.save();
        await notifyRecordingOwnerReady({ rec, meeting, userId: ownerUserId });
        return { recordingId: rec._id, status: rec.status, recoveredFromDrive: true };
      }

      const driveSummary = driveStatusRes.summary;
      if (!driveSummary.connected) {
        rec.uploadStatus = 'action_required';
        rec.uploadError =
          'Google Drive is disconnected or authorization was revoked. Reconnect Google Drive and click Retry Upload.';
        rec.errorDetails = rec.uploadError;
        rec.status = RECORDING_STATUS.FAILED;
        rec.processingStatus = RECORDING_STATUS.FAILED;
        await rec.save();

        await createNotification({
          userId: ownerUserId,
          type: 'drive_alert',
          title: 'Action required: Reconnect Google Drive',
          body: rec.uploadError,
          link: '/recordings',
          dedupeKey: `drive-action:${rec._id}`,
        }).catch(() => {});

        return { recordingId: rec._id, uploadStatus: 'action_required' };
      }

      if (!location && !brandResult.localFilePath) {
        throw new Error('No source recording URL available to transfer to Google Drive');
      }

      rec.processingStatus = RECORDING_STATUS.UPLOADING;
      rec.uploadStatus = 'uploading';
      rec.uploadAttempts = (rec.uploadAttempts || 0) + 1;
      rec.retryCount = rec.uploadAttempts;
      await rec.save();
      await extendLease?.();

      try {
        const uploaded = await streamRemoteUrlToGoogleDrive({
          userId: ownerUserId,
          recordingId: String(rec._id),
          sourceUrl: location,
          localFilePath: brandResult.localFilePath || '',
          fileName: `${rec.title || meeting?.title || 'Recording'}.${rec.format || 'mp4'}`,
          mimeType: rec.mode === 'audio_only' ? 'audio/ogg' : 'video/mp4',
          folderId: rec.destinationFolderId || driveSummary.selectedFolderId,
        });

        if (!uploaded?.id) {
          throw new Error('Google Drive upload completed without returning a verified file ID');
        }

        rec.driveFileId = uploaded.id;
        rec.googleDriveFileId = uploaded.id;
        rec.driveWebViewLink = uploaded.webViewLink;
        rec.driveAccountEmail = uploaded.email || driveSummary.email || rec.driveAccountEmail;
        if (driveSummary.connectionId) {
          rec.googleDriveConnectionId = driveSummary.connectionId;
        }
        if (uploaded.sizeBytes > 0) rec.sizeBytes = uploaded.sizeBytes;
        rec.uploadStatus = 'completed';
        rec.uploadProgress = 100;
        rec.uploadError = '';
        rec.errorDetails = '';
        rec.uploadedAt = new Date();
        rec.status = RECORDING_STATUS.READY;
        rec.processingStatus = RECORDING_STATUS.COMPLETED;
        await rec.save();

        logger.info(
          {
            jobId: String(job._id),
            workerId: WORKER_ID,
            recordingId: String(rec._id),
            driveFileId: rec.driveFileId,
            uploadAttempts: rec.uploadAttempts,
            brandingStatus: rec.brandingStatus,
          },
          'Background recording upload to Google Drive completed'
        );
      } catch (err) {
        const revoked = err?.code === 'GOOGLE_DRIVE_REVOKED';
        rec.uploadStatus = revoked ? 'action_required' : 'failed';
        rec.uploadError = err.message;
        rec.errorDetails = err.message;
        rec.status = RECORDING_STATUS.FAILED;
        rec.processingStatus = RECORDING_STATUS.FAILED;
        await rec.save();

        if (revoked) {
          await createNotification({
            userId: ownerUserId,
            type: 'drive_alert',
            title: 'Action required: Reconnect Google Drive',
            body: rec.uploadError,
            link: '/recordings',
            dedupeKey: `drive-action:${rec._id}`,
          }).catch(() => {});
          return { recordingId: rec._id, uploadStatus: 'action_required' };
        }

        if (job.attempts >= job.maxAttempts) {
          await createNotification({
            userId: ownerUserId,
            type: 'upload_failed',
            title: 'Google Drive upload failed',
            body: err.message,
            link: '/recordings',
            dedupeKey: `drive-upload-fail:${rec._id}`,
          }).catch(() => {});

          if (hostUser?.email && hostUser.preferences?.notifications?.emailEnabled !== false) {
            const failMsg = buildRecordingUploadFailedEmail({
              name: hostUser.name,
              meetingTitle: meeting?.title || 'Meeting',
              recordingTitle: rec.title,
              errorMessage: err.message,
              recordingsUrl: `${env.frontendUrl}/recordings`,
            });
            await enqueueJob({
              type: JOB_TYPE.SEND_EMAIL,
              payload: { to: hostUser.email, ...failMsg },
            }).catch(() => {});
          }
        }
        throw err;
      }
    } else if (rec.destination === 'onedrive' || rec.destination === 'dropbox') {
      if (rec.cloudFileId) {
        rec.status = RECORDING_STATUS.READY;
        rec.processingStatus = RECORDING_STATUS.COMPLETED;
        rec.uploadStatus = 'completed';
        rec.uploadProgress = 100;
        rec.uploadedAt = rec.uploadedAt || new Date();
        await rec.save();
        return { recordingId: rec._id, status: rec.status, deduplicated: true };
      }
      const impl = getCloudProviderImpl(rec.destination);
      const st = await impl.getStatus(ownerUserId);
      if (!st.connected) {
        rec.uploadStatus = 'action_required';
        rec.uploadError = `${rec.destination} is disconnected or authorization expired. Reconnect in Settings and retry upload.`;
        rec.errorDetails = rec.uploadError;
        rec.status = RECORDING_STATUS.FAILED;
        rec.processingStatus = RECORDING_STATUS.FAILED;
        await rec.save();
        return { recordingId: rec._id, uploadStatus: 'action_required' };
      }
      if (!location) {
        throw new Error(`No source recording URL available to transfer to ${rec.destination}`);
      }
      rec.processingStatus = RECORDING_STATUS.UPLOADING;
      rec.uploadStatus = 'uploading';
      rec.uploadAttempts = (rec.uploadAttempts || 0) + 1;
      rec.retryCount = rec.uploadAttempts;
      await rec.save();
      await extendLease?.();

      const uploaded = await impl.uploadFromUrl(ownerUserId, {
        sourceUrl: location,
        fileName: `${rec.title || meeting?.title || 'Recording'}.${rec.format || 'mp4'}`,
        folderId: rec.destinationFolderId || st.selectedFolderId || '',
        recordingId: String(rec._id),
      });
      rec.cloudFileId = uploaded.fileId;
      rec.cloudWebUrl = uploaded.webUrl || '';
      rec.driveWebViewLink = uploaded.webUrl || '';
      rec.cloudAccountEmail = uploaded.accountEmail || st.accountEmail || '';
      if (uploaded.sizeBytes > 0) rec.sizeBytes = uploaded.sizeBytes;
      rec.uploadStatus = 'completed';
      rec.uploadProgress = 100;
      rec.uploadError = '';
      rec.errorDetails = '';
      rec.uploadedAt = new Date();
      rec.status = RECORDING_STATUS.READY;
      rec.processingStatus = RECORDING_STATUS.COMPLETED;
      await rec.save();
    } else {
      // Explicit app_storage destination only (never silent fallback for personal cloud!)
      if (location && isCloudinaryConfigured() && rec.sizeBytes < 95 * 1024 * 1024) {
        rec.processingStatus = RECORDING_STATUS.UPLOADING;
        rec.uploadStatus = 'uploading';
        await rec.save();
        await extendLease?.();
        const uploaded = await uploadRemoteFileToCloudinary({
          url: location,
          folder: `meridian/recordings/${rec.meetingId}`,
          publicId: String(rec._id),
          resourceType: 'video',
          deliveryType: 'authenticated',
        });
        rec.cloudinaryPublicId = uploaded.public_id;
        rec.resourceType = 'video';
        rec.deliveryType = 'authenticated';
      }
      rec.uploadStatus = 'completed';
      rec.uploadProgress = 100;
      rec.uploadedAt = new Date();
      rec.status = RECORDING_STATUS.READY;
      rec.processingStatus = RECORDING_STATUS.COMPLETED;
      await rec.save();
    }

    await notifyRecordingOwnerReady({ rec, meeting, userId: ownerUserId });
    return { recordingId: rec._id, status: rec.status, destination: rec.destination };
  } finally {
    await brandResult.cleanup?.().catch(() => {});
  }
}

/**
 * Periodic sweeper & startup recovery for:
 *  - Ended meetings whose Egress recordings were not stopped yet
 *  - Stopping / stop_requested recordings awaiting LiveKit webhook
 *  - Processing / upload_pending recordings abandoned mid-flight by a server restart
 */
export async function reconcileOrphanedRecordingsAndEgress({ now = new Date() } = {}) {
  let stoppedOnEnded = 0;
  let reconciledEgress = 0;
  let requeuedProcessing = 0;

  // 1. Ended/ending/cancelled meetings that still think recording is active
  const endedWithActive = await Meeting.find({
    status: { $in: [MEETING_STATUS.ENDING, MEETING_STATUS.ENDED, MEETING_STATUS.CANCELLED] },
    $or: [
      { activeRecordingId: { $ne: null } },
      { recordingState: { $in: ['starting', 'recording', 'paused'] } },
    ],
  }).limit(25);

  for (const m of endedWithActive) {
    const res = await stopActiveRecordingForMeeting(m, {
      reason: 'periodic_ended_reconciliation',
      now,
    }).catch(() => ({ stoppedCount: 0 }));
    stoppedOnEnded += res.stoppedCount || 0;
  }

  // 2. LiveKit Egress recordings awaiting terminal webhook in stop_requested / stopping (or active >10s while meeting ended)
  const pendingEgressRecs = await Recording.find({
    source: 'livekit_egress',
    egressId: { $ne: '' },
    webhookProcessedAt: null,
    status: {
      $in: [
        RECORDING_STATUS.STOP_REQUESTED,
        RECORDING_STATUS.STOPPING,
        RECORDING_STATUS.STARTING,
        RECORDING_STATUS.RECORDING,
        RECORDING_STATUS.IN_PROGRESS,
        RECORDING_STATUS.PAUSED,
      ],
    },
  }).limit(50);

  for (const rec of pendingEgressRecs) {
    const meeting = await Meeting.findById(rec.meetingId);
    const isEndedMeeting =
      !meeting ||
      [MEETING_STATUS.ENDING, MEETING_STATUS.ENDED, MEETING_STATUS.CANCELLED].includes(meeting.status);
    const isStopping =
      rec.status === RECORDING_STATUS.STOP_REQUESTED || rec.status === RECORDING_STATUS.STOPPING;

    if (!isEndedMeeting && !isStopping) continue;

    const info = await getEgressInfo(rec.egressId);
    if (info && TERMINAL_EGRESS_STATUSES.has(info.status)) {
      await processEgressEndedInfo(info);
      reconciledEgress += 1;
    } else if (isEndedMeeting || isStopping) {
      await stopLiveKitEgress(rec.egressId).catch(() => {});
      rec.lastEgressCheckAt = now;
      if (rec.status !== RECORDING_STATUS.STOPPING) {
        rec.status = RECORDING_STATUS.STOPPING;
      }
      await rec.save().catch(() => {});
    }
  }

  // 3. Re-enqueue stuck processing recordings whose worker process restarted mid-flight
  const staleThreshold = new Date(now.getTime() - 45_000);
  const stuckProcessing = await Recording.find({
    webhookProcessedAt: { $ne: null },
    status: {
      $in: [
        RECORDING_STATUS.PROCESSING,
        RECORDING_STATUS.APPLYING_BRANDING,
        RECORDING_STATUS.UPLOAD_PENDING,
      ],
    },
    uploadStatus: { $in: ['pending', 'uploading'] },
    updatedAt: { $lte: staleThreshold },
  })
    .select('+sourceFileUrl')
    .limit(25);

  for (const rec of stuckProcessing) {
    await enqueueJob({
      type: JOB_TYPE.PROCESS_RECORDING,
      payload: { recordingId: String(rec._id), location: rec.sourceFileUrl || '' },
      idempotencyKey: `process-rec:${rec._id}`,
    }).catch(() => {});
    requeuedProcessing += 1;
  }

  return { stoppedOnEnded, reconciledEgress, requeuedProcessing };
}
