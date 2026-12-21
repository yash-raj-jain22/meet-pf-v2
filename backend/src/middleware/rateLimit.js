import { consumeRateLimit } from '../services/rateLimitService.js';

export function createMongoRateLimiter(category, { keyResolver } = {}) {
  return async (req, res, next) => {
    try {
      const explicitHeader = req.headers['x-enforce-rate-limit'] === '1';
      const overrideMax = req.headers['x-test-rate-limit-max']
        ? Number(req.headers['x-test-rate-limit-max'])
        : null;

      const identifier = keyResolver
        ? keyResolver(req)
        : req.user?._id
          ? `u:${req.user._id}`
          : `ip:${req.ip || req.socket?.remoteAddress || 'anon'}`;

      const result = await consumeRateLimit({
        category,
        identifier,
        userId: req.user?._id || null,
        ipAddress: req.ip || req.socket?.remoteAddress || '',
        meetingCode: req.params?.code || req.body?.meetingCode || '',
        route: `${req.method} ${req.baseUrl}${req.path}`,
        bypassTestHeader: explicitHeader,
        overrideMax: Number.isFinite(overrideMax) && overrideMax > 0 ? overrideMax : null,
      });

      res.setHeader('RateLimit-Limit', String(result.limit));
      res.setHeader('RateLimit-Remaining', String(result.remaining));

      if (!result.allowed) {
        res.setHeader('Retry-After', String(result.retryAfterSec));
        return res.status(429).json({
          ok: false,
          error: {
            code: category === 'auth' ? 'AUTH_RATE_LIMITED' : 'RATE_LIMITED',
            message: result.message,
            retryAfterSec: result.retryAfterSec,
            category,
          },
        });
      }
      return next();
    } catch {
      return next();
    }
  };
}

export const apiRateLimiter = createMongoRateLimiter('api');
export const authRateLimiter = createMongoRateLimiter('auth');
export const adminRateLimiter = createMongoRateLimiter('admin');
export const chatRateLimiter = createMongoRateLimiter('chat_message');
export const aiRateLimiter = createMongoRateLimiter('ai');
export const uploadRateLimiter = createMongoRateLimiter('uploads');
export const emailRateLimiter = createMongoRateLimiter('email');
export const emailOtpRateLimiter = createMongoRateLimiter('email_otp', {
  keyResolver: (req) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const ip = req.ip || req.socket?.remoteAddress || 'anon';
    return email ? `otp:${email}:${ip}` : `otp:ip:${ip}`;
  },
});
export const meetingsRateLimiter = createMongoRateLimiter('meetings');
