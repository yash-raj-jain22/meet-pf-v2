import { Router } from 'express';
import { z } from 'zod';
import { PARTICIPANT_STATUS } from '../../constants/index.js';
import { env, isLiveKitConfigured } from '../../config/env.js';
import { BreakoutRoom, MeetingParticipant } from '../../database/models/index.js';
import { optionalAuth, requireMeetingAccess } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import {
  deleteLiveKitRoom,
  ensureLiveKitRoom,
  generateLiveKitParticipantToken,
} from '../../services/livekitService.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { randomToken } from '../../utils/crypto.js';
import { emitToMeeting, emitToParticipant } from '../../socket/emitter.js';

const createBreakoutsSchema = z.object({
  rooms: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(80),
        assignedIdentities: z.array(z.string()).optional().default([]),
      })
    )
    .min(1)
    .max(20),
  durationSec: z.number().int().min(60).max(7200).nullable().optional(),
  allowSelfSelect: z.boolean().default(false),
  autoAssignRemaining: z.boolean().default(false),
});

const assignSchema = z.object({
  participantIdentity: z.string().min(1),
  breakoutRoomId: z.string().nullable(), // null returns participant to main room
});

const renameSchema = z.object({
  name: z.string().trim().min(1).max(80),
});

const broadcastSchema = z.object({
  message: z.string().trim().min(1).max(500),
});

const router = Router({ mergeParams: true });

router.get(
  '/',
  optionalAuth,
  requireMeetingAccess(),
  asyncHandler(async (req, res) => {
    const rooms = await BreakoutRoom.find({ meetingId: req.meeting._id, status: 'open' }).sort({
      createdAt: 1,
    });
    res.json({ ok: true, data: { rooms } });
  })
);

router.post(
  '/',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  validate(createBreakoutsSchema),
  asyncHandler(async (req, res) => {
    // Close any prior open rooms cleanly
    const prior = await BreakoutRoom.find({ meetingId: req.meeting._id, status: 'open' });
    for (const old of prior) {
      old.status = 'closed';
      await old.save();
      await deleteLiveKitRoom(old.livekitRoomName);
    }

    const { rooms: roomSpecs, durationSec, allowSelfSelect, autoAssignRemaining } = req.body;
    const closesAt = durationSec ? new Date(Date.now() + durationSec * 1000) : null;

    const assignedSet = new Set(roomSpecs.flatMap((r) => r.assignedIdentities || []));
    const createdRooms = [];

    for (const spec of roomSpecs) {
      const lkName = `${req.meeting.livekitRoomName}-bo-${randomToken(3)}`;
      await ensureLiveKitRoom(lkName, {
        meetingCode: req.meeting.meetingCode,
        breakoutName: spec.name,
      });
      const room = await BreakoutRoom.create({
        meetingId: req.meeting._id,
        name: spec.name,
        livekitRoomName: lkName,
        assignedIdentities: spec.assignedIdentities || [],
        allowSelfSelect,
        durationSec: durationSec || null,
        closesAt,
      });
      createdRooms.push(room);
    }

    if (autoAssignRemaining && createdRooms.length > 0) {
      const admitted = await MeetingParticipant.find({
        meetingId: req.meeting._id,
        status: PARTICIPANT_STATUS.ADMITTED,
        role: { $nin: ['host', 'cohost'] },
      });
      let idx = 0;
      for (const p of admitted) {
        if (!assignedSet.has(p.participantIdentity)) {
          const target = createdRooms[idx % createdRooms.length];
          target.assignedIdentities.push(p.participantIdentity);
          idx += 1;
        }
      }
      await Promise.all(createdRooms.map((r) => r.save()));
    }

    // Update participant activeBreakoutRoomId and notify each assigned user
    await MeetingParticipant.updateMany(
      { meetingId: req.meeting._id },
      { $set: { activeBreakoutRoomId: null } }
    );

    for (const room of createdRooms) {
      if (room.assignedIdentities.length) {
        await MeetingParticipant.updateMany(
          {
            meetingId: req.meeting._id,
            participantIdentity: { $in: room.assignedIdentities },
          },
          { $set: { activeBreakoutRoomId: room._id } }
        );
        for (const identity of room.assignedIdentities) {
          emitToParticipant(req.meeting.meetingCode, identity, 'breakouts:assigned', {
            breakoutRoom: room,
          });
        }
      }
    }

    emitToMeeting(req.meeting.meetingCode, 'breakouts:updated', { rooms: createdRooms });
    res.status(201).json({ ok: true, data: { rooms: createdRooms } });
  })
);

router.patch(
  '/assign',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  validate(assignSchema),
  asyncHandler(async (req, res) => {
    const { participantIdentity, breakoutRoomId } = req.body;
    const participant = await MeetingParticipant.findOne({
      meetingId: req.meeting._id,
      participantIdentity,
    });
    if (!participant) throw ApiError.notFound('Participant not found');

    // Remove from all current rooms
    await BreakoutRoom.updateMany(
      { meetingId: req.meeting._id, status: 'open' },
      { $pull: { assignedIdentities: participantIdentity } }
    );

    let targetRoom = null;
    if (breakoutRoomId) {
      targetRoom = await BreakoutRoom.findOne({
        _id: breakoutRoomId,
        meetingId: req.meeting._id,
        status: 'open',
      });
      if (!targetRoom) throw ApiError.notFound('Breakout room not found');
      targetRoom.assignedIdentities.push(participantIdentity);
      await targetRoom.save();
    }

    participant.activeBreakoutRoomId = targetRoom ? targetRoom._id : null;
    await participant.save();

    const rooms = await BreakoutRoom.find({ meetingId: req.meeting._id, status: 'open' });
    emitToMeeting(req.meeting.meetingCode, 'breakouts:updated', { rooms });
    emitToParticipant(req.meeting.meetingCode, participantIdentity, 'breakouts:assigned', {
      breakoutRoom: targetRoom,
    });

    res.json({ ok: true, data: { rooms } });
  })
);

