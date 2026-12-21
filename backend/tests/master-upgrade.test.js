import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.LIVEKIT_URL = 'wss://test-master-upgrade.livekit.cloud';
process.env.LIVEKIT_API_KEY = 'devkeymaster123';
process.env.LIVEKIT_API_SECRET = 'secretmaster123456789012345678901234';
process.env.BREVO_API_KEY = 'xkeysib-test-master-upgrade-key';
process.env.BREVO_SENDER_EMAIL = 'meridian.send@gmail.com';
process.env.GOOGLE_SIGNIN_CLIENT_ID = 'test-google-client-id.apps.googleusercontent.com';

const { connectDatabase, disconnectDatabase } = await import('../src/database/connect.js');
const { createApp } = await import('../src/app.js');
const { initSocketServer } = await import('../src/socket/index.js');
const {
  AdminAuditLog,
  BackgroundJob,
  EmailCampaign,
  EmailLog,
  EmailOtp,
  EmailTemplate,
  Meeting,
  MeetingAuditEvent,
  MeetingParticipant,
  NewsletterSubscriber,
  SupportAccessSession,
  SystemSetting,
  User,
} = await import('../src/database/models/index.js');
const { GmailApiProvider, setGmailApiTestTokenProvider } = await import(
  '../src/services/email/gmailApiProvider.js'
);
const { BrevoProvider } = await import('../src/services/email/brevoProvider.js');
const { sendEmail } = await import('../src/services/emailService.js');
const { JOB_PRIORITY, JOB_TYPE } = await import('../src/constants/index.js');
const { enqueueJob } = await import('../src/services/jobQueueService.js');
const { processSingleJob } = await import('../src/workers/jobRunner.js');
const { executeCampaignJob, executeCampaignBatchJob } = await import('../src/services/email/emailAutomationService.js');
const { setGoogleSignInTestVerifier } = await import('../src/modules/auth/auth.service.js');
const { setOtpTestObserver } = await import('../src/services/otpService.js');
const { setLiveKitTestHandlers } = await import('../src/services/livekitService.js');

const origFetch = globalThis.fetch;
const origGmailSend = GmailApiProvider.send;
const origGmailVerify = GmailApiProvider.verifyConnection;
const origGmailIsConfigured = GmailApiProvider.isConfigured;
const origBrevoVerify = BrevoProvider.verifyConnection;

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
  globalThis.fetch = origFetch;
  GmailApiProvider.send = origGmailSend;
  GmailApiProvider.verifyConnection = origGmailVerify;
  GmailApiProvider.isConfigured = origGmailIsConfigured;
  BrevoProvider.verifyConnection = origBrevoVerify;
  setGoogleSignInTestVerifier(null);
  setGmailApiTestTokenProvider(null);
  setOtpTestObserver(null);
  setLiveKitTestHandlers(null);
  ioServer?.close();
  if (httpServer) {
    httpServer.closeAllConnections?.();
    await new Promise((resolve) => httpServer.close(resolve));
  }
  await disconnectDatabase();
  if (mongod) await mongod.stop();
});

