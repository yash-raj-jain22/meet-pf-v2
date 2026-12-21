import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.LIVEKIT_URL = 'wss://test-owner-ghost.livekit.cloud';
process.env.LIVEKIT_API_KEY = 'devkeyowner123';
process.env.LIVEKIT_API_SECRET = 'secretowner123456789012345678901234';
process.env.BREVO_API_KEY = 'xkeysib-test-owner-ghost';
process.env.BREVO_SENDER_EMAIL = 'meridian.send@gmail.com';

const { connectDatabase, disconnectDatabase } = await import('../src/database/connect.js');
const { createApp } = await import('../src/app.js');
const { initSocketServer } = await import('../src/socket/index.js');
const {
  AdminAuditLog,
  AdminRole,
  EmergencyOperation,
  Meeting,
  MeetingAdministrativePermission,
  MeetingParticipant,
  OwnerGhostSession,
  OwnerProfile,
  Recording,
  SecurityEvent,
  SecurityInvestigation,
  User,
} = await import('../src/database/models/index.js');
const { runOwnerControlMigrations } = await import('../src/database/migrations/ownerMigration.js');
const { BrevoProvider } = await import('../src/services/email/brevoProvider.js');

const origFetch = globalThis.fetch;
let mongod;
let httpServer;
let ioServer;
let baseUrl;

