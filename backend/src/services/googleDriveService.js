import jwt from 'jsonwebtoken';
import { Readable } from 'stream';
import { OAuth2Client } from 'google-auth-library';
import { drive as createDriveApi } from '@googleapis/drive';
import { env, isGoogleDriveConfigured } from '../config/env.js';
import { logger } from '../config/logger.js';
import { Recording, User } from '../database/models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { decryptSecret, encryptSecret } from '../utils/crypto.js';
import { createNotification } from './notificationService.js';
import { emitToUser } from '../socket/emitter.js';

export const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/userinfo.email',
];

let testHandlers = null;

/**
 * Test hook for deterministic integration testing without live Google OAuth credentials.
 */
export function setGoogleDriveTestHandlers(handlers = null) {
  testHandlers = handlers;
}

function getEncryptionKey() {
  return env.googleDrive.tokenEncryptionKey || env.totpEncryptionKey;
}

function createOAuthClient() {
  if (!isGoogleDriveConfigured() && !testHandlers) {
    throw ApiError.serviceUnavailable(
      'Google Drive OAuth is not configured on the server. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI.',
      'GOOGLE_DRIVE_UNCONFIGURED'
    );
  }
  return new OAuth2Client(
    env.googleDrive.clientId || 'test-client-id',
    env.googleDrive.clientSecret || 'test-client-secret',
    env.googleDrive.redirectUri || 'http://localhost:5000/api/v1/integrations/google-drive/callback'
  );
}

function parseDriveErrorReason(err) {
  const raw = err?.response?.data || err?.errors?.[0] || {};
  const msg =
    raw?.error_description ||
    raw?.error?.message ||
    err?.message ||
    'Google Drive request failed';
  const msgLower = String(msg).toLowerCase();

  if (
    msgLower.includes('invalid_grant') ||
    msgLower.includes('revoked') ||
    msgLower.includes('token has been expired or revoked') ||
    err?.status === 401 ||
    err?.code === 401
  ) {
    return { kind: 'revoked', message: 'Google Drive authorization expired or was revoked. Reconnect your Google account in Settings.' };
  }
  if (
    msgLower.includes('storagequotaexceeded') ||
    msgLower.includes('quota') ||
    msgLower.includes('insufficient storage')
  ) {
    return { kind: 'quota', message: 'Your Google Drive storage quota is full. Free up space and retry the upload.' };
  }
  return { kind: 'error', message: msg };
}

export async function markDriveAuthorizationError(userId, message, status = 'revoked') {
  const user = await User.findByIdAndUpdate(
    userId,
    {
      $set: {
        'integrations.googleDrive.connected': false,
        'integrations.googleDrive.status': status,
        'integrations.googleDrive.lastError': message,
      },
    },
    { new: true }
  );
  if (user) {
    emitToUser(userId, 'integrations:google_drive_updated', {
      googleDrive: getSafeDriveSummary(user),
    });
    await createNotification({
      userId,
      type: 'drive_alert',
      title: 'Google Drive reconnection required',
      body: message,
      link: '/settings?tab=recording',
      dedupeKey: `drive-revoked:${userId}:${status}`,
    }).catch(() => {});
  }
}

export function getSafeDriveSummary(user) {
  const gd = user?.integrations?.googleDrive || {};
  return {
    configured: isGoogleDriveConfigured() || Boolean(testHandlers),
    connected: Boolean(gd.connected) && gd.status === 'connected',
    email: gd.email || '',
    selectedFolderId: gd.selectedFolderId || 'root',
    selectedFolderName: gd.selectedFolderName || 'My Drive',
    status: gd.status || 'disconnected',
    lastError: gd.lastError || '',
    connectedAt: gd.connectedAt || null,
    defaultDestination: user?.preferences?.recording?.defaultDestination || 'ask',
  };
}

export function buildGoogleDriveAuthUrl({ userId, returnTo = '/settings?tab=recording' }) {
  const state = jwt.sign(
    {
      sub: String(userId),
      returnTo: String(returnTo || '/settings?tab=recording').startsWith('/')
        ? returnTo
        : '/settings?tab=recording',
      type: 'gdrive_oauth_state',
    },
    env.jwt.accessSecret,
    { expiresIn: '10m' }
  );

  if (testHandlers?.buildAuthUrl) {
    return testHandlers.buildAuthUrl({ userId, state, scopes: GOOGLE_DRIVE_SCOPES });
  }

  const oauth2 = createOAuthClient();
  return oauth2.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: true,
    scope: GOOGLE_DRIVE_SCOPES,
    state,
  });
}

