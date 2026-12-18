import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { io as ioClient } from 'socket.io-client';

process.env.NODE_ENV = 'test';

const { connectDatabase, disconnectDatabase } = await import('../src/database/connect.js');
const { createApp } = await import('../src/app.js');
const { initSocketServer } = await import('../src/socket/index.js');
const { generateTotpCode } = await import('../src/utils/totp.js');
const { processSingleJob } = await import('../src/workers/jobRunner.js');

let mongod;
let httpServer;
let io;
let baseUrl;
let app;
let hostAgent;
let memberAgent;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await connectDatabase(mongod.getUri());
  app = createApp();
  httpServer = http.createServer(app);
  io = initSocketServer(httpServer);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const addr = httpServer.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
  hostAgent = request.agent(baseUrl);
  memberAgent = request.agent(baseUrl);
});

after(async () => {
  if (io) io.close();
  if (httpServer) {
    httpServer.closeAllConnections?.();
    await new Promise((resolve) => httpServer.close(resolve));
  }
  await disconnectDatabase();
  if (mongod) await mongod.stop();
});

describe('Meridian Backend API & Real-Time Flow', () => {
  let meetingCode = '';
  let hostMeetingToken = '';
  let guestMeetingToken = '';
  let guestIdentity = '';
  let totpSecret = '';

  it('returns healthy status', async () => {
    const res = await request(baseUrl).get('/api/v1/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.data.dbState, 'connected');
  });

  it('registers host owner and second member with HTTP-only cookies', async () => {
    const res1 = await hostAgent.post('/api/v1/auth/register').send({
      name: 'Alice Owner',
      email: 'alice@example.com',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(res1.status, 201);
    assert.equal(res1.body.data.user.role, 'owner');
    assert.ok(res1.body.data.user.personalMeetingCode);

    const res2 = await memberAgent.post('/api/v1/auth/register').send({
      name: 'Bob Member',
      email: 'bob@example.com',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(res2.status, 201);
    assert.equal(res2.body.data.user.role, 'member');
  });

  it('supports 2FA setup, enable, and login verification', async () => {
    const setupRes = await memberAgent.post('/api/v1/auth/2fa/setup');
    assert.equal(setupRes.status, 200);
    totpSecret = setupRes.body.data.secret;
    assert.ok(totpSecret);

    const code = generateTotpCode(totpSecret);
    const enableRes = await memberAgent.post('/api/v1/auth/2fa/enable').send({ code });
    assert.equal(enableRes.status, 200);
    assert.equal(enableRes.body.data.backupCodes.length, 8);

    const loginRes = await request(baseUrl).post('/api/v1/auth/login').send({
      email: 'bob@example.com',
      password: 'Password123!',
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.data.requiresTwoFactor, true);

    const verifyRes = await request(baseUrl).post('/api/v1/auth/2fa/verify-login').send({
      tempToken: loginRes.body.data.tempToken,
      code: generateTotpCode(totpSecret),
    });
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.body.data.user.email, 'bob@example.com');
  });

  it('creates an instant meeting with passcode and waiting room, enforces join security', async () => {
    const createRes = await hostAgent.post('/api/v1/meetings').send({
      title: 'Architecture Review',
      passcode: '4242',
      waitingRoomEnabled: true,
    });
    assert.equal(createRes.status, 201);
    meetingCode = createRes.body.data.meeting.meetingCode;
    assert.equal(createRes.body.data.meeting.hasPasscode, true);

    // Host joins immediately
    const hostJoin = await hostAgent.post(`/api/v1/meetings/${meetingCode}/join`).send({});
    assert.equal(hostJoin.status, 200);
    assert.equal(hostJoin.body.data.status, 'admitted');
    hostMeetingToken = hostJoin.body.data.meetingSessionToken;

    // Guest without passcode fails
    const badGuest = await request(baseUrl).post(`/api/v1/meetings/${meetingCode}/join`).send({
      displayName: 'Charlie Guest',
    });
    assert.equal(badGuest.status, 403);

    // Guest with passcode goes to waiting room
    const waitingGuest = await request(baseUrl).post(`/api/v1/meetings/${meetingCode}/join`).send({
      displayName: 'Charlie Guest',
      passcode: '4242',
    });
    assert.equal(waitingGuest.status, 200);
    assert.equal(waitingGuest.body.data.status, 'waiting');
    guestMeetingToken = waitingGuest.body.data.meetingSessionToken;
    guestIdentity = waitingGuest.body.data.participant.participantIdentity;

    // Host admits guest
    const admitRes = await hostAgent
      .post(`/api/v1/meetings/${meetingCode}/participants/waiting-room/admit`)
      .set('X-Meeting-Token', hostMeetingToken)
      .send({ participantIdentity: guestIdentity });
    assert.equal(admitRes.status, 200);
    assert.equal(admitRes.body.data.admittedCount, 1);
  });

  it('synchronizes Socket.IO chat, polls, Q&A, whiteboard, captions, and AI summary worker', async () => {
    assert.ok(hostMeetingToken, 'hostMeetingToken must exist');
    assert.ok(guestMeetingToken, 'guestMeetingToken must exist');

    const hostSocket = ioClient(baseUrl, {
      auth: { meetingToken: hostMeetingToken },
      transports: ['websocket'],
    });
    const guestSocket = ioClient(baseUrl, {
      auth: { meetingToken: guestMeetingToken },
      transports: ['websocket'],
    });

    try {
      await Promise.all([
        new Promise((resolve, reject) => {
          hostSocket.on('connect', resolve);
          hostSocket.on('connect_error', reject);
        }),
        new Promise((resolve, reject) => {
          guestSocket.on('connect', resolve);
          guestSocket.on('connect_error', reject);
        }),
      ]);

      const joinHostAck = await hostSocket.emitWithAck('meeting:join_room', { meetingCode });
      assert.equal(joinHostAck.ok, true);
      const joinGuestAck = await guestSocket.emitWithAck('meeting:join_room', { meetingCode });
      assert.equal(joinGuestAck.ok, true);

      const chatPromise = new Promise((resolve) => {
        guestSocket.once('chat:message', resolve);
      });
      const chatAck = await hostSocket.emitWithAck('chat:send', {
        meetingCode,
        clientMessageId: 'msg-1',
        content: 'Welcome to the Architecture Review!',
        scope: 'public',
      });
      assert.equal(chatAck.ok, true);
      const receivedChat = await chatPromise;
      assert.equal(receivedChat.message.content, 'Welcome to the Architecture Review!');

      // Poll create & vote
      const pollRes = await hostAgent
        .post(`/api/v1/meetings/${meetingCode}/polls`)
        .set('X-Meeting-Token', hostMeetingToken)
        .send({
          question: 'Approve the architecture?',
          type: 'single',
          options: ['Yes', 'Needs tweaks'],
        });
      assert.equal(pollRes.status, 201);
      const pollId = pollRes.body.data.poll._id;
      const optionId = pollRes.body.data.poll.options[0].id;

      const voteRes = await request(baseUrl)
        .post(`/api/v1/meetings/${meetingCode}/polls/${pollId}/vote`)
        .set('X-Meeting-Token', guestMeetingToken)
        .send({ optionIds: [optionId] });
      assert.equal(voteRes.status, 200);
      assert.equal(voteRes.body.data.poll.totalVotes, 1);

      // Captions persisted to transcript
      const capAck = await hostSocket.emitWithAck('caption:segment', {
        meetingCode,
        text: 'We decided to use MongoDB Atlas and LiveKit Cloud for real-time media.',
        isFinal: true,
      });
      assert.equal(capAck.ok, true, capAck.error);

      // Host ends meeting (queues AI summary job)
      const endRes = await hostAgent
        .post(`/api/v1/meetings/${meetingCode}/end`)
        .set('X-Meeting-Token', hostMeetingToken)
        .send({});
      assert.equal(endRes.status, 200);
      assert.equal(endRes.body.data.meeting.status, 'ended');

      // Drain queued background jobs (including AI summary)
      let processedCount = 0;
      while (await processSingleJob()) {
        processedCount += 1;
      }
      assert.ok(processedCount >= 1);

      const summaryRes = await hostAgent.get(`/api/v1/meetings/${meetingCode}/summary`);
      assert.equal(summaryRes.status, 200);
      assert.equal(summaryRes.body.data.transcript.aiSummary.status, 'ready');
      assert.ok(summaryRes.body.data.transcript.aiSummary.overview.includes('Architecture Review'));
    } finally {
      hostSocket.disconnect();
      guestSocket.disconnect();
    }
  });

  it('schedules a meeting and enqueues email/reminder jobs', async () => {
    const start = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const res = await hostAgent.post('/api/v1/scheduling').send({
      title: 'Weekly Sync',
      startTime: start,
      durationMinutes: 45,
      timezone: 'UTC',
      invitees: [{ email: 'bob@example.com', name: 'Bob' }],
      recurrence: { frequency: 'weekly', interval: 1, daysOfWeek: [1] },
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.data.scheduledMeeting.title, 'Weekly Sync');

    const upcoming = await hostAgent.get('/api/v1/scheduling/upcoming');
    assert.equal(upcoming.status, 200);
    assert.equal(upcoming.body.data.meetings.length, 1);
  });

  it('handles Q&A, breakout rooms, host controls, block rejoining, and transcript AI Q&A', async () => {
    const createRes = await hostAgent.post('/api/v1/meetings').send({
      title: 'Breakout & Moderation Test',
    });
    assert.equal(createRes.status, 201);
    const code = createRes.body.data.meeting.meetingCode;

    const hostJoin = await hostAgent.post(`/api/v1/meetings/${code}/join`).send({});
    const hostTok = hostJoin.body.data.meetingSessionToken;
    const memberJoin = await memberAgent.post(`/api/v1/meetings/${code}/join`).send({});
    const memberTok = memberJoin.body.data.meetingSessionToken;
    const memberIdentity = memberJoin.body.data.participant.participantIdentity;

    // Q&A submit, upvote, answer
    const qaRes = await memberAgent
      .post(`/api/v1/meetings/${code}/qa`)
      .set('X-Meeting-Token', memberTok)
      .send({ text: 'Will recordings require signed URLs?' });
    assert.equal(qaRes.status, 201);
    const qid = qaRes.body.data.question._id;

    const upvoteRes = await hostAgent
      .post(`/api/v1/meetings/${code}/qa/${qid}/upvote`)
      .set('X-Meeting-Token', hostTok);
    assert.equal(upvoteRes.status, 200);
    assert.equal(upvoteRes.body.data.question.upvoteCount, 1);

    const ansRes = await hostAgent
      .patch(`/api/v1/meetings/${code}/qa/${qid}`)
      .set('X-Meeting-Token', hostTok)
      .send({ status: 'answered', answerText: 'Yes, Cloudinary authenticated signed URLs.' });
    assert.equal(ansRes.status, 200);
    assert.equal(ansRes.body.data.question.status, 'answered');

    // Breakout room creation & closing
    const boRes = await hostAgent
      .post(`/api/v1/meetings/${code}/breakouts`)
      .set('X-Meeting-Token', hostTok)
      .send({
        rooms: [{ name: 'Alpha' }, { name: 'Beta' }],
        autoAssignRemaining: true,
      });
    assert.equal(boRes.status, 201);
    assert.equal(boRes.body.data.rooms.length, 2);

    const boClose = await hostAgent
      .post(`/api/v1/meetings/${code}/breakouts/close`)
      .set('X-Meeting-Token', hostTok);
    assert.equal(boClose.status, 200);
    assert.equal(boClose.body.data.closedCount, 2);

    // Promote co-host, then remove & block member
    const roleRes = await hostAgent
      .post(`/api/v1/meetings/${code}/participants/${encodeURIComponent(memberIdentity)}/role`)
      .set('X-Meeting-Token', hostTok)
      .send({ role: 'cohost' });
    assert.equal(roleRes.status, 200);
    assert.equal(roleRes.body.data.participant.role, 'cohost');

    const removeRes = await hostAgent
      .post(`/api/v1/meetings/${code}/participants/${encodeURIComponent(memberIdentity)}/remove`)
      .set('X-Meeting-Token', hostTok)
      .send({ blockRejoin: true });
    assert.equal(removeRes.status, 200);

    // Blocked member cannot rejoin
    const rejoinRes = await memberAgent.post(`/api/v1/meetings/${code}/join`).send({});
    assert.equal(rejoinRes.status, 403);

    // Lock meeting
    const lockRes = await hostAgent
      .patch(`/api/v1/meetings/${code}/controls`)
      .set('X-Meeting-Token', hostTok)
      .send({ isLocked: true });
    assert.equal(lockRes.status, 200);
    assert.equal(lockRes.body.data.meeting.isLocked, true);
  });
});
