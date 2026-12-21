import { BackgroundJob, EmailAutomationRule, EmailCampaign, EmailLog, NewsletterSubscriber } from '../../database/models/index.js';
import { JOB_PRIORITY, JOB_STATUS } from '../../constants/index.js';
import { getProviderHealthTelemetry } from './emailConfigService.js';

export async function getEmailDashboardAnalytics({ days = 30 } = {}) {
  const since = new Date(Date.now() - Math.max(1, Number(days)) * 24 * 60 * 60 * 1000);

  const [
    statusAgg,
    providerAgg,
    recentFailures,
    recentLogs,
    campaigns,
    rules,
    subscriberCounts,
    queueAgg,
    providerHealth,
  ] = await Promise.all([
    EmailLog.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    EmailLog.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: '$provider', count: { $sum: 1 } } },
    ]),
    EmailLog.find({
      createdAt: { $gte: since },
      status: { $in: ['failed', 'bounced', 'ambiguous'] },
    })
      .select('messageId to from subject provider status errorMessage retryCount attempts createdAt')
      .sort({ createdAt: -1 })
      .limit(20),
    EmailLog.find()
      .select(
        'messageId to from replyTo senderSource subject category priority templateKey provider fallbackUsed status errorMessage retryCount attempts openedCount clickedCount deliveredAt bouncedAt sentAt createdAt'
      )
      .sort({ createdAt: -1 })
      .limit(60),
    EmailCampaign.find().sort({ createdAt: -1 }).limit(20),
    EmailAutomationRule.find().sort({ key: 1 }),
    NewsletterSubscriber.aggregate([
      { $group: { _id: { status: '$status', suppressed: '$suppressed' }, count: { $sum: 1 } } },
    ]),
    BackgroundJob.aggregate([
      { $match: { status: { $in: [JOB_STATUS.PENDING, JOB_STATUS.PROCESSING, JOB_STATUS.FAILED] } } },
      { $group: { _id: { status: '$status', priority: '$priority' }, count: { $sum: 1 } } },
    ]),
    getProviderHealthTelemetry(),
  ]);

  const byStatus = Object.fromEntries(statusAgg.map((r) => [r._id, r.count]));
  const byProvider = Object.fromEntries(providerAgg.map((r) => [r._id, r.count]));

  let suppressedRecipients = 0;
  for (const row of subscriberCounts) {
    if (row._id?.suppressed) suppressedRecipients += row.count;
  }

  let pendingHigh = 0;
  let pendingNormal = 0;
  let pendingLow = 0;
  let processingCount = 0;
  let failedJobsCount = 0;
  for (const row of queueAgg) {
    const st = row._id?.status;
    const pr = Number(row._id?.priority || JOB_PRIORITY.NORMAL);
    if (st === JOB_STATUS.PENDING) {
      if (pr <= JOB_PRIORITY.HIGH) pendingHigh += row.count;
      else if (pr >= JOB_PRIORITY.LOW) pendingLow += row.count;
      else pendingNormal += row.count;
    } else if (st === JOB_STATUS.PROCESSING) {
      processingCount += row.count;
    } else if (st === JOB_STATUS.FAILED) {
      failedJobsCount += row.count;
    }
  }

  const accepted = (byStatus.accepted || 0) + (byStatus.sent || 0);
  const delivered = (byStatus.delivered || 0) + (byStatus.opened || 0) + (byStatus.clicked || 0);

  return {
    windowDays: Number(days),
    summary: {
      sent: accepted + delivered,
      accepted,
      delivered,
      opened: byStatus.opened || 0,
      clicked: byStatus.clicked || 0,
      pending: byStatus.queued || 0,
      failed: byStatus.failed || 0,
      bounced: byStatus.bounced || 0,
      ambiguous: byStatus.ambiguous || 0,
      suppressed: (byStatus.suppressed || 0) + suppressedRecipients,
      unknown: byStatus.unknown || 0,
    },
    queueMetrics: {
      pendingHigh,
      pendingNormal,
      pendingLow,
      processingCount,
      failedJobsCount,
    },
    providerUsage: byProvider,
    providerHealth,
    recentFailures,
    recentLogs,
    recentCampaigns: campaigns,
    automationRules: rules,
  };
}
