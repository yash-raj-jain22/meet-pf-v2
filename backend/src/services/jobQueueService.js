import os from 'os';
import crypto from 'crypto';
import { BackgroundJob } from '../database/models/index.js';
import { JOB_PRIORITY, JOB_STATUS, JOB_TYPE } from '../constants/index.js';
import { logger } from '../config/logger.js';

export const WORKER_ID = `${os.hostname()}-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
const DEFAULT_LEASE_MS = 2 * 60 * 1000;

export function inferJobPriority(type, payload = {}, explicitPriority = null) {
  if (typeof explicitPriority === 'number') return explicitPriority;
  if (explicitPriority === 'high') return JOB_PRIORITY.HIGH;
  if (explicitPriority === 'low') return JOB_PRIORITY.LOW;
  if (explicitPriority === 'normal') return JOB_PRIORITY.NORMAL;

  if (type === JOB_TYPE.SEND_EMAIL) {
    const p = payload?.priority;
    if (p === 'high' || ['otp', 'security'].includes(payload?.category)) {
      return JOB_PRIORITY.HIGH;
    }
    if (p === 'low' || ['newsletter', 'marketing', 'app_update'].includes(payload?.category)) {
      return JOB_PRIORITY.LOW;
    }
    return JOB_PRIORITY.NORMAL;
  }

  if (
    type === JOB_TYPE.EMAIL_CAMPAIGN ||
    type === JOB_TYPE.EMAIL_CAMPAIGN_BATCH ||
    type === JOB_TYPE.EMAIL_AUTOMATION ||
    type === JOB_TYPE.CLEANUP_EXPIRED
  ) {
    return JOB_PRIORITY.LOW;
  }

  return JOB_PRIORITY.NORMAL;
}

export async function enqueueJob({
  type,
  payload = {},
  priority = null,
  runAt = new Date(),
  maxAttempts = 5,
  idempotencyKey = undefined,
}) {
  if (idempotencyKey) {
    const existing = await BackgroundJob.findOne({ idempotencyKey });
    if (existing) return existing;
  }

  const resolvedPriority = inferJobPriority(type, payload, priority);

  try {
    return await BackgroundJob.create({
      type,
      priority: resolvedPriority,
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
      // Strict priority ordering: high (1) before normal (5) before low (10)
      sort: { priority: 1, runAt: 1, createdAt: 1 },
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

export async function deferJob(jobId, runAt, workerId = WORKER_ID) {
  return BackgroundJob.findOneAndUpdate(
    { _id: jobId, lockedBy: workerId },
    {
      $set: {
        status: JOB_STATUS.PENDING,
        runAt,
        leaseExpiresAt: null,
      },
      $inc: { attempts: -1 },
    },
    { new: true }
  );
}

export async function failJob(job, err, workerId = WORKER_ID, backoffBaseMs = 5000) {
  const errorMsg = err?.message || String(err);
  const canRetry = job.attempts < job.maxAttempts;

  if (canRetry) {
    const baseSec = Math.max(1, Math.round(Number(backoffBaseMs || 5000) / 1000));
    const delaySec = Math.min(900, baseSec * job.attempts * job.attempts + Math.floor(Math.random() * 5));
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
