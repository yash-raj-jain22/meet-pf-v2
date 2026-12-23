import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.CRON_SECRET = 'test-cron-secret-123456';
process.env.BREVO_WEBHOOK_SECRET = 'test-brevo-wh-secret-123456';

const { connectDatabase, disconnectDatabase } = await import('../src/database/connect.js');
const { createApp } = await import('../src/app.js');
const {
  EmailLog,
  MeetingReminder,
  Notification,
  ScheduledMeeting,
  User,
} = await import('../src/database/models/index.js');
const { setEmailTransportOverride } = await import('../src/services/emailService.js');
const { invalidateReminderConfigCache } = await import(
  '../src/services/reminderConfigService.js'
);
const { processDueReminders, syncMeetingReminders } = await import(
  '../src/services/reminderService.js'
);
const { zonedWallTimeToUtcDate } = await import('../src/utils/timezone.js');

let mongod;
let httpServer;
let baseUrl;
const sentEmails = [];
let shouldFailEmail = false;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await connectDatabase(mongod.getUri());

  setEmailTransportOverride({
    sendMail: async (mail) => {
      if (shouldFailEmail) {
        const err = new Error('Simulated Brevo temporary outage');
        err.statusCode = 503;
        throw err;
      }
      sentEmails.push(mail);
      return {
        messageId: `<rem-msg-${sentEmails.length}@brevo.test>`,
        accepted: [mail.to],
      };
    },
  });

  const app = createApp();
  httpServer = http.createServer(app);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
  setEmailTransportOverride(null);
  invalidateReminderConfigCache();
  if (httpServer) {
    httpServer.closeAllConnections?.();
    await new Promise((resolve) => httpServer.close(resolve));
  }
  await disconnectDatabase();
  if (mongod) await mongod.stop();
});

