import mongoose from 'mongoose';

const meetingAuditEventSchema = new mongoose.Schema(
  {
    meetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      index: true,
    },
    actorIdentity: {
      type: String,
      required: true,
    },
    actorName: {
      type: String,
      required: true,
    },
    action: {
      type: String,
      required: true,
      index: true,
    },
    targetIdentity: {
      type: String,
      default: '',
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + 180 * 24 * 60 * 60 * 1000),
    },
  },
  { timestamps: true }
);

meetingAuditEventSchema.index({ meetingId: 1, createdAt: -1 });
meetingAuditEventSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const MeetingAuditEvent = mongoose.model('MeetingAuditEvent', meetingAuditEventSchema);
