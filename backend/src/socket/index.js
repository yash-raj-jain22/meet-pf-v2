import { Server } from 'socket.io';
import cookie from 'cookie';
import {
  COOKIE_NAMES,
  PARTICIPANT_STATUS,
  SCREEN_SHARE_POLICY,
} from '../constants/index.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { Meeting, MeetingParticipant, Transcript, User } from '../database/models/index.js';
import {
  persistAndBroadcastChatMessage,
  sendChatSchema,
  updateMessageReceipts,
} from '../modules/chat/chat.service.js';
import { getAuthoritativeMeetingState } from '../modules/meetings/meetings.service.js';
import { syncLiveKitParticipantPermissions } from '../services/livekitService.js';
import { validateGhostToken } from '../services/owner/ownerAuthService.js';
import { getPlatformEmergencyPolicy, recordSecurityEvent } from '../services/owner/securityService.js';
import { consumeRateLimit } from '../services/rateLimitService.js';
import {
  handleSocketDisconnected,
  recordHeartbeat,
  registerSocketConnection,
} from '../services/presenceService.js';
import { verifyAccessToken, verifyMeetingSessionToken } from '../services/tokenService.js';
import { randomToken } from '../utils/crypto.js';
import { normalizeMeetingCode } from '../utils/meetingCode.js';
import {
  emitToMeeting,
  emitToModerators,
  emitToOwnerRadar,
  emitToParticipant,
  meetingRoomChannel,
  moderatorChannel,
  ownerRadarChannel,
  participantChannel,
  setSocketIO,
  userChannel,
  waitingRoomChannel,
} from './emitter.js';

function parseCookies(rawHeader = '') {
  if (!rawHeader) return {};
  try {
    return cookie.parse(rawHeader);
  } catch {
    const out = {};
    for (const part of rawHeader.split(';')) {
      const idx = part.indexOf('=');
      if (idx > 0) {
        out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
      }
    }
    return out;
  }
}

