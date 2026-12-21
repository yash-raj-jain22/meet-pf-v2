import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Flame, ShieldAlert, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { ownerApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';

export function SecurityCenterView({ ghostToken }) {
  const queryClient = useQueryClient();
  const [severity, setSeverity] = useState('all');
  const [newCaseTitle, setNewCaseTitle] = useState('');
  const [newCaseSeverity, setNewCaseSeverity] = useState('high');
  const [newCaseDesc, setNewCaseDesc] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['owner-security-center', severity],
    queryFn: () => ownerApi.securityCenter({ severity }, ghostToken),
    enabled: Boolean(ghostToken),
    refetchInterval: 10000,
  });

  const ackMutation = useMutation({
    mutationFn: (id) => ownerApi.acknowledgeSecurityEvent(id, ghostToken),
    onSuccess: () => {
      toast.success('Security event acknowledged');
      queryClient.invalidateQueries({ queryKey: ['owner-security-center'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const createCaseMutation = useMutation({
    mutationFn: () =>
      ownerApi.createSecurityCase(
        { title: newCaseTitle, severity: newCaseSeverity, description: newCaseDesc },
        ghostToken
      ),
    onSuccess: () => {
      toast.success('Security investigation created');
      setNewCaseTitle('');
      setNewCaseDesc('');
      queryClient.invalidateQueries({ queryKey: ['owner-security-center'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const updateCaseMutation = useMutation({
    mutationFn: ({ id, status, note }) =>
      ownerApi.updateSecurityCase(id, { status, note }, ghostToken),
    onSuccess: () => {
      toast.success('Investigation updated');
      queryClient.invalidateQueries({ queryKey: ['owner-security-center'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  if (isLoading || !data) {
    return <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-6 text-sm text-slate-400">Loading security center...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-4">
          <div className="text-xs text-slate-400">Active Sessions</div>
          <div className="text-2xl font-bold text-white mt-1">{data.metrics?.activeUserSessions || 0}</div>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-4">
          <div className="text-xs text-slate-400">Failed Auth (24h)</div>
          <div className="text-2xl font-bold text-amber-400 mt-1">{data.metrics?.failedAuthLast24h || 0}</div>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-4">
          <div className="text-xs text-slate-400">Open Investigations</div>
          <div className="text-2xl font-bold text-violet-400 mt-1">{data.metrics?.openCases || 0}</div>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-4">
          <div className="text-xs text-slate-400">Critical Unacked</div>
          <div className="text-2xl font-bold text-rose-400 mt-1">{data.metrics?.criticalUnacked || 0}</div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Chronological Security Event Timeline</h3>
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200"
            >
              <option value="all">All Severities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </div>
          <div className="space-y-2 max-h-96 overflow-y-auto text-xs">
            {(data.events || []).length === 0 ? (
              <div className="text-slate-500 py-4">No security events match this filter.</div>
            ) : (
              data.events.map((e) => (
                <div key={e._id} className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 flex justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className={`font-semibold uppercase text-[10px] px-1.5 py-0.5 rounded ${
                        e.severity === 'critical' ? 'bg-rose-500/20 text-rose-300' :
                        e.severity === 'high' ? 'bg-amber-500/20 text-amber-300' : 'bg-blue-500/20 text-blue-300'
                      }`}>{e.severity}</span>
                      <span className="font-mono text-slate-400">{e.eventType}</span>
                    </div>
                    <div className="text-slate-200">{e.summary}</div>
                    <div className="text-[11px] text-slate-500">{new Date(e.createdAt).toLocaleString()}</div>
                  </div>
                  {!e.acknowledgedAt && (
                    <button
                      type="button"
                      onClick={() => ackMutation.mutate(e._id)}
                      className="shrink-0 self-start rounded-lg bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-[11px] text-slate-200 cursor-pointer"
                    >
                      Ack
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-5 space-y-4">
          <h3 className="text-sm font-semibold text-white">Security Investigation Cases</h3>
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 space-y-2 text-xs">
            <div className="flex gap-2">
              <input
                value={newCaseTitle}
                onChange={(e) => setNewCaseTitle(e.target.value)}
                placeholder="New investigation case title..."
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
              />
              <select
                value={newCaseSeverity}
                onChange={(e) => setNewCaseSeverity(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-200"
              >
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>
            <input
              value={newCaseDesc}
              onChange={(e) => setNewCaseDesc(e.target.value)}
              placeholder="Summary / indicator notes..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
            />
            <button
              type="button"
              disabled={!newCaseTitle.trim() || createCaseMutation.isPending}
              onClick={() => createCaseMutation.mutate()}
              className="rounded-lg bg-violet-600 hover:bg-violet-500 px-3 py-1.5 font-medium text-white cursor-pointer"
            >
              Open Security Case
            </button>
          </div>
          <div className="space-y-2 max-h-72 overflow-y-auto text-xs">
            {(data.investigations || []).map((c) => (
              <div key={c._id} className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">
                    {c.caseNumber}: {c.title}
                  </span>
                  <span className="rounded bg-violet-500/20 px-2 py-0.5 text-[10px] uppercase text-violet-300">
                    {c.status}
                  </span>
                </div>
                {c.description && <p className="text-slate-400">{c.description}</p>}
                <div className="flex gap-1.5">
                  {['investigating', 'mitigated', 'closed'].map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => updateCaseMutation.mutate({ id: c._id, status: st })}
                      className="rounded bg-slate-800 hover:bg-slate-700 px-2 py-0.5 text-[11px] text-slate-300 capitalize cursor-pointer"
                    >
                      Mark {st}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function EmergencyControlsView({ ghostToken, recentlyVerified, onRequireReauth }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const [targetId, setTargetId] = useState('');
  const [confirmOp, setConfirmOp] = useState(null);

  const { data } = useQuery({
    queryKey: ['owner-emergency-status'],
    queryFn: () => ownerApi.emergencyStatus(ghostToken),
    enabled: Boolean(ghostToken),
  });

  const mutation = useMutation({
    mutationFn: (payload) => ownerApi.executeEmergency(payload, ghostToken),
    onSuccess: (res) => {
      toast.success(`Emergency operation executed (${res.operation?.operationType || 'ok'})`);
      setConfirmOp(null);
      setReason('');
      queryClient.invalidateQueries({ queryKey: ['owner-emergency-status'] });
      queryClient.invalidateQueries({ queryKey: ['owner-overview'] });
    },
    onError: (err) => {
      if (err?.response?.data?.error?.code === 'OWNER_REAUTH_REQUIRED') {
        onRequireReauth?.();
      }
      toast.error(getApiErrorMessage(err));
    },
  });

  const policy = data?.policy || {};

  const askOp = (op) => {
    if (!recentlyVerified) {
      toast.info('Recent owner authentication verification required for emergency actions');
      onRequireReauth?.();
      return;
    }
    setConfirmOp(op);
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-rose-500/30 bg-rose-950/20 p-5 flex items-start gap-3">
        <Flame className="h-5 w-5 text-rose-400 shrink-0 mt-0.5" />
        <div className="text-xs space-y-1">
          <div className="text-sm font-semibold text-rose-200">Global Emergency Control Room</div>
          <p className="text-slate-300">
            Every emergency action enforces recent owner authentication, requires a written reason, logs an immutable Audit record, and takes effect immediately across the backend.
          </p>
        </div>
      </div>

      {confirmOp && (
        <div className="rounded-2xl border border-rose-500/50 bg-[#140C14] p-4 space-y-3 text-xs">
          <div className="text-sm font-semibold text-rose-200">
            Confirm Emergency Operation: {confirmOp.label}
          </div>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Mandatory operational justification (min 5 characters)..."
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmOp(null)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={reason.trim().length < 5 || mutation.isPending}
              onClick={() => mutation.mutate({ ...confirmOp.payload, reason })}
              className="rounded-lg bg-rose-600 hover:bg-rose-500 px-4 py-1.5 font-semibold text-white cursor-pointer"
            >
              Execute Now
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-4 space-y-3">
          <div className="font-semibold text-white">Maintenance Mode</div>
          <p className="text-slate-400">Returns 503 Maintenance Mode to non-owner traffic while preserving /owner control.</p>
          <button
            type="button"
            onClick={() =>
              askOp({
                label: policy.maintenanceMode ? 'Disable Maintenance Mode' : 'Activate Maintenance Mode',
                payload: { operationType: 'maintenance_mode', enabled: !policy.maintenanceMode },
              })
            }
            className={`w-full rounded-xl py-2 font-medium text-white cursor-pointer ${
              policy.maintenanceMode ? 'bg-emerald-600' : 'bg-rose-600'
            }`}
          >
            {policy.maintenanceMode ? 'Restore From Maintenance' : 'Activate Maintenance Mode'}
          </button>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-4 space-y-3">
          <div className="font-semibold text-white">New Meeting Creation</div>
          <p className="text-slate-400">Prevent new instant or personal meetings from being spawned.</p>
          <button
            type="button"
            onClick={() =>
              askOp({
                label: policy.disableMeetingCreation ? 'Allow Meeting Creation' : 'Disable Meeting Creation',
                payload: {
                  operationType: 'disable_meeting_creation',
                  enabled: !policy.disableMeetingCreation,
                },
              })
            }
            className="w-full rounded-xl bg-slate-800 hover:bg-slate-700 py-2 font-medium text-white cursor-pointer"
          >
            {policy.disableMeetingCreation ? 'Re-enable Meeting Creation' : 'Disable New Meetings'}
          </button>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-4 space-y-3">
          <div className="font-semibold text-white">Public Meeting Links</div>
          <p className="text-slate-400">Block unauthenticated / open link joins platform-wide.</p>
          <button
            type="button"
            onClick={() =>
              askOp({
                label: policy.disablePublicLinks ? 'Restore Public Links' : 'Disable Public Meeting Links',
                payload: {
                  operationType: 'disable_public_links',
                  enabled: !policy.disablePublicLinks,
                },
              })
            }
            className="w-full rounded-xl bg-slate-800 hover:bg-slate-700 py-2 font-medium text-white cursor-pointer"
          >
            {policy.disablePublicLinks ? 'Enable Public Links' : 'Disable Public Links'}
          </button>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-4 space-y-3">
          <div className="font-semibold text-white">Global Feature Locks</div>
          <div className="flex flex-wrap gap-2">
            {['chatEnabled', 'recordingEnabled', 'screenShareEnabled'].map((fk) => (
              <button
                key={fk}
                type="button"
                onClick={() =>
                  askOp({
                    label: `Toggle ${fk}`,
                    payload: {
                      operationType: 'feature_toggle',
                      featureKey: fk,
                      enabled: policy.featureFlags?.[fk] === false,
                    },
                  })
                }
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-200 cursor-pointer"
              >
                {fk.replace('Enabled', '')}: {policy.featureFlags?.[fk] !== false ? 'ON' : 'OFF'}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-4 space-y-3">
          <div className="font-semibold text-white">Session Kill Switch &amp; Restore</div>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() =>
                askOp({
                  label: 'Revoke ALL Non-Owner Active Sessions',
                  payload: { operationType: 'revoke_compromised_sessions' },
                })
              }
              className="rounded-xl bg-amber-600 hover:bg-amber-500 py-2 font-medium text-white cursor-pointer"
            >
              Revoke All User Sessions
            </button>
            <button
              type="button"
              onClick={() =>
                askOp({
                  label: 'Restore Normal Platform Operation',
                  payload: { operationType: 'restore_platform' },
                })
              }
              className="rounded-xl bg-emerald-600 hover:bg-emerald-500 py-2 font-medium text-white cursor-pointer"
            >
              Restore All Platform Defaults
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-4 space-y-2">
          <div className="font-semibold text-white">Targeted Termination / Suspension</div>
          <input
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
            placeholder="Meeting code or user email/ID..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={!targetId.trim()}
              onClick={() =>
                askOp({
                  label: `Terminate Meeting ${targetId}`,
                  payload: { operationType: 'terminate_meeting', targetId: targetId.trim() },
                })
              }
              className="flex-1 rounded-lg bg-rose-600 py-1.5 text-white cursor-pointer"
            >
              Kill Meeting
            </button>
            <button
              type="button"
              disabled={!targetId.trim()}
              onClick={() =>
                askOp({
                  label: `Suspend Account ${targetId}`,
                  payload: { operationType: 'suspend_user', targetId: targetId.trim() },
                })
              }
              className="flex-1 rounded-lg bg-rose-700 py-1.5 text-white cursor-pointer"
            >
              Suspend User
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
