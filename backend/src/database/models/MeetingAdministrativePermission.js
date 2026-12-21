import mongoose from 'mongoose';

const meetingAdministrativePermissionSchema = new mongoose.Schema(
  {
    meetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      index: true,
    },
    meetingCode: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    ownerUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    ghostSessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'OwnerGhostSession',
      required: true,
    },
    originalHostId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    currentHostId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    interventionType: {
      type: String,
      enum: ['host_control_access', 'security_intervention', 'lifecycle_override'],
      default: 'host_control_access',
    },
    reason: {
      type: String,
      trim: true,
      maxlength: 400,
      default: 'Authorized owner meeting oversight',
    },
    grantedAuthorities: {
      type: [String],
      default: [
        'participants',
        'audio',
        'video',
        'screen_share',
        'chat',
        'security',
        'recording',
        'lifecycle',
        'host_config',
      ],
    },
    status: {
      type: String,
      enum: ['active', 'ended'],
      default: 'active',
      index: true,
    },
    startedAt: {
      type: Date,
      default: Date.now,
    },
    endedAt: {
      type: Date,
      default: null,
    },
    actionsCount: {
      type: Number,
      default: 0,
    },
    lastActionAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

meetingAdministrativePermissionSchema.index({ meetingCode: 1, ownerUserId: 1, status: 1 });

export const MeetingAdministrativePermission = mongoose.model(
  'MeetingAdministrativePermission',
  meetingAdministrativePermissionSchema
);
