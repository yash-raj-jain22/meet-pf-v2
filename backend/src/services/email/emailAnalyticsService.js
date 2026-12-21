import {
  EmailAutomationRule,
  EmailCampaign,
  EmailLog,
  NewsletterSubscriber,
} from '../../database/models/index.js';

export async function getEmailDashboardAnalytics({ days = 30 } = {}) {
  const since = new Date(Date.now() - Math.max(1, Number(days)) * 24 * 60 * 60 * 1000);

  const [statusAgg, providerAgg, recentFailures, recentLogs, campaigns, rules, subscriberCounts] =
    await Promise.all([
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
        status: { $in: ['failed', 'bounced'] },
      })
        .select('messageId to subject provider status errorMessage retryCount createdAt')
        .sort({ createdAt: -1 })
        .limit(15),
      EmailLog.find()
        .select('messageId to from subject category templateKey provider fallbackUsed status errorMessage retryCount sentAt createdAt')
        .sort({ createdAt: -1 })
        .limit(50),
      EmailCampaign.find().sort({ createdAt: -1 }).limit(15),
      EmailAutomationRule.find().sort({ key: 1 }),
      NewsletterSubscriber.aggregate([
        { $group: { _id: { status: '$status', suppressed: '$suppressed' }, count: { $sum: 1 } } },
      ]),
    ]);

  const byStatus = Object.fromEntries(statusAgg.map((r) => [r._id, r.count]));
  const byProvider = Object.fromEntries(providerAgg.map((r) => [r._id, r.count]));

  let suppressedRecipients = 0;
  for (const row of subscriberCounts) {
    if (row._id?.suppressed) suppressedRecipients += row.count;
  }

  return {
    windowDays: Number(days),
    summary: {
      sent: (byStatus.sent || 0) + (byStatus.accepted || 0) + (byStatus.delivered || 0),
      accepted: byStatus.accepted || 0,
      delivered: byStatus.delivered || 0,
      pending: byStatus.queued || 0,
      failed: byStatus.failed || 0,
      bounced: byStatus.bounced || 0,
      suppressed: (byStatus.suppressed || 0) + suppressedRecipients,
      unknown: byStatus.unknown || 0,
    },
    providerUsage: byProvider,
    recentFailures,
    recentLogs,
    recentCampaigns: campaigns,
    automationRules: rules,
  };
}