describe('Master Upgrade Suite: Email REST APIs, Priority Queue, Studio, Google Sign-In, OTP, Newsletter & Intervention', () => {
  let ownerAgent;
  let memberAgent;
  let ownerUser;
  let memberUser;

  it('registers owner & standard user, verifies /auth/status flags, and checks health capabilities', async () => {
    ownerAgent = request.agent(baseUrl);
    memberAgent = request.agent(baseUrl);

    const r1 = await ownerAgent.post('/api/v1/auth/register').send({
      name: 'Owner Admin',
      email: 'owner.master@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(r1.status, 201);
    ownerUser = r1.body.data.user;
    assert.equal(ownerUser.role, 'owner');

    const r2 = await memberAgent.post('/api/v1/auth/register').send({
      name: 'Regular Member',
      email: 'member.master@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(r2.status, 201);
    memberUser = r2.body.data.user;
    assert.equal(memberUser.role, 'member');

    const statusRes = await request(baseUrl).get('/api/v1/auth/status');
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.data.googleSignInEnabled, true);
    assert.equal(statusRes.body.data.emailOtpLoginEnabled, true);

    const healthRes = await request(baseUrl).get('/api/v1/health');
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.body.data.capabilities.brevo, true);
  });

  it('enforces centralized sender hierarchy (no personal Gmail fallback) & Brevo/Gmail HTTPS APIs with safe ambiguous handling', async () => {
    const dispatches = [];
    globalThis.fetch = async (url, init = {}) => {
      const target = String(url);
      if (target === 'https://api.brevo.com/v3/smtp/email') {
        const body = JSON.parse(init.body || '{}');
        dispatches.push({ url: target, body });
        return new Response(JSON.stringify({ messageId: `<brevo-${dispatches.length}@api>` }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (target === 'https://api.brevo.com/v3/senders') {
        return new Response(JSON.stringify({ senders: [{ email: 'meridian.send@gmail.com', active: true }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ email: 'owner@meridian.local' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    // 1. Update sender cleanly via admin API -> verify Brevo uses exact configured From header
    const cfgSave = await ownerAgent.patch('/api/v1/admin/email/config').send({
      primaryProvider: 'brevo',
      fallbackProvider: 'gmail_api',
      senderName: 'Meridian Official',
      senderEmail: 'notifications@meridian-custom.example',
      replyToEmail: 'reply@meridian-custom.example',
      brevo: {
        enabled: true,
        senderEmail: 'notifications@meridian-custom.example',
        senderName: 'Meridian Official',
      },
    });
    assert.equal(cfgSave.status, 200);

    const send1 = await sendEmail({
      to: 'alice@example.com',
      subject: 'Sender verification test',
      html: '<p>Hello</p>',
      category: 'transactional',
      idempotencyKey: 'sender-hierarchy-1',
    });
    assert.equal(send1.provider, 'brevo');
    assert.equal(dispatches.length, 1);
    assert.equal(dispatches[0].body.sender.email, 'notifications@meridian-custom.example');
    assert.equal(dispatches[0].body.replyTo.email, 'reply@meridian-custom.example');
    assert.notEqual(dispatches[0].body.sender.email, 'yash.r.jain22@gmail.com');

    // 2. Approved template-level sender override takes precedence
    await ownerAgent.post('/api/v1/admin/email/templates').send({
      key: 'custom_override_tpl',
      name: 'Custom Override Template',
      category: 'transactional',
      subject: 'Override Test',
      blocks: [{ id: 'b1', type: 'paragraph', content: { text: 'Hello {{user.name}}' } }],
      senderOverrideEnabled: true,
      senderName: 'Security Desk',
      senderEmail: 'security-desk@meridian-custom.example',
    });

    const send2 = await sendEmail({
      to: 'alice@example.com',
      subject: 'Override Check',
      html: '<p>Hi</p>',
      category: 'transactional',
      templateKey: 'custom_override_tpl',
      idempotencyKey: 'sender-hierarchy-2',
    });
    assert.equal(send2.senderSource, 'template_override');
    assert.equal(dispatches[1].body.sender.email, 'security-desk@meridian-custom.example');

    // 3. Ambiguous post-dispatch timeout suppresses duplicate fallback
    let gmailFallbackCalled = 0;
    GmailApiProvider.send = async () => {
      gmailFallbackCalled += 1;
      return { messageId: 'gmail-should-not-run', status: 'accepted', provider: 'gmail_api' };
    };
    const prevCfg = await SystemSetting.findOne({ key: 'email' });
    await SystemSetting.updateOne(
      { key: 'email' },
      {
        $set: {
          'value.gmail.enabled': true,
          'value.gmail.userEmail': 'sender-oauth@meridian.local',
          'value.gmail.oauthRefreshTokenEncrypted': prevCfg?.value?.brevo?.apiKeyEncrypted || 'enc-placeholder',
        },
      }
    );
    GmailApiProvider.isConfigured = () => true;

    globalThis.fetch = async (url) => {
      if (String(url).includes('/v3/smtp/email')) {
        const timeoutErr = new Error('Socket timeout waiting for response');
        timeoutErr.ambiguousDelivery = true;
        throw timeoutErr;
      }
      return new Response('{}', { status: 200 });
    };

    await assert.rejects(
      () =>
        sendEmail({
          to: 'bob@example.com',
          subject: 'Ambiguous test',
          html: '<p>Wait</p>',
          idempotencyKey: 'ambiguous-1',
        }),
      (err) => err?.ambiguousDelivery === true
    );
    assert.equal(gmailFallbackCalled, 0);
    const ambiguousLog = await EmailLog.findOne({ idempotencyKey: 'ambiguous-1' });
    assert.equal(ambiguousLog.status, 'ambiguous');

    // 4. Non-ambiguous 503 failure safely falls back to Gmail REST API v1
    globalThis.fetch = async (url) => {
      if (String(url).includes('/v3/smtp/email')) {
        const e = new Error('Brevo unavailable');
        e.status = 503;
        e.ambiguousDelivery = false;
        throw e;
      }
      return new Response('{}', { status: 200 });
    };

    const sendFallback = await sendEmail({
      to: 'bob@example.com',
      subject: 'Fallback OK',
      html: '<p>Recovered</p>',
      idempotencyKey: 'fallback-1',
    });
    assert.equal(sendFallback.provider, 'gmail_api');
    assert.equal(sendFallback.fallbackUsed, true);
    assert.equal(gmailFallbackCalled, 1);

    // 5. Missing sender without fallback rejects with EMAIL_SENDER_MISSING (never personal Gmail)
    GmailApiProvider.isConfigured = () => false;
    await SystemSetting.updateOne(
      { key: 'email' },
      {
        $set: {
          senderEmail: '',
          'value.senderEmail': '',
          'value.brevo.senderEmail': '',
          'value.gmail.enabled': false,
          'value.fallbackProvider': 'none',
        },
      }
    );
    await assert.rejects(
      () =>
        sendEmail({
          to: 'nobody@example.com',
          subject: 'No sender test',
          html: '<p>Blocked</p>',
          idempotencyKey: 'missing-sender-1',
        }),
      (err) => err?.code === 'EMAIL_SENDER_MISSING'
    );

    // Restore clean Brevo sender & original Gmail provider helpers for remaining tests
    GmailApiProvider.isConfigured = origGmailIsConfigured;
    await ownerAgent.patch('/api/v1/admin/email/config').send({
      primaryProvider: 'brevo',
      fallbackProvider: 'none',
      senderName: 'Meridian Official',
      senderEmail: 'meridian.send@gmail.com',
      brevo: { enabled: true, senderEmail: 'meridian.send@gmail.com', senderName: 'Meridian Official' },
    });
    GmailApiProvider.send = origGmailSend;
  });

  it('validates Gmail REST API MIME encoding & revocation handling', async () => {
    const gmailRequests = [];
    setGmailApiTestTokenProvider(async () => 'mock-access-token');
    globalThis.fetch = async (url, init = {}) => {
      if (String(url).includes('gmail.googleapis.com/gmail/v1/users/me/messages/send')) {
        gmailRequests.push(JSON.parse(init.body || '{}'));
        return new Response(JSON.stringify({ id: 'gmail-msg-99', labelIds: ['SENT'] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200 });
    };

    const res = await GmailApiProvider.send(
      {
        gmail: {
          enabled: true,
          userEmail: 'meridian.gmail@gmail.com',
          oauthClientId: 'cid',
          oauthClientSecret: 'csec',
          oauthRefreshToken: 'rtok',
        },
      },
      {
        senderEmail: 'meridian.gmail@gmail.com',
        senderName: 'Meridian Gmail',
        to: ['recipient@example.com'],
        subject: 'Gmail MIME Check',
        html: '<p>Hello via Gmail API</p>',
        text: 'Hello via Gmail API',
      }
    );
    assert.equal(res.messageId, 'gmail-msg-99');
    assert.equal(gmailRequests.length, 1);
    const decodedMime = Buffer.from(gmailRequests[0].raw, 'base64url').toString('utf8');
    assert.match(decodedMime, /From: "Meridian Gmail" <meridian\.gmail@gmail\.com>/);
    assert.match(decodedMime, /To: recipient@example\.com/);
    assert.match(decodedMime, /Subject: Gmail MIME Check/);

    // Revoked grant error surfaces clear Gmail OAuth failure
    setGmailApiTestTokenProvider(async () => {
      throw new Error('invalid_grant: Token has been expired or revoked.');
    });
    await assert.rejects(
      () =>
        GmailApiProvider.send(
          {
            gmail: {
              enabled: true,
              userEmail: 'meridian.gmail@gmail.com',
              oauthClientId: 'cid',
              oauthClientSecret: 'csec',
              oauthRefreshToken: 'revoked-tok',
            },
          },
          { senderEmail: 'meridian.gmail@gmail.com', to: ['a@b.com'], subject: 'Fail', html: '<p>x</p>' }
        ),
      /revoked/i
    );
    setGmailApiTestTokenProvider(null);
  });

  it('preempts Low-priority campaign batches with High-priority OTP queue jobs & handles batch campaigns + webhooks', async () => {
    await BackgroundJob.deleteMany({});
    const sentSubjects = [];
    globalThis.fetch = async (url, init = {}) => {
      if (String(url).includes('/v3/smtp/email')) {
        const body = JSON.parse(init.body || '{}');
        sentSubjects.push({ to: body.to?.[0]?.email, subject: body.subject });
        return new Response(
          JSON.stringify({ messageId: `<msg-${sentSubjects.length}@brevo>` }),
          { status: 201, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200 });
    };

    // Seed subscribers: 12 active + 1 unsubscribed/suppressed (with min batchSize=5 -> 3 batches)
    await NewsletterSubscriber.deleteMany({});
    for (let i = 1; i <= 12; i += 1) {
      await NewsletterSubscriber.create({
        email: `sub${i}@example.com`,
        name: `Sub ${i}`,
        status: 'subscribed',
        consentGiven: true,
        verifiedAt: new Date(),
        preferences: { productUpdates: true, featureAnnouncements: true, newsletters: true },
      });
    }
    await NewsletterSubscriber.create({
      email: 'suppressed@example.com',
      name: 'Opted Out',
      status: 'unsubscribed',
      suppressed: true,
      suppressionReason: 'unsubscribed',
    });

    await ownerAgent.patch('/api/v1/admin/email/queue').send({ batchSize: 5, maxConcurrency: 2, batchDelayMs: 0 });

    const campRes = await ownerAgent.post('/api/v1/admin/email/campaigns').send({
      title: 'Product Update Digest',
      category: 'newsletter',
      audienceType: 'newsletter_subscribers',
      subject: 'Monthly Meridian Update',
      htmlBody: '<p>Hello subscriber!</p>',
      confirmed: false,
    });
    assert.equal(campRes.status, 201);
    const campaignId = campRes.body.data.campaign._id;

    // Duplicate check before launching
    const dupRes = await ownerAgent.post(`/api/v1/admin/email/campaigns/${campaignId}/duplicate`);
    assert.equal(dupRes.status, 201);

    // Queue campaign splitter and process splitter job -> creates 3 LOW-priority batch jobs
    const qRes = await ownerAgent.post(`/api/v1/admin/email/campaigns/${campaignId}/queue`).send({});
    assert.equal(qRes.status, 200);
    await processSingleJob();

    const lowJobs = await BackgroundJob.find({ type: JOB_TYPE.EMAIL_CAMPAIGN_BATCH, status: 'pending' });
    assert.equal(lowJobs.length, 3);
    assert.equal(lowJobs[0].priority, JOB_PRIORITY.LOW);

    // Now enqueue HIGH-priority Email OTP while 3 LOW batch jobs are waiting
    let capturedOtp = '';
    setOtpTestObserver(({ code }) => {
      capturedOtp = code;
    });
    const otpReqRes = await request(baseUrl).post('/api/v1/auth/otp/request').send({
      email: memberUser.email,
      purpose: 'login_otp',
    });
    assert.equal(otpReqRes.status, 200);
    assert.equal(capturedOtp.length, 6);

    // First job claimed by worker MUST be HIGH-priority OTP email, not LOW campaign batch
    await processSingleJob();
    assert.equal(sentSubjects.length, 1);
    assert.equal(sentSubjects[0].to, memberUser.email);

    // Drain remaining 3 LOW-priority campaign batch jobs
    while (await BackgroundJob.countDocuments({ status: 'pending', type: JOB_TYPE.EMAIL_CAMPAIGN_BATCH }) > 0) {
      await processSingleJob();
    }

    const finishedCamp = await EmailCampaign.findById(campaignId);
    assert.equal(finishedCamp.status, 'sent');
    assert.equal(finishedCamp.sentCount, 12);

    // Pause / resume test on duplicate campaign
    const pauseCampId = dupRes.body.data.campaign._id;
    await ownerAgent.post(`/api/v1/admin/email/campaigns/${pauseCampId}/queue`).send({});
    const paused = await ownerAgent.post(`/api/v1/admin/email/campaigns/${pauseCampId}/pause`);
    assert.equal(paused.status, 200);
    assert.equal(paused.body.data.campaign.status, 'paused');
    const resumed = await ownerAgent.post(`/api/v1/admin/email/campaigns/${pauseCampId}/resume`);
    assert.equal(resumed.status, 200);

    // Brevo webhook tracks delivered, opened, and hard_bounce auto-suppression
    const targetLog1 = await EmailLog.findOne({ campaignId, to: 'sub1@example.com' });
    const targetLog2 = await EmailLog.findOne({ campaignId, to: 'sub2@example.com' });
    assert.ok(targetLog1?.messageId && targetLog2?.messageId);
    const whRes = await request(baseUrl)
      .post('/api/v1/webhooks/brevo')
      .send([
        { event: 'delivered', 'message-id': targetLog1.messageId, email: 'sub1@example.com' },
        { event: 'unique_opened', 'message-id': targetLog1.messageId, email: 'sub1@example.com' },
        { event: 'hard_bounce', 'message-id': targetLog2.messageId, email: 'sub2@example.com', reason: '550 unknown user' },
      ]);
    assert.equal(whRes.status, 200);
    const bouncedSub = await NewsletterSubscriber.findOne({ email: 'sub2@example.com' });
    assert.equal(bouncedSub.suppressed, true);
    assert.equal(bouncedSub.suppressionReason, 'hard_bounce');

    // Suppress verification check: executeCampaignBatchJob never sends to suppressed email
    await EmailLog.deleteMany({ to: 'sub2@example.com' });
    await executeCampaignBatchJob({ campaignId, recipients: [{ email: 'sub2@example.com', name: 'Sub 2' }] });
    const postSuppress = await EmailLog.find({ to: 'sub2@example.com', status: 'sent' });
    assert.equal(postSuppress.length, 0);
  });

  it('supports Email Studio branding, 30+ templates, block sanitization, draft/publish & version history restore', async () => {
    const listRes = await ownerAgent.get('/api/v1/admin/email/templates');
    assert.equal(listRes.status, 200);
    assert.ok(listRes.body.data.templates.length >= 30);

    const brandRes = await ownerAgent.patch('/api/v1/admin/email/branding').send({
      brandName: 'Meridian Studio',
      accentColor: '#1D4ED8',
      footerText: 'Custom Studio Footer Copy',
    });
    assert.equal(brandRes.status, 200);
    assert.equal(brandRes.body.data.branding.brandName, 'Meridian Studio');

    const createRes = await ownerAgent.post('/api/v1/admin/email/templates').send({
      key: 'studio_release_notes',
      name: 'Studio Release Notes',
      category: 'newsletter',
      suite: 'newsletter',
      subject: 'Welcome {{user.name}}',
      blocks: [
        { id: 'h1', type: 'header', title: 'Meridian Header' },
        { id: 'p1', type: 'paragraph', text: 'Release notes for {{user.name}}' },
        { id: 'c1', type: 'custom_html', html: '<div>Safe<script>alert(1)</script></div>' },
      ],
      status: 'published',
    });
    assert.equal(createRes.status, 201);
    assert.equal(createRes.body.data.template.version, 1);

    // Edit to v2, then restore v1
    const editRes = await ownerAgent.patch('/api/v1/admin/email/templates/studio_release_notes').send({
      subject: 'Updated Subject v2',
      status: 'draft',
    });
    assert.equal(editRes.status, 200);
    assert.equal(editRes.body.data.template.version, 2);

    const prevRes = await ownerAgent
      .post('/api/v1/admin/email/templates/studio_release_notes/preview')
      .send({ variables: { user: { name: 'Ada Lovelace' } } });
    assert.equal(prevRes.status, 200);
    assert.match(prevRes.body.data.html, /Ada Lovelace/);
    assert.doesNotMatch(prevRes.body.data.html, /<script>/i);

    const restoreVer = await ownerAgent.post(
      '/api/v1/admin/email/templates/studio_release_notes/versions/1/restore'
    );
    assert.equal(restoreVer.status, 200);
    assert.equal(restoreVer.body.data.template.subject, 'Welcome {{user.name}}');

    const delRes = await ownerAgent.delete('/api/v1/admin/email/templates/studio_release_notes');
    assert.equal(delRes.status, 200);
  });

  it('implements Google Sign-In safely without blind merging + legal consent for new users', async () => {
    // Reject invalid token
    setGoogleSignInTestVerifier(async () => {
      throw new Error('Invalid token signature');
    });
    const badTok = await request(baseUrl).post('/api/v1/auth/google').send({ idToken: 'bad-token-123456' });
    assert.equal(badTok.status, 401);

    // Reject unverified Google email
    setGoogleSignInTestVerifier(async () => ({
      sub: 'g-unverified-1',
      email: 'unverified@gmail.com',
      email_verified: false,
    }));
    const unvRes = await request(baseUrl).post('/api/v1/auth/google').send({ idToken: 'unverified-tok-123' });
    assert.equal(unvRes.status, 403);
    assert.equal(unvRes.body.error.code, 'GOOGLE_EMAIL_UNVERIFIED');

    // Existing email user gets linking challenge, NOT auto-merged!
    setGoogleSignInTestVerifier(async () => ({
      sub: 'g-sub-member-1',
      email: memberUser.email,
      name: 'Regular Member',
      email_verified: true,
    }));
    const linkReq = await request(baseUrl).post('/api/v1/auth/google').send({ idToken: 'valid-existing-tok-123' });
    assert.equal(linkReq.status, 200);
    assert.equal(linkReq.body.data.requiresAccountLinking, true);
    assert.ok(linkReq.body.data.linkToken);

    const wrongPwLink = await request(baseUrl).post('/api/v1/auth/google/link').send({
      linkToken: linkReq.body.data.linkToken,
      password: 'WrongPassword!',
    });
    assert.equal(wrongPwLink.status, 401);

    const okLink = await request(baseUrl).post('/api/v1/auth/google/link').send({
      linkToken: linkReq.body.data.linkToken,
      password: 'Password123!',
    });
    assert.equal(okLink.status, 200);
    assert.ok(okLink.body.data.accessToken);
    const updatedMember = await User.findById(memberUser.id);
    assert.equal(updatedMember.authProviders.google.sub, 'g-sub-member-1');

    // Brand new Google user hits explicit consent gate before account creation
    setGoogleSignInTestVerifier(async () => ({
      sub: 'g-new-user-99',
      email: 'brandnew.google@meridian.local',
      name: 'Google Newcomer',
      email_verified: true,
    }));
    const consentStep = await request(baseUrl).post('/api/v1/auth/google').send({
      idToken: 'valid-new-user-tok-123',
    });
    assert.equal(consentStep.status, 200);
    assert.equal(consentStep.body.data.requiresConsent, true);
    assert.ok(consentStep.body.data.signupToken);

    const completeNew = await request(baseUrl).post('/api/v1/auth/google').send({
      signupToken: consentStep.body.data.signupToken,
      acceptedTerms: true,
      acknowledgedPrivacy: true,
      newsletterOptIn: true,
    });
    assert.equal(completeNew.status, 200);
    assert.equal(completeNew.body.data.user.hasPassword, false);
    assert.equal(completeNew.body.data.user.emailVerified, true);
  });

  it('enforces Email OTP security: hashed storage, cooldown, max attempts, expiry, non-enumeration & passwordless deletion', async () => {
    let lastOtp = null;
    setOtpTestObserver((info) => {
      lastOtp = info;
    });

    // Non-enumerating OTP login response for unknown email (no EmailOtp doc created)
    const ghostReq = await request(baseUrl).post('/api/v1/auth/otp/request').send({
      email: 'doesnotexist@example.com',
      purpose: 'login_otp',
    });
    assert.equal(ghostReq.status, 200);
    assert.equal(await EmailOtp.countDocuments({ email: 'doesnotexist@example.com' }), 0);

    // Valid OTP verify flow + cooldown enforcement
    const googleUserAgent = request.agent(baseUrl);
    await googleUserAgent.post('/api/v1/auth/google').send({ idToken: 'valid-new-user-tok-123' });

    const req1 = await googleUserAgent.post('/api/v1/auth/otp/request').send({ purpose: 'sensitive_action' });
    assert.equal(req1.status, 200);
    const otpDoc = await EmailOtp.findById(lastOtp.id);
    assert.ok(otpDoc.codeHash);
    assert.notEqual(otpDoc.codeHash, lastOtp.code); // Never plaintext in MongoDB

    // Immediate resend hits 429 cooldown
    const reqCool = await googleUserAgent.post('/api/v1/auth/otp/request').send({ purpose: 'sensitive_action' });
    assert.equal(reqCool.status, 429);
    assert.equal(reqCool.body.error.code, 'OTP_RESEND_COOLDOWN');

    // 5 wrong attempts lock the OTP
    for (let i = 0; i < 5; i += 1) {
      const wrongRes = await googleUserAgent.post('/api/v1/auth/otp/verify').send({
        purpose: 'sensitive_action',
        code: lastOtp.code === '000000' ? '111111' : '000000',
      });
      if (i < 4) assert.equal(wrongRes.status, 400);
      else {
        assert.equal(wrongRes.status, 429);
        assert.equal(wrongRes.body.error.code, 'OTP_MAX_ATTEMPTS');
      }
    }

    // Expired OTP check
    await EmailOtp.updateOne({ _id: lastOtp.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const expRes = await googleUserAgent.post('/api/v1/auth/otp/verify').send({
      purpose: 'sensitive_action',
      code: lastOtp.code,
    });
    assert.equal(expRes.status, 400);
    assert.equal(expRes.body.error.code, 'OTP_EXPIRED');

    // Issue fresh sensitive_action OTP, verify to get actionProofToken, delete passwordless account
    await EmailOtp.deleteMany({ email: 'brandnew.google@meridian.local' });
    const req2 = await googleUserAgent.post('/api/v1/auth/otp/request').send({ purpose: 'sensitive_action' });
    assert.equal(req2.status, 200);
    const verifyOk = await googleUserAgent.post('/api/v1/auth/otp/verify').send({
      purpose: 'sensitive_action',
      code: lastOtp.code,
    });
    assert.equal(verifyOk.status, 200);
    assert.ok(verifyOk.body.data.actionProofToken);

    const delAcc = await googleUserAgent.delete('/api/v1/users/account').send({
      actionProofToken: verifyOk.body.data.actionProofToken,
      confirmText: 'DELETE',
    });
    assert.equal(delAcc.status, 200);
    const deletedDoc = await User.findOne({ email: 'brandnew.google@meridian.local' });
    assert.equal(deletedDoc, null);
  });

  it('supports logged-in Dashboard newsletter invite dismissal, opt-in, and preference separation', async () => {
    const s1 = await memberAgent.get('/api/v1/newsletter/my-status');
    assert.equal(s1.status, 200);
    assert.equal(s1.body.data.subscribed, false);
    assert.equal(s1.body.data.shouldShowDashboardInvite, true);

    const disRes = await memberAgent.post('/api/v1/newsletter/my-dismiss').send({});
    assert.equal(disRes.status, 200);
    const s2 = await memberAgent.get('/api/v1/newsletter/my-status');
    assert.equal(s2.body.data.promptDismissed, true);
    assert.equal(s2.body.data.shouldShowDashboardInvite, false);

    const subRes = await memberAgent.post('/api/v1/newsletter/my-subscribe').send({ consent: true, source: 'dashboard' });
    assert.equal(subRes.status, 200);
    assert.equal(subRes.body.data.subscribed, true);

    const unsubRes = await memberAgent.patch('/api/v1/newsletter/my-preferences').send({ unsubscribe: true });
    assert.equal(unsubRes.status, 200);
    assert.equal(unsubRes.body.data.subscribed, false);
  });

  it('enforces granular RBAC permissions, Secret-Free Account Support, and Audited Emergency Intervention Mode', async () => {
    // Grant custom role with ONLY create_email_campaigns (no approve_email_campaigns, no admin_intervention)
    const roleRes = await ownerAgent.post('/api/v1/admin/roles').send({
      key: 'campaign_drafter',
      name: 'Campaign Drafter',
      permissions: ['view_analytics', 'view_users', 'create_email_campaigns'],
    });
    assert.equal(roleRes.status, 201);

    const assignRes = await ownerAgent.patch(`/api/v1/admin/users/${memberUser.id}/role`).send({
      adminRoleKey: 'campaign_drafter',
    });
    assert.equal(assignRes.status, 200);

    // Role assignment intentionally revokes active sessions & increments tokenVersion; re-authenticate member
    const reloginRes = await memberAgent.post('/api/v1/auth/login').send({
      email: memberUser.email,
      password: 'Password123!',
    });
    assert.equal(reloginRes.status, 200);

    // Drafter can create draft campaign, CANNOT confirm/launch campaign, CANNOT access admin intervention
    const draftOk = await memberAgent.post('/api/v1/admin/email/campaigns').send({
      title: 'Drafter Proposal',
      audienceType: 'newsletter_subscribers',
      subject: 'Draft Subject',
      htmlBody: '<p>Draft</p>',
      confirmed: false,
    });
    assert.equal(draftOk.status, 201);

    const launchDenied = await memberAgent.post('/api/v1/admin/email/campaigns').send({
      title: 'Unauthorized Launch',
      audienceType: 'newsletter_subscribers',
      subject: 'Blocked',
      htmlBody: '<p>Blocked</p>',
      confirmed: true,
    });
    assert.equal(launchDenied.status, 403);
    assert.equal(launchDenied.body.error.code, 'CAMPAIGN_APPROVAL_REQUIRED');

    // Secret-free account support profile
    const supProfile = await ownerAgent.get(`/api/v1/admin/support/users/${memberUser.id}`);
    assert.equal(supProfile.status, 200);
    assert.equal(supProfile.body.data.account.email, memberUser.email);
    assert.equal(supProfile.body.data.account.googleSignInLinked, true);
    assert.equal(supProfile.body.data.account.passwordHash, undefined);

    // Create & join active meeting so owner can intervene
    const createMtg = await ownerAgent.post('/api/v1/meetings').send({ title: 'Intervention Call', type: 'instant' });
    assert.equal(createMtg.status, 201);
    const meetingCode = createMtg.body.data.meeting.meetingCode;

    const ownerJoin = await ownerAgent.post(`/api/v1/meetings/${meetingCode}/join`).send({ displayName: 'Owner Host' });
    assert.equal(ownerJoin.status, 200);
    const memberJoin = await memberAgent.post(`/api/v1/meetings/${meetingCode}/join`).send({ displayName: 'Joined Member' });
    assert.equal(memberJoin.status, 200);
    const memberIdentity = memberJoin.body.data.participant.participantIdentity;

    // Drafter without admin_intervention permission is denied
    const drafterIntDenied = await memberAgent
      .post(`/api/v1/admin/support/interventions/${meetingCode}/start`)
      .send({ reason: 'Unauthorized test', password: 'Password123!' });
    assert.equal(drafterIntDenied.status, 403);

    // Owner without password step-up reauth gets 401 REAUTH_REQUIRED
    const missingReauth = await ownerAgent
      .post(`/api/v1/admin/support/interventions/${meetingCode}/start`)
      .send({ reason: 'Urgent call moderation assistance' });
    assert.equal(missingReauth.status, 401);
    assert.equal(missingReauth.body.error.code, 'REAUTH_REQUIRED');

    // Owner with valid password step-up starts transparent Intervention Session
    const intStart = await ownerAgent
      .post(`/api/v1/admin/support/interventions/${meetingCode}/start`)
      .send({
        reason: 'Abuse report & frozen media troubleshooting',
        password: 'Password123!',
        durationMinutes: 15,
      });
    assert.equal(intStart.status, 201);
    const sessionId = intStart.body.data.session._id;

    // Visible Administrator badge participant exists (non-covert, cannot publish audio/video)
    const mtgDoc = await Meeting.findOne({ meetingCode });
    const adminBadge = await MeetingParticipant.findOne({ meetingId: mtgDoc._id, isObserver: true });
    assert.ok(adminBadge);
    assert.match(adminBadge.displayName, /^Administrator \(/);
    assert.equal(adminBadge.canSpeak, false);
    assert.equal(adminBadge.canShareVideo, false);

    // Diagnostics + moderation actions work & emit audit logs
    const diagRes = await ownerAgent.get(`/api/v1/admin/support/interventions/${sessionId}/diagnostics`);
    assert.equal(diagRes.status, 200);
    assert.ok(diagRes.body.data.participants.length >= 2);

    const muteRes = await ownerAgent
      .post(`/api/v1/admin/support/interventions/${sessionId}/action`)
      .send({ action: 'mute_participant', targetIdentity: memberIdentity, reason: 'Audio disruption' });
    assert.equal(muteRes.status, 200);

    const lockRes = await ownerAgent
      .post(`/api/v1/admin/support/interventions/${sessionId}/action`)
      .send({ action: 'lock_meeting', reason: 'Prevent unauthorized entry' });
    assert.equal(lockRes.status, 200);

    const auditEntry = await MeetingAuditEvent.findOne({
      meetingId: mtgDoc._id,
      action: 'admin_intervention.mute_participant',
    });
    assert.ok(auditEntry);

    const adminAudit = await AdminAuditLog.findOne({ action: 'support.intervention_started', targetId: meetingCode });
    assert.ok(adminAudit);

    // Expiry check enforces time boundary
    await SupportAccessSession.updateOne(
      { _id: sessionId },
      { $set: { expiresAt: new Date(Date.now() - 5000) } }
    );
    const expiredRes = await ownerAgent.get(`/api/v1/admin/support/interventions/${sessionId}/diagnostics`);
    assert.equal(expiredRes.status, 403);
    assert.equal(expiredRes.body.error.code, 'INTERVENTION_EXPIRED');
  });
});
