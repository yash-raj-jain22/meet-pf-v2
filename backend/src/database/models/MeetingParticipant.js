import mongoose from 'mongoose';
import { PARTICIPANT_ROLE, PARTICIPANT_STATUS, PRESENCE_STATE } from '../../constants/index.js';

const meetingParticipantSchema = new mongoose.Schema(
  {
    meetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      index: true,
    },
    participantIdentity: {
      type: String,
      required: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    guestKey: {
      type: String,
      default: '',
    },
    displayName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    avatarUrl: {
      type: String,
      default: '',
    },
    avatarColor: {
      type: String,
      default: '#2563EB',
    },
    isObserver: {
      type: Boolean,
      default: false,
    },
    observerAdminName: {
      type: String,
      default: '',
    },
    role: {
      type: String,
      enum: Object.values(PARTICIPANT_ROLE),
      default: PARTICIPANT_ROLE.PARTICIPANT,
    },
    status: {
      type: String,
      enum: Object.values(PARTICIPANT_STATUS),
      default: PARTICIPANT_STATUS.WAITING,
      index: true,
    },
    presenceState: {
      type: String,
      enum: Object.values(PRESENCE_STATE),
      default: PRESENCE_STATE.JOINING,
      index: true,
    },
    presenceVersion: {
      type: Number,
      default: 0,
    },
    lastHeartbeatAt: {
      type: Date,
      default: null,
      index: true,
    },
    lastConnectedAt: {
      type: Date,
      default: null,
    },
    disconnectedAt: {
      type: Date,
      default: null,
    },
    reconnectGraceUntil: {
      type: Date,
      default: null,
      index: true,
    },
    activeSocketIds: {
      type: [String],
      default: [],
    },
    activeConnections: {
      type: [
        {
          connectionId: { type: String, required: true },
          socketId: { type: String, default: '' },
          joinedAt: { type: Date, default: Date.now },
          lastSeenAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    leftReason: {
      type: String,
      default: '',
    },
    isMuted: {
      type: Boolean,
      default: false,
    },
    isCameraOff: {
      type: Boolean,
      default: false,
    },
    isHandRaised: {
      type: Boolean,
      default: false,
    },
    handRaisedAt: {
      type: Date,
      default: null,
    },
    isScreenSharing: {
      type: Boolean,
      default: false,
    },
    canSpeak: {
      type: Boolean,
      default: true,
    },
    canShareVideo: {
      type: Boolean,
      default: true,
    },
    canShareScreen: {
      type: Boolean,
      default: true,
    },
    canChat: {
      type: Boolean,
      default: true,
    },
    restrictedByOwner: {
      type: Boolean,
      default: false,
    },
    restrictionReason: {
      type: String,
      default: '',
    },
    connectionQuality: {
      type: String,
      enum: ['excellent', 'good', 'poor', 'lost', 'unknown'],
      default: 'unknown',
    },
    activeBreakoutRoomId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'BreakoutRoom',
      default: null,
    },
    joinedAt: {
      type: Date,
      default: null,
    },
    leftAt: {
      type: Date,
      default: null,
    },
    totalDurationSec: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

meetingParticipantSchema.index({ meetingId: 1, participantIdentity: 1 }, { unique: true });
meetingParticipantSchema.index({ meetingId: 1, status: 1 });
meetingParticipantSchema.index({ status: 1, reconnectGraceUntil: 1 });
meetingParticipantSchema.index({ status: 1, lastHeartbeatAt: 1 });
meetingParticipantSchema.index({ userId: 1, joinedAt: -1 });

export const MeetingParticipant = mongoose.model('MeetingParticipant', meetingParticipantSchema);
