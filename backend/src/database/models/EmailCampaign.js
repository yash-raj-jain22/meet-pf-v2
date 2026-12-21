import mongoose from 'mongoose';

const emailCampaignSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 140,
    },
    announcementType: {
      type: String,
      enum: ['feature', 'improvement', 'maintenance', 'security_update', 'important_change', 'newsletter'],
      default: 'feature',
    },
    category: {
      type: String,
      enum: ['app_update', 'newsletter', 'marketing', 'security'],
      default: 'app_update',
    },
    audienceType: {
      type: String,
      enum: [
        'all_eligible_users',
        'active_users',
        'inactive_users',
        'date_range_users',
        'selected_users',
        'newsletter_subscribers',
        'product_update_subscribers',
        'subscriber_segment',
      ],
      required: true,
    },
    audienceFilters: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    templateKey: {
      type: String,
      default: '',
    },
    stylePreset: {
      type: String,
      default: 'minimal_clean',
    },
    subject: {
      type: String,
      required: true,
    },
    previewText: {
      type: String,
      default: '',
    },
    htmlBody: {
      type: String,
      required: true,
    },
    textBody: {
      type: String,
      default: '',
    },
    blocks: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    senderName: {
      type: String,
      default: '',
    },
    senderEmail: {
      type: String,
      default: '',
    },
    replyToEmail: {
      type: String,
      default: '',
    },
    headerSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    footerSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    status: {
      type: String,
      enum: ['draft', 'queued', 'sending', 'paused', 'sent', 'cancelled', 'failed'],
      default: 'draft',
      index: true,
    },
    scheduledFor: {
      type: Date,
      default: Date.now,
    },
    estimatedRecipients: {
      type: Number,
      default: 0,
    },
    totalBatches: {
      type: Number,
      default: 0,
    },
    completedBatches: {
      type: Number,
      default: 0,
    },
    queuedCount: {
      type: Number,
      default: 0,
    },
    acceptedCount: {
      type: Number,
      default: 0,
    },
    deliveredCount: {
      type: Number,
      default: 0,
    },
    bouncedCount: {
      type: Number,
      default: 0,
    },
    openedCount: {
      type: Number,
      default: 0,
    },
    clickedCount: {
      type: Number,
      default: 0,
    },
    unsubscribedCount: {
      type: Number,
      default: 0,
    },
    sentCount: {
      type: Number,
      default: 0,
    },
    failedCount: {
      type: Number,
      default: 0,
    },
    skippedCount: {
      type: Number,
      default: 0,
    },
    pausedAt: {
      type: Date,
      default: null,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  { timestamps: true }
);

emailCampaignSchema.index({ createdAt: -1 });

export const EmailCampaign = mongoose.model('EmailCampaign', emailCampaignSchema);
