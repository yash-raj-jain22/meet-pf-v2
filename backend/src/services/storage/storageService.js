import mongoose from 'mongoose';
import { env, isCloudinaryConfigured } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AdminAuditLog, Recording, User, UserStorageConnection } from '../../database/models/index.js';
import { deleteCloudinaryAsset } from '../cloudinaryService.js';
import { sendEmail } from '../emailService.js';
import { renderTemplateByKey } from '../email/emailTemplateService.js';
import {
  deleteDriveFile,
  getUserDriveStatus,
  streamRemoteUrlToGoogleDrive,
} from '../googleDriveService.js';
import { createNotification } from '../notificationService.js';
import { DropboxProvider } from './dropboxProvider.js';
import { OneDriveProvider } from './oneDriveProvider.js';
import { getRawStoragePolicy } from './storageConfigService.js';

export function getCloudProviderImpl(provider) {
  if (provider === 'onedrive') return OneDriveProvider;
  if (provider === 'dropbox') return DropboxProvider;
  return null;
}

export async function getUserAllStorageOverview(userId) {
  const [driveStatus, onedriveStatus, dropboxStatus, user, policy] = await Promise.all([
    getUserDriveStatus(userId),
    OneDriveProvider.getStatus(userId),
    DropboxProvider.getStatus(userId),
    User.findById(userId).select('preferences.recording'),
    getRawStoragePolicy(),
  ]);

  return {
    policy: {
      allowMeetingRecording: policy.allowMeetingRecording,
      allowPersistentRecordingStorage: policy.allowPersistentRecordingStorage,
      retentionEnabled: policy.retentionEnabled,
      retentionDays: policy.retentionDays,
      maxRetentionDays: policy.maxRetentionDays,
    },
    defaultDestination: user?.preferences?.recording?.defaultDestination || 'ask',
    providers: {
      google_drive: {
        provider: 'google_drive',
        enabledByAdmin: policy.providers.google_drive.enabled !== false,
        configured: Boolean(driveStatus.configured),
        connected: Boolean(driveStatus.connected),
        connectionStatus: driveStatus.connection?.connectionStatus || 'disconnected',
        accountEmail: driveStatus.connection?.googleAccountEmail || '',
        selectedFolderId: driveStatus.connection?.selectedFolderId || 'root',
        selectedFolderName: driveStatus.connection?.selectedFolderName || 'My Drive',
        lastError: driveStatus.connection?.lastError || '',
      },
      onedrive: onedriveStatus,
      dropbox: dropboxStatus,
    },
  };
}

export async function updateCloudStoragePreferences(
  userId,
  { provider, selectedFolderId, selectedFolderName, defaultDestination }
) {
  if (provider && ['onedrive', 'dropbox'].includes(provider)) {
    const patch = {};
    if (selectedFolderId !== undefined) patch.selectedFolderId = selectedFolderId;
    if (selectedFolderName !== undefined) patch.selectedFolderName = selectedFolderName;
    if (Object.keys(patch).length) {
      await UserStorageConnection.findOneAndUpdate(
        { userId, provider },
        { $set: patch },
        { new: true }
      );
    }
  }
  if (defaultDestination && ['google_drive', 'onedrive', 'dropbox', 'app_storage', 'ask'].includes(defaultDestination)) {
    await User.updateOne(
      { _id: userId },
      { $set: { 'preferences.recording.defaultDestination': defaultDestination } }
    );
  }
  return getUserAllStorageOverview(userId);
}

export async function uploadRecordingToCloudProvider({
  provider,
  userId,
  recording,
  sourceUrl,
}) {
  if (provider === 'google_drive') {
    const uploaded = await streamRemoteUrlToGoogleDrive(userId, {
      sourceUrl,
      fileName: recording.fileName || `${recording.title || 'Recording'}.${recording.format || 'mp4'}`,
      mimeType: recording.mode === 'audio_only' ? 'audio/mp4' : 'video/mp4',
      folderId: recording.destinationFolderId || recording.googleDriveFolderId || 'root',
      recordingId: String(recording._id),
    });
    return {
      fileId: uploaded.driveFileId,
      webUrl: uploaded.webViewLink || '',
      sizeBytes: uploaded.sizeBytes || recording.sizeBytes || 0,
      accountEmail: uploaded.googleAccountEmail || '',
    };
  }

  const impl = getCloudProviderImpl(provider);
  if (!impl) {
    throw new Error(`Unsupported cloud storage provider: ${provider}`);
  }
  return impl.uploadFromUrl(userId, {
    sourceUrl,
    fileName: recording.fileName || `${recording.title || 'Recording'}.${recording.format || 'mp4'}`,
    folderId: recording.destinationFolderId || 'root',
    recordingId: String(recording._id),
  });
}