describe('Meeting Reminders & Notification Reliability System', () => {
  let ownerAgent;
  let memberAgent;
  let ownerUser;
  let memberUser;

  before(async () => {
    ownerAgent = request.agent(baseUrl);
    memberAgent = request.agent(baseUrl);

    const r1 = await ownerAgent.post('/api/v1/auth/register').send({
      name: 'Owner Priya',
      email: 'owner.rem@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(r1.status, 201);
    ownerUser = r1.body.data.user;

    const r2 = await memberAgent.post('/api/v1/auth/register').send({
      name: 'Member Kenji',
      email: 'kenji.rem@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(r2.status, 201);
    memberUser = r2.body.data.user;
  });

  it('converts IANA local wall-clock times accurately across standard & DST boundaries', () => {
    // 2026-01-15 10:00 America/New_York (EST = UTC-5) -> 15:00 UTC
    const winterUtc = zonedWallTimeToUtcDate('2026-01-15T10:00', 'America/New_York');
    assert.equal(winterUtc.toISOString(), '2026-01-15T15:00:00.000Z');

    // 2026-07-15 10:00 America/New_York (EDT = UTC-4) -> 14:00 UTC
    const summerUtc = zonedWallTimeToUtcDate('2026-07-15T10:00', 'America/New_York');
    assert.equal(summerUtc.toISOString(), '2026-07-15T14:00:00.000Z');

    // Asia/Kolkata (UTC+5:30) 2026-07-15 14:30 -> 09:00 UTC
    const istUtc = zonedWallTimeToUtcDate('2026-07-15T14:30', 'Asia/Kolkata');
    assert.equal(istUtc.toISOString(), '2026-07-15T09:00:00.000Z');
  });

  it('respects user default timings/timezone, meeting-specific overrides, reschedules, invitee removals, and cancellation', async () => {
    // Configure Owner (NY) and Member (Tokyo) personal preferences
    const pref1 = await ownerAgent.patch('/api/v1/users/preferences').send({
      notifications: {
        meetingRemindersEnabled: true,
        emailEnabled: true,
        inAppEnabled: true,
        browserNotifications: true,
        reminderTimings: [30, 10],
        timezone: 'America/New_York',
      },
    });
    assert.equal(pref1.status, 200);

    const pref2 = await memberAgent.patch('/api/v1/users/preferences').send({
      notifications: {
        meetingRemindersEnabled: true,
        emailEnabled: true,
        inAppEnabled: true,
        reminderTimings: [15],
        timezone: 'Asia/Tokyo',
      },
    });
    assert.equal(pref2.status, 200);

    // Schedule meeting 2 hours from now using default reminder mode
    const startA = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const createRes = await ownerAgent.post('/api/v1/scheduling').send({
      title: 'Cross-Timezone Review',
      startTime: startA,
      durationMinutes: 60,
      timezone: 'America/New_York',
      invitees: [
        { email: memberUser.email, name: memberUser.name },
        { email: 'external.guest@example.com', name: 'Ext' },
      ],
      reminderConfig: { mode: 'default' },
    });
    assert.equal(createRes.status, 201);
    const sched = createRes.body.data.scheduledMeeting;

    // Owner should have 30m & 10m across email + in_app + browser (6 pending rows)
    const ownerRems = await MeetingReminder.find({
      scheduledMeetingId: sched._id,
      userId: ownerUser.id || ownerUser._id,
      status: 'pending',
    }).lean();
    assert.equal(ownerRems.length, 6);
    assert.ok(ownerRems.every((r) => r.recipientTimezone === 'America/New_York'));

    // Member should use their OWN [15] min default and Asia/Tokyo timezone!
    const memberRems = await MeetingReminder.find({
      scheduledMeetingId: sched._id,
      userId: memberUser.id || memberUser._id,
      status: 'pending',
    }).lean();
    assert.equal(memberRems.length, 2); // email + in_app (browser is false for member)
    assert.equal(memberRems[0].minutesBefore, 15);
    assert.equal(memberRems[0].recipientTimezone, 'Asia/Tokyo');

    // Edit unrelated field (description) -> must NOT overwrite default reminderConfig or lose pending jobs
    const patchDesc = await ownerAgent
      .patch(`/api/v1/scheduling/${sched._id}`)
      .send({ description: 'Updated agenda only' });
    assert.equal(patchDesc.status, 200);
    assert.equal(patchDesc.body.data.scheduledMeeting.reminderConfig.mode, 'default');

    // Override meeting-specific reminder to custom 5m email+in_app only
    const patchCustom = await ownerAgent.patch(`/api/v1/scheduling/${sched._id}`).send({
      reminderConfig: {
        mode: 'custom',
        timings: [5],
        channels: { email: true, inApp: true, browser: false },
      },
    });
    assert.equal(patchCustom.status, 200);
    const customPending = await MeetingReminder.find({
      scheduledMeetingId: sched._id,
      status: 'pending',
    }).lean();
    assert.ok(customPending.every((r) => r.minutesBefore === 5 && r.channel !== 'browser'));

    // User's own saved Settings defaults must NOT be overwritten
    const meRes = await ownerAgent.get('/api/v1/auth/me');
    assert.deepEqual(meRes.body.data.user.preferences.notifications.reminderTimings, [30, 10]);

    // Remove external guest -> cancels only external guest's pending reminder, keeps Owner & Member
    const patchRemoveInvitee = await ownerAgent
      .patch(`/api/v1/scheduling/${sched._id}`)
      .send({ invitees: [{ email: memberUser.email, name: memberUser.name }] });
    assert.equal(patchRemoveInvitee.status, 200);

    const extCancelled = await MeetingReminder.find({
      scheduledMeetingId: sched._id,
      recipientEmail: 'external.guest@example.com',
    }).lean();
    assert.ok(extCancelled.length > 0 && extCancelled.every((r) => r.status === 'cancelled'));

    const activeAfterRemoval = await MeetingReminder.find({
      scheduledMeetingId: sched._id,
      status: 'pending',
    }).lean();
    assert.ok(activeAfterRemoval.some((r) => r.recipientEmail === memberUser.email));

    // Reschedule meeting +1 hour -> old pending cancelled with 'rescheduled', new pending created at new scheduledFor
    const newStart = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();
    const reschedRes = await ownerAgent
      .patch(`/api/v1/scheduling/${sched._id}`)
      .send({ startTime: newStart });
    assert.equal(reschedRes.status, 200);

    const oldCancelled = await MeetingReminder.countDocuments({
      scheduledMeetingId: sched._id,
      status: 'cancelled',
      cancelReason: 'rescheduled',
    });
    assert.ok(oldCancelled > 0);

    const newPending = await MeetingReminder.find({
      scheduledMeetingId: sched._id,
      status: 'pending',
    }).lean();
    assert.equal(newPending.length, 4); // Owner (email+in_app) + Member (email+in_app) at 5m
    const expectedFor = new Date(newStart).getTime() - 5 * 60_000;
    assert.ok(Math.abs(new Date(newPending[0].scheduledFor).getTime() - expectedFor) < 1000);

    // Disable reminders individually for this meeting
    const disableOne = await ownerAgent
      .patch(`/api/v1/scheduling/${sched._id}`)
      .send({ reminderConfig: { mode: 'disabled' } });
    assert.equal(disableOne.status, 200);
    const pendingAfterDisable = await MeetingReminder.countDocuments({
      scheduledMeetingId: sched._id,
      status: 'pending',
    });
    assert.equal(pendingAfterDisable, 0);

    // Re-enable custom & then Cancel entire meeting -> all reminders cancelled cleanly
    await ownerAgent.patch(`/api/v1/scheduling/${sched._id}`).send({
      reminderConfig: { mode: 'custom', timings: [10], channels: { email: true, inApp: true } },
    });
    const delRes = await ownerAgent.delete(`/api/v1/scheduling/${sched._id}`);
    assert.equal(delRes.status, 200);

    const pendingAfterCancel = await MeetingReminder.countDocuments({
      scheduledMeetingId: sched._id,
      status: 'pending',
    });
    assert.equal(pendingAfterCancel, 0);
  });

  it('enforces global admin reminder controls, rejects unauthorized admin access, and exposes monitoring', async () => {
    // Non-owner member cannot access admin reminder endpoints
    const forbiddenRes = await memberAgent.get('/api/v1/admin/reminders/settings');
    assert.equal(forbiddenRes.status, 403);

    // Admin restricts availableTimings to [15, 5] and disables global email reminders
    const adminSave = await ownerAgent.patch('/api/v1/admin/reminders/settings').send({
      enabled: true,
      channels: { email: false, inApp: true, browser: true },
      availableTimings: [15, 5],
      defaultTimings: [15],
      maxRetryAttempts: 2,
      retryBackoffSeconds: 10,
    });
    assert.equal(adminSave.status, 200);
    assert.equal(adminSave.body.data.settings.channels.email, false);

    // User cannot bypass admin's availableTimings via preferences
    const badTimingPref = await memberAgent.patch('/api/v1/users/preferences').send({
      notifications: { reminderTimings: [60] },
    });
    assert.equal(badTimingPref.status, 400);

    // Scheduling a meeting while email reminders are globally disabled must NOT queue email reminders
    const futureStart = new Date(Date.now() + 90 * 60_000).toISOString();
    const schedRes = await ownerAgent.post('/api/v1/scheduling').send({
      title: 'Admin Policy Check',
      startTime: futureStart,
      durationMinutes: 30,
      timezone: 'UTC',
      reminderConfig: {
        mode: 'custom',
        timings: [15],
        channels: { email: true, inApp: true, browser: true },
      },
    });
    assert.equal(schedRes.status, 201);
    const createdId = schedRes.body.data.scheduledMeeting._id;

    const emailJobs = await MeetingReminder.countDocuments({
      scheduledMeetingId: createdId,
      channel: 'email',
      status: 'pending',
    });
    assert.equal(emailJobs, 0);

    const inAppJobs = await MeetingReminder.countDocuments({
      scheduledMeetingId: createdId,
      channel: 'in_app',
      status: 'pending',
    });
    assert.equal(inAppJobs, 1);

    // Admin re-enables email reminders & restores timings without overwriting user prefs
    const reEnable = await ownerAgent.patch('/api/v1/admin/reminders/settings').send({
      enabled: true,
      channels: { email: true, inApp: true, browser: true },
      availableTimings: [5, 10, 15, 30, 60, 120, 1440],
      defaultTimings: [15],
    });
    assert.equal(reEnable.status, 200);

    const emailJobsAfterEnable = await MeetingReminder.countDocuments({
      scheduledMeetingId: createdId,
      channel: 'email',
      status: 'pending',
    });
    assert.equal(emailJobsAfterEnable, 1);

    const monRes = await ownerAgent.get('/api/v1/admin/reminders/monitoring');
    assert.equal(monRes.status, 200);
    assert.ok(monRes.body.data.counts.total > 0);
    assert.ok(Array.isArray(monRes.body.data.nextScheduled));
  });

  it('prevents duplicate sends across concurrent workers, retries failures, recovers after restart, persists offline in-app notifications, and reconciles Brevo delivery', async () => {
    sentEmails.length = 0;
    shouldFailEmail = false;

    // Schedule a meeting 30m from now so 15m reminder is still future; then simulate due execution (backend wake/restart)
    const startSoon = new Date(Date.now() + 30 * 60_000).toISOString();
    const schedRes = await ownerAgent.post('/api/v1/scheduling').send({
      title: 'Atomic Worker & Webhook Sync',
      startTime: startSoon,
      durationMinutes: 45,
      timezone: 'America/New_York',
      invitees: [{ email: memberUser.email, name: memberUser.name }],
      reminderConfig: {
        mode: 'custom',
        timings: [15],
        channels: { email: true, inApp: true, browser: false },
      },
    });
    assert.equal(schedRes.status, 201);
    const sched = schedRes.body.data.scheduledMeeting;

    // Move scheduledFor back by 3 minutes to simulate due reminders waiting in MongoDB across a server restart
    await MeetingReminder.updateMany(
      { scheduledMeetingId: sched._id, status: 'pending' },
      { $set: { scheduledFor: new Date(Date.now() - 3 * 60_000) } }
    );

    // Concurrent multi-worker claim execution -> zero duplicate sends!
    const beforeSendCount = sentEmails.length;
    await Promise.all([
      processDueReminders({ workerId: 'worker-alpha' }),
      processDueReminders({ workerId: 'worker-beta' }),
    ]);

    const afterSendCount = sentEmails.length;
    assert.equal(afterSendCount - beforeSendCount, 2); // 1 email to host + 1 email to member

    // Offline member still receives persisted MongoDB In-App notification upon polling Notification Center
    const memberNotifs = await memberAgent.get('/api/v1/users/notifications');
    assert.equal(memberNotifs.status, 200);
    const remNotif = memberNotifs.body.data.notifications.find(
      (n) => n.type === 'meeting_reminder' && n.title.includes('Atomic Worker & Webhook Sync')
    );
    assert.ok(remNotif);
    assert.ok(remNotif.body.includes('Asia/Tokyo'));

    // Running sweep again produces 0 duplicates
    const dupSweep = await processDueReminders({ workerId: 'worker-gamma' });
    assert.equal(dupSweep.processed, 0);

    // Simulate temporary failure -> retry limit -> permanent fail -> admin retry & cron trigger
    const retryMeetingRes = await ownerAgent.post('/api/v1/scheduling').send({
      title: 'Failure Retry Test',
      startTime: new Date(Date.now() + 25 * 60_000).toISOString(),
      durationMinutes: 30,
      timezone: 'UTC',
      reminderConfig: {
        mode: 'custom',
        timings: [15],
        channels: { email: true, inApp: false, browser: false },
      },
    });
    const retrySched = retryMeetingRes.body.data.scheduledMeeting;
    await MeetingReminder.updateMany(
      { scheduledMeetingId: retrySched._id, status: 'pending' },
      { $set: { scheduledFor: new Date(Date.now() - 60_000) } }
    );

    shouldFailEmail = true;
    await processDueReminders({ workerId: 'worker-fail-1' });
    let failDoc = await MeetingReminder.findOne({ scheduledMeetingId: retrySched._id }).lean();
    assert.equal(failDoc.status, 'pending'); // First failure triggers retry schedule
    assert.equal(failDoc.attemptCount, 1);
    assert.ok(failDoc.lastError.includes('Simulated Brevo temporary outage'));

    // Force nextRetryAt due & exhaust maxAttempts (2 configured in previous test)
    await MeetingReminder.updateOne(
      { _id: failDoc._id },
      { $set: { nextRetryAt: new Date(Date.now() - 1000) } }
    );
    await processDueReminders({ workerId: 'worker-fail-2' });
    failDoc = await MeetingReminder.findById(failDoc._id).lean();
    assert.equal(failDoc.status, 'failed');
    assert.equal(failDoc.attemptCount, 2);

    // Admin retries the failed reminder, and cron webhook executes cleanly after recovery
    shouldFailEmail = false;
    const retryApi = await ownerAgent.post(`/api/v1/admin/reminders/${failDoc._id}/retry`);
    assert.equal(retryApi.status, 200);

    const badCron = await request(baseUrl).post('/api/v1/webhooks/cron/reminders');
    assert.equal(badCron.status, 401);

    const goodCron = await request(baseUrl)
      .post('/api/v1/webhooks/cron/reminders')
      .set('x-cron-secret', process.env.CRON_SECRET);
    assert.equal(goodCron.status, 200);

    const recoveredDoc = await MeetingReminder.findById(failDoc._id).lean();
    assert.equal(recoveredDoc.status, 'delivered');

    // Simulate accepted -> delivered Brevo webhook lifecycle explicitly
    const fakeMsgId = '<brevo-accepted-check-999@brevo.test>';
    const logCreated = await EmailLog.create({
      messageId: fakeMsgId,
      to: 'webhook-test@meridian.local',
      subject: 'Reminder Check',
      category: 'meeting_reminder',
      provider: 'brevo',
      status: 'accepted',
    });
    const acceptedRem = await MeetingReminder.create({
      scheduledMeetingId: retrySched._id,
      meetingCode: retrySched.meetingCode,
      meetingTitle: retrySched.title,
      meetingStartTime: retrySched.startTime,
      meetingEndTime: retrySched.endTime,
      recipientEmail: 'webhook-test@meridian.local',
      recipientRole: 'invitee',
      minutesBefore: 10,
      channel: 'email',
      scheduledFor: new Date(),
      status: 'accepted',
      deliveryResult: { messageId: fakeMsgId, emailLogId: logCreated._id, provider: 'brevo' },
      idempotencyKey: `rem-wh-check-${Date.now()}`,
    });

    const whRes = await request(baseUrl)
      .post('/api/v1/webhooks/brevo')
      .set('x-brevo-webhook-secret', process.env.BREVO_WEBHOOK_SECRET)
      .send([{ event: 'delivered', 'message-id': fakeMsgId, email: 'webhook-test@meridian.local' }]);
    assert.equal(whRes.status, 200);

    const afterWhRem = await MeetingReminder.findById(acceptedRem._id).lean();
    assert.equal(afterWhRem.status, 'delivered');
    assert.ok(afterWhRem.deliveredAt);
  });
});
