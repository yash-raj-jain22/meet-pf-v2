import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import {
  buildGoogleDriveAuthUrl,
  createDriveFolder,
  disconnectGoogleDrive,
  getUserDriveStatus,
  handleGoogleDriveCallback,
  listDriveFolders,
  selectDriveFolderForUser,
  testGoogleDriveConnection,
  updateDrivePreferencesForUser,
} from '../../services/googleDriveService.js';
import {
  handleGoogleSignInOAuthCallback,
  tryParseGoogleOAuthState,
} from '../auth/auth.service.js';
import { asyncHandler } from '../../utils/asyncHandler.js';

const router = Router();

const connectUrlSchema = z.object({
  returnTo: z.string().trim().max(200).optional().default('/settings?tab=recording'),
});

const createFolderSchema = z.object({
  name: z.string().trim().min(1).max(120),
  select: z.boolean().optional().default(true),
});

const prefsSchema = z.object({
  selectedFolderId: z.string().trim().min(1).max(200).optional(),
  selectedFolderName: z.string().trim().min(1).max(160).optional(),
  defaultDestination: z.enum(['google_drive', 'app_storage', 'ask']).optional(),
});

router.get(
  '/status',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { summary } = await getUserDriveStatus(req.user._id);
    res.json({ ok: true, data: summary });
  })
);

router.post(
  '/test',
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await testGoogleDriveConnection(req.user._id);
    res.json({ ok: true, data: result });
  })
);

router.post(
  '/connect-url',
  requireAuth,
  validate(connectUrlSchema),
  asyncHandler(async (req, res) => {
    const authUrl = buildGoogleDriveAuthUrl({
      userId: req.user._id,
      returnTo: req.body.returnTo,
    });
    res.json({ ok: true, data: { authUrl } });
  })
);

router.get(
  '/callback',
  asyncHandler(async (req, res) => {
    const { code = '', state = '', error = '' } = req.query;
    const parsedState = tryParseGoogleOAuthState(String(state));
    if (parsedState?.type === 'google_signin_oauth_state') {
      const { redirectUrl } = await handleGoogleSignInOAuthCallback(
        {
          code: String(code),
          state: String(state),
          error: String(error),
        },
        {
          userAgent: req.headers['user-agent'] || '',
          ipAddress: req.ip || req.socket?.remoteAddress || '',
        }
      );
      return res.redirect(redirectUrl);
    }

    try {
      const outcome = await handleGoogleDriveCallback({
        code: String(code),
        state: String(state),
        error: String(error),
      });
      const sep = outcome.returnTo.includes('?') ? '&' : '?';
      const target =
        outcome.status === 'connected'
          ? `${env.frontendUrl}${outcome.returnTo}${sep}drive=connected`
          : `${env.frontendUrl}${outcome.returnTo}${sep}drive=error&reason=${encodeURIComponent(
              outcome.reason || 'cancelled'
            )}`;
      return res.redirect(target);
    } catch (err) {
      return res.redirect(
        `${env.frontendUrl}/settings?tab=recording&drive=error&reason=${encodeURIComponent(
          err?.message || 'OAuth authorization failed'
        )}`
      );
    }
  })
);

router.get(
  '/folders',
  requireAuth,
  asyncHandler(async (req, res) => {
    const folders = await listDriveFolders(req.user._id);
    res.json({ ok: true, data: { folders } });
  })
);

router.post(
  '/folders',
  requireAuth,
  validate(createFolderSchema),
  asyncHandler(async (req, res) => {
    const folder = await createDriveFolder(req.user._id, req.body.name);
    if (req.body.select) {
      await selectDriveFolderForUser(req.user._id, folder);
    }
    res.status(201).json({ ok: true, data: { folder } });
  })
);

router.patch(
  '/preferences',
  requireAuth,
  validate(prefsSchema),
  asyncHandler(async (req, res) => {
    const summary = await updateDrivePreferencesForUser(req.user._id, req.body);
    res.json({ ok: true, data: summary });
  })
);

router.post(
  '/disconnect',
  requireAuth,
  asyncHandler(async (req, res) => {
    const status = await disconnectGoogleDrive(req.user._id);
    res.json({ ok: true, data: status });
  })
);

export default router;