export async function handleGoogleDriveCallback({ code, state, error }) {
  let statePayload;
  try {
    statePayload = jwt.verify(state, env.jwt.accessSecret);
  } catch {
    throw ApiError.badRequest('Invalid or expired Google Drive OAuth state', 'INVALID_OAUTH_STATE');
  }
  if (statePayload.type !== 'gdrive_oauth_state' || !statePayload.sub) {
    throw ApiError.badRequest('Invalid OAuth state payload', 'INVALID_OAUTH_STATE');
  }

  const user = await User.findById(statePayload.sub).select(
    '+integrations.googleDrive.refreshTokenEncrypted'
  );
  if (!user || !user.isActive) {
    throw ApiError.unauthorized('Account not found or inactive');
  }

  if (error) {
    return {
      returnTo: statePayload.returnTo || '/settings?tab=recording',
      status: 'error',
      reason: error,
    };
  }

  let tokens;
  let email = '';
  let googleSub = '';

  if (testHandlers?.exchangeCode) {
    const mocked = await testHandlers.exchangeCode(code);
    tokens = mocked.tokens;
    email = mocked.email;
    googleSub = mocked.googleSub || '';
  } else {
    const oauth2 = createOAuthClient();
    const tokenRes = await oauth2.getToken(code);
    tokens = tokenRes.tokens;
    oauth2.setCredentials(tokens);

    const userInfoRes = await oauth2.request({
      url: 'https://www.googleapis.com/oauth2/v2/userinfo',
    });
    email = userInfoRes?.data?.email || '';
    googleSub = userInfoRes?.data?.id || '';
  }

  const existingRefresh = user.integrations?.googleDrive?.refreshTokenEncrypted || '';
  const refreshEncrypted = tokens.refresh_token
    ? encryptSecret(tokens.refresh_token, getEncryptionKey())
    : existingRefresh;

  if (!refreshEncrypted) {
    throw ApiError.badRequest(
      'Google did not return an offline refresh token. Remove app access in your Google Account security settings and connect again.',
      'NO_REFRESH_TOKEN'
    );
  }

  const accessEncrypted = tokens.access_token
    ? encryptSecret(tokens.access_token, getEncryptionKey())
    : '';
  const expiresAt = tokens.expiry_date ? new Date(tokens.expiry_date) : new Date(Date.now() + 3500 * 1000);

  user.integrations = user.integrations || {};
  user.integrations.googleDrive = {
    connected: true,
    email,
    googleSub,
    scope: tokens.scope || GOOGLE_DRIVE_SCOPES.join(' '),
    refreshTokenEncrypted: refreshEncrypted,
    accessTokenEncrypted: accessEncrypted,
    tokenExpiresAt: expiresAt,
    selectedFolderId: user.integrations?.googleDrive?.selectedFolderId || 'root',
    selectedFolderName: user.integrations?.googleDrive?.selectedFolderName || 'My Drive',
    status: 'connected',
    lastError: '',
    connectedAt: new Date(),
  };

  if (
    !user.preferences?.recording?.defaultDestination ||
    user.preferences.recording.defaultDestination === 'ask'
  ) {
    user.preferences.recording.defaultDestination = 'google_drive';
  }
  await user.save();

  // Auto-provision a clean default folder if still on root and none selected yet
  if (user.integrations.googleDrive.selectedFolderId === 'root') {
    try {
      const folder = await createDriveFolder(user._id, 'Meridian Recordings');
      user.integrations.googleDrive.selectedFolderId = folder.id;
      user.integrations.googleDrive.selectedFolderName = folder.name;
      await user.save();
    } catch (err) {
      logger.debug({ err }, 'Could not auto-create default Meridian Recordings Drive folder');
    }
  }

  emitToUser(user._id, 'integrations:google_drive_updated', {
    googleDrive: getSafeDriveSummary(user),
  });

  await createNotification({
    userId: user._id,
    type: 'drive_alert',
    title: 'Google Drive connected',
    body: `Recordings can now be saved directly to ${email || 'your Google Drive'}.`,
    link: '/settings?tab=recording',
  }).catch(() => {});

  return {
    returnTo: statePayload.returnTo || '/settings?tab=recording',
    status: 'connected',
    email,
  };
}