router.post(
  '/join',
  optionalAuth,
  requireMeetingAccess(),
  asyncHandler(async (req, res) => {
    const { breakoutRoomId } = req.body;
    const identity = req.participant.participantIdentity;

    await BreakoutRoom.updateMany(
      { meetingId: req.meeting._id, status: 'open' },
      { $pull: { assignedIdentities: identity } }
    );

    if (!breakoutRoomId) {
      req.participant.activeBreakoutRoomId = null;
      await req.participant.save();
      const rooms = await BreakoutRoom.find({ meetingId: req.meeting._id, status: 'open' });
      emitToMeeting(req.meeting.meetingCode, 'breakouts:updated', { rooms });
      return res.json({ ok: true, data: { breakoutRoom: null, rooms } });
    }

    const room = await BreakoutRoom.findOne({
      _id: breakoutRoomId,
      meetingId: req.meeting._id,
      status: 'open',
    });
    if (!room) throw ApiError.notFound('Breakout room not found');
    if (!room.allowSelfSelect && !req.isModerator) {
      throw ApiError.forbidden('Host has not enabled self-selection for breakout rooms');
    }

    room.assignedIdentities.push(identity);
    await room.save();
    req.participant.activeBreakoutRoomId = room._id;
    await req.participant.save();

    const rooms = await BreakoutRoom.find({ meetingId: req.meeting._id, status: 'open' });
    emitToMeeting(req.meeting.meetingCode, 'breakouts:updated', { rooms });
    return res.json({ ok: true, data: { breakoutRoom: room, rooms } });
  })
);

router.patch(
  '/:roomId',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  validate(renameSchema),
  asyncHandler(async (req, res) => {
    const room = await BreakoutRoom.findOneAndUpdate(
      { _id: req.params.roomId, meetingId: req.meeting._id, status: 'open' },
      { $set: { name: req.body.name } },
      { new: true }
    );
    if (!room) throw ApiError.notFound('Breakout room not found');

    const rooms = await BreakoutRoom.find({ meetingId: req.meeting._id, status: 'open' });
    emitToMeeting(req.meeting.meetingCode, 'breakouts:updated', { rooms });
    res.json({ ok: true, data: { room, rooms } });
  })
);

router.post(
  '/broadcast',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  validate(broadcastSchema),
  asyncHandler(async (req, res) => {
    emitToMeeting(req.meeting.meetingCode, 'breakouts:broadcast', {
      message: req.body.message,
      from: req.participant?.displayName || req.user?.name || 'Host',
      sentAt: Date.now(),
    });
    res.json({ ok: true, data: { sent: true } });
  })
);

router.post(
  '/token',
  optionalAuth,
  requireMeetingAccess(),
  asyncHandler(async (req, res) => {
    const { breakoutRoomId } = req.body;
    let targetRoomName = req.meeting.livekitRoomName;
    let activeBreakout = null;

    if (breakoutRoomId) {
      const room = await BreakoutRoom.findOne({
        _id: breakoutRoomId,
        meetingId: req.meeting._id,
        status: 'open',
      });
      if (!room) throw ApiError.notFound('Breakout room not found');
      const isMember = room.assignedIdentities.includes(req.participant.participantIdentity);
      if (!isMember && !room.allowSelfSelect && !req.isModerator) {
        throw ApiError.forbidden('You are not assigned to this breakout room');
      }
      targetRoomName = room.livekitRoomName;
      activeBreakout = room;
    }

    if (!isLiveKitConfigured()) {
      return res.json({
        ok: true,
        data: { livekitUrl: '', livekitToken: null, roomName: targetRoomName, breakoutRoom: activeBreakout },
      });
    }

    await ensureLiveKitRoom(targetRoomName, { meetingCode: req.meeting.meetingCode });
    const livekitToken = await generateLiveKitParticipantToken({
      roomName: targetRoomName,
      identity: req.participant.participantIdentity,
      name: req.participant.displayName,
      role: req.participant.role,
      canSpeak: req.participant.canSpeak,
      canShareVideo: req.participant.canShareVideo,
      canShareScreen: req.participant.canShareScreen,
      metadata: { avatarColor: req.participant.avatarColor },
    });

    return res.json({
      ok: true,
      data: {
        livekitUrl: env.livekit.url,
        livekitToken,
        roomName: targetRoomName,
        breakoutRoom: activeBreakout,
      },
    });
  })
);

router.post(
  '/close',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  asyncHandler(async (req, res) => {
    const rooms = await BreakoutRoom.find({ meetingId: req.meeting._id, status: 'open' });
    for (const room of rooms) {
      room.status = 'closed';
      await room.save();
      await deleteLiveKitRoom(room.livekitRoomName);
    }

    await MeetingParticipant.updateMany(
      { meetingId: req.meeting._id },
      { $set: { activeBreakoutRoomId: null } }
    );

    emitToMeeting(req.meeting.meetingCode, 'breakouts:closed', {
      returnedBy: req.participant?.displayName || req.user?.name || 'Host',
    });

    res.json({ ok: true, data: { closedCount: rooms.length } });
  })
);

export default router;
