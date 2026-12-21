import mongoose from 'mongoose';

const supportAccessSessionSchema = new mongoose.Schema(
  {
    supportAdminId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    supportAdminEmail: {
      type: String,
      required: true,
    },
    supportAdminName: {
      type: String,
      required: true,
    },
    targetType: {
      type: String,
      enum: ['meeting', 'recording', 'user_account'],
      required: true,
      index: true,
    },
    mode: {
      type: String,
      enum: ['observer', 'emergency_intervention'],
      default: 'observer',
      index: true,
    },
    targetId: {
      type: String,
      required: true,
      index: true,
    },
    targetUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    reason: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    permissionBasis: {
      type: String,
      enum: ['host_consent', 'owner_consent', 'admin_metadata_only', 'emergency_policy'],
      required: true,
    },
    verifiedAuthAt: {
      type: Date,
      default: null,
    },
    status: {
      type: String,
      enum: ['requested', 'approved', 'denied', 'active', 'ended', 'expired', 'revoked'],
      default: 'requested',
      index: true,
    },
    approvedByUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    approvedAt: {
      type: Date,
      default: null,
    },
    startedAt: {
      type: Date,
      default: null,
    },
    endedAt: {
      type: Date,
      default: null,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },
    actionsPerformed: {
      type: [String],
      default: [],
    },
  },
  { timestamps: true }
);

supportAccessSessionSchema.index({ createdAt: -1 });

export const SupportAccessSession = mongoose.model(
  'SupportAccessSession',
  supportAccessSessionSchema
);
