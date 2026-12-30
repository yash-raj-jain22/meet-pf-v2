import mongoose from 'mongoose';
import { env, isGoogleDriveConfigured } from '../../config/env.js';
import { Recording, SystemSetting } from '../../database/models/index.js';
import { decryptSecret, encryptSecret } from '../../utils/crypto.js';
import { maskSecretValue } from '../email/emailConfigService.js';

const SETTING_KEY = 'storage_policy';

export const DEFAULT_RECORDING_BRANDING = {
  brandName: 'Meridian',
  tagline: 'Private Video Conferencing',
  accentColor: '#4F46E5',
  showIntro: true,
  introDurationSec: 3.5,
  showOutro: true,
  outroDurationSec: 2.5,
  showWatermark: true,
};

export const DEFAULT_STORAGE_POLICY = {
  allowMeetingRecording: true,
  allowPersistentRecordingStorage: true,
  emptyRoomGraceSeconds: 120,
  retentionEnabled: false,
  retentionDays: 30,
  maxRetentionDays: 365,
  notifyDaysBeforeDeletion: 3,
  recordingBranding: DEFAULT_RECORDING_BRANDING,
  providers: {
    google_drive: {
      enabled: true,
    },
    onedrive: {
      enabled: Boolean(env.onedrive.clientId),
      clientId: env.onedrive.clientId || '',
      clientSecretEncrypted: '',
      redirectUri: env.onedrive.redirectUri || '',
      tenantId: env.onedrive.tenantId || 'common',
    },
    dropbox: {
      enabled: Boolean(env.dropbox.clientId),
      clientId: env.dropbox.clientId || '',
      clientSecretEncrypted: '',
      redirectUri: env.dropbox.redirectUri || '',
    },
  },
};

function getKey() {
  return env.googleDrive.tokenEncryptionKey || env.totpEncryptionKey;
}

function decryptSafe(val) {
  if (!val) return '';
  try {
    return decryptSecret(val, getKey());
  } catch {
    return '';
  }
}

export async function getRawStoragePolicy() {
  const base = JSON.parse(JSON.stringify(DEFAULT_STORAGE_POLICY));
  if (mongoose.connection.readyState !== 1) {
    return {
      ...base,
      providers: {
        google_drive: base.providers.google_drive,
        onedrive: { ...base.providers.onedrive, clientSecret: env.onedrive.clientSecret || '' },
        dropbox: { ...base.providers.dropbox, clientSecret: env.dropbox.clientSecret || '' },
      },
    };
  }

  const doc = await SystemSetting.findOne({ key: SETTING_KEY });
  const stored = doc?.value || {};
  const merged = {
    allowMeetingRecording:
      stored.allowMeetingRecording !== undefined
        ? Boolean(stored.allowMeetingRecording)
        : base.allowMeetingRecording,
    allowPersistentRecordingStorage:
      stored.allowPersistentRecordingStorage !== undefined
        ? Boolean(stored.allowPersistentRecordingStorage)
        : base.allowPersistentRecordingStorage,
    emptyRoomGraceSeconds: Math.max(
      5,
      Math.min(1800, Number(stored.emptyRoomGraceSeconds ?? base.emptyRoomGraceSeconds) || 120)
    ),
    retentionEnabled:
      stored.retentionEnabled !== undefined
        ? Boolean(stored.retentionEnabled)
        : base.retentionEnabled,
    retentionDays: Math.max(
      1,
      Math.min(
        Number(stored.maxRetentionDays || base.maxRetentionDays),
        Number(stored.retentionDays || base.retentionDays)
      )
    ),
    maxRetentionDays: Math.max(1, Math.min(3650, Number(stored.maxRetentionDays || base.maxRetentionDays))),
    notifyDaysBeforeDeletion: Math.max(1, Math.min(30, Number(stored.notifyDaysBeforeDeletion || 3))),
    recordingBranding: {
      brandName: String(stored.recordingBranding?.brandName || DEFAULT_RECORDING_BRANDING.brandName).trim().slice(0, 60),
      tagline: String(stored.recordingBranding?.tagline || DEFAULT_RECORDING_BRANDING.tagline).trim().slice(0, 100),
      accentColor: /^#[0-9A-Fa-f]{6}$/.test(stored.recordingBranding?.accentColor || '')
        ? stored.recordingBranding.accentColor
        : DEFAULT_RECORDING_BRANDING.accentColor,
      showIntro: stored.recordingBranding?.showIntro !== undefined
        ? Boolean(stored.recordingBranding.showIntro)
        : DEFAULT_RECORDING_BRANDING.showIntro,
      introDurationSec: Math.max(
        1.5,
        Math.min(6, Number(stored.recordingBranding?.introDurationSec ?? DEFAULT_RECORDING_BRANDING.introDurationSec) || 3.5)
      ),
      showOutro: stored.recordingBranding?.showOutro !== undefined
        ? Boolean(stored.recordingBranding.showOutro)
        : DEFAULT_RECORDING_BRANDING.showOutro,
      outroDurationSec: Math.max(
        1.5,
        Math.min(5, Number(stored.recordingBranding?.outroDurationSec ?? DEFAULT_RECORDING_BRANDING.outroDurationSec) || 2.5)
      ),
      showWatermark: stored.recordingBranding?.showWatermark !== undefined
        ? Boolean(stored.recordingBranding.showWatermark)
        : DEFAULT_RECORDING_BRANDING.showWatermark,
    },
    providers: {
      google_drive: {
        ...base.providers.google_drive,
        ...(stored.providers?.google_drive || {}),
      },
      onedrive: {
        ...base.providers.onedrive,
        ...(stored.providers?.onedrive || {}),
      },
      dropbox: {
        ...base.providers.dropbox,
        ...(stored.providers?.dropbox || {}),
      },
    },
  };

  return {
    ...merged,
    providers: {
      google_drive: {
        enabled: merged.providers.google_drive.enabled !== false,
        oauthConfigured: isGoogleDriveConfigured(),
      },
      onedrive: {
        ...merged.providers.onedrive,
        clientSecret: merged.providers.onedrive.clientSecretEncrypted
          ? decryptSafe(merged.providers.onedrive.clientSecretEncrypted)
          : env.onedrive.clientSecret || '',
      },
      dropbox: {
        ...merged.providers.dropbox,
        clientSecret: merged.providers.dropbox.clientSecretEncrypted
          ? decryptSafe(merged.providers.dropbox.clientSecretEncrypted)
          : env.dropbox.clientSecret || '',
      },
    },
  };
}

