import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { io as ioClient } from 'socket.io-client';

process.env.NODE_ENV = 'test';

const { env } = await import('../src/config/env.js');
const { connectDatabase, disconnectDatabase } = await import('../src/database/connect.js');
const { createApp } = await import('../src/app.js');
const { initSocketServer } = await import('../src/socket/index.js');

let mongod;
let httpServer;
let io;
let baseUrl;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await connectDatabase(mongod.getUri());
  const app = createApp();
  httpServer = http.createServer(app);
  io = initSocketServer(httpServer);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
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

describe('Phase 1: Host Auth, Token Refresh, Reconnect & Guest Boundaries', () => {
  it('allows host to join authenticated_only locked waiting-room meeting via Bearer token even without cookies', async () => {
    const regRes = await request(baseUrl).post('/api/v1/auth/register').send({
      name: 'Host One',
      email: 'host1@example.com',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(regRes.status, 201);
    const accessToken = regRes.body.data.accessToken;
    const hostId = regRes.body.data.user.id;
    assert.ok(accessToken);
    assert.ok(hostId);

    // Create locked, authenticated_only, passcode-protected, waiting-room meeting using Bearer only (no cookies)
    const createRes = await request(baseUrl)
      .post('/api/v1/meetings')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        title: 'Private Host Room',
        accessPolicy: 'authenticated_only',
        waitingRoomEnabled: true,
        passcode: 'secret1',
      });
    assert.equal(createRes.status, 201);
    const code = createRes.body.data.meeting.meetingCode;

    // Lock meeting
    await request(baseUrl)
      .patch(`/api/v1/meetings/${code}/controls`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ isLocked: true });

    // Lookup identifies signed-in host
    const lookupRes = await request(baseUrl)
      .get(`/api/v1/meetings/lookup/${code}`)
      .set('Authorization', `Bearer ${accessToken}`);
    assert.equal(lookupRes.status, 200);
    assert.equal(lookupRes.body.data.meeting.isHost, true);

    // Host joins without needing passcode or waiting room
    const joinRes = await request(baseUrl)
      .post(`/api/v1/meetings/${code}/join`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({});
    assert.equal(joinRes.status, 200);
    assert.equal(joinRes.body.data.status, 'admitted');
    assert.equal(joinRes.body.data.participant.role, 'host');
    assert.equal(joinRes.body.data.participant.canSpeak, true);
  });

  it('triggers 401 refresh instead of demoting host to guest when X-Auth-Expected=1 and accessToken is expired', async () => {
    const agent = request.agent(baseUrl);
    const reg = await agent.post('/api/v1/auth/register').send({
      name: 'Host Two',
      email: 'host2@example.com',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    const hostId = reg.body.data.user.id;
    const expiredToken = jwt.sign(
      { sub: hostId, role: 'member', type: 'access' },
      env.jwt.accessSecret,
      { expiresIn: -10 }
    );

    const createRes = await agent.post('/api/v1/meetings').send({
      title: 'Token Expiry Test',
      accessPolicy: 'authenticated_only',
    });
    const code = createRes.body.data.meeting.meetingCode;

    // Simulate client calling /join with expired Bearer token and X-Auth-Expected: 1
    const failedJoin = await request(baseUrl)
      .post(`/api/v1/meetings/${code}/join`)
      .set('Authorization', `Bearer ${expiredToken}`)
      .set('X-Auth-Expected', '1')
      .send({});
    assert.equal(failedJoin.status, 401);
    assert.equal(failedJoin.body.error.code, 'TOKEN_EXPIRED');

    // Client refreshes via cookie and retries /join -> admitted as host!
    const refreshRes = await agent.post('/api/v1/auth/refresh');
    assert.equal(refreshRes.status, 200);
    const freshAccess = refreshRes.body.data.accessToken;

    const retryJoin = await request(baseUrl)
      .post(`/api/v1/meetings/${code}/join`)
      .set('Authorization', `Bearer ${freshAccess}`)
      .send({});
    assert.equal(retryJoin.status, 200);
    assert.equal(retryJoin.body.data.participant.role, 'host');
  });

  it('allows Socket.IO reconnect with valid meetingToken even if accessToken cookie is expired, and blocks guest from host controls', async () => {
    const agent = request.agent(baseUrl);
    const loginRes = await agent.post('/api/v1/auth/login').send({
      email: 'host1@example.com',
      password: 'Password123!',
    });
    const hostId = loginRes.body.data.user.id;

    const createRes = await agent.post('/api/v1/meetings').send({ title: 'Socket Reconnect Room' });
    const code = createRes.body.data.meeting.meetingCode;

    const hostJoin = await agent.post(`/api/v1/meetings/${code}/join`).send({});
    const hostMeetingToken = hostJoin.body.data.meetingSessionToken;

    const guestJoin = await request(baseUrl)
      .post(`/api/v1/meetings/${code}/join`)
      .send({ displayName: 'Guest Bob' });
    const guestMeetingToken = guestJoin.body.data.meetingSessionToken;

    // Guest cannot invoke host-only control APIs
    const unauthorizedControl = await request(baseUrl)
      .patch(`/api/v1/meetings/${code}/controls`)
      .set('X-Meeting-Token', guestMeetingToken)
      .send({ isLocked: true });
    assert.equal(unauthorizedControl.status, 403);

    // Connect Socket.IO with valid meetingToken + expired accessToken
    const expiredAccess = jwt.sign(
      { sub: hostId, role: 'owner', type: 'access' },
      env.jwt.accessSecret,
      { expiresIn: -60 }
    );
    const socket = ioClient(baseUrl, {
      auth: { meetingToken: hostMeetingToken, accessToken: expiredAccess },
      transports: ['websocket'],
    });

    try {
      await new Promise((resolve, reject) => {
        socket.on('connect', resolve);
        socket.on('connect_error', reject);
      });
      const ack = await socket.emitWithAck('meeting:join_room', { meetingCode: code });
      assert.equal(ack.ok, true);
      assert.equal(ack.data.state.isModerator, true);
      assert.equal(ack.data.state.self.role, 'host');
    } finally {
      socket.disconnect();
    }
  });

  it('handles GET /auth/session without 401 when logged out and rotates cross-origin X-Refresh-Token when cookies are omitted', async () => {
    // 1. Unauthenticated /auth/session returns 200 { authenticated: false } (no 401 REFRESH_MISSING loop)
    const anonSession = await request(baseUrl).get('/api/v1/auth/session');
    assert.equal(anonSession.status, 200);
    assert.equal(anonSession.body.data.authenticated, false);
    assert.equal(anonSession.body.data.user, null);

    // 2. Cookie-less client logs in, receives refreshToken fallback, refreshes via X-Refresh-Token after access expiry
    const loginRes = await request(baseUrl).post('/api/v1/auth/login').send({
      email: 'host1@example.com',
      password: 'Password123!',
    });
    assert.equal(loginRes.status, 200);
    const { accessToken, refreshToken, user } = loginRes.body.data;
    assert.ok(accessToken);
    assert.ok(refreshToken);

    const expiredAccess = jwt.sign(
      { sub: user.id, role: user.role, type: 'access' },
      env.jwt.accessSecret,
      { expiresIn: -10 }
    );

    const expiredSession = await request(baseUrl)
      .get('/api/v1/auth/session')
      .set('Authorization', `Bearer ${expiredAccess}`)
      .set('X-Auth-Expected', '1');
    assert.equal(expiredSession.status, 401);
    assert.equal(expiredSession.body.error.code, 'TOKEN_EXPIRED');

    const refreshed = await request(baseUrl)
      .post('/api/v1/auth/refresh')
      .set('X-Refresh-Token', refreshToken);
    assert.equal(refreshed.status, 200);
    assert.ok(refreshed.body.data.accessToken);
    assert.ok(refreshed.body.data.refreshToken);
    assert.notEqual(refreshed.body.data.refreshToken, refreshToken);

    const authedSession = await request(baseUrl)
      .get('/api/v1/auth/session')
      .set('Authorization', `Bearer ${refreshed.body.data.accessToken}`);
    assert.equal(authedSession.status, 200);
    assert.equal(authedSession.body.data.authenticated, true);
    assert.equal(authedSession.body.data.user.id, user.id);
  });
});
