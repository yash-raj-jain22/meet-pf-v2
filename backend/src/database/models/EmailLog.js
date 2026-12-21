import mongoose from 'mongoose';

const emailLogSchema = new mongoose.Schema(
  {
    messageId: {
      type: String,
      default: '',
      index: true,
    },
    idempotencyKey: {
      type: String,
      sparse: true,
      unique: true,
    },
    to: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    from: {
      type: String,
      default: '',
    },
    subject: {
      type: String,
      required: true,
    },
    category: {
      type: String,
      enum: ['transactional', 'newsletter', 'meeting_reminder', 'security', 'app_update'],
      default: 'transactional',
      index: true,
    },
    templateKey: {
      type: String,
      default: '',
      index: true,
    },
    campaignId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'EmailCampaign',
      default: null,
      index: true,
    },
    provider: {
      type: String,
      enum: ['brevo', 'gmail_smtp', 'custom_test', 'none'],
      default: 'none',
      index: true,
    },
    fallbackUsed: {
      type: Boolean,
      default: false,
    },
    status: {
      type: String,
      enum: ['queued', 'sent', 'accepted', 'delivered', 'bounced', 'failed', 'suppressed', 'skipped', 'unknown'],
      default: 'queued',
      index: true,
    },
    providerResponse: {
      type: String,
      default: '',
    },
    errorMessage: {
      type: String,
      default: '',
    },
    retryCount: {
      type: Number,
      default: 0,
    },
    sentAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

emailLogSchema.index({ createdAt: -1 });
emailLogSchema.index({ status: 1, createdAt: -1 });

export const EmailLog = mongoose.model('EmailLog', emailLogSchema);
