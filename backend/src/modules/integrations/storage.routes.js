import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { DropboxProvider, completeDropboxOAuth, createDropboxAuthUrl } from '../../services/storage/dropboxProvider.js';
import { OneDriveProvider, completeOneDriveOAuth, createOneDriveAuthUrl } from '../../services/storage/oneDriveProvider.js';
import { getUserAllStorageOverview, updateCloudStoragePreferences } from '../../services/storage/storageService.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';

const router = Router();

const folderSchema = z.object({
  name: z.string().trim().min(1).max(120),
});

const prefsSchema = z.object({
  provider: z.enum(['google_drive', 'onedrive', 'dropbox']).optional(),
  selectedFolderId: z.string().max(250).optional(),
  selectedFolderName: z.string().max(160).optional(),
  defaultDestination: z.enum(['google_drive', 'onedrive', 'dropbox', 'app_storage', 'ask']).optional(),
});

router.get(
  '/status',
  requireAuth,
  asyncHandler(async (req, res) => {
    const overview = await getUserAllStorageOverview(req.user._id);
    res.json({ ok: true, data: overview });
  })
);

router.patch(
  '/preferences',
  requireAuth,
  validate(prefsSchema),
  asyncHandler(async (req, res) => {
    const overview = await updateCloudStoragePreferences(req.user._id, req.body);
    res.json({ ok: true, data: overview });
  })
);

// OneDrive OAuth & Folder Operations
router.get(
  '/onedrive/connect-url',
  requireAuth,
  asyncHandler(async (req, res) => {
    const returnTo = typeof req.query.returnTo === 'string' ? req.query.returnTo : '/settings?tab=recording';
    const authUrl = await createOneDriveAuthUrl(req.user._id, returnTo);
    res.json({ ok: true, data: { authUrl } });
  })
);

router.get('/onedrive/callback', async (req, res) => {
  try {
    const { code, state, error } = req.query;
    if (error || !code) {
      return res.redirect(`${env.frontendUrl}/settings?tab=recording&storage_error=${encodeURIComponent(String(error || 'cancelled'))}`);
    }
    const { returnTo } = await completeOneDriveOAuth({ code: String(code), state: String(state || '') });
    const sep = returnTo.includes('?') ? '&' : '?';
    return res.redirect(`${env.frontendUrl}${returnTo}${sep}storage=onedrive_connected`);
  } catch (err) {
    return res.redirect(`${env.frontendUrl}/settings?tab=recording&storage_error=${encodeURIComponent(err?.message || 'failed')}`);
  }
});

// Dropbox OAuth & Folder Operations
router.get(
  '/dropbox/connect-url',
  requireAuth,
  asyncHandler(async (req, res) => {
    const returnTo = typeof req.query.returnTo === 'string' ? req.query.returnTo : '/settings?tab=recording';
    const authUrl = await createDropboxAuthUrl(req.user._id, returnTo);
    res.json({ ok: true, data: { authUrl } });
  })
);

router.get('/dropbox/callback', async (req, res) => {
  try {
    const { code, state, error } = req.query;
    if (error || !code) {
      return res.redirect(`${env.frontendUrl}/settings?tab=recording&storage_error=${encodeURIComponent(String(error || 'cancelled'))}`);
    }
    const { returnTo } = await completeDropboxOAuth({ code: String(code), state: String(state || '') });
    const sep = returnTo.includes('?') ? '&' : '?';
    return res.redirect(`${env.frontendUrl}${returnTo}${sep}storage=dropbox_connected`);
  } catch (err) {
    return res.redirect(`${env.frontendUrl}/settings?tab=recording&storage_error=${encodeURIComponent(err?.message || 'failed')}`);
  }
});

function pickProvider(name) {
  if (name === 'onedrive') return OneDriveProvider;
  if (name === 'dropbox') return DropboxProvider;
  throw ApiError.badRequest('Use /integrations/google-drive for Google Drive or specify onedrive/dropbox');
}

router.post(
  '/:provider/test',
  requireAuth,
  asyncHandler(async (req, res) => {
    const impl = pickProvider(req.params.provider);
    const result = await impl.testConnection(req.user._id);
    res.json({ ok: true, data: result });
  })
);

router.get(
  '/:provider/folders',
  requireAuth,
  asyncHandler(async (req, res) => {
    const impl = pickProvider(req.params.provider);
    const folders = await impl.listFolders(req.user._id);
    res.json({ ok: true, data: { folders } });
  })
);

router.post(
  '/:provider/folders',
  requireAuth,
  validate(folderSchema),
  asyncHandler(async (req, res) => {
    const impl = pickProvider(req.params.provider);
    const folder = await impl.createFolder(req.user._id, req.body.name);
    await updateCloudStoragePreferences(req.user._id, {
      provider: req.params.provider,
      selectedFolderId: folder.id,
      selectedFolderName: folder.name,
    });
    res.status(201).json({ ok: true, data: { folder } });
  })
);

router.post(
  '/:provider/disconnect',
  requireAuth,
  asyncHandler(async (req, res) => {
    const impl = pickProvider(req.params.provider);
    await impl.disconnect(req.user._id);
    res.json({ ok: true, data: { disconnected: true } });
  })
);

export default router;
