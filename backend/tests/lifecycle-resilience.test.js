import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.LIVEKIT_URL = 'wss://test-livekit.example.com';
process.env.LIVEKIT_API_KEY = 'devkey1234567890';
process.env.LIVEKIT_API_SECRET = 'devsecret1234567890abcdef';
process.env.EGRESS_S3_BUCKET = 'meridian-egress-test';
process.env.EGRESS_S3_REGION = 'us-east-1';
process.env.EGRESS_S3_ACCESS_KEY = 's3-access-test';
process.env.EGRESS_S3_SECRET_KEY = 's3-secret-test';

const { connectDatabase, disconnectDatabase } = await import('../src/database/connect.js');
const { createApp } = await import('../src/app.js');
const { initSocketServer } = await import('../src/socket/index.js');
const { BackgroundJob, Meeting, MeetingParticipant, Recording } = await import(
  '../src/database/models/index.js'
);
const { setLiveKitTestHandlers } = await import('../src/services/livekitService.js');
const { setGoogleDriveTestHandlers } = await import('../src/services/googleDriveService.js');
const { setEmailTransportOverride } = await import('../src/services/emailService.js');
const { processEgressEndedInfo } = await import('../src/modules/recordings/recordings.routes.js');
const { processSingleJob } = await import('../src/workers/jobRunner.js');

let mongod;
let httpServer;
let ioServer;
let baseUrl;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await connectDatabase(mongod.getUri());
  setEmailTransportOverride({
    sendMail: async (mail) => ({ messageId: `mock-${Date.now()}`, accepted: [mail.to] }),
  });
  const app = createApp();
  httpServer = http.createServer(app);
  ioServer = initSocketServer(httpServer);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
  setLiveKitTestHandlers(null);
  setGoogleDriveTestHandlers(null);
  setEmailTransportOverride(null);
  ioServer?.close();
  if (httpServer) {
    httpServer.closeAllConnections?.();
    await new Promise((resolve) => httpServer.close(resolve));
  }
  await disconnectDatabase();
  if (mongod) await mongod.stop();
});

function connectSocket(meetingToken, tabSessionId) {
  const sock = ioClient(baseUrl, {
    auth: { meetingToken, ...(tabSessionId ? { tabSessionId } : {}) },
    transports: ['websocket'],
    reconnection: false,
  });
  return new Promise((resolve, reject) => {
    sock.on('connect', () => resolve(sock));
    sock.on('connect_error', reject);
  });
}

