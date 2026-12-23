import { api, getStoredMeetingToken } from './client';

export const authApi = {
  status: () => api.get('/auth/status').then((r) => r.data.data),
  session: () => api.get('/auth/session').then((r) => r.data.data),
  me: () => api.get('/auth/me').then((r) => r.data.data),
  register: (payload) => api.post('/auth/register', payload).then((r) => r.data.data),
  login: (payload) => api.post('/auth/login', payload).then((r) => r.data.data),
  googleSignIn: (payload) => api.post('/auth/google', payload).then((r) => r.data.data),
  getGoogleAuthUrl: (payload = {}) => api.post('/auth/google/url', payload).then((r) => r.data.data),
  exchangeGoogleCode: (code) => api.post('/auth/google/exchange', { code }).then((r) => r.data.data),
  googleLink: (payload) => api.post('/auth/google/link', payload).then((r) => r.data.data),
  requestOtp: (payload) => api.post('/auth/otp/request', payload).then((r) => r.data.data),
  verifyOtp: (payload) => api.post('/auth/otp/verify', payload).then((r) => r.data.data),
  loginWithOtp: (payload) => api.post('/auth/otp/login', payload).then((r) => r.data.data),
  verify2faLogin: (payload) => api.post('/auth/2fa/verify-login', payload).then((r) => r.data.data),
  logout: () => api.post('/auth/logout').then((r) => r.data.data),
  sessions: () => api.get('/auth/sessions').then((r) => r.data.data),
  revokeSession: (id) => api.delete(`/auth/sessions/${id}`).then((r) => r.data.data),
  setup2fa: () => api.post('/auth/2fa/setup').then((r) => r.data.data),
  enable2fa: (code) => api.post('/auth/2fa/enable', { code }).then((r) => r.data.data),
  disable2fa: (payload) => api.post('/auth/2fa/disable', payload).then((r) => r.data.data),
  changePassword: (payload) => api.patch('/auth/password', payload).then((r) => r.data.data),
  forgotPassword: (email) => api.post('/auth/forgot-password', { email }).then((r) => r.data.data),
  resetPassword: (payload) => api.post('/auth/reset-password', payload).then((r) => r.data.data),
};

export const usersApi = {
  updateProfile: (payload) => api.patch('/users/profile', payload).then((r) => r.data.data),
  getAvatarSignature: (payload) =>
    api.post('/users/avatar/signature', payload).then((r) => r.data.data),
  saveAvatar: (payload) => api.patch('/users/avatar', payload).then((r) => r.data.data),
  removeAvatar: () => api.delete('/users/avatar').then((r) => r.data.data),
  updatePreferences: (payload) => api.patch('/users/preferences', payload).then((r) => r.data.data),
  reminderPolicy: () => api.get('/users/reminder-policy').then((r) => r.data.data),
  notifications: (params = {}) =>
    api.get('/users/notifications', { params }).then((r) => r.data.data),
  markNotificationRead: (id) =>
    api.patch(`/users/notifications/${id}/read`).then((r) => r.data.data),
  markAllNotificationsRead: () =>
    api.patch('/users/notifications/read-all').then((r) => r.data.data),
  deleteNotification: (id) =>
    api.delete(`/users/notifications/${id}`).then((r) => r.data.data),
  clearNotifications: (all = false) =>
    api.delete('/users/notifications', { params: all ? { all: 1 } : {} }).then((r) => r.data.data),
  deleteAccount: (payload) =>
    api.delete('/users/account', { data: payload }).then((r) => r.data.data),
};

