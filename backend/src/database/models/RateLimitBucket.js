import mongoose from 'mongoose';

const rateLimitBucketSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    category: {
      type: String,
      required: true,
      index: true,
    },
    count: {
      type: Number,
      default: 0,
    },
    windowStart: {
      type: Date,
      required: true,
    },
    expireAt: {
      type: Date,
      required: true,
    },
  },
  { timestamps: false }
);

rateLimitBucketSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export const RateLimitBucket = mongoose.model('RateLimitBucket', rateLimitBucketSchema);
