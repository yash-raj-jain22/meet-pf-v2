import mongoose from 'mongoose';

const policyAcceptanceSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    userEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    userName: {
      type: String,
      trim: true,
      default: '',
    },
    documentSlug: {
      type: String,
      enum: ['registration_bundle', 'terms', 'privacy-policy', 'recording-policy'],
      default: 'registration_bundle',
      index: true,
    },
    termsVersion: {
      type: String,
      trim: true,
      default: '',
    },
    privacyVersion: {
      type: String,
      trim: true,
      default: '',
    },
    recordingPolicyVersion: {
      type: String,
      trim: true,
      default: '',
    },
    acceptedAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    source: {
      type: String,
      enum: ['register', 'google_signin', 'settings', 'reacceptance'],
      default: 'register',
    },
    ipAddress: {
      type: String,
      default: '',
    },
    userAgent: {
      type: String,
      default: '',
      maxlength: 400,
    },
  },
  { timestamps: true }
);

policyAcceptanceSchema.index({ userId: 1, acceptedAt: -1 });
policyAcceptanceSchema.index({ termsVersion: 1, privacyVersion: 1, acceptedAt: -1 });

export const PolicyAcceptance = mongoose.model('PolicyAcceptance', policyAcceptanceSchema);
