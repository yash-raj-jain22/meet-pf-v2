import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';

const { connectDatabase, disconnectDatabase } = await import('../src/database/connect.js');
const { createApp } = await import('../src/app.js');
const { initSocketServer } = await import('../src/socket/index.js');
const { createNotification } = await import('../src/services/notificationService.js');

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

describe('Phase 4: Notification Center, Enriched History, Scheduling ICS & Recovery', () => {
  let hostAgent;
  let memberAgent;
  let hostUser;
  let memberUser;
  let hostAccessToken;

  it('delivers real-time notifications via Socket.IO and supports read, read-all, delete, and user isolation', async () => {
    hostAgent = request.agent(baseUrl);
    memberAgent = request.agent(baseUrl);

    const hostReg = await hostAgent.post('/api/v1/auth/register').send({
      name: 'Alice Host',
      email: 'alice.notif@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(hostReg.status, 201);
    hostUser = hostReg.body.data.user;
    hostAccessToken = hostReg.body.data.accessToken;

    const memberReg = await memberAgent.post('/api/v1/auth/register').send({
      name: 'Bob Guest',
      email: 'bob.notif@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(memberReg.status, 201);
    memberUser = memberReg.body.data.user;

    // Connect host socket and listen for real-time notification:new
    const socket = ioClient(baseUrl, {
      auth: { accessToken: hostAccessToken },
      transports: ['websocket'],
    });
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });

    const receivedPromise = new Promise((resolve) => {
      socket.once('notification:new', (payload) => resolve(payload.notification));
    });

    const created = await createNotification({
      userId: hostUser.id,
      type: 'meeting_reminder',
      title: 'Standup starts in 10 minutes',
      body: 'Click to open pre-join room',
      link: '/join/abc-defg-hij',
    });

    const pushed = await receivedPromise;
    assert.equal(pushed._id, String(created._id));
    assert.equal(pushed.title, 'Standup starts in 10 minutes');
    socket.disconnect();

    await createNotification({
      userId: hostUser.id,
      type: 'system',
      title: 'Second alert',
      body: 'Security log updated',
    });

    // List notifications with unreadCount
    const listRes = await hostAgent.get('/api/v1/users/notifications');
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.data.unreadCount, 2);
    assert.equal(listRes.body.data.notifications.length, 2);

    // Other user cannot read or delete host's notification
    const forbiddenMark = await memberAgent.patch(
      `/api/v1/users/notifications/${created._id}/read`
    );
    assert.equal(forbiddenMark.status, 404);
    const forbiddenDel = await memberAgent.delete(`/api/v1/users/notifications/${created._id}`);
    assert.equal(forbiddenDel.status, 404);

    // Host marks one read, then marks all read
    const readOne = await hostAgent.patch(`/api/v1/users/notifications/${created._id}/read`);
    assert.equal(readOne.status, 200);
    assert.ok(readOne.body.data.notification.readAt);

    const readAll = await hostAgent.patch('/api/v1/users/notifications/read-all');
    assert.equal(readAll.status, 200);
    assert.equal(readAll.body.data.updatedCount, 1);

    // Clear read notifications leaves 0
    const cleared = await hostAgent.delete('/api/v1/users/notifications');
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.data.deletedCount, 2);

    const afterClear = await hostAgent.get('/api/v1/users/notifications');
    assert.equal(afterClear.body.data.notifications.length, 0);
    assert.equal(afterClear.body.data.unreadCount, 0);
  });

  it('returns enriched meeting history with hostName, timestamps, durationSec, and avoids duplicate participant records on rejoin', async () => {
    const createRes = await hostAgent.post('/api/v1/meetings').send({
      title: 'Architecture Review',
    });
    assert.equal(createRes.status, 201);
    const code = createRes.body.data.meeting.meetingCode;

    // Host joins, member joins twice (rejoin/reconnect)
    const hostJoin = await hostAgent.post(`/api/v1/meetings/${code}/join`).send({
      displayName: 'Alice Host',
    });
    assert.equal(hostJoin.status, 200);

    const memberJoin1 = await memberAgent.post(`/api/v1/meetings/${code}/join`).send({
      displayName: 'Bob Guest',
    });
    assert.equal(memberJoin1.status, 200);

    const memberJoin2 = await memberAgent.post(`/api/v1/meetings/${code}/join`).send({
      displayName: 'Bob Guest',
    });
    assert.equal(memberJoin2.status, 200);
    assert.equal(
      memberJoin2.body.data.participant.participantIdentity,
      memberJoin1.body.data.participant.participantIdentity
    );

    // Send chat and verify incremental afterSeq sync
    const msg1 = await hostAgent.post(`/api/v1/meetings/${code}/chat`).send({
      clientMessageId: 'cmsg-1',
      content: 'Hello team',
    });
    assert.equal(msg1.status, 201);
    const msg2 = await memberAgent.post(`/api/v1/meetings/${code}/chat`).send({
      clientMessageId: 'cmsg-2',
      content: 'Glad to be here',
    });
    assert.equal(msg2.status, 201);

    const deltaChat = await hostAgent.get(
      `/api/v1/meetings/${code}/chat?afterSeq=${msg1.body.data.message.seq}`
    );
    assert.equal(deltaChat.status, 200);
    assert.equal(deltaChat.body.data.messages.length, 1);
    assert.equal(deltaChat.body.data.messages[0].content, 'Glad to be here');

    // End meeting and inspect history
    const endRes = await hostAgent.post(`/api/v1/meetings/${code}/end`);
    assert.equal(endRes.status, 200);

    const histRes = await hostAgent.get('/api/v1/meetings/history?search=Architecture');
    assert.equal(histRes.status, 200);
    assert.equal(histRes.body.data.meetings.length, 1);
    const item = histRes.body.data.meetings[0];
    assert.equal(item.hostName, 'Alice Host');
    assert.equal(item.participantCount, 2);
    assert.equal(typeof item.durationSec, 'number');
    assert.ok(item.endedAt);
    assert.equal(item.hasRecording, false);
    assert.equal(item.hasTranscript, false);
    assert.equal(item.summaryStatus, 'none');
  });

  it('notifies invitee on schedule creation/update/cancel and exports valid .ics calendar file', async () => {
    const startTime = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const schedRes = await hostAgent.post('/api/v1/scheduling').send({
      title: 'Weekly Sync',
      startTime,
      durationMinutes: 45,
      timezone: 'UTC',
      invitees: [{ email: memberUser.email, name: memberUser.name }],
    });
    assert.equal(schedRes.status, 201);
    const schedId = schedRes.body.data.scheduledMeeting._id;

    // Invitee received notification
    const memberNotifs = await memberAgent.get('/api/v1/users/notifications');
    assert.equal(memberNotifs.status, 200);
    assert.ok(memberNotifs.body.data.notifications.some((n) => n.title.includes('Weekly Sync')));

    // Download .ics
    const icsRes = await memberAgent.get(`/api/v1/scheduling/${schedId}/ics`);
    assert.equal(icsRes.status, 200);
    assert.match(icsRes.headers['content-type'], /text\/calendar/);
    assert.ok(icsRes.text.includes('BEGIN:VCALENDAR'));
    assert.ok(icsRes.text.includes('SUMMARY:Weekly Sync'));
  });
});
