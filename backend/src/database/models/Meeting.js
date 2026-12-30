import mongoose from 'mongoose';
import {
  ACCESS_POLICY,
  MEETING_STATUS,
  SCREEN_SHARE_POLICY,
} from '../../constants/index.js';

const whiteboardElementSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    type: {
      type: String,
      enum: ['pen', 'highlighter', 'rect', 'circle', 'line', 'arrow', 'text'],
      required: true,
    },
    authorIdentity: { type: String, required: true },
    color: { type: String, default: '#2563EB' },
    strokeWidth: { type: Number, default: 3 },
    points: { type: [{ x: Number, y: Number }], default: [] },
    x: Number,
    y: Number,
    width: Number,
    height: Number,
    text: String,
    createdAt: { type: Number, default: () => Date.now() },
  },
  { _id: false }
);

const meetingSchema = new mongoose.Schema(
  {
    meetingCode: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 140,
      default: 'Meridian Meeting',
    },
    description: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: '',
    },
    hostId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    originalHostId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    coHostIds: {
      type: [mongoose.Schema.Types.ObjectId],
      ref: 'User',
      default: [],
    },
    type: {
      type: String,
      enum: ['instant', 'scheduled', 'personal'],
      default: 'instant',
    },
    status: {
      type: String,
      enum: Object.values(MEETING_STATUS),
      default: MEETING_STATUS.WAITING,
      index: true,
    },
    livekitRoomName: {
      type: String,
      required: true,
      unique: true,
    },
    scheduledMeetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ScheduledMeeting',
      default: null,
    },
    passcodeHash: {
      type: String,
      select: false,
      default: '',
    },
    hasPasscode: {
      type: Boolean,
      default: false,
    },
    accessPolicy: {
      type: String,
      enum: Object.values(ACCESS_POLICY),
      default: ACCESS_POLICY.OPEN,
    },
    waitingRoomEnabled: {
      type: Boolean,
      default: false,
    },
    joinBeforeHost: {
      type: Boolean,
      default: true,
    },
    isLocked: {
      type: Boolean,
      default: false,
    },
    spotlightIdentity: {
      type: String,
      default: '',
    },
    publicLinkDisabled: {
      type: Boolean,
      default: false,
    },
    suspendedAt: {
      type: Date,
      default: null,
    },
    suspendedReason: {
      type: String,
      default: '',
    },
    suspendedByOwnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    reportedCount: {
      type: Number,
      default: 0,
    },
    lastReportedAt: {
      type: Date,
      default: null,
    },
    audioPolicy: {
      muteOnEntry: { type: Boolean, default: false },
      allowSelfUnmute: { type: Boolean, default: true },
      allowedSpeakerIdentities: { type: [String], default: [] },
    },
    videoPolicy: {
      allowVideo: { type: Boolean, default: true },
      defaultVideoOn: { type: Boolean, default: true },
      defaultQuality: {
        type: String,
        enum: ['auto', 'low', 'standard', 'hd', 'full_hd'],
        default: 'auto',
      },
    },
    screenSharePolicy: {
      mode: {
        type: String,
        enum: Object.values(SCREEN_SHARE_POLICY),
        default: SCREEN_SHARE_POLICY.EVERYONE,
      },
      allowedSharerIdentities: { type: [String], default: [] },
      activeSharerIdentity: { type: String, default: '' },
      activeSharerConnectionId: { type: String, default: '' },
    },
    chatPolicy: {
      enabled: { type: Boolean, default: true },
      allowPrivate: { type: Boolean, default: true },
      allowAttachments: { type: Boolean, default: true },
      announcementsOnly: { type: Boolean, default: false },
    },
    activitiesPolicy: {
      reactionsEnabled: { type: Boolean, default: true },
      raiseHandEnabled: { type: Boolean, default: true },
      pollsEnabled: { type: Boolean, default: true },
      qaEnabled: { type: Boolean, default: true },
      qaModerationEnabled: { type: Boolean, default: false },
      whiteboardEnabled: { type: Boolean, default: true },
      whiteboardAllowParticipants: { type: Boolean, default: true },
    },
    recordingState: {
      type: String,
      enum: ['idle', 'starting', 'recording', 'paused', 'stopping', 'processing'],
      default: 'idle',
    },
    recordingPolicy: {
      mode: {
        type: String,
        enum: ['host_only', 'host_and_cohosts', 'disabled'],
        default: 'host_only',
      },
    },
    activeRecordingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Recording',
      default: null,
    },
    chatSeq: {
      type: Number,
      default: 0,
    },
    whiteboard: {
      version: { type: Number, default: 0 },
      elements: { type: [whiteboardElementSchema], default: [] },
    },
    blockedUserIds: {
      type: [mongoose.Schema.Types.ObjectId],
      default: [],
    },
    blockedGuestKeys: {
      type: [String],
      default: [],
    },
    archivedByUserIds: {
      type: [mongoose.Schema.Types.ObjectId],
      default: [],
    },
    hostDisconnectedAt: {
      type: Date,
      default: null,
    },
    hostReconnectGraceUntil: {
      type: Date,
      default: null,
      index: true,
    },
    emptyRoomSince: {
      type: Date,
      default: null,
    },
    emptyRoomGraceUntil: {
      type: Date,
      default: null,
      index: true,
    },
    emptyRoomVersion: {
      type: Number,
      default: 0,
    },
    lastActivityAt: {
      type: Date,
      default: Date.now,
      index: true,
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
      default: null,
    },
  },
  { timestamps: true }
);

meetingSchema.index({ hostId: 1, createdAt: -1 });
meetingSchema.index({ status: 1, updatedAt: -1 });
meetingSchema.index({ status: 1, hostReconnectGraceUntil: 1 });
meetingSchema.index({ status: 1, emptyRoomGraceUntil: 1 });

export const Meeting = mongoose.model('Meeting', meetingSchema);