export async function getAuthorizedDriveContext(userId) {
  const user = await User.findById(userId).select(
    '+integrations.googleDrive.refreshTokenEncrypted +integrations.googleDrive.accessTokenEncrypted +integrations.googleDrive.tokenExpiresAt'
  );
  const gd = user?.integrations?.googleDrive;
  if (!user || !gd?.connected || gd.status !== 'connected' || !gd.refreshTokenEncrypted) {
    throw ApiError.badRequest(
      'Google Drive is not connected for this account.',
      'GOOGLE_DRIVE_NOT_CONNECTED'
    );
  }

  if (testHandlers?.getAccessToken) {
    const accessToken = await testHandlers.getAccessToken(userId, gd);
    return { user, accessToken, drive: testHandlers.createDriveClient?.(userId, accessToken) };
  }

  const key = getEncryptionKey();
  const refreshToken = decryptSecret(gd.refreshTokenEncrypted, key);
  let accessToken = gd.accessTokenEncrypted ? decryptSecret(gd.accessTokenEncrypted, key) : '';
  const expired = !gd.tokenExpiresAt || new Date(gd.tokenExpiresAt).getTime() <= Date.now() + 60_000;

  const oauth2 = createOAuthClient();
  oauth2.setCredentials({
    refresh_token: refreshToken,
    ...(accessToken && !expired ? { access_token: accessToken } : {}),
  });

  if (!accessToken || expired) {
    try {
      const refreshed = await oauth2.getAccessToken();
      accessToken = refreshed?.token || '';
      if (!accessToken) throw new Error('Empty access token from Google OAuth refresh');
      const creds = oauth2.credentials || {};
      await User.updateOne(
        { _id: user._id },
        {
          $set: {
            'integrations.googleDrive.accessTokenEncrypted': encryptSecret(accessToken, key),
            'integrations.googleDrive.tokenExpiresAt': new Date(
              creds.expiry_date || Date.now() + 3500 * 1000
            ),
            ...(creds.refresh_token
              ? { 'integrations.googleDrive.refreshTokenEncrypted': encryptSecret(creds.refresh_token, key) }
              : {}),
            'integrations.googleDrive.lastError': '',
          },
        }
      );
    } catch (err) {
      const parsed = parseDriveErrorReason(err);
      if (parsed.kind === 'revoked') {
        await markDriveAuthorizationError(user._id, parsed.message, 'revoked');
      }
      throw ApiError.unauthorized(parsed.message, 'GOOGLE_DRIVE_REVOKED');
    }
  }

  const drive = createDriveApi({ version: 'v3', auth: oauth2 });
  return { user, accessToken, drive };
}

export async function listDriveFolders(userId) {
  const { drive } = await getAuthorizedDriveContext(userId);
  try {
    if (testHandlers?.listFolders) {
      return await testHandlers.listFolders(userId);
    }
    const res = await drive.files.list({
      q: "mimeType = 'application/vnd.google-apps.folder' and trashed = false",
      fields: 'files(id, name, createdTime)',
      orderBy: 'name',
      pageSize: 50,
    });
    const folders = (res.data.files || []).map((f) => ({
      id: f.id,
      name: f.name,
      createdTime: f.createdTime,
    }));
    return [{ id: 'root', name: 'My Drive (Root)' }, ...folders];
  } catch (err) {
    const parsed = parseDriveErrorReason(err);
    if (parsed.kind === 'revoked') {
      await markDriveAuthorizationError(userId, parsed.message, 'revoked');
      throw ApiError.unauthorized(parsed.message, 'GOOGLE_DRIVE_REVOKED');
    }
    throw ApiError.badGateway(parsed.message, 'GOOGLE_DRIVE_ERROR');
  }
}

export async function createDriveFolder(userId, folderName) {
  const cleanName = String(folderName || '').trim().slice(0, 120);
  if (!cleanName) throw ApiError.badRequest('Folder name is required');

  const { drive } = await getAuthorizedDriveContext(userId);
  try {
    if (testHandlers?.createFolder) {
      return await testHandlers.createFolder(userId, cleanName);
    }
    const res = await drive.files.create({
      requestBody: {
        name: cleanName,
        mimeType: 'application/vnd.google-apps.folder',
      },
      fields: 'id, name',
    });
    return { id: res.data.id, name: res.data.name };
  } catch (err) {
    const parsed = parseDriveErrorReason(err);
    if (parsed.kind === 'revoked') {
      await markDriveAuthorizationError(userId, parsed.message, 'revoked');
      throw ApiError.unauthorized(parsed.message, 'GOOGLE_DRIVE_REVOKED');
    }
    throw ApiError.badGateway(parsed.message, 'GOOGLE_DRIVE_ERROR');
  }
}

