import os from 'os';
import crypto from 'crypto';
import { BackgroundJob } from '../database/models/index.js';
import { JOB_STATUS } from '../constants/index.js';
import { logger } from '../config/logger.js';

export const WORKER_ID = `${os.hostname()}-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
const DEFAULT_LEASE_MS = 2 * 60 * 1000;

export async function enqueueJob({ type, payload = {}, runAt = new Date(), maxAttempts = 5, idempotencyKey = undefined }) {
  if (idempotencyKey) {
    const existing = await BackgroundJob.findOne({ idempotencyKey });
    if (existing) return existing;
  }

  try {
    return await BackgroundJob.create({
      type,
      payload,
      runAt,
      maxAttempts,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
  } catch (err) {
    if (err?.code === 11000 && idempotencyKey) {
      const existing = await BackgroundJob.findOne({ idempotencyKey });
      if (existing) return existing;
    }
    throw err;
  }
}

export async function claimNextJob(allowedTypes = null, workerId = WORKER_ID) {
  const now = new Date();
  const leaseUntil = new Date(now.getTime() + DEFAULT_LEASE_MS);

  const query = {
    ...(allowedTypes?.length ? { type: { $in: allowedTypes } } : {}),
    $or: [
      { status: JOB_STATUS.PENDING, runAt: { $lte: now } },
      // Recover stalled jobs whose worker lease expired
      { status: JOB_STATUS.PROCESSING, leaseExpiresAt: { $lte: now } },
    ],
  };

  return BackgroundJob.findOneAndUpdate(
    query,
    {
      $set: {
        status: JOB_STATUS.PROCESSING,
        lockedAt: now,
        lockedBy: workerId,
        leaseExpiresAt: leaseUntil,
      },
      $inc: { attempts: 1 },
    },
    {
      sort: { runAt: 1, createdAt: 1 },
      new: true,
    }
  );
}

export async function extendJobLease(jobId, workerId = WORKER_ID, leaseMs = DEFAULT_LEASE_MS) {
  const leaseUntil = new Date(Date.now() + leaseMs);
  return BackgroundJob.findOneAndUpdate(
    { _id: jobId, status: JOB_STATUS.PROCESSING, lockedBy: workerId },
    { $set: { leaseExpiresAt: leaseUntil } },
    { new: true }
  );
}

export async function completeJob(jobId, result = null, workerId = WORKER_ID) {
  return BackgroundJob.findOneAndUpdate(
    { _id: jobId, lockedBy: workerId },
    {
      $set: {
        status: JOB_STATUS.COMPLETED,
        result,
        completedAt: new Date(),
        leaseExpiresAt: null,
      },
    },
    { new: true }
  );
}

export async function failJob(job, err, workerId = WORKER_ID) {
  const errorMsg = err?.message || String(err);
  const canRetry = job.attempts < job.maxAttempts;

  if (canRetry) {
    // Exponential backoff with small jitter: 5s, 20s, 45s, 80s...
    const delaySec = Math.min(900, 5 * job.attempts * job.attempts + Math.floor(Math.random() * 5));
    const nextRun = new Date(Date.now() + delaySec * 1000);
    logger.warn(
      { jobId: job._id, workerId, type: job.type, attempt: job.attempts, nextRun },
      'Job failed; scheduling retry'
    );
    return BackgroundJob.findOneAndUpdate(
      { _id: job._id, lockedBy: workerId },
      {
        $set: {
          status: JOB_STATUS.PENDING,
          runAt: nextRun,
          lastError: errorMsg,
          leaseExpiresAt: null,
        },
      },
      { new: true }
    );
  }

  logger.error(
    { jobId: job._id, workerId, type: job.type, errorMsg },
    'Job exhausted max attempts and failed permanently'
  );
  return BackgroundJob.findOneAndUpdate(
    { _id: job._id, lockedBy: workerId },
    {
      $set: {
        status: JOB_STATUS.FAILED,
        lastError: errorMsg,
        leaseExpiresAt: null,
      },
    },
    { new: true }
  );
}
