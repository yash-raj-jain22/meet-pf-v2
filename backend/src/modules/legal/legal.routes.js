import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import {
  getPublicLegalDocument,
  getPublicLegalOverview,
  getUserLegalAcceptances,
  recordPolicyAcceptance,
} from '../../services/legalService.js';
import { asyncHandler } from '../../utils/asyncHandler.js';

const router = Router();

const acceptPoliciesSchema = z.object({
  acceptedTerms: z.literal(true),
  acknowledgedPrivacy: z.literal(true),
  termsVersion: z.string().trim().max(40).optional(),
  privacyVersion: z.string().trim().max(40).optional(),
  recordingPolicyVersion: z.string().trim().max(40).optional(),
  source: z.enum(['settings', 'reacceptance']).optional().default('reacceptance'),
});

// Public routes (must work without authentication)
router.get(
  '/overview',
  asyncHandler(async (_req, res) => {
    const data = await getPublicLegalOverview();
    res.json({ ok: true, data });
  })
);

router.get(
  '/documents/:slug',
  asyncHandler(async (req, res) => {
    const data = await getPublicLegalDocument(req.params.slug);
    res.json({ ok: true, data });
  })
);

// Authenticated user compliance routes
router.get(
  '/my-acceptances',
  requireAuth,
  asyncHandler(async (req, res) => {
    const data = await getUserLegalAcceptances(req.user._id);
    res.json({ ok: true, data });
  })
);

router.post(
  '/accept',
  requireAuth,
  validate(acceptPoliciesSchema),
  asyncHandler(async (req, res) => {
    const record = await recordPolicyAcceptance({
      user: req.user,
      documentSlug: 'registration_bundle',
      termsVersion: req.body.termsVersion,
      privacyVersion: req.body.privacyVersion,
      recordingPolicyVersion: req.body.recordingPolicyVersion,
      source: req.body.source,
      ipAddress: req.ip || req.socket?.remoteAddress || '',
      userAgent: req.headers['user-agent'] || '',
    });
    res.status(201).json({ ok: true, data: { acceptance: record } });
  })
);

export default router;
