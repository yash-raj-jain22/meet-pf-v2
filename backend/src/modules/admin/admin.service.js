import mongoose from 'mongoose';
import {
  isCloudinaryConfigured,
  isEgressS3Configured,
  isGoogleDriveConfigured,
} from '../../config/env.js';
import {
  AdminAuditLog,
  BackgroundJob,
  Meeting,
  MeetingAuditEvent,
  MeetingParticipant,
  Recording,
  ScheduledMeeting,
  Session,
  UploadedFile,
  User,
  UserGoogleDriveConnection,
} from '../../database/models/index.js';
import { deleteCloudinaryAsset, getSignedAuthenticatedUrl } from '../../services/cloudinaryService.js';
import { verifyBrevoConnection } from '../../services/emailService.js';
import { checkLiveKitHealth } from '../../services/livekitService.js';
import { assertRecordingSupportAuthorization } from '../../services/supportModeService.js';
import { UserStorageConnection } from '../../database/models/index.js';
import { getSocketIO } from '../../socket/emitter.js';
import { ApiError } from '../../utils/ApiError.js';
import { purgeMeetingRecords } from '../meetings/meetings.service.js';

async function recordAdminAudit({ actor, action, targetType, targetId = '', targetLabel = '', metadata = {}, ipAddress = '' }) {
  await AdminAuditLog.create({
    actorUserId: actor._id,
    actorEmail: actor.email,
    actorName: actor.name,
    action,
    targetType,
    targetId: String(targetId),
    targetLabel,
    metadata,
    ipAddress,
  });
}

export async function getAdminOverview() {
  const [
    totalUsers,
    activeUsers,
    totalMeetings,
    activeMeetings,
    completedMeetings,
    totalScheduled,
    totalRecordings,
    failedRecordingUploads,
    totalFiles,
    recordingStorageAgg,
    fileStorageAgg,
    recentAdminActivity,
    recentMeetingActivity,
    jobStatsAgg,
    recentFailedJobs,
    recentFailedRecordings,
    driveConnectedUsersCount,
    driveUploadsCompletedCount,
    driveUploadsFailedCount,
    driveUploadsPendingCount,
  ] = await Promise.all([
    User.countDocuments(),
    User.countDocuments({ isActive: true }),
    Meeting.countDocuments(),
    Meeting.countDocuments({ status: 'live' }),
    Meeting.countDocuments({ status: 'ended' }),
    ScheduledMeeting.countDocuments({ status: 'upcoming' }),
    Recording.countDocuments(),
    Recording.countDocuments({
      $or: [{ status: 'failed' }, { uploadStatus: { $in: ['failed', 'action_required'] } }],
    }),
    UploadedFile.countDocuments(),
    Recording.aggregate([{ $group: { _id: null, total: { $sum: '$sizeBytes' } } }]),
    UploadedFile.aggregate([{ $group: { _id: null, total: { $sum: '$sizeBytes' } } }]),
    AdminAuditLog.find().sort({ createdAt: -1 }).limit(12),
    MeetingAuditEvent.find().sort({ createdAt: -1 }).limit(12),
    BackgroundJob.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    BackgroundJob.find({ status: 'failed' })
      .select('type attempts lastError updatedAt')
      .sort({ updatedAt: -1 })
      .limit(8),
    Recording.find({
      $or: [{ status: 'failed' }, { uploadStatus: { $in: ['failed', 'action_required'] } }],
    })
      .select('title destination uploadStatus uploadError updatedAt')
      .sort({ updatedAt: -1 })
      .limit(8),
    UserGoogleDriveConnection.countDocuments({ connectionStatus: 'connected' }),
    Recording.countDocuments({ destination: 'google_drive', uploadStatus: 'completed' }),
    Recording.countDocuments({
      destination: 'google_drive',
      uploadStatus: { $in: ['failed', 'action_required'] },
    }),
    Recording.countDocuments({
      destination: 'google_drive',
      uploadStatus: { $in: ['pending', 'uploading'] },
    }),
  ]);

  const recordingBytes = recordingStorageAgg[0]?.total || 0;
  const fileBytes = fileStorageAgg[0]?.total || 0;
  const jobCounts = Object.fromEntries(jobStatsAgg.map((j) => [j._id, j.count]));

  const recentErrors = [
    ...recentFailedJobs.map((j) => ({
      id: `job:${j._id}`,
      source: `job:${j.type}`,
      message: j.lastError || 'Background job failed',
      timestamp: j.updatedAt,
    })),
    ...recentFailedRecordings.map((r) => ({
      id: `rec:${r._id}`,
      source: `recording:${r.destination || 'storage'}`,
      message: r.uploadError || `${r.title || 'Recording'} (${r.uploadStatus || 'failed'})`,
      timestamp: r.updatedAt,
    })),
  ]
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .slice(0, 10);

  const io = getSocketIO();

  return {
    stats: {
      totalUsers,
      activeUsers,
      totalMeetings,
      activeMeetings,
      completedMeetings,
      totalScheduled,
      totalRecordings,
      failedRecordingUploads,
      totalFiles,
      storageBytes: {
        recordings: recordingBytes,
        files: fileBytes,
        total: recordingBytes + fileBytes,
      },
      driveStats: {
        connectedUsersCount: driveConnectedUsersCount,
        successfulUploadsCount: driveUploadsCompletedCount,
        failedUploadsCount: driveUploadsFailedCount,
        pendingUploadsCount: driveUploadsPendingCount,
        integrationConfigured: isGoogleDriveConfigured(),
      },
    },
    recentErrors,
    systemHealth: {
      apiStatus: 'healthy',
      mongoConnected: mongoose.connection.readyState === 1,
      socketClients: io?.engine?.clientsCount || 0,
      jobs: {
        pending: jobCounts.pending || 0,
        processing: jobCounts.processing || 0,
        completed: jobCounts.completed || 0,
        failed: jobCounts.failed || 0,
      },
    },
    recentAdminActivity,
    recentMeetingActivity,
  };
}