export const meetingsApi = {
  create: (payload = {}) => api.post('/meetings', payload).then((r) => r.data.data),
  lookup: (code) => api.get(`/meetings/lookup/${encodeURIComponent(code)}`).then((r) => r.data.data),
  join: (code, payload = {}) =>
    api.post(`/meetings/${encodeURIComponent(code)}/join`, payload).then((r) => r.data.data),
  refreshToken: (code, meetingToken) =>
    api
      .post(`/meetings/${encodeURIComponent(code)}/token`, {}, {
        headers: meetingToken ? { 'X-Meeting-Token': meetingToken } : undefined,
      })
      .then((r) => r.data.data),
  getState: (code, meetingToken) =>
    api
      .get(`/meetings/${encodeURIComponent(code)}/state`, {
        headers: meetingToken ? { 'X-Meeting-Token': meetingToken } : undefined,
      })
      .then((r) => r.data.data),
  leave: (code) => api.post(`/meetings/${encodeURIComponent(code)}/leave`).then((r) => r.data.data),
  heartbeat: (code, payload = {}, meetingToken) =>
    api
      .post(`/meetings/${encodeURIComponent(code)}/heartbeat`, payload, {
        headers: meetingToken ? { 'X-Meeting-Token': meetingToken } : undefined,
      })
      .then((r) => r.data.data),
  end: (code) => api.post(`/meetings/${encodeURIComponent(code)}/end`).then((r) => r.data.data),
  updateControls: (code, payload) =>
    api.patch(`/meetings/${encodeURIComponent(code)}/controls`, payload).then((r) => r.data.data),
  history: (q = '', includeArchived = false) =>
    api
      .get('/meetings/history', {
        params: {
          ...(q ? { q } : {}),
          ...(includeArchived ? { includeArchived: '1' } : {}),
        },
      })
      .then((r) => r.data.data),
  archive: (code, archived = true) =>
    api.post(`/meetings/${encodeURIComponent(code)}/archive`, { archived }).then((r) => r.data.data),
  deleteRecord: (code) =>
    api.delete(`/meetings/${encodeURIComponent(code)}`).then((r) => r.data.data),
  summary: (code) =>
    api.get(`/meetings/${encodeURIComponent(code)}/summary`).then((r) => r.data.data),
  audit: (code) => api.get(`/meetings/${encodeURIComponent(code)}/audit`).then((r) => r.data.data),
  respondObserverRequest: (code, sessionId, decision) =>
    api
      .post(`/meetings/${encodeURIComponent(code)}/support/respond`, { sessionId, decision })
      .then((r) => r.data.data),
  report: (code, payload) =>
    api.post(`/meetings/${encodeURIComponent(code)}/report`, payload).then((r) => r.data.data),
};

export const templatesApi = {
  list: () => api.get('/templates').then((r) => r.data.data),
  create: (payload) => api.post('/templates', payload).then((r) => r.data.data),
  update: (id, payload) => api.patch(`/templates/${id}`, payload).then((r) => r.data.data),
  remove: (id) => api.delete(`/templates/${id}`).then((r) => r.data.data),
};

export const notesApi = {
  get: (code) => api.get(`/meetings/${encodeURIComponent(code)}/notes`).then((r) => r.data.data),
  save: (code, payload) =>
    api.put(`/meetings/${encodeURIComponent(code)}/notes`, payload).then((r) => r.data.data),
  remove: (code) =>
    api.delete(`/meetings/${encodeURIComponent(code)}/notes`).then((r) => r.data.data),
};

export const participantsApi = {
  admit: (code, payload) =>
    api.post(`/meetings/${code}/participants/waiting-room/admit`, payload).then((r) => r.data.data),
  reject: (code, participantIdentity) =>
    api
      .post(`/meetings/${code}/participants/waiting-room/reject`, { participantIdentity })
      .then((r) => r.data.data),
  mute: (code, identity) =>
    api.post(`/meetings/${code}/participants/${encodeURIComponent(identity)}/mute`).then((r) => r.data.data),
  muteAll: (code, restrictUnmute = false) =>
    api.post(`/meetings/${code}/participants/mute-all`, { restrictUnmute }).then((r) => r.data.data),
  updatePermissions: (code, identity, perms) =>
    api
      .patch(`/meetings/${code}/participants/${encodeURIComponent(identity)}/permissions`, perms)
      .then((r) => r.data.data),
  updateRole: (code, identity, role) =>
    api
      .post(`/meetings/${code}/participants/${encodeURIComponent(identity)}/role`, { role })
      .then((r) => r.data.data),
  transferHost: (code, targetIdentity) =>
    api.post(`/meetings/${code}/participants/transfer-host`, { targetIdentity }).then((r) => r.data.data),
  remove: (code, identity, blockRejoin = false) =>
    api
      .post(`/meetings/${code}/participants/${encodeURIComponent(identity)}/remove`, { blockRejoin })
      .then((r) => r.data.data),
};

