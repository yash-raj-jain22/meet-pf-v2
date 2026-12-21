import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.PRESENCE_STALE_HEARTBEAT_MS = '10000';
process.env.PRESENCE_DISCONNECT_GRACE_MS = '5000';
process.env.PRESENCE_UNLOAD_GRACE_MS = '2000';
process.env.PRESENCE_HOST_GRACE_MS = '8000';

const { connectDatabase, disconnectDatabase } = await import('../src/database/connect.js');
const { createApp } = await import('../src/app.js');
const { initSocketServer } = await import('../src/socket/index.js');
const { Meeting, MeetingParticipant, Recording } = await import('../src/database/models/index.js');
const { handleLiveKitPresenceEvent, sweepStalePresence } = await import(
  '../src/services/presenceService.js'
);

let mongod;
let httpServer;
let ioServer;
let baseUrl;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await connectDatabase(mongod.getUri());
  const app = createApp();
  httpServer = http.createServer(app);
  ioServer = initSocketServer(httpServer);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
  ioServer?.close();
  if (httpServer) {
    httpServer.closeAllConnections?.();
    await new Promise((resolve) => httpServer.close(resolve));
  }
  await disconnectDatabase();
  if (mongod) await mongod.stop();
});

function connectSocket(meetingToken) {
  const sock = ioClient(baseUrl, {
    auth: { meetingToken },
    transports: ['websocket'],
    reconnection: false,
  });
  return new Promise((resolve, reject) => {
    sock.on('connect', () => resolve(sock));
    sock.on('connect_error', reject);
  });
}