export async function listAdminUsers({ q = '', status = 'all' }) {
  const filter = {};
  if (status === 'active') filter.isActive = true;
  else if (status === 'inactive') filter.isActive = false;

  if (q.trim()) {
    const regex = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ name: regex }, { email: regex }, { personalMeetingCode: regex }];
  }

  const users = await User.find(filter)
    .select('name email role adminRoleKey isActive avatarUrl avatarColor personalMeetingCode twoFactor.enabled createdAt lastLoginAt lastActiveAt')
    .sort({ createdAt: -1 })
    .limit(100);

  const userIds = users.map((u) => u._id);
  const [sessionCounts, hostedCounts] = await Promise.all([
    Session.aggregate([
      { $match: { userId: { $in: userIds }, revokedAt: null, expiresAt: { $gt: new Date() } } },
      { $group: { _id: '$userId', count: { $sum: 1 } } },
    ]),
    Meeting.aggregate([
      { $match: { hostId: { $in: userIds } } },
      { $group: { _id: '$hostId', count: { $sum: 1 } } },
    ]),
  ]);

  const sessMap = new Map(sessionCounts.map((s) => [String(s._id), s.count]));
  const hostedMap = new Map(hostedCounts.map((h) => [String(h._id), h.count]));

  return users.map((u) => ({
    ...u.toJSON(),
    activeSessionsCount: sessMap.get(String(u._id)) || 0,
    hostedMeetingsCount: hostedMap.get(String(u._id)) || 0,
  }));
}

