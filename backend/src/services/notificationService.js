import { Notification } from '../database/models/index.js';
import { emitToUser } from '../socket/emitter.js';

export async function createNotification({ userId, type = 'system', title, body, link = '' }) {
  if (!userId || !title || !body) return null;
  const notification = await Notification.create({
    userId,
    type,
    title: String(title).slice(0, 160),
    body: String(body).slice(0, 500),
    link,
  });

  emitToUser(userId, 'notification:new', { notification });
  return notification;
}
