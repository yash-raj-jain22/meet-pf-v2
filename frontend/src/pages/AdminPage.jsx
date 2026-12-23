import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertCircle,
  Bell,
  Calendar,
  CheckCircle2,
  Database,
  Download,
  Eye,
  FileText,
  HardDrive,
  LayoutDashboard,
  LogOut,
  Mail,
  Play,
  RefreshCw,
  Scale,
  Search,
  Shield,
  Trash2,
  UserCheck,
  UserX,
  Users,
  Video,
} from 'lucide-react';
import { toast } from 'sonner';
import { adminApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { AppHeader } from '@/components/layout/AppHeader';
import { AdminLegalSection } from '@/components/admin/AdminLegalSection';
import { useEffect as useAdminEffect } from 'react';
import { useQuery as useAdminQuery } from '@tanstack/react-query';
import { useSelector as useAdminSelector } from 'react-redux';
import {
  BarChart3 as IconBarChart,
  Gauge as IconGauge,
  Headphones as IconHeadphones,
  KeyRound as IconKeyRound,
  Mail as IconMail,
  MailCheck as IconMailCheck,
  SlidersHorizontal as IconSliders,
  Sparkles as IconSparkles,
} from 'lucide-react';
import { ShieldAlert as AdminAuthIcon } from 'lucide-react';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { AdminAiSection } from '@/components/admin/AdminAiSection';
import { AdminAnalyticsSection } from '@/components/admin/AdminAnalyticsSection';
import { AdminAuthSection } from '@/components/admin/AdminAuthSection';
import { AdminEmailSection } from '@/components/admin/AdminEmailSection';
import { AdminNewsletterSection } from '@/components/admin/AdminNewsletterSection';
import { AdminRateLimitsSection } from '@/components/admin/AdminRateLimitsSection';
import { AdminRemindersSection } from '@/components/admin/AdminRemindersSection';
import { AdminRolesSection } from '@/components/admin/AdminRolesSection';
import { AdminStoragePolicySection } from '@/components/admin/AdminStoragePolicySection';
import { AdminSupportSection } from '@/components/admin/AdminSupportSection';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge, Card } from '@/components/ui/surfaces';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatBytes, formatDuration } from '@/lib/utils';

const ALL_NAV_ITEMS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, permissions: ['view_overview'] },
  { id: 'analytics', label: 'Analytics', icon: IconBarChart, permissions: ['view_analytics'] },
  { id: 'users', label: 'Users', icon: Users, permissions: ['view_users', 'manage_users'] },
  { id: 'roles', label: 'Roles & RBAC', icon: IconKeyRound, permissions: ['manage_roles'] },
  { id: 'meetings', label: 'Meetings', icon: Video, permissions: ['view_meetings', 'manage_meetings'] },
  {
    id: 'support',
    label: 'Support Mode',
    icon: IconHeadphones,
    permissions: ['enter_support_observer_mode', 'view_audit_logs'],
  },
  {
    id: 'storage',
    label: 'Recordings & Files',
    icon: HardDrive,
    permissions: ['view_recordings', 'manage_recording_policies'],
  },
  {
    id: 'storage_policy',
    label: 'Storage & Retention',
    icon: IconSliders,
    permissions: ['manage_storage_providers', 'manage_recording_policies'],
  },
  {
    id: 'email',
    label: 'Email & Automation',
    icon: IconMail,
    permissions: ['manage_email_config', 'send_email_campaigns'],
  },
  {
    id: 'reminders',
    label: 'Reminders & Alerts',
    icon: Bell,
    permissions: ['manage_app_settings', 'manage_email_config', 'view_overview'],
  },
  {
    id: 'newsletter',
    label: 'Newsletter',
    icon: IconMailCheck,
    permissions: ['manage_subscribers'],
  },
  {
    id: 'auth',
    label: 'Auth & OTP',
    icon: AdminAuthIcon,
    permissions: ['manage_auth_settings', 'manage_settings'],
  },
  {
    id: 'ai',
    label: 'AI Providers',
    icon: IconSparkles,
    permissions: ['configure_ai', 'view_ai_usage'],
  },
  {
    id: 'rate_limits',
    label: 'Rate Limits',
    icon: IconGauge,
    permissions: ['manage_rate_limits', 'view_audit_logs'],
  },
  {
    id: 'legal',
    label: 'Legal & Compliance',
    icon: Scale,
    permissions: ['manage_legal', 'manage_app_settings'],
  },
  {
    id: 'health',
    label: 'System Health & Audit',
    icon: Activity,
    permissions: ['view_audit_logs', 'manage_app_settings', 'view_overview'],
  },
];

