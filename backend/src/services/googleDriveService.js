import jwt from 'jsonwebtoken';
import { Readable } from 'stream';
import { OAuth2Client } from 'google-auth-library';
import { drive as createDriveApi } from '@googleapis/drive';
import {
  env,
  isCloudinaryConfigured,
  isEgressS3Configured,
  isGoogleDriveConfigured,
} from '../config/env.js';
import { logger } from '../config/logger.js';
import { Recording, User, UserGoogleDriveConnection } from '../database/models/index.js';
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
  let parsedBody = err?.response?.data;
  if (!parsedBody && typeof err?.message === 'string' && err.message.trim().startsWith('{')) {
    try {
      parsedBody = JSON.parse(err.message);
    } catch {
      parsedBody = null;
    }
  }
  const raw = parsedBody || err?.errors?.[0] || {};
  const googleReason = String(raw?.error?.errors?.[0]?.reason || '').toLowerCase();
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
    msgLower.includes('insufficient authentication scopes') ||
    msgLower.includes('insufficient permission') ||
    googleReason === 'insufficientpermissions' ||
    err?.status === 401 ||
    err?.code === 401
  ) {
    return {
      kind: 'revoked',
      message:
        'Google Drive authorization expired, lacked drive.file permissions, or was revoked. Reconnect your Google account in Settings.',
    };
  }
  if (
    googleReason === 'accessnotconfigured' ||
    msgLower.includes('has not been used in project') ||
    msgLower.includes('api has not been used') ||
    msgLower.includes('it is disabled')
  ) {
    return {
      kind: 'error',
      message:
        'Google Drive API (drive.googleapis.com) is not enabled in the Google Cloud project. Enable it in Google Cloud Console and retry.',
    };
  }
  if (
    googleReason === 'storagequotaexceeded' ||
    msgLower.includes('storagequotaexceeded') ||
    msgLower.includes('quota') ||
    msgLower.includes('insufficient storage')
  ) {
    return {
      kind: 'quota',
      message: 'Your Google Drive storage quota is full. Free up space and retry the upload.',
    };
  }
  return { kind: 'error', message: String(msg).slice(0, 300) };
}

export function getSafeDriveSummary(user, connection = null) {
  const status = connection?.connectionStatus || 'disconnected';
  return {
    configured: isGoogleDriveConfigured() || Boolean(testHandlers),
    appStorageAvailable: isCloudinaryConfigured() || isEgressS3Configured(),
    connected: status === 'connected',
    connectionId: connection?._id ? String(connection._id) : null,
    email: connection?.googleAccountEmail || '',
    selectedFolderId: connection?.selectedFolderId || 'root',
    selectedFolderName: connection?.selectedFolderName || 'My Drive',
    status,
    lastError: connection?.lastError || '',
    connectedAt: connection?.connectedAt || null,
    lastValidatedAt: connection?.lastValidatedAt || null,
    defaultDestination: user?.preferences?.recording?.defaultDestination || 'ask',
  };
}

export async function getUserDriveStatus(userId) {
  const [user, connection] = await Promise.all([
    User.findById(userId),
    UserGoogleDriveConnection.findOne({ userId }),
  ]);
  return {
    user,
    connection,
    summary: getSafeDriveSummary(user, connection),
  };
}

