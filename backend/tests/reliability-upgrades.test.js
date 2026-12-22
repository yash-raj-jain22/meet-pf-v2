import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
process.env.CLOUDINARY_API_KEY = 'demo-api-key';
process.env.CLOUDINARY_API_SECRET = 'demo-api-secret-12345';

const { connectDatabase, disconnectDatabase } = await import('../src/database/connect.js');
const { createApp } = await import('../src/app.js');
const { initSocketServer } = await import('../src/socket/index.js');
const { Meeting, MeetingParticipant, Transcript, User } = await import('../src/database/models/index.js');
const {
  finalizeParticipantDeparture,
  handleLiveKitPresenceEvent,
  handleSocketDisconnected,
  recordHeartbeat,
} = await import('../src/services/presenceService.js');
const { getSignedAuthenticatedUrl } = await import('../src/services/cloudinaryService.js');
const { updateStoragePolicy } = await import('../src/services/storage/storageConfigService.js');

let mongod;
let app;
let httpServer;
let ioServer;
let baseUrl;

describe('Meridian Master Bug Fix & Quality Upgrades', () => {
  let ownerCookies;
  let ownerUser;
  let meetingCode;
  let meetingDoc;
  let hostMeetingToken;

  before(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDatabase(mongod.getUri());
    app = createApp();
    httpServer = http.createServer(app);
    ioServer = initSocketServer(httpServer);
    await new Promise((resolve) => httpServer.listen(0, resolve));
    const { port } = httpServer.address();
    baseUrl = `http://127.0.0.1:${port}`;

    const reg = await request(app).post('/api/v1/auth/register').send({
      name: 'Owner Host',
      email: 'owner.fixes@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(reg.status, 201);
    ownerCookies = reg.headers['set-cookie'];
    ownerUser = reg.body.data.user;

    const createRes = await request(app)
      .post('/api/v1/meetings')
      .set('Cookie', ownerCookies)
      .send({ title: 'Reliability & Branding Sync' });
    assert.equal(createRes.status, 201);
    meetingCode = createRes.body.data.meeting.meetingCode;
    meetingDoc = await Meeting.findOne({ meetingCode });

    const joinRes = await request(app)
      .post(`/api/v1/meetings/${meetingCode}/join`)
      .set('Cookie', ownerCookies)
      .send({});
    assert.equal(joinRes.status, 200);
    hostMeetingToken = joinRes.body.data.meetingSessionToken;
  });

  after(async () => {
    if (ioServer) ioServer.close();
    if (httpServer) await new Promise((resolve) => httpServer.close(resolve));
    await disconnectDatabase();
    if (mongod) await mongod.stop();
  });

  it('prevents departed participants from reappearing via late heartbeats, socket disconnects, or stale LiveKit webhooks', async () => {
    const guestJoin = await request(app)
      .post(`/api/v1/meetings/${meetingCode}/join`)
      .send({ displayName: 'Departing Guest' });
    assert.equal(guestJoin.status, 200);
    const guestIdentity = guestJoin.body.data.participant.participantIdentity;

    let p = await MeetingParticipant.findOne({ meetingId: meetingDoc._id, participantIdentity: guestIdentity });
    const initialVer = p.presenceVersion || 0;

    await finalizeParticipantDeparture(meetingDoc, p, { reason: 'left_button' });
    p = await MeetingParticipant.findById(p._id);
    assert.equal(p.status, 'left');
    assert.equal(p.presenceState, 'left');
    assert.ok(p.presenceVersion > initialVer);

    // Late heartbeat must NOT resurrect departed participant
    await recordHeartbeat(meetingDoc, p, { connectionQuality: 'good' });
    p = await MeetingParticipant.findById(p._id);
    assert.equal(p.status, 'left');
    assert.equal(p.presenceState, 'left');

    // Stale LiveKit participant_joined webhook (timestamp <= leftAt) must be ignored
    const staleEventRes = await handleLiveKitPresenceEvent({
      event: 'participant_joined',
      createdAt: Math.floor((new Date(p.leftAt).getTime() - 5000) / 1000),
      room: { name: meetingDoc.livekitRoomName },
      participant: { identity: guestIdentity },
    });
    assert.equal(staleEventRes, null);

    // Late socket disconnect cleanup must not flip status back to reconnecting
    await handleSocketDisconnected(ioServer, {
      id: 'stale-sock-1',
      data: { meetingCode, participantIdentity: guestIdentity, connectionId: 'tab-1' },
    });
    p = await MeetingParticipant.findById(p._id);
    assert.equal(p.status, 'left');
    assert.equal(p.presenceState, 'left');
  });

  it('infers MIME types for PPTX/ZIP/DOCX/audio attachments, blocks unsupported files, and signs raw downloads safely', async () => {
    const pptxSign = await request(app)
      .post('/api/v1/files/sign-upload')
      .set('Cookie', ownerCookies)
      .set('X-Meeting-Token', hostMeetingToken)
      .send({
        meetingCode,
        purpose: 'chat_attachment',
        fileName: 'Q4-Deck.pptx',
        mimeType: 'application/octet-stream',
        sizeBytes: 1024 * 450,
      });
    assert.equal(pptxSign.status, 200);
    assert.equal(pptxSign.body.data.resourceType, 'raw');
    assert.equal(
      pptxSign.body.data.effectiveMimeType,
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    );

    const zipSign = await request(app)
      .post('/api/v1/files/sign-upload')
      .set('Cookie', ownerCookies)
      .set('X-Meeting-Token', hostMeetingToken)
      .send({
        meetingCode,
        purpose: 'chat_attachment',
        fileName: 'assets.zip',
        mimeType: 'application/octet-stream',
        sizeBytes: 2048,
      });
    assert.equal(zipSign.status, 200);
    assert.equal(zipSign.body.data.effectiveMimeType, 'application/zip');

    const exeSign = await request(app)
      .post('/api/v1/files/sign-upload')
      .set('Cookie', ownerCookies)
      .set('X-Meeting-Token', hostMeetingToken)
      .send({
        meetingCode,
        purpose: 'chat_attachment',
        fileName: 'installer.exe',
        mimeType: 'application/octet-stream',
        sizeBytes: 1024,
      });
    assert.equal(exeSign.status, 400);

    const confirmed = await request(app)
      .post('/api/v1/files/confirm')
      .set('Cookie', ownerCookies)
      .set('X-Meeting-Token', hostMeetingToken)
      .send({
        meetingCode,
        publicId: pptxSign.body.data.publicId,
        resourceType: 'raw',
        originalName: '../../Q4:Deck?.pptx',
        mimeType: 'application/octet-stream',
        sizeBytes: 1024 * 450,
        format: 'pptx',
      });
    assert.equal(confirmed.status, 201);
    assert.equal(confirmed.body.data.file.originalName, '.._.._Q4_Deck_.pptx');

    const rawUrl = getSignedAuthenticatedUrl({
      publicId: pptxSign.body.data.publicId,
      resourceType: 'raw',
      deliveryType: 'authenticated',
      format: 'pptx',
      attachment: true,
    });
    assert.ok(rawUrl.startsWith('https://'));
    assert.doesNotMatch(rawUrl, /fl_attachment/);
  });

  it('deduplicates finalized caption segments in Transcript by segment id', async () => {
    const sock = ioClient(baseUrl, {
      auth: { meetingToken: hostMeetingToken },
      transports: ['websocket'],
    });
    await new Promise((resolve) => sock.on('connect', resolve));

    await new Promise((resolve) => {
      sock.emit('meeting:join_room', { meetingCode, meetingToken: hostMeetingToken, connectionId: 'cap-tab' }, resolve);
    });

    const segId = 'cap-unique-100';
    await new Promise((resolve) => {
      sock.emit(
        'caption:segment',
        { meetingCode, id: segId, text: 'Hello team', language: 'en-US', isFinal: true, saveToTranscript: true },
        resolve
      );
    });
    await new Promise((resolve) => {
      sock.emit(
        'caption:segment',
        { meetingCode, id: segId, text: 'Hello team updated', language: 'en-US', isFinal: true, saveToTranscript: true },
        resolve
      );
    });

    const transcript = await Transcript.findOne({ meetingId: meetingDoc._id });
    const matching = (transcript?.segments || []).filter((s) => s.id === segId);
    assert.equal(matching.length, 1);
    assert.equal(matching[0].text, 'Hello team updated');

    sock.disconnect();
  });

  it('persists custom Meridian recording branding config and returns it on recording start', async () => {
    await updateStoragePolicy(
      {
        recordingBranding: {
          brandName: 'Meridian Studio',
          tagline: 'Executive Briefing',
          accentColor: '#2563EB',
          showIntro: true,
          introDurationSec: 4,
          showOutro: true,
          outroDurationSec: 3,
          showWatermark: true,
        },
      },
      ownerUser._id
    );

    const startRes = await request(app)
      .post(`/api/v1/meetings/${meetingCode}/recordings/start`)
      .set('Cookie', ownerCookies)
      .set('X-Meeting-Token', hostMeetingToken)
      .send({
        mode: 'video',
        destination: 'app_storage',
        preferClientCapture: true,
      });
    assert.equal(startRes.status, 201);
    assert.equal(startRes.body.data.branding.brandName, 'Meridian Studio');
    assert.equal(startRes.body.data.branding.tagline, 'Executive Briefing');
    assert.equal(startRes.body.data.branding.introDurationSec, 4);
    assert.equal(startRes.body.data.branding.outroDurationSec, 3);
  });
});
