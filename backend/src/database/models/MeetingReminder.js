import mongoose from 'mongoose';

const meetingReminderSchema = new mongoose.Schema(
  {
    scheduledMeetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ScheduledMeeting',
      required: true,
      index: true,
    },
    meetingCode: {
      type: String,
      required: true,
      index: true,
    },
    meetingTitle: {
      type: String,
      default: '',
    },
    meetingStartTime: {
      type: Date,
      required: true,
    },
    meetingEndTime: {
      type: Date,
      required: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    recipientEmail: {
      type: String,
      lowercase: true,
      trim: true,
      default: '',
      index: true,
    },
    recipientName: {
      type: String,
      default: '',
    },
    recipientRole: {
      type: String,
      enum: ['host', 'invitee'],
      default: 'invitee',
    },
    recipientTimezone: {
      type: String,
      default: 'UTC',
    },
    minutesBefore: {
      type: Number,
      required: true,
      min: 1,
      max: 10080,
    },
    channel: {
      type: String,
      enum: ['email', 'in_app', 'browser'],
      required: true,
      index: true,
    },
    scheduledFor: {
      type: Date,
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: [
        'pending',
        'processing',
        'accepted',
        'delivered',
        'failed',
        'cancelled',
        'skipped',
      ],
      default: 'pending',
      index: true,
    },
    attemptCount: {
      type: Number,
      default: 0,
    },
    maxAttempts: {
      type: Number,
      default: 3,
      min: 1,
      max: 10,
    },
    lastAttemptAt: {
      type: Date,
      default: null,
    },
    nextRetryAt: {
      type: Date,
      default: null,
      index: true,
    },
    lockedAt: {
      type: Date,
      default: null,
    },
    lockedBy: {
      type: String,
      default: null,
    },
    leaseExpiresAt: {
      type: Date,
      default: null,
      index: true,
    },
    deliveryResult: {
      messageId: { type: String, default: '' },
      emailLogId: { type: mongoose.Schema.Types.ObjectId, ref: 'EmailLog', default: null },
      notificationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Notification', default: null },
      provider: { type: String, default: '' },
      providerStatus: { type: String, default: '' },
      providerResponse: { type: String, default: '' },
      lateRecovery: { type: Boolean, default: false },
      skippedReason: { type: String, default: '' },
    },
    lastError: {
      type: String,
      default: '',
    },
    deliveredAt: {
      type: Date,
      default: null,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    cancelReason: {
      type: String,
      default: '',
    },
    idempotencyKey: {
      type: String,
      required: true,
      unique: true,
    },
  },
  { timestamps: true }
);

meetingReminderSchema.index({ status: 1, scheduledFor: 1, nextRetryAt: 1 });
meetingReminderSchema.index({ status: 1, leaseExpiresAt: 1 });
meetingReminderSchema.index({ scheduledMeetingId: 1, status: 1 });
meetingReminderSchema.index({ userId: 1, status: 1, scheduledFor: 1 });
meetingReminderSchema.index({ 'deliveryResult.messageId': 1 }, { sparse: true });
meetingReminderSchema.index({ 'deliveryResult.emailLogId': 1 }, { sparse: true });
meetingReminderSchema.index({ createdAt: -1 });

export const MeetingReminder = mongoose.model('MeetingReminder', meetingReminderSchema);