export async function getAdminUserDetails(userId) {
  const user = await User.findById(userId).select(
    'name email role adminRoleKey isActive avatarUrl avatarColor personalMeetingCode twoFactor.enabled createdAt lastLoginAt lastActiveAt'
  );
  if (!user) throw ApiError.notFound('User not found');

  const [sessions, hostedMeetings, participations, recStorageAgg, fileStorageAgg, hasDriveConn, cloudConns] =
    await Promise.all([
      Session.find({ userId: user._id, revokedAt: null, expiresAt: { $gt: new Date() } })
        .select('deviceLabel ipAddress lastUsedAt createdAt expiresAt')
        .sort({ lastUsedAt: -1 }),
      Meeting.find({ hostId: user._id })
        .select('meetingCode title status type createdAt startedAt endedAt')
        .sort({ createdAt: -1 })
        .limit(20),
      MeetingParticipant.find({ userId: user._id })
        .populate('meetingId', 'meetingCode title status createdAt')
        .sort({ createdAt: -1 })
        .limit(20),
      Recording.aggregate([
        { $match: { $or: [{ ownerId: user._id }, { startedByUserId: user._id }] } },
        { $group: { _id: null, count: { $sum: 1 }, bytes: { $sum: '$sizeBytes' } } },
      ]),
      UploadedFile.aggregate([
        { $match: { ownerUserId: user._id } },
        { $group: { _id: null, count: { $sum: 1 }, bytes: { $sum: '$sizeBytes' } } },
      ]),
      UserGoogleDriveConnection.exists({ userId: user._id, connectionStatus: 'connected' }),
      UserStorageConnection.find({ userId: user._id, connectionStatus: 'connected' }).select('provider accountEmail'),
    ]);

  return {
    user: user.toJSON(),
    sessions,
    hostedMeetings,
    participations,
    storageSummary: {
      recordingsCount: recStorageAgg[0]?.count || 0,
      recordingsBytes: recStorageAgg[0]?.bytes || 0,
      filesCount: fileStorageAgg[0]?.count || 0,
      filesBytes: fileStorageAgg[0]?.bytes || 0,
      googleDriveConnected: Boolean(hasDriveConn),
      onedriveConnected: cloudConns.some((c) => c.provider === 'onedrive'),
      dropboxConnected: cloudConns.some((c) => c.provider === 'dropbox'),
    },
  };
}