export async function getMaskedStoragePolicy() {
  const cfg = await getRawStoragePolicy();
  return {
    allowMeetingRecording: cfg.allowMeetingRecording,
    allowPersistentRecordingStorage: cfg.allowPersistentRecordingStorage,
    emptyRoomGraceSeconds: cfg.emptyRoomGraceSeconds,
    retentionEnabled: cfg.retentionEnabled,
    retentionDays: cfg.retentionDays,
    maxRetentionDays: cfg.maxRetentionDays,
    notifyDaysBeforeDeletion: cfg.notifyDaysBeforeDeletion,
    recordingBranding: cfg.recordingBranding,
    providers: {
      google_drive: {
        enabled: cfg.providers.google_drive.enabled,
        oauthConfigured: isGoogleDriveConfigured(),
      },
      onedrive: {
        enabled: Boolean(cfg.providers.onedrive.enabled),
        clientId: cfg.providers.onedrive.clientId || '',
        redirectUri: cfg.providers.onedrive.redirectUri || '',
        tenantId: cfg.providers.onedrive.tenantId || 'common',
        hasClientSecret: Boolean(cfg.providers.onedrive.clientSecret),
        clientSecretMasked: maskSecretValue(cfg.providers.onedrive.clientSecret),
        oauthConfigured: Boolean(
          cfg.providers.onedrive.clientId &&
            cfg.providers.onedrive.clientSecret &&
            cfg.providers.onedrive.redirectUri
        ),
      },
      dropbox: {
        enabled: Boolean(cfg.providers.dropbox.enabled),
        clientId: cfg.providers.dropbox.clientId || '',
        redirectUri: cfg.providers.dropbox.redirectUri || '',
        hasClientSecret: Boolean(cfg.providers.dropbox.clientSecret),
        clientSecretMasked: maskSecretValue(cfg.providers.dropbox.clientSecret),
        oauthConfigured: Boolean(
          cfg.providers.dropbox.clientId &&
            cfg.providers.dropbox.clientSecret &&
            cfg.providers.dropbox.redirectUri
        ),
      },
    },
  };
}

export async function previewRetentionImpact(days = 30) {
  const cutoff = new Date(Date.now() - Math.max(1, Number(days)) * 86400_000);
  const query = {
    retentionDeletedAt: null,
    createdAt: { $lte: cutoff },
    status: { $in: ['ready', 'completed', 'processing', 'failed'] },
  };
  const [affectedCount, sample] = await Promise.all([
    Recording.countDocuments(query),
    Recording.find(query)
      .select('title destination fileName sizeBytes createdAt ownerId')
      .sort({ createdAt: 1 })
      .limit(10),
  ]);
  return { days: Number(days), cutoff, affectedCount, sample };
}

