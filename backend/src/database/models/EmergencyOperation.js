import mongoose from 'mongoose';

const emergencyOperationSchema = new mongoose.Schema(
  {
    operationType: {
      type: String,
      enum: [
        'disable_meeting_creation',
        'disable_public_links',
        'maintenance_mode',
        'suspend_user',
        'terminate_meeting',
        'revoke_compromised_sessions',
        'disable_integrations',
        'feature_toggle',
        'restore_platform',
      ],
      required: true,
      index: true,
    },
    reason: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
    },
    targetId: {
      type: String,
      default: '',
    },
    previousState: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    newState: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    active: {
      type: Boolean,
      default: true,
      index: true,
    },
    executedByUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    ghostSessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'OwnerGhostSession',
      default: null,
    },
    restoredAt: {
      type: Date,
      default: null,
    },
    restoredByUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

emergencyOperationSchema.index({ createdAt: -1 });

export const EmergencyOperation = mongoose.model('EmergencyOperation', emergencyOperationSchema);
