import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.GOOGLE_SIGNIN_CLIENT_ID = 'test-google-signin-client.apps.googleusercontent.com';
process.env.GOOGLE_SIGNIN_CLIENT_SECRET = 'test-google-signin-secret';
process.env.GOOGLE_CLIENT_ID = 'test-drive-client.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = 'test-drive-secret';
process.env.GOOGLE_REDIRECT_URI = 'http://localhost/api/v1/integrations/google-drive/callback';

const { connectDatabase, disconnectDatabase } = await import('../src/database/connect.js');
const { createApp } = await import('../src/app.js');
const { initSocketServer } = await import('../src/socket/index.js');
const {
  ChatMessage,
  Meeting,
  MeetingParticipant,
  Recording,
  SystemSetting,
  UserGoogleDriveConnection,
} = await import('../src/database/models/index.js');
const { getAuthSettings, invalidateAuthSettingsCache, updateAuthSettings } = await import(
  '../src/services/authSettingsService.js'
);
const { encryptSecret } = await import('../src/utils/crypto.js');
const { env } = await import('../src/config/env.js');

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
    const timer = setTimeout(
      () => reject(new Error(`Timed out waiting for socket event: ${event}`)),
      timeoutMs
    );
    sock.once(event, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

describe('Master Control, Host Transfer, Chat Receipts, Spotlight & Auth Cache', () => {
  let hostAgent;
  let memberAgent;
  let thirdAgent;
  let hostUser;
  let memberUser;
  let thirdUser;

  before(async () => {
    hostAgent = request.agent(baseUrl);
    memberAgent = request.agent(baseUrl);
    thirdAgent = request.agent(baseUrl);

    const r1 = await hostAgent.post('/api/v1/auth/register').send({
      name: 'Original Host',
      email: 'orig-host@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(r1.status, 201);
    hostUser = r1.body.data.user;

    const r2 = await memberAgent.post('/api/v1/auth/register').send({
      name: 'Next Host',
      email: 'next-host@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(r2.status, 201);
    memberUser = r2.body.data.user;

    const r3 = await thirdAgent.post('/api/v1/auth/register').send({
      name: 'Attendee Three',
      email: 'attendee3@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(r3.status, 201);
    thirdUser = r3.body.data.user;
  });

  it('transfers complete host authority (settings, spotlight, recording with new host Drive, co-host, re-transfer) and revokes old host', async () => {
    const createRes = await hostAgent.post('/api/v1/meetings').send({ title: 'Host Handoff Sync' });
    assert.equal(createRes.status, 201);
    const code = createRes.body.data.meeting.meetingCode;

    const hostJoin = await hostAgent.post(`/api/v1/meetings/${code}/join`).send({});
    const memberJoin = await memberAgent.post(`/api/v1/meetings/${code}/join`).send({});
    const thirdJoin = await thirdAgent.post(`/api/v1/meetings/${code}/join`).send({});
    assert.equal(hostJoin.status, 200);
    assert.equal(memberJoin.status, 200);
    assert.equal(thirdJoin.status, 200);

    const hostIdentity = hostJoin.body.data.participant.participantIdentity;
    const memberIdentity = memberJoin.body.data.participant.participantIdentity;
    const thirdIdentity = thirdJoin.body.data.participant.participantIdentity;

    // Connect a valid Google Drive credential ONLY for Next Host (not Host A) to prove recording uses new host's Drive
    await UserGoogleDriveConnection.create({
      userId: memberUser.id || memberUser._id,
      googleAccountEmail: 'next-host-drive@gmail.com',
      encryptedRefreshToken: encryptSecret('fake-refresh-token', env.googleDrive.tokenEncryptionKey),
      connectionStatus: 'connected',
      selectedFolderId: 'drive-folder-b',
      selectedFolderName: 'Next Host Recordings',
    });

    const hostSock = await connectSocket(hostJoin.body.data.meetingSessionToken);
    const memberSock = await connectSocket(memberJoin.body.data.meetingSessionToken);

    try {
      await hostSock.emitWithAck('meeting:join_room', { meetingCode: code });
      await memberSock.emitWithAck('meeting:join_room', { meetingCode: code });

      // Before transfer: member cannot edit meeting controls or start recording
      const preCtrlDenied = await memberAgent
        .patch(`/api/v1/meetings/${code}/controls`)
        .send({ isLocked: true });
      assert.equal(preCtrlDenied.status, 403);

      const preRecDenied = await memberAgent
        .post(`/api/v1/meetings/${code}/recordings/start`)
        .send({ destination: 'google_drive' });
      assert.equal(preRecDenied.status, 403);

      const transferEvtPromise = onceEvent(memberSock, 'meeting:host_transferred');

      // Fire host transfer
      const transferRes = await hostAgent
        .post(`/api/v1/meetings/${code}/participants/transfer-host`)
        .send({ targetIdentity: memberIdentity });
      assert.equal(transferRes.status, 200);

      const transferEvt = await transferEvtPromise;
      assert.equal(transferEvt.newHostIdentity, memberIdentity);
      assert.equal(transferEvt.previousHostIdentity, hostIdentity);
      assert.equal(String(transferEvt.meeting.hostId), String(memberUser.id || memberUser._id));
      assert.equal(String(transferEvt.meeting.originalHostId), String(hostUser.id || hostUser._id));

      // Verify persisted meeting state reflects new host and originalHostId
      const meetingDoc = await Meeting.findOne({ meetingCode: code });
      assert.equal(String(meetingDoc.hostId), String(memberUser.id || memberUser._id));
      assert.equal(String(meetingDoc.originalHostId), String(hostUser.id || hostUser._id));

      // Old host MUST immediately lose host-exclusive controls & recording authority
      const oldHostCtrlRes = await hostAgent
        .patch(`/api/v1/meetings/${code}/controls`)
        .send({ isLocked: true });
      assert.equal(oldHostCtrlRes.status, 403);

      const oldHostRecRes = await hostAgent
        .post(`/api/v1/meetings/${code}/recordings/start`)
        .send({ destination: 'google_drive' });
      assert.equal(oldHostRecRes.status, 403);

      const oldHostRoleRes = await hostAgent
        .post(`/api/v1/meetings/${code}/participants/${thirdIdentity}/role`)
        .send({ role: 'cohost' });
      assert.equal(oldHostRoleRes.status, 403);

      // New host CAN manage meeting settings & spotlight for everyone
      const newHostCtrlRes = await memberAgent
        .patch(`/api/v1/meetings/${code}/controls`)
        .send({ isLocked: true, spotlightIdentity: thirdIdentity });
      assert.equal(newHostCtrlRes.status, 200);
      assert.equal(newHostCtrlRes.body.data.meeting.isLocked, true);
      assert.equal(newHostCtrlRes.body.data.meeting.spotlightIdentity, thirdIdentity);

      // Non-moderator cannot update spotlight or controls
      const nonModSpotlight = await thirdAgent
        .patch(`/api/v1/meetings/${code}/controls`)
        .send({ spotlightIdentity: '' });
      assert.equal(nonModSpotlight.status, 403);

      // New host has full recording capability under THEIR OWN Drive account
      const recCapsRes = await memberAgent.get(`/api/v1/meetings/${code}/recordings`);
      assert.equal(recCapsRes.status, 200);
      assert.equal(recCapsRes.body.data.capabilities.isPrimaryHost, true);
      assert.equal(recCapsRes.body.data.capabilities.canStartRecording, true);
      assert.equal(recCapsRes.body.data.capabilities.driveEmail, 'next-host-drive@gmail.com');
      assert.equal(
        recCapsRes.body.data.capabilities.recordingOwnerEmail,
        memberUser.email
      );

      // New host can start & stop client-capture recording owned by memberUser (with memberUser's Drive connection)
      const startRecRes = await memberAgent
        .post(`/api/v1/meetings/${code}/recordings/start`)
        .send({ destination: 'google_drive', preferClientCapture: true, mode: 'video' });
      assert.equal(startRecRes.status, 201);
      const startedRec = await Recording.findById(startRecRes.body.data.recording._id).lean();
      assert.equal(
        String(startedRec.ownerId),
        String(memberUser.id || memberUser._id)
      );
      assert.equal(startedRec.driveAccountEmail, 'next-host-drive@gmail.com');

      const stopRecRes = await memberAgent.post(`/api/v1/meetings/${code}/recordings/stop`).send({});
      assert.equal(stopRecRes.status, 200);

      // New host can promote co-host and re-transfer host privileges back to Original Host
      const promoteRes = await memberAgent
        .post(`/api/v1/meetings/${code}/participants/${thirdIdentity}/role`)
        .send({ role: 'cohost' });
      assert.equal(promoteRes.status, 200);

      const retransferRes = await memberAgent
        .post(`/api/v1/meetings/${code}/participants/transfer-host`)
        .send({ targetIdentity: hostIdentity });
      assert.equal(retransferRes.status, 200);
      assert.equal(retransferRes.body.data.participant.role, 'host');
      const retransferredMeeting = await Meeting.findOne({ meetingCode: code }).lean();
      assert.equal(
        String(retransferredMeeting.hostId),
        String(hostUser.id || hostUser._id)
      );

      // Concurrent duplicate host transfer cannot create two hosts
      const [c1, c2] = await Promise.all([
        hostAgent.post(`/api/v1/meetings/${code}/participants/transfer-host`).send({ targetIdentity: memberIdentity }),
        hostAgent.post(`/api/v1/meetings/${code}/participants/transfer-host`).send({ targetIdentity: thirdIdentity }),
      ]);
      const okCount = [c1, c2].filter((r) => r.status === 200).length;
      assert.equal(okCount, 1);
    } finally {
      hostSock.disconnect();
      memberSock.disconnect();
    }
  });

  it('tracks participant-specific chat delivered and read receipts across Socket.IO and MongoDB persistence', async () => {
    const createRes = await hostAgent.post('/api/v1/meetings').send({ title: 'Chat Receipt Room' });
    assert.equal(createRes.status, 201);
    const code = createRes.body.data.meeting.meetingCode;

    const hostJoin = await hostAgent.post(`/api/v1/meetings/${code}/join`).send({});
    const memberJoin = await memberAgent.post(`/api/v1/meetings/${code}/join`).send({});
    const thirdJoin = await thirdAgent.post(`/api/v1/meetings/${code}/join`).send({});

    const hostId = hostJoin.body.data.participant.participantIdentity;
    const memberId = memberJoin.body.data.participant.participantIdentity;
    const thirdId = thirdJoin.body.data.participant.participantIdentity;

    const hostSock = await connectSocket(hostJoin.body.data.meetingSessionToken);
    const memberSock = await connectSocket(memberJoin.body.data.meetingSessionToken);

    try {
      await hostSock.emitWithAck('meeting:join_room', { meetingCode: code });
      await memberSock.emitWithAck('meeting:join_room', { meetingCode: code });

      const msgRecvPromise = onceEvent(memberSock, 'chat:message');
      const sendAck = await hostSock.emitWithAck('chat:send', {
        meetingCode: code,
        clientMessageId: 'msg-receipt-0001',
        content: 'Hello team, please check receipts',
      });
      assert.equal(sendAck.ok, true);
      const createdMsg = sendAck.data.message;
      assert.equal(createdMsg.readBy.length, 1);
      assert.equal(createdMsg.readBy[0].participantIdentity, hostId);
      assert.equal(createdMsg.deliveredTo.length, 0);

      const deliveredToMember = await msgRecvPromise;
      assert.equal(deliveredToMember.message._id, createdMsg._id);

      // Delivery updates deliveredTo ONLY — does NOT falsely mark as read!
      const deliveredReceiptPromise = onceEvent(hostSock, 'chat:receipt_updated');
      const delivAck = await memberSock.emitWithAck('chat:delivered', {
        meetingCode: code,
        messageIds: [createdMsg._id],
      });
      assert.equal(delivAck.ok, true);
      const delivUpdateEvt = await deliveredReceiptPromise;
      assert.equal(delivUpdateEvt.type, 'delivered');
      assert.ok(delivUpdateEvt.messageIds.includes(String(createdMsg._id)));
      assert.equal(delivUpdateEvt.receipt.participantIdentity, memberId);

      const afterDeliverDoc = await ChatMessage.findById(createdMsg._id).lean();
      assert.ok(afterDeliverDoc.deliveredTo.some((d) => d.participantIdentity === memberId));
      assert.equal(afterDeliverDoc.readBy.some((r) => r.participantIdentity === memberId), false);

      // When recipient opens chat and calls chat:mark_read, readBy updates + survives refresh
      const readReceiptPromise = onceEvent(hostSock, 'chat:receipt_updated');
      const readAck = await memberSock.emitWithAck('chat:mark_read', {
        meetingCode: code,
        messageIds: [createdMsg._id],
      });
      assert.equal(readAck.ok, true);
      const readEvt = await readReceiptPromise;
      assert.equal(readEvt.type, 'read');
      assert.ok(readEvt.messageIds.includes(String(createdMsg._id)));
      assert.equal(readEvt.receipt.participantIdentity, memberId);

      // Idempotent duplicate mark_read via REST must not duplicate readBy entries
      const restRead1 = await memberAgent
        .post(`/api/v1/meetings/${code}/chat/read`)
        .send({ messageIds: [createdMsg._id] });
      assert.equal(restRead1.status, 200);
      assert.equal(restRead1.body.data.updatedIds.length, 0);

      // Attendee Three stays unread until Attendee Three explicitly reads
      const persistedDoc = await ChatMessage.findById(createdMsg._id).lean();
      assert.equal(persistedDoc.readBy.filter((r) => r.participantIdentity === memberId).length, 1);
      assert.equal(persistedDoc.readBy.some((r) => r.participantIdentity === thirdId), false);

      const restReadThird = await thirdAgent
        .post(`/api/v1/meetings/${code}/chat/read`)
        .send({ messageIds: [createdMsg._id] });
      assert.equal(restReadThird.status, 200);
      assert.equal(restReadThird.body.data.updatedIds.length, 1);

      const persistedAfterThird = await ChatMessage.findById(createdMsg._id).lean();
      assert.equal(persistedAfterThird.readBy.length, 3);
    } finally {
      hostSock.disconnect();
      memberSock.disconnect();
    }
  });

  it('returns cached auth status rapidly and invalidates authSettings cache on update', async () => {
    invalidateAuthSettingsCache();
    await updateAuthSettings({ googleSignInEnabled: true });

    const statusRes1 = await request(baseUrl).get('/api/v1/auth/status');
    assert.equal(statusRes1.status, 200);
    assert.equal(statusRes1.body.data.googleSignInEnabled, true);
    assert.equal(statusRes1.body.data.hasUsers, true);

    const urlRes = await request(baseUrl)
      .post('/api/v1/auth/google/url')
      .send({ mode: 'login', redirect: '/' });
    assert.equal(urlRes.status, 200);
    assert.ok(urlRes.body.data.authUrl.includes('accounts.google.com'));

    // Updating auth settings must invalidate cache immediately
    await updateAuthSettings({ googleSignInEnabled: false });
    const cachedNext = await getAuthSettings();
    assert.equal(cachedNext.googleSignInEnabled, false);

    const statusRes2 = await request(baseUrl).get('/api/v1/auth/status');
    assert.equal(statusRes2.status, 200);
    assert.equal(statusRes2.body.data.googleSignInEnabled, false);

    // Restore
    await updateAuthSettings({ googleSignInEnabled: true });
  });
});
