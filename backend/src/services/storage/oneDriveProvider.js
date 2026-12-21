import jwt from 'jsonwebtoken';
import { Readable } from 'stream';
import { env } from '../../config/env.js';
import { UserStorageConnection } from '../../database/models/index.js';
import { ApiError } from '../../utils/ApiError.js';
import { decryptSecret, encryptSecret } from '../../utils/crypto.js';
import { getRawStoragePolicy } from './storageConfigService.js';

let testHandlers = null;

export function setOneDriveTestHandlers(handlers = null) {
  testHandlers = handlers;
}

function getEncryptionKey() {
  return env.googleDrive.tokenEncryptionKey || env.totpEncryptionKey;
}

async function getOAuthCfg() {
  const policy = await getRawStoragePolicy();
  const cfg = policy.providers.onedrive;
  if (!cfg?.enabled && !testHandlers) {
    throw ApiError.forbidden('Microsoft OneDrive integration is currently disabled by administrator', 'PROVIDER_DISABLED');
  }
  const clientId = cfg?.clientId || env.onedrive.clientId;
  const clientSecret = cfg?.clientSecret || env.onedrive.clientSecret;
  const redirectUri = cfg?.redirectUri || env.onedrive.redirectUri;
  const tenantId = cfg?.tenantId || env.onedrive.tenantId || 'common';
  if ((!clientId || !clientSecret || !redirectUri) && !testHandlers) {
    throw ApiError.serviceUnavailable(
      'OneDrive OAuth credentials are not configured on the server.',
      'ONEDRIVE_UNCONFIGURED'
    );
  }
  return { clientId: clientId || 'test-od-id', clientSecret: clientSecret || 'test-od-sec', redirectUri: redirectUri || `${env.frontendUrl}/settings?tab=recording`, tenantId };
}

export async function createOneDriveAuthUrl(userId, returnTo = '/settings?tab=recording') {
  const cfg = await getOAuthCfg();
  const state = jwt.sign(
    { type: 'onedrive_oauth', sub: String(userId), returnTo },
    env.jwt.accessSecret,
    { expiresIn: '15m' }
  );
  if (testHandlers?.buildAuthUrl) {
    return testHandlers.buildAuthUrl({ userId, state, cfg });
  }
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    response_type: 'code',
    redirect_uri: cfg.redirectUri,
    response_mode: 'query',
    scope: 'Files.ReadWrite offline_access User.Read',
    state,
  });
  return `https://login.microsoftonline.com/${encodeURIComponent(cfg.tenantId)}/oauth2/v2.0/authorize?${params.toString()}`;
}

