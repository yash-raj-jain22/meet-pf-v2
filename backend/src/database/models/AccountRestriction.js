import mongoose from 'mongoose';

const accountRestrictionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: ['suspend', 'temp_lock', 'mfa_reenroll', 'feature_limit'],
      required: true,
      index: true,
    },
    reason: {
      type: String,
      required: true,
      trim: true,
      maxlength: 400,
    },
    active: {
      type: Boolean,
      default: true,
      index: true,
    },
    expiresAt: {
      type: Date,
      default: null,
    },
    restrictions: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    appliedByOwnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    ghostSessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'OwnerGhostSession',
      default: null,
    },
    liftedByOwnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    liftedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

accountRestrictionSchema.index({ userId: 1, active: 1 });

export const AccountRestriction = mongoose.model('AccountRestriction', accountRestrictionSchema);