export const chatApi = {
  history: (code, afterSeq = 0) =>
    api.get(`/meetings/${code}/chat`, { params: { afterSeq } }).then((r) => r.data.data),
  send: (code, payload) => api.post(`/meetings/${code}/chat`, payload).then((r) => r.data.data),
  markRead: (code, payload) => api.post(`/meetings/${code}/chat/read`, payload).then((r) => r.data.data),
};

export const filesApi = {
  signUpload: (payload) => api.post('/files/sign-upload', payload).then((r) => r.data.data),
  confirmUpload: (payload) => api.post('/files/confirm', payload).then((r) => r.data.data),
  getDownloadUrl: (fileId, download = false, meetingCode = '') => {
    const token = meetingCode ? getStoredMeetingToken(meetingCode) : '';
    return api
      .get(`/files/${fileId}/url`, {
        params: download ? { download: '1' } : undefined,
        headers: token ? { 'X-Meeting-Token': token } : undefined,
      })
      .then((r) => r.data.data);
  },
};

export const pollsApi = {
  create: (code, payload) => api.post(`/meetings/${code}/polls`, payload).then((r) => r.data.data),
  vote: (code, pollId, optionIds) =>
    api.post(`/meetings/${code}/polls/${pollId}/vote`, { optionIds }).then((r) => r.data.data),
  updateStatus: (code, pollId, status) =>
    api.patch(`/meetings/${code}/polls/${pollId}`, { status }).then((r) => r.data.data),
  exportCsvUrl: (code, pollId) =>
    `${import.meta.env.VITE_API_URL || '/api/v1'}/meetings/${code}/polls/${pollId}/export?format=csv`,
};

export const qaApi = {
  submit: (code, text) => api.post(`/meetings/${code}/qa`, { text }).then((r) => r.data.data),
  upvote: (code, qid) => api.post(`/meetings/${code}/qa/${qid}/upvote`).then((r) => r.data.data),
  moderate: (code, qid, payload) =>
    api.patch(`/meetings/${code}/qa/${qid}`, payload).then((r) => r.data.data),
  remove: (code, qid) => api.delete(`/meetings/${code}/qa/${qid}`).then((r) => r.data.data),
};

export const breakoutsApi = {
  create: (code, payload) => api.post(`/meetings/${code}/breakouts`, payload).then((r) => r.data.data),
  assign: (code, participantIdentity, breakoutRoomId) =>
    api
      .patch(`/meetings/${code}/breakouts/assign`, { participantIdentity, breakoutRoomId })
      .then((r) => r.data.data),
  joinSelf: (code, breakoutRoomId) =>
    api.post(`/meetings/${code}/breakouts/join`, { breakoutRoomId }).then((r) => r.data.data),
  rename: (code, roomId, name) =>
    api.patch(`/meetings/${code}/breakouts/${roomId}`, { name }).then((r) => r.data.data),
  broadcast: (code, message) =>
    api.post(`/meetings/${code}/breakouts/broadcast`, { message }).then((r) => r.data.data),
  getToken: (code, breakoutRoomId) =>
    api.post(`/meetings/${code}/breakouts/token`, { breakoutRoomId }).then((r) => r.data.data),
  closeAll: (code) => api.post(`/meetings/${code}/breakouts/close`).then((r) => r.data.data),
};

