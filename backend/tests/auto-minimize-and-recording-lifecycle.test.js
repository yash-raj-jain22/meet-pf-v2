import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.LIVEKIT_URL = 'wss://test-livekit.example.com';
process.env.LIVEKIT_API_KEY = 'devkey1234567890';
process.env.LIVEKIT_API_SECRET = 'devsecret1234567890abcdef';
process.env.EGRESS_S3_BUCKET = 'meridian-egress-test';
process.env.EGRESS_S3_REGION = 'us-east-1';
process.env.EGRESS_S3_ACCESS_KEY = 's3-access-test';
process.env.EGRESS_S3_SECRET_KEY = 's3-secret-test';
process.env.GOOGLE_CLIENT_ID = 'test-google-client-id';
process.env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret';
process.env.GOOGLE_REDIRECT_URI = 'http://localhost:5000/api/v1/integrations/google-drive/callback';
process.env.PRESENCE_EMPTY_ROOM_GRACE_MS = '4000';

const { connectDatabase, disconnectDatabase } = await import('../src/database/connect.js');
const { createApp } = await import('../src/app.js');
const { initSocketServer } = await import('../src/socket/index.js');
const {
  BackgroundJob,
  Meeting,
  Notification,
  Recording,
  User,
} = await import('../src/database/models/index.js');
const { JOB_TYPE, MEETING_STATUS, RECORDING_STATUS } = await import('../src/constants/index.js');
const { setLiveKitTestHandlers } = await import('../src/services/livekitService.js');
const { setGoogleDriveTestHandlers } = await import('../src/services/googleDriveService.js');
const { setRecordingProcessorTestHandlers } = await import(
  '../src/services/recordingProcessorService.js'
);
const {
  processEgressEndedInfo,
  reconcileOrphanedRecordingsAndEgress,
  stopActiveRecordingForMeeting,
} = await import('../src/services/recordingLifecycleService.js');
const { setEmailTransportOverride } = await import('../src/services/emailService.js');
const { sweepStalePresence } = await import('../src/services/presenceService.js');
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
  setRecordingProcessorTestHandlers(null);
  setEmailTransportOverride(null);
  ioServer?.close();
  if (httpServer) {
    httpServer.closeAllConnections?.();
    await new Promise((resolve) => httpServer.close(resolve));
  }
  await disconnectDatabase();
  if (mongod) await mongod.stop();
});

async function registerAgent(email, name) {
  const agent = request.agent(baseUrl);
  const res = await agent.post('/api/v1/auth/register').send({
    name,
    email,
    password: 'Password123!',
    acceptedTerms: true,
    acknowledgedPrivacy: true,
  });
  assert.equal(res.status, 201);
  return { agent, user: res.body.data.user };
}

async function connectUserDrive(agent, email) {
  const urlRes = await agent.post('/api/v1/integrations/google-drive/connect-url').send({});
  assert.equal(urlRes.status, 200);
  const state = new URL(urlRes.body.data.authUrl).searchParams.get('state');
  const cbRes = await request(baseUrl).get(
    `/api/v1/integrations/google-drive/callback?code=${encodeURIComponent(email)}&state=${encodeURIComponent(state)}`
  );
  assert.equal(cbRes.status, 302);
}

