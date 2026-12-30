import { JOB_TYPE } from '../constants/index.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import {
  Meeting,
  ScheduledMeeting,
  Transcript,
} from '../database/models/index.js';
import { generateTranscriptSummary } from '../services/aiSummaryService.js';
import {
  buildMeetingReminderEmail,
  sendEmail,
} from '../services/emailService.js';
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
import {
  executeStopAndReconcileEgressJob,
  processFinalizedRecordingJob,
  reconcileOrphanedRecordingsAndEgress,
} from '../services/recordingLifecycleService.js';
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
      return processFinalizedRecordingJob(job, {
        extendLease: () => extendJobLease(job._id, WORKER_ID),
      });
    }

    case JOB_TYPE.STOP_AND_RECONCILE_EGRESS: {
      return executeStopAndReconcileEgressJob(job);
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
          await reconcileOrphanedRecordingsAndEgress().catch(() => {});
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

  // Run one immediate post-startup reconciliation pass so restarts resume unfinished Egress/uploads
  reconcileOrphanedRecordingsAndEgress().catch(() => {});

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
