import mongoose from 'mongoose';
import { PARTICIPANT_ROLE, PARTICIPANT_STATUS } from '../../constants/index.js';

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
    avatarColor: {
      type: String,
      default: '#2563EB',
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
meetingParticipantSchema.index({ userId: 1, joinedAt: -1 });

export const MeetingParticipant = mongoose.model('MeetingParticipant', meetingParticipantSchema);