export function initSocketServer(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin: env.corsOrigins,
      credentials: true,
    },
    pingInterval: 20000,
    pingTimeout: 25000,
    transports: ['websocket', 'polling'],
  });

  setSocketIO(io);

  io.use((socket, next) => {
    try {
      const meetingToken = socket.handshake.auth?.meetingToken;
      if (meetingToken) {
        socket.data.meetingAuth = verifyMeetingSessionToken(meetingToken);
      }

      const cookies = parseCookies(socket.handshake.headers?.cookie || '');
      const accessToken =
        socket.handshake.auth?.accessToken || cookies[COOKIE_NAMES.ACCESS_TOKEN];
      if (accessToken) {
        try {
          socket.data.userAuth = verifyAccessToken(accessToken);
        } catch {
          // Do not reject a valid meeting session token when an access token expired
        }
      }

      if (!socket.data.meetingAuth && !socket.data.userAuth) {
        return next(new Error('UNAUTHORIZED'));
      }
      return next();
    } catch (err) {
      logger.debug({ err }, 'Socket auth rejected');
      return next(new Error('AUTH_INVALID'));
    }
  });

  io.on('connection', (socket) => {
    logger.debug({ socketId: socket.id }, 'Socket connected');
    if (socket.data.userAuth?.sub) {
      socket.join(userChannel(socket.data.userAuth.sub));
    }

    async function resolveSessionContext(rawCode, ack) {
      const code = normalizeMeetingCode(rawCode || socket.data.meetingCode);
      const meeting = await Meeting.findOne({ meetingCode: code });
      if (!meeting) {
        if (ack) ack({ ok: false, error: 'Meeting not found' });
        return null;
      }

      let participant = null;
      if (socket.data.meetingAuth && String(socket.data.meetingAuth.meetingId) === String(meeting._id)) {
        participant = await MeetingParticipant.findOne({
          meetingId: meeting._id,
          participantIdentity: socket.data.meetingAuth.participantIdentity,
        });
      } else if (socket.data.userAuth?.sub) {
        participant = await MeetingParticipant.findOne({
          meetingId: meeting._id,
          userId: socket.data.userAuth.sub,
        });
      }

      const isHostUser =
        socket.data.userAuth?.sub &&
        (String(meeting.hostId) === String(socket.data.userAuth.sub) ||
          meeting.coHostIds.some((id) => String(id) === String(socket.data.userAuth.sub)));

      const isModerator =
        Boolean(isHostUser) ||
        (participant && (participant.role === 'host' || participant.role === 'cohost'));

      if (!participant && !isHostUser) {
        if (ack) ack({ ok: false, error: 'Unauthorized room access' });
        return null;
      }

      return { meeting, participant, isModerator };
    }

    socket.on('meeting:join_room', async (payload = {}, ack) => {
      try {
        if (payload.meetingToken) {
          socket.data.meetingAuth = verifyMeetingSessionToken(payload.meetingToken);
        }
        const ctx = await resolveSessionContext(payload.meetingCode, ack);
        if (!ctx) return;

        const { meeting, participant, isModerator } = ctx;
        const code = meeting.meetingCode;
        const identity = participant?.participantIdentity || `user:${socket.data.userAuth.sub}`;

        socket.data.meetingCode = code;
        socket.data.participantIdentity = identity;
        socket.data.connectionId =
          payload.connectionId || socket.handshake.auth?.tabSessionId || socket.id;

        await socket.join(participantChannel(code, identity));
        if (isModerator) {
          await socket.join(moderatorChannel(code));
        }

        if (participant?.status === PARTICIPANT_STATUS.WAITING && !isModerator) {
          await socket.join(waitingRoomChannel(code));
          if (ack) ack({ ok: true, data: { status: 'waiting', meetingCode: code } });
          return;
        }

        await socket.leave(waitingRoomChannel(code));
        await socket.join(meetingRoomChannel(code));

        if (participant) {
          await registerSocketConnection(meeting, participant, {
            socketId: socket.id,
            connectionId: socket.data.connectionId,
          });
        }

        const state = await getAuthoritativeMeetingState(meeting, participant, isModerator);
        if (ack) ack({ ok: true, data: { status: 'admitted', state } });
      } catch (err) {
        if (ack) ack({ ok: false, error: err.message });
      }
    });

    socket.on('presence:heartbeat', async (payload = {}, ack) => {
      try {
        const ctx = await resolveSessionContext(payload.meetingCode, ack);
        if (!ctx || !ctx.participant) return;
        const updated = await recordHeartbeat(ctx.meeting, ctx.participant, {
          connectionQuality: payload.connectionQuality,
        });
        if (ack) ack({ ok: true, data: { presenceState: updated?.presenceState || 'connected' } });
      } catch (err) {
        if (ack) ack({ ok: false, error: err.message });
      }
    });

    socket.on('meeting:sync_state', async (payload = {}, ack) => {
      try {
        const ctx = await resolveSessionContext(payload.meetingCode, ack);
        if (!ctx) return;
        const state = await getAuthoritativeMeetingState(
          ctx.meeting,
          ctx.participant,
          ctx.isModerator
        );
        if (ack) ack({ ok: true, data: state });
      } catch (err) {
        if (ack) ack({ ok: false, error: err.message });
      }
    });

    socket.on('participant:media_state', async (payload = {}, ack) => {
      try {
        const ctx = await resolveSessionContext(payload.meetingCode, ack);
        if (!ctx || !ctx.participant) return;
        const { meeting, participant } = ctx;

        if (payload.isMuted !== undefined) {
          // Enforce host mute lock
          if (!payload.isMuted && !participant.canSpeak && !ctx.isModerator) {
            if (ack) ack({ ok: false, error: 'Host restricted unmuting' });
            return;
          }
          participant.isMuted = Boolean(payload.isMuted);
        }
        if (payload.isCameraOff !== undefined) {
          if (!payload.isCameraOff && !participant.canShareVideo && !ctx.isModerator) {
            if (ack) ack({ ok: false, error: 'Host disabled video sharing' });
            return;
          }
          participant.isCameraOff = Boolean(payload.isCameraOff);
        }
        if (payload.connectionQuality !== undefined) {
          participant.connectionQuality = payload.connectionQuality;
        }
        await participant.save();

        emitToMeeting(meeting.meetingCode, 'participant:updated', { participant });
        if (ack) ack({ ok: true, data: { participant } });
      } catch (err) {
        if (ack) ack({ ok: false, error: err.message });
      }
    });

    socket.on('hand:toggle', async (payload = {}, ack) => {
      try {
        const ctx = await resolveSessionContext(payload.meetingCode, ack);
        if (!ctx || !ctx.participant) return;
        const { meeting, participant } = ctx;

        if (!meeting.activitiesPolicy.raiseHandEnabled && !ctx.isModerator) {
          if (ack) ack({ ok: false, error: 'Raise hand is disabled by host' });
          return;
        }

        const nextRaised =
          payload.raised !== undefined ? Boolean(payload.raised) : !participant.isHandRaised;
        participant.isHandRaised = nextRaised;
        participant.handRaisedAt = nextRaised ? new Date() : null;
        await participant.save();

        emitToMeeting(meeting.meetingCode, 'participant:updated', { participant });
        if (ack) ack({ ok: true, data: { participant } });
      } catch (err) {
        if (ack) ack({ ok: false, error: err.message });
      }
    });

    socket.on('reaction:send', async (payload = {}, ack) => {
      try {
        const ctx = await resolveSessionContext(payload.meetingCode, ack);
        if (!ctx || !ctx.participant) return;
        if (ctx.participant.isObserver) {
          if (ack) ack({ ok: false, error: 'Support observers cannot send reactions' });
          return;
        }
        const rl = await consumeRateLimit({
          category: 'chat_reaction',
          identifier: `p:${ctx.participant.participantIdentity}`,
          userId: ctx.participant.userId || null,
          meetingCode: ctx.meeting.meetingCode,
          route: 'socket:reaction:send',
        });
        if (!rl.allowed) {
          if (ack) {
            ack({
              ok: false,
              code: 'RATE_LIMITED',
              retryAfterSec: rl.retryAfterSec,
              error: rl.message,
            });
          }
          return;
        }
        if (!ctx.meeting.activitiesPolicy.reactionsEnabled && !ctx.isModerator) {
          if (ack) ack({ ok: false, error: 'Reactions are disabled by host' });
          return;
        }

        const emoji = String(payload.emoji || '').slice(0, 8);
        if (!emoji) return;

        emitToMeeting(ctx.meeting.meetingCode, 'reaction:burst', {
          id: randomToken(4),
          emoji,
          senderIdentity: ctx.participant.participantIdentity,
          senderName: ctx.participant.displayName,
          createdAt: Date.now(),
        });
        if (ack) ack({ ok: true });
      } catch (err) {
        if (ack) ack({ ok: false, error: err.message });
      }
    });

    socket.on('chat:send', async (payload = {}, ack) => {
      try {
        const ctx = await resolveSessionContext(payload.meetingCode, ack);
        if (!ctx) return;
        if (ctx.participant?.isObserver) {
          if (ack) ack({ ok: false, error: 'Support observers cannot send chat messages' });
          return;
        }
        const rl = await consumeRateLimit({
          category: 'chat_message',
          identifier: `p:${ctx.participant?.participantIdentity || socket.id}`,
          userId: ctx.participant?.userId || null,
          meetingCode: ctx.meeting.meetingCode,
          route: 'socket:chat:send',
        });
        if (!rl.allowed) {
          if (ack) {
            ack({
              ok: false,
              code: 'RATE_LIMITED',
              retryAfterSec: rl.retryAfterSec,
              error: rl.message,
            });
          }
          return;
        }
        const parsed = sendChatSchema.parse(payload);
        const message = await persistAndBroadcastChatMessage({
          meeting: ctx.meeting,
          participant: ctx.participant,
          isModerator: ctx.isModerator,
          payload: parsed,
        });
        if (ack) ack({ ok: true, data: { message } });
      } catch (err) {
        if (ack) ack({ ok: false, error: err.message });
      }
    });

    socket.on('chat:delivered', async (payload = {}, ack) => {
      try {
        const ctx = await resolveSessionContext(payload.meetingCode, ack);
        if (!ctx || !ctx.participant) return;
        const result = await updateMessageReceipts({
          meeting: ctx.meeting,
          participant: ctx.participant,
          type: 'delivered',
          messageIds: Array.isArray(payload.messageIds) ? payload.messageIds : [],
        });
        if (ack) ack({ ok: true, data: result });
      } catch (err) {
        if (ack) ack({ ok: false, error: err.message });
      }
    });

    socket.on('chat:mark_read', async (payload = {}, ack) => {
      try {
        const ctx = await resolveSessionContext(payload.meetingCode, ack);
        if (!ctx || !ctx.participant) return;
        const result = await updateMessageReceipts({
          meeting: ctx.meeting,
          participant: ctx.participant,
          type: 'read',
          messageIds: Array.isArray(payload.messageIds) ? payload.messageIds : [],
          upToSeq: payload.upToSeq ?? null,
        });
        if (ack) ack({ ok: true, data: result });
      } catch (err) {
        if (ack) ack({ ok: false, error: err.message });
      }
    });

    socket.on('screenshare:state', async (payload = {}, ack) => {
      try {
        const ctx = await resolveSessionContext(payload.meetingCode, ack);
        if (!ctx || !ctx.participant) return;
        const { meeting, participant, isModerator } = ctx;
        const sharing = Boolean(payload.sharing);

        if (sharing) {
          const emergencyPolicy = await getPlatformEmergencyPolicy();
          if (emergencyPolicy.featureFlags?.screenShareEnabled === false) {
            if (ack) ack({ ok: false, error: 'Screen sharing is temporarily paused by platform administration' });
            return;
          }
        }

        if (sharing && !isModerator) {
          if (
            meeting.screenSharePolicy.mode === SCREEN_SHARE_POLICY.HOST_ONLY ||
            (meeting.screenSharePolicy.mode === SCREEN_SHARE_POLICY.SELECTED &&
              !meeting.screenSharePolicy.allowedSharerIdentities.includes(
                participant.participantIdentity
              )) ||
            !participant.canShareScreen
          ) {
            if (ack) ack({ ok: false, error: 'Screen sharing is restricted by host' });
            return;
          }
        }

        participant.isScreenSharing = sharing;
        await participant.save();

        const connId =
          payload.connectionId || socket.data.connectionId || socket.handshake.auth?.tabSessionId || socket.id;

        if (sharing) {
          meeting.screenSharePolicy.activeSharerIdentity = participant.participantIdentity;
          meeting.screenSharePolicy.activeSharerConnectionId = connId;
        } else if (
          meeting.screenSharePolicy.activeSharerIdentity === participant.participantIdentity
        ) {
          meeting.screenSharePolicy.activeSharerIdentity = '';
          meeting.screenSharePolicy.activeSharerConnectionId = '';
        }
        await meeting.save();

        emitToMeeting(meeting.meetingCode, sharing ? 'screenshare:started' : 'screenshare:stopped', {
          participantIdentity: participant.participantIdentity,
          displayName: participant.displayName,
        });
        emitToMeeting(meeting.meetingCode, 'participant:updated', { participant });
        emitToOwnerRadar('owner:radar_updated', {
          meetingCode: meeting.meetingCode,
          isScreenSharing: sharing,
        });
        if (ack) ack({ ok: true });
      } catch (err) {
        if (ack) ack({ ok: false, error: err.message });
      }
    });

    socket.on('screenshare:request_approval', async (payload = {}, ack) => {
      try {
        const ctx = await resolveSessionContext(payload.meetingCode, ack);
        if (!ctx || !ctx.participant) return;
        emitToModerators(ctx.meeting.meetingCode, 'screenshare:approval_requested', {
          participantIdentity: ctx.participant.participantIdentity,
          displayName: ctx.participant.displayName,
        });
        if (ack) ack({ ok: true });
      } catch (err) {
        if (ack) ack({ ok: false, error: err.message });
      }
    });

    socket.on('screenshare:decision', async (payload = {}, ack) => {
      try {
        const ctx = await resolveSessionContext(payload.meetingCode, ack);
        if (!ctx || !ctx.isModerator) {
          if (ack) ack({ ok: false, error: 'Host permissions required' });
          return;
        }
        const approved = Boolean(payload.approved);
        const target = await MeetingParticipant.findOne({
          meetingId: ctx.meeting._id,
          participantIdentity: payload.targetIdentity,
        });
        if (target) {
          target.canShareScreen = approved;
          await target.save();
          if (approved && !ctx.meeting.screenSharePolicy.allowedSharerIdentities.includes(target.participantIdentity)) {
            ctx.meeting.screenSharePolicy.allowedSharerIdentities.push(target.participantIdentity);
            await ctx.meeting.save();
          }
          await syncLiveKitParticipantPermissions({
            roomName: ctx.meeting.livekitRoomName,
            identity: target.participantIdentity,
            canSpeak: target.canSpeak,
            canShareVideo: target.canShareVideo,
            canShareScreen: approved,
            role: target.role,
          });
          emitToParticipant(ctx.meeting.meetingCode, target.participantIdentity, 'screenshare:decision', {
            approved,
          });
        }
        if (ack) ack({ ok: true });
      } catch (err) {
        if (ack) ack({ ok: false, error: err.message });
      }
    });

    socket.on('screenshare:annotation', async (payload = {}, ack) => {
      try {
        const ctx = await resolveSessionContext(payload.meetingCode, ack);
        if (!ctx || !ctx.participant) return;
        emitToMeeting(ctx.meeting.meetingCode, 'screenshare:annotation', {
          ...payload,
          senderIdentity: ctx.participant.participantIdentity,
        });
        if (ack) ack({ ok: true });
      } catch (err) {
        if (ack) ack({ ok: false, error: err.message });
      }
    });

    socket.on('whiteboard:op', async (payload = {}, ack) => {
      try {
        const ctx = await resolveSessionContext(payload.meetingCode, ack);
        if (!ctx || !ctx.participant) return;
        const { meeting, participant, isModerator } = ctx;

        if (!meeting.activitiesPolicy.whiteboardEnabled && !isModerator) {
          if (ack) ack({ ok: false, error: 'Whiteboard is disabled' });
          return;
        }
        if (!meeting.activitiesPolicy.whiteboardAllowParticipants && !isModerator) {
          if (ack) ack({ ok: false, error: 'Whiteboard editing is host-only' });
          return;
        }

        const op = payload.op;
        if (op === 'add' && payload.element) {
          const el = {
            ...payload.element,
            authorIdentity: participant.participantIdentity,
            createdAt: Date.now(),
          };
          meeting.whiteboard.elements.push(el);
          meeting.whiteboard.version += 1;
          await meeting.save();
          emitToMeeting(meeting.meetingCode, 'whiteboard:op', {
            op: 'add',
            element: el,
            version: meeting.whiteboard.version,
          });
        } else if (op === 'undo') {
          const idx = [...meeting.whiteboard.elements]
            .reverse()
            .findIndex((e) => isModerator || e.authorIdentity === participant.participantIdentity);
          if (idx !== -1) {
            const actualIdx = meeting.whiteboard.elements.length - 1 - idx;
            const [removed] = meeting.whiteboard.elements.splice(actualIdx, 1);
            meeting.whiteboard.version += 1;
            await meeting.save();
            emitToMeeting(meeting.meetingCode, 'whiteboard:op', {
              op: 'remove',
              elementId: removed.id,
              version: meeting.whiteboard.version,
            });
          }
        } else if (op === 'redo' && payload.element) {
          const el = {
            ...payload.element,
            authorIdentity: participant.participantIdentity,
          };
          meeting.whiteboard.elements.push(el);
          meeting.whiteboard.version += 1;
          await meeting.save();
          emitToMeeting(meeting.meetingCode, 'whiteboard:op', {
            op: 'add',
            element: el,
            version: meeting.whiteboard.version,
          });
        } else if (op === 'clear') {
          if (!isModerator) {
            if (ack) ack({ ok: false, error: 'Only hosts can clear the entire board' });
            return;
          }
          meeting.whiteboard.elements = [];
          meeting.whiteboard.version += 1;
          await meeting.save();
          emitToMeeting(meeting.meetingCode, 'whiteboard:op', {
            op: 'clear',
            version: meeting.whiteboard.version,
          });
        }

        if (ack) ack({ ok: true, data: { version: meeting.whiteboard.version } });
      } catch (err) {
        if (ack) ack({ ok: false, error: err.message });
      }
    });

    socket.on('caption:segment', async (payload = {}, ack) => {
      try {
        const ctx = await resolveSessionContext(payload.meetingCode, ack);
        if (!ctx || !ctx.participant) return;
        const { meeting, participant } = ctx;

        const text = String(payload.text || '').trim().slice(0, 2000);
        if (!text) return;

        const nowMs = Date.now();
        const clientTs = Number(payload.timestampMs);
        const timestampMs =
          Number.isFinite(clientTs) && Math.abs(nowMs - clientTs) <= 60_000 ? clientTs : nowMs;
        const segment = {
          id: String(payload.id || randomToken(6)).slice(0, 80),
          speakerIdentity: participant.participantIdentity,
          speakerName: participant.displayName,
          text,
          language: payload.language || 'en-US',
          timestampMs,
          relativeSec: meeting.startedAt
            ? Math.max(0, Math.round((timestampMs - new Date(meeting.startedAt).getTime()) / 1000))
            : 0,
          isFinal: Boolean(payload.isFinal),
        };

        emitToMeeting(meeting.meetingCode, 'caption:segment', { segment });

        if (segment.isFinal && payload.saveToTranscript !== false) {
          const updatedExisting = await Transcript.updateOne(
            { meetingId: meeting._id, 'segments.id': segment.id },
            { $set: { 'segments.$': segment } }
          );
          if (!updatedExisting?.modifiedCount) {
            await Transcript.findOneAndUpdate(
              { meetingId: meeting._id },
              {
                $setOnInsert: {
                  language: segment.language,
                  expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
                },
                $push: {
                  segments: {
                    $each: [segment],
                    $slice: -3000,
                  },
                },
              },
              { upsert: true, setDefaultsOnInsert: true }
            );
          }
        }

        if (ack) ack({ ok: true });
      } catch (err) {
        if (ack) ack({ ok: false, error: err.message });
      }
    });

    socket.on('owner:radar_subscribe', async (payload = {}, ack) => {
      try {
        const userId = socket.data.userAuth?.sub;
        if (!userId) {
          await recordSecurityEvent({
            eventType: 'unauthorized_ws',
            severity: 'high',
            summary: 'Unauthenticated socket attempted owner:radar_subscribe',
          });
          if (ack) ack({ ok: false, code: 'UNAUTHORIZED_OWNER_SOCKET', error: 'Owner authentication required' });
          return;
        }
        const user = await User.findById(userId).select('role email isActive suspendedAt');
        if (!user || !user.isActive || user.suspendedAt || user.role !== 'owner') {
          await recordSecurityEvent({
            eventType: 'unauthorized_ws',
            severity: 'critical',
            userId: user?._id || null,
            email: user?.email || '',
            summary: 'Non-owner attempted to subscribe to owner:ghost_radar WebSocket channel',
          });
          if (ack) ack({ ok: false, code: 'UNAUTHORIZED_OWNER_SOCKET', error: 'Owner privilege required' });
          return;
        }
        const cookies = parseCookies(socket.handshake.headers?.cookie || '');
        const rawGhostToken =
          payload?.ghostToken || socket.handshake.auth?.ghostToken || cookies[COOKIE_NAMES.GHOST_TOKEN] || '';
        const ghostSession = await validateGhostToken(rawGhostToken, user._id);
        if (!ghostSession) {
          if (ack) ack({ ok: false, code: 'GHOST_SESSION_REQUIRED', error: 'Active Ghost Mode session required' });
          return;
        }
        socket.join(ownerRadarChannel());
        if (ack) ack({ ok: true, channel: ownerRadarChannel() });
      } catch (err) {
        if (ack) ack({ ok: false, error: err.message });
      }
    });

    socket.on('owner:radar_unsubscribe', (_payload, ack) => {
      socket.leave(ownerRadarChannel());
      if (ack) ack({ ok: true });
    });

    socket.on('disconnect', async () => {
      logger.debug({ socketId: socket.id }, 'Socket disconnected');
      await handleSocketDisconnected(io, socket).catch((err) => {
        logger.debug({ err, socketId: socket.id }, 'Socket disconnect presence cleanup error');
      });
    });
  });

  return io;
}
