import os from 'os';
import crypto from 'crypto';
import { BackgroundJob } from '../database/models/index.js';
import { JOB_STATUS } from '../constants/index.js';
import { logger } from '../config/logger.js';

const WORKER_ID = `${os.hostname()}-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
const DEFAULT_LEASE_MS = 2 * 60 * 1000;

export async function enqueueJob({ type, payload = {}, runAt = new Date(), maxAttempts = 5, idempotencyKey = undefined }) {
  if (idempotencyKey) {
    const existing = await BackgroundJob.findOne({ idempotencyKey });
    if (existing) return existing;
  }

  return BackgroundJob.create({
    type,
    payload,
    runAt,
    maxAttempts,
    ...(idempotencyKey ? { idempotencyKey } : {}),
  });
}

export async function claimNextJob(allowedTypes = null) {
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
        lockedBy: WORKER_ID,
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

export async function completeJob(jobId, result = null) {
  return BackgroundJob.findByIdAndUpdate(
    jobId,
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

export async function failJob(job, err) {
  const errorMsg = err?.message || String(err);
  const canRetry = job.attempts < job.maxAttempts;

  if (canRetry) {
    // Exponential backoff with small jitter: 5s, 20s, 45s, 80s...
    const delaySec = Math.min(900, 5 * job.attempts * job.attempts + Math.floor(Math.random() * 5));
    const nextRun = new Date(Date.now() + delaySec * 1000);
    logger.warn({ jobId: job._id, type: job.type, attempt: job.attempts, nextRun }, 'Job failed; scheduling retry');
    return BackgroundJob.findByIdAndUpdate(
      job._id,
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

  logger.error({ jobId: job._id, type: job.type, errorMsg }, 'Job exhausted max attempts and failed permanently');
  return BackgroundJob.findByIdAndUpdate(
    job._id,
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
