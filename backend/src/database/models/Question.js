import mongoose from 'mongoose';

const questionSchema = new mongoose.Schema(
  {
    meetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      index: true,
    },
    authorIdentity: {
      type: String,
      required: true,
    },
    authorName: {
      type: String,
      required: true,
      maxlength: 80,
    },
    text: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },
    status: {
      type: String,
      enum: ['pending', 'approved', 'answered', 'deleted'],
      default: 'approved',
      index: true,
    },
    upvoterIdentities: {
      type: [String],
      default: [],
    },
    upvoteCount: {
      type: Number,
      default: 0,
    },
    answerText: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: '',
    },
    answeredByName: {
      type: String,
      default: '',
    },
    answeredAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

questionSchema.index({ meetingId: 1, status: 1, upvoteCount: -1, createdAt: 1 });

export const Question = mongoose.model('Question', questionSchema);
