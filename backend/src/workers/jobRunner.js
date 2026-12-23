import { JOB_TYPE, RECORDING_STATUS } from '../constants/index.js';
import { env, isCloudinaryConfigured } from '../config/env.js';
import { logger } from '../config/logger.js';
import {
  Meeting,
  Recording,
  ScheduledMeeting,
  Transcript,
  User,
} from '../database/models/index.js';
import { generateTranscriptSummary } from '../services/aiSummaryService.js';
import { deleteCloudinaryAsset, uploadRemoteFileToCloudinary } from '../services/cloudinaryService.js';
import {
  buildMeetingReminderEmail,
  buildRecordingReadyEmail,
  buildRecordingUploadFailedEmail,
  sendEmail,
} from '../services/emailService.js';
import {
  deleteDriveFile,
  findDriveFileByRecordingId,
  getUserDriveStatus,
  streamRemoteUrlToGoogleDrive,
} from '../services/googleDriveService.js';
import {
  WORKER_ID,
  claimNextJob,
  completeJob,
  deferJob,
  enqueueJob,
  extendJobLease,
  failJob,
} from '../services/jobQueueService.js';
import { createNotification } from '../services/notificationService.js';
import { sweepStalePresence } from '../services/presenceService.js';
import { getEmailQueueConfig } from '../services/email/emailConfigService.js';
import { getRawReminderConfig } from '../services/reminderConfigService.js';
import { cleanupOldReminders, processDueReminders } from '../services/reminderService.js';
import { formatDateTimeInZone } from '../utils/timezone.js';
import {
  executeCampaignBatchJob,
  executeCampaignJob,
  sweepDueEmailAutomations,
} from '../services/email/emailAutomationService.js';
import {
  deleteRecordingFromStorageProvider,
  getCloudProviderImpl,
  runRecordingRetentionSweep,
} from '../services/storage/storageService.js';

