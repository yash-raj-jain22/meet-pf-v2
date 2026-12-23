import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import {
  MeetingNote,
  MeetingTemplate,
  Notification,
  Recording,
  ScheduledMeeting,
  Session,
  UploadedFile,
  User,
  UserGoogleDriveConnection,
} from '../../database/models/index.js';
import { deleteCloudinaryAsset, createSignedUploadParams } from '../../services/cloudinaryService.js';
import { disconnectGoogleDrive } from '../../services/googleDriveService.js';
import { attachResolvedPermissions } from '../../services/rbacService.js';
import { getPublicReminderPolicy } from '../../services/reminderConfigService.js';
import { syncUserUpcomingReminders } from '../../services/reminderService.js';
import { clearAuthCookies } from '../../services/tokenService.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';

export const updateProfile = asyncHandler(async (req, res) => {
  const { name, avatarColor, avatarUrl } = req.body;
  if (name !== undefined) req.user.name = name;
  if (avatarColor !== undefined) req.user.avatarColor = avatarColor;
  if (avatarUrl !== undefined) req.user.avatarUrl = avatarUrl;
  await req.user.save();
  res.json({ ok: true, data: { user: await attachResolvedPermissions(req.user) } });
});

export const getAvatarUploadSignature = asyncHandler(async (req, res) => {
  const folder = 'meridian/avatars';
  const publicId = `user_${String(req.user._id)}_${Date.now()}`;
  const params = createSignedUploadParams({
    folder,
    publicId,
    resourceType: 'image',
    deliveryType: 'upload',
  });
  res.json({ ok: true, data: params });
});

export const saveUploadedAvatar = asyncHandler(async (req, res) => {
  const { avatarUrl, publicId } = req.body;
  const expectedPrefix = `meridian/avatars/user_${String(req.user._id)}_`;
  if (!publicId.startsWith(expectedPrefix) && !publicId.startsWith(`user_${String(req.user._id)}_`)) {
    throw ApiError.forbidden('Avatar asset does not match your account', 'AVATAR_OWNERSHIP_MISMATCH');
  }

  const oldPublicId = req.user.avatarPublicId;
  req.user.avatarUrl = avatarUrl;
  req.user.avatarPublicId = publicId;
  await req.user.save();

  if (oldPublicId && oldPublicId !== publicId) {
    await deleteCloudinaryAsset({
      publicId: oldPublicId,
      resourceType: 'image',
      deliveryType: 'upload',
    }).catch(() => {});
  }

  res.json({ ok: true, data: { user: await attachResolvedPermissions(req.user) } });
});

export const removeAvatar = asyncHandler(async (req, res) => {
  const oldPublicId = req.user.avatarPublicId;
  req.user.avatarUrl = '';
  req.user.avatarPublicId = '';
  await req.user.save();

  if (oldPublicId) {
    await deleteCloudinaryAsset({
      publicId: oldPublicId,
      resourceType: 'image',
      deliveryType: 'upload',
    }).catch(() => {});
  }

  res.json({ ok: true, data: { user: await attachResolvedPermissions(req.user) } });
});

export const getReminderPolicy = asyncHandler(async (_req, res) => {
  const policy = await getPublicReminderPolicy();
  res.json({ ok: true, data: { policy } });
});

export const updatePreferences = asyncHandler(async (req, res) => {
  if (req.body.notifications) {
    const policy = await getPublicReminderPolicy();
    if (Array.isArray(req.body.notifications.reminderTimings)) {
      const allowedSet = new Set(policy.availableTimings || []);
      const filtered = [...new Set(req.body.notifications.reminderTimings)]
        .filter((t) => allowedSet.size === 0 || allowedSet.has(t))
        .sort((a, b) => b - a);
      if (filtered.length === 0) {
        throw ApiError.badRequest(
          'Selected reminder timing is not permitted by platform reminder policy',
          'REMINDER_TIMING_NOT_ALLOWED'
        );
      }
      req.body.notifications.reminderTimings = filtered;
    }
    if (req.body.notifications.browserNotifications !== undefined) {
      req.body.notifications.desktopNotifications = Boolean(
        req.body.notifications.browserNotifications
      );
    } else if (req.body.notifications.desktopNotifications !== undefined) {
      req.body.notifications.browserNotifications = Boolean(
        req.body.notifications.desktopNotifications
      );
    }
  }

  const sections = ['audio', 'video', 'meeting', 'recording', 'notifications', 'appearance', 'privacy'];
  for (const section of sections) {
    if (req.body[section]) {
      req.user.preferences[section] = req.user.preferences[section] || {};
      Object.assign(req.user.preferences[section], req.body[section]);
    }
  }
  await req.user.save();

  if (req.body.notifications) {
    await syncUserUpcomingReminders(req.user._id).catch(() => {});
  }

  res.json({ ok: true, data: { user: await attachResolvedPermissions(req.user) } });
});

export const getNotifications = asyncHandler(async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
  const unreadOnly = req.query.unreadOnly === '1' || req.query.unreadOnly === 'true';
  const query = { userId: req.user._id };
  if (unreadOnly) query.readAt = null;

  const [notifications, unreadCount] = await Promise.all([
    Notification.find(query).sort({ createdAt: -1 }).limit(limit),
    Notification.countDocuments({ userId: req.user._id, readAt: null }),
  ]);
  res.json({ ok: true, data: { notifications, unreadCount } });
});