describe('Auto-Minimize Default, Empty-Room Grace, and Independent Backend Recording Lifecycle', () => {
  it('defaults autoMinimizeOnTabSwitch to true for new and legacy users, and preserves explicit false', async () => {
    const { agent: ownerAgent, user: ownerUser } = await registerAgent(
      'automin-owner@example.com',
      'Owner AutoMin'
    );
    assert.equal(ownerUser.preferences?.meeting?.autoMinimizeOnTabSwitch, true);

    const { agent: memberAgent, user: memberUser } = await registerAgent(
      'automin-member@example.com',
      'Member AutoMin'
    );
    assert.equal(memberUser.preferences?.meeting?.autoMinimizeOnTabSwitch, true);

    // Simulate a pre-existing user record lacking autoMinimizeOnTabSwitch -> initializes to true
    await User.updateOne(
      { _id: memberUser.id },
      { $unset: { 'preferences.meeting.autoMinimizeOnTabSwitch': '' } }
    );
    const legacyMe = await memberAgent.get('/api/v1/auth/me');
    assert.equal(legacyMe.status, 200);
    assert.equal(legacyMe.body.data.user.preferences.meeting.autoMinimizeOnTabSwitch, true);

    // Explicit disable MUST persist across reads and re-login (never reset back to true)
    const prefRes = await memberAgent.patch('/api/v1/users/preferences').send({
      meeting: { autoMinimizeOnTabSwitch: false, defaultLayout: 'spotlight' },
    });
    assert.equal(prefRes.status, 200);
    assert.equal(prefRes.body.data.user.preferences.meeting.autoMinimizeOnTabSwitch, false);
    assert.equal(prefRes.body.data.user.preferences.meeting.defaultLayout, 'spotlight');

    const meAfter = await memberAgent.get('/api/v1/auth/me');
    assert.equal(meAfter.body.data.user.preferences.meeting.autoMinimizeOnTabSwitch, false);

    // Owner configures Admin Storage Policy emptyRoomGraceSeconds
    const savePolicyRes = await ownerAgent.patch('/api/v1/admin/storage/policy').send({
      emptyRoomGraceSeconds: 45,
    });
    assert.equal(savePolicyRes.status, 200);
    assert.equal(savePolicyRes.body.data.policy.emptyRoomGraceSeconds, 45);
  });

  it('preserves recording while others stay, holds empty-room grace on all-leave, cancels on rejoin, and stops Egress on grace expiry', async () => {
    let egressCounter = 0;
    const egressMap = new Map();
    let egressStops = 0;

    setGoogleDriveTestHandlers({
      buildAuthUrl: ({ state }) =>
        `https://accounts.google.com/o/oauth2/v2/auth?state=${encodeURIComponent(state)}`,
      exchangeCode: async (code) => ({
        tokens: {
          access_token: `acc-${code}`,
          refresh_token: `ref-${code}`,
          expiry_date: Date.now() + 3600_000,
          scope: 'https://www.googleapis.com/auth/drive.file',
        },
        email: 'grace-host@gmail.com',
        googleSub: `sub-${code}`,
      }),
      getAccessToken: async () => 'acc-grace',
      findFileByRecordingId: async () => null,
      uploadFromUrl: async ({ recordingId }) => ({
        id: `grace-drive-${recordingId}`,
        name: 'GraceRecording.mp4',
        sizeBytes: 4_200_000,
        webViewLink: `https://drive.google.com/file/d/grace-drive-${recordingId}/view`,
        email: 'grace-host@gmail.com',
      }),
    });

    setLiveKitTestHandlers({
      startEgress: async ({ roomName }) => {
        egressCounter += 1;
        const egressId = `EG-GRACE-${egressCounter}`;
        egressMap.set(egressId, { egressId, roomName, status: 1 /* EGRESS_ACTIVE */ });
        return {
          egressId,
          s3Bucket: 'meridian-egress-test',
          s3Key: `recordings/${roomName}/${egressId}.mp4`,
          format: 'mp4',
        };
      },
      stopEgress: async (egressId) => {
        egressStops += 1;
        const cur = egressMap.get(egressId) || { egressId };
        cur.status = 3; // EGRESS_COMPLETE
        cur.fileResults = [
          { size: 4_200_000, duration: 24_000_000_000, location: 'https://s3.example.com/grace.mp4' },
        ];
        egressMap.set(egressId, cur);
        return cur;
      },
      getEgressInfo: async (egressId) => egressMap.get(egressId) || null,
      listActiveEgress: async ({ roomName }) =>
        Array.from(egressMap.values()).filter((e) => !roomName || e.roomName === roomName),
    });

    const { agent: hostAgent } = await registerAgent('grace-host@example.com', 'Grace Host');
    const { agent: guestAgent } = await registerAgent('grace-guest@example.com', 'Grace Guest');
    await connectUserDrive(hostAgent, 'grace-host@example.com');

    const createRes = await hostAgent.post('/api/v1/meetings').send({
      title: 'Empty Room Grace Verification',
      accessPolicy: 'open',
      waitingRoomEnabled: false,
    });
    assert.equal(createRes.status, 201);
    const code = createRes.body.data.meeting.meetingCode;

    const hostJoin = await hostAgent.post(`/api/v1/meetings/${code}/join`).send({});
    const hostTok = hostJoin.body.data.meetingSessionToken;
    const guestJoin = await guestAgent.post(`/api/v1/meetings/${code}/join`).send({});
    const guestTok = guestJoin.body.data.meetingSessionToken;

    const startRes = await hostAgent
      .post(`/api/v1/meetings/${code}/recordings/start`)
      .set('X-Meeting-Token', hostTok)
      .send({ destination: 'google_drive', mode: 'video' });
    assert.equal(startRes.status, 201);

    // 1. Host leaves while Guest stays -> meeting MUST stay LIVE & recording MUST keep running!
    const hostLeave = await hostAgent
      .post(`/api/v1/meetings/${code}/leave`)
      .set('X-Meeting-Token', hostTok);
    assert.equal(hostLeave.status, 200);
    assert.equal(egressStops, 0, 'Recording must continue when host leaves while participants remain');

    // Expire host reconnect grace while guest is still in room
    await sweepStalePresence({ now: new Date(Date.now() + 65_000), checkLiveKit: false });
    const midMeeting = await Meeting.findOne({ meetingCode: code });
    assert.equal(midMeeting.status, MEETING_STATUS.LIVE);
    assert.equal(midMeeting.recordingState, 'recording');
    assert.equal(egressStops, 0);

    // 2. Last participant (Guest) leaves -> enters empty-room grace WITHOUT immediately killing Egress!
    const guestLeave = await guestAgent
      .post(`/api/v1/meetings/${code}/leave`)
      .set('X-Meeting-Token', guestTok);
    assert.equal(guestLeave.status, 200);

    const waitingEmpty = await Meeting.findOne({ meetingCode: code });
    assert.equal(waitingEmpty.status, MEETING_STATUS.WAITING);
    assert.ok(waitingEmpty.emptyRoomGraceUntil, 'Empty-room grace deadline must be recorded');
    const savedVersion = waitingEmpty.emptyRoomVersion;
    assert.equal(egressStops, 0, 'Recording must wait for empty-room grace before stopping');

    // 3. Guest rejoins before grace expires -> clears grace & bumps emptyRoomVersion!
    const rejoinRes = await guestAgent.post(`/api/v1/meetings/${code}/join`).send({});
    assert.equal(rejoinRes.status, 200);
    const rejoinTok = rejoinRes.body.data.meetingSessionToken;

    const afterRejoin = await Meeting.findOne({ meetingCode: code });
    assert.equal(afterRejoin.emptyRoomGraceUntil, null);
    assert.ok(afterRejoin.emptyRoomVersion > savedVersion);

    // Running sweep right now must NOT close the meeting because Guest rejoined
    await sweepStalePresence({ now: new Date(Date.now() + 120_000), checkLiveKit: false });
    const stillAlive = await Meeting.findOne({ meetingCode: code });
    assert.notEqual(stillAlive.status, MEETING_STATUS.ENDED);
    assert.equal(egressStops, 0);

    // 4. Guest leaves for real, grace expires -> sweep stops Egress and ends meeting!
    await guestAgent.post(`/api/v1/meetings/${code}/leave`).set('X-Meeting-Token', rejoinTok);
    const sweepRes = await sweepStalePresence({
      now: new Date(Date.now() + 200_000),
      checkLiveKit: false,
    });
    assert.ok(sweepRes.emptyGraceClosed >= 1);
    assert.equal(egressStops, 1, 'Empty-room timeout must stop active LiveKit Egress');

    const closedMeeting = await Meeting.findOne({ meetingCode: code });
    assert.equal(closedMeeting.status, MEETING_STATUS.ENDED);
    assert.equal(closedMeeting.recordingState, 'idle');

    // Drain background recording job created by empty-room expiry before next test
    while (await processSingleJob()) {}
    const graceRec = await Recording.findById(startRes.body.data.recording._id);
    assert.equal(graceRec.uploadStatus, 'completed');
    assert.equal(graceRec.driveFileId, `grace-drive-${startRes.body.data.recording._id}`);
  });

  it('stops Egress on endMeetingForAll, retries stop failure via STOP_AND_RECONCILE_EGRESS, applies branding & Drive upload after host disconnects', async () => {
    let stopCalls = 0;
    let shouldFailFirstStop = true;
    let brandingInvoked = false;
    let cleanupInvoked = false;
    const uploadedOwnerIds = [];

    setGoogleDriveTestHandlers({
      buildAuthUrl: ({ state }) =>
        `https://accounts.google.com/o/oauth2/v2/auth?state=${encodeURIComponent(state)}`,
      exchangeCode: async (code) => ({
        tokens: {
          access_token: `acc-${code}`,
          refresh_token: `ref-${code}`,
          expiry_date: Date.now() + 3600_000,
          scope: 'https://www.googleapis.com/auth/drive.file',
        },
        email: 'drive-owner-only@gmail.com',
        googleSub: `sub-${code}`,
      }),
      getAccessToken: async () => 'acc-owner',
      findFileByRecordingId: async () => null,
      uploadFromUrl: async ({ userId, recordingId }) => {
        uploadedOwnerIds.push(String(userId));
        return {
          id: `verified-drive-id-${recordingId}`,
          name: 'BrandedMeeting.mp4',
          sizeBytes: 9_876_543,
          webViewLink: `https://drive.google.com/file/d/verified-drive-id-${recordingId}/view`,
          email: 'drive-owner-only@gmail.com',
        };
      },
    });

    setRecordingProcessorTestHandlers({
      ffmpegAvailable: true,
      applyBranding: async ({ recording }) => {
        brandingInvoked = true;
        return {
          status: 'applied',
          details: 'Intro & Watermark applied (mock FFmpeg)',
          localFilePath: `/tmp/mock-branded-${recording._id}.mp4`,
          sizeBytes: 9_876_543,
          cleanup: async () => {
            cleanupInvoked = true;
          },
        };
      },
    });

    const egressState = {
      egressId: 'EG-END-RETRY-1',
      roomName: '',
      status: 1,
    };

    setLiveKitTestHandlers({
      startEgress: async ({ roomName }) => {
        egressState.roomName = roomName;
        return {
          egressId: egressState.egressId,
          s3Bucket: 'meridian-egress-test',
          s3Key: 'recordings/retry.mp4',
          format: 'mp4',
        };
      },
      stopEgress: async () => {
        stopCalls += 1;
        if (shouldFailFirstStop) {
          shouldFailFirstStop = false;
          throw new Error('Transient LiveKit stop timeout');
        }
        egressState.status = 3; // EGRESS_COMPLETE
        egressState.fileResults = [
          {
            size: 8_000_000,
            duration: 30_000_000_000,
            location: 'https://s3.example.com/ended-rec.mp4',
          },
        ];
        return egressState;
      },
      getEgressInfo: async () => egressState,
      listActiveEgress: async () => [egressState],
    });

    const { agent: hostAgent, user: hostUser } = await registerAgent(
      'end-retry-host@example.com',
      'End Retry Host'
    );
    await connectUserDrive(hostAgent, 'end-retry-host@example.com');

    const createRes = await hostAgent.post('/api/v1/meetings').send({ title: 'End & Branding Test' });
    const code = createRes.body.data.meeting.meetingCode;
    const joinRes = await hostAgent.post(`/api/v1/meetings/${code}/join`).send({});
    const hostTok = joinRes.body.data.meetingSessionToken;

    const startRes = await hostAgent
      .post(`/api/v1/meetings/${code}/recordings/start`)
      .set('X-Meeting-Token', hostTok)
      .send({ destination: 'google_drive', mode: 'video' });
    assert.equal(startRes.status, 201);
    const recId = startRes.body.data.recording._id;

    // Host immediately clicks End Meeting and closes session while first stopEgress fails transiently
    const endRes = await hostAgent
      .post(`/api/v1/meetings/${code}/end`)
      .set('X-Meeting-Token', hostTok);
    assert.equal(endRes.status, 200);
    assert.equal(stopCalls, 1);

    const midRec = await Recording.findById(recId);
    assert.equal(midRec.status, RECORDING_STATUS.STOP_REQUESTED);

    // Reconcile job must exist in MongoDB even though host closed browser immediately
    const reconcileJob = await BackgroundJob.findOne({
      type: JOB_TYPE.STOP_AND_RECONCILE_EGRESS,
      idempotencyKey: `reconcile-egress:${recId}`,
    });
    assert.ok(reconcileJob, 'STOP_AND_RECONCILE_EGRESS fallback job must be queued');

    // Make job due cleanly without waiting 2.5s and execute backend worker loop completely offline
    reconcileJob.runAt = new Date(Date.now() - 1000);
    await reconcileJob.save();

    while (await processSingleJob()) {}

    assert.equal(stopCalls, 2, 'Background reconciliation must retry stopEgress');
    assert.equal(brandingInvoked, true, 'Independent backend processor must apply Meridian branding');
    assert.equal(cleanupInvoked, true, 'Temporary branded file cleanup must run');

    const finalRec = await Recording.findById(recId);
    assert.equal(finalRec.uploadStatus, 'completed');
    assert.equal(finalRec.brandingStatus, 'applied');
    assert.equal(finalRec.status, RECORDING_STATUS.READY);
    assert.equal(finalRec.processingStatus, RECORDING_STATUS.COMPLETED);
    assert.equal(finalRec.driveFileId, `verified-drive-id-${recId}`);
    assert.deepEqual(uploadedOwnerIds, [String(hostUser.id)]);

    // Owner must receive in-app recording_ready notification
    const readyNotif = await Notification.findOne({
      userId: hostUser.id,
      type: 'recording_ready',
      dedupeKey: `rec-ready:${recId}`,
    });
    assert.ok(readyNotif, 'Recording owner must be notified when background upload completes');

    // Duplicate stop call after completion MUST be 100% idempotent
    const endedMeeting = await Meeting.findOne({ meetingCode: code });
    const dupStop = await stopActiveRecordingForMeeting(endedMeeting, { reason: 'duplicate_check' });
    assert.equal(dupStop.stoppedCount, 0);
    assert.equal(stopCalls, 2);

    // Periodic orphaned Egress sweep handles ended meeting stuck with starting/recording state
    const orphanMeet = await Meeting.create({
      meetingCode: 'orph-1234',
      title: 'Orphaned Egress Room',
      hostId: hostUser.id,
      livekitRoomName: 'room-orphan',
      status: MEETING_STATUS.ENDED,
      recordingState: 'recording',
    });
    const orphanRec = await Recording.create({
      meetingId: orphanMeet._id,
      ownerId: hostUser.id,
      startedByUserId: hostUser.id,
      createdBy: hostUser.id,
      title: 'Orphaned Clip',
      source: 'livekit_egress',
      egressId: 'EG-END-RETRY-1',
      status: RECORDING_STATUS.RECORDING,
      destination: 'google_drive',
      storageProvider: 'google_drive',
    });
    const sweepStats = await reconcileOrphanedRecordingsAndEgress();
    assert.ok(sweepStats.stoppedOnEnded >= 1);
    const fixedOrphanRec = await Recording.findById(orphanRec._id);
    assert.ok(fixedOrphanRec.webhookProcessedAt || fixedOrphanRec.stopRequestedAt);

    // Duplicate egress_ended webhook after upload stays completed
    await processEgressEndedInfo(egressState);
    const stableFinal = await Recording.findById(recId);
    assert.equal(stableFinal.uploadStatus, 'completed');
  });
});
