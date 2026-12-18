import mongoose from 'mongoose';
import { Notification, Session, User } from '../../database/models/index.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';

export const updateProfile = asyncHandler(async (req, res) => {
  const { name, avatarColor, avatarUrl } = req.body;
  if (name !== undefined) req.user.name = name;
  if (avatarColor !== undefined) req.user.avatarColor = avatarColor;
  if (avatarUrl !== undefined) req.user.avatarUrl = avatarUrl;
  await req.user.save();
  res.json({ ok: true, data: { user: req.user } });
});

export const updatePreferences = asyncHandler(async (req, res) => {
  const sections = ['audio', 'video', 'meeting', 'recording', 'notifications', 'appearance'];
  for (const section of sections) {
    if (req.body[section]) {
      req.user.preferences[section] = req.user.preferences[section] || {};
      Object.assign(req.user.preferences[section], req.body[section]);
    }
  }
  await req.user.save();
  res.json({ ok: true, data: { user: req.user } });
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
  await Session.deleteMany({ userId: req.user._id });
  await User.findByIdAndUpdate(req.user._id, {
    $set: { isActive: false, email: `deleted_${req.user._id}@deleted.local` },
  });
  res.json({ ok: true, data: { deleted: true } });
});
