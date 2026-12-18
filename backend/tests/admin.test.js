import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';

const { connectDatabase, disconnectDatabase } = await import('../src/database/connect.js');
const { createApp } = await import('../src/app.js');

let mongod;
let httpServer;
let baseUrl;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await connectDatabase(mongod.getUri());
  const app = createApp();
  httpServer = http.createServer(app);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
  if (httpServer) {
    httpServer.closeAllConnections?.();
    await new Promise((resolve) => httpServer.close(resolve));
  }
  await disconnectDatabase();
  if (mongod) await mongod.stop();
});

describe('Phase 3: Owner-Only Admin Panel & Security', () => {
  let ownerAgent;
  let memberAgent;
  let memberId;
  let meetingId;

  it('registers first owner and second member, and blocks non-owner / unauthenticated access to admin APIs', async () => {
    ownerAgent = request.agent(baseUrl);
    memberAgent = request.agent(baseUrl);

    const ownerReg = await ownerAgent.post('/api/v1/auth/register').send({
      name: 'App Owner',
      email: 'owner@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(ownerReg.status, 201);
    assert.equal(ownerReg.body.data.user.role, 'owner');

    const memberReg = await memberAgent.post('/api/v1/auth/register').send({
      name: 'Regular Member',
      email: 'member@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(memberReg.status, 201);
    assert.equal(memberReg.body.data.user.role, 'member');
    memberId = memberReg.body.data.user.id;

    // Unauthenticated blocked
    const anonRes = await request(baseUrl).get('/api/v1/admin/overview');
    assert.equal(anonRes.status, 401);

    // Non-owner blocked with 403
    const memberRes = await memberAgent.get('/api/v1/admin/overview');
    assert.equal(memberRes.status, 403);
    assert.equal(memberRes.body.error.code, 'OWNER_REQUIRED');

    // Member cannot self-escalate role via profile update
    await memberAgent.patch('/api/v1/users/profile').send({ name: 'Sneaky', role: 'owner' });
    const meRes = await memberAgent.get('/api/v1/auth/me');
    assert.equal(meRes.body.data.user.role, 'member');
  });

  it('returns real overview metrics, user list without secrets, meeting management, and system health to owner', async () => {
    const { Recording } = await import('../src/database/models/index.js');
    const createRes = await ownerAgent.post('/api/v1/meetings').send({ title: 'Admin Tracked Call' });
    assert.equal(createRes.status, 201);
    meetingId = createRes.body.data.meeting.id;

    // Seed a failed Google Drive recording owned by member to verify Drive privacy & overview/health metrics
    const driveRec = await Recording.create({
      meetingId,
      startedByUserId: memberId,
      title: 'Private Member Drive Recording',
      source: 'client_capture',
      destination: 'google_drive',
      driveFileId: 'secret-drive-file-id-123',
      driveWebViewLink: 'https://drive.google.com/file/d/secret-drive-file-id-123/view',
      driveAccountEmail: 'member-private@gmail.com',
      status: 'failed',
      processingStatus: 'ready',
      uploadStatus: 'failed',
      uploadError: 'Drive quota exceeded',
      sizeBytes: 2048000,
    });

    const overviewRes = await ownerAgent.get('/api/v1/admin/overview');
    assert.equal(overviewRes.status, 200);
    assert.equal(overviewRes.body.data.stats.totalUsers, 2);
    assert.equal(overviewRes.body.data.stats.totalMeetings, 1);
    assert.equal(overviewRes.body.data.stats.failedRecordingUploads, 1);
    assert.equal(overviewRes.body.data.stats.driveStats.failedUploadsCount, 1);
    assert.ok(overviewRes.body.data.recentErrors.length >= 1);

    const usersRes = await ownerAgent.get('/api/v1/admin/users?q=member');
    assert.equal(usersRes.status, 200);
    assert.equal(usersRes.body.data.users.length, 1);
    assert.equal(usersRes.body.data.users[0].passwordHash, undefined);

    const detailRes = await ownerAgent.get(`/api/v1/admin/users/${memberId}`);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.data.storageSummary.recordingsCount, 1);
    assert.equal(detailRes.body.data.storageSummary.recordingsBytes, 2048000);
    assert.equal(detailRes.body.data.user.integrations, undefined);

    const meetingsRes = await ownerAgent.get('/api/v1/admin/meetings');
    assert.equal(meetingsRes.status, 200);
    assert.equal(meetingsRes.body.data.meetings.length, 1);

    // Admin recordings overview shows Drive upload failure but MUST NOT leak Drive IDs, URLs, emails, or delete user Drive files
    const recsRes = await ownerAgent.get('/api/v1/admin/recordings');
    assert.equal(recsRes.status, 200);
    const listedRec = recsRes.body.data.recordings.find((r) => r.id === String(driveRec._id));
    assert.equal(listedRec.destination, 'google_drive');
    assert.equal(listedRec.canAdminDelete, false);
    assert.equal(listedRec.uploadStatus, 'failed');
    assert.equal(listedRec.driveFileId, undefined);
    assert.equal(listedRec.driveWebViewLink, undefined);
    assert.equal(listedRec.driveAccountEmail, undefined);

    const drivePlayAttempt = await ownerAgent.get(`/api/v1/admin/recordings/${driveRec._id}/download`);
    assert.equal(drivePlayAttempt.status, 403);

    const driveDeleteAttempt = await ownerAgent.delete(`/api/v1/admin/recordings/${driveRec._id}`);
    assert.equal(driveDeleteAttempt.status, 403);
    assert.equal(driveDeleteAttempt.body.error.code, 'ADMIN_DRIVE_FORBIDDEN');

    const healthRes = await ownerAgent.get('/api/v1/admin/health');
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.body.data.mongodb.status, 'connected');
    assert.ok(Array.isArray(healthRes.body.data.services));
    assert.equal(healthRes.body.data.recordingProcessing.state, 'degraded');
    assert.equal(healthRes.body.data.recordingProcessing.failedUploads, 1);
  });

  it('allows owner to deactivate user, revoke sessions, delete meeting, and records AdminAuditLog', async () => {
    // Deactivate member
    const deactRes = await ownerAgent
      .patch(`/api/v1/admin/users/${memberId}/status`)
      .send({ isActive: false });
    assert.equal(deactRes.status, 200);
    assert.equal(deactRes.body.data.user.isActive, false);

    // Deactivated member loses access immediately
    const memberCheck = await memberAgent.get('/api/v1/auth/me');
    assert.equal(memberCheck.status, 401);

    // Owner cannot deactivate themselves
    const ownerMe = await ownerAgent.get('/api/v1/auth/me');
    const selfDeact = await ownerAgent
      .patch(`/api/v1/admin/users/${ownerMe.body.data.user.id}/status`)
      .send({ isActive: false });
    assert.equal(selfDeact.status, 400);

    // Reactivate & revoke sessions
    await ownerAgent.patch(`/api/v1/admin/users/${memberId}/status`).send({ isActive: true });
    const revokeRes = await ownerAgent.post(`/api/v1/admin/users/${memberId}/revoke-sessions`);
    assert.equal(revokeRes.status, 200);

    // Delete meeting
    const delRes = await ownerAgent.delete(`/api/v1/admin/meetings/${meetingId}`);
    assert.equal(delRes.status, 200);

    // Check audit logs recorded actions
    const healthRes = await ownerAgent.get('/api/v1/admin/health');
    const actions = healthRes.body.data.adminAuditLogs.map((l) => l.action);
    assert.ok(actions.includes('user.deactivated'));
    assert.ok(actions.includes('user.activated'));
    assert.ok(actions.includes('user.sessions_revoked'));
    assert.ok(actions.includes('meeting.deleted'));
  });
});
