import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { emailRateLimiter } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import {
  dismissDashboardNewsletterInvite,
  getUserNewsletterStatus,
  optInAuthenticatedUserNewsletter,
  sanitizeSubscriber,
  subscribeToNewsletter,
  unsubscribeSubscriber,
  updateAuthenticatedUserNewsletterPreferences,
  updateSubscriberPreferences,
  verifyNewsletterManageToken,
  verifyNewsletterToken,
} from './newsletter.service.js';

const router = Router();

const subscribeSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  name: z.string().trim().max(80).optional().default(''),
  consent: z.boolean(),
  preferences: z
    .object({
      productUpdates: z.boolean().optional(),
      featureAnnouncements: z.boolean().optional(),
      newsletters: z.boolean().optional(),
      occasionalPromotions: z.boolean().optional(),
    })
    .optional(),
});

const preferencesSchema = z.object({
  token: z.string().min(10),
  unsubscribe: z.boolean().optional(),
  resubscribe: z.boolean().optional(),
  reason: z.string().max(300).optional(),
  preferences: z
    .object({
      productUpdates: z.boolean().optional(),
      featureAnnouncements: z.boolean().optional(),
      newsletters: z.boolean().optional(),
      occasionalPromotions: z.boolean().optional(),
    })
    .optional(),
});

const unsubscribeSchema = z.object({
  token: z.string().min(10),
  reason: z.string().max(300).optional().default(''),
});

router.post(
  '/subscribe',
  emailRateLimiter,
  validate(subscribeSchema),
  asyncHandler(async (req, res) => {
    const result = await subscribeToNewsletter({
      ...req.body,
      source: 'homepage',
    });
    res.status(result.alreadySubscribed ? 200 : 201).json({
      ok: true,
      data: result,
    });
  })
);

router.get(
  '/verify',
  asyncHandler(async (req, res) => {
    const result = await verifyNewsletterToken(req.query.token);
    res.json({ ok: true, data: result });
  })
);

router.get(
  '/preferences',
  asyncHandler(async (req, res) => {
    const sub = await verifyNewsletterManageToken(req.query.token);
    res.json({
      ok: true,
      data: {
        subscriber: sanitizeSubscriber(sub),
      },
    });
  })
);

router.patch(
  '/preferences',
  validate(preferencesSchema),
  asyncHandler(async (req, res) => {
    const { token, ...updates } = req.body;
    const result = await updateSubscriberPreferences(token, updates);
    res.json({ ok: true, data: result });
  })
);

router.post(
  '/unsubscribe',
  validate(unsubscribeSchema),
  asyncHandler(async (req, res) => {
    const result = await unsubscribeSubscriber(req.body.token, req.body.reason);
    res.json({ ok: true, data: result });
  })
);

router.get(
  '/my-status',
  requireAuth,
  asyncHandler(async (req, res) => {
    const status = await getUserNewsletterStatus(req.user);
    res.json({ ok: true, data: status });
  })
);

router.post(
  '/my-subscribe',
  requireAuth,
  asyncHandler(async (req, res) => {
    if (req.body?.consent !== true) {
      return res.status(400).json({
        ok: false,
        error: { code: 'CONSENT_REQUIRED', message: 'Explicit newsletter opt-in consent is required' },
      });
    }
    const status = await optInAuthenticatedUserNewsletter(req.user, {
      source: req.body?.source || 'dashboard',
      preferences: req.body?.preferences,
    });
    return res.json({ ok: true, data: status });
  })
);

router.post(
  '/my-dismiss',
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await dismissDashboardNewsletterInvite(req.user._id);
    res.json({ ok: true, data: result });
  })
);

router.patch(
  '/my-preferences',
  requireAuth,
  asyncHandler(async (req, res) => {
    const status = await updateAuthenticatedUserNewsletterPreferences(req.user, req.body || {});
    res.json({ ok: true, data: status });
  })
);

export default router;
