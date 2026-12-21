import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Lock, RotateCcw, Search, Shield, ShieldCheck, Unlock, UserCheck, UserX } from 'lucide-react';
import { toast } from 'sonner';
import { ownerApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';

export function AccountSupportView({ ghostToken, initialUserId = '' }) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedUserId, setSelectedUserId] = useState(initialUserId);
  const [noteInput, setNoteInput] = useState('');
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (initialUserId) setSelectedUserId(initialUserId);
  }, [initialUserId]);

  const { data: usersData } = useQuery({
    queryKey: ['owner-users', search, roleFilter, statusFilter],
    queryFn: () => ownerApi.users({ search, role: roleFilter, status: statusFilter }, ghostToken),
    enabled: Boolean(ghostToken),
  });

  const { data: supportDetail } = useQuery({
    queryKey: ['owner-user-support', selectedUserId],
    queryFn: () => ownerApi.userSupport(selectedUserId, ghostToken),
    enabled: Boolean(ghostToken && selectedUserId),
  });

  const actionMutation = useMutation({
    mutationFn: ({ action, payload = {}, actionReason }) =>
      ownerApi.userAction(
        selectedUserId,
        { action, payload, reason: actionReason || reason || `Owner support action: ${action}` },
        ghostToken
      ),
    onSuccess: (res) => {
      toast.success(`Account action applied: ${res.action.replace(/_/g, ' ')}`);
      setNoteInput('');
      setReason('');
      queryClient.invalidateQueries({ queryKey: ['owner-users'] });
      queryClient.invalidateQueries({ queryKey: ['owner-user-support', selectedUserId] });
      queryClient.invalidateQueries({ queryKey: ['owner-overview'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const u = supportDetail?.user;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <div className="lg:col-span-5 space-y-3">
        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-4 space-y-3 text-xs">
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-2.5" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email, username, or user ID..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 pl-8 pr-3 py-2 text-white"
            />
          </div>
          <div className="flex gap-2">
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-200"
            >
              <option value="all">All Roles</option>
              <option value="owner">OWNER</option>
              <option value="super_admin">SUPER_ADMIN</option>
              <option value="admin">ADMIN</option>
              <option value="moderator">MODERATOR</option>
              <option value="support_agent">SUPPORT_AGENT</option>
              <option value="user">USER</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-200"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="locked">Locked</option>
            </select>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] divide-y divide-slate-800/70 max-h-[540px] overflow-y-auto text-xs">
          {(usersData?.users || []).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSelectedUserId(item.id)}
              className={`w-full text-left p-3.5 hover:bg-slate-800/50 transition-colors cursor-pointer ${
                selectedUserId === item.id ? 'bg-violet-950/30 border-l-2 border-l-violet-500' : ''
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-white truncate">{item.name}</span>
                <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-violet-300">
                  {item.canonicalRole}
                </span>
              </div>
              <div className="text-slate-400 truncate">{item.email}</div>
              <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500">
                <span>{item.suspendedAt || !item.isActive ? 'Suspended' : item.lockedUntil ? 'Locked' : 'Active'}</span>
                <span>· {item.emailVerified ? 'Verified' : 'Unverified'}</span>
              </div>
            </button>
          ))}
        </div>
      </div>

      <div className="lg:col-span-7">
        {!selectedUserId || !u ? (
          <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-8 text-center text-xs text-slate-500">
            Select an account on the left to inspect secret-free diagnostics, sessions, and support controls.
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <div className="text-base font-semibold text-white">{u.name}</div>
                <div className="text-slate-400">{u.email}</div>
                <div className="text-[11px] text-slate-500 mt-1">
                  ID: <code className="font-mono text-slate-300">{u.id}</code> · Role: {u.canonicalRole} · Plan:{' '}
                  {u.subscriptionPlan || 'personal_private'} · Created:{' '}
                  {new Date(u.createdAt).toLocaleDateString()}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {u.suspendedAt || !u.isActive ? (
                  <button
                    type="button"
                    onClick={() => actionMutation.mutate({ action: 'restore', actionReason: reason || 'Restored by Owner' })}
                    className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 font-medium text-white cursor-pointer"
                  >
                    Restore Account
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      actionMutation.mutate({
                        action: 'suspend',
                        actionReason: reason || 'Suspended via Account Support Center',
                      })
                    }
                    className="rounded-lg bg-rose-600 hover:bg-rose-500 px-3 py-1.5 font-medium text-white cursor-pointer"
                  >
                    Suspend
                  </button>
                )}
                {u.lockedUntil ? (
                  <button
                    type="button"
                    onClick={() => actionMutation.mutate({ action: 'unlock' })}
                    className="rounded-lg bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-slate-200 cursor-pointer"
                  >
                    Unlock
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => actionMutation.mutate({ action: 'temp_lock', payload: { hours: 24 } })}
                    className="rounded-lg bg-amber-600/80 hover:bg-amber-500 px-3 py-1.5 text-white cursor-pointer"
                  >
                    24h Temp Lock
                  </button>
                )}
              </div>
            </div>

            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Audit reason for next support action..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
            />

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => actionMutation.mutate({ action: 'revoke_sessions' })}
                className="rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-slate-200 cursor-pointer"
              >
                Revoke Active Sessions ({supportDetail.activeSessions?.length || 0})
              </button>
              <button
                type="button"
                onClick={() => actionMutation.mutate({ action: 'trigger_password_reset' })}
                className="rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-slate-200 cursor-pointer"
              >
                Trigger Password Reset Email
              </button>
              <button
                type="button"
                onClick={() => actionMutation.mutate({ action: 'require_mfa_reenrollment' })}
                className="rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-slate-200 cursor-pointer"
              >
                Require MFA Re-Enrollment
              </button>
              <button
                type="button"
                onClick={() => actionMutation.mutate({ action: 'consent_support_session' })}
                className="rounded-lg bg-blue-600/80 hover:bg-blue-500 px-3 py-1.5 text-white cursor-pointer"
              >
                Log Consent Support Session
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 border-t border-slate-800 pt-3">
              <div>
                <div className="font-semibold text-slate-300 mb-1.5">Recent Security &amp; Login History</div>
                <div className="space-y-1 max-h-36 overflow-y-auto text-[11px] text-slate-400">
                  <div>Last Login: {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'Never'}</div>
                  <div>Google Linked: {supportDetail.user.googleLinked ? supportDetail.user.googleEmail : 'No'}</div>
                  <div>MFA Re-enroll Pending: {u.requireMfaReenrollment ? 'Yes' : 'No'}</div>
                  {(supportDetail.securityEvents || []).slice(0, 5).map((ev) => (
                    <div key={ev._id} className="text-slate-300">
                      • [{ev.severity}] {ev.summary}
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <div className="font-semibold text-slate-300 mb-1.5">Hosted Meetings ({supportDetail.meetingsHosted?.length || 0})</div>
                <div className="space-y-1 max-h-36 overflow-y-auto text-[11px] text-slate-400">
                  {(supportDetail.meetingsHosted || []).slice(0, 6).map((m) => (
                    <div key={m._id}>
                      • {m.meetingCode} — {m.title} ({m.status})
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="border-t border-slate-800 pt-3 space-y-2">
              <div className="font-semibold text-slate-300">Administrative Support Notes</div>
              <div className="flex gap-2">
                <input
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="Add internal owner support note..."
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
                />
                <button
                  type="button"
                  disabled={!noteInput.trim()}
                  onClick={() => actionMutation.mutate({ action: 'add_support_note', payload: { note: noteInput } })}
                  className="rounded-lg bg-violet-600 hover:bg-violet-500 px-3 py-1.5 text-white cursor-pointer"
                >
                  Save Note
                </button>
              </div>
              <div className="space-y-1 max-h-28 overflow-y-auto text-[11px] text-slate-400">
                {(u.supportNotes || []).map((n) => (
                  <div key={n.id} className="rounded bg-slate-900/70 px-2.5 py-1.5">
                    <span className="text-slate-200">{n.note}</span>{' '}
                    <span className="text-slate-500">— {n.authorEmail} ({new Date(n.createdAt).toLocaleString()})</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function AuditLogsView({ ghostToken }) {
  const [targetType, setTargetType] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const { data } = useQuery({
    queryKey: ['owner-audit-logs', targetType, search, page],
    queryFn: () => ownerApi.auditLogs({ targetType, search, page, limit: 30 }, ghostToken),
    enabled: Boolean(ghostToken),
  });

  return (
    <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-5 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-white">Immutable Append-Only Audit Trail</h3>
          <p className="text-slate-400">Protected by Mongoose pre-hooks; cannot be updated or deleted by admins.</p>
        </div>
        <div className="flex gap-2">
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search action, target, reason..."
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-white"
          />
          <select
            value={targetType}
            onChange={(e) => {
              setTargetType(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-200"
          >
            <option value="all">All Targets</option>
            <option value="ghost_session">Ghost Sessions</option>
            <option value="meeting">Meetings</option>
            <option value="participant">Participants</option>
            <option value="user">Users</option>
            <option value="security_case">Security Cases</option>
            <option value="emergency">Emergency Ops</option>
          </select>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-800 text-[11px] uppercase text-slate-400">
              <th className="py-2 pr-3">Timestamp</th>
              <th className="py-2 pr-3">Actor</th>
              <th className="py-2 pr-3">Action</th>
              <th className="py-2 pr-3">Target</th>
              <th className="py-2 pr-3">Reason</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {(data?.logs || []).map((log) => (
              <tr key={log._id} className="hover:bg-slate-900/40">
                <td className="py-2.5 pr-3 text-slate-400 whitespace-nowrap">
                  {new Date(log.createdAt).toLocaleString()}
                </td>
                <td className="py-2.5 pr-3 text-slate-200">{log.actorEmail}</td>
                <td className="py-2.5 pr-3 font-mono text-violet-300">{log.action}</td>
                <td className="py-2.5 pr-3 text-slate-300">
                  {log.targetType}: {log.targetLabel || log.targetId}
                </td>
                <td className="py-2.5 pr-3 text-slate-400">{log.reason || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AnalyticsView({ ghostToken }) {
  const { data } = useQuery({
    queryKey: ['owner-analytics'],
    queryFn: () => ownerApi.analytics(14, ghostToken),
    enabled: Boolean(ghostToken),
  });

  if (!data) {
    return <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-6 text-xs text-slate-400">Loading platform analytics...</div>;
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
      <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-5 space-y-3">
        <h3 className="text-sm font-semibold text-white">Daily Meetings (Last {data.rangeDays} Days)</h3>
        <div className="space-y-1.5">
          {(data.meetingsByDay || []).length === 0 ? (
            <div className="text-slate-500">No meetings recorded in this range.</div>
          ) : (
            data.meetingsByDay.map((d) => (
              <div key={d._id} className="flex justify-between rounded-lg bg-slate-900/70 px-3 py-2">
                <span className="font-mono text-slate-300">{d._id}</span>
                <span className="text-blue-300">{d.total} total · {d.ended} ended</span>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-5 space-y-3">
        <h3 className="text-sm font-semibold text-white">Role Distribution &amp; Administrative Interventions</h3>
        <div className="flex flex-wrap gap-2">
          {(data.rolesBreakdown || []).map((r) => (
            <span key={r._id || 'user'} className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-1.5 text-slate-200">
              {r._id || 'user'}: <strong>{r.count}</strong>
            </span>
          ))}
        </div>
        <div className="space-y-1.5 pt-2">
          {(data.topInterventions || []).map((iv) => (
            <div key={iv._id} className="flex justify-between rounded-lg bg-slate-900/70 px-3 py-2">
              <span className="font-mono text-violet-300">{iv.meetingCode}</span>
              <span className="text-slate-300">{iv.actionsCount} host-control actions ({iv.status})</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function OwnerSettingsView({ ghostToken, recentlyVerified, onRequireReauth }) {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ['owner-settings'],
    queryFn: () => ownerApi.settings(ghostToken),
    enabled: Boolean(ghostToken),
  });
  const { data: sessionsData } = useQuery({
    queryKey: ['owner-sessions'],
    queryFn: () => ownerApi.sessions(),
    enabled: Boolean(ghostToken),
  });

  const [form, setForm] = useState(null);
  useEffect(() => {
    if (data?.profile && !form) setForm({ ...data.profile });
  }, [data?.profile, form]);

  const saveMutation = useMutation({
    mutationFn: () => ownerApi.updateSettings(form, ghostToken),
    onSuccess: (res) => {
      setForm(res.profile);
      toast.success('Owner security profile saved');
      queryClient.invalidateQueries({ queryKey: ['owner-status'] });
    },
    onError: (err) => {
      if (err?.response?.data?.error?.code === 'OWNER_REAUTH_REQUIRED') onRequireReauth?.();
      toast.error(getApiErrorMessage(err));
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (id) => ownerApi.revokeSession(id, 'Owner revoked session from settings', ghostToken),
    onSuccess: () => {
      toast.success('Ghost Mode session revoked');
      queryClient.invalidateQueries({ queryKey: ['owner-sessions'] });
      queryClient.invalidateQueries({ queryKey: ['owner-status'] });
    },
    onError: (err) => {
      if (err?.response?.data?.error?.code === 'OWNER_REAUTH_REQUIRED') onRequireReauth?.();
      toast.error(getApiErrorMessage(err));
    },
  });

  return (
    <div className="space-y-6 text-xs">
      {form && (
        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-5 space-y-4">
          <div className="text-sm font-semibold text-white">Owner Security &amp; Ghost Session Policy</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-slate-400">Display Alias</label>
              <input
                value={form.displayAlias || ''}
                onChange={(e) => setForm((f) => ({ ...f, displayAlias: e.target.value }))}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="text-slate-400">Recent Step-Up Auth Window (min)</label>
              <input
                type="number"
                value={form.requireRecentAuthMinutes || 15}
                onChange={(e) => setForm((f) => ({ ...f, requireRecentAuthMinutes: Number(e.target.value) }))}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="text-slate-400">Max Ghost Session Lifetime (min)</label>
              <input
                type="number"
                value={form.ghostSessionMaxMinutes || 240}
                onChange={(e) => setForm((f) => ({ ...f, ghostSessionMaxMinutes: Number(e.target.value) }))}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
              />
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!recentlyVerified) {
                onRequireReauth?.();
                return;
              }
              saveMutation.mutate();
            }}
            className="rounded-xl bg-violet-600 hover:bg-violet-500 px-4 py-2 font-medium text-white cursor-pointer"
          >
            Save Security Settings
          </button>
        </div>
      )}

      <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-5 space-y-3">
        <div className="text-sm font-semibold text-white">Administrative Ghost Session History</div>
        <div className="divide-y divide-slate-800/70">
          {(sessionsData?.sessions || []).map((s) => (
            <div key={s._id} className="py-2.5 flex items-center justify-between gap-3">
              <div>
                <div className="text-slate-200 font-medium">
                  Status: <span className="uppercase text-violet-300">{s.status}</span> · MFA: {s.mfaVerified ? 'Verified' : 'Password/Standard'}
                </div>
                <div className="text-slate-500">
                  Activated {new Date(s.activatedAt).toLocaleString()} · Expires {new Date(s.expiresAt).toLocaleString()} · {s.reason}
                </div>
              </div>
              {s.status === 'active' && (
                <button
                  type="button"
                  onClick={() => revokeMutation.mutate(s._id)}
                  className="rounded-lg bg-rose-600/80 hover:bg-rose-500 px-3 py-1 text-white cursor-pointer"
                >
                  Revoke
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