export async function completeOneDriveOAuth({ code, state }) {
  let payload;
  try {
    payload = jwt.verify(String(state || ''), env.jwt.accessSecret);
  } catch {
    throw ApiError.unauthorized('Invalid or expired OneDrive authorization state', 'INVALID_STATE');
  }
  if (payload?.type !== 'onedrive_oauth' || !payload.sub) {
    throw ApiError.unauthorized('Invalid OneDrive OAuth state', 'INVALID_STATE');
  }

  const cfg = await getOAuthCfg();
  let tokens;
  let profile;

  if (testHandlers?.exchangeCode) {
    const out = await testHandlers.exchangeCode({ code, userId: payload.sub });
    tokens = out.tokens;
    profile = out.profile;
  } else {
    const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(cfg.tenantId)}/oauth2/v2.0/token`;
    const body = new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      code,
      redirect_uri: cfg.redirectUri,
      grant_type: 'authorization_code',
    });
    const res = await fetch(tokenUrl, { method: 'POST', body });
    if (!res.ok) {
      throw ApiError.badGateway('Failed to exchange OneDrive authorization code');
    }
    tokens = await res.json();

    const meRes = await fetch('https://graph.microsoft.com/v1.0/me', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    profile = meRes.ok ? await meRes.json() : {};
  }

  const key = getEncryptionKey();
  const conn = await UserStorageConnection.findOneAndUpdate(
    { userId: payload.sub, provider: 'onedrive' },
    {
      $set: {
        accountEmail: String(profile?.mail || profile?.userPrincipalName || '').toLowerCase(),
        accountName: profile?.displayName || 'OneDrive Account',
        providerAccountId: String(profile?.id || ''),
        scope: tokens.scope || 'Files.ReadWrite offline_access User.Read',
        encryptedAccessToken: tokens.access_token ? encryptSecret(tokens.access_token, key) : '',
        ...(tokens.refresh_token
          ? { encryptedRefreshToken: encryptSecret(tokens.refresh_token, key) }
          : {}),
        tokenExpiry: new Date(Date.now() + Number(tokens.expires_in || 3600) * 1000),
        connectionStatus: 'connected',
        lastError: '',
        connectedAt: new Date(),
        lastValidatedAt: new Date(),
      },
    },
    { upsert: true, new: true }
  );

  return { connection: conn, returnTo: payload.returnTo || '/settings?tab=recording' };
}

async function getValidAccessToken(userId) {
  const conn = await UserStorageConnection.findOne({
    userId,
    provider: 'onedrive',
  }).select('+encryptedAccessToken +encryptedRefreshToken +tokenExpiry');

  if (!conn || conn.connectionStatus === 'disconnected') {
    throw ApiError.badRequest('Microsoft OneDrive is not connected', 'ONEDRIVE_DISCONNECTED');
  }
  const key = getEncryptionKey();
  const accessToken = conn.encryptedAccessToken ? decryptSecret(conn.encryptedAccessToken, key) : '';
  const refreshToken = conn.encryptedRefreshToken ? decryptSecret(conn.encryptedRefreshToken, key) : '';

  const notExpired = conn.tokenExpiry && new Date(conn.tokenExpiry).getTime() > Date.now() + 120_000;
  if (accessToken && notExpired) {
    return { accessToken, conn };
  }

  if (!refreshToken) {
    conn.connectionStatus = 'expired';
    conn.lastError = 'OneDrive session expired. Please reconnect.';
    await conn.save();
    throw ApiError.unauthorized(conn.lastError, 'ONEDRIVE_EXPIRED');
  }

  if (testHandlers?.refreshToken) {
    const out = await testHandlers.refreshToken({ refreshToken, userId });
    conn.encryptedAccessToken = encryptSecret(out.access_token, key);
    if (out.refresh_token) conn.encryptedRefreshToken = encryptSecret(out.refresh_token, key);
    conn.tokenExpiry = new Date(Date.now() + Number(out.expires_in || 3600) * 1000);
    conn.lastValidatedAt = new Date();
    await conn.save();
    return { accessToken: out.access_token, conn };
  }

  const cfg = await getOAuthCfg();
  const res = await fetch(
    `https://login.microsoftonline.com/${encodeURIComponent(cfg.tenantId)}/oauth2/v2.0/token`,
    {
      method: 'POST',
      body: new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }),
    }
  );
  if (!res.ok) {
    conn.connectionStatus = 'revoked';
    conn.lastError = 'OneDrive authorization revoked or expired. Reconnect in Settings.';
    await conn.save();
    throw ApiError.unauthorized(conn.lastError, 'ONEDRIVE_REVOKED');
  }
  const tokens = await res.json();
  conn.encryptedAccessToken = encryptSecret(tokens.access_token, key);
  if (tokens.refresh_token) conn.encryptedRefreshToken = encryptSecret(tokens.refresh_token, key);
  conn.tokenExpiry = new Date(Date.now() + Number(tokens.expires_in || 3600) * 1000);
  conn.connectionStatus = 'connected';
  conn.lastValidatedAt = new Date();
  await conn.save();
  return { accessToken: tokens.access_token, conn };
}

