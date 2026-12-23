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
  const now = new Date();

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
    deliveredTo: [],
    readBy: [{ participantIdentity: senderIdentity, displayName: senderName, at: now }],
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

export async function updateMessageReceipts({
  meeting,
  participant,
  type = 'read', // 'delivered' | 'read'
  messageIds = [],
  upToSeq = null,
}) {
  if (!meeting || !participant?.participantIdentity) return { updatedIds: [] };
  const identity = participant.participantIdentity;
  const displayName = participant.displayName || 'Participant';
  const field = type === 'delivered' ? 'deliveredTo' : 'readBy';
  const now = new Date();

  const baseFilter = {
    meetingId: meeting._id,
    deletedAt: null,
    senderIdentity: { $ne: identity },
    [`${field}.participantIdentity`]: { $ne: identity },
    $or: [
      { scope: { $in: ['public', 'announcement'] } },
      { scope: 'private', recipientIdentity: identity },
    ],
  };

  if (Array.isArray(messageIds) && messageIds.length > 0) {
    baseFilter._id = { $in: messageIds.slice(0, 200) };
  } else if (upToSeq !== null && upToSeq !== undefined && Number.isFinite(Number(upToSeq))) {
    baseFilter.seq = { $lte: Number(upToSeq) };
  }

  const targets = await ChatMessage.find(baseFilter).select('_id scope senderIdentity recipientIdentity');
  if (targets.length === 0) return { updatedIds: [] };

  const targetIds = targets.map((t) => t._id);
  const entry = { participantIdentity: identity, displayName, at: now };

  const res = await ChatMessage.updateMany(
    { _id: { $in: targetIds }, [`${field}.participantIdentity`]: { $ne: identity } },
    { $push: { [field]: entry } }
  );

  if (!res?.modifiedCount) return { updatedIds: [] };

  const receipt = {
    participantIdentity: identity,
    displayName,
    at: now.toISOString(),
  };

  const publicIds = targets.filter((t) => t.scope !== 'private').map((t) => String(t._id));
  if (publicIds.length > 0) {
    emitToMeeting(meeting.meetingCode, 'chat:receipt_updated', {
      type,
      messageIds: publicIds,
      receipt,
    });
  }

  const privateMsgs = targets.filter((t) => t.scope === 'private');
  if (privateMsgs.length > 0) {
    const bySender = new Map();
    for (const m of privateMsgs) {
      const list = bySender.get(m.senderIdentity) || [];
      list.push(String(m._id));
      bySender.set(m.senderIdentity, list);
    }
    for (const [senderId, ids] of bySender.entries()) {
      emitToParticipant(meeting.meetingCode, senderId, 'chat:receipt_updated', {
        type,
        messageIds: ids,
        receipt,
      });
    }
  }

  return { updatedIds: targetIds.map(String), receipt };
}

export const postMarkRead = asyncHandler(async (req, res) => {
  const result = await updateMessageReceipts({
    meeting: req.meeting,
    participant: req.participant,
    type: 'read',
    messageIds: Array.isArray(req.body?.messageIds) ? req.body.messageIds : [],
    upToSeq: req.body?.upToSeq ?? null,
  });
  res.json({ ok: true, data: result });
});
