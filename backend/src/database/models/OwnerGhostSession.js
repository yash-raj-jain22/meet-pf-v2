import mongoose from 'mongoose';

const ownerGhostSessionSchema = new mongoose.Schema(
  {
    ownerUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    tokenHash: {
      type: String,
      required: true,
      unique: true,
    },
    reason: {
      type: String,
      trim: true,
      maxlength: 300,
      default: 'Platform administration',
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
    status: {
      type: String,
      enum: ['active', 'ended', 'revoked', 'expired'],
      default: 'active',
      index: true,
    },
    mfaVerified: {
      type: Boolean,
      default: false,
    },
    activatedAt: {
      type: Date,
      default: Date.now,
    },
    lastActiveAt: {
      type: Date,
      default: Date.now,
    },
    lastVerifiedAuthAt: {
      type: Date,
      default: Date.now,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },
    endedAt: {
      type: Date,
      default: null,
    },
    endedReason: {
      type: String,
      default: '',
    },
    revokedByUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

ownerGhostSessionSchema.index({ ownerUserId: 1, status: 1, expiresAt: 1 });

export const OwnerGhostSession = mongoose.model('OwnerGhostSession', ownerGhostSessionSchema);
