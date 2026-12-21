import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.LIVEKIT_URL = 'wss://test-upgrade.livekit.cloud';
process.env.LIVEKIT_API_KEY = 'devkeyupgrade123';
process.env.LIVEKIT_API_SECRET = 'secretupgrade123456789012345678901234';
process.env.BREVO_API_KEY = 'xkeysib-test-upgrade-key';
process.env.BREVO_SENDER_EMAIL = 'noreply@meridian.local';

const { connectDatabase, disconnectDatabase } = await import('../src/database/connect.js');
const { createApp } = await import('../src/app.js');
const { initSocketServer } = await import('../src/socket/index.js');
const {
  AdminAuditLog,
  AIUsageLog,
  EmailLog,
  MeetingParticipant,
  NewsletterSubscriber,
  Notification,
  RateLimitEvent,
  Recording,
  SupportAccessSession,
  Transcript,
  UserStorageConnection,
} = await import('../src/database/models/index.js');
const { BrevoProvider } = await import('../src/services/email/brevoProvider.js');
const { GmailApiProvider } = await import('../src/services/email/gmailApiProvider.js');
const { sendEmail } = await import('../src/services/emailService.js');
const { setAiProviderTestOverrides } = await import('../src/services/aiSummaryService.js');
const { setCloudinaryTestOverrides } = await import('../src/services/cloudinaryService.js');
const { setLiveKitTestHandlers } = await import('../src/services/livekitService.js');
const { setOneDriveTestHandlers } = await import('../src/services/storage/oneDriveProvider.js');
const { setDropboxTestHandlers } = await import('../src/services/storage/dropboxProvider.js');
const { runRecordingRetentionSweep } = await import('../src/services/storage/storageService.js');
const { consumeRateLimit } = await import('../src/services/rateLimitService.js');
const { processSingleJob } = await import('../src/workers/jobRunner.js');

const origGmailSend = GmailApiProvider.send;
const origGmailVerify = GmailApiProvider.verifyConnection;
const origFetchGlobal = globalThis.fetch;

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
  globalThis.fetch = origFetchGlobal;
  GmailApiProvider.send = origGmailSend;
  GmailApiProvider.verifyConnection = origGmailVerify;
  setAiProviderTestOverrides(null);
  setCloudinaryTestOverrides(null);
  setLiveKitTestHandlers(null);
  setOneDriveTestHandlers(null);
  setDropboxTestHandlers(null);
  ioServer?.close();
  if (httpServer) {
    httpServer.closeAllConnections?.();
    await new Promise((resolve) => httpServer.close(resolve));
  }
  await disconnectDatabase();
  if (mongod) await mongod.stop();
});

