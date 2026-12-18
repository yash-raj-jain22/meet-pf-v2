import mongoose from 'mongoose';

const meetingNoteSchema = new mongoose.Schema(
  {
    meetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      trim: true,
      maxlength: 140,
      default: '',
    },
    content: {
      type: String,
      maxlength: 20000,
      default: '',
    },
  },
  { timestamps: true }
);

// Strict per-user isolation: each participant/host has at most one private note document per meeting
meetingNoteSchema.index({ meetingId: 1, userId: 1 }, { unique: true });

export const MeetingNote = mongoose.model('MeetingNote', meetingNoteSchema);
