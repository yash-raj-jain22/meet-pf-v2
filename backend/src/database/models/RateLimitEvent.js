import mongoose from 'mongoose';

const rateLimitEventSchema = new mongoose.Schema(
  {
    category: {
      type: String,
      required: true,
      index: true,
    },
    key: {
      type: String,
      required: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    ipAddress: {
      type: String,
      default: '',
      index: true,
    },
    meetingCode: {
      type: String,
      default: '',
    },
    route: {
      type: String,
      default: '',
    },
    limit: {
      type: Number,
      required: true,
    },
    count: {
      type: Number,
      required: true,
    },
    retryAfterSec: {
      type: Number,
      default: 60,
    },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + 30 * 86400_000),
    },
  },
  { timestamps: true }
);

rateLimitEventSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
rateLimitEventSchema.index({ createdAt: -1 });

export const RateLimitEvent = mongoose.model('RateLimitEvent', rateLimitEventSchema);
