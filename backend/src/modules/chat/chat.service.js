import { z } from 'zod';
import { ChatMessage, Meeting, MeetingParticipant } from '../../database/models/index.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { emitToMeeting, emitToParticipant } from '../../socket/emitter.js';
import { getPlatformEmergencyPolicy } from '../../services/owner/securityService.js';

export const sendChatSchema = z.object({
  clientMessageId: z.string().trim().min(4).max(100),
  content: z.string().trim().max(4000).default(''),
  scope: z.enum(['public', 'private', 'announcement']).default('public'),
  recipientIdentity: z.string().trim().max(120).optional().default(''),
  attachments: z
    .array(
      z.object({
        fileId: z.string().min(1),
        name: z.string().min(1),
        mimeType: z.string().min(1),
        sizeBytes: z.number().int().positive(),
        resourceType: z.enum(['image', 'video', 'raw']),
      })
    )
    .max(5)
    .optional()
    .default([]),
});

export async function persistAndBroadcastChatMessage({
  meeting,
  participant,
  isModerator,
  payload,
}) {
  const emergencyPolicy = await getPlatformEmergencyPolicy();
  if (emergencyPolicy.featureFlags?.chatEnabled === false) {
    throw ApiError.forbidden('Meeting chat is temporarily paused by platform administration', 'CHAT_FEATURE_PAUSED');
  }
  if (participant && participant.canChat === false && !isModerator) {
    throw ApiError.forbidden('Your chat access was restricted by moderation', 'PARTICIPANT_CHAT_RESTRICTED');
  }
  if (!meeting.chatPolicy.enabled && !isModerator) {
    throw ApiError.forbidden('Chat is disabled by the host', 'CHAT_DISABLED');
  }
  if (meeting.chatPolicy.announcementsOnly && !isModerator) {
    throw ApiError.forbidden('Only hosts can post announcements right now', 'ANNOUNCEMENTS_ONLY');
  }
  if (payload.scope === 'announcement' && !isModerator) {
    throw ApiError.forbidden('Only hosts can send announcements', 'HOST_REQUIRED');
  }
  if (payload.scope === 'private' && !meeting.chatPolicy.allowPrivate && !isModerator) {
    throw ApiError.forbidden('Private messages are disabled by the host', 'PRIVATE_CHAT_DISABLED');
  }
  if (payload.attachments?.length && !meeting.chatPolicy.allowAttachments && !isModerator) {
    throw ApiError.forbidden('File attachments are disabled in chat', 'ATTACHMENTS_DISABLED');
  }
  if (!payload.content && (!payload.attachments || payload.attachments.length === 0)) {
    throw ApiError.badRequest('Message content or attachment is required');
  }

  const senderIdentity = participant?.participantIdentity || `user:${meeting.hostId}`;
  const senderName = participant?.displayName || 'Host';

  // Idempotent duplicate prevention
  const existing = await ChatMessage.findOne({
    meetingId: meeting._id,
    senderIdentity,
    clientMessageId: payload.clientMessageId,
  });
  if (existing) return existing;

  let recipientName = '';
  if (payload.scope === 'private') {
    if (!payload.recipientIdentity) {
      throw ApiError.badRequest('Recipient is required for private messages');
    }
    const recipient = await MeetingParticipant.findOne({
      meetingId: meeting._id,
      participantIdentity: payload.recipientIdentity,
    });
    if (!recipient) throw ApiError.notFound('Recipient not found in meeting');
    recipientName = recipient.displayName;
  }

  const updatedMeeting = await Meeting.findByIdAndUpdate(
    meeting._id,
    { $inc: { chatSeq: 1 } },
    { new: true }
  );

  const msg = await ChatMessage.create({
    meetingId: meeting._id,
    seq: updatedMeeting.chatSeq,
    clientMessageId: payload.clientMessageId,
    senderIdentity,
    senderUserId: participant?.userId || null,
    senderName,
    scope: payload.scope,
    recipientIdentity: payload.scope === 'private' ? payload.recipientIdentity : '',
    recipientName,
    content: payload.content,
    attachments: payload.attachments || [],
  });

  if (msg.scope === 'private') {
    emitToParticipant(meeting.meetingCode, senderIdentity, 'chat:message', { message: msg });
    if (msg.recipientIdentity !== senderIdentity) {
      emitToParticipant(meeting.meetingCode, msg.recipientIdentity, 'chat:message', {
        message: msg,
      });
    }
  } else {
    emitToMeeting(meeting.meetingCode, 'chat:message', { message: msg });
  }

  return msg;
}

export const getChatHistory = asyncHandler(async (req, res) => {
  const afterSeq = Number(req.query.afterSeq || 0);
  const myIdentity = req.participant?.participantIdentity;

  const messages = await ChatMessage.find({
    meetingId: req.meeting._id,
    deletedAt: null,
    seq: { $gt: afterSeq },
    $or: [
      { scope: { $in: ['public', 'announcement'] } },
      ...(myIdentity
        ? [
            { scope: 'private', senderIdentity: myIdentity },
            { scope: 'private', recipientIdentity: myIdentity },
          ]
        : []),
    ],
  })
    .sort({ seq: 1 })
    .limit(300);

  res.json({ ok: true, data: { messages } });
});

export const postChatMessage = asyncHandler(async (req, res) => {
  const parsed = sendChatSchema.parse(req.body);
  const message = await persistAndBroadcastChatMessage({
    meeting: req.meeting,
    participant: req.participant,
    isModerator: req.isModerator,
    payload: parsed,
  });
  res.status(201).json({ ok: true, data: { message } });
});
