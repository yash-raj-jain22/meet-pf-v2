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
import { buildMeetingReminderEmail, sendEmail } from '../services/emailService.js';
import { claimNextJob, completeJob, failJob } from '../services/jobQueueService.js';
import { createNotification } from '../services/notificationService.js';

async function executeJob(job) {
  switch (job.type) {
    case JOB_TYPE.SEND_EMAIL: {
      return sendEmail(job.payload);
    }

    case JOB_TYPE.MEETING_REMINDER: {
      const scheduled = await ScheduledMeeting.findById(job.payload.scheduledMeetingId);
      if (!scheduled || scheduled.status !== 'upcoming') {
        return { skipped: true, reason: 'SCHEDULE_INACTIVE' };
      }
      const host = await User.findById(scheduled.hostId);
      if (!host) return { skipped: true };

      const joinUrl = `${env.frontendUrl}/join/${scheduled.meetingCode}`;
      const recipients = [
        host.email,
        ...scheduled.invitees.map((i) => i.email),
      ].filter(Boolean);

      const uniqueRecipients = [...new Set(recipients)];
      for (const email of uniqueRecipients) {
        const msg = buildMeetingReminderEmail({
          title: scheduled.title,
          hostName: host.name,
          meetingCode: scheduled.meetingCode,
          startTime: scheduled.startTime,
          durationMinutes: scheduled.durationMinutes,
          timezone: scheduled.timezone,
          joinUrl,
          description: scheduled.description,
        });
        await sendEmail({ to: email, ...msg });
      }

      await createNotification({
        userId: host._id,
        type: 'meeting_reminder',
        title: `Upcoming meeting: ${scheduled.title}`,
        body: `Starts soon at ${scheduled.startTime.toISOString()}`,
        link: `/join/${scheduled.meetingCode}`,
      });

      return { sentCount: uniqueRecipients.length };
    }

    case JOB_TYPE.PROCESS_RECORDING: {
      const rec = await Recording.findById(job.payload.recordingId);
      if (!rec) return { skipped: true };
      const location = job.payload.location;

      if (location && isCloudinaryConfigured() && rec.sizeBytes < 95 * 1024 * 1024) {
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

      rec.status = RECORDING_STATUS.READY;
      await rec.save();

      await createNotification({
        userId: rec.startedByUserId,
        type: 'recording_ready',
        title: 'Meeting recording is ready',
        body: rec.title || 'Your recording finished processing.',
        link: `/history`,
      });
      return { recordingId: rec._id, status: rec.status };
    }

    case JOB_TYPE.GENERATE_AI_SUMMARY: {
      const { meetingId } = job.payload;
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
      const expired = await Recording.find({ expiresAt: { $lte: new Date() } }).limit(50);
      for (const rec of expired) {
        if (rec.cloudinaryPublicId) {
          await deleteCloudinaryAsset({
            publicId: rec.cloudinaryPublicId,
            resourceType: rec.resourceType || 'video',
            deliveryType: rec.deliveryType || 'authenticated',
          });
        }
        await rec.deleteOne();
      }
      return { cleanedRecordings: expired.length };
    }

    default:
      throw new Error(`Unknown background job type: ${job.type}`);
  }
}

export async function processSingleJob() {
  const job = await claimNextJob();
  if (!job) return false;
  try {
    const result = await executeJob(job);
    await completeJob(job._id, result);
    logger.debug({ jobId: job._id, type: job.type }, 'Background job completed');
  } catch (err) {
    await failJob(job, err);
  }
  return true;
}

export function startEmbeddedWorkerLoop() {
  let active = true;
  let running = false;

  const timer = setInterval(async () => {
    if (!active || running) return;
    running = true;
    try {
      while (active && (await processSingleJob())) {
        // Drain pending jobs promptly
      }
    } catch (err) {
      logger.error({ err }, 'Worker tick error');
    } finally {
      running = false;
    }
  }, env.worker.pollIntervalMs);

  return () => {
    active = false;
    clearInterval(timer);
  };
}