async function executeJob(job) {
  switch (job.type) {
    case JOB_TYPE.SEND_EMAIL: {
      return sendEmail(job.payload);
    }

    case JOB_TYPE.EMAIL_CAMPAIGN: {
      return executeCampaignJob(job.payload.campaignId);
    }

    case JOB_TYPE.EMAIL_CAMPAIGN_BATCH: {
      const res = await executeCampaignBatchJob(job.payload);
      if (res?.paused) {
        await deferJob(job._id, new Date(Date.now() + 30_000), WORKER_ID);
      }
      return res;
    }

    case JOB_TYPE.EMAIL_AUTOMATION: {
      return sweepDueEmailAutomations();
    }

    case JOB_TYPE.MEETING_REMINDER: {
      const adminCfg = await getRawReminderConfig();
      if (!adminCfg.enabled) {
        return { skipped: true, reason: 'ADMIN_REMINDERS_DISABLED' };
      }
      const scheduled = await ScheduledMeeting.findById(job.payload.scheduledMeetingId);
      if (!scheduled || scheduled.status !== 'upcoming') {
        return { skipped: true, reason: 'SCHEDULE_INACTIVE' };
      }
      const host = await User.findById(scheduled.hostId);
      if (!host) return { skipped: true };

      const joinUrl = `${env.frontendUrl}/join/${scheduled.meetingCode}`;
      const reminderKey = `reminder:${scheduled._id}:${scheduled.startTime.getTime()}`;
      const inviteeEmails = [...new Set(scheduled.invitees.map((i) => i.email).filter(Boolean))];
      const inviteeUsers = inviteeEmails.length
        ? await User.find({ email: { $in: inviteeEmails } }).select('email preferences.notifications')
        : [];
      const inviteeUserMap = new Map(inviteeUsers.map((u) => [u.email.toLowerCase(), u]));

      let sentCount = 0;
      const recipients = [
        { email: host.email, user: host },
        ...inviteeEmails
          .filter((e) => e.toLowerCase() !== host.email.toLowerCase())
          .map((email) => ({ email, user: inviteeUserMap.get(email.toLowerCase()) || null })),
      ];

      for (const recipient of recipients) {
        const prefs = recipient.user?.preferences?.notifications;
        const tz = prefs?.timezone && prefs.timezone !== 'UTC' ? prefs.timezone : scheduled.timezone || 'UTC';
        const allowEmail =
          adminCfg.channels?.email !== false &&
          (prefs === undefined ||
            (prefs.emailEnabled !== false && prefs.meetingRemindersEnabled !== false));
        if (allowEmail) {
          const msg = buildMeetingReminderEmail({
            title: scheduled.title,
            hostName: host.name,
            meetingCode: scheduled.meetingCode,
            startTime: scheduled.startTime,
            durationMinutes: scheduled.durationMinutes,
            timezone: tz,
            joinUrl,
            description: scheduled.description,
            minutesBefore: scheduled.reminderMinutesBefore || 15,
          });
          await sendEmail({
            to: recipient.email,
            category: 'meeting_reminder',
            idempotencyKey: `legacy-rem:${scheduled._id}:${scheduled.startTime.getTime()}:${recipient.email.toLowerCase()}`,
            ...msg,
          });
          sentCount += 1;
        }

        if (
          adminCfg.channels?.inApp !== false &&
          recipient.user &&
          recipient.user.preferences?.notifications?.meetingRemindersEnabled !== false &&
          recipient.user.preferences?.notifications?.inAppEnabled !== false
        ) {
          const formatted = formatDateTimeInZone(scheduled.startTime, tz);
          await createNotification({
            userId: recipient.user._id,
            type: 'meeting_reminder',
            title: `Upcoming meeting: ${scheduled.title}`,
            body: `Starts soon at ${formatted} (${tz})`,
            link: `/join/${scheduled.meetingCode}`,
            dedupeKey: `${reminderKey}:${recipient.user._id}`,
          }).catch(() => {});
        }
      }

      return { sentCount };
    }

    case JOB_TYPE.PROCESS_RECORDING:
    case JOB_TYPE.UPLOAD_RECORDING_DRIVE: {
      const rec = await Recording.findById(job.payload.recordingId).select('+sourceFileUrl');
      if (!rec) return { skipped: true };

      const ownerUserId = rec.ownerId || rec.startedByUserId;
      const [meeting, driveStatusRes] = await Promise.all([
        Meeting.findById(rec.meetingId),
        getUserDriveStatus(ownerUserId),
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
        'Processing background recording upload job'
      );

      rec.processingStatus = RECORDING_STATUS.READY;

      if (rec.destination === 'google_drive') {
        // Idempotency: do not upload a duplicate file if Drive ID was already recorded
        if (rec.driveFileId) {
          rec.status = RECORDING_STATUS.READY;
          rec.uploadStatus = 'completed';
          rec.uploadProgress = 100;
          rec.uploadedAt = rec.uploadedAt || new Date();
          await rec.save();
          return { recordingId: rec._id, status: rec.status, deduplicated: true };
        }

        // Crash-recovery deduplication: verify whether an earlier interrupted upload already reached Drive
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
          await rec.save();
          return { recordingId: rec._id, status: rec.status, recoveredFromDrive: true };
        }

        const driveSummary = driveStatusRes.summary;
        if (!driveSummary.connected) {
          rec.uploadStatus = 'action_required';
          rec.uploadError =
            'Google Drive is disconnected or authorization was revoked. Reconnect Google Drive and click Retry Upload.';
          rec.errorDetails = rec.uploadError;
          rec.status = RECORDING_STATUS.FAILED;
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

        if (!location) {
          throw new Error('No source recording URL available to transfer to Google Drive');
        }

        rec.uploadStatus = 'uploading';
        rec.uploadAttempts = (rec.uploadAttempts || 0) + 1;
        rec.retryCount = rec.uploadAttempts;
        await rec.save();

        try {
          const uploaded = await streamRemoteUrlToGoogleDrive({
            userId: ownerUserId,
            recordingId: String(rec._id),
            sourceUrl: location,
            fileName: `${rec.title || meeting?.title || 'Recording'}.${rec.format || 'mp4'}`,
            mimeType: rec.mode === 'audio_only' ? 'audio/ogg' : 'video/mp4',
            folderId: rec.destinationFolderId || driveSummary.selectedFolderId,
          });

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
          await rec.save();

          logger.info(
            {
              jobId: String(job._id),
              workerId: WORKER_ID,
              recordingId: String(rec._id),
              driveFileId: rec.driveFileId,
              uploadAttempts: rec.uploadAttempts,
            },
            'Background recording upload to Google Drive completed'
          );
        } catch (err) {
          const revoked = err?.code === 'GOOGLE_DRIVE_REVOKED';
          rec.uploadStatus = revoked ? 'action_required' : 'failed';
          rec.uploadError = err.message;
          rec.errorDetails = err.message;
          rec.status = RECORDING_STATUS.FAILED;
          await rec.save();

          if (revoked) {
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
          await rec.save();
          return { recordingId: rec._id, uploadStatus: 'action_required' };
        }
        if (!location) {
          throw new Error(`No source recording URL available to transfer to ${rec.destination}`);
        }
        rec.uploadStatus = 'uploading';
        rec.uploadAttempts = (rec.uploadAttempts || 0) + 1;
        rec.retryCount = rec.uploadAttempts;
        await rec.save();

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
        await rec.save();
      } else {
        // Explicit app_storage destination only (never silent fallback for Drive!)
        if (location && isCloudinaryConfigured() && rec.sizeBytes < 95 * 1024 * 1024) {
          rec.uploadStatus = 'uploading';
          await rec.save();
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
        await rec.save();
      }

      await createNotification({
        userId: ownerUserId,
        type: 'recording_ready',
        title: 'Meeting recording is ready',
        body:
          rec.destination === 'google_drive'
            ? `${rec.title || 'Recording'} saved to Google Drive.`
            : rec.title || 'Your recording finished processing.',
        link: '/recordings',
        dedupeKey: `rec-ready:${rec._id}`,
      });

      if (hostUser?.email && hostUser.preferences?.notifications?.emailEnabled !== false) {
        const readyMsg = buildRecordingReadyEmail({
          name: hostUser.name,
          meetingTitle: meeting?.title || 'Meeting',
          recordingTitle: rec.title,
          destination: rec.destination,
          recordingsUrl: `${env.frontendUrl}/recordings`,
          driveLink: rec.driveWebViewLink,
        });
        await enqueueJob({
          type: JOB_TYPE.SEND_EMAIL,
          payload: { to: hostUser.email, ...readyMsg },
          idempotencyKey: `rec-ready-email:${rec._id}`,
        }).catch(() => {});
      }

      return { recordingId: rec._id, status: rec.status, destination: rec.destination };
    }

    case JOB_TYPE.GENERATE_AI_SUMMARY: {
      const { meetingId, userId = null } = job.payload;
      const [meeting, transcript] = await Promise.all([
        Meeting.findById(meetingId),
        Transcript.findOne({ meetingId }),
      ]);
      if (!meeting || !transcript) return { skipped: true };

      transcript.aiSummary.status = 'processing';
      await transcript.save();

      try {
        const summary = await generateTranscriptSummary({
          title: meeting.title,
          segments: transcript.segments,
          userId: userId || meeting.hostId || null,
          meetingId: meeting._id,
        });

        transcript.aiSummary = {
          status: 'ready',
          provider: summary.provider,
          overview: summary.overview || '',
          keyPoints: Array.isArray(summary.keyPoints) ? summary.keyPoints : [],
          decisions: Array.isArray(summary.decisions) ? summary.decisions : [],
          actionItems: Array.isArray(summary.actionItems) ? summary.actionItems : [],
          keyTimestamps: Array.isArray(summary.keyTimestamps) ? summary.keyTimestamps : [],
          generatedAt: new Date(),
          errorMessage: '',
        };
        await transcript.save();

        await createNotification({
          userId: meeting.hostId,
          type: 'summary_ready',
          title: `AI Summary ready: ${meeting.title}`,
          body: summary.overview?.slice(0, 160) || 'View action items and key takeaways.',
          link: `/meetings/${meeting.meetingCode}/summary`,
        });

        return { provider: summary.provider };
      } catch (err) {
        transcript.aiSummary.status = 'failed';
        transcript.aiSummary.errorMessage = err.message;
        await transcript.save();
        throw err;
      }
    }

    case JOB_TYPE.CLEANUP_EXPIRED: {
      return runRecordingRetentionSweep();
    }

    default:
      throw new Error(`Unknown background job type: ${job.type}`);
  }
}

export async function processSingleJob() {
  const job = await claimNextJob();
  if (!job) return false;

  // Keep long-running recording uploads locked cleanly by renewing the lease every 30s
  const leaseHeartbeat = setInterval(() => {
    extendJobLease(job._id, WORKER_ID).catch(() => {});
  }, 30_000);
  leaseHeartbeat.unref?.();

  try {
    const result = await executeJob(job);
    if (!result?.paused) {
      await completeJob(job._id, result, WORKER_ID);
    }
    logger.debug({ jobId: job._id, workerId: WORKER_ID, type: job.type }, 'Background job completed');
  } catch (err) {
    const queueCfg = await getEmailQueueConfig().catch(() => ({ retryBackoffBaseMs: 5000 }));
    await failJob(job, err, WORKER_ID, queueCfg.retryBackoffBaseMs);
  } finally {
    clearInterval(leaseHeartbeat);
  }
  return true;
}

export function startEmbeddedWorkerLoop() {
  let active = true;
  let running = false;
  let inFlightPromise = null;

  const runTick = async () => {
    if (!active || running) return;
    running = true;
    inFlightPromise = (async () => {
      try {
        const queueCfg = await getEmailQueueConfig().catch(() => ({ workerProcessingLimit: 25 }));
        const maxPerTick = Math.max(1, Number(queueCfg.workerProcessingLimit || 25));
        let processed = 0;
        while (active && processed < maxPerTick && (await processSingleJob())) {
          processed += 1;
        }
        if (active) {
          await processDueReminders().catch(() => {});
          await cleanupOldReminders().catch(() => {});
          await sweepStalePresence();
          await sweepDueEmailAutomations().catch(() => {});
          await runRecordingRetentionSweep().catch(() => {});
        }
      } catch (err) {
        logger.error({ err, workerId: WORKER_ID }, 'Worker tick error');
      } finally {
        running = false;
        inFlightPromise = null;
      }
    })();
    await inFlightPromise;
  };

  const timer = setInterval(runTick, env.worker.pollIntervalMs);
  timer.unref?.();

  return async () => {
    active = false;
    clearInterval(timer);
    if (inFlightPromise) {
      await inFlightPromise.catch(() => {});
    }
  };
}
