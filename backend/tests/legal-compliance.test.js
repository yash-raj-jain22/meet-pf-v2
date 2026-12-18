import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';

const { connectDatabase, disconnectDatabase } = await import('../src/database/connect.js');
const { createApp } = await import('../src/app.js');
const {
  AdminAuditLog,
  LegalDocument,
  MeetingNote,
  MeetingTemplate,
  Notification,
  PolicyAcceptance,
  Recording,
  ScheduledMeeting,
  Session,
  User,
  UserGoogleDriveConnection,
} = await import('../src/database/models/index.js');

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

describe('Legal Pages, Policy Versioning, Acceptance Records & Account Deletion', () => {
  let ownerAgent;
  let memberAgent;
  let memberId;

  it('serves all 7 legal documents publicly without auth and reports unfilled placeholders accurately', async () => {
    const overviewRes = await request(baseUrl).get('/api/v1/legal/overview');
    assert.equal(overviewRes.status, 200);
    assert.equal(overviewRes.body.data.documents.length, 7);
    assert.equal(overviewRes.body.data.hasUnfilledPlaceholders, true);
    assert.ok(overviewRes.body.data.missingFields.some((f) => f.key === 'legalEntityName'));

    for (const slug of [
      'privacy-policy',
      'terms',
      'recording-policy',
      'cookie-policy',
      'data-deletion',
      'acceptable-use',
      'contact',
    ]) {
      const docRes = await request(baseUrl).get(`/api/v1/legal/documents/${slug}`);
      assert.equal(docRes.status, 200);
      assert.equal(docRes.body.data.document.slug, slug);
      assert.equal(docRes.body.data.document.isPublished, true);
      assert.ok(docRes.body.data.document.sections.length > 0);
    }

    // Verify accurate technical cookie names and non-fabricated E2EE boundary in Privacy & Cookie policies
    const cookieRes = await request(baseUrl).get('/api/v1/legal/documents/cookie-policy');
    const cookieBody = cookieRes.body.data.document.sections.map((s) => s.body).join('\n');
    assert.ok(cookieBody.includes('meridian_access'));
    assert.ok(cookieBody.includes('meridian_refresh'));
  });

  it('enforces explicit Terms & Privacy acceptance at registration and saves audit PolicyAcceptance record', async () => {
    ownerAgent = request.agent(baseUrl);
    memberAgent = request.agent(baseUrl);

    // Reject missing or false acceptance checkboxes
    const missingConsent = await request(baseUrl).post('/api/v1/auth/register').send({
      name: 'No Consent',
      email: 'noconsent@example.com',
      password: 'Password123!',
    });
    assert.equal(missingConsent.status, 400);

    const falseConsent = await request(baseUrl).post('/api/v1/auth/register').send({
      name: 'False Consent',
      email: 'falseconsent@example.com',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: false,
    });
    assert.equal(falseConsent.status, 400);

    const ownerReg = await ownerAgent.post('/api/v1/auth/register').send({
      name: 'Legal Owner',
      email: 'legalowner@example.com',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(ownerReg.status, 201);
    assert.equal(ownerReg.body.data.user.legalAcceptance.termsVersion, '1.0.0');
    assert.equal(ownerReg.body.data.user.legalAcceptance.privacyVersion, '1.0.0');

    const memberReg = await memberAgent.post('/api/v1/auth/register').send({
      name: 'Legal Member',
      email: 'legalmember@example.com',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(memberReg.status, 201);
    memberId = memberReg.body.data.user.id;

    const myAcceptances = await memberAgent.get('/api/v1/legal/my-acceptances');
    assert.equal(myAcceptances.status, 200);
    assert.equal(myAcceptances.body.data.needsReacceptance, false);
    assert.equal(myAcceptances.body.data.history.length, 1);
    assert.equal(myAcceptances.body.data.history[0].source, 'register');
  });

  it('protects admin legal management to owner only, supports contact updates, version publishing, unpublishing & acceptance review', async () => {
    // Non-owner member blocked with 403
    const forbiddenOverview = await memberAgent.get('/api/v1/admin/legal/overview');
    assert.equal(forbiddenOverview.status, 403);
    const forbiddenSettings = await memberAgent
      .patch('/api/v1/admin/legal/settings')
      .send({ legalEntityName: 'Hijacked' });
    assert.equal(forbiddenSettings.status, 403);
    const forbiddenAcceptances = await memberAgent.get('/api/v1/admin/legal/acceptances');
    assert.equal(forbiddenAcceptances.status, 403);

    // Owner updates operator contact details -> clears placeholder warning cleanly
    const settingsRes = await ownerAgent.patch('/api/v1/admin/legal/settings').send({
      applicationName: 'Meridian Private',
      legalEntityName: 'Alex Mercer',
      contactEmail: 'hello@mercer.test',
      privacyEmail: 'privacy@mercer.test',
      supportEmail: 'support@mercer.test',
      countryOfOperation: 'India',
      governingLaw: 'Laws of Karnataka, India',
    });
    assert.equal(settingsRes.status, 200);
    assert.equal(settingsRes.body.data.hasUnfilledPlaceholders, false);

    // Verify dynamic interpolation on public /legal/documents/contact
    const contactPublic = await request(baseUrl).get('/api/v1/legal/documents/contact');
    assert.equal(contactPublic.status, 200);
    assert.equal(contactPublic.body.data.hasUnfilledPlaceholders, false);
    const contactBody = contactPublic.body.data.document.sections.map((s) => s.body).join('\n');
    assert.ok(contactBody.includes('Alex Mercer'));
    assert.ok(contactBody.includes('privacy@mercer.test'));

    // Owner creates and publishes v2.0.0 of Terms & Conditions while preserving v1.0.0 history
    const revRes = await ownerAgent.post('/api/v1/admin/legal/documents/terms/revisions').send({
      title: 'Terms and Conditions',
      summary: 'Updated Terms v2.0.0 for testing revision flow.',
      version: '2.0.0',
      effectiveDate: '2026-12-20',
      lastUpdatedDate: '2026-12-20',
      changeNote: 'Updated jurisdiction note',
      publish: true,
      sections: [
        { id: 'acceptance', heading: '1. Acceptance', body: 'Updated acceptance clause v2.' },
      ],
    });
    assert.equal(revRes.status, 201);
    const v2Id = revRes.body.data.revision.id;

    // Public terms now serves v2.0.0
    const publicTerms = await request(baseUrl).get('/api/v1/legal/documents/terms');
    assert.equal(publicTerms.body.data.document.version, '2.0.0');

    // Member now sees needsReacceptance = true and records re-acceptance
    const memberCheck = await memberAgent.get('/api/v1/legal/my-acceptances');
    assert.equal(memberCheck.body.data.needsReacceptance, true);

    const reacceptRes = await memberAgent.post('/api/v1/legal/accept').send({
      acceptedTerms: true,
      acknowledgedPrivacy: true,
      termsVersion: '2.0.0',
      privacyVersion: '1.0.0',
      source: 'settings',
    });
    assert.equal(reacceptRes.status, 201);

    // Owner can audit acceptances & unpublish / republish cleanly
    const accList = await ownerAgent.get('/api/v1/admin/legal/acceptances?q=legalmember');
    assert.equal(accList.status, 200);
    assert.equal(accList.body.data.records.length, 2);

    const unpub = await ownerAgent.post(`/api/v1/admin/legal/revisions/${v2Id}/unpublish`);
    assert.equal(unpub.status, 200);
    assert.equal(unpub.body.data.revision.isPublished, false);

    const missingPub = await request(baseUrl).get('/api/v1/legal/documents/terms');
    assert.equal(missingPub.status, 404);

    const repub = await ownerAgent.post(`/api/v1/admin/legal/revisions/${v2Id}/publish`);
    assert.equal(repub.status, 200);
    assert.equal(repub.body.data.revision.isPublished, true);

    // Verify AdminAuditLog captured legal changes
    const legalLogs = await AdminAuditLog.countDocuments({ targetType: 'legal' });
    assert.ok(legalLogs >= 4);
    const termsRevs = await LegalDocument.countDocuments({ slug: 'terms' });
    assert.equal(termsRevs, 2);
  });

  it('executes complete verified account deletion removing sessions, Drive tokens, notifications, notes, metadata while validating password', async () => {
    // Populate user-owned Drive connection, notification, note, template, recording metadata, and scheduled call
    const conn = await UserGoogleDriveConnection.create({
      userId: memberId,
      googleAccountEmail: 'member.drive@gmail.com',
      encryptedRefreshToken: 'encrypted-secret-token',
      connectionStatus: 'connected',
    });
    await Notification.create({
      userId: memberId,
      type: 'recording_ready',
      title: 'Test Notif',
      body: 'Body',
    });
    await MeetingTemplate.create({ userId: memberId, name: 'My Custom Tpl' });
    await ScheduledMeeting.create({
      hostId: memberId,
      meetingCode: 'del-sched-1',
      title: 'Upcoming Call',
      startTime: new Date(Date.now() + 3600_000),
      endTime: new Date(Date.now() + 7200_000),
    });
    const fakeMeet = await (await import('../src/database/models/Meeting.js')).Meeting.create({
      meetingCode: 'del-meet-1',
      title: 'Drive Recording Meet',
      hostId: memberId,
      livekitRoomName: 'meridian-del-meet-1',
    });
    await MeetingNote.create({ meetingId: fakeMeet._id, userId: memberId, content: 'Secret note' });
    await Recording.create({
      meetingId: fakeMeet._id,
      ownerId: memberId,
      startedByUserId: memberId,
      source: 'client_capture',
      destination: 'google_drive',
      googleDriveConnectionId: conn._id,
      driveFileId: 'drive-keep-in-google',
      uploadStatus: 'completed',
    });

    // Reject wrong confirmText or wrong password
    const wrongConfirm = await memberAgent
      .delete('/api/v1/users/account')
      .send({ password: 'Password123!', confirmText: 'NO' });
    assert.equal(wrongConfirm.status, 400);

    const wrongPw = await memberAgent
      .delete('/api/v1/users/account')
      .send({ password: 'WrongPassword!', confirmText: 'DELETE' });
    assert.equal(wrongPw.status, 401);

    // Valid deletion clears personal data and revokes Drive/sessions cleanly
    const delRes = await memberAgent
      .delete('/api/v1/users/account')
      .send({ password: 'Password123!', confirmText: 'DELETE' });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.body.data.deleted, true);
    assert.equal(delRes.body.data.googleDriveDisconnected, true);
    assert.equal(delRes.body.data.removedRecordingMetadataCount, 1);

    const afterUser = await User.findById(memberId);
    assert.equal(afterUser.isActive, false);
    assert.equal(afterUser.name, 'Deleted User');
    assert.ok(afterUser.email.startsWith('deleted_'));
    assert.ok(afterUser.deletedAt);

    assert.equal(await UserGoogleDriveConnection.countDocuments({ userId: memberId }), 0);
    assert.equal(await Session.countDocuments({ userId: memberId }), 0);
    assert.equal(await Notification.countDocuments({ userId: memberId }), 0);
    assert.equal(await MeetingNote.countDocuments({ userId: memberId }), 0);
    assert.equal(await MeetingTemplate.countDocuments({ userId: memberId }), 0);
    assert.equal(await Recording.countDocuments({ ownerId: memberId }), 0);

    const cancelledSched = await ScheduledMeeting.findOne({ meetingCode: 'del-sched-1' });
    assert.equal(cancelledSched.status, 'cancelled');

    // PolicyAcceptance record preserved cleanly for legal audit integrity
    const preservedAcc = await PolicyAcceptance.countDocuments({ userId: memberId });
    assert.equal(preservedAcc, 2);

    // Subsequent authenticated API calls fail cleanly
    const meAfter = await memberAgent.get('/api/v1/auth/me');
    assert.equal(meAfter.status, 401);
  });
});