function onceEvent(sock, event, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Timed out waiting for socket event: ${event}`)), timeoutMs);
    sock.once(event, (data) => {
      clearTimeout(t);
      resolve(data);
    });
  });
}

describe('Priority 1: Participant Presence, Tab Close, Recovery & Host Grace', () => {
  let hostAgent;
  let cohostAgent;
  let memberAgent;

  before(async () => {
    hostAgent = request.agent(baseUrl);
    cohostAgent = request.agent(baseUrl);
    memberAgent = request.agent(baseUrl);

    const r1 = await hostAgent.post('/api/v1/auth/register').send({
      name: 'Host Priya',
      email: 'priya.presence@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(r1.status, 201);
    const r2 = await cohostAgent.post('/api/v1/auth/register').send({
      name: 'Cohost Sam',
      email: 'sam.presence@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(r2.status, 201);
    const r3 = await memberAgent.post('/api/v1/auth/register').send({
      name: 'Member Tariq',
      email: 'tariq.presence@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(r3.status, 201);
  });

  it('tracks socket join, multi-tab isolation, tab-close beacon, reconnect recovery without duplicates, and graceful expiry', async () => {
    const createRes = await hostAgent.post('/api/v1/meetings').send({ title: 'Presence Sync Call' });
    assert.equal(createRes.status, 201);
    const code = createRes.body.data.meeting.meetingCode;

    const hostJoin = await hostAgent.post(`/api/v1/meetings/${code}/join`).send({});
    const hostTok = hostJoin.body.data.meetingSessionToken;
    const memberJoin = await memberAgent.post(`/api/v1/meetings/${code}/join`).send({});
    const memberTok = memberJoin.body.data.meetingSessionToken;
    const memberId = memberJoin.body.data.participant.participantIdentity;

    const hostSock = await connectSocket(hostTok);
    const memberSock1 = await connectSocket(memberTok);
    const memberSock2 = await connectSocket(memberTok);

    try {
      const hostRoomAck = await hostSock.emitWithAck('meeting:join_room', { meetingCode: code });
      assert.equal(hostRoomAck.ok, true);
      await memberSock1.emitWithAck('meeting:join_room', { meetingCode: code });
      await memberSock2.emitWithAck('meeting:join_room', { meetingCode: code });

      // Closing 1 of 2 open tabs for member must keep member connected
      memberSock1.disconnect();
      await new Promise((r) => setTimeout(r, 80));

      const afterFirstTabClose = await MeetingParticipant.findOne({ participantIdentity: memberId });
      assert.equal(afterFirstTabClose.status, 'admitted');
      assert.equal(afterFirstTabClose.presenceState, 'connected');
      assert.equal(afterFirstTabClose.activeSocketIds.length, 1);

      // Closing the last tab + sending sendBeacon text/plain beacon-leave marks disconnected with short unload grace
      const updatePromise = new Promise((resolve) => {
        hostSock.on('participant:updated', (p) => {
          if (p.participant?.participantIdentity === memberId && p.participant.presenceState === 'disconnected') {
            resolve(p.participant);
          }
        });
      });

      const beaconRes = await request(baseUrl)
        .post(`/api/v1/meetings/${code}/beacon-leave`)
        .set('Content-Type', 'text/plain')
        .send(
          JSON.stringify({
            meetingToken: memberTok,
            reason: 'tab_closed',
            socketId: memberSock2.id,
          })
        );
      assert.equal(beaconRes.status, 200);
      assert.equal(beaconRes.body.data.handled, true);
      assert.ok(beaconRes.body.data.graceUntil);

      const reconnectingEvt = await updatePromise;
      assert.equal(reconnectingEvt.presenceState, 'disconnected');

      memberSock2.disconnect();

      // Reconnecting (e.g., browser refresh) before grace expires restores same participant record
      const memberSockRefresh = await connectSocket(memberTok);
      const rejoinAck = await memberSockRefresh.emitWithAck('meeting:join_room', { meetingCode: code });
      assert.equal(rejoinAck.ok, true);
      assert.equal(rejoinAck.data.state.self.presenceState, 'connected');
      const countRecords = await MeetingParticipant.countDocuments({
        meetingId: createRes.body.data.meeting.id,
        participantIdentity: memberId,
      });
      assert.equal(countRecords, 1);

      // Heartbeat keeps session fresh
      const hbRes = await memberSockRefresh.emitWithAck('presence:heartbeat', {
        meetingCode: code,
        connectionQuality: 'excellent',
      });
      assert.equal(hbRes.ok, true);
      assert.equal(hbRes.data.presenceState, 'connected');

      // Now close tab genuinely and sweep past unload grace window
      await request(baseUrl)
        .post(`/api/v1/meetings/${code}/beacon-leave`)
        .set('Content-Type', 'text/plain')
        .send(JSON.stringify({ meetingToken: memberTok, reason: 'tab_closed' }));
      memberSockRefresh.disconnect();

      const leftEvtPromise = new Promise((resolve) => {
        hostSock.once('participant:left', resolve);
      });
      await sweepStalePresence({ now: new Date(Date.now() + 3000) });
      const leftEvt = await leftEvtPromise;
      assert.equal(leftEvt.participantIdentity, memberId);

      const stateRes = await hostAgent
        .get(`/api/v1/meetings/${code}/state`)
        .set('X-Meeting-Token', hostTok);
      assert.equal(stateRes.status, 200);
      assert.equal(stateRes.body.data.participants.some((p) => p.participantIdentity === memberId), false);

      // Unauthenticated / invalid beacon is rejected
      const badBeacon = await request(baseUrl)
        .post(`/api/v1/meetings/${code}/beacon-leave`)
        .set('Content-Type', 'text/plain')
        .send(JSON.stringify({ reason: 'tab_closed' }));
      assert.equal(badBeacon.status, 401);
    } finally {
      hostSock.disconnect();
      memberSock1.disconnect();
      memberSock2.disconnect();
    }
  });

  it('detects stale silent sessions, handles LiveKit webhook events, preserves active recording across host disconnect, and transfers host on timeout', async () => {
    const createRes = await hostAgent.post('/api/v1/meetings').send({ title: 'Host Grace & Webhook Test' });
    const code = createRes.body.data.meeting.meetingCode;
    const meetingDoc = await Meeting.findById(createRes.body.data.meeting.id);

    const hostJoin = await hostAgent.post(`/api/v1/meetings/${code}/join`).send({});
    const hostTok = hostJoin.body.data.meetingSessionToken;
    const hostId = hostJoin.body.data.participant.participantIdentity;

    const cohostJoin = await cohostAgent.post(`/api/v1/meetings/${code}/join`).send({});
    const cohostTok = cohostJoin.body.data.meetingSessionToken;
    const cohostId = cohostJoin.body.data.participant.participantIdentity;

    // Promote cohost
    const promoteRes = await hostAgent
      .post(`/api/v1/meetings/${code}/participants/${encodeURIComponent(cohostId)}/role`)
      .set('X-Meeting-Token', hostTok)
      .send({ role: 'cohost' });
    assert.equal(promoteRes.status, 200);

    const guestJoin = await request(baseUrl).post(`/api/v1/meetings/${code}/join`).send({
      displayName: 'Dropoff Guest',
    });
    const guestId = guestJoin.body.data.participant.participantIdentity;

    // Simulate an active recording running while host temporarily drops
    const rec = await Recording.create({
      meetingId: meetingDoc._id,
      ownerId: meetingDoc.hostId,
      startedByUserId: meetingDoc.hostId,
      source: 'livekit_egress',
      destination: 'app_storage',
      storageProvider: 'app_storage',
      status: 'recording',
      egressId: 'EG_TEST_HOLD',
    });
    meetingDoc.recordingState = 'recording';
    meetingDoc.activeRecordingId = rec._id;
    meetingDoc.screenSharePolicy.activeSharerIdentity = guestId;
    await meetingDoc.save();

    const cohostSock = await connectSocket(cohostTok);
    const hostSock = await connectSocket(hostTok);

    try {
      await cohostSock.emitWithAck('meeting:join_room', { meetingCode: code });
      await hostSock.emitWithAck('meeting:join_room', { meetingCode: code });

      // 1. LiveKit screen track_unpublished clears sharer immediately
      await handleLiveKitPresenceEvent({
        event: 'track_unpublished',
        room: { name: meetingDoc.livekitRoomName },
        participant: { identity: guestId },
        track: { source: 'SCREEN_SHARE' },
      });
      const afterUnpub = await Meeting.findById(meetingDoc._id);
      assert.equal(afterUnpub.screenSharePolicy.activeSharerIdentity, '');

      // 2. Stale silent guest (never connected socket) cleaned up by heartbeat timeout -> grace -> finalized
      await sweepStalePresence({ now: new Date(Date.now() + 12000) });
      let guestDoc = await MeetingParticipant.findOne({ meetingId: meetingDoc._id, participantIdentity: guestId });
      assert.equal(guestDoc.presenceState, 'reconnecting');

      // Keep cohost heartbeat alive so cohost stays connected during future sweep
      await cohostSock.emitWithAck('presence:heartbeat', { meetingCode: code });

      await sweepStalePresence({ now: new Date(Date.now() + 20000) });
      guestDoc = await MeetingParticipant.findOne({ meetingId: meetingDoc._id, participantIdentity: guestId });
      assert.equal(guestDoc.status, 'left');
      assert.equal(guestDoc.presenceState, 'left');

      // 3. Host abruptly disconnects -> active recording MUST NOT terminate prematurely
      const hostReconnectingPromise = onceEvent(cohostSock, 'meeting:host_reconnecting');
      hostSock.disconnect();
      const reconnectingNotice = await hostReconnectingPromise;
      assert.equal(reconnectingNotice.hostIdentity, hostId);

      const duringHostDrop = await Meeting.findById(meetingDoc._id);
      assert.equal(duringHostDrop.recordingState, 'recording');
      assert.ok(duringHostDrop.hostReconnectGraceUntil);

      // Keep cohost alive, advance past host grace expiry -> transfers host to cohost without stopping recording
      await cohostSock.emitWithAck('presence:heartbeat', { meetingCode: code });
      const transferPromise = onceEvent(cohostSock, 'meeting:host_transferred');
      await sweepStalePresence({ now: new Date(Date.now() + 65000) });
      const transferEvt = await transferPromise;
      assert.equal(transferEvt.newHostIdentity, cohostId);

      const afterTransfer = await Meeting.findById(meetingDoc._id);
      assert.equal(afterTransfer.recordingState, 'recording');
      assert.equal(String(afterTransfer.hostId), String(cohostJoin.body.data.participant.userId));

      // Clear active recording and have transferred host click explicit Leave -> last participant leaves -> meeting status returns to waiting
      afterTransfer.recordingState = 'idle';
      afterTransfer.activeRecordingId = null;
      await afterTransfer.save();

      const leaveRes = await cohostAgent
        .post(`/api/v1/meetings/${code}/leave`)
        .set('X-Meeting-Token', cohostTok);
      assert.equal(leaveRes.status, 200);

      const finalMeeting = await Meeting.findById(meetingDoc._id);
      assert.equal(finalMeeting.status, 'waiting');
    } finally {
      cohostSock.disconnect();
      hostSock.disconnect();
    }
  });
});
