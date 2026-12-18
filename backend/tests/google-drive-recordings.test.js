import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Readable } from 'node:stream';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';

const { connectDatabase, disconnectDatabase } = await import('../src/database/connect.js');
const { createApp } = await import('../src/app.js');
const {
  User,
  UserGoogleDriveConnection,
  Recording,
  Meeting,
  Notification,
} = await import('../src/database/models/index.js');
const { setGoogleDriveTestHandlers } = await import('../src/services/googleDriveService.js');
const { setEmailTransportOverride } = await import('../src/services/emailService.js');
const { processSingleJob } = await import('../src/workers/jobRunner.js');
const { handleLiveKitWebhook } = await import('../src/modules/recordings/recordings.routes.js');

let mongod;
let httpServer;
let baseUrl;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await connectDatabase(mongod.getUri());
  setEmailTransportOverride({
    sendMail: async (mail) => ({ messageId: `mock-${Date.now()}`, accepted: [mail.to] }),
  });
  const app = createApp();
  httpServer = http.createServer(app);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
  setGoogleDriveTestHandlers(null);
  setEmailTransportOverride(null);
  if (httpServer) {
    httpServer.closeAllConnections?.();
    await new Promise((resolve) => httpServer.close(resolve));
  }
  await disconnectDatabase();
  if (mongod) await mongod.stop();
});

