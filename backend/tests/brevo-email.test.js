import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.BREVO_SMTP_USER = 'test-smtp-user';
process.env.BREVO_SMTP_KEY = 'test-smtp-key';
process.env.BREVO_SENDER_EMAIL = 'noreply@meridian.local';

const { connectDatabase, disconnectDatabase } = await import('../src/database/connect.js');
const { createApp } = await import('../src/app.js');
const { setEmailTransportOverride, buildMeetingInviteEmail } = await import('../src/services/emailService.js');
const { processSingleJob } = await import('../src/workers/jobRunner.js');
const { sha256 } = await import('../src/utils/crypto.js');
const { User } = await import('../src/database/models/index.js');

let mongod;
let httpServer;
let baseUrl;
const sentMail = [];

before(async () => {
  mongod = await MongoMemoryServer.create();
  await connectDatabase(mongod.getUri());
  const app = createApp();
  httpServer = http.createServer(app);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
  setEmailTransportOverride(null);
  if (httpServer) {
    httpServer.closeAllConnections?.();
    await new Promise((resolve) => httpServer.close(resolve));
  }
  await disconnectDatabase();
  if (mongod) await mongod.stop();
});

describe('Phase 2: Brevo Email Service & Password Reset', () => {
  it('reports brevo capability cleanly in health endpoint without exposing secrets', async () => {
    const res = await request(baseUrl).get('/api/v1/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.capabilities.brevo, true);
    assert.equal(res.body.data.capabilities.resend, undefined);
  });

  it('sends scheduling invites with ICS attachments via Brevo transport and handles forgot/reset password', async () => {
    setEmailTransportOverride({
      async sendMail(mail) {
        sentMail.push(mail);
        return { messageId: `mock-${sentMail.length}`, accepted: [mail.to] };
      },
      async verify() {
        return true;
      },
    });

    const agent = request.agent(baseUrl);
    await agent.post('/api/v1/auth/register').send({
      name: 'Email Host',
      email: 'emailhost@example.com',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });

    const schedRes = await agent.post('/api/v1/scheduling').send({
      title: 'Brevo Verification Call',
      startTime: new Date(Date.now() + 3600 * 1000).toISOString(),
      durationMinutes: 30,
      timezone: 'UTC',
      invitees: [{ email: 'invitee@example.com', name: 'Invitee' }],
    });
    assert.equal(schedRes.status, 201);

    // Process queued confirmation + invite emails
    while (await processSingleJob()) {
      // drain queue
    }

    assert.ok(sentMail.length >= 2);
    const inviteMail = sentMail.find((m) => m.to.includes('invitee@example.com'));
    assert.ok(inviteMail);
    assert.ok(inviteMail.subject.includes('Brevo Verification Call'));
    assert.equal(inviteMail.attachments?.[0]?.contentType, 'text/calendar; charset=utf-8');

    // Forgot & reset password flow
    const forgotRes = await request(baseUrl)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'emailhost@example.com' });
    assert.equal(forgotRes.status, 200);

    while (await processSingleJob()) {
      // drain queue
    }
    const resetMail = sentMail.find((m) => m.subject.includes('Reset your Meridian password'));
    assert.ok(resetMail);
    const match = resetMail.text.match(/token=([a-f0-9]+)/i);
    assert.ok(match, 'Reset URL token should be present in email');

    const resetRes = await request(baseUrl)
      .post('/api/v1/auth/reset-password')
      .send({ token: match[1], newPassword: 'NewStrongPassword456!' });
    assert.equal(resetRes.status, 200);

    // Verify new password logs in cleanly
    const loginRes = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email: 'emailhost@example.com', password: 'NewStrongPassword456!' });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.data.user.email, 'emailhost@example.com');

    // Check reset token was cleared
    const u = await User.findOne({ email: 'emailhost@example.com' }).select('+passwordReset.tokenHash');
    assert.equal(u.passwordReset.tokenHash, '');
    assert.ok(sha256('x'));
    assert.ok(buildMeetingInviteEmail({ title: 'T', hostName: 'H', meetingCode: 'abc-defg-hij', joinUrl: 'https://x' }).html);
  });

  it('handles Brevo SMTP delivery failures gracefully without crashing meeting scheduling', async () => {
    setEmailTransportOverride({
      async sendMail() {
        throw new Error('SMTP connection timeout');
      },
      async verify() {
        return false;
      },
    });

    const agent = request.agent(baseUrl);
    await agent.post('/api/v1/auth/login').send({
      email: 'emailhost@example.com',
      password: 'NewStrongPassword456!',
    });

    const schedRes = await agent.post('/api/v1/scheduling').send({
      title: 'Resilient Meeting',
      startTime: new Date(Date.now() + 7200 * 1000).toISOString(),
      durationMinutes: 30,
      timezone: 'UTC',
      invitees: [{ email: 'someone@example.com' }],
    });
    // Scheduling succeeds even when SMTP fails
    assert.equal(schedRes.status, 201);

    // Job runner retries cleanly instead of throwing
    const ran = await processSingleJob();
    assert.equal(ran, true);
  });
});