export const recordingsApi = {
  list: (code) => api.get(`/meetings/${code}/recordings`).then((r) => r.data.data),
  start: (code, payload) => api.post(`/meetings/${code}/recordings/start`, payload).then((r) => r.data.data),
  createDriveUploadSession: (code, recordingId, payload) =>
    api
      .post(`/meetings/${code}/recordings/${recordingId}/drive-upload-session`, payload)
      .then((r) => r.data.data),
  pause: (code) => api.post(`/meetings/${code}/recordings/pause`).then((r) => r.data.data),
  resume: (code) => api.post(`/meetings/${code}/recordings/resume`).then((r) => r.data.data),
  stop: (code) => api.post(`/meetings/${code}/recordings/stop`).then((r) => r.data.data),
  clientComplete: (code, payload) =>
    api.post(`/meetings/${code}/recordings/client-complete`, payload).then((r) => r.data.data),
  clientUploadFailed: (code, payload) =>
    api.post(`/meetings/${code}/recordings/client-upload-failed`, payload).then((r) => r.data.data),
  consent: (code) => api.post(`/meetings/${code}/recordings/consent`).then((r) => r.data.data),
  listUserRecordings: (params = {}) =>
    api.get('/recordings', { params }).then((r) => r.data.data),
  getDownloadUrl: (recordingId, download = false) =>
    api
      .get(`/recordings/${recordingId}/download`, { params: download ? { download: '1' } : undefined })
      .then((r) => r.data.data),
  renameRecording: (recordingId, title) =>
    api.patch(`/recordings/${recordingId}`, { title }).then((r) => r.data.data),
  deleteRecording: (recordingId) =>
    api.delete(`/recordings/${recordingId}`).then((r) => r.data.data),
  retryUpload: (recordingId) =>
    api.post(`/recordings/${recordingId}/retry-upload`).then((r) => r.data.data),
};

export const integrationsApi = {
  googleDriveStatus: () =>
    api.get('/integrations/google-drive/status').then((r) => r.data.data),
  testGoogleDrive: () =>
    api.post('/integrations/google-drive/test').then((r) => r.data.data),
  googleDriveConnectUrl: (returnTo = '/settings?tab=recording') =>
    api.post('/integrations/google-drive/connect-url', { returnTo }).then((r) => r.data.data),
  googleDriveFolders: () =>
    api.get('/integrations/google-drive/folders').then((r) => r.data.data),
  createGoogleDriveFolder: (name, select = true) =>
    api.post('/integrations/google-drive/folders', { name, select }).then((r) => r.data.data),
  updateGoogleDrivePreferences: (payload) =>
    api.patch('/integrations/google-drive/preferences', payload).then((r) => r.data.data),
  disconnectGoogleDrive: () =>
    api.post('/integrations/google-drive/disconnect').then((r) => r.data.data),
  storageStatus: () => api.get('/integrations/storage/status').then((r) => r.data.data),
  updateStoragePreferences: (payload) =>
    api.patch('/integrations/storage/preferences', payload).then((r) => r.data.data),
  cloudConnectUrl: (provider, returnTo = '/settings?tab=recording') =>
    api
      .get(`/integrations/storage/${encodeURIComponent(provider)}/connect-url`, {
        params: { returnTo },
      })
      .then((r) => r.data.data),
  cloudTest: (provider) =>
    api.post(`/integrations/storage/${encodeURIComponent(provider)}/test`).then((r) => r.data.data),
  cloudFolders: (provider) =>
    api.get(`/integrations/storage/${encodeURIComponent(provider)}/folders`).then((r) => r.data.data),
  cloudCreateFolder: (provider, name) =>
    api
      .post(`/integrations/storage/${encodeURIComponent(provider)}/folders`, { name })
      .then((r) => r.data.data),
  cloudDisconnect: (provider) =>
    api.post(`/integrations/storage/${encodeURIComponent(provider)}/disconnect`).then((r) => r.data.data),
};

export const transcriptsApi = {
  get: (code, q = '') =>
    api.get(`/meetings/${code}/transcript`, { params: q ? { q } : undefined }).then((r) => r.data.data),
  generateSummary: (code) => api.post(`/meetings/${code}/ai/summary`).then((r) => r.data.data),
  askAi: (code, question) =>
    api.post(`/meetings/${code}/ai/ask`, { question }).then((r) => r.data.data),
  exportUrl: (code, format = 'txt') =>
    `${import.meta.env.VITE_API_URL || '/api/v1'}/meetings/${code}/transcript/export?format=${format}`,
};

