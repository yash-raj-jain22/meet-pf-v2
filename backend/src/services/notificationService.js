import { Notification, User } from '../database/models/index.js';
import { emitToUser } from '../socket/emitter.js';

export async function createNotification({
  userId,
  type = 'system',
  title,
  body,
  link = '',
  dedupeKey = '',
  respectPreference = true,
}) {
  if (!userId || !title || !body) return null;

  if (respectPreference && type !== 'security_alert') {
    const prefDoc = await User.findById(userId).select('preferences.notifications');
    if (prefDoc?.preferences?.notifications?.inAppEnabled === false) {
      return null;
    }
  }

  if (dedupeKey) {
    const existing = await Notification.findOne({ userId, dedupeKey });
    if (existing) return existing;
  }

  const notification = await Notification.create({
    userId,
    type,
    title: String(title).slice(0, 160),
    body: String(body).slice(0, 500),
    link,
    dedupeKey,
  });

  emitToUser(userId, 'notification:new', { notification });
  return notification;
}
