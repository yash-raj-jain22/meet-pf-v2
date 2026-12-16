import mongoose from 'mongoose';

const meetingInvitationSchema = new mongoose.Schema(
  {
    meetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      default: null,
      index: true,
    },
    scheduledMeetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ScheduledMeeting',
      default: null,
      index: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    name: {
      type: String,
      trim: true,
      default: '',
    },
    inviteeUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    tokenHash: {
      type: String,
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'declined', 'expired'],
      default: 'pending',
    },
    sentAt: {
      type: Date,
      default: null,
    },
    reminderSentAt: {
      type: Date,
      default: null,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  { timestamps: true }
);

meetingInvitationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
meetingInvitationSchema.index({ meetingId: 1, email: 1 });

export const MeetingInvitation = mongoose.model('MeetingInvitation', meetingInvitationSchema);