function onceEvent(sock, event, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Timed out waiting for socket event: ${event}`)), timeoutMs);
    sock.once(event, (data) => {
      clearTimeout(t);
      resolve(data);
    });
  });
}

describe('Priorities 4, 5 & 6: Screen-Share Cleanup, Atomic Egress Locking & Background Worker Recovery', () => {
  let hostAgent;
  let viewerAgent;

  before(async () => {
    hostAgent = request.agent(baseUrl);
    viewerAgent = request.agent(baseUrl);

    const r1 = await hostAgent.post('/api/v1/auth/register').send({
      name: 'Presenter Host',
      email: 'presenter.resilience@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(r1.status, 201);

    const r2 = await viewerAgent.post('/api/v1/auth/register').send({
      name: 'Viewer Alice',
      email: 'viewer.resilience@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(r2.status, 201);

    setGoogleDriveTestHandlers({
      buildAuthUrl: ({ state }) =>
        `https://accounts.google.com/o/oauth2/v2/auth?state=${encodeURIComponent(state)}`,
      exchangeCode: async () => ({
        tokens: {
          access_token: 'acc-resilience',
          refresh_token: 'ref-resilience-secret',
          expiry_date: Date.now() + 3600_000,
          scope: 'https://www.googleapis.com/auth/drive.file',
        },
        email: 'presenter.drive@gmail.com',
        googleSub: 'g-res-1',
      }),
      getAccessToken: async () => 'acc-resilience',
      createFolder: async (_uid, name) => ({ id: 'folder-res-1', name }),
      findFileByRecordingId: async () => null,
      uploadFromUrl: async ({ recordingId }) => ({
        id: `drive-res-${recordingId}`,
        name: 'MeetingRecording.mp4',
        sizeBytes: 2_450_000,
        webViewLink: `https://drive.google.com/file/d/drive-res-${recordingId}/view`,
        email: 'presenter.drive@gmail.com',
      }),
    });

    const authUrlRes = await hostAgent.post('/api/v1/integrations/google-drive/connect-url').send({});
    const state = new URL(authUrlRes.body.data.authUrl).searchParams.get('state');
    await request(baseUrl).get(
      `/api/v1/integrations/google-drive/callback?code=ok&state=${encodeURIComponent(state)}`
    );
  });

  it('clears screen-sharing state immediately when sharing tab closes or refreshes while keeping other tab alive', async () => {
    const createRes = await hostAgent.post('/api/v1/meetings').send({ title: 'Screen Share Lifecycle' });
    assert.equal(createRes.status, 201);
    const code = createRes.body.data.meeting.meetingCode;

    const hostJoin = await hostAgent.post(`/api/v1/meetings/${code}/join`).send({});
    const hostTok = hostJoin.body.data.meetingSessionToken;
    const hostId = hostJoin.body.data.participant.participantIdentity;

    const viewerJoin = await viewerAgent.post(`/api/v1/meetings/${code}/join`).send({});
    const viewerTok = viewerJoin.body.data.meetingSessionToken;

    const hostTab1 = await connectSocket(hostTok, 'tab-presenter-1');
    const hostTab2 = await connectSocket(hostTok, 'tab-viewer-2');
    const viewerSock = await connectSocket(viewerTok, 'tab-alice-1');

    try {
      await hostTab1.emitWithAck('meeting:join_room', { meetingCode: code, connectionId: 'tab-presenter-1' });
      await hostTab2.emitWithAck('meeting:join_room', { meetingCode: code, connectionId: 'tab-viewer-2' });
      await viewerSock.emitWithAck('meeting:join_room', { meetingCode: code, connectionId: 'tab-alice-1' });

      // Start screen sharing specifically from Tab 1
      const shareStartPromise = onceEvent(viewerSock, 'screenshare:started');
      const shareAck = await hostTab1.emitWithAck('screenshare:state', {
        meetingCode: code,
        sharing: true,
        connectionId: 'tab-presenter-1',
      });
      assert.equal(shareAck.ok, true);
      await shareStartPromise;

      // Closing non-sharing Tab 2 MUST keep host connected and MUST keep Tab 1's screen share active
      hostTab2.disconnect();
      await new Promise((r) => setTimeout(r, 80));

      let meetingDoc = await Meeting.findOne({ meetingCode: code });
      let hostPart = await MeetingParticipant.findOne({ meetingId: meetingDoc._id, participantIdentity: hostId });
      assert.equal(hostPart.presenceState, 'connected');
      assert.equal(hostPart.isScreenSharing, true);
      assert.equal(meetingDoc.screenSharePolicy.activeSharerIdentity, hostId);
      assert.equal(meetingDoc.screenSharePolicy.activeSharerConnectionId, 'tab-presenter-1');

      // Unexpectedly closing Tab 1 WITHOUT beacon (unload: false) MUST immediately stop screen sharing
      const shareStopPromise = onceEvent(viewerSock, 'screenshare:stopped');
      hostTab1.disconnect();
      const stopEvt = await shareStopPromise;
      assert.equal(stopEvt.participantIdentity, hostId);

      meetingDoc = await Meeting.findOne({ meetingCode: code });
      hostPart = await MeetingParticipant.findOne({ meetingId: meetingDoc._id, participantIdentity: hostId });
      assert.equal(hostPart.isScreenSharing, false);
      assert.equal(meetingDoc.screenSharePolicy.activeSharerIdentity, '');

      // Now simulate same-tab F5 refresh while sharing: reconnect with SAME connectionId clears stale share
      const hostTabRefresh = await connectSocket(hostTok, 'tab-presenter-refresh');
      await hostTabRefresh.emitWithAck('meeting:join_room', {
        meetingCode: code,
        connectionId: 'tab-presenter-refresh',
      });
      await hostTabRefresh.emitWithAck('screenshare:state', {
        meetingCode: code,
        sharing: true,
        connectionId: 'tab-presenter-refresh',
      });
      // Re-open with same connectionId before previous disconnect finishes
      const hostTabRefreshAfter = await connectSocket(hostTok, 'tab-presenter-refresh');
      const stopOnRefreshPromise = onceEvent(viewerSock, 'screenshare:stopped');
      await hostTabRefreshAfter.emitWithAck('meeting:join_room', {
        meetingCode: code,
        connectionId: 'tab-presenter-refresh',
      });
      await stopOnRefreshPromise;

      hostTabRefresh.disconnect();
      hostTabRefreshAfter.disconnect();
    } finally {
      hostTab1.disconnect();
      hostTab2.disconnect();
      viewerSock.disconnect();
    }
  });

  it('prevents duplicate concurrent Egress jobs across tabs, handles duplicate webhooks idempotently, and uploads via Drive worker with zero connected clients', async () => {
    let egressStarts = 0;
    let egressStops = 0;
    let egressCompletedPoll = false;

    setLiveKitTestHandlers({
      startEgress: async ({ meetingCode, recordingId }) => {
        egressStarts += 1;
        // Simulate real network latency to exercise concurrent start race protection
        await new Promise((r) => setTimeout(r, 40));
        return {
          egressId: `EG_RES_${recordingId}`,
          s3Bucket: 'meridian-egress-test',
          s3Key: `recordings/${meetingCode}/${recordingId}.mp4`,
          format: 'mp4',
        };
      },
      stopEgress: async () => {
        egressStops += 1;
        return {};
      },
      getEgressInfo: async (egressId) =>
        egressCompletedPoll
          ? {
              egressId,
              status: 3, // EgressStatus.EGRESS_COMPLETE
              fileResults: [{ size: 3_000_000, duration: 25_000_000_000, location: 'https://s3.example.com/eg-complete.mp4' }],
            }
          : { egressId, status: 1 }, // EGRESS_ACTIVE
    });

    const createRes = await hostAgent.post('/api/v1/meetings').send({ title: 'Atomic Recording Room' });
    const code = createRes.body.data.meeting.meetingCode;
    const hostJoin = await hostAgent.post(`/api/v1/meetings/${code}/join`).send({});
    const hostTok = hostJoin.body.data.meetingSessionToken;

    // Two tabs simultaneously click Record!
    const [resA, resB] = await Promise.all([
      hostAgent
        .post(`/api/v1/meetings/${code}/recordings/start`)
        .set('X-Meeting-Token', hostTok)
        .send({ destination: 'google_drive', mode: 'video' }),
      hostAgent
        .post(`/api/v1/meetings/${code}/recordings/start`)
        .set('X-Meeting-Token', hostTok)
        .send({ destination: 'google_drive', mode: 'video' }),
    ]);

    assert.equal(egressStarts, 1, 'Atomic lock must guarantee only ONE Egress job starts');
    assert.ok([200, 201].includes(resA.status));
    assert.ok([200, 201].includes(resB.status));
    assert.equal(String(resA.body.data.recording._id), String(resB.body.data.recording._id));
    assert.equal(Boolean(resA.body.data.alreadyActive) !== Boolean(resB.body.data.alreadyActive), true);

    const recId = resA.body.data.recording._id;
    const egressId = resA.body.data.recording.egressId;

    // Host refreshes/leaves completely before recording finishes
    await hostAgent.post(`/api/v1/meetings/${code}/recordings/stop`).set('X-Meeting-Token', hostTok);
    assert.equal(egressStops, 1);
    await hostAgent.post(`/api/v1/meetings/${code}/leave`).set('X-Meeting-Token', hostTok);

    // LiveKit delivers egress_ended webhook TWICE concurrently while ZERO tabs are connected
    await Promise.all([
      processEgressEndedInfo({
        egressId,
        status: 3,
        fileResults: [
          {
            size: 2_450_000,
            duration: 18_000_000_000,
            location: 'https://s3.example.com/final.mp4',
          },
        ],
      }),
      processEgressEndedInfo({
        egressId,
        status: 3,
        fileResults: [
          {
            size: 2_450_000,
            duration: 18_000_000_000,
            location: 'https://s3.example.com/final.mp4',
          },
        ],
      }),
    ]);

    const jobCount = await BackgroundJob.countDocuments({ idempotencyKey: `process-rec:${recId}` });
    assert.equal(jobCount, 1, 'Duplicate egress_ended webhooks must enqueue exactly one job');

    // Standalone worker executes job even though host left and closed all tabs
    while (await processSingleJob()) {}

    const finished = await Recording.findById(recId);
    assert.equal(finished.uploadStatus, 'completed');
    assert.equal(finished.driveFileId, `drive-res-${recId}`);
    assert.equal(finished.status, 'ready');

    // Sending duplicate egress_ended callback AFTER upload completed MUST NOT reset uploadStatus to pending!
    await processEgressEndedInfo({
      egressId,
      status: 3,
      fileResults: [{ size: 2_450_000, duration: 18_000_000_000, location: 'https://s3.example.com/final.mp4' }],
    });
    const afterLateWebhook = await Recording.findById(recId);
    assert.equal(afterLateWebhook.uploadStatus, 'completed');

    // Simulate crash-recovery: create second recording whose webhook was MISSED, then recovered via /state poll + findDriveFileByRecordingId dedupe
    const createRes2 = await hostAgent.post('/api/v1/meetings').send({ title: 'Missed Webhook Recovery' });
    const code2 = createRes2.body.data.meeting.meetingCode;
    const join2 = await hostAgent.post(`/api/v1/meetings/${code2}/join`).send({});
    const tok2 = join2.body.data.meetingSessionToken;

    const start2 = await hostAgent
      .post(`/api/v1/meetings/${code2}/recordings/start`)
      .set('X-Meeting-Token', tok2)
      .send({ destination: 'google_drive', mode: 'video' });
    const rec2Id = start2.body.data.recording._id;

    // Egress completed on LiveKit side without webhook hitting backend; host refreshes page -> GET /state reconciles it!
    egressCompletedPoll = true;
    const stateRes = await hostAgent.get(`/api/v1/meetings/${code2}/state`).set('X-Meeting-Token', tok2);
    assert.equal(stateRes.status, 200);
    assert.equal(stateRes.body.data.meeting.recordingState, 'idle');

    // Verify crash recovery deduplicates if Drive file already existed
    setGoogleDriveTestHandlers({
      findFileByRecordingId: async (_uid, id) => ({
        id: `already-uploaded-${id}`,
        name: 'RecoveredClip.mp4',
        sizeBytes: 3_000_000,
        webViewLink: `https://drive.google.com/file/d/already-uploaded-${id}/view`,
      }),
      uploadFromUrl: async () => {
        throw new Error('Must NOT re-upload when Drive already has file matching meridianRecordingId!');
      },
    });
    while (await processSingleJob()) {}

    const rec2Done = await Recording.findById(rec2Id);
    assert.equal(rec2Done.uploadStatus, 'completed');
    assert.equal(rec2Done.driveFileId, `already-uploaded-${rec2Id}`);
  });
});
