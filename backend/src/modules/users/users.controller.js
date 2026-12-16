import { Notification, Session, User } from '../../database/models/index.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';

export const updateProfile = asyncHandler(async (req, res) => {
  const { name, avatarColor } = req.body;
  if (name !== undefined) req.user.name = name;
  if (avatarColor !== undefined) req.user.avatarColor = avatarColor;
  await req.user.save();
  res.json({ ok: true, data: { user: req.user } });
});

export const updatePreferences = asyncHandler(async (req, res) => {
  const sections = ['audio', 'video', 'meeting', 'recording', 'appearance'];
  for (const section of sections) {
    if (req.body[section]) {
      Object.assign(req.user.preferences[section], req.body[section]);
    }
  }
  await req.user.save();
  res.json({ ok: true, data: { user: req.user } });
});

export const getNotifications = asyncHandler(async (req, res) => {
  const notifications = await Notification.find({ userId: req.user._id })
    .sort({ createdAt: -1 })
    .limit(30);
  res.json({ ok: true, data: { notifications } });
});

export const markNotificationRead = asyncHandler(async (req, res) => {
  const notif = await Notification.findOneAndUpdate(
    { _id: req.params.id, userId: req.user._id },
    { $set: { readAt: new Date() } },
    { new: true }
  );
  if (!notif) throw ApiError.notFound('Notification not found');
  res.json({ ok: true, data: { notification: notif } });
});

export const deleteAccount = asyncHandler(async (req, res) => {
  await Session.deleteMany({ userId: req.user._id });
  await User.findByIdAndUpdate(req.user._id, {
    $set: { isActive: false, email: `deleted_${req.user._id}@deleted.local` },
  });
  res.json({ ok: true, data: { deleted: true } });
});
