import jwt from 'jsonwebtoken';
import { Readable } from 'stream';
import { env } from '../../config/env.js';
import { UserStorageConnection } from '../../database/models/index.js';
import { ApiError } from '../../utils/ApiError.js';
import { decryptSecret, encryptSecret } from '../../utils/crypto.js';
import { getRawStoragePolicy } from './storageConfigService.js';

let testHandlers = null;

export function setDropboxTestHandlers(handlers = null) {
  testHandlers = handlers;
}

function getEncryptionKey() {
  return env.googleDrive.tokenEncryptionKey || env.totpEncryptionKey;
}

async function getOAuthCfg() {
  const policy = await getRawStoragePolicy();
  const cfg = policy.providers.dropbox;
  if (!cfg?.enabled && !testHandlers) {
    throw ApiError.forbidden('Dropbox integration is disabled by administrator', 'PROVIDER_DISABLED');
  }
  const clientId = cfg?.clientId || env.dropbox.clientId;
  const clientSecret = cfg?.clientSecret || env.dropbox.clientSecret;
  const redirectUri = cfg?.redirectUri || env.dropbox.redirectUri;
  if ((!clientId || !clientSecret || !redirectUri) && !testHandlers) {
    throw ApiError.serviceUnavailable(
      'Dropbox OAuth credentials are not configured on the server.',
      'DROPBOX_UNCONFIGURED'
    );
  }
  return {
    clientId: clientId || 'test-dbx-id',
    clientSecret: clientSecret || 'test-dbx-sec',
    redirectUri: redirectUri || `${env.frontendUrl}/settings?tab=recording`,
  };
}

export async function createDropboxAuthUrl(userId, returnTo = '/settings?tab=recording') {
  const cfg = await getOAuthCfg();
  const state = jwt.sign(
    { type: 'dropbox_oauth', sub: String(userId), returnTo },
    env.jwt.accessSecret,
    { expiresIn: '15m' }
  );
  if (testHandlers?.buildAuthUrl) {
    return testHandlers.buildAuthUrl({ userId, state, cfg });
  }
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: 'code',
    token_access_type: 'offline',
    scope: 'files.content.write files.content.read account_info.read',
    state,
  });
  return `https://www.dropbox.com/oauth2/authorize?${params.toString()}`;
}