describe('Upgrade Master Suite: Email, Newsletter, RBAC, Support, AI, Multi-Cloud, Avatars & Rate Limits', () => {
  let ownerAgent;
  let memberAgent;
  let thirdAgent;
  let ownerUser;
  let memberUser;
  let thirdUser;

  it('registers owner & regular users WITHOUT auto-subscribing anyone to newsletter', async () => {
    ownerAgent = request.agent(baseUrl);
    memberAgent = request.agent(baseUrl);
    thirdAgent = request.agent(baseUrl);

    const r1 = await ownerAgent.post('/api/v1/auth/register').send({
      name: 'Owner Account',
      email: 'owner.upgrade@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(r1.status, 201);
    ownerUser = r1.body.data.user;
    assert.equal(ownerUser.role, 'owner');
    assert.ok(Array.isArray(ownerUser.permissions));

    const r2 = await memberAgent.post('/api/v1/auth/register').send({
      name: 'Staff Member',
      email: 'staff.upgrade@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(r2.status, 201);
    memberUser = r2.body.data.user;
    assert.equal(memberUser.role, 'member');

    const r3 = await thirdAgent.post('/api/v1/auth/register').send({
      name: 'Second Cloud User',
      email: 'userb.upgrade@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(r3.status, 201);
    thirdUser = r3.body.data.user;

    // Verify zero automatic newsletter subscriptions occurred during account registration
    const subCount = await NewsletterSubscriber.countDocuments();
    assert.equal(subCount, 0);
  });

  it('manages Brevo REST API + Gmail API config (encrypted), routing, transient fallback vs permanent stop, idempotency, templates XSS & campaigns', async () => {
    const dispatches = [];
    let brevoBehavior = 'ok';
    let gmailBehavior = 'ok';

    globalThis.fetch = async (url, init = {}) => {
      const urlStr = String(url);
      if (urlStr === 'https://api.brevo.com/v3/account') {
        return new Response(JSON.stringify({ email: 'hello@meridian.local' }), { status: 200 });
      }
      if (urlStr === 'https://api.brevo.com/v3/senders') {
        return new Response(
          JSON.stringify({ senders: [{ id: 1, name: 'Meridian', email: 'hello@meridian.local', active: true }] }),
          { status: 200 }
        );
      }
      if (urlStr === 'https://api.brevo.com/v3/smtp/email') {
        if (brevoBehavior === 'transient_fail') {
          return new Response(JSON.stringify({ message: 'Upstream 503 overloaded' }), { status: 503 });
        }
        if (brevoBehavior === 'permanent_fail') {
          return new Response(JSON.stringify({ message: 'Invalid API key (401)' }), { status: 401 });
        }
        const parsed = init.body ? JSON.parse(init.body) : {};
        dispatches.push({ via: 'brevo', headers: init.headers, body: parsed });
        return new Response(JSON.stringify({ messageId: `<brevo-${dispatches.length}@api>` }), { status: 201 });
      }
      return origFetchGlobal(url, init);
    };

    GmailApiProvider.verifyConnection = async (cfg) => ({
      provider: 'gmail_api',
      mode: 'rest_api',
      configured: Boolean(cfg?.gmail?.oauthRefreshToken),
      enabled: Boolean(cfg?.gmail?.enabled),
      reachable: true,
      status: 'connected',
      senderEmail: cfg?.gmail?.userEmail || 'alerts@gmail.com',
    });

    GmailApiProvider.send = async (cfg, opts) => {
      if (
        (opts.isBulkCampaign || opts.category === 'newsletter' || opts.category === 'app_update') &&
        !cfg.gmail.allowBulkNewsletter
      ) {
        throw Object.assign(
          new Error('Gmail API is restricted from bulk newsletter/marketing campaign sending by policy.'),
          { status: 403, responseCode: 554 }
        );
      }
      if (gmailBehavior === 'fail') {
        throw Object.assign(new Error('401 Invalid Gmail credentials'), { status: 401, responseCode: 535 });
      }
      dispatches.push({ via: 'gmail_api', opts });
      return {
        provider: 'gmail_api',
        messageId: `gmail-${dispatches.length}`,
        accepted: Array.isArray(opts.to) ? opts.to : [opts.to],
        rejected: [],
        status: 'accepted',
        providerResponse: '200 Gmail REST API v1',
        from: opts.senderEmail,
      };
    };

    const saveCfgRes = await ownerAgent.patch('/api/v1/admin/email/config').send({
      primaryProvider: 'brevo',
      fallbackProvider: 'gmail_api',
      senderName: 'Meridian Private',
      senderEmail: 'hello@meridian.local',
      routing: {
        transactional: 'primary',
        newsletter: 'brevo',
        meeting_reminder: 'gmail_api',
        security: 'primary',
        app_update: 'brevo',
      },
      brevo: {
        enabled: true,
        apiKey: 'xkeysib-super-secret-brevo-key',
        senderEmail: 'hello@meridian.local',
      },
      gmail: {
        enabled: true,
        userEmail: 'alerts@gmail.com',
        oauthClientId: 'gmail-client-id',
        oauthClientSecret: 'gmail-client-secret-test',
        oauthRefreshToken: 'super-secret-gmail-refresh-token',
        allowBulkNewsletter: false,
      },
    });
    assert.equal(saveCfgRes.status, 200);
    const bodyText = JSON.stringify(saveCfgRes.body);
    assert.equal(bodyText.includes('xkeysib-super-secret-brevo-key'), false);
    assert.equal(bodyText.includes('super-secret-gmail-refresh-token'), false);
    assert.equal(saveCfgRes.body.data.config.brevo.hasApiKey, true);
    assert.equal(saveCfgRes.body.data.config.gmail.hasOauthRefreshToken, true);

    // 1. Category routing to Gmail API for meeting_reminder
    const remRes = await sendEmail({
      to: 'recipient1@example.com',
      subject: 'Reminder via Gmail API',
      html: '<p>Meeting in 1 hour</p>',
      category: 'meeting_reminder',
    });
    assert.equal(remRes.provider, 'gmail_api');
    assert.equal(remRes.fallbackUsed, false);

    // 2. Transient 503 on Brevo triggers Gmail API fallback cleanly
    brevoBehavior = 'transient_fail';
    const fallbackRes = await sendEmail({
      to: 'recipient2@example.com',
      subject: 'Transient Fallback Test',
      html: '<p>Hello</p>',
      category: 'transactional',
      idempotencyKey: 'upgrade-idem-1',
    });
    assert.equal(fallbackRes.provider, 'gmail_api');
    assert.equal(fallbackRes.fallbackUsed, true);

    // 3. Duplicate idempotencyKey does NOT resend
    const dedupRes = await sendEmail({
      to: 'recipient2@example.com',
      subject: 'Transient Fallback Test',
      html: '<p>Hello</p>',
      category: 'transactional',
      idempotencyKey: 'upgrade-idem-1',
    });
    assert.equal(dedupRes.duplicate, true);
    assert.equal(dispatches.length, 2);

    // 4. Permanent 401 auth error on Brevo MUST NOT blindly fail over across fallback
    brevoBehavior = 'permanent_fail';
    await assert.rejects(
      () =>
        sendEmail({
          to: 'recipient3@example.com',
          subject: 'Permanent Error Test',
          html: '<p>Fail</p>',
          category: 'transactional',
        }),
      /401/
    );
    assert.equal(dispatches.length, 2);

    brevoBehavior = 'ok';

    // 5. Gmail API bulk marketing block for newsletter campaigns
    await ownerAgent.patch('/api/v1/admin/email/config').send({
      routing: { app_update: 'gmail_api' },
    });
    await assert.rejects(
      () =>
        sendEmail({
          to: 'bulk@example.com',
          subject: 'Campaign via Gmail',
          html: '<p>Update</p>',
          category: 'app_update',
          isBulkCampaign: true,
        }),
      /restricted from bulk/
    );
    await ownerAgent.patch('/api/v1/admin/email/config').send({
      routing: { app_update: 'brevo', newsletter: 'brevo' },
    });

    // 6. Template edit sanitizes XSS, previews, restores default cleanly
    const tplEdit = await ownerAgent.patch('/api/v1/admin/email/templates/welcome').send({
      subject: 'Hello {{userName}}',
      htmlBody:
        '<p onclick="alert(1)">Welcome {{userName}}</p><script>evil()</script><a href="javascript:alert(2)">Bad</a>',
    });
    assert.equal(tplEdit.status, 200);
    assert.equal(tplEdit.body.data.template.htmlBody.includes('<script'), false);
    assert.equal(tplEdit.body.data.template.htmlBody.includes('onclick='), false);
    assert.equal(tplEdit.body.data.template.htmlBody.includes('#blocked:'), true);

    const previewRes = await ownerAgent.post('/api/v1/admin/email/templates/welcome/preview').send({
      variables: { userName: '<Bob>' },
    });
    assert.equal(previewRes.status, 200);
    assert.ok(previewRes.body.data.html.includes('&lt;Bob&gt;'));
    assert.ok(previewRes.body.data.subject.includes('<Bob>'));

    const restoreRes = await ownerAgent.post('/api/v1/admin/email/templates/welcome/restore');
    assert.equal(restoreRes.status, 200);

    // 7. Brevo REST API v3 payload + attachment dispatch + verify
    dispatches.length = 0;
    const apiSend = await sendEmail({
      to: 'restapi@example.com',
      subject: 'HTTPS API v3 Check',
      html: '<p>Hello via REST v3</p>',
      category: 'transactional',
      attachments: [{ filename: 'invite.ics', content: 'BEGIN:VCALENDAR\nEND:VCALENDAR' }],
    });
    assert.equal(apiSend.provider, 'brevo');
    assert.equal(apiSend.status, 'accepted');
    assert.equal(dispatches[0].via, 'brevo');
    assert.equal(dispatches[0].headers['api-key'], 'xkeysib-super-secret-brevo-key');
    assert.equal(dispatches[0].body.attachment[0].name, 'invite.ics');

    const verifyRes = await ownerAgent.post('/api/v1/admin/email/verify');
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.body.data.status.brevo.mode, 'rest_api');
    assert.equal(verifyRes.body.data.status.brevo.reachable, true);

    // Verify real email dashboard logs
    const emailDash = await ownerAgent.get('/api/v1/admin/email/overview?days=30');
    assert.equal(emailDash.status, 200);
    assert.ok((await EmailLog.countDocuments()) >= 3);
  });

  it('enforces explicit newsletter consent, double opt-in verify, preference updates, unsubscribe & campaign suppression', async () => {
    const sent = [];
    globalThis.fetch = async (url, init = {}) => {
      const urlStr = String(url);
      if (urlStr === 'https://api.brevo.com/v3/smtp/email') {
        const parsed = init.body ? JSON.parse(init.body) : {};
        sent.push({ to: parsed.to?.map((t) => t.email).join(','), subject: parsed.subject });
        return new Response(JSON.stringify({ messageId: `<news-${sent.length}@api>` }), { status: 201 });
      }
      return origFetchGlobal(url, init);
    };
    await ownerAgent.patch('/api/v1/admin/email/queue').send({ batchDelayMs: 0 });

    // Without consent=true rejected
    const noConsent = await request(baseUrl).post('/api/v1/newsletter/subscribe').send({
      email: 'reader1@example.com',
      name: 'Reader One',
      consent: false,
    });
    assert.equal(noConsent.status, 400);
    assert.equal(noConsent.body.error.code, 'CONSENT_REQUIRED');

    // Double opt-in request
    const subRes = await request(baseUrl).post('/api/v1/newsletter/subscribe').send({
      email: 'reader1@example.com',
      name: 'Reader One',
      consent: true,
    });
    assert.equal(subRes.status, 201);
    assert.equal(subRes.body.data.requiresVerification, true);
    assert.equal(subRes.body.data.subscriber.status, 'pending_verification');

    const rawVerifyToken = subRes.body.data.verificationToken;
    assert.ok(rawVerifyToken);

    const verifyRes = await request(baseUrl).get(
      `/api/v1/newsletter/verify?token=${encodeURIComponent(rawVerifyToken)}`
    );
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.body.data.subscriber.status, 'subscribed');
    const manageToken = verifyRes.body.data.manageToken;

    // Re-subscribing same verified email does not duplicate
    const dupRes = await request(baseUrl).post('/api/v1/newsletter/subscribe').send({
      email: 'reader1@example.com',
      consent: true,
    });
    assert.equal(dupRes.status, 200);
    assert.equal(dupRes.body.data.alreadySubscribed, true);

    // Subscribe & verify a second reader who stays subscribed
    const sub2 = await request(baseUrl).post('/api/v1/newsletter/subscribe').send({
      email: 'subscriber2@example.com',
      name: 'Active Reader',
      consent: true,
    });
    await request(baseUrl).get(
      `/api/v1/newsletter/verify?token=${encodeURIComponent(sub2.body.data.verificationToken)}`
    );

    // First reader updates preferences then unsubscribes -> becomes suppressed
    const prefRes = await request(baseUrl).patch('/api/v1/newsletter/preferences').send({
      token: manageToken,
      preferences: { productUpdates: true, newsletters: false },
    });
    assert.equal(prefRes.status, 200);
    assert.equal(prefRes.body.data.subscriber.preferences.newsletters, false);

    const unsubRes = await request(baseUrl).post('/api/v1/newsletter/unsubscribe').send({
      token: manageToken,
      reason: 'Testing opt-out',
    });
    assert.equal(unsubRes.status, 200);
    assert.equal(unsubRes.body.data.subscriber.suppressed, true);

    // Campaign only sends to subscribed subscriber2@example.com, skipping unsubscribed/suppressed reader1@example.com
    sent.length = 0;
    const campRes = await ownerAgent.post('/api/v1/admin/email/campaigns').send({
      title: 'Release v2 Announcement',
      announcementType: 'feature',
      category: 'app_update',
      audienceType: 'newsletter_subscribers',
      subject: 'New Multi-Cloud Releases',
      htmlBody: '<p>Check out Meridian v2.</p>',
      confirmed: true,
    });
    assert.equal(campRes.status, 201);

    while (await processSingleJob()) {
      // drain queue
    }
    assert.ok(sent.some((m) => m.to.toLowerCase().includes('subscriber2@example.com')));
    assert.equal(sent.some((m) => m.to.toLowerCase().includes('reader1@example.com')), false);
  });

  it('enforces granular RBAC, blocks owner escalation/self-change, revokes sessions on role update, and enforces consent-gated Observer Mode & private recording locks', async () => {
    // 1. Seeded system roles & immutable owner
    const rolesRes = await ownerAgent.get('/api/v1/admin/roles');
    assert.equal(rolesRes.status, 200);
    assert.equal(rolesRes.body.data.roles.length, 8);

    const editOwnerRes = await ownerAgent.patch('/api/v1/admin/roles/owner').send({
      permissions: ['view_overview'],
    });
    assert.equal(editOwnerRes.status, 403);
    assert.equal(editOwnerRes.body.error.code, 'OWNER_ROLE_PROTECTED');

    // Non-owner regular member blocked with OWNER_REQUIRED
    const memberDenied = await memberAgent.get('/api/v1/admin/analytics');
    assert.equal(memberDenied.status, 403);
    assert.equal(memberDenied.body.error.code, 'OWNER_REQUIRED');

    // 2. Create custom role (trying to inject owner-only manage_roles gets stripped cleanly!)
    const customRes = await ownerAgent.post('/api/v1/admin/roles').send({
      key: 'qa_support_lead',
      name: 'QA Support Lead',
      description: 'Support observer and analytics',
      permissions: ['view_overview', 'view_analytics', 'enter_support_observer_mode', 'manage_roles'],
    });
    assert.equal(customRes.status, 201);
    assert.equal(customRes.body.data.role.permissions.includes('manage_roles'), false);

    // Assign custom role to member -> existing member sessions MUST be revoked immediately (access + refresh)
    const assignOwnerFail = await ownerAgent
      .patch(`/api/v1/admin/users/${memberUser.id}/role`)
      .send({ adminRoleKey: 'owner' });
    assert.equal(assignOwnerFail.status, 403);

    const assignRes = await ownerAgent
      .patch(`/api/v1/admin/users/${memberUser.id}/role`)
      .send({ adminRoleKey: 'qa_support_lead' });
    assert.equal(assignRes.status, 200);
    assert.equal(assignRes.body.data.user.adminRoleKey, 'qa_support_lead');

    const oldSessionCheck = await memberAgent.get('/api/v1/auth/me');
    assert.equal(oldSessionCheck.status, 401);

    // Member logs back in with new permissions
    const loginRes = await memberAgent.post('/api/v1/auth/login').send({
      email: 'staff.upgrade@meridian.local',
      password: 'Password123!',
    });
    assert.equal(loginRes.status, 200);
    assert.ok(loginRes.body.data.user.permissions.includes('enter_support_observer_mode'));

    // Delegated admin can view analytics, CANNOT touch rate limits or assign roles
    const okAnalytics = await memberAgent.get('/api/v1/admin/analytics?range=30d');
    assert.equal(okAnalytics.status, 200);
    assert.ok(typeof okAnalytics.body.data.users.total === 'number');

    const forbiddenRate = await memberAgent.get('/api/v1/admin/rate-limits');
    assert.equal(forbiddenRate.status, 403);
    assert.equal(forbiddenRate.body.error.code, 'ADMIN_PERMISSION_REQUIRED');

    // Cannot escalate own role even if manage_roles were somehow attempted
    const selfAssign = await ownerAgent
      .patch(`/api/v1/admin/users/${ownerUser.id}/role`)
      .send({ adminRoleKey: 'admin' });
    assert.equal(selfAssign.status, 403);
    assert.equal(selfAssign.body.error.code, 'SELF_ROLE_CHANGE_FORBIDDEN');

    // 3. Support Observer Mode: host hosts meeting, support admin requests, host denies -> blocked; re-requests -> approves -> LiveKit read-only token
    const mRes = await thirdAgent.post('/api/v1/meetings').send({ title: 'Customer Support Meeting' });
    assert.equal(mRes.status, 201);
    const code = mRes.body.data.meeting.meetingCode;
    const meetingId = mRes.body.data.meeting.id;

    // Host enters meeting
    await thirdAgent.post(`/api/v1/meetings/${code}/join`).send({ displayName: 'Second Cloud User' });

    const req1 = await memberAgent
      .post(`/api/v1/admin/support/meetings/${code}/request`)
      .send({ reason: 'Audio quality diagnostic check', durationMinutes: 15 });
    assert.equal(req1.status, 201);
    const s1 = req1.body.data.session._id;

    // Host denies
    const denyRes = await thirdAgent
      .post(`/api/v1/meetings/${code}/support/respond`)
      .send({ sessionId: s1, decision: 'deny' });
    assert.equal(denyRes.status, 200);

    const joinDenied = await memberAgent.post(`/api/v1/admin/support/sessions/${s1}/join`);
    assert.equal(joinDenied.status, 403);
    assert.equal(joinDenied.body.error.code, 'OBSERVER_CONSENT_REQUIRED');

    // Re-request & approve
    const req2 = await memberAgent
      .post(`/api/v1/admin/support/meetings/${code}/request`)
      .send({ reason: 'Checking LiveKit stats with consent', durationMinutes: 20 });
    const s2 = req2.body.data.session._id;

    await thirdAgent
      .post(`/api/v1/meetings/${code}/support/respond`)
      .send({ sessionId: s2, decision: 'approve' });

    const joinOk = await memberAgent.post(`/api/v1/admin/support/sessions/${s2}/join`);
    assert.equal(joinOk.status, 200);
    assert.equal(joinOk.body.data.participant.isObserver, true);
    assert.equal(joinOk.body.data.participant.role, 'observer');

    const decodedLk = jwt.decode(joinOk.body.data.livekitToken);
    assert.equal(decodedLk.video.canPublish, false);
    assert.equal(decodedLk.video.canPublishData, false);
    assert.equal(decodedLk.video.roomAdmin, false);

    // End support session cleanly marks observer participant LEFT & audits
    const endSup = await memberAgent.post(`/api/v1/admin/support/sessions/${s2}/end`);
    assert.equal(endSup.status, 200);
    assert.equal(endSup.body.data.session.status, 'ended');

    const obsPart = await MeetingParticipant.findById(joinOk.body.data.participant._id);
    assert.equal(obsPart.status, 'left');

    // 4. Personal cloud recording completely blocked from admin/owner access; app recording requires explicit owner support consent for delegated support admins
    const privRec = await Recording.create({
      meetingId,
      ownerId: thirdUser.id,
      startedByUserId: thirdUser.id,
      source: 'livekit_egress',
      title: 'Private Cloud Call',
      destination: 'onedrive',
      cloudFileId: 'od-priv-1',
      status: 'ready',
      uploadStatus: 'completed',
    });

    const cloudBlocked = await ownerAgent.get(`/api/v1/admin/recordings/${privRec._id}/download`);
    assert.equal(cloudBlocked.status, 403);
    assert.equal(cloudBlocked.body.error.code, 'FORBIDDEN');

    const appRec = await Recording.create({
      meetingId,
      ownerId: thirdUser.id,
      startedByUserId: thirdUser.id,
      source: 'livekit_egress',
      title: 'App Storage Support Call',
      destination: 'app_storage',
      cloudinaryPublicId: 'meridian/test-app-rec',
      status: 'ready',
      uploadStatus: 'completed',
    });

    // Grant staff member temporary support_admin role with access_recordings_with_consent to test consent gate
    await ownerAgent
      .patch(`/api/v1/admin/users/${memberUser.id}/role`)
      .send({ adminRoleKey: 'support_admin' });
    await memberAgent.post('/api/v1/auth/login').send({
      email: 'staff.upgrade@meridian.local',
      password: 'Password123!',
    });

    const unconsentedDl = await memberAgent.get(`/api/v1/admin/recordings/${appRec._id}/download`);
    assert.equal(unconsentedDl.status, 403);
    assert.equal(unconsentedDl.body.error.code, 'SUPPORT_CONSENT_REQUIRED');

    const grantRes = await thirdAgent
      .post(`/api/v1/recordings/${appRec._id}/support-consent`)
      .send({
        supportAdminEmail: memberUser.email,
        reason: 'Owner sharing playback with support',
        durationMinutes: 30,
      });
    assert.equal(grantRes.status, 201);

    const consentDoc = await SupportAccessSession.findOne({
      targetType: 'recording',
      targetId: String(appRec._id),
      status: 'approved',
    });
    assert.ok(consentDoc);

    const auditCount = await AdminAuditLog.countDocuments({
      action: { $in: ['role.created', 'role.assigned', 'support.meeting_observer_joined'] },
    });
    assert.ok(auditCount >= 3);
  });

  it('routes AI requests via Groq & Gemini, falls back on transient 503 only (not 401), respects allowExternalAi privacy opt-out, and logs monitoring metrics', async () => {
    const saveAi = await ownerAgent.patch('/api/v1/admin/ai/config').send({
      defaultProvider: 'groq',
      fallbackProvider: 'gemini',
      maxRetries: 0,
      groq: {
        enabled: true,
        model: 'llama-3.3-70b-versatile',
        apiKey: 'gsk_secret_key_test',
        costPer1MTokensUsd: 0.59,
      },
      gemini: {
        enabled: true,
        model: 'gemini-2.5-flash',
        apiKey: 'AIza_secret_key_test',
        costPer1MTokensUsd: 0.15,
      },
    });
    assert.equal(saveAi.status, 200);
    assert.equal(JSON.stringify(saveAi.body).includes('gsk_secret_key_test'), false);
    assert.equal(saveAi.body.data.config.groq.hasApiKey, true);

    const mRes = await ownerAgent.post('/api/v1/meetings').send({ title: 'AI Providers Sync' });
    const code = mRes.body.data.meeting.meetingCode;
    const meetingId = mRes.body.data.meeting.id;

    await Transcript.create({
      meetingId,
      segments: [
        {
          id: 'seg-1',
          speakerIdentity: 'owner',
          speakerName: 'Owner Account',
          text: 'Action: Deploy Groq and Gemini AI summary fallback before release.',
          timestampMs: Date.now(),
          relativeSec: 12,
        },
      ],
    });

    // 1. Primary Groq success
    setAiProviderTestOverrides({
      groq: {
        isConfigured: () => true,
        async generate() {
          return {
            provider: 'groq',
            model: 'llama-3.3-70b-versatile',
            text: JSON.stringify({
              overview: 'Summary via Groq',
              keyPoints: ['Groq used as primary'],
              decisions: ['Use Groq'],
              actionItems: [{ task: 'Deploy release', owner: 'Owner Account', dueCue: '' }],
              keyTimestamps: [],
            }),
            promptTokens: 100,
            completionTokens: 50,
            totalTokens: 150,
            latencyMs: 42,
          };
        },
      },
      gemini: { isConfigured: () => true },
    });

    const q1 = await ownerAgent.post(`/api/v1/meetings/${code}/ai/summary`);
    assert.equal(q1.status, 200);
    while (await processSingleJob()) {
      // drain AI summary job
    }
    const t1 = await ownerAgent.get(`/api/v1/meetings/${code}/transcript`);
    assert.equal(t1.status, 200);
    assert.equal(t1.body.data.transcript.aiSummary.provider, 'groq:llama-3.3-70b-versatile');

    // 2. Groq transient 503 -> falls back cleanly to Gemini
    setAiProviderTestOverrides({
      groq: {
        isConfigured: () => true,
        async generate() {
          throw Object.assign(new Error('Service temporarily overloaded'), { status: 503 });
        },
      },
      gemini: {
        isConfigured: () => true,
        async generate() {
          return {
            provider: 'gemini',
            model: 'gemini-2.5-flash',
            text: JSON.stringify({
              overview: 'Summary rescued by Gemini fallback',
              keyPoints: ['Transient fallback succeeded'],
              decisions: [],
              actionItems: [],
              keyTimestamps: [],
            }),
            promptTokens: 90,
            completionTokens: 40,
            totalTokens: 130,
            latencyMs: 85,
          };
        },
      },
    });

    await ownerAgent.post(`/api/v1/meetings/${code}/ai/summary`);
    while (await processSingleJob()) {}
    const t2 = await ownerAgent.get(`/api/v1/meetings/${code}/transcript`);
    assert.equal(t2.body.data.transcript.aiSummary.provider, 'gemini:gemini-2.5-flash');

    // 3. Groq permanent 401 -> MUST NOT bounce onto Gemini; gracefully uses local extractive summary
    let geminiCalled = false;
    setAiProviderTestOverrides({
      groq: {
        isConfigured: () => true,
        async generate() {
          throw Object.assign(new Error('Invalid API key'), { status: 401 });
        },
      },
      gemini: {
        isConfigured: () => true,
        async generate() {
          geminiCalled = true;
          return {};
        },
      },
    });

    await ownerAgent.post(`/api/v1/meetings/${code}/ai/summary`);
    while (await processSingleJob()) {}
    const t3 = await ownerAgent.get(`/api/v1/meetings/${code}/transcript`);
    assert.equal(geminiCalled, false);
    assert.equal(t3.body.data.transcript.aiSummary.provider, 'extractive-local');

    // 4. User disables allowExternalAi -> never calls external providers
    let externalCalled = false;
    setAiProviderTestOverrides({
      groq: {
        isConfigured: () => true,
        async generate() {
          externalCalled = true;
          return {};
        },
      },
    });
    await ownerAgent.patch('/api/v1/users/preferences').send({
      privacy: { allowExternalAi: false },
    });
    await ownerAgent.post(`/api/v1/meetings/${code}/ai/summary`);
    while (await processSingleJob()) {}
    const tOptOut = await ownerAgent.get(`/api/v1/meetings/${code}/transcript`);
    assert.equal(externalCalled, false);
    assert.equal(tOptOut.body.data.transcript.aiSummary.provider, 'extractive-local');

    // Restore allowExternalAi & check admin AI test endpoint + monitoring logs
    await ownerAgent.patch('/api/v1/users/preferences').send({ privacy: { allowExternalAi: true } });
    setAiProviderTestOverrides({
      groq: {
        isConfigured: () => true,
        async generate({ model }) {
          return {
            provider: 'groq',
            model: model || 'openai/gpt-oss-20b',
            text: 'OK',
            promptTokens: 12,
            completionTokens: 2,
            totalTokens: 14,
            latencyMs: 31,
          };
        },
      },
    });
    const testAiRes = await ownerAgent
      .post('/api/v1/admin/ai/test')
      .send({ provider: 'groq', model: 'openai/gpt-oss-20b' });
    assert.equal(testAiRes.status, 200);
    assert.equal(testAiRes.body.data.result.ok, true);
    assert.equal(testAiRes.body.data.result.reachable, true);

    const aiAdmin = await ownerAgent.get('/api/v1/admin/ai/config?days=30');
    assert.equal(aiAdmin.status, 200);
    assert.ok(aiAdmin.body.data.monitoring.fallbackCount >= 1);
    assert.ok((await AIUsageLog.countDocuments()) >= 3);
    setAiProviderTestOverrides(null);
  });

  it('supports isolated multi-cloud OneDrive/Dropbox connections, enforces recording/storage ON/OFF toggles, previews & runs retention sweeps', async () => {
    setOneDriveTestHandlers({
      buildAuthUrl: ({ state }) => `https://login.microsoftonline.com/oauth?state=${encodeURIComponent(state)}`,
      exchangeCode: async ({ code, userId }) => ({
        tokens: {
          access_token: `od-acc-${code}`,
          refresh_token: `od-secret-ref-${userId}`,
          expires_in: 3600,
        },
        profile: { mail: `${String(userId).slice(-4)}@outlook.com`, displayName: 'OneDrive User', id: `od-${userId}` },
      }),
      listFolders: async () => [{ id: 'root', name: 'OneDrive Root' }, { id: 'od-f1', name: 'Meet Clips' }],
      createFolder: async ({ name }) => ({ id: 'od-f2', name }),
      uploadFromUrl: async ({ userId, fileName }) => ({
        fileId: `od-item-${String(userId).slice(-4)}`,
        webUrl: `https://onedrive.live.com/${fileName}`,
        sizeBytes: 4096,
        accountEmail: 'od@outlook.com',
      }),
      deleteFile: async () => ({ deleted: true }),
    });

    setDropboxTestHandlers({
      buildAuthUrl: ({ state }) => `https://www.dropbox.com/oauth2/authorize?state=${encodeURIComponent(state)}`,
      exchangeCode: async ({ code, userId }) => ({
        tokens: {
          access_token: `dbx-acc-${code}`,
          refresh_token: `dbx-secret-ref-${userId}`,
          expires_in: 14400,
        },
        profile: { email: `${String(userId).slice(-4)}@dropbox.local`, name: { display_name: 'DBX' }, account_id: `dbx-${userId}` },
      }),
      uploadFromUrl: async ({ userId, fileName }) => ({
        fileId: `id:dbx-${String(userId).slice(-4)}`,
        webUrl: `https://www.dropbox.com/home/${fileName}`,
        sizeBytes: 2048,
        accountEmail: 'dbx@dropbox.local',
      }),
      deleteFile: async () => ({ deleted: true }),
    });

    // Enable OneDrive & Dropbox in admin storage policy
    const polSave = await ownerAgent.patch('/api/v1/admin/storage/policy').send({
      allowMeetingRecording: true,
      allowPersistentRecordingStorage: true,
      retentionEnabled: false,
      providers: {
        onedrive: {
          enabled: true,
          clientId: 'od-client-id',
          clientSecret: 'od-super-secret',
          redirectUri: 'http://localhost:5000/api/v1/integrations/storage/onedrive/callback',
        },
        dropbox: {
          enabled: true,
          clientId: 'dbx-client-id',
          clientSecret: 'dbx-super-secret',
          redirectUri: 'http://localhost:5000/api/v1/integrations/storage/dropbox/callback',
        },
      },
    });
    assert.equal(polSave.status, 200);
    assert.equal(JSON.stringify(polSave.body).includes('od-super-secret'), false);

    // Owner connects OneDrive, Third user stays isolated & connects Dropbox
    const odUrlRes = await ownerAgent.get('/api/v1/integrations/storage/onedrive/connect-url');
    assert.equal(odUrlRes.status, 200);
    const odState = new URL(odUrlRes.body.data.authUrl).searchParams.get('state');
    const odCb = await request(baseUrl).get(
      `/api/v1/integrations/storage/onedrive/callback?code=c1&state=${encodeURIComponent(odState)}`
    );
    assert.equal(odCb.status, 302);
    assert.ok(odCb.headers.location.includes('onedrive_connected'));

    const dbxUrlRes = await thirdAgent.get('/api/v1/integrations/storage/dropbox/connect-url');
    const dbxState = new URL(dbxUrlRes.body.data.authUrl).searchParams.get('state');
    await request(baseUrl).get(
      `/api/v1/integrations/storage/dropbox/callback?code=c2&state=${encodeURIComponent(dbxState)}`
    );

    const thirdStorage = await thirdAgent.get('/api/v1/integrations/storage/status');
    assert.equal(thirdStorage.body.data.providers.onedrive.connected, false);
    assert.equal(thirdStorage.body.data.providers.dropbox.connected, true);

    // Encrypted tokens at rest in UserStorageConnection
    const connDoc = await UserStorageConnection.findOne({ userId: ownerUser.id, provider: 'onedrive' }).select(
      '+encryptedRefreshToken'
    );
    assert.ok(connDoc.encryptedRefreshToken);
    assert.equal(connDoc.encryptedRefreshToken.includes('od-secret-ref'), false);

    // Recording creation & admin persistent-storage OFF block
    const mRes = await ownerAgent.post('/api/v1/meetings').send({ title: 'Storage Governance Call' });
    const code = mRes.body.data.meeting.meetingCode;
    const meetingId = mRes.body.data.meeting.id;
    await ownerAgent.post(`/api/v1/meetings/${code}/join`).send({ displayName: 'Owner' });

    await ownerAgent.patch('/api/v1/admin/storage/policy').send({
      allowPersistentRecordingStorage: false,
    });
    const blockedStart = await ownerAgent
      .post(`/api/v1/meetings/${code}/recordings/start`)
      .send({ destination: 'onedrive' });
    assert.equal(blockedStart.status, 403);
    assert.equal(blockedStart.body.error.code, 'RECORDING_STORAGE_DISABLED');

    // Re-enable persistent storage & verify retention preview + sweep notification & cleanup
    await ownerAgent.patch('/api/v1/admin/storage/policy').send({
      allowPersistentRecordingStorage: true,
      retentionEnabled: true,
      retentionDays: 1,
      notifyDaysBeforeDeletion: 3,
    });

    const oldRec = await Recording.create({
      meetingId,
      ownerId: ownerUser.id,
      startedByUserId: ownerUser.id,
      source: 'livekit_egress',
      title: 'Expiring Soon Call',
      destination: 'onedrive',
      cloudFileId: 'od-exp-1',
      status: 'ready',
      uploadStatus: 'completed',
      expiresAt: new Date(Date.now() + 2 * 3600_000),
    });

    const previewRes = await ownerAgent.post('/api/v1/admin/storage/retention/preview').send({ days: 1 });
    assert.equal(previewRes.status, 200);
    assert.ok(typeof previewRes.body.data.affectedCount === 'number');

    // First sweep notifies owner before deleting
    const sweepWarn = await runRecordingRetentionSweep();
    assert.ok(sweepWarn.notified >= 1);
    assert.equal(sweepWarn.deleted, 0);
    const warnNotif = await Notification.findOne({
      userId: ownerUser.id,
      title: /Scheduled retention deletion/,
    });
    assert.ok(warnNotif);

    // Move expiresAt to the past -> second sweep deletes idempotently & records AdminAuditLog
    oldRec.expiresAt = new Date(Date.now() - 60_000);
    await oldRec.save();
    const sweepDel = await runRecordingRetentionSweep();
    assert.ok(sweepDel.deleted >= 1);

    const updatedRec = await Recording.findById(oldRec._id);
    assert.ok(updatedRec.retentionDeletedAt);
    assert.equal(updatedRec.retentionDeleteStatus, 'deleted');
    const retAudit = await AdminAuditLog.findOne({
      action: 'recording.retention_deleted',
      targetId: String(oldRec._id),
    });
    assert.ok(retAudit);
  });

  it('signs Cloudinary avatar uploads, preserves previous avatar if save fails, deletes previous only after save succeeds, and enforces MongoDB HTTP + Socket rate limits', async () => {
    const destroyedIds = [];
    setCloudinaryTestOverrides({
      cloudName: 'test-cloud',
      apiKey: 'test-api-key',
      apiSecret: 'test-api-secret',
      destroy: async ({ publicId }) => {
        destroyedIds.push(publicId);
        return { result: 'ok' };
      },
    });

    // Reject invalid mime & oversize avatar
    const badMime = await ownerAgent.post('/api/v1/users/avatar/signature').send({
      mimeType: 'image/svg+xml',
      sizeBytes: 1024,
    });
    assert.equal(badMime.status, 400);

    const tooBig = await ownerAgent.post('/api/v1/users/avatar/signature').send({
      mimeType: 'image/png',
      sizeBytes: 6 * 1024 * 1024,
    });
    assert.equal(tooBig.status, 400);

    // Valid signature targets meridian/avatars folder + scoped user publicId
    const sigRes = await ownerAgent.post('/api/v1/users/avatar/signature').send({
      mimeType: 'image/png',
      sizeBytes: 150000,
    });
    assert.equal(sigRes.status, 200);
    assert.equal(sigRes.body.data.folder, 'meridian/avatars');
    assert.ok(sigRes.body.data.publicId.includes(`user_${ownerUser.id}_`));
    assert.ok(sigRes.body.data.signature);

    // Save first avatar
    const save1 = await ownerAgent.patch('/api/v1/users/avatar').send({
      avatarUrl: 'https://res.cloudinary.com/test-cloud/image/upload/v1/meridian/avatars/av1.png',
      publicId: `meridian/avatars/user_${ownerUser.id}_1`,
    });
    assert.equal(save1.status, 200);
    assert.equal(destroyedIds.length, 0);

    // Reject invalid save (non-HTTPS URL) -> MUST preserve old avatar!
    const badSave = await ownerAgent.patch('/api/v1/users/avatar').send({
      avatarUrl: 'http://insecure.example.com/av2.png',
      publicId: `meridian/avatars/user_${ownerUser.id}_2`,
    });
    assert.equal(badSave.status, 400);
    assert.equal(destroyedIds.length, 0);

    // Save second valid avatar -> previous avatar deleted ONLY after save succeeds
    const save2 = await ownerAgent.patch('/api/v1/users/avatar').send({
      avatarUrl: 'https://res.cloudinary.com/test-cloud/image/upload/v1/meridian/avatars/av2.png',
      publicId: `meridian/avatars/user_${ownerUser.id}_2`,
    });
    assert.equal(save2.status, 200);
    assert.deepEqual(destroyedIds, [`meridian/avatars/user_${ownerUser.id}_1`]);

    // Delete avatar cleans DB & Cloudinary
    const delAv = await ownerAgent.delete('/api/v1/users/avatar');
    assert.equal(delAv.status, 200);
    assert.equal(delAv.body.data.user.avatarUrl, '');
    assert.ok(destroyedIds.includes(`meridian/avatars/user_${ownerUser.id}_2`));

    // MongoDB Rate Limits: locked security floor cannot be disabled
    const lockFail = await ownerAgent
      .patch('/api/v1/admin/rate-limits/auth')
      .send({ enabled: false });
    assert.equal(lockFail.status, 403);
    assert.equal(lockFail.body.error.code, 'SECURITY_LIMIT_LOCKED');

    // Enforce HTTP 429 across MongoDB buckets
    const rlHeaders = {
      'x-enforce-rate-limit': '1',
      'x-test-rate-limit-max': '2',
    };
    const p1 = await request(baseUrl)
      .post('/api/v1/newsletter/subscribe')
      .set(rlHeaders)
      .send({ email: 'rl1@example.com', consent: false });
    const p2 = await request(baseUrl)
      .post('/api/v1/newsletter/subscribe')
      .set(rlHeaders)
      .send({ email: 'rl2@example.com', consent: false });
    const p3 = await request(baseUrl)
      .post('/api/v1/newsletter/subscribe')
      .set(rlHeaders)
      .send({ email: 'rl3@example.com', consent: false });
    assert.equal(p1.status, 400);
    assert.equal(p2.status, 400);
    assert.equal(p3.status, 429);
    assert.equal(p3.body.error.code, 'RATE_LIMITED');
    assert.ok(p3.headers['retry-after']);

    // Socket.IO chat:send & shared MongoDB bucket rate limit verification
    await ownerAgent.patch('/api/v1/admin/rate-limits/chat_message').send({
      enabled: true,
      max: 3,
      windowMs: 10000,
    });
    const mChat = await ownerAgent.post('/api/v1/meetings').send({ title: 'Socket RL Call' });
    const chatCode = mChat.body.data.meeting.meetingCode;
    const jChat = await ownerAgent.post(`/api/v1/meetings/${chatCode}/join`).send({ displayName: 'Host RL' });
    const meetingSessionToken = jChat.body.data.meetingSessionToken;

    const sock = ioClient(baseUrl, {
      auth: { meetingToken: meetingSessionToken },
      transports: ['websocket'],
      reconnection: false,
    });
    try {
      await new Promise((resolve, reject) => {
        sock.once('connect', resolve);
        sock.once('connect_error', reject);
      });
      const joinAck = await sock.emitWithAck('meeting:join_room', { meetingCode: chatCode });
      assert.equal(joinAck.ok, true);

      const c1 = await consumeRateLimit({ category: 'chat_message', identifier: 'sock-user-1', overrideMax: 2 });
      const c2 = await consumeRateLimit({ category: 'chat_message', identifier: 'sock-user-1', overrideMax: 2 });
      const c3 = await consumeRateLimit({ category: 'chat_message', identifier: 'sock-user-1', overrideMax: 2 });
      assert.equal(c1.allowed, true);
      assert.equal(c2.allowed, true);
      assert.equal(c3.allowed, false);
      assert.ok(c3.retryAfterSec >= 1);
    } finally {
      sock.disconnect();
    }
    assert.ok((await RateLimitEvent.countDocuments()) >= 2);
  });
});