export const markNotificationRead = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    throw ApiError.notFound('Notification not found');
  }
  const notif = await Notification.findOneAndUpdate(
    { _id: req.params.id, userId: req.user._id },
    { $set: { readAt: new Date() } },
    { new: true }
  );
  if (!notif) throw ApiError.notFound('Notification not found');
  res.json({ ok: true, data: { notification: notif } });
});

export const markAllNotificationsRead = asyncHandler(async (req, res) => {
  const result = await Notification.updateMany(
    { userId: req.user._id, readAt: null },
    { $set: { readAt: new Date() } }
  );
  res.json({ ok: true, data: { updatedCount: result.modifiedCount || 0 } });
});

export const deleteNotification = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    throw ApiError.notFound('Notification not found');
  }
  const deleted = await Notification.findOneAndDelete({
    _id: req.params.id,
    userId: req.user._id,
  });
  if (!deleted) throw ApiError.notFound('Notification not found');
  res.json({ ok: true, data: { deleted: true } });
});

export const clearNotifications = asyncHandler(async (req, res) => {
  const all = req.query.all === '1' || req.query.all === 'true';
  const filter = { userId: req.user._id };
  if (!all) filter.readAt = { $ne: null };
  const result = await Notification.deleteMany(filter);
  res.json({ ok: true, data: { deletedCount: result.deletedCount || 0 } });
});

export const deleteAccount = asyncHandler(async (req, res) => {
  const userDoc = await User.findById(req.user._id).select('+passwordHash');
  if (!userDoc || !userDoc.isActive) {
    throw ApiError.unauthorized('Account not found or inactive');
  }

  let authorized = false;
  if (req.body.actionProofToken) {
    try {
      const payload = jwt.verify(String(req.body.actionProofToken), env.jwt.accessSecret);
      if (payload?.type === 'sensitive_action_proof' && String(payload.sub) === String(userDoc._id)) {
        authorized = true;
      }
    } catch {
      throw ApiError.unauthorized('Email verification proof expired. Request a new OTP code.', 'OTP_PROOF_EXPIRED');
    }
  } else if (userDoc.passwordHash && req.body.password) {
    const passwordValid = await bcrypt.compare(req.body.password, userDoc.passwordHash);
    if (!passwordValid) {
      throw ApiError.unauthorized('Incorrect password', 'INVALID_PASSWORD');
    }
    authorized = true;
  }

  if (!authorized) {
    throw ApiError.badRequest(
      userDoc.passwordHash
        ? 'Current password or Email OTP verification proof is required'
        : 'Email OTP verification proof is required to delete your Google-linked account'
    );
  }

  const userId = userDoc._id;

  // 1. Revoke Google Drive OAuth & delete stored Drive connection tokens
  let googleDriveDisconnected = false;
  const existingDrive = await UserGoogleDriveConnection.exists({ userId });
  if (existingDrive) {
    await disconnectGoogleDrive(userId).catch(() => {});
    await UserGoogleDriveConnection.deleteMany({ userId });
    googleDriveDisconnected = true;
  }

  // 2. Delete user-owned app-storage recordings (+ Cloudinary assets) and Drive metadata rows
  // NOTE: Personal Google Drive video files themselves remain inside the user's Google Drive.
  const ownedRecordings = await Recording.find({
    $or: [{ ownerId: userId }, { startedByUserId: userId }],
  });
  let purgedAppStorageCount = 0;
  for (const rec of ownedRecordings) {
    if (rec.cloudinaryPublicId) {
      await deleteCloudinaryAsset({
        publicId: rec.cloudinaryPublicId,
        resourceType: rec.resourceType || 'video',
        deliveryType: rec.deliveryType || 'authenticated',
      }).catch(() => {});
      purgedAppStorageCount += 1;
    }
    await rec.deleteOne();
  }

  // 3. Delete uploaded files owned by this user
  const ownedFiles = await UploadedFile.find({ ownerUserId: userId });
  for (const file of ownedFiles) {
    if (file.cloudinaryPublicId) {
      await deleteCloudinaryAsset({
        publicId: file.cloudinaryPublicId,
        resourceType: file.resourceType || 'raw',
        deliveryType: file.deliveryType || 'authenticated',
      }).catch(() => {});
    }
    await file.deleteOne();
  }

  // 4. Delete sessions, notifications, personal notes, templates, and cancel future hosted schedules
  await Promise.all([
    Session.deleteMany({ userId }),
    Notification.deleteMany({ userId }),
    MeetingNote.deleteMany({ userId }),
    MeetingTemplate.deleteMany({ userId }),
    ScheduledMeeting.updateMany(
      { hostId: userId, status: 'upcoming' },
      { $set: { status: 'cancelled' } }
    ),
  ]);

  // 5. Scrub user identity/PII while preserving referential integrity & audit compliance logs
  await User.findByIdAndUpdate(userId, {
    $set: {
      isActive: false,
      name: 'Deleted User',
      email: `deleted_${userId}@deleted.local`,
      avatarUrl: '',
      deletedAt: new Date(),
      'twoFactor.enabled': false,
      'twoFactor.secretEncrypted': '',
      'twoFactor.pendingSecretEncrypted': '',
      'twoFactor.backupCodesHash': [],
      'passwordReset.tokenHash': '',
      'passwordReset.expiresAt': null,
    },
  });

  clearAuthCookies(res, req);
  res.json({
    ok: true,
    data: {
      deleted: true,
      googleDriveDisconnected,
      removedRecordingMetadataCount: ownedRecordings.length,
      purgedAppStorageCount,
      removedUploadedFilesCount: ownedFiles.length,
    },
  });
});