export const OneDriveProvider = {
  name: 'onedrive',

  async getStatus(userId) {
    const policy = await getRawStoragePolicy();
    const conn = await UserStorageConnection.findOne({ userId, provider: 'onedrive' });
    return {
      provider: 'onedrive',
      enabledByAdmin: Boolean(policy.providers.onedrive.enabled),
      configured: Boolean(
        testHandlers ||
          (policy.providers.onedrive.clientId &&
            policy.providers.onedrive.clientSecret &&
            policy.providers.onedrive.redirectUri)
      ),
      connected: conn?.connectionStatus === 'connected',
      connectionStatus: conn?.connectionStatus || 'disconnected',
      accountEmail: conn?.accountEmail || '',
      selectedFolderId: conn?.selectedFolderId || 'root',
      selectedFolderName: conn?.selectedFolderName || 'OneDrive Root',
      quotaUsedBytes: conn?.quotaUsedBytes ?? null,
      quotaTotalBytes: conn?.quotaTotalBytes ?? null,
      lastError: conn?.lastError || '',
    };
  },

  async testConnection(userId) {
    const { accessToken, conn } = await getValidAccessToken(userId);
    if (testHandlers?.getDriveQuota) {
      const q = await testHandlers.getDriveQuota({ userId });
      conn.quotaTotalBytes = q.total ?? null;
      conn.quotaUsedBytes = q.used ?? null;
      conn.lastValidatedAt = new Date();
      await conn.save();
      return { connected: true, email: conn.accountEmail, quota: q };
    }
    const res = await fetch('https://graph.microsoft.com/v1.0/me/drive', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) throw ApiError.badGateway('Failed to validate OneDrive drive access');
    const json = await res.json();
    conn.quotaTotalBytes = json.quota?.total ?? null;
    conn.quotaUsedBytes = json.quota?.used ?? null;
    conn.lastValidatedAt = new Date();
    await conn.save();
    return { connected: true, email: conn.accountEmail, quota: json.quota || null };
  },

  async listFolders(userId) {
    const { accessToken } = await getValidAccessToken(userId);
    if (testHandlers?.listFolders) {
      return testHandlers.listFolders({ userId });
    }
    const res = await fetch(
      "https://graph.microsoft.com/v1.0/me/drive/root/children?$filter=folder ne null&$select=id,name,webUrl",
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!res.ok) throw ApiError.badGateway('Unable to list OneDrive folders');
    const json = await res.json();
    const list = (json.value || []).map((f) => ({ id: f.id, name: f.name }));
    return [{ id: 'root', name: 'OneDrive Root' }, ...list];
  },

  async createFolder(userId, folderName) {
    const { accessToken } = await getValidAccessToken(userId);
    if (testHandlers?.createFolder) {
      return testHandlers.createFolder({ userId, name: folderName });
    }
    const res = await fetch('https://graph.microsoft.com/v1.0/me/drive/root/children', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: folderName,
        folder: {},
        '@microsoft.graph.conflictBehavior': 'rename',
      }),
    });
    if (!res.ok) throw ApiError.badGateway('Unable to create OneDrive folder');
    const json = await res.json();
    return { id: json.id, name: json.name };
  },

  async uploadFromUrl(userId, { sourceUrl, fileName, folderId = 'root', recordingId }) {
    const { accessToken, conn } = await getValidAccessToken(userId);
    if (testHandlers?.uploadFromUrl) {
      return testHandlers.uploadFromUrl({ userId, sourceUrl, fileName, folderId, recordingId, conn });
    }

    const sourceRes = await fetch(sourceUrl);
    if (!sourceRes.ok) {
      throw new Error(`Unable to fetch source recording (${sourceRes.status})`);
    }
    const buf = Buffer.from(await sourceRes.arrayBuffer());
    const itemPath =
      !folderId || folderId === 'root'
        ? `https://graph.microsoft.com/v1.0/me/drive/root:/${encodeURIComponent(fileName)}:/createUploadSession`
        : `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(folderId)}:/${encodeURIComponent(fileName)}:/createUploadSession`;

    const sessionRes = await fetch(itemPath, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ item: { name: fileName } }),
    });
    if (!sessionRes.ok) throw new Error('OneDrive upload session creation failed');
    const { uploadUrl } = await sessionRes.json();

    const chunkSize = 5 * 1024 * 1024;
    let uploadedItem = null;
    for (let start = 0; start < buf.length; start += chunkSize) {
      const end = Math.min(start + chunkSize, buf.length);
      const chunk = buf.subarray(start, end);
      const upRes = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Length': String(chunk.length),
          'Content-Range': `bytes ${start}-${end - 1}/${buf.length}`,
        },
        body: chunk,
      });
      if (upRes.status === 200 || upRes.status === 201) {
        uploadedItem = await upRes.json();
      } else if (!upRes.ok) {
        throw new Error(`OneDrive chunk upload failed (${upRes.status})`);
      }
    }

    return {
      fileId: uploadedItem?.id || '',
      webUrl: uploadedItem?.webUrl || '',
      sizeBytes: uploadedItem?.size || buf.length,
      accountEmail: conn.accountEmail,
    };
  },

  async openDownloadStream(userId, fileId) {
    const { accessToken } = await getValidAccessToken(userId);
    if (testHandlers?.downloadStream) {
      return testHandlers.downloadStream({ userId, fileId });
    }
    const res = await fetch(
      `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(fileId)}/content`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!res.ok) throw ApiError.badGateway('Unable to stream file from OneDrive');
    return Readable.fromWeb(res.body);
  },

  async deleteFile(userId, fileId) {
    if (!fileId) return { deleted: true };
    const { accessToken } = await getValidAccessToken(userId);
    if (testHandlers?.deleteFile) {
      return testHandlers.deleteFile({ userId, fileId });
    }
    const res = await fetch(
      `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(fileId)}`,
      { method: 'DELETE', headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!res.ok && res.status !== 404) {
      throw new Error(`OneDrive delete failed (${res.status})`);
    }
    return { deleted: true };
  },

  async disconnect(userId) {
    await UserStorageConnection.findOneAndUpdate(
      { userId, provider: 'onedrive' },
      {
        $set: {
          connectionStatus: 'disconnected',
          encryptedAccessToken: '',
          encryptedRefreshToken: '',
          tokenExpiry: null,
        },
      }
    );
    return { disconnected: true };
  },
};
