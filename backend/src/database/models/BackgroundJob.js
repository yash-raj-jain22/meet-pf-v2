import mongoose from 'mongoose';
import { JOB_PRIORITY, JOB_STATUS, JOB_TYPE } from '../../constants/index.js';

const backgroundJobSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: Object.values(JOB_TYPE),
      required: true,
      index: true,
    },
    priority: {
      type: Number,
      default: JOB_PRIORITY.NORMAL,
      index: true,
    },
    idempotencyKey: {
      type: String,
      sparse: true,
      unique: true,
    },
    payload: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    status: {
      type: String,
      enum: Object.values(JOB_STATUS),
      default: JOB_STATUS.PENDING,
      index: true,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    maxAttempts: {
      type: Number,
      default: 5,
    },
    runAt: {
      type: Date,
      default: Date.now,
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
    lastError: {
      type: String,
      default: '',
    },
    result: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

backgroundJobSchema.index({ status: 1, priority: 1, runAt: 1, createdAt: 1 });
backgroundJobSchema.index({ status: 1, priority: 1, leaseExpiresAt: 1 });
// Automatically remove completed jobs after 14 days
backgroundJobSchema.index(
  { completedAt: 1 },
  { expireAfterSeconds: 14 * 24 * 60 * 60, partialFilterExpression: { status: JOB_STATUS.COMPLETED } }
);

export const BackgroundJob = mongoose.model('BackgroundJob', backgroundJobSchema);
