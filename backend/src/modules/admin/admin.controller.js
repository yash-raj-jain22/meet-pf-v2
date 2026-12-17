import { asyncHandler } from '../../utils/asyncHandler.js';
import * as adminService from './admin.service.js';

export const overview = asyncHandler(async (_req, res) => {
  const data = await adminService.getAdminOverview();
  res.json({ ok: true, data });
});

export const listUsers = asyncHandler(async (req, res) => {
  const users = await adminService.listAdminUsers({
    q: String(req.query.q || ''),
    status: String(req.query.status || 'all'),
  });
  res.json({ ok: true, data: { users } });
});

export const getUserDetails = asyncHandler(async (req, res) => {
  const data = await adminService.getAdminUserDetails(req.params.id);
  res.json({ ok: true, data });
});

export const updateUserStatus = asyncHandler(async (req, res) => {
  const user = await adminService.updateAdminUserStatus(
    req.user,
    req.params.id,
    req.body.isActive,
    req.ip
  );
  res.json({ ok: true, data: { user } });
});

export const revokeUserSessions = asyncHandler(async (req, res) => {
  const data = await adminService.revokeAllUserSessionsAdmin(req.user, req.params.id, req.ip);
  res.json({ ok: true, data });
});

export const listMeetings = asyncHandler(async (req, res) => {
  const meetings = await adminService.listAdminMeetings({
    q: String(req.query.q || ''),
    status: String(req.query.status || 'all'),
  });
  res.json({ ok: true, data: { meetings } });
});

export const getMeetingDetails = asyncHandler(async (req, res) => {
  const data = await adminService.getAdminMeetingDetails(req.params.id);
  res.json({ ok: true, data });
});

export const deleteMeeting = asyncHandler(async (req, res) => {
  const data = await adminService.deleteAdminMeeting(req.user, req.params.id, req.ip);
  res.json({ ok: true, data });
});

export const listRecordings = asyncHandler(async (_req, res) => {
  const recordings = await adminService.listAdminRecordings();
  res.json({ ok: true, data: { recordings } });
});

export const getRecordingDownload = asyncHandler(async (req, res) => {
  const data = await adminService.getAdminRecordingSignedUrl(
    req.params.id,
    req.query.download === '1'
  );
  res.json({ ok: true, data });
});

export const deleteRecording = asyncHandler(async (req, res) => {
  const data = await adminService.deleteAdminRecording(req.user, req.params.id, req.ip);
  res.json({ ok: true, data });
});

export const listFiles = asyncHandler(async (_req, res) => {
  const data = await adminService.listAdminStorageFiles();
  res.json({ ok: true, data });
});

export const deleteFile = asyncHandler(async (req, res) => {
  const data = await adminService.deleteAdminFile(req.user, req.params.id, req.ip);
  res.json({ ok: true, data });
});

export const systemHealth = asyncHandler(async (_req, res) => {
  const data = await adminService.getAdminSystemHealth();
  res.json({ ok: true, data });
});
