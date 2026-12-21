export class ApiError extends Error {
  constructor(statusCode, message, code = 'ERROR', details = null) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }

  static badRequest(message, code = 'BAD_REQUEST', details = null) {
    return new ApiError(400, message, code, details);
  }

  static unauthorized(message = 'Authentication required', code = 'UNAUTHORIZED') {
    return new ApiError(401, message, code);
  }

  static forbidden(message = 'Access denied', code = 'FORBIDDEN', details = null) {
    return new ApiError(403, message, code, details);
  }

  static notFound(message = 'Resource not found', code = 'NOT_FOUND') {
    return new ApiError(404, message, code);
  }

  static conflict(message, code = 'CONFLICT', details = null) {
    return new ApiError(409, message, code, details);
  }

  static badGateway(message = 'Upstream service error', code = 'BAD_GATEWAY', details = null) {
    return new ApiError(502, message, code, details);
  }

  static tooManyRequests(message = 'Too many requests', code = 'TOO_MANY_REQUESTS', details = null) {
    return new ApiError(429, message, code, details);
  }

  static serviceUnavailable(message, code = 'SERVICE_UNAVAILABLE', details = null) {
    return new ApiError(503, message, code, details);
  }
}
