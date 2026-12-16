import { MeetingAuditEvent } from '../database/models/index.js';
import { logger } from '../config/logger.js';

export async function logMeetingAudit({
  meetingId,
  actorIdentity,
  actorName,
  action,
  targetIdentity = '',
  metadata = {},
}) {
  try {
    await MeetingAuditEvent.create({
      meetingId,
      actorIdentity: actorIdentity || 'system',
      actorName: actorName || 'System',
      action,
      targetIdentity,
      metadata,
    });
  } catch (err) {
    logger.warn({ err, meetingId, action }, 'Failed to write meeting audit event');
  }
}