export async function updateStoragePolicy(patch = {}, actorUserId = null) {
  const doc = await SystemSetting.findOne({ key: SETTING_KEY });
  const prev = doc?.value || JSON.parse(JSON.stringify(DEFAULT_STORAGE_POLICY));
  const next = JSON.parse(JSON.stringify(prev));

  if (typeof patch.allowMeetingRecording === 'boolean') {
    next.allowMeetingRecording = patch.allowMeetingRecording;
  }
  if (typeof patch.allowPersistentRecordingStorage === 'boolean') {
    next.allowPersistentRecordingStorage = patch.allowPersistentRecordingStorage;
  }
  if (patch.emptyRoomGraceSeconds !== undefined) {
    next.emptyRoomGraceSeconds = Math.max(
      5,
      Math.min(1800, Number(patch.emptyRoomGraceSeconds) || 120)
    );
  }
  if (typeof patch.retentionEnabled === 'boolean') {
    next.retentionEnabled = patch.retentionEnabled;
  }
  if (patch.maxRetentionDays !== undefined) {
    next.maxRetentionDays = Math.max(1, Math.min(3650, Number(patch.maxRetentionDays) || 365));
  }
  if (patch.retentionDays !== undefined) {
    next.retentionDays = Math.max(
      1,
      Math.min(next.maxRetentionDays || 365, Number(patch.retentionDays) || 30)
    );
  }
  if (patch.notifyDaysBeforeDeletion !== undefined) {
    next.notifyDaysBeforeDeletion = Math.max(1, Math.min(30, Number(patch.notifyDaysBeforeDeletion) || 3));
  }
  if (patch.recordingBranding && typeof patch.recordingBranding === 'object') {
    const rb = patch.recordingBranding;
    const cur = { ...DEFAULT_RECORDING_BRANDING, ...(next.recordingBranding || {}) };
    if (typeof rb.brandName === 'string' && rb.brandName.trim()) {
      cur.brandName = rb.brandName.trim().slice(0, 60);
    }
    if (typeof rb.tagline === 'string') {
      cur.tagline = rb.tagline.trim().slice(0, 100);
    }
    if (typeof rb.accentColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(rb.accentColor.trim())) {
      cur.accentColor = rb.accentColor.trim();
    }
    if (typeof rb.showIntro === 'boolean') cur.showIntro = rb.showIntro;
    if (rb.introDurationSec !== undefined) {
      cur.introDurationSec = Math.max(1.5, Math.min(6, Number(rb.introDurationSec) || 3.5));
    }
    if (typeof rb.showOutro === 'boolean') cur.showOutro = rb.showOutro;
    if (rb.outroDurationSec !== undefined) {
      cur.outroDurationSec = Math.max(1.5, Math.min(5, Number(rb.outroDurationSec) || 2.5));
    }
    if (typeof rb.showWatermark === 'boolean') cur.showWatermark = rb.showWatermark;
    next.recordingBranding = cur;
  }

  if (patch.providers && typeof patch.providers === 'object') {
    next.providers = next.providers || JSON.parse(JSON.stringify(DEFAULT_STORAGE_POLICY.providers));
    if (patch.providers.google_drive && typeof patch.providers.google_drive.enabled === 'boolean') {
      next.providers.google_drive = {
        ...next.providers.google_drive,
        enabled: patch.providers.google_drive.enabled,
      };
    }
    for (const pKey of ['onedrive', 'dropbox']) {
      const pPatch = patch.providers[pKey];
      if (pPatch && typeof pPatch === 'object') {
        const cur = { ...(DEFAULT_STORAGE_POLICY.providers[pKey]), ...(next.providers[pKey] || {}) };
        if (typeof pPatch.enabled === 'boolean') cur.enabled = pPatch.enabled;
        if (typeof pPatch.clientId === 'string') cur.clientId = pPatch.clientId.trim();
        if (typeof pPatch.redirectUri === 'string') cur.redirectUri = pPatch.redirectUri.trim();
        if (pKey === 'onedrive' && typeof pPatch.tenantId === 'string') {
          cur.tenantId = pPatch.tenantId.trim() || 'common';
        }
        if (pPatch.clearClientSecret) {
          cur.clientSecretEncrypted = '';
        } else if (typeof pPatch.clientSecret === 'string' && pPatch.clientSecret.trim()) {
          cur.clientSecretEncrypted = encryptSecret(pPatch.clientSecret.trim(), getKey());
        }
        next.providers[pKey] = cur;
      }
    }
  }

  await SystemSetting.findOneAndUpdate(
    { key: SETTING_KEY },
    { $set: { value: next, updatedBy: actorUserId } },
    { upsert: true, new: true }
  );

  // When retention policy is enabled or days lowered, schedule future expiresAt on active recordings cleanly (never delete retroactively instantly without worker job!)
  if (next.retentionEnabled) {
    const activeRecs = await Recording.find({ retentionDeletedAt: null }).select('createdAt expiresAt');
    const ops = [];
    const maxMs = Number(next.retentionDays || 30) * 86400_000;
    for (const rec of activeRecs) {
      const capDate = new Date(new Date(rec.createdAt).getTime() + maxMs);
      if (!rec.expiresAt || rec.expiresAt > capDate) {
        ops.push({
          updateOne: {
            filter: { _id: rec._id },
            update: { $set: { expiresAt: capDate } },
          },
        });
      }
    }
    if (ops.length) {
      await Recording.bulkWrite(ops);
    }
  }

  return getMaskedStoragePolicy();
}