export async function disconnectGoogleDrive(userId) {
  const user = await User.findById(userId).select(
    '+integrations.googleDrive.refreshTokenEncrypted +integrations.googleDrive.accessTokenEncrypted'
  );
  if (!user) throw ApiError.notFound('User not found');

  const gd = user.integrations?.googleDrive;
  if (gd?.refreshTokenEncrypted && !testHandlers) {
    try {
      const oauth2 = createOAuthClient();
      const refresh = decryptSecret(gd.refreshTokenEncrypted, getEncryptionKey());
      await oauth2.revokeToken(refresh);
    } catch {
      // Best-effort remote revocation; still wipe local encrypted credentials cleanly
    }
  }

  user.integrations = user.integrations || {};
  user.integrations.googleDrive = {
    connected: false,
    email: '',
    googleSub: '',
    scope: '',
    refreshTokenEncrypted: '',
    accessTokenEncrypted: '',
    tokenExpiresAt: null,
    selectedFolderId: 'root',
    selectedFolderName: 'My Drive',
    status: 'disconnected',
    lastError: '',
    connectedAt: null,
  };
  if (user.preferences?.recording?.defaultDestination === 'google_drive') {
    user.preferences.recording.defaultDestination = 'ask';
  }
  await user.save();

  // Safely pause/flag any pending Drive uploads owned by this user instead of failing silently
  await Recording.updateMany(
    {
      startedByUserId: user._id,
      destination: 'google_drive',
      uploadStatus: { $in: ['pending', 'uploading'] },
    },
    {
      $set: {
        uploadStatus: 'action_required',
        uploadError:
          'Google Drive was disconnected before upload completed. Reconnect Google Drive and retry.',
      },
    }
  );

  emitToUser(user._id, 'integrations:google_drive_updated', {
    googleDrive: getSafeDriveSummary(user),
  });

  await createNotification({
    userId: user._id,
    type: 'drive_alert',
    title: 'Google Drive disconnected',
    body: 'Your Google Drive tokens were removed. Pending Drive uploads require reconnection.',
    link: '/recordings',
  }).catch(() => {});

  return getSafeDriveSummary(user);
}

export async function createDriveResumableSession({
  userId,
  fileName,
  mimeType = 'video/webm',
  folderId = '',
  origin = '',
}) {
  const { user, accessToken } = await getAuthorizedDriveContext(userId);
  const targetFolderId = folderId || user.integrations?.googleDrive?.selectedFolderId || 'root';

  if (testHandlers?.createResumableSession) {
    return testHandlers.createResumableSession({
      userId,
      fileName,
      mimeType,
      folderId: targetFolderId,
    });
  }

  const metadata = {
    name: fileName,
    mimeType,
    ...(targetFolderId && targetFolderId !== 'root' ? { parents: [targetFolderId] } : {}),
  };

  const allowedOrigin = origin && (env.corsOrigins.includes(origin) || !env.isProduction)
    ? origin
    : env.frontendUrl;

  const initRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,mimeType,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        ...(allowedOrigin ? { Origin: allowedOrigin } : {}),
      },
      body: JSON.stringify(metadata),
    }
  );

  if (!initRes.ok) {
    const errText = await initRes.text().catch(() => '');
    const parsed = parseDriveErrorReason(new Error(errText || `HTTP ${initRes.status}`));
    if (parsed.kind === 'revoked') {
      await markDriveAuthorizationError(userId, parsed.message, 'revoked');
      throw ApiError.unauthorized(parsed.message, 'GOOGLE_DRIVE_REVOKED');
    }
    throw ApiError.badGateway(parsed.message, 'GOOGLE_DRIVE_SESSION_FAILED');
  }

  const uploadUrl = initRes.headers.get('location');
  if (!uploadUrl) {
    throw ApiError.badGateway('Google Drive did not return a resumable upload session URI');
  }
  return { uploadUrl, folderId: targetFolderId };
}

