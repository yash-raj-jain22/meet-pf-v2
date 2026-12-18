import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';

const { connectDatabase, disconnectDatabase } = await import('../src/database/connect.js');
const { createApp } = await import('../src/app.js');
const { createNotification } = await import('../src/services/notificationService.js');
const { User, MeetingTemplate, MeetingNote } = await import('../src/database/models/index.js');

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

describe('Phase 4: Templates, Private Meeting Notes, Archive/Delete & Preferences', () => {
  it('auto-seeds default templates, creates custom template, and starts a meeting applying template settings', async () => {
    const regHost = await request(baseUrl).post('/api/v1/auth/register').send({
      name: 'Template Host',
      email: 'tplhost@example.com',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    const hostToken = regHost.body.data.accessToken;

    // 1. Default templates seeded on first GET
    const listRes = await request(baseUrl)
      .get('/api/v1/templates')
      .set('Authorization', `Bearer ${hostToken}`);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.data.templates.length, 3);
    const names = listRes.body.data.templates.map((t) => t.name);
    assert.ok(names.includes('Standard meeting'));
    assert.ok(names.includes('Private meeting'));
    assert.ok(names.includes('Presentation meeting'));

    // 2. Create custom template
    const createTplRes = await request(baseUrl)
      .post('/api/v1/templates')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        name: 'Strict Briefing',
        description: 'Locked host-only briefing',
        settings: {
          accessPolicy: 'authenticated_only',
          waitingRoomEnabled: true,
          joinBeforeHost: false,
          muteOnEntry: true,
          defaultVideoOn: false,
          screenShareMode: 'host_only',
          defaultLayout: 'speaker',
          chatEnabled: true,
          allowPrivateChat: false,
        },
      });
    assert.equal(createTplRes.status, 201);
    const tplId = createTplRes.body.data.template._id;

    // 3. Create instant meeting using custom template
    const createMeetRes = await request(baseUrl)
      .post('/api/v1/meetings')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({ title: 'Templated Call', templateId: tplId });
    assert.equal(createMeetRes.status, 201);
    const meeting = createMeetRes.body.data.meeting;
    assert.equal(meeting.accessPolicy, 'authenticated_only');
    assert.equal(meeting.waitingRoomEnabled, true);
    assert.equal(meeting.joinBeforeHost, false);
    assert.equal(meeting.audioPolicy.muteOnEntry, true);
    assert.equal(meeting.screenSharePolicy.mode, 'host_only');
    assert.equal(meeting.chatPolicy.allowPrivate, false);

    // 4. Delete custom template cleanly
    const delTpl = await request(baseUrl)
      .delete(`/api/v1/templates/${tplId}`)
      .set('Authorization', `Bearer ${hostToken}`);
    assert.equal(delTpl.status, 200);
    const countLeft = await MeetingTemplate.countDocuments({ _id: tplId });
    assert.equal(countLeft, 0);
  });

  it('keeps personal meeting notes strictly private per user and supports history archive and delete', async () => {
    const regHost = await request(baseUrl).post('/api/v1/auth/register').send({
      name: 'Note Host',
      email: 'notehost@example.com',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    const hostToken = regHost.body.data.accessToken;

    const regGuest = await request(baseUrl).post('/api/v1/auth/register').send({
      name: 'Note Guest',
      email: 'noteguest@example.com',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    const guestToken = regGuest.body.data.accessToken;

    const regOutsider = await request(baseUrl).post('/api/v1/auth/register').send({
      name: 'Outsider User',
      email: 'outsider@example.com',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    const outsiderToken = regOutsider.body.data.accessToken;

    // Host creates and joins meeting
    const createRes = await request(baseUrl)
      .post('/api/v1/meetings')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({ title: 'Private Notes Sync' });
    const code = createRes.body.data.meeting.meetingCode;

    await request(baseUrl)
      .post(`/api/v1/meetings/${code}/join`)
      .set('Authorization', `Bearer ${hostToken}`)
      .send({});

    // Guest joins same meeting
    await request(baseUrl)
      .post(`/api/v1/meetings/${code}/join`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({});

    // Host saves personal note
    const putHostNote = await request(baseUrl)
      .put(`/api/v1/meetings/${code}/notes`)
      .set('Authorization', `Bearer ${hostToken}`)
      .send({ title: 'Private Followups', content: 'Only host should see this secret note' });
    assert.equal(putHostNote.status, 200);

    // Guest fetches note for same meeting -> must NOT see host's note
    const getGuestNote = await request(baseUrl)
      .get(`/api/v1/meetings/${code}/notes`)
      .set('Authorization', `Bearer ${guestToken}`);
    assert.equal(getGuestNote.status, 200);
    assert.equal(getGuestNote.body.data.note, null);

    // Guest writes their own isolated note
    const putGuestNote = await request(baseUrl)
      .put(`/api/v1/meetings/${code}/notes`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ title: 'Guest Action Items', content: 'Guest private memo' });
    assert.equal(putGuestNote.status, 200);

    // Verify Host still sees ONLY Host's note
    const getHostNote = await request(baseUrl)
      .get(`/api/v1/meetings/${code}/notes`)
      .set('Authorization', `Bearer ${hostToken}`);
    assert.equal(getHostNote.body.data.note.content, 'Only host should see this secret note');

    // Outsider who never joined gets 403
    const outsiderRes = await request(baseUrl)
      .get(`/api/v1/meetings/${code}/notes`)
      .set('Authorization', `Bearer ${outsiderToken}`);
    assert.equal(outsiderRes.status, 403);

    // Cannot delete live meeting record directly
    const deleteLiveRes = await request(baseUrl)
      .delete(`/api/v1/meetings/${code}`)
      .set('Authorization', `Bearer ${hostToken}`);
    assert.equal(deleteLiveRes.status, 400);

    // End meeting -> Guest archives from their history (host still sees it!)
    await request(baseUrl)
      .post(`/api/v1/meetings/${code}/end`)
      .set('Authorization', `Bearer ${hostToken}`)
      .send({});

    const archGuest = await request(baseUrl)
      .post(`/api/v1/meetings/${code}/archive`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ archived: true });
    assert.equal(archGuest.status, 200);

    const guestHistDefault = await request(baseUrl)
      .get('/api/v1/meetings/history')
      .set('Authorization', `Bearer ${guestToken}`);
    assert.equal(guestHistDefault.body.data.meetings.some((m) => m.meetingCode === code), false);

    const guestHistAll = await request(baseUrl)
      .get('/api/v1/meetings/history?includeArchived=1')
      .set('Authorization', `Bearer ${guestToken}`);
    assert.equal(guestHistAll.body.data.meetings.some((m) => m.meetingCode === code), true);

    // Non-host cannot permanently delete meeting record
    const guestDelete = await request(baseUrl)
      .delete(`/api/v1/meetings/${code}`)
      .set('Authorization', `Bearer ${guestToken}`);
    assert.equal(guestDelete.status, 403);

    // Host permanently deletes ended meeting -> cascades MeetingNote cleanup
    const hostDelete = await request(baseUrl)
      .delete(`/api/v1/meetings/${code}`)
      .set('Authorization', `Bearer ${hostToken}`);
    assert.equal(hostDelete.status, 200);
    const notesRemaining = await MeetingNote.countDocuments({
      meetingId: createRes.body.data.meeting.id,
    });
    assert.equal(notesRemaining, 0);
  });

  it('persists avatarUrl and respects notification in-app preferences & dedupeKey', async () => {
    const reg = await request(baseUrl).post('/api/v1/auth/register').send({
      name: 'Prefs User',
      email: 'prefsuser@example.com',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    const token = reg.body.data.accessToken;
    const userId = reg.body.data.user.id;

    // Update profile picture URL
    const profRes = await request(baseUrl)
      .patch('/api/v1/users/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Prefs Updated', avatarUrl: 'https://example.com/avatar.png' });
    assert.equal(profRes.status, 200);
    assert.equal(profRes.body.data.user.avatarUrl, 'https://example.com/avatar.png');

    // Dedupe works
    const n1 = await createNotification({
      userId,
      type: 'recording_ready',
      title: 'Recording ready',
      body: 'Ready now',
      dedupeKey: 'rec:test:1',
    });
    const n2 = await createNotification({
      userId,
      type: 'recording_ready',
      title: 'Recording ready',
      body: 'Duplicate suppressed',
      dedupeKey: 'rec:test:1',
    });
    assert.equal(String(n1._id), String(n2._id));

    // Disabling inAppEnabled skips non-security in-app alerts, while security_alert still delivers
    await request(baseUrl)
      .patch('/api/v1/users/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({ notifications: { inAppEnabled: false, emailEnabled: false } });

    const skipped = await createNotification({
      userId,
      type: 'meeting_invite',
      title: 'Skipped invite',
      body: 'Should be suppressed by user pref',
    });
    assert.equal(skipped, null);

    const security = await createNotification({
      userId,
      type: 'security_alert',
      title: 'New sign-in detected',
      body: 'Security notices bypass suppression',
    });
    assert.ok(security?._id);

    const dbUser = await User.findById(userId);
    assert.equal(dbUser.preferences.notifications.emailEnabled, false);
  });
});