before(async () => {
  globalThis.fetch = async (url) => {
    if (String(url).includes('/v3/')) {
      return new Response(JSON.stringify({ email: 'meridian.send@gmail.com', senders: [{ email: 'meridian.send@gmail.com', active: true }], messageId: '<test@brevo>' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('{}', { status: 200 });
  };
  mongod = await MongoMemoryServer.create();
  await connectDatabase(mongod.getUri());
  await runOwnerControlMigrations();
  const app = createApp();
  httpServer = http.createServer(app);
  ioServer = initSocketServer(httpServer);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
  globalThis.fetch = origFetch;
  ioServer?.close();
  if (httpServer) {
    httpServer.closeAllConnections?.();
    await new Promise((resolve) => httpServer.close(resolve));
  }
  await disconnectDatabase();
  if (mongod) await mongod.stop();
});

describe('Meridian Owner Ghost Mode + Super Admin Control Center Acceptance Suite', () => {
  let ownerAgent;
  let superAdminAgent;
  let regularUserAgent;
  let participantAgent;
  let ownerUser;
  let superAdminUser;
  let regularUser;
  let participantUser;
  let ownerAccessToken;
  let superAdminAccessToken;
  let ghostToken;

  it('provisions OWNER / SUPER_ADMIN / ADMIN / MODERATOR / SUPPORT_AGENT roles and enforces strict non-owner rejection', async () => {
    const roles = await AdminRole.find().select('key');
    const keys = new Set(roles.map((r) => r.key));
    for (const reqKey of ['owner', 'super_admin', 'admin', 'moderator', 'support_agent']) {
      assert.ok(keys.has(reqKey), `Missing system role: ${reqKey}`);
    }

    ownerAgent = request.agent(baseUrl);
    superAdminAgent = request.agent(baseUrl);
    regularUserAgent = request.agent(baseUrl);
    participantAgent = request.agent(baseUrl);

    const rOwner = await ownerAgent.post('/api/v1/auth/register').send({
      name: 'Platform Owner',
      email: 'owner.ghost@meridian.local',
      password: 'OwnerPassword123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(rOwner.status, 201);
    ownerUser = rOwner.body.data.user;
    ownerAccessToken = rOwner.body.data.accessToken;
    assert.equal(ownerUser.role, 'owner');

    const rSuper = await superAdminAgent.post('/api/v1/auth/register').send({
      name: 'Super Admin',
      email: 'superadmin.ghost@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    superAdminUser = rSuper.body.data.user;

    const rHost = await regularUserAgent.post('/api/v1/auth/register').send({
      name: 'Normal Host',
      email: 'host.ghost@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    regularUser = rHost.body.data.user;

    const rPart = await participantAgent.post('/api/v1/auth/register').send({
      name: 'Meeting Attendee',
      email: 'attendee.ghost@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    participantUser = rPart.body.data.user;

    // Assign SUPER_ADMIN role via owner /admin API and re-login
    await ownerAgent.patch(`/api/v1/admin/users/${superAdminUser.id}/role`).send({
      adminRoleKey: 'super_admin',
    });
    const relogSuper = await superAdminAgent.post('/api/v1/auth/login').send({
      email: superAdminUser.email,
      password: 'Password123!',
    });
    assert.equal(relogSuper.status, 200);
    superAdminAccessToken = relogSuper.body.data.accessToken;

    // Neither regular USER nor SUPER_ADMIN can access /owner or activate Ghost Mode
    const userDenied = await regularUserAgent.get('/api/v1/owner/status');
    assert.equal(userDenied.status, 403);
    const superDenied = await superAdminAgent.post('/api/v1/owner/ghost/activate').send({
      password: 'Password123!',
    });
    assert.equal(superDenied.status, 403);
    assert.equal(superDenied.body.error.code, 'OWNER_REQUIRED');

    // Non-owner attempts recorded as privilege_escalation_attempt SecurityEvent
    const escEvt = await SecurityEvent.findOne({ eventType: 'privilege_escalation_attempt' });
    assert.ok(escEvt);

    // Owner cannot access overview before activating Ghost Mode session
    const unactivatedOverview = await ownerAgent.get('/api/v1/owner/overview');
    assert.equal(unactivatedOverview.status, 401);
    assert.equal(unactivatedOverview.body.error.code, 'GHOST_SESSION_REQUIRED');
  });

  it('activates, reauthenticates, lists, and revokes Owner Ghost Mode sessions + rejects unauthorized WebSockets', async () => {
    const wrongPw = await ownerAgent.post('/api/v1/owner/ghost/activate').send({
      password: 'WrongPassword!',
    });
    assert.equal(wrongPw.status, 401);

    const actRes = await ownerAgent.post('/api/v1/owner/ghost/activate').send({
      password: 'OwnerPassword123!',
      reason: 'E2E control center verification',
    });
    assert.equal(actRes.status, 201);
    ghostToken = actRes.body.data.ghostToken;
    assert.ok(ghostToken.startsWith('gh_'));

    const profile = await OwnerProfile.findOne({ userId: ownerUser.id });
    assert.ok(profile?.lastGhostActivatedAt);

    // Unauthorized WebSocket (SUPER_ADMIN without owner role) rejected + logs unauthorized_ws
    const superSocket = ioClient(baseUrl, {
      auth: { accessToken: superAdminAccessToken },
      transports: ['websocket'],
    });
    await new Promise((resolve) => superSocket.once('connect', resolve));
    const deniedWs = await new Promise((resolve) => {
      superSocket.emit('owner:radar_subscribe', { ghostToken }, resolve);
    });
    assert.equal(deniedWs.ok, false);
    assert.equal(deniedWs.code, 'UNAUTHORIZED_OWNER_SOCKET');
    superSocket.close();

    const wsEvt = await SecurityEvent.findOne({ eventType: 'unauthorized_ws' });
    assert.ok(wsEvt);

    // Authorized Owner socket WITH valid ghostToken subscribes cleanly
    const ownerSocket = ioClient(baseUrl, {
      auth: { accessToken: ownerAccessToken, ghostToken },
      transports: ['websocket'],
    });
    await new Promise((resolve) => ownerSocket.once('connect', resolve));
    const okWs = await new Promise((resolve) => {
      ownerSocket.emit('owner:radar_subscribe', { ghostToken }, resolve);
    });
    assert.equal(okWs.ok, true);
    ownerSocket.close();

    // Test overview data connected to real DB
    const ov = await ownerAgent
      .get('/api/v1/owner/overview')
      .set('X-Owner-Ghost-Token', ghostToken);
    assert.equal(ov.status, 200);
    assert.ok(ov.body.data.stats.totalUsers >= 4);
    assert.equal(ov.body.data.systemHealth.database, 'connected');
  });

  it('exercises full Owner Host Control Access across all 9 domains while preserving originalHostId', async () => {
    // Normal host creates & joins a live meeting with 2nd participant
    const createRes = await regularUserAgent.post('/api/v1/meetings').send({
      title: 'Live Production Call',
      type: 'instant',
      waitingRoomEnabled: false,
    });
    assert.equal(createRes.status, 201);
    const code = createRes.body.data.meeting.meetingCode;

    const hostJoin = await regularUserAgent
      .post(`/api/v1/meetings/${code}/join`)
      .send({ displayName: 'Normal Host' });
    assert.equal(hostJoin.status, 200);

    const pJoin = await participantAgent
      .post(`/api/v1/meetings/${code}/join`)
      .send({ displayName: 'Meeting Attendee' });
    assert.equal(pJoin.status, 200);
    const attendeeIdentity = pJoin.body.data.participant.participantIdentity;
    const attendeeToken = pJoin.body.data.meetingSessionToken;

    // Live Meeting Radar finds the active meeting
    const radar = await ownerAgent
      .get('/api/v1/owner/radar/meetings?status=active')
      .set('X-Owner-Ghost-Token', ghostToken);
    assert.equal(radar.status, 200);
    const found = radar.body.data.meetings.find((m) => m.meetingCode === code);
    assert.ok(found);
    assert.equal(found.participantCount, 2);
    assert.equal(found.originalHostId, regularUser.id);

    // Inspect meeting control detail
    const detail = await ownerAgent
      .get(`/api/v1/owner/meetings/${code}`)
      .set('X-Owner-Ghost-Token', ghostToken);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.data.meeting.originalHostId, regularUser.id);

    // B. AUDIO: Mute participant + Mute all & lock self-unmute
    const muteRes = await ownerAgent
      .post(`/api/v1/owner/meetings/${code}/actions`)
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ action: 'mute_all', payload: { restrictUnmute: true }, reason: 'Noisy room' });
    assert.equal(muteRes.status, 200);
    let pDoc = await MeetingParticipant.findOne({ participantIdentity: attendeeIdentity });
    assert.equal(pDoc.isMuted, true);
    assert.equal(pDoc.canSpeak, false);

    const reqUnmute = await ownerAgent
      .post(`/api/v1/owner/meetings/${code}/actions`)
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ action: 'request_participant_unmute', payload: { targetIdentity: attendeeIdentity } });
    assert.equal(reqUnmute.status, 200);

    // C. VIDEO: Disable participant video & restore video policy
    await ownerAgent
      .post(`/api/v1/owner/meetings/${code}/actions`)
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ action: 'disable_participant_video', payload: { targetIdentity: attendeeIdentity } });
    pDoc = await MeetingParticipant.findOne({ participantIdentity: attendeeIdentity });
    assert.equal(pDoc.canShareVideo, false);

    await ownerAgent
      .post(`/api/v1/owner/meetings/${code}/actions`)
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ action: 'update_video_policy', payload: { videoPolicy: { allowVideo: false } } });

    // D. SCREEN SHARE: Stop active screen share & set host_only
    await MeetingParticipant.updateOne({ participantIdentity: attendeeIdentity }, { $set: { isScreenSharing: true } });
    await Meeting.updateOne({ meetingCode: code }, { $set: { 'screenSharePolicy.activeSharerIdentity': attendeeIdentity } });
    const stopShare = await ownerAgent
      .post(`/api/v1/owner/meetings/${code}/actions`)
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ action: 'stop_active_screen_share', reason: 'Unapproved share' });
    assert.equal(stopShare.status, 200);
    const mtgAfterShare = await Meeting.findOne({ meetingCode: code });
    assert.equal(mtgAfterShare.screenSharePolicy.activeSharerIdentity, '');

    // E. CHAT: Restrict attendee chat -> blocks posting; also start intervention + delete chat message
    const chatSentBefore = await participantAgent
      .post(`/api/v1/meetings/${code}/chat`)
      .set('X-Meeting-Token', attendeeToken)
      .send({ clientMessageId: 'msg-11111', content: 'Inappropriate message test' });
    assert.equal(chatSentBefore.status, 201);
    const sentMsgId = chatSentBefore.body.data.message._id;

    await ownerAgent
      .post(`/api/v1/owner/meetings/${code}/actions`)
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({
        action: 'set_participant_permissions',
        payload: { targetIdentity: attendeeIdentity, canChat: false },
      });
    const chatBlocked = await participantAgent
      .post(`/api/v1/meetings/${code}/chat`)
      .set('X-Meeting-Token', attendeeToken)
      .send({ clientMessageId: 'msg-22222', content: 'Should fail' });
    assert.equal(chatBlocked.status, 403);
    assert.equal(chatBlocked.body.error.code, 'PARTICIPANT_CHAT_RESTRICTED');

    await ownerAgent
      .post(`/api/v1/owner/meetings/${code}/actions`)
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ action: 'start_intervention', reason: 'Moderate reported chat' });
    await ownerAgent
      .post(`/api/v1/owner/meetings/${code}/actions`)
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ action: 'delete_chat_message', payload: { messageId: sentMsgId }, reason: 'Abuse policy' });

    const chatHistoryAfterDel = await participantAgent
      .get(`/api/v1/meetings/${code}/chat`)
      .set('X-Meeting-Token', attendeeToken);
    assert.equal(chatHistoryAfterDel.body.data.messages.length, 0);

    // F. SECURITY & A. PARTICIPANTS: Disable public link, lock, remove & block -> then restore access
    await ownerAgent
      .post(`/api/v1/owner/meetings/${code}/actions`)
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ action: 'block_participant', payload: { targetIdentity: attendeeIdentity }, reason: 'Disruptive' });

    const blockedRejoin = await participantAgent
      .post(`/api/v1/meetings/${code}/join`)
      .send({ displayName: 'Blocked Retry' });
    assert.equal(blockedRejoin.status, 403);

    await ownerAgent
      .post(`/api/v1/owner/meetings/${code}/actions`)
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ action: 'restore_participant_access', payload: { targetIdentity: attendeeIdentity } });

    await ownerAgent
      .post(`/api/v1/owner/meetings/${code}/actions`)
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ action: 'disable_public_link', reason: 'Private call' });
    const pubBlocked = await participantAgent.get(`/api/v1/meetings/lookup/${code}`);
    assert.equal(pubBlocked.status, 403);
    assert.equal(pubBlocked.body.error.code, 'PUBLIC_LINKS_DISABLED');

    // H. RECORDING POLICY: Disable recording and verify host cannot start
    const recPolicyRes = await ownerAgent
      .post(`/api/v1/owner/meetings/${code}/actions`)
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ action: 'update_recording_policy', payload: { recordingPolicy: { mode: 'disabled' } } });
    assert.equal(recPolicyRes.status, 200);
    const recTry = await regularUserAgent
      .post(`/api/v1/meetings/${code}/recordings/start`)
      .send({ destination: 'google_drive', mode: 'video' });
    assert.equal(recTry.status, 403);
    assert.equal(recTry.body.error.code, 'RECORDING_DISABLED');

    // G. LIFECYCLE: Verify originalHostId remains regularUser BEFORE and AFTER intervention & suspend/resume/transfer
    await ownerAgent
      .post(`/api/v1/owner/meetings/${code}/actions`)
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ action: 'enable_public_link' });
    await ownerAgent
      .post(`/api/v1/owner/meetings/${code}/actions`)
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ action: 'suspend_meeting', reason: 'Review abuse report' });
    const suspJoin = await participantAgent.get(`/api/v1/meetings/lookup/${code}`);
    assert.equal(suspJoin.status, 403);
    assert.equal(suspJoin.body.error.code, 'MEETING_SUSPENDED');

    await ownerAgent
      .post(`/api/v1/owner/meetings/${code}/actions`)
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ action: 'resume_meeting' });

    const mtgCheck = await Meeting.findOne({ meetingCode: code });
    assert.equal(String(mtgCheck.hostId), String(regularUser.id));
    assert.equal(String(mtgCheck.originalHostId), String(regularUser.id));

    await ownerAgent
      .post(`/api/v1/owner/meetings/${code}/actions`)
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ action: 'terminate_meeting', reason: 'Session complete' });
    const mtgEnded = await Meeting.findOne({ meetingCode: code });
    assert.equal(mtgEnded.status, 'ended');

    const ivDoc = await MeetingAdministrativePermission.findOne({ meetingCode: code });
    assert.ok(ivDoc && ivDoc.actionsCount >= 8);
  });

  it('supports Account Support Center, Security Center cases, Emergency Controls with reauth, and append-only Audit Logs', async () => {
    // 1. Report abuse on a meeting -> SecurityEvent + reportedCount
    const createRes = await regularUserAgent.post('/api/v1/meetings').send({ title: 'Reportable Call', type: 'instant' });
    const rCode = createRes.body.data.meeting.meetingCode;
    const repRes = await participantAgent.post(`/api/v1/meetings/${rCode}/report`).send({
      category: 'harassment',
      details: 'Abusive chat messages reported',
    });
    assert.equal(repRes.status, 201);

    // 2. Account Support inspection (no secrets exposed) + Suspend / Restore + Notes
    const sup = await ownerAgent
      .get(`/api/v1/owner/users/${participantUser.id}/support`)
      .set('X-Owner-Ghost-Token', ghostToken);
    assert.equal(sup.status, 200);
    assert.equal(sup.body.data.user.passwordHash, undefined);

    const noteRes = await ownerAgent
      .post(`/api/v1/owner/users/${participantUser.id}/actions`)
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ action: 'add_support_note', payload: { note: 'Verified user outreach ticket #402' } });
    assert.equal(noteRes.status, 200, JSON.stringify(noteRes.body));
    const suspRes = await ownerAgent
      .post(`/api/v1/owner/users/${participantUser.id}/actions`)
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ action: 'suspend', reason: 'Compromised credential containment' });
    assert.equal(suspRes.status, 200, JSON.stringify(suspRes.body));
    const blockedMe = await participantAgent.get('/api/v1/auth/me');
    assert.equal(blockedMe.status, 403);
    assert.equal(blockedMe.body.error.code, 'ACCOUNT_SUSPENDED');

    await ownerAgent
      .post(`/api/v1/owner/users/${participantUser.id}/actions`)
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ action: 'restore', reason: 'Cleared by owner support' });

    // 3. Security Center event & case management
    const secRes = await ownerAgent
      .get('/api/v1/owner/security')
      .set('X-Owner-Ghost-Token', ghostToken);
    assert.equal(secRes.status, 200);
    assert.ok(secRes.body.data.events.some((e) => e.eventType === 'abuse_report'));

    const caseRes = await ownerAgent
      .post('/api/v1/owner/security/cases')
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ title: 'Abuse Case #1', severity: 'high', targetMeetingCode: rCode });
    assert.equal(caseRes.status, 201);
    const caseId = caseRes.body.data.investigation._id;
    const updCase = await ownerAgent
      .patch(`/api/v1/owner/security/cases/${caseId}`)
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ status: 'closed', note: 'Mitigated via meeting termination' });
    assert.equal(updCase.status, 200);
    assert.equal(updCase.body.data.investigation.status, 'closed');

    // 4. Emergency Controls: stale step-up rejected -> reauth -> maintenance mode blocks non-owner -> restore
    await OwnerGhostSession.updateOne(
      { ownerUserId: ownerUser.id, status: 'active' },
      { $set: { lastVerifiedAuthAt: new Date(Date.now() - 60 * 60_000) } }
    );
    const staleDenied = await ownerAgent
      .post('/api/v1/owner/emergency/execute')
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ operationType: 'maintenance_mode', enabled: true, reason: 'Emergency maintenance' });
    assert.equal(staleDenied.status, 401);
    assert.equal(staleDenied.body.error.code, 'OWNER_REAUTH_REQUIRED');

    const reauthRes = await ownerAgent
      .post('/api/v1/owner/ghost/reauth')
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ password: 'OwnerPassword123!' });
    assert.equal(reauthRes.status, 200);

    const maintOn = await ownerAgent
      .post('/api/v1/owner/emergency/execute')
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ operationType: 'maintenance_mode', enabled: true, reason: 'Deploy emergency patch' });
    assert.equal(maintOn.status, 200);

    // Non-owner hits 503 MAINTENANCE_MODE while Owner /owner stays active
    const userMaint = await regularUserAgent.post('/api/v1/meetings').send({ title: 'Blocked' });
    assert.equal(userMaint.status, 503);
    assert.equal(userMaint.body.error.code, 'MAINTENANCE_MODE');

    const restorePlat = await ownerAgent
      .post('/api/v1/owner/emergency/execute')
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ operationType: 'restore_platform', reason: 'Patch completed safely' });
    assert.equal(restorePlat.status, 200);

    const opLog = await EmergencyOperation.findOne({ operationType: 'maintenance_mode' });
    assert.ok(opLog);

    // 5. Append-only AuditLog rejects updates & deletes + Revoke Ghost session works
    await assert.rejects(
      () => AdminAuditLog.deleteOne({ action: 'owner.ghost_activated' }),
      /append-only/i
    );
    await assert.rejects(
      () => AdminAuditLog.updateOne({ action: 'owner.ghost_activated' }, { $set: { reason: 'tampered' } }),
      /append-only/i
    );

    const deact = await ownerAgent
      .post('/api/v1/owner/ghost/deactivate')
      .set('X-Owner-Ghost-Token', ghostToken)
      .send({ reason: 'Acceptance tests complete' });
    assert.equal(deact.status, 200);

    const postDeact = await ownerAgent
      .get('/api/v1/owner/overview')
      .set('X-Owner-Ghost-Token', ghostToken);
    assert.equal(postDeact.status, 401);
  });
});
