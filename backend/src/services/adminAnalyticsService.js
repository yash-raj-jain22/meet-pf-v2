import {
  BackgroundJob,
  EmailCampaign,
  EmailLog,
  Meeting,
  MeetingParticipant,
  NewsletterSubscriber,
  Recording,
  ScheduledMeeting,
  User,
} from '../database/models/index.js';
import { getSocketIO } from '../socket/emitter.js';
import { checkLiveKitHealth } from './livekitService.js';
import { verifyEmailProviders } from './emailService.js';

function resolveRangeSince(range = '30d') {
  if (range === 'all') return new Date(0);
  if (range === '7d') return new Date(Date.now() - 7 * 86400_000);
  if (range === '90d') return new Date(Date.now() - 90 * 86400_000);
  return new Date(Date.now() - 30 * 86400_000);
}

export async function getApplicationAnalytics({ range = '30d' } = {}) {
  const since = resolveRangeSince(range);
  const thirtyDaysInactiveCutoff = new Date(Date.now() - 30 * 86400_000);

  const [
    totalUsers,
    newUsers,
    activeUsers,
    deactivatedUsers,
    inactiveUsers,
    recentRegistrations,
    totalMeetings,
    activeMeetings,
    completedMeetings,
    scheduledUpcoming,
    durationAgg,
    participantTotal,
    recStatusAgg,
    recProviderAgg,
    recUploadAgg,
    recBytesAgg,
    emailStatusAgg,
    emailProviderAgg,
    campaignCount,
    subscriberActiveCount,
    jobStatsAgg,
  ] = await Promise.all([
    User.countDocuments(),
    User.countDocuments({ createdAt: { $gte: since } }),
    User.countDocuments({ isActive: true }),
    User.countDocuments({ isActive: false }),
    User.countDocuments({ isActive: true, lastActiveAt: { $lt: thirtyDaysInactiveCutoff } }),
    User.find({ createdAt: { $gte: since } })
      .select('name email role adminRoleKey isActive createdAt lastActiveAt avatarUrl avatarColor')
      .sort({ createdAt: -1 })
      .limit(10),
    Meeting.countDocuments({ createdAt: { $gte: since } }),
    Meeting.countDocuments({ status: 'live' }),
    Meeting.countDocuments({ status: 'ended', createdAt: { $gte: since } }),
    ScheduledMeeting.countDocuments({ status: 'upcoming' }),
    Meeting.aggregate([
      { $match: { status: 'ended', createdAt: { $gte: since }, startedAt: { $ne: null }, endedAt: { $ne: null } } },
      {
        $project: {
          durSec: {
            $max: [0, { $divide: [{ $subtract: ['$endedAt', '$startedAt'] }, 1000] }],
          },
        },
      },
      { $group: { _id: null, avgDurationSec: { $avg: '$durSec' } } },
    ]),
    MeetingParticipant.countDocuments({ createdAt: { $gte: since } }),
    Recording.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    Recording.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: '$destination', count: { $sum: 1 }, bytes: { $sum: '$sizeBytes' } } },
    ]),
    Recording.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: '$uploadStatus', count: { $sum: 1 } } },
    ]),
    Recording.aggregate([{ $group: { _id: null, totalBytes: { $sum: '$sizeBytes' } } }]),
    EmailLog.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    EmailLog.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: '$provider', count: { $sum: 1 } } },
    ]),
    EmailCampaign.countDocuments({ createdAt: { $gte: since } }),
    NewsletterSubscriber.countDocuments({ status: 'subscribed', suppressed: false }),
    BackgroundJob.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
  ]);

  const io = getSocketIO();
  const [livekitHealth, emailHealth] = await Promise.all([
    checkLiveKitHealth().catch(() => ({ configured: false, reachable: false, status: 'error' })),
    verifyEmailProviders().catch(() => ({})),
  ]);

  const recByStatus = Object.fromEntries(recStatusAgg.map((r) => [r._id, r.count]));
  const recByUpload = Object.fromEntries(recUploadAgg.map((r) => [r._id, r.count]));
  const recByProvider = Object.fromEntries(
    recProviderAgg.map((r) => [r._id || 'unknown', { count: r.count, bytes: r.bytes || 0 }])
  );
  const emailByStatus = Object.fromEntries(emailStatusAgg.map((e) => [e._id, e.count]));
  const emailByProvider = Object.fromEntries(emailProviderAgg.map((e) => [e._id, e.count]));
  const jobsByStatus = Object.fromEntries(jobStatsAgg.map((j) => [j._id, j.count]));

  return {
    range,
    generatedAt: new Date().toISOString(),
    users: {
      total: totalUsers,
      newAccounts: newUsers,
      active: activeUsers,
      inactive: inactiveUsers,
      deactivated: deactivatedUsers,
      recentRegistrations,
    },
    meetings: {
      total: totalMeetings,
      active: activeMeetings,
      completed: completedMeetings,
      scheduledUpcoming,
      avgDurationSec: Math.round(durationAgg[0]?.avgDurationSec || 0),
      totalParticipantJoins: participantTotal,
    },
    recordings: {
      total: recStatusAgg.reduce((a, b) => a + b.count, 0),
      active: (recByStatus.recording || 0) + (recByStatus.in_progress || 0) + (recByStatus.starting || 0),
      processing: recByStatus.processing || 0,
      failedUploads: (recByUpload.failed || 0) + (recByUpload.action_required || 0),
      completedUploads: recByUpload.completed || 0,
      totalStorageBytes: recBytesAgg[0]?.totalBytes || 0,
      byProvider: recByProvider,
    },
    emails: {
      sent: (emailByStatus.sent || 0) + (emailByStatus.accepted || 0) + (emailByStatus.delivered || 0),
      failed: (emailByStatus.failed || 0) + (emailByStatus.bounced || 0),
      suppressed: emailByStatus.suppressed || 0,
      byStatus: emailByStatus,
      byProvider: emailByProvider,
      campaigns: campaignCount,
      verifiedSubscribers: subscriberActiveCount,
    },
    system: {
      api: 'healthy',
      database: 'connected',
      socketConnections: io ? io.engine?.clientsCount || 0 : 0,
      livekit: livekitHealth,
      emailProviders: emailHealth,
      workerJobs: jobsByStatus,
    },
  };
}
