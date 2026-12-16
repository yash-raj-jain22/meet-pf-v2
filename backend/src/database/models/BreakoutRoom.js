import mongoose from 'mongoose';

const breakoutRoomSchema = new mongoose.Schema(
  {
    meetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    livekitRoomName: {
      type: String,
      required: true,
      unique: true,
    },
    assignedIdentities: {
      type: [String],
      default: [],
    },
    allowSelfSelect: {
      type: Boolean,
      default: false,
    },
    status: {
      type: String,
      enum: ['open', 'closed'],
      default: 'open',
      index: true,
    },
    durationSec: {
      type: Number,
      default: null,
    },
    closesAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

breakoutRoomSchema.index({ meetingId: 1, status: 1 });

export const BreakoutRoom = mongoose.model('BreakoutRoom', breakoutRoomSchema);