export async function verifyDriveUploadedFile({ userId, fileId }) {
  const { drive } = await getAuthorizedDriveContext(userId);
  if (testHandlers?.verifyFile) {
    return testHandlers.verifyFile(userId, fileId);
  }
  try {
    const res = await drive.files.get({
      fileId,
      fields: 'id, name, size, mimeType, webViewLink, trashed',
    });
    if (!res.data?.id || res.data.trashed) {
      throw ApiError.badRequest('Uploaded file was not found in Google Drive');
    }
    return {
      id: res.data.id,
      name: res.data.name,
      sizeBytes: Number(res.data.size || 0),
      mimeType: res.data.mimeType,
      webViewLink: res.data.webViewLink || `https://drive.google.com/file/d/${res.data.id}/view`,
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    const parsed = parseDriveErrorReason(err);
    if (parsed.kind === 'revoked') {
      await markDriveAuthorizationError(userId, parsed.message, 'revoked');
      throw ApiError.unauthorized(parsed.message, 'GOOGLE_DRIVE_REVOKED');
    }
    throw ApiError.badGateway(parsed.message, 'GOOGLE_DRIVE_VERIFY_FAILED');
  }
}

export async function streamRemoteUrlToGoogleDrive({
  userId,
  sourceUrl,
  fileName,
  mimeType = 'video/mp4',
  folderId = '',
}) {
  const { user, drive } = await getAuthorizedDriveContext(userId);
  const targetFolderId = folderId || user.integrations?.googleDrive?.selectedFolderId || 'root';

  if (testHandlers?.uploadFromUrl) {
    return testHandlers.uploadFromUrl({
      userId,
      sourceUrl,
      fileName,
      mimeType,
      folderId: targetFolderId,
    });
  }

  const remoteRes = await fetch(sourceUrl);
  if (!remoteRes.ok || !remoteRes.body) {
    throw new Error(`Failed to fetch Egress source file (HTTP ${remoteRes.status})`);
  }

  const bodyStream = Readable.fromWeb(remoteRes.body);
  try {
    const res = await drive.files.create({
      requestBody: {
        name: fileName,
        ...(targetFolderId && targetFolderId !== 'root' ? { parents: [targetFolderId] } : {}),
      },
      media: {
        mimeType,
        body: bodyStream,
      },
      fields: 'id, name, size, webViewLink',
    });

    return {
      id: res.data.id,
      name: res.data.name,
      sizeBytes: Number(res.data.size || 0),
      webViewLink: res.data.webViewLink || `https://drive.google.com/file/d/${res.data.id}/view`,
      email: user.integrations?.googleDrive?.email || '',
    };
  } catch (err) {
    const parsed = parseDriveErrorReason(err);
    if (parsed.kind === 'revoked') {
      await markDriveAuthorizationError(userId, parsed.message, 'revoked');
    }
    throw new Error(parsed.message);
  }
}

export async function openDriveFileDownloadStream({ userId, fileId, rangeHeader = '' }) {
  const { accessToken } = await getAuthorizedDriveContext(userId);

  if (testHandlers?.downloadStream) {
    return testHandlers.downloadStream({ userId, fileId, rangeHeader });
  }

  const driveRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(rangeHeader ? { Range: rangeHeader } : {}),
      },
    }
  );

  if (!driveRes.ok) {
    const parsed = parseDriveErrorReason(new Error(`Google Drive HTTP ${driveRes.status}`));
    if (driveRes.status === 401 || parsed.kind === 'revoked') {
      await markDriveAuthorizationError(userId, parsed.message, 'revoked');
      throw ApiError.unauthorized(parsed.message, 'GOOGLE_DRIVE_REVOKED');
    }
    if (driveRes.status === 404) {
      throw ApiError.notFound('Recording file no longer exists in Google Drive', 'DRIVE_FILE_MISSING');
    }
    throw ApiError.badGateway(parsed.message, 'GOOGLE_DRIVE_STREAM_ERROR');
  }

  return {
    status: driveRes.status,
    contentType: driveRes.headers.get('content-type') || 'video/webm',
    contentLength: driveRes.headers.get('content-length') || '',
    contentRange: driveRes.headers.get('content-range') || '',
    bodyStream: Readable.fromWeb(driveRes.body),
  };
}

export async function renameDriveFile({ userId, fileId, newName }) {
  const { drive } = await getAuthorizedDriveContext(userId);
  if (testHandlers?.renameFile) {
    return testHandlers.renameFile({ userId, fileId, newName });
  }
  await drive.files.update({
    fileId,
    requestBody: { name: newName },
    fields: 'id, name',
  });
}

export async function deleteDriveFile({ userId, fileId }) {
  const { drive } = await getAuthorizedDriveContext(userId);
  if (testHandlers?.deleteFile) {
    return testHandlers.deleteFile({ userId, fileId });
  }
  await drive.files.delete({ fileId });
}
