import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Flame,
  Headphones,
  LayoutDashboard,
  Lock,
  LogOut,
  Power,
  Radar,
  ScrollText,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Users,
  Video,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { ownerApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { connectUserSocket } from '@/services/userSocket';
import { OwnerHostControlPanel } from '@/components/owner/OwnerHostControlPanel';
import { EmergencyControlsView, SecurityCenterView } from '@/components/owner/OwnerSecurityAndEmergency';
import {
  AccountSupportView,
  AnalyticsView,
  AuditLogsView,
  OwnerSettingsView,
} from '@/components/owner/OwnerSupportAndAudit';

const NAV = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'radar', label: 'Live Meeting Radar', icon: Radar },
  { id: 'meeting_control', label: 'Meeting Control', icon: Video },
  { id: 'host_control', label: 'Host Control Access', icon: Sliders },
  { id: 'users', label: 'User Management', icon: Users },
  { id: 'account_support', label: 'Account Support', icon: Headphones },
  { id: 'security', label: 'Security Center', icon: ShieldAlert },
  { id: 'audit', label: 'Audit Logs', icon: ScrollText },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'emergency', label: 'Emergency Controls', icon: Flame },
  { id: 'settings', label: 'System Settings', icon: Settings },
];

export function OwnerPortalPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useSelector((s) => s.auth);

  const [section, setSection] = useState('overview');
  const [collapsed, setCollapsed] = useState(false);
  const [ghostToken, setGhostToken] = useState('');
  const [globalSearch, setGlobalSearch] = useState('');

  // Activation Gate Form
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [reason, setReason] = useState('Platform administration and monitoring');

  // Step-up reauth modal
  const [reauthOpen, setReauthOpen] = useState(false);
  const [reauthPw, setReauthPw] = useState('');
  const [reauthTotp, setReauthTotp] = useState('');

  // Radar & Meeting Drawer State
  const [radarSearch, setRadarSearch] = useState('');
  const [radarStatus, setRadarStatus] = useState('active');
  const [radarRecording, setRadarRecording] = useState('all');
  const [radarPage, setRadarPage] = useState(1);
  const [drawerCode, setDrawerCode] = useState('');
  const [selectedMeetingCode, setSelectedMeetingCode] = useState('');
  const [selectedUserId, setSelectedUserId] = useState('');

  const { data: statusData, refetch: refetchStatus } = useQuery({
    queryKey: ['owner-status', ghostToken],
    queryFn: () => ownerApi.status(ghostToken),
    enabled: user?.role === 'owner',
    retry: false,
  });

  const ghostActive = Boolean(statusData?.ghostActive);
  const recentlyVerified = Boolean(statusData?.recentlyVerified);

  const activateMutation = useMutation({
    mutationFn: () => ownerApi.activateGhost({ password, totpCode, reason }),
    onSuccess: (res) => {
      setGhostToken(res.ghostToken);
      setPassword('');
      setTotpCode('');
      toast.success('Meridian Owner Ghost Mode activated');
      queryClient.invalidateQueries({ queryKey: ['owner-status'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const deactivateMutation = useMutation({
    mutationFn: () => ownerApi.deactivateGhost('Manual Ghost Mode logout', ghostToken),
    onSuccess: () => {
      setGhostToken('');
      toast.success('Owner Ghost Mode deactivated');
      refetchStatus();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const reauthMutation = useMutation({
    mutationFn: () => ownerApi.reauthGhost({ password: reauthPw, totpCode: reauthTotp }, ghostToken),
    onSuccess: () => {
      setReauthOpen(false);
      setReauthPw('');
      setReauthTotp('');
      toast.success('Owner authentication verified');
      queryClient.invalidateQueries({ queryKey: ['owner-status'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  // Real-time WebSocket stream for Live Meeting Radar & Security Center
  useEffect(() => {
    if (!ghostActive || !user) return undefined;
    const sock = connectUserSocket();
    sock.emit('owner:radar_subscribe', { ghostToken }, () => {});
    const onRadarUpdate = () => {
      queryClient.invalidateQueries({ queryKey: ['owner-radar-meetings'] });
      queryClient.invalidateQueries({ queryKey: ['owner-overview'] });
      if (selectedMeetingCode) {
        queryClient.invalidateQueries({ queryKey: ['owner-meeting-control', selectedMeetingCode] });
      }
    };
    const onSecurityEvt = () => {
      queryClient.invalidateQueries({ queryKey: ['owner-security-center'] });
      queryClient.invalidateQueries({ queryKey: ['owner-overview'] });
    };
    const onEmergency = () => {
      queryClient.invalidateQueries({ queryKey: ['owner-emergency-status'] });
      queryClient.invalidateQueries({ queryKey: ['owner-overview'] });
    };
    sock.on('owner:radar_updated', onRadarUpdate);
    sock.on('owner:security_event', onSecurityEvt);
    sock.on('owner:emergency_updated', onEmergency);
    return () => {
      sock.emit('owner:radar_unsubscribe');
      sock.off('owner:radar_updated', onRadarUpdate);
      sock.off('owner:security_event', onSecurityEvt);
      sock.off('owner:emergency_updated', onEmergency);
    };
  }, [ghostActive, ghostToken, user, queryClient, selectedMeetingCode]);

  const { data: overviewData } = useQuery({
    queryKey: ['owner-overview'],
    queryFn: () => ownerApi.overview(ghostToken),
    enabled: ghostActive,
    refetchInterval: 15000,
  });

  const { data: radarData } = useQuery({
    queryKey: ['owner-radar-meetings', radarSearch, radarStatus, radarRecording, radarPage],
    queryFn: () =>
      ownerApi.radarMeetings(
        { search: radarSearch, status: radarStatus, recording: radarRecording, page: radarPage, limit: 15 },
        ghostToken
      ),
    enabled: ghostActive && ['overview', 'radar', 'meeting_control'].includes(section),
    refetchInterval: 8000,
  });

  const { data: drawerData } = useQuery({
    queryKey: ['owner-meeting-control', drawerCode],
    queryFn: () => ownerApi.meetingDetail(drawerCode, ghostToken),
    enabled: Boolean(ghostActive && drawerCode),
  });

  const { data: usersDirectoryData } = useQuery({
    queryKey: ['owner-users-directory', globalSearch],
    queryFn: () => ownerApi.users({ search: globalSearch }, ghostToken),
    enabled: Boolean(ghostActive && section === 'users'),
  });

  // ── GHOST MODE ACTIVATION GATE ────────────────────────────────────
  if (!ghostActive) {
    return (
      <div className="min-h-screen bg-[#07090F] text-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-3xl border border-violet-500/30 bg-[#0D111A]/95 p-7 shadow-2xl shadow-violet-950/30 space-y-6">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-600 to-blue-600 text-white shadow-lg shadow-violet-600/30">
              <Shield className="h-6 w-6" />
            </div>
            <div>
              <div className="text-[11px] font-bold tracking-widest text-violet-400 uppercase">
                Meridian Private Control Room
              </div>
              <h1 className="text-xl font-bold text-white">Owner Ghost Mode</h1>
            </div>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            Verify owner credentials to open an isolated, audited administrative Ghost Mode session. All operations are logged to an append-only audit trail.
          </p>

          <form
            className="space-y-4 text-xs"
            onSubmit={(e) => {
              e.preventDefault();
              activateMutation.mutate();
            }}
          >
            <div>
              <label className="block font-medium text-slate-300 mb-1">Owner Account</label>
              <input
                disabled
                value={user?.email || ''}
                className="w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5 text-slate-400"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-300 mb-1">Confirm Owner Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-white"
              />
            </div>
            {statusData?.mfaEnabled && (
              <div>
                <label className="block font-medium text-slate-300 mb-1">2FA Authenticator Code</label>
                <input
                  required
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="6-digit TOTP code"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-white font-mono"
                />
              </div>
            )}
            <div>
              <label className="block font-medium text-slate-300 mb-1">Session Reason</label>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-white"
              />
            </div>
            <button
              type="submit"
              disabled={activateMutation.isPending}
              className="w-full rounded-xl bg-gradient-to-r from-violet-600 to-blue-600 hover:from-violet-500 hover:to-blue-500 py-3 font-semibold text-white shadow-lg shadow-violet-600/20 cursor-pointer"
            >
              {activateMutation.isPending ? 'Verifying...' : 'Activate Ghost Mode Session'}
            </button>
          </form>

          <button
            type="button"
            onClick={() => navigate('/')}
            className="w-full text-center text-xs text-slate-500 hover:text-slate-300 cursor-pointer"
          >
            Return to Meridian Workspace
          </button>
        </div>
      </div>
    );
  }

  const stats = overviewData?.stats || {};
  const health = overviewData?.systemHealth || {};

  return (
    <div className="min-h-screen bg-[#07090F] text-slate-100 flex">
      {/* Collapsible Dark Enterprise Sidebar */}
      <aside
        className={`${
          collapsed ? 'w-16' : 'w-64'
        } shrink-0 border-r border-slate-800/80 bg-[#0A0D16] flex flex-col transition-all duration-200`}
      >
        <div className="h-16 px-4 border-b border-slate-800/80 flex items-center justify-between">
          {!collapsed && (
            <div>
              <div className="text-[10px] font-bold tracking-widest text-violet-400 uppercase">
                Meridian Control
              </div>
              <div className="text-sm font-bold text-white">OWNER GHOST MODE</div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="rounded-lg p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
            aria-label="Toggle sidebar"
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
        </div>

        <nav className="flex-1 p-2 space-y-1 overflow-y-auto">
          {NAV.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-gradient-to-r from-violet-600/25 to-blue-600/15 text-white border border-violet-500/30'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/50'
                }`}
                title={item.label}
              >
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-violet-400' : ''}`} />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-800/80 space-y-2 text-xs">
          {!collapsed && (
            <div className="rounded-xl bg-slate-900/80 px-3 py-2 border border-slate-800">
              <div className="text-[10px] text-emerald-400 font-semibold uppercase">Ghost Active</div>
              <div className="text-slate-300 truncate">{user?.email}</div>
            </div>
          )}
          <button
            type="button"
            onClick={() => deactivateMutation.mutate()}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-rose-600/20 border border-rose-500/30 hover:bg-rose-600/30 py-2 text-rose-300 font-medium cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            {!collapsed && 'Deactivate Ghost'}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 border-b border-slate-800/80 bg-[#0A0D16]/80 backdrop-blur px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-1 max-w-xl">
            <div className="relative flex-1">
              <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-2.5" />
              <input
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && globalSearch.trim()) {
                    setRadarSearch(globalSearch.trim());
                    setSection('radar');
                  }
                }}
                placeholder="Global search meetings, hosts, or users (Press Enter for Radar)..."
                className="w-full rounded-xl border border-slate-800 bg-slate-950 pl-9 pr-3 py-1.5 text-xs text-white placeholder:text-slate-500"
              />
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <span
              className={`rounded-full px-2.5 py-1 font-medium border ${
                recentlyVerified
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
              }`}
            >
              {recentlyVerified ? 'Step-Up Verified' : 'Verify for Emergency'}
            </span>
            <button
              type="button"
              onClick={() => setReauthOpen(true)}
              className="rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-3 py-1.5 text-slate-200 cursor-pointer"
            >
              Verify Auth
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 overflow-y-auto space-y-6">
          {/* 1. OVERVIEW */}
          {section === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
                {[
                  ['Total Users', stats.totalUsers],
                  ['Active Users (15m)', stats.currentlyActiveUsers],
                  ['Active Meetings', stats.activeMeetings],
                  ['Created Today', stats.meetingsCreatedToday],
                  ['Total Meetings', stats.totalMeetings],
                  ['Active Subscriptions', stats.activeSubscriptions],
                  ['Suspended Accounts', stats.suspendedAccounts],
                  ['Security Incidents', stats.securityIncidents],
                  ['Reported Meetings', stats.reportedMeetings],
                  ['System Health', `${health.database === 'connected' ? 'Healthy' : 'Degraded'}`],
                ].map(([label, val]) => (
                  <div key={label} className="rounded-2xl border border-slate-800 bg-[#0D111A] p-4">
                    <div className="text-[11px] text-slate-400">{label}</div>
                    <div className="text-xl font-bold text-white mt-1">{val ?? 0}</div>
                  </div>
                ))}
              </div>

              <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-5 flex flex-wrap gap-6 text-xs">
                <div>
                  <span className="text-slate-400">API:</span>{' '}
                  <span className="text-emerald-400 font-semibold">{health.apiStatus || 'operational'}</span>
                </div>
                <div>
                  <span className="text-slate-400">MongoDB:</span>{' '}
                  <span className="text-emerald-400 font-semibold">{health.database || 'connected'}</span>
                </div>
                <div>
                  <span className="text-slate-400">Socket.IO:</span>{' '}
                  <span className="text-blue-400 font-semibold">{health.socketIO} ({health.socketClients || 0} clients)</span>
                </div>
                <div>
                  <span className="text-slate-400">LiveKit:</span>{' '}
                  <span className="text-slate-200">{health.livekit}</span>
                </div>
                <div>
                  <span className="text-slate-400">Uptime:</span>{' '}
                  <span className="text-slate-200">{health.uptimeSec || 0}s · {health.memoryMb || 0} MB RSS</span>
                </div>
              </div>
            </div>
          )}

          {/* 2. LIVE MEETING RADAR & 3. MEETING CONTROL */}
          {(section === 'radar' || section === 'meeting_control') && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-[#0D111A] p-4 text-xs">
                <div className="flex flex-wrap gap-2 flex-1">
                  <input
                    value={radarSearch}
                    onChange={(e) => {
                      setRadarSearch(e.target.value);
                      setRadarPage(1);
                    }}
                    placeholder="Filter code, meeting name, or host..."
                    className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-white min-w-[220px]"
                  />
                  <select
                    value={radarStatus}
                    onChange={(e) => {
                      setRadarStatus(e.target.value);
                      setRadarPage(1);
                    }}
                    className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-200"
                  >
                    <option value="active">Active (Live / Waiting / Suspended)</option>
                    <option value="live">Live Only</option>
                    <option value="suspended">Suspended Only</option>
                    <option value="ended">Ended</option>
                    <option value="all">All Meetings</option>
                  </select>
                  <select
                    value={radarRecording}
                    onChange={(e) => {
                      setRadarRecording(e.target.value);
                      setRadarPage(1);
                    }}
                    className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-200"
                  >
                    <option value="all">All Recording States</option>
                    <option value="recording">Currently Recording</option>
                  </select>
                </div>
                <span className="text-slate-400">
                  Showing {radarData?.meetings?.length || 0} of {radarData?.pagination?.total || 0}
                </span>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-[#0D111A] overflow-x-auto text-xs">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 text-[11px] uppercase text-slate-400">
                      <th className="p-3">Meeting</th>
                      <th className="p-3">Host</th>
                      <th className="p-3">Participants</th>
                      <th className="p-3">Duration</th>
                      <th className="p-3">Status &amp; Media</th>
                      <th className="p-3">Security &amp; Restrictions</th>
                      <th className="p-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {(radarData?.meetings || []).length === 0 ? (
                      <tr>
                        <td colSpan={7} className="p-8 text-center text-slate-500">
                          No meetings found for this Radar filter.
                        </td>
                      </tr>
                    ) : (
                      radarData.meetings.map((m) => (
                        <tr
                          key={m.id}
                          onClick={() => setDrawerCode(m.meetingCode)}
                          className="hover:bg-slate-900/60 cursor-pointer"
                        >
                          <td className="p-3">
                            <div className="font-semibold text-white">{m.title}</div>
                            <div className="font-mono text-[11px] text-blue-300">{m.meetingCode}</div>
                          </td>
                          <td className="p-3">
                            <div className="text-slate-200">{m.hostName}</div>
                            <div className="text-[11px] text-slate-500 font-mono">{m.hostUserId.slice(-8)}</div>
                          </td>
                          <td className="p-3 text-slate-200">
                            {m.participantCount} active {m.waitingCount > 0 ? `(${m.waitingCount} waiting)` : ''}
                          </td>
                          <td className="p-3 text-slate-400 font-mono">{Math.floor(m.durationSec / 60)}m {m.durationSec % 60}s</td>
                          <td className="p-3 space-y-1">
                            <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] uppercase text-emerald-300">
                              {m.status}
                            </span>
                            <div className="text-[11px] text-slate-400">
                              Rec: {m.recordingState} · Share: {m.isScreenSharing ? 'Active' : 'Idle'}
                            </div>
                          </td>
                          <td className="p-3 text-[11px] text-slate-400">
                            {m.securityStatus.isLocked ? 'Locked' : m.securityStatus.accessPolicy} ·{' '}
                            {m.activeModerationRestrictions.join(', ') || 'Standard'}
                          </td>
                          <td className="p-3 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedMeetingCode(m.meetingCode);
                                setSection('host_control');
                              }}
                              className="rounded-lg bg-violet-600 hover:bg-violet-500 px-3 py-1.5 font-medium text-white cursor-pointer"
                            >
                              Host Controls
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 4. FULL HOST CONTROL ACCESS */}
          {section === 'host_control' && (
            <OwnerHostControlPanel
              meetingCode={selectedMeetingCode}
              ghostToken={ghostToken}
              onSelectMeetingCode={(c) => setSelectedMeetingCode(c)}
            />
          )}

          {/* 5. USER MANAGEMENT */}
          {section === 'users' && (
            <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-5 space-y-4 text-xs">
              <div className="flex justify-between items-center">
                <h3 className="text-sm font-semibold text-white">Platform User &amp; Role Directory</h3>
                <span className="text-slate-400">
                  Roles: OWNER, SUPER_ADMIN, ADMIN, MODERATOR, SUPPORT_AGENT, USER
                </span>
              </div>
              <div className="divide-y divide-slate-800/70">
                {(usersDirectoryData?.users || []).map((u) => (
                  <div key={u.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-white">{u.name}</div>
                      <div className="text-slate-400">{u.email}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-violet-500/20 px-2 py-0.5 font-mono text-[10px] text-violet-300">
                        {u.canonicalRole}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedUserId(u.id);
                          setSection('account_support');
                        }}
                        className="rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1 text-slate-200 cursor-pointer"
                      >
                        Open Support
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {section === 'account_support' && (
            <AccountSupportView ghostToken={ghostToken} initialUserId={selectedUserId} />
          )}

          {section === 'security' && <SecurityCenterView ghostToken={ghostToken} />}

          {section === 'audit' && <AuditLogsView ghostToken={ghostToken} />}

          {section === 'analytics' && <AnalyticsView ghostToken={ghostToken} />}

          {section === 'emergency' && (
            <EmergencyControlsView
              ghostToken={ghostToken}
              recentlyVerified={recentlyVerified}
              onRequireReauth={() => setReauthOpen(true)}
            />
          )}

          {section === 'settings' && (
            <OwnerSettingsView
              ghostToken={ghostToken}
              recentlyVerified={recentlyVerified}
              onRequireReauth={() => setReauthOpen(true)}
            />
          )}
        </main>
      </div>

      {/* Radar Meeting Details Slide-Over Drawer */}
      {drawerCode && (
        <div className="fixed inset-y-0 right-0 z-40 w-full max-w-md border-l border-slate-800 bg-[#0B0F19] p-5 shadow-2xl overflow-y-auto space-y-4 text-xs">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <div className="text-[10px] uppercase text-violet-400 font-semibold">Radar Inspector</div>
              <div className="text-sm font-bold text-white font-mono">{drawerCode}</div>
            </div>
            <button
              type="button"
              onClick={() => setDrawerCode('')}
              className="rounded-lg p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {drawerData?.meeting && (
            <>
              <div className="space-y-1 text-slate-300">
                <div className="text-sm font-semibold text-white">{drawerData.meeting.title}</div>
                <div>Original Host: {drawerData.meeting.originalHostName}</div>
                <div>Current Host: {drawerData.meeting.currentHostName}</div>
                <div>Status: {drawerData.meeting.status} · Recording: {drawerData.meeting.recordingState}</div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedMeetingCode(drawerCode);
                  setDrawerCode('');
                  setSection('host_control');
                }}
                className="w-full rounded-xl bg-violet-600 hover:bg-violet-500 py-2.5 font-semibold text-white cursor-pointer"
              >
                Open Full Host Control Access
              </button>
              <div className="space-y-2 border-t border-slate-800 pt-3">
                <div className="font-semibold text-slate-300">
                  Participants ({drawerData.participants?.length || 0})
                </div>
                {(drawerData.participants || []).map((p) => (
                  <div key={p._id} className="rounded-lg bg-slate-900/70 px-3 py-2 flex justify-between">
                    <span className="text-slate-200">{p.displayName} ({p.role})</span>
                    <span className="text-slate-400">{p.status}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* Step-Up Recent Auth Modal */}
      {reauthOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              reauthMutation.mutate();
            }}
            className="w-full max-w-sm rounded-2xl border border-violet-500/40 bg-[#0D111A] p-5 space-y-3 text-xs"
          >
            <div className="text-sm font-semibold text-white">Verify Recent Owner Authentication</div>
            <input
              type="password"
              required
              value={reauthPw}
              onChange={(e) => setReauthPw(e.target.value)}
              placeholder="Owner password"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
            />
            {statusData?.mfaEnabled && (
              <input
                required
                value={reauthTotp}
                onChange={(e) => setReauthTotp(e.target.value)}
                placeholder="2FA code"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white font-mono"
              />
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReauthOpen(false)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reauthMutation.isPending}
                className="rounded-lg bg-violet-600 hover:bg-violet-500 px-4 py-1.5 font-medium text-white cursor-pointer"
              >
                Verify Now
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