export async function markDriveAuthorizationError(userId, message, status = 'revoked') {
  const [user, connection] = await Promise.all([
    User.findById(userId),
    UserGoogleDriveConnection.findOneAndUpdate(
      { userId },
      {
        $set: {
          connectionStatus: status,
          lastError: message,
        },
      },
      { new: true }
    ),
  ]);

  if (user) {
    emitToUser(userId, 'integrations:google_drive_updated', {
      googleDrive: getSafeDriveSummary(user, connection),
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

  const user = await User.findById(statePayload.sub);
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
    const mocked = await testHandlers.exchangeCode(code, { userId: String(user._id) });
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

  const existingConn = await UserGoogleDriveConnection.findOne({ userId: user._id }).select(
    '+encryptedRefreshToken'
  );
  const existingRefresh = existingConn?.encryptedRefreshToken || '';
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
  const expiresAt = tokens.expiry_date
    ? new Date(tokens.expiry_date)
    : new Date(Date.now() + 3500 * 1000);

  let connection = await UserGoogleDriveConnection.findOneAndUpdate(
    { userId: user._id },
    {
      $set: {
        googleAccountEmail: String(email || '').toLowerCase(),
        googleSub,
        scope: tokens.scope || GOOGLE_DRIVE_SCOPES.join(' '),
        encryptedRefreshToken: refreshEncrypted,
        encryptedAccessToken: accessEncrypted,
        tokenExpiry: expiresAt,
        selectedFolderId: existingConn?.selectedFolderId || 'root',
        selectedFolderName: existingConn?.selectedFolderName || 'My Drive',
        connectionStatus: 'connected',
        lastError: '',
        connectedAt: new Date(),
        lastValidatedAt: new Date(),
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  if (
    !user.preferences?.recording?.defaultDestination ||
    user.preferences.recording.defaultDestination === 'ask'
  ) {
    user.preferences.recording.defaultDestination = 'google_drive';
    await user.save();
  }

  // Auto-provision a clean default folder if still on root
  if (connection.selectedFolderId === 'root') {
    try {
      const folder = await createDriveFolder(user._id, 'Meridian Recordings');
      connection = await UserGoogleDriveConnection.findOneAndUpdate(
        { _id: connection._id },
        {
          $set: {
            selectedFolderId: folder.id,
            selectedFolderName: folder.name,
          },
        },
        { new: true }
      );
    } catch (err) {
      logger.warn({ err }, 'Could not auto-create default Meridian Recordings Drive folder');
      if (err?.message && err?.code !== 'GOOGLE_DRIVE_REVOKED') {
        connection = await UserGoogleDriveConnection.findOneAndUpdate(
          { _id: connection._id },
          { $set: { lastError: err.message } },
          { new: true }
        );
      }
    }
  }

  emitToUser(user._id, 'integrations:google_drive_updated', {
    googleDrive: getSafeDriveSummary(user, connection),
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
  const [user, connection] = await Promise.all([
    User.findById(userId),
    UserGoogleDriveConnection.findOne({ userId }).select(
      '+encryptedRefreshToken +encryptedAccessToken +tokenExpiry'
    ),
  ]);

  if (
    !user ||
    !connection ||
    connection.connectionStatus !== 'connected' ||
    !connection.encryptedRefreshToken
  ) {
    throw ApiError.badRequest(
      'Google Drive is not connected for this account.',
      'GOOGLE_DRIVE_NOT_CONNECTED'
    );
  }

  if (testHandlers?.getAccessToken) {
    try {
      const accessToken = await testHandlers.getAccessToken(userId, connection);
      return {
        user,
        connection,
        accessToken,
        drive: testHandlers.createDriveClient?.(userId, accessToken),
      };
    } catch (err) {
      const parsed = parseDriveErrorReason(err);
      if (parsed.kind === 'revoked') {
        await markDriveAuthorizationError(userId, parsed.message, 'revoked');
        throw ApiError.unauthorized(parsed.message, 'GOOGLE_DRIVE_REVOKED');
      }
      throw err;
    }
  }

  const key = getEncryptionKey();
  const refreshToken = decryptSecret(connection.encryptedRefreshToken, key);
  let accessToken = connection.encryptedAccessToken
    ? decryptSecret(connection.encryptedAccessToken, key)
    : '';
  const expired =
    !connection.tokenExpiry || new Date(connection.tokenExpiry).getTime() <= Date.now() + 60_000;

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
      await UserGoogleDriveConnection.updateOne(
        { _id: connection._id },
        {
          $set: {
            encryptedAccessToken: encryptSecret(accessToken, key),
            tokenExpiry: new Date(creds.expiry_date || Date.now() + 3500 * 1000),
            ...(creds.refresh_token
              ? { encryptedRefreshToken: encryptSecret(creds.refresh_token, key) }
              : {}),
            lastError: '',
            lastValidatedAt: new Date(),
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
  return { user, connection, accessToken, drive };
}

export async function testGoogleDriveConnection(userId) {
  const { user, connection, drive } = await getAuthorizedDriveContext(userId);
  try {
    let aboutData = null;
    if (testHandlers?.testConnection) {
      aboutData = await testHandlers.testConnection(userId, connection);
    } else {
      const aboutRes = await drive.about.get({
        fields: 'user(emailAddress,displayName),storageQuota(limit,usage)',
      });
      aboutData = {
        email: aboutRes.data?.user?.emailAddress || connection.googleAccountEmail,
        quotaUsedBytes: Number(aboutRes.data?.storageQuota?.usage || 0),
        quotaLimitBytes: Number(aboutRes.data?.storageQuota?.limit || 0),
      };

      if (connection.selectedFolderId && connection.selectedFolderId !== 'root') {
        const folderRes = await drive.files.get({
          fileId: connection.selectedFolderId,
          fields: 'id, name, trashed',
        });
        if (!folderRes.data?.id || folderRes.data.trashed) {
          throw new Error(
            `Selected folder "${connection.selectedFolderName}" was moved or deleted in Google Drive.`
          );
        }
      }
    }

    const updatedConn = await UserGoogleDriveConnection.findOneAndUpdate(
      { _id: connection._id },
      {
        $set: {
          lastValidatedAt: new Date(),
          lastError: '',
          ...(aboutData?.email ? { googleAccountEmail: String(aboutData.email).toLowerCase() } : {}),
        },
      },
      { new: true }
    );

    emitToUser(userId, 'integrations:google_drive_updated', {
      googleDrive: getSafeDriveSummary(user, updatedConn),
    });

    return {
      valid: true,
      email: updatedConn.googleAccountEmail,
      folderId: updatedConn.selectedFolderId,
      folderName: updatedConn.selectedFolderName,
      lastValidatedAt: updatedConn.lastValidatedAt,
      quotaUsedBytes: aboutData?.quotaUsedBytes ?? null,
      quotaLimitBytes: aboutData?.quotaLimitBytes ?? null,
    };
  } catch (err) {
    const parsed = parseDriveErrorReason(err);
    if (parsed.kind === 'revoked') {
      await markDriveAuthorizationError(userId, parsed.message, 'revoked');
      throw ApiError.unauthorized(parsed.message, 'GOOGLE_DRIVE_REVOKED');
    }
    await UserGoogleDriveConnection.updateOne(
      { _id: connection._id },
      { $set: { lastError: parsed.message } }
    );
    throw ApiError.badGateway(parsed.message, 'GOOGLE_DRIVE_TEST_FAILED');
  }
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

export async function selectDriveFolderForUser(userId, folder) {
  const [user, connection] = await Promise.all([
    User.findById(userId),
    UserGoogleDriveConnection.findOneAndUpdate(
      { userId },
      {
        $set: {
          selectedFolderId: folder.id,
          selectedFolderName: folder.name,
          lastError: '',
        },
      },
      { new: true }
    ),
  ]);
  const summary = getSafeDriveSummary(user, connection);
  emitToUser(userId, 'integrations:google_drive_updated', { googleDrive: summary });
  return summary;
}

export async function updateDrivePreferencesForUser(
  userId,
  { selectedFolderId, selectedFolderName, defaultDestination }
) {
  const connUpdates = {};
  if (selectedFolderId !== undefined) connUpdates.selectedFolderId = selectedFolderId;
  if (selectedFolderName !== undefined) connUpdates.selectedFolderName = selectedFolderName;

  const [user, connection] = await Promise.all([
    defaultDestination !== undefined
      ? User.findByIdAndUpdate(
          userId,
          { $set: { 'preferences.recording.defaultDestination': defaultDestination } },
          { new: true }
        )
      : User.findById(userId),
    Object.keys(connUpdates).length > 0
      ? UserGoogleDriveConnection.findOneAndUpdate(
          { userId },
          { $set: connUpdates },
          { new: true, upsert: true, setDefaultsOnInsert: true }
        )
      : UserGoogleDriveConnection.findOne({ userId }),
  ]);

  const summary = getSafeDriveSummary(user, connection);
  emitToUser(userId, 'integrations:google_drive_updated', { googleDrive: summary });
  return summary;
}

export async function disconnectGoogleDrive(userId) {
  const [user, conn] = await Promise.all([
    User.findById(userId),
    UserGoogleDriveConnection.findOne({ userId }).select(
      '+encryptedRefreshToken +encryptedAccessToken'
    ),
  ]);
  if (!user) throw ApiError.notFound('User not found');

  if (conn?.encryptedRefreshToken && !testHandlers) {
    try {
      const oauth2 = createOAuthClient();
      const refresh = decryptSecret(conn.encryptedRefreshToken, getEncryptionKey());
      await oauth2.revokeToken(refresh);
    } catch {
      // Best-effort remote revocation; always wipe local encrypted credentials cleanly
    }
  }

  const updatedConn = await UserGoogleDriveConnection.findOneAndUpdate(
    { userId: user._id },
    {
      $set: {
        connectionStatus: 'disconnected',
        googleAccountEmail: '',
        googleSub: '',
        scope: '',
        encryptedRefreshToken: '',
        encryptedAccessToken: '',
        tokenExpiry: null,
        selectedFolderId: 'root',
        selectedFolderName: 'My Drive',
        lastError: '',
        connectedAt: null,
        lastValidatedAt: null,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  if (user.preferences?.recording?.defaultDestination === 'google_drive') {
    user.preferences.recording.defaultDestination = 'ask';
    await user.save();
  }

  // Flag pending Drive uploads owned ONLY by this user so temporary recordings are preserved for reconnect & retry
  await Recording.updateMany(
    {
      $or: [{ ownerId: user._id }, { startedByUserId: user._id }],
      destination: 'google_drive',
      uploadStatus: { $in: ['pending', 'uploading'] },
    },
    {
      $set: {
        uploadStatus: 'action_required',
        uploadError:
          'Google Drive was disconnected before upload completed. Reconnect Google Drive and retry.',
        errorDetails:
          'Google Drive was disconnected before upload completed. Reconnect Google Drive and retry.',
      },
    }
  );

  const summary = getSafeDriveSummary(user, updatedConn);
  emitToUser(user._id, 'integrations:google_drive_updated', { googleDrive: summary });

  await createNotification({
    userId: user._id,
    type: 'drive_alert',
    title: 'Google Drive disconnected',
    body: 'Your Google Drive tokens were removed. Pending Drive uploads require reconnection.',
    link: '/recordings',
  }).catch(() => {});

  return summary;
}

export async function createDriveResumableSession({
  userId,
  recordingId = '',
  fileName,
  mimeType = 'video/webm',
  folderId = '',
  sizeBytes = 0,
  origin = '',
}) {
  const { connection, accessToken } = await getAuthorizedDriveContext(userId);
  const targetFolderId = folderId || connection.selectedFolderId || 'root';

  if (testHandlers?.createResumableSession) {
    return testHandlers.createResumableSession({
      userId,
      recordingId,
      connection,
      fileName,
      mimeType,
      folderId: targetFolderId,
      sizeBytes,
    });
  }

  const metadata = {
    name: fileName,
    mimeType,
    ...(recordingId ? { appProperties: { meridianRecordingId: String(recordingId) } } : {}),
    ...(targetFolderId && targetFolderId !== 'root' ? { parents: [targetFolderId] } : {}),
  };

  const allowedOrigin =
    origin && (env.corsOrigins.includes(origin) || !env.isProduction) ? origin : env.frontendUrl;

  const initRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,mimeType,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        ...(sizeBytes > 0 ? { 'X-Upload-Content-Length': String(sizeBytes) } : {}),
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

export async function findDriveFileByRecordingId({ userId, recordingId }) {
  const { drive } = await getAuthorizedDriveContext(userId);
  if (testHandlers?.findFileByRecordingId) {
    return testHandlers.findFileByRecordingId(userId, recordingId);
  }
  try {
    const safeRecId = String(recordingId || '').replace(/'/g, '');
    const res = await drive.files.list({
      q: `appProperties has { key='meridianRecordingId' and value='${safeRecId}' } and trashed = false`,
      fields: 'files(id, name, size, mimeType, webViewLink, createdTime)',
      orderBy: 'createdTime desc',
      pageSize: 1,
    });
    const file = res.data?.files?.[0];
    if (!file?.id) {
      throw ApiError.badRequest(
        'Uploaded recording file could not be verified in Google Drive.',
        'GOOGLE_DRIVE_FILE_NOT_FOUND'
      );
    }
    return {
      id: file.id,
      name: file.name,
      sizeBytes: Number(file.size || 0),
      mimeType: file.mimeType,
      webViewLink: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`,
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
  recordingId = '',
  sourceUrl,
  localFilePath = '',
  fileName,
  mimeType = 'video/mp4',
  folderId = '',
}) {
  const { connection, drive } = await getAuthorizedDriveContext(userId);
  const targetFolderId = folderId || connection.selectedFolderId || 'root';

  if (testHandlers?.uploadFromUrl) {
    return testHandlers.uploadFromUrl({
      userId,
      recordingId,
      connection,
      sourceUrl: sourceUrl || localFilePath,
      localFilePath,
      fileName,
      mimeType,
      folderId: targetFolderId,
    });
  }

  let bodyStream = null;
  if (localFilePath) {
    const fs = await import('fs');
    bodyStream = fs.createReadStream(localFilePath);
  } else {
    const remoteRes = await fetch(sourceUrl);
    if (!remoteRes.ok || !remoteRes.body) {
      throw new Error(`Failed to fetch Egress source file (HTTP ${remoteRes.status})`);
    }
    bodyStream = Readable.fromWeb(remoteRes.body);
  }
  try {
    const res = await drive.files.create({
      requestBody: {
        name: fileName,
        ...(recordingId ? { appProperties: { meridianRecordingId: String(recordingId) } } : {}),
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
      email: connection.googleAccountEmail || '',
    };
  } catch (err) {
    const parsed = parseDriveErrorReason(err);
    if (parsed.kind === 'revoked') {
      await markDriveAuthorizationError(userId, parsed.message, 'revoked');
      throw ApiError.unauthorized(parsed.message, 'GOOGLE_DRIVE_REVOKED');
    }
    const wrapped = new Error(parsed.message);
    if (parsed.kind === 'quota') wrapped.code = 'GOOGLE_DRIVE_QUOTA_EXCEEDED';
    throw wrapped;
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
      throw ApiError.notFound(
        'Recording file no longer exists in Google Drive',
        'DRIVE_FILE_MISSING'
      );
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
