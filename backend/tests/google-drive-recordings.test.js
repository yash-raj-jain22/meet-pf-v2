import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Readable } from 'node:stream';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';

const { connectDatabase, disconnectDatabase } = await import('../src/database/connect.js');
const { createApp } = await import('../src/app.js');
const { User, Recording, Meeting, Notification } = await import('../src/database/models/index.js');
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
    });
    assert.equal(hReg.status, 201);
    hostId = hReg.body.data.user.id;

    await otherAgent.post('/api/v1/auth/register').send({
      name: 'Other User',
      email: 'other@meridian.local',
      password: 'Password123!',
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

    // Encrypted at rest in MongoDB & never exposed in JSON status
    const rawDbUser = await User.findById(hostId).select(
      '+integrations.googleDrive.refreshTokenEncrypted +integrations.googleDrive.accessTokenEncrypted'
    );
    assert.ok(rawDbUser.integrations.googleDrive.refreshTokenEncrypted);
    assert.ok(
      !rawDbUser.integrations.googleDrive.refreshTokenEncrypted.includes('super-secret-refresh-token-123')
    );

    const statusRes = await hostAgent.get('/api/v1/integrations/google-drive/status');
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.data.connected, true);
    assert.equal(statusRes.body.data.email, 'owner.drive@gmail.com');
    assert.equal(JSON.stringify(statusRes.body).includes('super-secret-refresh-token-123'), false);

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
});
