import mongoose from 'mongoose';

const pollResponseSchema = new mongoose.Schema(
  {
    pollId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Poll',
      required: true,
      index: true,
    },
    meetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      index: true,
    },
    voterIdentity: {
      type: String,
      required: true,
    },
    voterName: {
      type: String,
      default: '',
    },
    selectedOptionIds: {
      type: [String],
      required: true,
    },
  },
  { timestamps: true }
);

pollResponseSchema.index({ pollId: 1, voterIdentity: 1 }, { unique: true });

export const PollResponse = mongoose.model('PollResponse', pollResponseSchema);
