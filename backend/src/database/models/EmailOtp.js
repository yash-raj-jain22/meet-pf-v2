import mongoose from 'mongoose';

const emailOtpSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    purpose: {
      type: String,
      enum: ['register_verify', 'login_otp', 'email_change', 'sensitive_action', 'google_link'],
      required: true,
      index: true,
    },
    codeHash: {
      type: String,
      required: true,
    },
    salt: {
      type: String,
      required: true,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    maxAttempts: {
      type: Number,
      default: 5,
    },
    resendAvailableAt: {
      type: Date,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    usedAt: {
      type: Date,
      default: null,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    ipAddress: {
      type: String,
      default: '',
    },
  },
  { timestamps: true }
);

emailOtpSchema.index({ email: 1, purpose: 1, createdAt: -1 });
// Purge expired/used OTP records automatically 1 hour after expiry
emailOtpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 3600 });

export const EmailOtp = mongoose.model('EmailOtp', emailOtpSchema);
