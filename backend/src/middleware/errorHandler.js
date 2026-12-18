import { ZodError } from 'zod';
import { logger } from '../config/logger.js';
import { ApiError } from '../utils/ApiError.js';
import { env } from '../config/env.js';

export function notFoundHandler(req, _res, next) {
  next(ApiError.notFound(`Route not found: ${req.method} ${req.originalUrl}`, 'ROUTE_NOT_FOUND'));
}

export function errorHandler(err, req, res, _next) {
  let error = err;

  if (err instanceof ZodError) {
    error = ApiError.badRequest(
      'Validation failed',
      'VALIDATION_ERROR',
      err.errors.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }))
    );
  } else if (err?.code === 11000) {
    const field = Object.keys(err.keyPattern || {})[0] || 'field';
    error = ApiError.conflict(`Duplicate value for ${field}`, 'DUPLICATE_KEY');
  } else if (err?.name === 'CastError') {
    error = ApiError.badRequest('Invalid identifier format', 'INVALID_ID');
  } else if (err?.name === 'JsonWebTokenError' || err?.name === 'TokenExpiredError') {
    error = ApiError.unauthorized('Session expired or invalid token', 'INVALID_TOKEN');
  }

  const statusCode = error?.statusCode || 500;
  const code = error?.code || 'INTERNAL_ERROR';
  const shouldMaskMessage =
    statusCode >= 500 && env.isProduction && (!error?.isOperational || statusCode === 500);
  const message = shouldMaskMessage
    ? 'An unexpected server error occurred'
    : error?.message || 'Unexpected error';

  if (statusCode >= 500) {
    logger.error({ err, path: req.originalUrl, method: req.method }, 'Unhandled server error');
  } else {
    logger.debug({ statusCode, code, path: req.originalUrl }, message);
  }

  res.status(statusCode).json({
    ok: false,
    error: {
      code,
      message,
      ...(error?.details ? { details: error.details } : {}),
    },
  });
}