export async function deleteRecordingFromStorageProvider(rec) {
  const dest = rec.destination || rec.storageProvider;
  const ownerId = rec.ownerId || rec.startedByUserId;

  if (dest === 'google_drive' && (rec.driveFileId || rec.googleDriveFileId)) {
    await deleteDriveFile(ownerId, rec.driveFileId || rec.googleDriveFileId);
    return true;
  }
  if ((dest === 'onedrive' || dest === 'dropbox') && rec.cloudFileId) {
    const impl = getCloudProviderImpl(dest);
    await impl.deleteFile(ownerId, rec.cloudFileId);
    return true;
  }
  if (rec.cloudinaryPublicId && isCloudinaryConfigured()) {
    await deleteCloudinaryAsset({
      publicId: rec.cloudinaryPublicId,
      resourceType: rec.resourceType || 'video',
      deliveryType: rec.deliveryType || 'authenticated',
    });
    return true;
  }
  return true;
}

export async function runRecordingRetentionSweep() {
  if (mongoose.connection.readyState !== 1) return { notified: 0, deleted: 0 };
  const policy = await getRawStoragePolicy();
  if (!policy.retentionEnabled) {
    return { skipped: true, reason: 'RETENTION_DISABLED', notified: 0, deleted: 0 };
  }

  const now = new Date();
  const warnBeforeMs = Number(policy.notifyDaysBeforeDeletion || 3) * 86400_000;
  const warnThreshold = new Date(now.getTime() + warnBeforeMs);

  // 1. Pre-deletion notifications for upcoming expired recordings
  const upcomingWarn = await Recording.find({
    retentionDeletedAt: null,
    retentionNotifiedAt: null,
    expiresAt: { $ne: null, $gt: now, $lte: warnThreshold },
  }).limit(30);

  let notified = 0;
  for (const rec of upcomingWarn) {
    const ownerId = rec.ownerId || rec.startedByUserId;
    await createNotification({
      userId: ownerId,
      type: 'recording_ready',
      title: `Scheduled retention deletion: ${rec.title || rec.fileName}`,
      body: `This recording is scheduled for automatic removal on ${rec.expiresAt.toDateString()} per your ${policy.retentionDays}-day retention policy.`,
      link: '/recordings',
      dedupeKey: `retention-warn:${rec._id}:${rec.expiresAt.getTime()}`,
    }).catch(() => {});

    const owner = await User.findById(ownerId).select('email name preferences.notifications');
    if (owner && owner.preferences?.notifications?.emailEnabled !== false) {
      renderTemplateByKey('app_announcement', {
        userName: owner.name,
        title: `Recording scheduled for retention deletion`,
        bodyMessage: `"${rec.title || rec.fileName}" is scheduled to be deleted on ${rec.expiresAt.toUTCString()}.`,
        dashboardUrl: `${env.frontendUrl}/recordings`,
      })
        .then((rendered) =>
          sendEmail({
            to: owner.email,
            category: 'transactional',
            subject: rendered.subject,
            html: rendered.html,
            text: rendered.text,
            idempotencyKey: `retention_warn:${rec._id}`,
          })
        )
        .catch(() => {});
    }

    rec.retentionNotifiedAt = now;
    await rec.save();
    notified += 1;
  }

  // 2. Delete expired recordings idempotently (with safe retry state if provider token expired/disconnected)
  const due = await Recording.find({
    retentionDeletedAt: null,
    expiresAt: { $ne: null, $lte: now },
  }).limit(25);

  let deleted = 0;
  for (const rec of due) {
    const ownerId = rec.ownerId || rec.startedByUserId;
    try {
      await deleteRecordingFromStorageProvider(rec);
      rec.retentionDeletedAt = new Date();
      rec.retentionDeleteStatus = 'deleted';
      await rec.save();

      await AdminAuditLog.create({
        actorUserId: ownerId,
        actorEmail: 'system-retention-worker',
        actorName: 'Retention Policy Worker',
        action: 'recording.retention_deleted',
        targetType: 'recording',
        targetId: String(rec._id),
        targetLabel: rec.title || rec.fileName || String(rec._id),
        metadata: {
          destination: rec.destination,
          retentionDays: policy.retentionDays,
          expiresAt: rec.expiresAt,
        },
      }).catch(() => {});

      deleted += 1;
    } catch (err) {
      logger.warn(
        { recordingId: String(rec._id), err: err?.message },
        'Scheduled retention deletion deferred due to provider failure'
      );
      rec.retentionDeleteStatus = 'pending_retry';
      rec.errorDetails = `Retention deletion retry pending: ${err?.message || 'provider unavailable'}`;
      await rec.save();
    }
  }

  return { notified, deleted };
}