export async function completeDropboxOAuth({ code, state }) {
  let payload;
  try {
    payload = jwt.verify(String(state || ''), env.jwt.accessSecret);
  } catch {
    throw ApiError.unauthorized('Invalid or expired Dropbox authorization state', 'INVALID_STATE');
  }
  if (payload?.type !== 'dropbox_oauth' || !payload.sub) {
    throw ApiError.unauthorized('Invalid Dropbox OAuth state', 'INVALID_STATE');
  }

  const cfg = await getOAuthCfg();
  let tokens;
  let profile;

  if (testHandlers?.exchangeCode) {
    const out = await testHandlers.exchangeCode({ code, userId: payload.sub });
    tokens = out.tokens;
    profile = out.profile;
  } else {
    const res = await fetch('https://api.dropboxapi.com/oauth2/token', {
      method: 'POST',
      body: new URLSearchParams({
        code,
        grant_type: 'authorization_code',
        redirect_uri: cfg.redirectUri,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
      }),
    });
    if (!res.ok) throw ApiError.badGateway('Failed to exchange Dropbox authorization code');
    tokens = await res.json();

    const accRes = await fetch('https://api.dropboxapi.com/2/users/get_current_account', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    profile = accRes.ok ? await accRes.json() : {};
  }

  const key = getEncryptionKey();
  const conn = await UserStorageConnection.findOneAndUpdate(
    { userId: payload.sub, provider: 'dropbox' },
    {
      $set: {
        accountEmail: String(profile?.email || '').toLowerCase(),
        accountName: profile?.name?.display_name || 'Dropbox Account',
        providerAccountId: String(profile?.account_id || tokens.account_id || ''),
        scope: tokens.scope || 'files.content.write files.content.read account_info.read',
        encryptedAccessToken: tokens.access_token ? encryptSecret(tokens.access_token, key) : '',
        ...(tokens.refresh_token
          ? { encryptedRefreshToken: encryptSecret(tokens.refresh_token, key) }
          : {}),
        tokenExpiry: new Date(Date.now() + Number(tokens.expires_in || 14400) * 1000),
        selectedFolderId: '',
        selectedFolderName: 'Dropbox Apps / Meridian',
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
    provider: 'dropbox',
  }).select('+encryptedAccessToken +encryptedRefreshToken +tokenExpiry');

  if (!conn || conn.connectionStatus === 'disconnected') {
    throw ApiError.badRequest('Dropbox is not connected', 'DROPBOX_DISCONNECTED');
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
    conn.lastError = 'Dropbox session expired. Please reconnect.';
    await conn.save();
    throw ApiError.unauthorized(conn.lastError, 'DROPBOX_EXPIRED');
  }

  if (testHandlers?.refreshToken) {
    const out = await testHandlers.refreshToken({ refreshToken, userId });
    conn.encryptedAccessToken = encryptSecret(out.access_token, key);
    conn.tokenExpiry = new Date(Date.now() + Number(out.expires_in || 14400) * 1000);
    conn.lastValidatedAt = new Date();
    await conn.save();
    return { accessToken: out.access_token, conn };
  }

  const cfg = await getOAuthCfg();
  const res = await fetch('https://api.dropboxapi.com/oauth2/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
    }),
  });
  if (!res.ok) {
    conn.connectionStatus = 'revoked';
    conn.lastError = 'Dropbox authorization revoked or expired. Reconnect in Settings.';
    await conn.save();
    throw ApiError.unauthorized(conn.lastError, 'DROPBOX_REVOKED');
  }
  const tokens = await res.json();
  conn.encryptedAccessToken = encryptSecret(tokens.access_token, key);
  conn.tokenExpiry = new Date(Date.now() + Number(tokens.expires_in || 14400) * 1000);
  conn.connectionStatus = 'connected';
  conn.lastValidatedAt = new Date();
  await conn.save();
  return { accessToken: tokens.access_token, conn };
}

