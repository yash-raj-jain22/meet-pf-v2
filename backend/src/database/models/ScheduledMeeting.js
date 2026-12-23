import mongoose from 'mongoose';
import { ACCESS_POLICY, SCREEN_SHARE_POLICY } from '../../constants/index.js';

const scheduledMeetingSchema = new mongoose.Schema(
  {
    hostId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 140,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: '',
    },
    meetingCode: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    activeMeetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      default: null,
    },
    startTime: {
      type: Date,
      required: true,
      index: true,
    },
    endTime: {
      type: Date,
      required: true,
    },
    durationMinutes: {
      type: Number,
      required: true,
      min: 5,
      max: 1440,
      default: 60,
    },
    timezone: {
      type: String,
      required: true,
      default: 'UTC',
    },
    recurrence: {
      frequency: {
        type: String,
        enum: ['none', 'daily', 'weekly', 'monthly', 'custom'],
        default: 'none',
      },
      interval: { type: Number, min: 1, max: 365, default: 1 },
      daysOfWeek: { type: [Number], default: [] }, // 0=Sun..6=Sat
      endDate: { type: Date, default: null },
      occurrences: { type: Number, min: 1, max: 200, default: null },
    },
    invitees: {
      type: [
        {
          email: { type: String, required: true, lowercase: true, trim: true },
          name: { type: String, trim: true, default: '' },
          _id: false,
        },
      ],
      default: [],
    },
    settings: {
      hasPasscode: { type: Boolean, default: false },
      passcodeHash: { type: String, select: false, default: '' },
      accessPolicy: {
        type: String,
        enum: Object.values(ACCESS_POLICY),
        default: ACCESS_POLICY.OPEN,
      },
      waitingRoomEnabled: { type: Boolean, default: false },
      joinBeforeHost: { type: Boolean, default: true },
      muteOnEntry: { type: Boolean, default: false },
      defaultVideoOn: { type: Boolean, default: true },
      screenShareMode: {
        type: String,
        enum: Object.values(SCREEN_SHARE_POLICY),
        default: SCREEN_SHARE_POLICY.EVERYONE,
      },
    },
    reminderMinutesBefore: {
      type: Number,
      default: 15,
      min: 0,
      max: 10080,
    },
    reminderConfig: {
      mode: {
        type: String,
        enum: ['default', 'custom', 'disabled'],
        default: 'default',
      },
      timings: {
        type: [Number],
        default: [],
      },
      channels: {
        email: { type: Boolean, default: true },
        inApp: { type: Boolean, default: true },
        browser: { type: Boolean, default: true },
      },
    },
    status: {
      type: String,
      enum: ['upcoming', 'completed', 'cancelled'],
      default: 'upcoming',
      index: true,
    },
    nextOccurrenceAt: {
      type: Date,
      default: null,
      index: true,
    },
  },
  { timestamps: true }
);

scheduledMeetingSchema.index({ hostId: 1, status: 1, startTime: 1 });

export const ScheduledMeeting = mongoose.model('ScheduledMeeting', scheduledMeetingSchema);