describe('Phase 2: Google Drive OAuth, Encrypted Tokens & Recording Uploads', () => {
  let hostAgent;
  let otherAgent;
  let hostId;
  let uploadCalls = 0;

  it('completes OAuth connect, stores encrypted tokens without leaking secrets, and isolates users', async () => {
    const foldersDb = [{ id: 'folder-1', name: 'Meridian Recordings' }];
    setGoogleDriveTestHandlers({
      buildAuthUrl: ({ state, scopes }) => {
        assert.ok(scopes.includes('https://www.googleapis.com/auth/drive.file'));
        return `https://accounts.google.com/o/oauth2/v2/auth?state=${encodeURIComponent(state)}`;
      },
      exchangeCode: async (code) => ({
        tokens: {
          access_token: `access-${code}`,
          refresh_token: 'super-secret-refresh-token-123',
          expiry_date: Date.now() + 3600_000,
          scope: 'https://www.googleapis.com/auth/drive.file',
        },
        email: 'owner.drive@gmail.com',
        googleSub: 'g-1001',
      }),
      getAccessToken: async () => 'fresh-access-token',
      testConnection: async (_uid, conn) => ({
        email: conn.googleAccountEmail,
        quotaUsedBytes: 1024 * 1024,
        quotaLimitBytes: 15 * 1024 * 1024 * 1024,
      }),
      listFolders: async () => [{ id: 'root', name: 'My Drive (Root)' }, ...foldersDb],
      createFolder: async (_uid, name) => {
        const created = { id: `folder-${foldersDb.length + 1}`, name };
        foldersDb.push(created);
        return created;
      },
      createResumableSession: async ({ fileName, folderId }) => ({
        uploadUrl: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&name=${encodeURIComponent(
          fileName
        )}&folder=${folderId}`,
        folderId,
      }),
      verifyFile: async (_uid, fileId) => ({
        id: fileId,
        name: 'recording.webm',
        sizeBytes: 204800,
        mimeType: 'video/webm',
        webViewLink: `https://drive.google.com/file/d/${fileId}/view`,
      }),
      uploadFromUrl: async () => {
        uploadCalls += 1;
        return {
          id: `drive-file-${uploadCalls}`,
          name: 'Meeting.mp4',
          sizeBytes: 512000,
          webViewLink: `https://drive.google.com/file/d/drive-file-${uploadCalls}/view`,
          email: 'owner.drive@gmail.com',
        };
      },
      downloadStream: async () => ({
        status: 200,
        contentType: 'video/webm',
        contentLength: '11',
        contentRange: '',
        bodyStream: Readable.from(['hello-video']),
      }),
      renameFile: async () => {},
      deleteFile: async () => {},
    });

    hostAgent = request.agent(baseUrl);
    otherAgent = request.agent(baseUrl);

    const hReg = await hostAgent.post('/api/v1/auth/register').send({
      name: 'Drive Host',
      email: 'drivehost@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(hReg.status, 201);
    hostId = hReg.body.data.user.id;

    await otherAgent.post('/api/v1/auth/register').send({
      name: 'Other User',
      email: 'other@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });

    // Generate OAuth URL and hit callback
    const urlRes = await hostAgent
      .post('/api/v1/integrations/google-drive/connect-url')
      .send({ returnTo: '/settings?tab=recording' });
    assert.equal(urlRes.status, 200);
    const parsedUrl = new URL(urlRes.body.data.authUrl);
    const state = parsedUrl.searchParams.get('state');
    assert.ok(state);

    const cbRes = await request(baseUrl)
      .get(`/api/v1/integrations/google-drive/callback?code=authcode42&state=${encodeURIComponent(state)}`);
    assert.equal(cbRes.status, 302);
    assert.ok(cbRes.headers.location.includes('drive=connected'));

    // Encrypted at rest in dedicated UserGoogleDriveConnection & never exposed in JSON status or User
    const rawConn = await UserGoogleDriveConnection.findOne({ userId: hostId }).select(
      '+encryptedRefreshToken +encryptedAccessToken'
    );
    assert.ok(rawConn.encryptedRefreshToken);
    assert.ok(!rawConn.encryptedRefreshToken.includes('super-secret-refresh-token-123'));
    assert.equal(rawConn.connectionStatus, 'connected');

    const statusRes = await hostAgent.get('/api/v1/integrations/google-drive/status');
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.data.connected, true);
    assert.equal(statusRes.body.data.email, 'owner.drive@gmail.com');
    assert.equal(JSON.stringify(statusRes.body).includes('super-secret-refresh-token-123'), false);

    // Test connection endpoint validates and updates lastValidatedAt
    const testRes = await hostAgent.post('/api/v1/integrations/google-drive/test');
    assert.equal(testRes.status, 200);
    assert.equal(testRes.body.data.valid, true);
    assert.equal(testRes.body.data.email, 'owner.drive@gmail.com');

    // Other user stays disconnected and cannot access host folders
    const otherStatus = await otherAgent.get('/api/v1/integrations/google-drive/status');
    assert.equal(otherStatus.body.data.connected, false);

    // Create & select a Drive folder
    const folderRes = await hostAgent
      .post('/api/v1/integrations/google-drive/folders')
      .send({ name: 'Team Standups', select: true });
    assert.equal(folderRes.status, 201);
    assert.equal(folderRes.body.data.folder.name, 'Team Standups');

    const foldersList = await hostAgent.get('/api/v1/integrations/google-drive/folders');
    assert.equal(foldersList.status, 200);
    assert.ok(foldersList.body.data.folders.some((f) => f.name === 'Team Standups'));
  });

  it('requires explicit destination, never silently falls back to Cloudinary, completes Drive upload, supports stream/rename/delete', async () => {
    const createRes = await hostAgent.post('/api/v1/meetings').send({ title: 'Drive Sync Call' });
    assert.equal(createRes.status, 201);
    const code = createRes.body.data.meeting.meetingCode;

    // Missing destination rejected cleanly
    const missingDest = await hostAgent
      .post(`/api/v1/meetings/${code}/recordings/start`)
      .send({ mode: 'video' });
    assert.equal(missingDest.status, 400);

    // Other user without Drive connected cannot start Google Drive recording (no silent fallback)
    const otherCreate = await otherAgent.post('/api/v1/meetings').send({ title: 'No Drive Meeting' });
    const otherStart = await otherAgent
      .post(`/api/v1/meetings/${otherCreate.body.data.meeting.meetingCode}/recordings/start`)
      .send({ mode: 'video', destination: 'google_drive' });
    assert.equal(otherStart.status, 400);
    assert.equal(otherStart.body.error.code, 'GOOGLE_DRIVE_NOT_CONNECTED');

    // Host starts recording targeting Google Drive
    const startRes = await hostAgent
      .post(`/api/v1/meetings/${code}/recordings/start`)
      .send({ mode: 'video', destination: 'google_drive', preferClientCapture: true });
    assert.equal(startRes.status, 201);
    const recId = startRes.body.data.recording._id;
    assert.equal(startRes.body.data.recording.destination, 'google_drive');
    assert.equal(startRes.body.data.recording.destinationFolderName, 'Team Standups');

    // Create Google Drive resumable upload session (no OAuth token leaked)
    const sessionRes = await hostAgent
      .post(`/api/v1/meetings/${code}/recordings/${recId}/drive-upload-session`)
      .send({ fileName: 'DriveSyncCall.webm', mimeType: 'video/webm' });
    assert.equal(sessionRes.status, 200);
    assert.ok(sessionRes.body.data.uploadUrl.includes('uploadType=resumable'));

    // Complete client recording after direct Drive upload
    const completeRes = await hostAgent
      .post(`/api/v1/meetings/${code}/recordings/client-complete`)
      .send({
        recordingId: recId,
        driveFileId: 'drive-client-999',
        sizeBytes: 204800,
        durationSec: 42,
        format: 'webm',
      });
    assert.equal(completeRes.status, 200);
    assert.equal(completeRes.body.data.recording.uploadStatus, 'completed');
    assert.equal(completeRes.body.data.recording.driveFileId, 'drive-client-999');

    // List recordings & verify private authorization
    const listRes = await hostAgent.get('/api/v1/recordings');
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.data.recordings.length, 1);

    const forbiddenDl = await otherAgent.get(`/api/v1/recordings/${recId}/download`);
    assert.equal(forbiddenDl.status, 403);

    const dlRes = await hostAgent.get(`/api/v1/recordings/${recId}/download`);
    assert.equal(dlRes.status, 200);
    assert.ok(dlRes.body.data.streamUrl.includes('playToken='));
    assert.ok(dlRes.body.data.driveWebViewLink.includes('drive-client-999'));

    // Playback stream via short-lived playToken (no Google OAuth token exposed)
    const playUrlObj = new URL(dlRes.body.data.streamUrl);
    const streamRes = await request(baseUrl).get(`${playUrlObj.pathname}${playUrlObj.search}`);
    assert.equal(streamRes.status, 200);

    // Rename & Delete
    const renameRes = await hostAgent
      .patch(`/api/v1/recordings/${recId}`)
      .send({ title: 'Q4 Architecture Review Recording' });
    assert.equal(renameRes.status, 200);
    assert.equal(renameRes.body.data.recording.title, 'Q4 Architecture Review Recording');

    const delRes = await hostAgent.delete(`/api/v1/recordings/${recId}`);
    assert.equal(delRes.status, 200);
    const afterDel = await Recording.findById(recId);
    assert.equal(afterDel, null);
  });

  it('handles background Egress->Drive upload idempotency, failure retries, and disconnect action_required cleanly', async () => {
    const meeting = await Meeting.create({
      meetingCode: 'drv-egress-01',
      title: 'Worker Upload Test',
      hostId,
      livekitRoomName: 'meridian-drv-egress-01',
      status: 'live',
    });

    const rec = await Recording.create({
      meetingId: meeting._id,
      startedByUserId: hostId,
      title: 'Egress Clip',
      mode: 'video',
      source: 'livekit_egress',
      status: 'processing',
      processingStatus: 'ready',
      destination: 'google_drive',
      destinationFolderId: 'folder-1',
      destinationFolderName: 'Meridian Recordings',
      uploadStatus: 'pending',
      sourceFileUrl: 'https://s3.example.com/rec.mp4',
      format: 'mp4',
    });

    // Simulate job enqueue & execution via jobRunner
    const { enqueueJob } = await import('../src/services/jobQueueService.js');
    uploadCalls = 0;
    await enqueueJob({
      type: 'process_recording',
      payload: { recordingId: String(rec._id), location: 'https://s3.example.com/rec.mp4' },
      idempotencyKey: `test-rec-${rec._id}`,
    });

    while (await processSingleJob()) {}

    const updatedRec = await Recording.findById(rec._id);
    assert.equal(updatedRec.uploadStatus, 'completed');
    assert.equal(updatedRec.driveFileId, 'drive-file-1');
    assert.equal(uploadCalls, 1);

    // Enqueuing again does NOT upload a second copy because driveFileId already exists (idempotent)
    await enqueueJob({
      type: 'process_recording',
      payload: { recordingId: String(rec._id), location: 'https://s3.example.com/rec.mp4' },
      idempotencyKey: `test-rec-dup-${rec._id}`,
    });
    while (await processSingleJob()) {}
    assert.equal(uploadCalls, 1);

    // Disconnecting flags any pending Drive uploads as action_required
    const pendingRec = await Recording.create({
      meetingId: meeting._id,
      startedByUserId: hostId,
      title: 'Pending When Disconnected',
      source: 'livekit_egress',
      destination: 'google_drive',
      uploadStatus: 'pending',
      sourceFileUrl: 'https://s3.example.com/pending.mp4',
    });

    const discRes = await hostAgent.post('/api/v1/integrations/google-drive/disconnect');
    assert.equal(discRes.status, 200);
    assert.equal(discRes.body.data.connected, false);

    const flagged = await Recording.findById(pendingRec._id);
    assert.equal(flagged.uploadStatus, 'action_required');
  });

  it('isolates two separate Google accounts (User A & User B), prevents cross-user/owner fallback, enforces co-host ownership, and supports independent token refresh & retries', async () => {
    const userAAgent = request.agent(baseUrl);
    const userBAgent = request.agent(baseUrl);

    const regA = await userAAgent.post('/api/v1/auth/register').send({
      name: 'User Alpha',
      email: 'alpha@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    const regB = await userBAgent.post('/api/v1/auth/register').send({
      name: 'User Beta',
      email: 'beta@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    const userAId = regA.body.data.user.id;
    const userBId = regB.body.data.user.id;

    // Track per-user simulated Google Drive buckets, folders, and OAuth token calls cleanly
    const perUserDriveFiles = {
      [userAId]: [],
      [userBId]: [],
    };
    const perUserTokens = {
      [userAId]: 'token-alpha-1',
      [userBId]: 'token-beta-1',
    };
    let shouldFailNextUploadForB = false;

    setGoogleDriveTestHandlers({
      buildAuthUrl: ({ state }) =>
        `https://accounts.google.com/o/oauth2/v2/auth?state=${encodeURIComponent(state)}`,
      exchangeCode: async (code) => {
        if (code === 'code-alpha') {
          return {
            tokens: {
              access_token: 'acc-alpha',
              refresh_token: 'ref-alpha-secret',
              expiry_date: Date.now() + 3600_000,
              scope: 'https://www.googleapis.com/auth/drive.file',
            },
            email: 'drive.alpha@gmail.com',
            googleSub: 'sub-alpha',
          };
        }
        return {
          tokens: {
            access_token: 'acc-beta',
            refresh_token: 'ref-beta-secret',
            expiry_date: Date.now() + 3600_000,
            scope: 'https://www.googleapis.com/auth/drive.file',
          },
          email: 'drive.beta@gmail.com',
          googleSub: 'sub-beta',
        };
      },
      getAccessToken: async (uid, conn) => {
        assert.notEqual(String(uid), String(hostId), 'Must NEVER use platform owner credentials');
        assert.equal(String(conn.userId), String(uid));
        return perUserTokens[String(uid)];
      },
      createFolder: async (uid, name) => ({ id: `fld-${uid}-${name}`, name }),
      createResumableSession: async ({ userId: uid, folderId }) => ({
        uploadUrl: `https://drive.test/upload/${uid}/${folderId}`,
        folderId,
      }),
      verifyFile: async (uid, fileId) => {
        const entry = {
          id: fileId,
          name: `clip-${fileId}.webm`,
          sizeBytes: 300000,
          mimeType: 'video/webm',
          webViewLink: `https://drive.google.com/file/d/${fileId}/view`,
        };
        perUserDriveFiles[String(uid)].push(entry);
        return entry;
      },
      uploadFromUrl: async ({ userId: uid, fileName }) => {
        if (String(uid) === String(userBId) && shouldFailNextUploadForB) {
          shouldFailNextUploadForB = false;
          throw new Error('Temporary network interruption on Drive B');
        }
        const entry = {
          id: `egress-${uid}-${perUserDriveFiles[String(uid)].length + 1}`,
          name: fileName,
          sizeBytes: 450000,
          webViewLink: `https://drive.google.com/file/d/egress-${uid}/view`,
          email: String(uid) === String(userAId) ? 'drive.alpha@gmail.com' : 'drive.beta@gmail.com',
        };
        perUserDriveFiles[String(uid)].push(entry);
        return entry;
      },
      testConnection: async (uid, conn) => ({
        email: conn.googleAccountEmail,
        quotaUsedBytes: perUserDriveFiles[String(uid)].length * 300000,
        quotaLimitBytes: 15_000_000_000,
      }),
      downloadStream: async () => ({
        status: 200,
        contentType: 'video/webm',
        contentLength: '6',
        contentRange: '',
        bodyStream: Readable.from(['stream']),
      }),
      renameFile: async () => {},
      deleteFile: async () => {},
    });

    // Connect User A -> drive.alpha@gmail.com, User B -> drive.beta@gmail.com (platform owner disconnected!)
    for (const [agent, code] of [
      [userAAgent, 'code-alpha'],
      [userBAgent, 'code-beta'],
    ]) {
      const urlRes = await agent.post('/api/v1/integrations/google-drive/connect-url').send({});
      const state = new URL(urlRes.body.data.authUrl).searchParams.get('state');
      const cb = await request(baseUrl).get(
        `/api/v1/integrations/google-drive/callback?code=${code}&state=${encodeURIComponent(state)}`
      );
      assert.equal(cb.status, 302);
    }

    // Platform owner remains disconnected
    const ownerStatus = await hostAgent.get('/api/v1/integrations/google-drive/status');
    assert.equal(ownerStatus.body.data.connected, false);

    // User A creates meeting & records to Drive A
    const meetARes = await userAAgent.post('/api/v1/meetings').send({ title: 'Alpha Board Call' });
    const codeA = meetARes.body.data.meeting.meetingCode;
    const startARes = await userAAgent
      .post(`/api/v1/meetings/${codeA}/recordings/start`)
      .send({ mode: 'video', destination: 'google_drive', preferClientCapture: true });
    assert.equal(startARes.status, 201);
    const recAId = startARes.body.data.recording._id;
    assert.equal(startARes.body.data.recording.ownerId, userAId);
    assert.equal(startARes.body.data.recording.driveAccountEmail, 'drive.alpha@gmail.com');

    await userAAgent
      .post(`/api/v1/meetings/${codeA}/recordings/client-complete`)
      .send({ recordingId: recAId, driveFileId: 'drive-file-A', sizeBytes: 300000, durationSec: 25 });

    // User B creates meeting & records to Drive B
    const meetBRes = await userBAgent.post('/api/v1/meetings').send({ title: 'Beta Design Call' });
    const codeB = meetBRes.body.data.meeting.meetingCode;
    const startBRes = await userBAgent
      .post(`/api/v1/meetings/${codeB}/recordings/start`)
      .send({ mode: 'video', destination: 'google_drive', preferClientCapture: true });
    assert.equal(startBRes.status, 201);
    const recBId = startBRes.body.data.recording._id;
    assert.equal(startBRes.body.data.recording.ownerId, userBId);
    assert.equal(startBRes.body.data.recording.driveAccountEmail, 'drive.beta@gmail.com');

    await userBAgent
      .post(`/api/v1/meetings/${codeB}/recordings/client-complete`)
      .send({ recordingId: recBId, driveFileId: 'drive-file-B', sizeBytes: 300000, durationSec: 30 });

    // Assert Drive buckets and REST APIs are completely isolated
    assert.equal(perUserDriveFiles[userAId].some((f) => f.id === 'drive-file-A'), true);
    assert.equal(perUserDriveFiles[userAId].some((f) => f.id === 'drive-file-B'), false);
    assert.equal(perUserDriveFiles[userBId].some((f) => f.id === 'drive-file-B'), true);
    assert.equal(perUserDriveFiles[userBId].some((f) => f.id === 'drive-file-A'), false);

    const listA = await userAAgent.get('/api/v1/recordings');
    const listB = await userBAgent.get('/api/v1/recordings');
    assert.deepEqual(listA.body.data.recordings.map((r) => r._id), [recAId]);
    assert.deepEqual(listB.body.data.recordings.map((r) => r._id), [recBId]);

    // Cross-user metadata, playback, rename, and delete strictly forbidden
    assert.equal((await userAAgent.get(`/api/v1/recordings/${recBId}/download`)).status, 403);
    assert.equal(
      (await userBAgent.patch(`/api/v1/recordings/${recAId}`).send({ title: 'Stolen' })).status,
      403
    );
    assert.equal((await userBAgent.delete(`/api/v1/recordings/${recAId}`)).status, 403);

    // Co-host recording ownership: User B joins User A's Meeting A & becomes co-host
    await userAAgent.post(`/api/v1/meetings/${codeA}/join`).send({});
    const joinBRes = await userBAgent.post(`/api/v1/meetings/${codeA}/join`).send({});
    const bIdentity = joinBRes.body.data.participant.participantIdentity;
    await userAAgent
      .post(`/api/v1/meetings/${codeA}/participants/${encodeURIComponent(bIdentity)}/role`)
      .send({ role: 'cohost' });

    // By default (host_only), co-host User B cannot start recording & cannot hijack User A's Drive
    const blockedCohostRec = await userBAgent
      .post(`/api/v1/meetings/${codeA}/recordings/start`)
      .send({ mode: 'video', destination: 'google_drive', preferClientCapture: true });
    assert.equal(blockedCohostRec.status, 403);
    assert.equal(blockedCohostRec.body.error.code, 'HOST_RECORDING_ONLY');

    // When Host A enables host_and_cohosts, Co-host B saves to Co-host B's OWN Drive (never Host A's!)
    await userAAgent
      .patch(`/api/v1/meetings/${codeA}/controls`)
      .send({ recordingPolicy: { mode: 'host_and_cohosts' } });
    const cohostRecRes = await userBAgent
      .post(`/api/v1/meetings/${codeA}/recordings/start`)
      .send({ mode: 'video', destination: 'google_drive', preferClientCapture: true });
    assert.equal(cohostRecRes.status, 201);
    const cohostRecId = cohostRecRes.body.data.recording._id;
    assert.equal(cohostRecRes.body.data.recording.ownerId, userBId);
    assert.equal(cohostRecRes.body.data.recording.driveAccountEmail, 'drive.beta@gmail.com');

    // Primary host User A CANNOT rename/delete Co-host B's Drive recording
    assert.equal(
      (await userAAgent.patch(`/api/v1/recordings/${cohostRecId}`).send({ title: 'Override' })).status,
      403
    );

    // Failed Egress upload for User B preserves sourceFileUrl and succeeds on retry
    const failedBRec = await Recording.create({
      meetingId: meetBRes.body.data.meeting.id,
      ownerId: userBId,
      startedByUserId: userBId,
      createdBy: userBId,
      title: 'Retryable Beta Egress',
      source: 'livekit_egress',
      destination: 'google_drive',
      storageProvider: 'google_drive',
      uploadStatus: 'pending',
      sourceFileUrl: 'https://s3.example.com/beta-retry.mp4',
      format: 'mp4',
    });
    shouldFailNextUploadForB = true;
    const { enqueueJob } = await import('../src/services/jobQueueService.js');
    await enqueueJob({
      type: 'process_recording',
      payload: { recordingId: String(failedBRec._id), location: 'https://s3.example.com/beta-retry.mp4' },
      idempotencyKey: `beta-fail-${failedBRec._id}`,
    });
    while (await processSingleJob()) {}

    const afterFail = await Recording.findById(failedBRec._id);
    assert.equal(afterFail.uploadStatus, 'failed');

    // Simulate refreshed token for B & trigger retry endpoint -> completes cleanly
    perUserTokens[userBId] = 'token-beta-refreshed-2';
    const retryRes = await userBAgent.post(`/api/v1/recordings/${failedBRec._id}/retry-upload`);
    assert.equal(retryRes.status, 200);
    while (await processSingleJob()) {}
    const afterRetry = await Recording.findById(failedBRec._id);
    assert.equal(afterRetry.uploadStatus, 'completed');
    assert.ok(afterRetry.uploadedAt);

    // Disconnecting User A MUST NOT affect User B's connected status or Drive playback
    const discA = await userAAgent.post('/api/v1/integrations/google-drive/disconnect');
    assert.equal(discA.body.data.connected, false);
    const statusB = await userBAgent.get('/api/v1/integrations/google-drive/status');
    assert.equal(statusB.body.data.connected, true);
    const testB = await userBAgent.post('/api/v1/integrations/google-drive/test');
    assert.equal(testB.body.data.valid, true);
    assert.equal((await userBAgent.get(`/api/v1/recordings/${recBId}/download`)).status, 200);
  });

  it('returns clear 502 badGateway & 401 scope errors on Drive folder creation instead of ApiError.badGateway TypeError', async () => {
    const { ApiError } = await import('../src/utils/ApiError.js');
    const badGw = ApiError.badGateway('Upstream failed', 'GOOGLE_DRIVE_ERROR');
    assert.equal(badGw.statusCode, 502);
    assert.equal(badGw.code, 'GOOGLE_DRIVE_ERROR');
    assert.equal(badGw.isOperational, true);

    const errUserAgent = request.agent(baseUrl);
    await errUserAgent.post('/api/v1/auth/register').send({
      name: 'Drive Err User',
      email: 'driveerr@meridian.local',
      password: 'Password123!',
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });

    let folderMode = 'ok';
    setGoogleDriveTestHandlers({
      buildAuthUrl: ({ state }) =>
        `https://accounts.google.com/o/oauth2/v2/auth?state=${encodeURIComponent(state)}`,
      exchangeCode: async () => ({
        tokens: {
          access_token: 'acc-err',
          refresh_token: 'ref-err-secret',
          expiry_date: Date.now() + 3600_000,
          scope: 'https://www.googleapis.com/auth/drive.file',
        },
        email: 'drive.err@gmail.com',
        googleSub: 'sub-err',
      }),
      getAccessToken: async () => 'token-err',
      createFolder: async (_uid, name) => {
        if (folderMode === 'disabled') {
          const gErr = new Error(
            'Google Drive API has not been used in project 999 before or it is disabled.'
          );
          gErr.response = {
            data: {
              error: {
                code: 403,
                message: 'Google Drive API has not been used in project 999 before or it is disabled.',
                errors: [{ reason: 'accessNotConfigured' }],
              },
            },
          };
          throw gErr;
        }
        if (folderMode === 'insufficient_scope') {
          const gErr = new Error('Insufficient Permission');
          gErr.response = {
            data: {
              error: {
                code: 403,
                message: 'Request had insufficient authentication scopes.',
                errors: [{ reason: 'insufficientPermissions' }],
              },
            },
          };
          throw gErr;
        }
        return { id: `fld-${name}`, name };
      },
    });

    const urlRes = await errUserAgent.post('/api/v1/integrations/google-drive/connect-url').send({});
    const state = new URL(urlRes.body.data.authUrl).searchParams.get('state');
    await request(baseUrl).get(
      `/api/v1/integrations/google-drive/callback?code=c1&state=${encodeURIComponent(state)}`
    );

    // 1. Google Drive API disabled -> 502 GOOGLE_DRIVE_ERROR with actionable message
    folderMode = 'disabled';
    const disabledRes = await errUserAgent
      .post('/api/v1/integrations/google-drive/folders')
      .send({ name: 'New Folder', select: true });
    assert.equal(disabledRes.status, 502);
    assert.equal(disabledRes.body.error.code, 'GOOGLE_DRIVE_ERROR');
    assert.match(disabledRes.body.error.message, /drive\.googleapis\.com/i);

    // 2. Insufficient scopes -> 401 GOOGLE_DRIVE_REVOKED prompting reconnect
    folderMode = 'insufficient_scope';
    const scopeRes = await errUserAgent
      .post('/api/v1/integrations/google-drive/folders')
      .send({ name: 'New Folder', select: true });
    assert.equal(scopeRes.status, 401);
    assert.equal(scopeRes.body.error.code, 'GOOGLE_DRIVE_REVOKED');

    // 3. Reconnect Drive, then verify client-complete resolves uploaded file by meridianRecordingId via uploadedViaSession
    let capturedSessionArgs = null;
    setGoogleDriveTestHandlers({
      buildAuthUrl: ({ state }) =>
        `https://accounts.google.com/o/oauth2/v2/auth?state=${encodeURIComponent(state)}`,
      exchangeCode: async () => ({
        tokens: {
          access_token: 'acc-err-2',
          refresh_token: 'ref-err-secret-2',
          expiry_date: Date.now() + 3600_000,
          scope: 'https://www.googleapis.com/auth/drive.file',
        },
        email: 'drive.err@gmail.com',
        googleSub: 'sub-err',
      }),
      getAccessToken: async () => 'token-err',
      createFolder: async (_uid, name) => ({ id: `fld-${name}`, name }),
      createResumableSession: async (args) => {
        capturedSessionArgs = args;
        return { uploadUrl: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=mock1', folderId: args.folderId };
      },
      findFileByRecordingId: async (_uid, rId) => ({
        id: `recovered-drive-${rId}`,
        name: 'Recovered.webm',
        sizeBytes: 65536,
        mimeType: 'video/webm',
        webViewLink: `https://drive.google.com/file/d/recovered-drive-${rId}/view`,
      }),
    });

    const reconnectUrlRes = await errUserAgent
      .post('/api/v1/integrations/google-drive/connect-url')
      .send({});
    const reconnectState = new URL(reconnectUrlRes.body.data.authUrl).searchParams.get('state');
    await request(baseUrl).get(
      `/api/v1/integrations/google-drive/callback?code=c2&state=${encodeURIComponent(reconnectState)}`
    );

    const mRes = await errUserAgent.post('/api/v1/meetings').send({ title: 'Session Fallback Call' });
    const mCode = mRes.body.data.meeting.meetingCode;
    const startFallback = await errUserAgent
      .post(`/api/v1/meetings/${mCode}/recordings/start`)
      .send({ mode: 'video', destination: 'google_drive', preferClientCapture: true });
    assert.equal(startFallback.status, 201);
    const recFallbackId = startFallback.body.data.recording._id;

    const sessRes = await errUserAgent
      .post(`/api/v1/meetings/${mCode}/recordings/${recFallbackId}/drive-upload-session`)
      .send({ fileName: 'Fallback.webm', mimeType: 'video/webm', sizeBytes: 65536 });
    assert.equal(sessRes.status, 200);
    assert.equal(capturedSessionArgs.recordingId, String(recFallbackId));
    assert.equal(capturedSessionArgs.sizeBytes, 65536);

    const compRes = await errUserAgent
      .post(`/api/v1/meetings/${mCode}/recordings/client-complete`)
      .send({ recordingId: recFallbackId, uploadedViaSession: true, sizeBytes: 65536, durationSec: 12 });
    assert.equal(compRes.status, 200);
    assert.equal(compRes.body.data.recording.driveFileId, `recovered-drive-${recFallbackId}`);
  });
});
