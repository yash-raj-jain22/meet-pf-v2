import mongoose from 'mongoose';

const adminAuditLogSchema = new mongoose.Schema(
  {
    actorUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    actorEmail: {
      type: String,
      required: true,
    },
    actorName: {
      type: String,
      required: true,
    },
    sessionId: {
      type: String,
      default: '',
      index: true,
    },
    action: {
      type: String,
      required: true,
      index: true,
    },
    targetType: {
      type: String,
      enum: [
        'user',
        'meeting',
        'recording',
        'file',
        'legal',
        'system',
        'ghost_session',
        'security_case',
        'emergency',
        'participant',
      ],
      required: true,
    },
    targetId: {
      type: String,
      default: '',
    },
    targetLabel: {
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
    reason: {
      type: String,
      default: '',
    },
    result: {
      type: String,
      enum: ['success', 'failed', 'denied'],
      default: 'success',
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

adminAuditLogSchema.index({ createdAt: -1 });
adminAuditLogSchema.index({ actorUserId: 1, createdAt: -1 });
adminAuditLogSchema.index({ targetType: 1, targetId: 1, createdAt: -1 });

// Enforce append-only tamper resistance on audit logs
function preventAuditMutation() {
  throw new Error('AdminAuditLog records are append-only and cannot be modified or deleted.');
}
for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate', 'deleteOne', 'deleteMany', 'findOneAndDelete']) {
  adminAuditLogSchema.pre(op, preventAuditMutation);
}

export const AdminAuditLog = mongoose.model('AdminAuditLog', adminAuditLogSchema);
