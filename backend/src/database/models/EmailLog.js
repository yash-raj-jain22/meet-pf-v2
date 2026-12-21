import mongoose from 'mongoose';

const emailAttemptSchema = new mongoose.Schema(
  {
    provider: { type: String, default: '' },
    status: { type: String, default: '' },
    errorCode: { type: String, default: '' },
    errorMessage: { type: String, default: '' },
    ambiguousDelivery: { type: Boolean, default: false },
    durationMs: { type: Number, default: 0 },
    attemptedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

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
    replyTo: {
      type: String,
      default: '',
    },
    senderSource: {
      type: String,
      default: '',
    },
    subject: {
      type: String,
      required: true,
    },
    category: {
      type: String,
      enum: ['transactional', 'otp', 'newsletter', 'marketing', 'meeting_reminder', 'security', 'app_update'],
      default: 'transactional',
      index: true,
    },
    priority: {
      type: String,
      enum: ['high', 'normal', 'low'],
      default: 'normal',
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
      enum: ['brevo', 'gmail_api', 'gmail_smtp', 'custom_test', 'none'],
      default: 'none',
      index: true,
    },
    fallbackUsed: {
      type: Boolean,
      default: false,
    },
    status: {
      type: String,
      enum: [
        'queued',
        'sent',
        'accepted',
        'delivered',
        'opened',
        'clicked',
        'bounced',
        'failed',
        'suppressed',
        'skipped',
        'ambiguous',
        'unknown',
      ],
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
    attempts: {
      type: [emailAttemptSchema],
      default: [],
    },
    sentAt: {
      type: Date,
      default: null,
    },
    deliveredAt: {
      type: Date,
      default: null,
    },
    bouncedAt: {
      type: Date,
      default: null,
    },
    openedAt: {
      type: Date,
      default: null,
    },
    clickedAt: {
      type: Date,
      default: null,
    },
    unsubscribedAt: {
      type: Date,
      default: null,
    },
    openedCount: {
      type: Number,
      default: 0,
    },
    clickedCount: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

emailLogSchema.index({ createdAt: -1 });
emailLogSchema.index({ status: 1, createdAt: -1 });

export const EmailLog = mongoose.model('EmailLog', emailLogSchema);