export function AdminPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const [section, setSection] = useState(() => {
    const initial = searchParams.get('section');
    return ALL_NAV_ITEMS.some((i) => i.id === initial) ? initial : 'overview';
  });

  useEffect(() => {
    const qSec = searchParams.get('section');
    if (qSec && ALL_NAV_ITEMS.some((i) => i.id === qSec)) {
      setSection(qSec);
    }
  }, [searchParams]);

  // Filters
  const [userQuery, setUserQuery] = useState('');
  const [userStatus, setUserStatus] = useState('all');
  const [meetingQuery, setMeetingQuery] = useState('');
  const [meetingStatus, setMeetingStatus] = useState('all');

  // Modals & Confirmations
  const [selectedUserId, setSelectedUserId] = useState(null);
  const [selectedMeetingId, setSelectedMeetingId] = useState(null);
  const [confirmAction, setConfirmAction] = useState(null);
  const [playbackUrl, setPlaybackUrl] = useState('');

  const { data: overviewData, isLoading: loadingOverview } = useQuery({
    queryKey: ['admin-overview'],
    queryFn: adminApi.overview,
    enabled: section === 'overview',
  });

  const { data: usersData, isLoading: loadingUsers } = useQuery({
    queryKey: ['admin-users', userQuery, userStatus],
    queryFn: () => adminApi.users({ q: userQuery, status: userStatus }),
    enabled: section === 'users',
  });

  const { data: userDetailData } = useQuery({
    queryKey: ['admin-user-detail', selectedUserId],
    queryFn: () => adminApi.userDetails(selectedUserId),
    enabled: Boolean(selectedUserId),
  });

  const { data: userSupportData } = useQuery({
    queryKey: ['admin-account-support-profile', selectedUserId],
    queryFn: () => adminApi.accountSupportProfile(selectedUserId),
    enabled: Boolean(selectedUserId),
    retry: false,
  });

  const { data: meetingsData, isLoading: loadingMeetings } = useQuery({
    queryKey: ['admin-meetings', meetingQuery, meetingStatus],
    queryFn: () => adminApi.meetings({ q: meetingQuery, status: meetingStatus }),
    enabled: section === 'meetings',
  });

  const { data: meetingDetailData } = useQuery({
    queryKey: ['admin-meeting-detail', selectedMeetingId],
    queryFn: () => adminApi.meetingDetails(selectedMeetingId),
    enabled: Boolean(selectedMeetingId),
  });

  const { data: recordingsData, isLoading: loadingRecordings } = useQuery({
    queryKey: ['admin-recordings'],
    queryFn: adminApi.recordings,
    enabled: section === 'storage',
  });

  const { data: filesData, isLoading: loadingFiles } = useQuery({
    queryKey: ['admin-files'],
    queryFn: adminApi.files,
    enabled: section === 'storage',
  });

  const {
    data: healthData,
    isLoading: loadingHealth,
    refetch: refetchHealth,
    isFetching: fetchingHealth,
  } = useQuery({
    queryKey: ['admin-health'],
    queryFn: adminApi.health,
    enabled: section === 'health',
  });

  const actionMutation = useMutation({
    mutationFn: async (action) => {
      if (action.type === 'toggleUser') {
        return adminApi.updateUserStatus(action.id, action.nextActive);
      }
      if (action.type === 'revokeSessions') {
        return adminApi.revokeUserSessions(action.id);
      }
      if (action.type === 'deleteMeeting') {
        return adminApi.deleteMeeting(action.id);
      }
      if (action.type === 'deleteRecording') {
        return adminApi.deleteRecording(action.id);
      }
      if (action.type === 'deleteFile') {
        return adminApi.deleteFile(action.id);
      }
      return null;
    },
    onSuccess: (_res, action) => {
      toast.success(action.successMessage || 'Action completed');
      setConfirmAction(null);
      queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      queryClient.invalidateQueries({ queryKey: ['admin-user-detail'] });
      queryClient.invalidateQueries({ queryKey: ['admin-meetings'] });
      queryClient.invalidateQueries({ queryKey: ['admin-recordings'] });
      queryClient.invalidateQueries({ queryKey: ['admin-files'] });
      queryClient.invalidateQueries({ queryKey: ['admin-health'] });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err));
    },
  });

  const handleRecordingAccess = async (id, download = false) => {
    try {
      const res = await adminApi.recordingUrl(id, download);
      if (download) {
        window.open(res.url, '_blank', 'noopener,noreferrer');
      } else {
        setPlaybackUrl(res.url);
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  const currentAdminUser = useAdminSelector((s) => s.auth.user);
  const userPerms = new Set(currentAdminUser?.permissions || []);
  const isOwnerUser = currentAdminUser?.role === 'owner';
  const visibleNavItems = ALL_NAV_ITEMS.filter((item) => {
    if (isOwnerUser) return true;
    if (!userPerms.size) return item.id === 'overview';
    return item.permissions.some((p) => userPerms.has(p));
  });

  const { data: auditLogsData } = useAdminQuery({
    queryKey: ['admin-audit-logs'],
    queryFn: () => adminApi.auditLogs(100),
    enabled: section === 'health',
  });

  useAdminEffect(() => {
    if (visibleNavItems.length > 0 && !visibleNavItems.some((item) => item.id === section)) {
      const firstId = visibleNavItems[0].id;
      setSection(firstId);
      setSearchParams({ section: firstId }, { replace: true });
    }
  }, [section, visibleNavItems, setSearchParams]);

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)]">
      <AppHeader />

      <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col lg:flex-row gap-6 px-4 py-6 sm:px-6">
        {/* Sidebar Navigation */}
        <aside className="lg:w-64 shrink-0">
          <Card className="p-3 space-y-1">
            <div className="flex items-center justify-between gap-2 px-3 py-2 mb-1 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-2 min-w-0">
                <Shield className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" />
                <span className="truncate text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  {isOwnerUser
                    ? 'Owner Admin'
                    : (currentAdminUser?.adminRoleKey || 'Admin Console').replace(/_/g, ' ')}
                </span>
              </div>
              <Badge variant="default" className="text-[10px] shrink-0">
                {visibleNavItems.length}
              </Badge>
            </div>

            {/* Compact mobile section picker */}
            <div className="lg:hidden px-1 pb-2">
              <select
                value={section}
                onChange={(e) => {
                  const next = e.target.value;
                  setSection(next);
                  setSearchParams({ section: next }, { replace: true });
                }}
                aria-label="Admin section"
                className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-medium"
              >
                {visibleNavItems.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="hidden lg:flex lg:flex-col gap-1">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSection(item.id);
                      setSearchParams({ section: item.id }, { replace: true });
                    }}
                    className={`flex items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {item.label}
                  </button>
                );
              })}
            </div>
          </Card>
        </aside>

        {/* Main Content */}
        <main className="flex-1 min-w-0 space-y-6">
          {/* OVERVIEW */}
          {section === 'overview' && (
            <>
              <div>
                <h1 className="text-2xl font-semibold">Admin Overview</h1>
                <p className="text-sm text-[var(--text-secondary)]">
                  Real-time workspace statistics, system status, and recent operational activity.
                </p>
              </div>

              {loadingOverview ? (
                <div className="py-12 text-center text-sm text-[var(--text-muted)]">
                  Loading overview metrics...
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                    {[
                      {
                        label: 'Registered Users',
                        value: overviewData?.stats.totalUsers ?? 0,
                        sub: `${overviewData?.stats.activeUsers ?? 0} active`,
                      },
                      {
                        label: 'Meetings',
                        value: overviewData?.stats.totalMeetings ?? 0,
                        sub: `${overviewData?.stats.activeMeetings ?? 0} live · ${overviewData?.stats.completedMeetings ?? 0} completed`,
                      },
                      {
                        label: 'Scheduled',
                        value: overviewData?.stats.totalScheduled ?? 0,
                        sub: 'Upcoming',
                      },
                      {
                        label: 'Drive Connections',
                        value: overviewData?.stats?.driveStats?.connectedUsersCount ?? 0,
                        sub: `${overviewData?.stats?.driveStats?.successfulUploadsCount ?? 0} uploaded · ${overviewData?.stats?.driveStats?.pendingUploadsCount ?? 0} pending`,
                      },
                      {
                        label: 'Recordings',
                        value: overviewData?.stats.totalRecordings ?? 0,
                        sub: `${overviewData?.stats.failedRecordingUploads ?? 0} failed upload(s)`,
                      },
                      {
                        label: 'Storage Usage',
                        value: formatBytes(overviewData?.stats.storageBytes?.total),
                        sub: `${overviewData?.stats.totalFiles ?? 0} chat file(s)`,
                      },
                    ].map((stat) => (
                      <Card key={stat.label} className="p-4 space-y-1">
                        <div className="text-xs text-[var(--text-muted)]">{stat.label}</div>
                        <div className="text-xl font-semibold">{stat.value}</div>
                        <div className="text-xs text-[var(--text-secondary)]">{stat.sub}</div>
                      </Card>
                    ))}
                  </div>

                  {overviewData?.recentErrors?.length > 0 && (
                    <Card className="p-4 space-y-2 border-[var(--danger)]/35">
                      <h2 className="text-sm font-semibold flex items-center gap-1.5 text-[var(--danger)]">
                        <AlertCircle className="h-4 w-4" />
                        Recent Application & Upload Errors
                      </h2>
                      <div className="space-y-1.5 max-h-40 overflow-y-auto text-xs">
                        {overviewData.recentErrors.map((err) => (
                          <div
                            key={err.id}
                            className="flex items-center justify-between gap-2 rounded-lg bg-[var(--danger-soft)]/50 px-3 py-1.5"
                          >
                            <span className="truncate">
                              <strong>{err.source}</strong> — {err.message}
                            </span>
                            <span className="text-[var(--text-muted)] shrink-0">
                              {new Date(err.timestamp).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                        ))}
                      </div>
                    </Card>
                  )}

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <Card className="p-5 space-y-3">
                      <h2 className="text-sm font-semibold">System Health Snapshot</h2>
                      <div className="grid grid-cols-2 gap-2.5 text-xs">
                        <div className="rounded-xl bg-[var(--bg-canvas)] p-3 flex items-center justify-between">
                          <span>Backend API</span>
                          <Badge variant="success">{overviewData?.systemHealth.apiStatus}</Badge>
                        </div>
                        <div className="rounded-xl bg-[var(--bg-canvas)] p-3 flex items-center justify-between">
                          <span>MongoDB</span>
                          <Badge variant={overviewData?.systemHealth.mongoConnected ? 'success' : 'danger'}>
                            {overviewData?.systemHealth.mongoConnected ? 'Connected' : 'Down'}
                          </Badge>
                        </div>
                        <div className="rounded-xl bg-[var(--bg-canvas)] p-3 flex items-center justify-between">
                          <span>Socket.IO Clients</span>
                          <span className="font-mono font-semibold">
                            {overviewData?.systemHealth.socketClients ?? 0}
                          </span>
                        </div>
                        <div className="rounded-xl bg-[var(--bg-canvas)] p-3 flex items-center justify-between">
                          <span>Failed Jobs</span>
                          <Badge variant={overviewData?.systemHealth.jobs?.failed > 0 ? 'warning' : 'default'}>
                            {overviewData?.systemHealth.jobs?.failed ?? 0}
                          </Badge>
                        </div>
                      </div>
                    </Card>

                    <Card className="p-5 space-y-3">
                      <h2 className="text-sm font-semibold">Recent Admin & Meeting Activity</h2>
                      <div className="space-y-2 max-h-56 overflow-y-auto text-xs">
                        {(overviewData?.recentAdminActivity || []).map((ev) => (
                          <div key={ev._id} className="flex justify-between gap-2 rounded-lg bg-[var(--bg-canvas)] px-3 py-2">
                            <span>
                              <strong>{ev.action}</strong> · {ev.targetLabel}
                            </span>
                            <span className="text-[var(--text-muted)] shrink-0">
                              {new Date(ev.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </div>
                        ))}
                        {(overviewData?.recentMeetingActivity || []).slice(0, 6).map((ev) => (
                          <div key={ev._id} className="flex justify-between gap-2 rounded-lg bg-[var(--bg-canvas)] px-3 py-2">
                            <span>
                              <strong>{ev.actorName}</strong> · {ev.action}
                            </span>
                            <span className="text-[var(--text-muted)] shrink-0">
                              {new Date(ev.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </div>
                        ))}
                      </div>
                    </Card>
                  </div>
                </>
              )}
            </>
          )}

          {/* USERS */}
          {section === 'users' && (
            <>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h1 className="text-2xl font-semibold">User Management</h1>
                  <p className="text-sm text-[var(--text-secondary)]">
                    Inspect registered accounts, revoke active sessions, or toggle access.
                  </p>
                </div>
                <div className="flex gap-2">
                  <div className="relative w-56">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                    <Input
                      value={userQuery}
                      onChange={(e) => setUserQuery(e.target.value)}
                      placeholder="Search name or email..."
                      className="h-9 pl-8 text-xs"
                    />
                  </div>
                  <select
                    value={userStatus}
                    onChange={(e) => setUserStatus(e.target.value)}
                    className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs"
                  >
                    <option value="all">All statuses</option>
                    <option value="active">Active</option>
                    <option value="inactive">Deactivated</option>
                  </select>
                </div>
              </div>

              <Card className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/60 text-[var(--text-secondary)]">
                    <tr>
                      <th className="px-4 py-3 font-medium">User</th>
                      <th className="px-4 py-3 font-medium">Role</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium">Sessions</th>
                      <th className="px-4 py-3 font-medium">Hosted</th>
                      <th className="px-4 py-3 font-medium">Last Active</th>
                      <th className="px-4 py-3 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {loadingUsers ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-[var(--text-muted)]">
                          Loading users...
                        </td>
                      </tr>
                    ) : (usersData?.users || []).length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-[var(--text-muted)]">
                          No matching users
                        </td>
                      </tr>
                    ) : (
                      usersData.users.map((u) => (
                        <tr key={u.id || u._id} className="hover:bg-[var(--bg-surface-subtle)]/40">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2.5">
                              <UserAvatar user={u} size="sm" />
                              <div className="min-w-0">
                                <div className="font-medium text-sm truncate">{u.name}</div>
                                <div className="text-[var(--text-muted)] truncate">{u.email}</div>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-1">
                              <Badge variant={u.role === 'owner' ? 'accent' : 'default'}>
                                {u.role}
                              </Badge>
                              {u.adminRoleKey && u.adminRoleKey !== u.role && (
                                <Badge variant="default" className="text-[10px]">
                                  {u.adminRoleKey}
                                </Badge>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <Badge variant={u.isActive ? 'success' : 'danger'}>
                              {u.isActive ? 'Active' : 'Inactive'}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 font-mono">{u.activeSessionsCount}</td>
                          <td className="px-4 py-3 font-mono">{u.hostedMeetingsCount}</td>
                          <td className="px-4 py-3 text-[var(--text-secondary)]">
                            {u.lastActiveAt || u.lastLoginAt
                              ? new Date(u.lastActiveAt || u.lastLoginAt).toLocaleDateString()
                              : 'Never'}
                          </td>
                          <td className="px-4 py-3 text-right space-x-1">
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              title="View details"
                              onClick={() => setSelectedUserId(u.id || u._id)}
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              title="Revoke all sessions"
                              onClick={() =>
                                setConfirmAction({
                                  type: 'revokeSessions',
                                  id: u.id || u._id,
                                  title: `Revoke sessions for ${u.name}?`,
                                  description: 'This signs the user out of all active browsers and devices.',
                                  successMessage: 'All user sessions revoked',
                                })
                              }
                            >
                              <LogOut className="h-3.5 w-3.5" />
                            </Button>
                            {u.role !== 'owner' && (
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                title={u.isActive ? 'Deactivate account' : 'Activate account'}
                                onClick={() =>
                                  setConfirmAction({
                                    type: 'toggleUser',
                                    id: u.id || u._id,
                                    nextActive: !u.isActive,
                                    title: u.isActive ? `Deactivate ${u.name}?` : `Activate ${u.name}?`,
                                    description: u.isActive
                                      ? 'Deactivated accounts cannot sign in or host meetings and their sessions are revoked.'
                                      : 'Restores sign-in access for this account.',
                                    destructive: u.isActive,
                                    successMessage: u.isActive ? 'Account deactivated' : 'Account activated',
                                  })
                                }
                              >
                                {u.isActive ? (
                                  <UserX className="h-3.5 w-3.5 text-[var(--danger)]" />
                                ) : (
                                  <UserCheck className="h-3.5 w-3.5 text-[var(--success)]" />
                                )}
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </Card>
            </>
          )}

          {/* MEETINGS */}
          {section === 'meetings' && (
            <>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h1 className="text-2xl font-semibold">Meeting Management</h1>
                  <p className="text-sm text-[var(--text-secondary)]">
                    Inspect meeting metadata, participant rosters, and audit logs. Private streams are never monitored.
                  </p>
                </div>
                <div className="flex gap-2">
                  <div className="relative w-56">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                    <Input
                      value={meetingQuery}
                      onChange={(e) => setMeetingQuery(e.target.value)}
                      placeholder="Search title or code..."
                      className="h-9 pl-8 text-xs"
                    />
                  </div>
                  <select
                    value={meetingStatus}
                    onChange={(e) => setMeetingStatus(e.target.value)}
                    className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs"
                  >
                    <option value="all">All statuses</option>
                    <option value="live">Live</option>
                    <option value="waiting">Waiting</option>
                    <option value="scheduled">Scheduled</option>
                    <option value="ended">Ended</option>
                  </select>
                </div>
              </div>

              <Card className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/60 text-[var(--text-secondary)]">
                    <tr>
                      <th className="px-4 py-3 font-medium">Meeting</th>
                      <th className="px-4 py-3 font-medium">Host</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium">Participants</th>
                      <th className="px-4 py-3 font-medium">Duration</th>
                      <th className="px-4 py-3 font-medium">Created</th>
                      <th className="px-4 py-3 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {loadingMeetings ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-[var(--text-muted)]">
                          Loading meetings...
                        </td>
                      </tr>
                    ) : (meetingsData?.meetings || []).length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-[var(--text-muted)]">
                          No meetings match your filter
                        </td>
                      </tr>
                    ) : (
                      meetingsData.meetings.map((m) => (
                        <tr key={m.id} className="hover:bg-[var(--bg-surface-subtle)]/40">
                          <td className="px-4 py-3">
                            <div className="font-medium text-sm">{m.title}</div>
                            <div className="font-mono text-[var(--text-muted)]">{m.meetingCode}</div>
                          </td>
                          <td className="px-4 py-3">
                            <div>{m.host?.name || 'Unknown'}</div>
                            <div className="text-[var(--text-muted)]">{m.host?.email || ''}</div>
                          </td>
                          <td className="px-4 py-3">
                            <Badge variant={m.status === 'live' ? 'success' : 'default'}>
                              {m.status}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 font-mono">{m.participantCount}</td>
                          <td className="px-4 py-3 text-[var(--text-secondary)]">
                            {m.durationSec > 0 ? formatDuration(m.durationSec) : '—'}
                          </td>
                          <td className="px-4 py-3 text-[var(--text-secondary)]">
                            {new Date(m.createdAt).toLocaleString()}
                          </td>
                          <td className="px-4 py-3 text-right space-x-1">
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              title="View details"
                              onClick={() => setSelectedMeetingId(m.id)}
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              title="Delete meeting"
                              onClick={() =>
                                setConfirmAction({
                                  type: 'deleteMeeting',
                                  id: m.id,
                                  title: `Delete meeting "${m.title}"?`,
                                  description: 'Removes the meeting record, chat messages, polls, Q&A, notes, and transcript.',
                                  destructive: true,
                                  successMessage: 'Meeting deleted',
                                })
                              }
                            >
                              <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                            </Button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </Card>
            </>
          )}

          {/* RECORDINGS & STORAGE */}
          {section === 'storage' && (
            <>
              <div>
                <h1 className="text-2xl font-semibold">Recordings & Storage</h1>
                <p className="text-sm text-[var(--text-secondary)]">
                  Monitor Drive & application recording status and audit attachment usage. User Google Drive contents and OAuth credentials remain private.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Card className="p-4">
                  <div className="text-xs text-[var(--text-muted)]">Recordings Storage</div>
                  <div className="text-xl font-semibold mt-1">
                    {formatBytes(filesData?.summary?.recordingsBytes)}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {filesData?.summary?.recordingsCount ?? 0} recording(s)
                  </div>
                </Card>
                <Card className="p-4">
                  <div className="text-xs text-[var(--text-muted)]">Attachments Storage</div>
                  <div className="text-xl font-semibold mt-1">
                    {formatBytes(filesData?.summary?.filesBytes)}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {filesData?.summary?.filesCount ?? 0} file(s)
                  </div>
                </Card>
                <Card className="p-4">
                  <div className="text-xs text-[var(--text-muted)]">Combined Usage</div>
                  <div className="text-xl font-semibold mt-1">
                    {formatBytes(
                      (filesData?.summary?.recordingsBytes || 0) +
                        (filesData?.summary?.filesBytes || 0)
                    )}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">Drive + App Storage metadata</div>
                </Card>
              </div>

              {playbackUrl && (
                <Card className="p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold">Authenticated Recording Playback</span>
                    <Button size="sm" variant="ghost" onClick={() => setPlaybackUrl('')}>
                      Close player
                    </Button>
                  </div>
                  <video src={playbackUrl} controls autoPlay className="w-full max-h-80 rounded-xl bg-black" />
                </Card>
              )}

              <Card className="p-5 space-y-3">
                <h2 className="text-sm font-semibold">Recordings & Drive Upload Overview</h2>
                {loadingRecordings ? (
                  <div className="py-6 text-center text-xs text-[var(--text-muted)]">Loading...</div>
                ) : (recordingsData?.recordings || []).length === 0 ? (
                  <div className="py-6 text-center text-xs text-[var(--text-muted)]">
                    No recordings stored
                  </div>
                ) : (
                  <div className="space-y-2">
                    {recordingsData.recordings.map((r) => (
                      <div
                        key={r.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] p-3 text-xs"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-sm">{r.title || 'Recording'}</span>
                            <Badge variant={r.destination === 'google_drive' ? 'accent' : 'default'}>
                              {r.destination === 'google_drive' ? 'Google Drive' : 'App Storage'}
                            </Badge>
                            <Badge
                              variant={
                                r.uploadStatus === 'completed'
                                  ? 'success'
                                  : r.uploadStatus === 'failed' || r.uploadStatus === 'action_required'
                                    ? 'danger'
                                    : 'warning'
                              }
                            >
                              Upload: {r.uploadStatus}
                            </Badge>
                            <Badge variant="default">Process: {r.processingStatus || r.status}</Badge>
                          </div>
                          <div className="text-[var(--text-muted)]">
                            Owner: {r.startedBy?.email || r.startedBy?.name || 'Unknown'} · Meeting:{' '}
                            {r.meeting?.meetingCode || 'N/A'} · {formatDuration(r.durationSec)} ·{' '}
                            {formatBytes(r.sizeBytes)} · {new Date(r.createdAt).toLocaleDateString()} · Consent:{' '}
                            {r.consentCount}
                          </div>
                          {r.uploadError && (
                            <div className="text-[11px] text-[var(--danger)]">{r.uploadError}</div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          {r.hasPlayableAppMedia && (
                            <>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => handleRecordingAccess(r.id, false)}
                              >
                                <Play className="h-3.5 w-3.5" />
                                Play
                              </Button>
                              <Button
                                size="icon-sm"
                                variant="outline"
                                onClick={() => handleRecordingAccess(r.id, true)}
                              >
                                <Download className="h-3.5 w-3.5" />
                              </Button>
                            </>
                          )}
                          {r.canAdminDelete !== false ? (
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              title="Delete app storage recording"
                              onClick={() =>
                                setConfirmAction({
                                  type: 'deleteRecording',
                                  id: r.id,
                                  title: `Delete recording "${r.title || r.id}"?`,
                                  description:
                                    'Removes recording metadata and its app-managed storage asset.',
                                  destructive: true,
                                  successMessage: 'Recording deleted',
                                })
                              }
                            >
                              <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                            </Button>
                          ) : (
                            <Badge variant="default" title="Personal Google Drive recordings cannot be deleted by admin">
                              Owner Drive
                            </Badge>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card className="p-5 space-y-3">
                <h2 className="text-sm font-semibold">Uploaded Chat & Meeting Files</h2>
                {loadingFiles ? (
                  <div className="py-6 text-center text-xs text-[var(--text-muted)]">Loading...</div>
                ) : (filesData?.files || []).length === 0 ? (
                  <div className="py-6 text-center text-xs text-[var(--text-muted)]">
                    No uploaded files
                  </div>
                ) : (
                  <div className="space-y-2">
                    {filesData.files.map((f) => (
                      <div
                        key={f._id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] p-3 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <FileText className="h-4 w-4 text-[var(--accent-primary)] shrink-0" />
                          <div className="min-w-0">
                            <div className="font-medium truncate">{f.originalName}</div>
                            <div className="text-[var(--text-muted)]">
                              {f.ownerUserId?.email || f.ownerIdentity} · {f.mimeType} ·{' '}
                              {formatBytes(f.sizeBytes)}
                            </div>
                          </div>
                        </div>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          onClick={() =>
                            setConfirmAction({
                              type: 'deleteFile',
                              id: f._id,
                              title: `Delete file "${f.originalName}"?`,
                              description: 'Removes this attachment from Cloudinary and database metadata.',
                              destructive: true,
                              successMessage: 'File deleted',
                            })
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </>
          )}

          {/* APPLICATION ANALYTICS */}
          {section === 'analytics' && <AdminAnalyticsSection />}

          {/* ROLES & RBAC */}
          {section === 'roles' && <AdminRolesSection />}

          {/* SUPPORT & OBSERVER MODE */}
          {section === 'support' && <AdminSupportSection />}

          {/* STORAGE PROVIDERS & RETENTION POLICY */}
          {section === 'storage_policy' && <AdminStoragePolicySection />}

          {/* EMAIL INFRASTRUCTURE, TEMPLATES & AUTOMATION */}
          {section === 'email' && <AdminEmailSection />}

          {/* MEETING REMINDERS & DELIVERY MONITORING */}
          {section === 'reminders' && <AdminRemindersSection />}

          {/* AUTHENTICATION & EMAIL OTP SETTINGS */}
          {section === 'auth' && <AdminAuthSection />}

          {/* NEWSLETTER SUBSCRIBERS */}
          {section === 'newsletter' && <AdminNewsletterSection />}

          {/* AI PROVIDERS & MONITORING */}
          {section === 'ai' && <AdminAiSection />}

          {/* RATE LIMITS */}
          {section === 'rate_limits' && <AdminRateLimitsSection />}

          {/* LEGAL & COMPLIANCE */}
          {section === 'legal' && <AdminLegalSection />}

          {/* SYSTEM HEALTH & AUDIT */}
          {section === 'health' && (
            <>
              <div className="flex items-center justify-between">
                <div>
                  <h1 className="text-2xl font-semibold">System Health & Audit Logs</h1>
                  <p className="text-sm text-[var(--text-secondary)]">
                    Live service probes without exposing credentials, plus administrative audit history.
                  </p>
                </div>
                <Button variant="secondary" size="sm" loading={fetchingHealth} onClick={() => refetchHealth()}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  Refresh probes
                </Button>
              </div>

              {loadingHealth ? (
                <div className="py-12 text-center text-sm text-[var(--text-muted)]">
                  Running diagnostics...
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                    {(healthData?.services || []).map((svc) => (
                      <Card key={svc.id} className="p-4 space-y-1.5">
                        <div className="flex items-center justify-between font-semibold">
                          <span>{svc.name}</span>
                          <Badge
                            variant={
                              svc.state === 'operational'
                                ? 'success'
                                : svc.state === 'degraded'
                                  ? 'warning'
                                  : 'danger'
                            }
                          >
                            {svc.state}
                          </Badge>
                        </div>
                        <div className="text-[var(--text-muted)]">{svc.detail}</div>
                      </Card>
                    ))}
                  </div>

                  {(healthData?.jobs?.recentErrors?.length > 0 ||
                    healthData?.recordingProcessing?.recentFailures?.length > 0) && (
                    <Card className="p-5 space-y-2">
                      <h2 className="text-sm font-semibold flex items-center gap-1.5 text-[var(--danger)]">
                        <AlertCircle className="h-4 w-4" />
                        Recent Job & Recording Errors
                      </h2>
                      <div className="space-y-2 text-xs">
                        {(healthData?.jobs?.recentErrors || []).map((err) => (
                          <div key={err._id} className="rounded-lg bg-[var(--danger-soft)] p-2.5">
                            <strong>Job: {err.type}</strong> (attempts: {err.attempts}) —{' '}
                            {err.lastError}
                          </div>
                        ))}
                        {(healthData?.recordingProcessing?.recentFailures || []).map((rec) => (
                          <div key={rec._id} className="rounded-lg bg-[var(--danger-soft)] p-2.5">
                            <strong>
                              Recording ({rec.destination === 'google_drive' ? 'Google Drive' : 'App Storage'}):{' '}
                              {rec.title || rec._id}
                            </strong>{' '}
                            ({rec.uploadStatus}) — {rec.uploadError || 'Upload failed'}
                          </div>
                        ))}
                      </div>
                    </Card>
                  )}

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <Card className="p-5 space-y-3">
                      <h2 className="text-sm font-semibold">Admin Audit Log</h2>
                      <div className="space-y-2 max-h-72 overflow-y-auto text-xs">
                        {((auditLogsData?.logs?.length ? auditLogsData.logs : healthData?.adminAuditLogs) || []).length === 0 ? (
                          <div className="text-[var(--text-muted)] py-4 text-center">No admin actions yet</div>
                        ) : (
                          ((auditLogsData?.logs?.length ? auditLogsData.logs : healthData?.adminAuditLogs) || []).map((log) => (
                            <div key={log._id} className="rounded-lg bg-[var(--bg-canvas)] p-2.5 space-y-0.5">
                              <div className="flex justify-between">
                                <span className="font-semibold">{log.action}</span>
                                <span className="text-[var(--text-muted)]">
                                  {new Date(log.createdAt).toLocaleString()}
                                </span>
                              </div>
                              <div className="text-[var(--text-secondary)]">
                                {log.targetType}: {log.targetLabel} (by {log.actorEmail})
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </Card>

                    <Card className="p-5 space-y-3">
                      <h2 className="text-sm font-semibold">Security & Moderation Events</h2>
                      <div className="space-y-2 max-h-72 overflow-y-auto text-xs">
                        {(healthData?.securityEvents || []).length === 0 ? (
                          <div className="text-[var(--text-muted)] py-4 text-center">No security events yet</div>
                        ) : (
                          healthData.securityEvents.map((ev) => (
                            <div key={ev._id} className="rounded-lg bg-[var(--bg-canvas)] p-2.5 flex justify-between gap-2">
                              <span>
                                <strong>{ev.action}</strong> by {ev.actorName}
                              </span>
                              <span className="text-[var(--text-muted)] shrink-0">
                                {new Date(ev.createdAt).toLocaleString()}
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    </Card>
                  </div>
                </>
              )}
            </>
          )}
        </main>
      </div>

      {/* User Details Modal */}
      <Dialog open={Boolean(selectedUserId)} onOpenChange={() => setSelectedUserId(null)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>User Details</DialogTitle>
            <DialogDescription>Account metadata, active sessions, and meeting history.</DialogDescription>
          </DialogHeader>
          {userDetailData && (
            <div className="space-y-4 text-xs">
              <div className="rounded-xl bg-[var(--bg-surface-subtle)] p-3.5 space-y-1">
                <div className="text-sm font-semibold">{userDetailData.user.name}</div>
                <div>{userDetailData.user.email}</div>
                <div className="text-[var(--text-muted)]">
                  Created: {new Date(userDetailData.user.createdAt).toLocaleString()} · 2FA:{' '}
                  {userDetailData.user.twoFactor?.enabled ? 'Enabled' : 'Off'} · Drive:{' '}
                  {userDetailData.storageSummary?.googleDriveConnected ? 'Connected' : 'Not connected'}
                </div>
                {userSupportData?.account && (
                  <div className="pt-1.5 flex flex-wrap gap-2 text-[11px] text-[var(--text-secondary)]">
                    <span>
                      Email verified: {userSupportData.account.emailVerified ? 'Yes' : 'No'}
                    </span>
                    <span>·</span>
                    <span>
                      Google Sign-In:{' '}
                      {userSupportData.account.googleSignInLinked
                        ? `Linked (${userSupportData.account.googleSignInEmail || 'verified'})`
                        : 'Not linked'}
                    </span>
                    <span>·</span>
                    <span>
                      Failed emails: {userSupportData.recentEmailFailures?.length || 0}
                    </span>
                    <span>·</span>
                    <span>
                      Recent recordings: {userSupportData.recentRecordings?.length || 0}
                    </span>
                  </div>
                )}
              </div>
              {userDetailData.storageSummary && (
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg border border-[var(--border-subtle)] p-2.5">
                    <div className="text-[var(--text-muted)]">Recordings</div>
                    <div className="font-semibold text-sm mt-0.5">
                      {userDetailData.storageSummary.recordingsCount} (
                      {formatBytes(userDetailData.storageSummary.recordingsBytes)})
                    </div>
                  </div>
                  <div className="rounded-lg border border-[var(--border-subtle)] p-2.5">
                    <div className="text-[var(--text-muted)]">Uploaded Files</div>
                    <div className="font-semibold text-sm mt-0.5">
                      {userDetailData.storageSummary.filesCount} (
                      {formatBytes(userDetailData.storageSummary.filesBytes)})
                    </div>
                  </div>
                </div>
              )}
              <div>
                <div className="font-semibold mb-1.5">
                  Active Sessions ({userDetailData.sessions.length})
                </div>
                <div className="space-y-1.5 max-h-32 overflow-y-auto">
                  {userDetailData.sessions.map((s) => (
                    <div key={s._id} className="flex justify-between rounded-lg border p-2">
                      <span>{s.deviceLabel}</span>
                      <span className="text-[var(--text-muted)]">
                        {new Date(s.lastUsedAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <div className="font-semibold mb-1.5">
                  Hosted Meetings ({userDetailData.hostedMeetings.length})
                </div>
                <div className="space-y-1 max-h-32 overflow-y-auto">
                  {userDetailData.hostedMeetings.map((m) => (
                    <div key={m._id} className="flex justify-between rounded-lg border p-2">
                      <span>{m.title}</span>
                      <span className="font-mono">{m.meetingCode}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Meeting Details Modal */}
      <Dialog open={Boolean(selectedMeetingId)} onOpenChange={() => setSelectedMeetingId(null)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Meeting Details</DialogTitle>
            <DialogDescription>Participants and audit activity for this meeting.</DialogDescription>
          </DialogHeader>
          {meetingDetailData && (
            <div className="space-y-4 text-xs">
              <div className="rounded-xl bg-[var(--bg-surface-subtle)] p-3.5 space-y-1">
                <div className="text-sm font-semibold">{meetingDetailData.meeting.title}</div>
                <div className="font-mono">{meetingDetailData.meeting.meetingCode}</div>
                <div className="text-[var(--text-muted)]">
                  Status: {meetingDetailData.meeting.status} · Host:{' '}
                  {meetingDetailData.meeting.host?.name}
                </div>
              </div>
              <div>
                <div className="font-semibold mb-1.5">
                  Participants ({meetingDetailData.participants.length})
                </div>
                <div className="space-y-1 max-h-40 overflow-y-auto">
                  {meetingDetailData.participants.map((p, idx) => (
                    <div key={idx} className="flex justify-between rounded-lg border p-2">
                      <span>
                        {p.displayName} ({p.role})
                      </span>
                      <span className="text-[var(--text-muted)]">{p.status}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Destructive Action Confirmation */}
      <Dialog open={Boolean(confirmAction)} onOpenChange={() => setConfirmAction(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{confirmAction?.title}</DialogTitle>
            <DialogDescription>{confirmAction?.description}</DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setConfirmAction(null)}>
              Cancel
            </Button>
              <Button
              variant={confirmAction?.destructive ? 'destructive' : 'default'}
              loading={actionMutation.isPending}
              onClick={() => actionMutation.mutate(confirmAction)}
            >
              Confirm
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <LegalFooter />
    </div>
  );
}