export const DropboxProvider = {
  name: 'dropbox',

  async getStatus(userId) {
    const policy = await getRawStoragePolicy();
    const conn = await UserStorageConnection.findOne({ userId, provider: 'dropbox' });
    return {
      provider: 'dropbox',
      enabledByAdmin: Boolean(policy.providers.dropbox.enabled),
      configured: Boolean(
        testHandlers ||
          (policy.providers.dropbox.clientId &&
            policy.providers.dropbox.clientSecret &&
            policy.providers.dropbox.redirectUri)
      ),
      connected: conn?.connectionStatus === 'connected',
      connectionStatus: conn?.connectionStatus || 'disconnected',
      accountEmail: conn?.accountEmail || '',
      selectedFolderId: conn?.selectedFolderId || '',
      selectedFolderName: conn?.selectedFolderName || 'Dropbox Root',
      quotaUsedBytes: conn?.quotaUsedBytes ?? null,
      quotaTotalBytes: conn?.quotaTotalBytes ?? null,
      lastError: conn?.lastError || '',
    };
  },

  async testConnection(userId) {
    const { accessToken, conn } = await getValidAccessToken(userId);
    if (testHandlers?.getSpaceUsage) {
      const q = await testHandlers.getSpaceUsage({ userId });
      conn.quotaUsedBytes = q.used ?? null;
      conn.quotaTotalBytes = q.allocated ?? null;
      conn.lastValidatedAt = new Date();
      await conn.save();
      return { connected: true, email: conn.accountEmail, quota: q };
    }
    const res = await fetch('https://api.dropboxapi.com/2/users/get_space_usage', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) throw ApiError.badGateway('Failed to validate Dropbox connection');
    const json = await res.json();
    conn.quotaUsedBytes = json.used ?? null;
    conn.quotaTotalBytes = json.allocation?.allocated ?? null;
    conn.lastValidatedAt = new Date();
    await conn.save();
    return { connected: true, email: conn.accountEmail, quota: json };
  },

  async listFolders(userId) {
    const { accessToken } = await getValidAccessToken(userId);
    if (testHandlers?.listFolders) {
      return testHandlers.listFolders({ userId });
    }
    const res = await fetch('https://api.dropboxapi.com/2/files/list_folder', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ path: '', recursive: false }),
    });
    if (!res.ok) throw ApiError.badGateway('Unable to list Dropbox folders');
    const json = await res.json();
    const folders = (json.entries || [])
      .filter((e) => e['.tag'] === 'folder')
      .map((f) => ({ id: f.path_lower, name: f.name }));
    return [{ id: '', name: 'Dropbox Root' }, ...folders];
  },

  async createFolder(userId, folderName) {
    const { accessToken } = await getValidAccessToken(userId);
    if (testHandlers?.createFolder) {
      return testHandlers.createFolder({ userId, name: folderName });
    }
    const clean = `/${String(folderName).replace(/^\/+/, '')}`;
    const res = await fetch('https://api.dropboxapi.com/2/files/create_folder_v2', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ path: clean, autorename: true }),
    });
    if (!res.ok) throw ApiError.badGateway('Unable to create Dropbox folder');
    const json = await res.json();
    return { id: json.metadata?.path_lower || clean, name: json.metadata?.name || folderName };
  },

  async uploadFromUrl(userId, { sourceUrl, fileName, folderId = '', recordingId }) {
    const { accessToken, conn } = await getValidAccessToken(userId);
    if (testHandlers?.uploadFromUrl) {
      return testHandlers.uploadFromUrl({ userId, sourceUrl, fileName, folderId, recordingId, conn });
    }
    const sourceRes = await fetch(sourceUrl);
    if (!sourceRes.ok) {
      throw new Error(`Unable to fetch source recording (${sourceRes.status})`);
    }
    const buf = Buffer.from(await sourceRes.arrayBuffer());
    const prefix = folderId && folderId !== 'root' ? `/${folderId.replace(/^\/+/, '')}` : '';
    const dropboxPath = `${prefix}/${fileName}`.replace(/\/+/g, '/');

    const upRes = await fetch('https://content.dropboxapi.com/2/files/upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': JSON.stringify({
          path: dropboxPath,
          mode: 'overwrite',
          autorename: false,
          mute: true,
        }),
      },
      body: buf,
    });
    if (!upRes.ok) {
      throw new Error(`Dropbox upload failed (${upRes.status})`);
    }
    const meta = await upRes.json();
    return {
      fileId: meta.id || meta.path_lower,
      webUrl: `https://www.dropbox.com/home${encodeURI(meta.path_display || dropboxPath)}`,
      sizeBytes: meta.size || buf.length,
      accountEmail: conn.accountEmail,
    };
  },

  async openDownloadStream(userId, fileId) {
    const { accessToken } = await getValidAccessToken(userId);
    if (testHandlers?.downloadStream) {
      return testHandlers.downloadStream({ userId, fileId });
    }
    const res = await fetch('https://content.dropboxapi.com/2/files/download', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Dropbox-API-Arg': JSON.stringify({ path: fileId }),
      },
    });
    if (!res.ok) throw ApiError.badGateway('Unable to stream file from Dropbox');
    return Readable.fromWeb(res.body);
  },

  async deleteFile(userId, fileId) {
    if (!fileId) return { deleted: true };
    const { accessToken } = await getValidAccessToken(userId);
    if (testHandlers?.deleteFile) {
      return testHandlers.deleteFile({ userId, fileId });
    }
    const res = await fetch('https://api.dropboxapi.com/2/files/delete_v2', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ path: fileId }),
    });
    if (!res.ok && res.status !== 409) {
      throw new Error(`Dropbox delete failed (${res.status})`);
    }
    return { deleted: true };
  },

  async disconnect(userId) {
    await UserStorageConnection.findOneAndUpdate(
      { userId, provider: 'dropbox' },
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