export async function updateAdminUserStatus(actor, targetUserId, isActive, ipAddress) {
  const user = await User.findById(targetUserId);
  if (!user) throw ApiError.notFound('User not found');

  if (String(user._id) === String(actor._id) && !isActive) {
    throw ApiError.badRequest('Owner cannot deactivate their own account');
  }
  if (user.role === 'owner' && !isActive) {
    throw ApiError.forbidden('Cannot deactivate an owner account');
  }

  user.isActive = isActive;
  await user.save();

  if (!isActive) {
    await Session.updateMany(
      { userId: user._id, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
  }

  await recordAdminAudit({
    actor,
    action: isActive ? 'user.activated' : 'user.deactivated',
    targetType: 'user',
    targetId: user._id,
    targetLabel: user.email,
    ipAddress,
  });

  return user.toJSON();
}

export async function revokeAllUserSessionsAdmin(actor, targetUserId, ipAddress) {
  const user = await User.findById(targetUserId);
  if (!user) throw ApiError.notFound('User not found');

  const res = await Session.updateMany(
    { userId: user._id, revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );

  await recordAdminAudit({
    actor,
    action: 'user.sessions_revoked',
    targetType: 'user',
    targetId: user._id,
    targetLabel: user.email,
    metadata: { revokedCount: res.modifiedCount },
    ipAddress,
  });

  return { revokedCount: res.modifiedCount };
}

export async function listAdminMeetings({ q = '', status = 'all' }) {
  const filter = {};
  if (status !== 'all') filter.status = status;

  if (q.trim()) {
    const regex = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ title: regex }, { meetingCode: regex }];
  }

  const meetings = await Meeting.find(filter)
    .populate('hostId', 'name email')
    .sort({ createdAt: -1 })
    .limit(100);

  const ids = meetings.map((m) => m._id);
  const participantAgg = await MeetingParticipant.aggregate([
    { $match: { meetingId: { $in: ids } } },
    { $group: { _id: '$meetingId', total: { $sum: 1 } } },
  ]);
  const pMap = new Map(participantAgg.map((p) => [String(p._id), p.total]));

  return meetings.map((m) => {
    const durationSec =
      m.startedAt && m.endedAt
        ? Math.max(0, Math.round((new Date(m.endedAt).getTime() - new Date(m.startedAt).getTime()) / 1000))
        : 0;
    return {
      id: m._id,
      meetingCode: m.meetingCode,
      title: m.title,
      type: m.type,
      status: m.status,
      host: m.hostId ? { id: m.hostId._id, name: m.hostId.name, email: m.hostId.email } : null,
      accessPolicy: m.accessPolicy,
      isLocked: m.isLocked,
      waitingRoomEnabled: m.waitingRoomEnabled,
      participantCount: pMap.get(String(m._id)) || 0,
      durationSec,
      createdAt: m.createdAt,
      startedAt: m.startedAt,
      endedAt: m.endedAt,
    };
  });
}

export async function getAdminMeetingDetails(meetingId) {
  const meeting = await Meeting.findById(meetingId).populate('hostId', 'name email');
  if (!meeting) throw ApiError.notFound('Meeting not found');

  const [participants, auditEvents] = await Promise.all([
    MeetingParticipant.find({ meetingId: meeting._id })
      .select('displayName role status joinedAt leftAt totalDurationSec')
      .sort({ createdAt: 1 }),
    MeetingAuditEvent.find({ meetingId: meeting._id }).sort({ createdAt: -1 }).limit(50),
  ]);

  return {
    meeting: {
      id: meeting._id,
      meetingCode: meeting.meetingCode,
      title: meeting.title,
      type: meeting.type,
      status: meeting.status,
      host: meeting.hostId,
      accessPolicy: meeting.accessPolicy,
      waitingRoomEnabled: meeting.waitingRoomEnabled,
      isLocked: meeting.isLocked,
      createdAt: meeting.createdAt,
      startedAt: meeting.startedAt,
      endedAt: meeting.endedAt,
    },
    participants,
    auditEvents,
  };
}

export async function deleteAdminMeeting(actor, meetingId, ipAddress) {
  const meeting = await Meeting.findById(meetingId);
  if (!meeting) throw ApiError.notFound('Meeting not found');

  await purgeMeetingRecords(meeting);

  await recordAdminAudit({
    actor,
    action: 'meeting.deleted',
    targetType: 'meeting',
    targetId: meetingId,
    targetLabel: `${meeting.title} (${meeting.meetingCode})`,
    ipAddress,
  });

  return { deleted: true };
}

export async function listAdminRecordings() {
  const recordings = await Recording.find()
    .populate('meetingId', 'title meetingCode')
    .populate('startedByUserId', 'name email')
    .sort({ createdAt: -1 })
    .limit(100);

  // Never expose private Drive file IDs, Drive links, Drive emails, or OAuth tokens to admin
  return recordings.map((r) => ({
    id: r._id,
    title: r.title,
    mode: r.mode,
    source: r.source,
    destination: r.destination || 'app_storage',
    status: r.status,
    processingStatus: r.processingStatus || r.status,
    uploadStatus: r.uploadStatus || (r.status === 'ready' ? 'completed' : 'pending'),
    uploadError: r.uploadError ? String(r.uploadError).slice(0, 240) : '',
    hasPlayableAppMedia:
      !['google_drive', 'onedrive', 'dropbox'].includes(r.destination) &&
      r.status === 'ready' &&
      Boolean(r.cloudinaryPublicId),
    canAdminDelete: !['google_drive', 'onedrive', 'dropbox'].includes(r.destination),
    format: r.format,
    durationSec: r.durationSec,
    sizeBytes: r.sizeBytes,
    accessPolicy: r.accessPolicy,
    consentCount: r.consentAcknowledgedIdentities?.length || 0,
    meeting: r.meetingId,
    startedBy: r.startedByUserId,
    createdAt: r.createdAt,
    expiresAt: r.expiresAt,
  }));
}

export async function getAdminRecordingSignedUrl(recordingId, download = false, actor = null) {
  const rec = await Recording.findById(recordingId);
  if (!rec) throw ApiError.notFound('Recording not found');
  if (['google_drive', 'onedrive', 'dropbox'].includes(rec.destination)) {
    throw ApiError.forbidden(
      'Recordings stored in personal cloud storage are private to the owner account'
    );
  }
  const ownerId = rec.ownerId || rec.startedByUserId;
  if (actor && String(ownerId) !== String(actor._id) && actor.role !== 'owner') {
    await assertRecordingSupportAuthorization(rec, actor);
  }
  if (rec.status !== 'ready' || !rec.cloudinaryPublicId) {
    throw ApiError.badRequest('Recording media is not available for playback');
  }
  const url = getSignedAuthenticatedUrl({
    publicId: rec.cloudinaryPublicId,
    resourceType: rec.resourceType || 'video',
    deliveryType: rec.deliveryType || 'authenticated',
    format: rec.format,
    expiresInSec: 900,
    attachment: download,
  });
  return { url, expiresInSec: 900 };
}

export async function deleteAdminRecording(actor, recordingId, ipAddress) {
  const rec = await Recording.findById(recordingId);
  if (!rec) throw ApiError.notFound('Recording not found');

  if (['google_drive', 'onedrive', 'dropbox'].includes(rec.destination)) {
    throw ApiError.forbidden(
      'Admins cannot delete recordings stored in a user’s personal cloud drive',
      'ADMIN_DRIVE_FORBIDDEN'
    );
  }

  if (rec.cloudinaryPublicId) {
    await deleteCloudinaryAsset({
      publicId: rec.cloudinaryPublicId,
      resourceType: rec.resourceType || 'video',
      deliveryType: rec.deliveryType || 'authenticated',
    }).catch(() => {});
  }
  await rec.deleteOne();

  await recordAdminAudit({
    actor,
    action: 'recording.deleted',
    targetType: 'recording',
    targetId: recordingId,
    targetLabel: rec.title || String(recordingId),
    metadata: { sizeBytes: rec.sizeBytes, destination: rec.destination || 'app_storage' },
    ipAddress,
  });

  return { deleted: true };
}

export async function listAdminStorageFiles() {
  const [files, recAgg, fileAgg] = await Promise.all([
    UploadedFile.find()
      .populate('ownerUserId', 'name email')
      .populate('meetingId', 'title meetingCode')
      .sort({ createdAt: -1 })
      .limit(100),
    Recording.aggregate([{ $group: { _id: null, total: { $sum: '$sizeBytes' }, count: { $sum: 1 } } }]),
    UploadedFile.aggregate([{ $group: { _id: null, total: { $sum: '$sizeBytes' }, count: { $sum: 1 } } }]),
  ]);

  return {
    summary: {
      recordingsBytes: recAgg[0]?.total || 0,
      recordingsCount: recAgg[0]?.count || 0,
      filesBytes: fileAgg[0]?.total || 0,
      filesCount: fileAgg[0]?.count || 0,
    },
    files,
  };
}

export async function deleteAdminFile(actor, fileId, ipAddress) {
  const file = await UploadedFile.findById(fileId);
  if (!file) throw ApiError.notFound('File not found');

  await deleteCloudinaryAsset({
    publicId: file.cloudinaryPublicId,
    resourceType: file.resourceType || 'raw',
    deliveryType: file.deliveryType || 'authenticated',
  }).catch(() => {});

  await file.deleteOne();

  await recordAdminAudit({
    actor,
    action: 'file.deleted',
    targetType: 'file',
    targetId: fileId,
    targetLabel: file.originalName,
    metadata: { sizeBytes: file.sizeBytes },
    ipAddress,
  });

  return { deleted: true };
}

export async function getAdminSystemHealth() {
  const [
    livekit,
    brevo,
    jobCountsAgg,
    failedJobs,
    failedRecordings,
    driveConnectedUsers,
    adminLogs,
    securityEvents,
  ] = await Promise.all([
    checkLiveKitHealth(),
    verifyBrevoConnection(),
    BackgroundJob.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    BackgroundJob.find({ status: 'failed' })
      .select('type attempts lastError updatedAt')
      .sort({ updatedAt: -1 })
      .limit(15),
    Recording.find({
      $or: [{ status: 'failed' }, { uploadStatus: { $in: ['failed', 'action_required'] } }],
    })
      .select('title destination uploadStatus uploadError updatedAt')
      .sort({ updatedAt: -1 })
      .limit(15),
    UserGoogleDriveConnection.countDocuments({ connectionStatus: 'connected' }),
    AdminAuditLog.find().sort({ createdAt: -1 }).limit(30),
    MeetingAuditEvent.find({
      action: {
        $in: [
          'participant.blocked',
          'participant.removed',
          'meeting.ended',
          'meeting.controls_updated',
          'meeting.host_transferred',
        ],
      },
    })
      .sort({ createdAt: -1 })
      .limit(25),
  ]);

  const io = getSocketIO();
  const jobCounts = Object.fromEntries(jobCountsAgg.map((j) => [j._id, j.count]));
  const driveConfigured = isGoogleDriveConfigured();
  const cloudinaryConfigured = isCloudinaryConfigured();
  const egressConfigured = isEgressS3Configured();
  const failedJobsCount = jobCounts.failed || 0;
  const failedRecsCount = failedRecordings.length;

  const services = [
    {
      id: 'api',
      name: 'Backend API',
      state: 'operational',
      detail: `Uptime ${Math.round(process.uptime())}s · RSS ${Math.round(
        process.memoryUsage().rss / 1024 / 1024
      )} MB`,
    },
    {
      id: 'mongodb',
      name: 'MongoDB Atlas',
      state: mongoose.connection.readyState === 1 ? 'operational' : 'unavailable',
      detail: mongoose.connection.readyState === 1 ? 'Connected' : 'Disconnected',
    },
    {
      id: 'socketIo',
      name: 'Socket.IO',
      state: io ? 'operational' : 'unavailable',
      detail: `${io?.engine?.clientsCount || 0} connected client(s)`,
    },
    {
      id: 'livekit',
      name: 'LiveKit Cloud',
      state: livekit.reachable ? 'operational' : livekit.configured ? 'degraded' : 'unavailable',
      detail: livekit.reachable
        ? `${livekit.activeRoomsCount} active SFU room(s)`
        : livekit.error || 'Credentials not configured',
    },
    {
      id: 'googleDrive',
      name: 'Google Drive OAuth',
      state: driveConfigured ? 'operational' : 'unavailable',
      detail: driveConfigured
        ? `${driveConnectedUsers} user account(s) connected`
        : 'Set GOOGLE_CLIENT_* env vars to enable OAuth',
    },
    {
      id: 'brevo',
      name: 'Brevo Email',
      state: brevo.reachable ? 'operational' : brevo.configured ? 'degraded' : 'unavailable',
      detail: brevo.configured
        ? brevo.mode === 'http_api'
          ? 'api.brevo.com:443 (HTTPS v3)'
          : `${brevo.host}:${brevo.port}`
        : 'Set BREVO_API_KEY or BREVO_SMTP_*',
    },
    {
      id: 'jobs',
      name: 'Background Jobs',
      state: failedJobsCount > 0 ? 'degraded' : 'operational',
      detail: `${jobCounts.pending || 0} pending · ${jobCounts.completed || 0} completed · ${failedJobsCount} failed`,
    },
    {
      id: 'recordingProcessing',
      name: 'Recording Processing',
      state:
        failedRecsCount > 0
          ? 'degraded'
          : driveConfigured || cloudinaryConfigured || egressConfigured
            ? 'operational'
            : 'unavailable',
      detail:
        failedRecsCount > 0
          ? `${failedRecsCount} failed/incomplete upload(s)`
          : egressConfigured
            ? 'Cloud Egress + client capture available'
            : 'Client capture + Drive/Cloudinary destinations active',
    },
  ];

  return {
    api: {
      status: 'healthy',
      state: 'operational',
      uptimeSec: Math.round(process.uptime()),
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      nodeVersion: process.version,
    },
    mongodb: {
      status: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      state: mongoose.connection.readyState === 1 ? 'operational' : 'unavailable',
    },
    socketIo: {
      status: io ? 'active' : 'inactive',
      state: io ? 'operational' : 'unavailable',
      connectedClients: io?.engine?.clientsCount || 0,
    },
    livekit,
    googleDrive: {
      configured: driveConfigured,
      state: driveConfigured ? 'operational' : 'unavailable',
      connectedAccounts: driveConnectedUsers,
    },
    brevo,
    cloudinary: {
      configured: cloudinaryConfigured,
      state: cloudinaryConfigured ? 'operational' : 'unavailable',
    },
    jobs: {
      pending: jobCounts.pending || 0,
      processing: jobCounts.processing || 0,
      completed: jobCounts.completed || 0,
      failed: failedJobsCount,
      recentErrors: failedJobs,
    },
    recordingProcessing: {
      state:
        failedRecsCount > 0
          ? 'degraded'
          : driveConfigured || cloudinaryConfigured || egressConfigured
            ? 'operational'
            : 'unavailable',
      failedUploads: failedRecsCount,
      recentFailures: failedRecordings,
    },
    services,
    adminAuditLogs: adminLogs,
    securityEvents,
  };
}
