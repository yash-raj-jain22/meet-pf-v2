import mongoose from 'mongoose';

const newsletterSubscriberSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    name: {
      type: String,
      trim: true,
      maxlength: 80,
      default: '',
    },
    status: {
      type: String,
      enum: ['pending_verification', 'subscribed', 'unsubscribed', 'bounced', 'suppressed'],
      default: 'pending_verification',
      index: true,
    },
    consentGiven: {
      type: Boolean,
      required: true,
      default: false,
    },
    consentTimestamp: {
      type: Date,
      default: Date.now,
    },
    consentSource: {
      type: String,
      enum: ['homepage', 'register', 'login', 'dashboard', 'preference_center', 'admin'],
      default: 'homepage',
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    verificationTokenHash: {
      type: String,
      select: false,
      default: '',
    },
    verificationExpiresAt: {
      type: Date,
      select: false,
      default: null,
    },
    manageTokenVersion: {
      type: Number,
      default: 1,
    },
    preferences: {
      productUpdates: { type: Boolean, default: true },
      featureAnnouncements: { type: Boolean, default: true },
      newsletters: { type: Boolean, default: true },
      occasionalPromotions: { type: Boolean, default: false },
    },
    segments: {
      type: [String],
      default: ['general'],
      index: true,
    },
    suppressed: {
      type: Boolean,
      default: false,
      index: true,
    },
    suppressionReason: {
      type: String,
      default: '',
    },
    suppressedAt: {
      type: Date,
      default: null,
    },
    verifiedAt: {
      type: Date,
      default: null,
    },
    unsubscribedAt: {
      type: Date,
      default: null,
    },
    unsubscribeReason: {
      type: String,
      default: '',
      maxlength: 300,
    },
  },
  { timestamps: true }
);

newsletterSubscriberSchema.index({ status: 1, suppressed: 1, createdAt: -1 });

export const NewsletterSubscriber = mongoose.model(
  'NewsletterSubscriber',
  newsletterSubscriberSchema
);