export const schedulingApi = {
  upcoming: () => api.get('/scheduling/upcoming').then((r) => r.data.data),
  create: (payload) => api.post('/scheduling', payload).then((r) => r.data.data),
  update: (id, payload) => api.patch(`/scheduling/${id}`, payload).then((r) => r.data.data),
  cancel: (id) => api.delete(`/scheduling/${id}`).then((r) => r.data.data),
  icsUrl: (id) => `${import.meta.env.VITE_API_URL || '/api/v1'}/scheduling/${id}/ics`,
  downloadIcs: async (id, filename = 'meeting.ics') => {
    const res = await api.get(`/scheduling/${id}/ics`, { responseType: 'blob' });
    const url = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename.endsWith('.ics') ? filename : `${filename}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};

export const adminApi = {
  overview: () => api.get('/admin/overview').then((r) => r.data.data),
  health: () => api.get('/admin/health').then((r) => r.data.data),
  users: (params) => api.get('/admin/users', { params }).then((r) => r.data.data),
  userDetails: (id) => api.get(`/admin/users/${id}`).then((r) => r.data.data),
  updateUserStatus: (id, isActive) =>
    api.patch(`/admin/users/${id}/status`, { isActive }).then((r) => r.data.data),
  revokeUserSessions: (id) =>
    api.post(`/admin/users/${id}/revoke-sessions`).then((r) => r.data.data),
  meetings: (params) => api.get('/admin/meetings', { params }).then((r) => r.data.data),
  meetingDetails: (id) => api.get(`/admin/meetings/${id}`).then((r) => r.data.data),
  deleteMeeting: (id) => api.delete(`/admin/meetings/${id}`).then((r) => r.data.data),
  recordings: () => api.get('/admin/recordings').then((r) => r.data.data),
  recordingUrl: (id, download = false) =>
    api
      .get(`/admin/recordings/${id}/download`, { params: download ? { download: '1' } : undefined })
      .then((r) => r.data.data),
  deleteRecording: (id) => api.delete(`/admin/recordings/${id}`).then((r) => r.data.data),
  files: () => api.get('/admin/files').then((r) => r.data.data),
  deleteFile: (id) => api.delete(`/admin/files/${id}`).then((r) => r.data.data),
  legalOverview: () => api.get('/admin/legal/overview').then((r) => r.data.data),
  updateLegalSettings: (payload) =>
    api.patch('/admin/legal/settings', payload).then((r) => r.data.data),
  createLegalRevision: (slug, payload) =>
    api.post(`/admin/legal/documents/${encodeURIComponent(slug)}/revisions`, payload).then((r) => r.data.data),
  updateLegalRevision: (id, payload) =>
    api.patch(`/admin/legal/revisions/${id}`, payload).then((r) => r.data.data),
  publishLegalRevision: (id) =>
    api.post(`/admin/legal/revisions/${id}/publish`).then((r) => r.data.data),
  unpublishLegalRevision: (id) =>
    api.post(`/admin/legal/revisions/${id}/unpublish`).then((r) => r.data.data),
  legalAcceptances: (params = {}) =>
    api.get('/admin/legal/acceptances', { params }).then((r) => r.data.data),
  analytics: (range = '30d') =>
    api.get('/admin/analytics', { params: { range } }).then((r) => r.data.data),
  auditLogs: (limit = 80) =>
    api.get('/admin/audit-logs', { params: { limit } }).then((r) => r.data.data),
  roles: () => api.get('/admin/roles').then((r) => r.data.data),
  createRole: (payload) => api.post('/admin/roles', payload).then((r) => r.data.data),
  updateRole: (key, payload) =>
    api.patch(`/admin/roles/${encodeURIComponent(key)}`, payload).then((r) => r.data.data),
  deleteRole: (key) =>
    api.delete(`/admin/roles/${encodeURIComponent(key)}`).then((r) => r.data.data),
  assignUserRole: (id, adminRoleKey) =>
    api.patch(`/admin/users/${id}/role`, { adminRoleKey }).then((r) => r.data.data),
  supportSessions: () => api.get('/admin/support/sessions').then((r) => r.data.data),
  supportPolicy: () => api.get('/admin/support/policy').then((r) => r.data.data),
  saveSupportPolicy: (payload) => api.patch('/admin/support/policy', payload).then((r) => r.data.data),
  accountSupportProfile: (id) =>
    api.get(`/admin/support/users/${encodeURIComponent(id)}`).then((r) => r.data.data),
  requestObserverAccess: (code, reason, durationMinutes = 30) =>
    api
      .post(`/admin/support/meetings/${encodeURIComponent(code)}/request`, {
        reason,
        durationMinutes,
      })
      .then((r) => r.data.data),
  joinObserverSession: (sessionId) =>
    api.post(`/admin/support/sessions/${sessionId}/join`).then((r) => r.data.data),
  endSupportSession: (sessionId) =>
    api.post(`/admin/support/sessions/${sessionId}/end`).then((r) => r.data.data),
  startIntervention: (code, payload) =>
    api
      .post(`/admin/support/interventions/${encodeURIComponent(code)}/start`, payload)
      .then((r) => r.data.data),
  interventionDiagnostics: (sessionId) =>
    api.get(`/admin/support/interventions/${sessionId}/diagnostics`).then((r) => r.data.data),
  interventionAction: (sessionId, payload) =>
    api.post(`/admin/support/interventions/${sessionId}/action`, payload).then((r) => r.data.data),
  authSettings: () => api.get('/admin/auth/settings').then((r) => r.data.data),
  saveAuthSettings: (payload) => api.patch('/admin/auth/settings', payload).then((r) => r.data.data),
  emailOverview: (days = 30) =>
    api.get('/admin/email/overview', { params: { days } }).then((r) => r.data.data),
  saveEmailConfig: (payload) => api.patch('/admin/email/config', payload).then((r) => r.data.data),
  saveEmailQueueConfig: (payload) => api.patch('/admin/email/queue', payload).then((r) => r.data.data),
  previewEmailSender: (payload) => api.post('/admin/email/sender-preview', payload).then((r) => r.data.data),
  emailBranding: () => api.get('/admin/email/branding').then((r) => r.data.data),
  saveEmailBranding: (payload) => api.patch('/admin/email/branding', payload).then((r) => r.data.data),
  verifyEmailProviders: () => api.post('/admin/email/verify').then((r) => r.data.data),
  sendTestEmail: (payload) => api.post('/admin/email/test', payload).then((r) => r.data.data),
  gmailConnectUrl: (returnTo = '/admin?section=email') =>
    api.get('/admin/email/gmail/connect-url', { params: { returnTo } }).then((r) => r.data.data),
  emailTemplates: (params = {}) =>
    api.get('/admin/email/templates', { params }).then((r) => r.data.data),
  createEmailTemplate: (payload) =>
    api.post('/admin/email/templates', payload).then((r) => r.data.data),
  duplicateEmailTemplate: (key) =>
    api.post(`/admin/email/templates/${encodeURIComponent(key)}/duplicate`).then((r) => r.data.data),
  deleteEmailTemplate: (key) =>
    api.delete(`/admin/email/templates/${encodeURIComponent(key)}`).then((r) => r.data.data),
  updateEmailTemplate: (key, payload) =>
    api.patch(`/admin/email/templates/${encodeURIComponent(key)}`, payload).then((r) => r.data.data),
  restoreEmailTemplate: (key) =>
    api.post(`/admin/email/templates/${encodeURIComponent(key)}/restore`).then((r) => r.data.data),
  restoreEmailTemplateVersion: (key, version) =>
    api
      .post(`/admin/email/templates/${encodeURIComponent(key)}/versions/${version}/restore`)
      .then((r) => r.data.data),
  previewEmailTemplate: (key, payload) =>
    api.post(`/admin/email/templates/${encodeURIComponent(key)}/preview`, payload).then((r) => r.data.data),
  emailAutomations: () => api.get('/admin/email/automations').then((r) => r.data.data),
  updateEmailAutomation: (key, payload) =>
    api.patch(`/admin/email/automations/${encodeURIComponent(key)}`, payload).then((r) => r.data.data),
  reminderSettings: () => api.get('/admin/reminders/settings').then((r) => r.data.data),
  saveReminderSettings: (payload) =>
    api.patch('/admin/reminders/settings', payload).then((r) => r.data.data),
  reminderMonitoring: (params = {}) =>
    api.get('/admin/reminders/monitoring', { params }).then((r) => r.data.data),
  processDueReminders: () =>
    api.post('/admin/reminders/process-due').then((r) => r.data.data),
  retryReminder: (id) =>
    api.post(`/admin/reminders/${encodeURIComponent(id)}/retry`).then((r) => r.data.data),
  cancelReminder: (id) =>
    api.post(`/admin/reminders/${encodeURIComponent(id)}/cancel`).then((r) => r.data.data),
  estimateCampaign: (payload) =>
    api.post('/admin/email/campaigns/estimate', payload).then((r) => r.data.data),
  createCampaign: (payload) =>
    api.post('/admin/email/campaigns', payload).then((r) => r.data.data),
  queueCampaign: (id, scheduledFor) =>
    api.post(`/admin/email/campaigns/${id}/queue`, { scheduledFor }).then((r) => r.data.data),
  pauseCampaign: (id) =>
    api.post(`/admin/email/campaigns/${id}/pause`).then((r) => r.data.data),
  resumeCampaign: (id) =>
    api.post(`/admin/email/campaigns/${id}/resume`).then((r) => r.data.data),
  duplicateCampaign: (id) =>
    api.post(`/admin/email/campaigns/${id}/duplicate`).then((r) => r.data.data),
  cancelCampaign: (id) =>
    api.post(`/admin/email/campaigns/${id}/cancel`).then((r) => r.data.data),
  newsletterSubscribers: (params = {}) =>
    api.get('/admin/newsletter/subscribers', { params }).then((r) => r.data.data),
  updateSubscriber: (id, payload) =>
    api.patch(`/admin/newsletter/subscribers/${id}`, payload).then((r) => r.data.data),
  deleteSubscriber: (id) =>
    api.delete(`/admin/newsletter/subscribers/${id}`).then((r) => r.data.data),
  aiConfig: (days = 30) =>
    api.get('/admin/ai/config', { params: { days } }).then((r) => r.data.data),
  saveAiConfig: (payload) => api.patch('/admin/ai/config', payload).then((r) => r.data.data),
  testAiProvider: (provider, overrides = {}) =>
    api.post('/admin/ai/test', { provider, ...overrides }).then((r) => r.data.data),
  storagePolicy: () => api.get('/admin/storage/policy').then((r) => r.data.data),
  saveStoragePolicy: (payload) =>
    api.patch('/admin/storage/policy', payload).then((r) => r.data.data),
  previewRetention: (days) =>
    api.post('/admin/storage/retention/preview', { days }).then((r) => r.data.data),
  rateLimits: () => api.get('/admin/rate-limits').then((r) => r.data.data),
  updateRateLimit: (category, payload) =>
    api.patch(`/admin/rate-limits/${encodeURIComponent(category)}`, payload).then((r) => r.data.data),
};

export const legalApi = {
  overview: () => api.get('/legal/overview').then((r) => r.data.data),
  document: (slug) => api.get(`/legal/documents/${encodeURIComponent(slug)}`).then((r) => r.data.data),
  myAcceptances: () => api.get('/legal/my-acceptances').then((r) => r.data.data),
  accept: (payload) => api.post('/legal/accept', payload).then((r) => r.data.data),
};

export const newsletterApi = {
  subscribe: (payload) => api.post('/newsletter/subscribe', payload).then((r) => r.data.data),
  verify: (token) =>
    api.get('/newsletter/verify', { params: { token } }).then((r) => r.data.data),
  getPreferences: (token) =>
    api.get('/newsletter/preferences', { params: { token } }).then((r) => r.data.data),
  updatePreferences: (payload) =>
    api.patch('/newsletter/preferences', payload).then((r) => r.data.data),
  unsubscribe: (payload) =>
    api.post('/newsletter/unsubscribe', payload).then((r) => r.data.data),
  myStatus: () => api.get('/newsletter/my-status').then((r) => r.data.data),
  mySubscribe: (payload) => api.post('/newsletter/my-subscribe', payload).then((r) => r.data.data),
  myDismiss: () => api.post('/newsletter/my-dismiss').then((r) => r.data.data),
  myPreferences: (payload) => api.patch('/newsletter/my-preferences', payload).then((r) => r.data.data),
};

export const ownerApi = {
  status: (ghostToken) =>
    api
      .get('/owner/status', { headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined })
      .then((r) => r.data.data),
  activateGhost: (payload) => api.post('/owner/ghost/activate', payload).then((r) => r.data.data),
  reauthGhost: (payload, ghostToken) =>
    api
      .post('/owner/ghost/reauth', payload, {
        headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined,
      })
      .then((r) => r.data.data),
  deactivateGhost: (reason = '', ghostToken) =>
    api
      .post(
        '/owner/ghost/deactivate',
        { reason },
        { headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined }
      )
      .then((r) => r.data.data),
  sessions: () => api.get('/owner/sessions').then((r) => r.data.data),
  revokeSession: (id, reason, ghostToken) =>
    api
      .delete(`/owner/sessions/${id}`, {
        data: { reason },
        headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined,
      })
      .then((r) => r.data.data),
  overview: (ghostToken) =>
    api
      .get('/owner/overview', { headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined })
      .then((r) => r.data.data),
  analytics: (days = 14, ghostToken) =>
    api
      .get('/owner/analytics', {
        params: { days },
        headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined,
      })
      .then((r) => r.data.data),
  radarMeetings: (params = {}, ghostToken) =>
    api
      .get('/owner/radar/meetings', {
        params,
        headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined,
      })
      .then((r) => r.data.data),
  meetingDetail: (code, ghostToken) =>
    api
      .get(`/owner/meetings/${encodeURIComponent(code)}`, {
        headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined,
      })
      .then((r) => r.data.data),
  meetingAction: (code, payload, ghostToken) =>
    api
      .post(`/owner/meetings/${encodeURIComponent(code)}/actions`, payload, {
        headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined,
      })
      .then((r) => r.data.data),
  users: (params = {}, ghostToken) =>
    api
      .get('/owner/users', {
        params,
        headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined,
      })
      .then((r) => r.data.data),
  userSupport: (id, ghostToken) =>
    api
      .get(`/owner/users/${encodeURIComponent(id)}/support`, {
        headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined,
      })
      .then((r) => r.data.data),
  userAction: (id, payload, ghostToken) =>
    api
      .post(`/owner/users/${encodeURIComponent(id)}/actions`, payload, {
        headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined,
      })
      .then((r) => r.data.data),
  securityCenter: (params = {}, ghostToken) =>
    api
      .get('/owner/security', {
        params,
        headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined,
      })
      .then((r) => r.data.data),
  acknowledgeSecurityEvent: (id, ghostToken) =>
    api
      .post(
        `/owner/security/events/${id}/acknowledge`,
        {},
        { headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined }
      )
      .then((r) => r.data.data),
  createSecurityCase: (payload, ghostToken) =>
    api
      .post('/owner/security/cases', payload, {
        headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined,
      })
      .then((r) => r.data.data),
  updateSecurityCase: (id, payload, ghostToken) =>
    api
      .patch(`/owner/security/cases/${id}`, payload, {
        headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined,
      })
      .then((r) => r.data.data),
  emergencyStatus: (ghostToken) =>
    api
      .get('/owner/emergency', { headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined })
      .then((r) => r.data.data),
  executeEmergency: (payload, ghostToken) =>
    api
      .post('/owner/emergency/execute', payload, {
        headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined,
      })
      .then((r) => r.data.data),
  auditLogs: (params = {}, ghostToken) =>
    api
      .get('/owner/audit-logs', {
        params,
        headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined,
      })
      .then((r) => r.data.data),
  settings: (ghostToken) =>
    api
      .get('/owner/settings', { headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined })
      .then((r) => r.data.data),
  updateSettings: (payload, ghostToken) =>
    api
      .patch('/owner/settings', payload, {
        headers: ghostToken ? { 'X-Owner-Ghost-Token': ghostToken } : undefined,
      })
      .then((r) => r.data.data),
};
