import mongoose from 'mongoose';

const pollOptionSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    label: { type: String, required: true, trim: true, maxlength: 200 },
    votesCount: { type: Number, default: 0 },
  },
  { _id: false }
);

const pollSchema = new mongoose.Schema(
  {
    meetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      index: true,
    },
    createdByIdentity: {
      type: String,
      required: true,
    },
    createdByName: {
      type: String,
      required: true,
    },
    question: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    type: {
      type: String,
      enum: ['single', 'multiple'],
      default: 'single',
    },
    options: {
      type: [pollOptionSchema],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length >= 2 && arr.length <= 10,
        message: 'Polls must have between 2 and 10 options',
      },
    },
    isAnonymous: {
      type: Boolean,
      default: false,
    },
    showResultsMode: {
      type: String,
      enum: ['live', 'after_close'],
      default: 'live',
    },
    status: {
      type: String,
      enum: ['draft', 'live', 'paused', 'closed'],
      default: 'live',
      index: true,
    },
    durationSec: {
      type: Number,
      default: null,
      min: 10,
      max: 86400,
    },
    closesAt: {
      type: Date,
      default: null,
    },
    totalVotes: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

pollSchema.index({ meetingId: 1, createdAt: -1 });

export const Poll = mongoose.model('Poll', pollSchema);
