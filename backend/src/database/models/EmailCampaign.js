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
      enum: ['app_update', 'newsletter', 'security'],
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
      ],
      required: true,
    },
    audienceFilters: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    subject: {
      type: String,
      required: true,
    },
    htmlBody: {
      type: String,
      required: true,
    },
    textBody: {
      type: String,
      default: '',
    },
    status: {
      type: String,
      enum: ['draft', 'queued', 'sending', 'sent', 'cancelled', 'failed'],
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
