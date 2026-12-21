import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Eye, Lock, MicOff, MonitorOff, PowerOff, ShieldAlert, ShieldCheck, StopCircle, Unlock, UserX, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { adminApi } from '@/api/endpoints';
import { getApiErrorMessage, setStoredMeetingToken } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Badge, Card, ExpandableSection } from '@/components/ui/surfaces';

export function AdminSupportSection() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useSelector((s) => s.auth);
  const isOwner = user?.role === 'owner';
  const canIntervene = isOwner || (user?.permissions || []).includes('admin_intervention');

  // Observer state
  const [meetingCode, setMeetingCode] = useState('');
  const [reason, setReason] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(30);

  // Emergency Intervention state
  const [intCode, setIntCode] = useState('');
  const [intReason, setIntReason] = useState('');
  const [intDuration, setIntDuration] = useState(15);
  const [reauthPassword, setReauthPassword] = useState('');
  const [reauthTotp, setReauthTotp] = useState('');
  const [activeIntSessionId, setActiveIntSessionId] = useState(null);

  const [policyForm, setPolicyForm] = useState(null);

  const { data, isLoading } = useQuery({
    queryKey: ['admin-support-sessions'],
    queryFn: adminApi.supportSessions,
    refetchInterval: 8000,
  });

  const { data: policyData } = useQuery({
    queryKey: ['admin-support-policy'],
    queryFn: adminApi.supportPolicy,
  });

  useEffect(() => {
    if (policyData?.policy && !policyForm) {
      setPolicyForm({ ...policyData.policy });
    }
  }, [policyData?.policy, policyForm]);

  const { data: diagnosticsData, refetch: refetchDiagnostics } = useQuery({
    queryKey: ['admin-intervention-diag', activeIntSessionId],
    queryFn: () => adminApi.interventionDiagnostics(activeIntSessionId),
    enabled: Boolean(activeIntSessionId),
    refetchInterval: 4000,
  });

  const requestMutation = useMutation({
    mutationFn: () =>
      adminApi.requestObserverAccess(meetingCode.trim(), reason.trim(), Number(durationMinutes)),
    onSuccess: () => {
      toast.success('Consent request sent to meeting host');
      setMeetingCode('');
      setReason('');
      queryClient.invalidateQueries({ queryKey: ['admin-support-sessions'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const startInterventionMutation = useMutation({
    mutationFn: () =>
      adminApi.startIntervention(intCode.trim(), {
        reason: intReason.trim(),
        durationMinutes: Number(intDuration),
        password: reauthPassword,
        totpCode: reauthTotp,
      }),
    onSuccess: (res) => {
      toast.success('Audited Emergency Intervention started — visible notice sent to meeting');
      setActiveIntSessionId(res.session._id);
      setReauthPassword('');
      setReauthTotp('');
      queryClient.invalidateQueries({ queryKey: ['admin-support-sessions'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const interventionActionMutation = useMutation({
    mutationFn: ({ action, targetIdentity = '' }) =>
      adminApi.interventionAction(activeIntSessionId, {
        action,
        targetIdentity,
        reason: intReason.trim() || 'Administrative support intervention',
      }),
    onSuccess: (res) => {
      toast.success(`Intervention action applied: ${res.action}`);
      refetchDiagnostics();
      queryClient.invalidateQueries({ queryKey: ['admin-support-sessions'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const joinMutation = useMutation({
    mutationFn: adminApi.joinObserverSession,
    onSuccess: (res) => {
      const code = res.meeting.meetingCode;
      setStoredMeetingToken(code, res.meetingSessionToken);
      navigate(`/meet/${code}`, {
        state: {
          joinResult: {
            meeting: res.meeting,
            participant: res.participant,
            meetingSessionToken: res.meetingSessionToken,
            livekitToken: res.livekitToken,
            livekitUrl: res.livekitUrl,
            livekitConfigured: res.livekitConfigured,
          },
          initialMediaIntent: { micMuted: true, camOff: true },
        },
      });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const closeMutation = useMutation({
    mutationFn: adminApi.endSupportSession,
    onSuccess: () => {
      toast.success('Support session closed');
      setActiveIntSessionId(null);
      queryClient.invalidateQueries({ queryKey: ['admin-support-sessions'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const sessions = data?.sessions || [];

  return (
    <div className="space-y-6 text-xs">
      <div>
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <Eye className="h-5 w-5 text-[var(--accent-primary)]" />
          Support, Observer Mode &amp; Emergency Intervention
        </h2>
        <p className="text-[var(--text-secondary)]">
          All administrator presence is visibly announced to participants (zero covert joining or identity spoofing), with step-up re-authentication and full audit logging.
        </p>
      </div>

      {/* Break-Glass Policy (Owner Configurable) */}
      {isOwner && policyForm && (
        <ExpandableSection
          title="Break-Glass Emergency Intervention Policy (Owner)"
          description="Control re-authentication rules, visible participant notices, and moderation boundaries."
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {[
              { key: 'emergencyInterventionEnabled', label: 'Allow Emergency Intervention Mode' },
              { key: 'requireMfaOrReauth', label: 'Require MFA / Password Re-Auth' },
              { key: 'notifyParticipantsVisible', label: 'Visible Admin Presence Notification' },
              { key: 'allowStopRecording', label: 'Allow Stopping Active Recording' },
              { key: 'allowEndMeeting', label: 'Allow Force Ending Meeting' },
            ].map((item) => (
              <label
                key={item.key}
                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] px-3 py-2"
              >
                <span>{item.label}</span>
                <Switch
                  checked={Boolean(policyForm[item.key])}
                  onCheckedChange={(v) => setPolicyForm({ ...policyForm, [item.key]: v })}
                />
              </label>
            ))}
            <div className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] px-3 py-2">
              <span className="shrink-0">Max duration (min)</span>
              <Input
                type="number"
                min={5}
                max={120}
                className="h-8"
                value={policyForm.maxDurationMinutes ?? 30}
                onChange={(e) =>
                  setPolicyForm({ ...policyForm, maxDurationMinutes: Number(e.target.value) })
                }
              />
            </div>
          </div>
          <div className="mt-3">
            <Button
              size="sm"
              onClick={async () => {
                const res = await adminApi.saveSupportPolicy(policyForm);
                setPolicyForm(res.policy);
                toast.success('Break-glass policy saved');
              }}
            >
              Save policy
            </Button>
          </div>
        </ExpandableSection>
      )}

      {/* Admin Emergency Intervention Panel */}
      {canIntervene && (
        <Card className="p-5 space-y-4 border border-[var(--warning)]/30">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="h-4 w-4 text-[var(--warning)] shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold">Admin Emergency Intervention</h3>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Requires written justification and step-up authentication. Joins as <strong>Administrator</strong> (never spoofing the host) to inspect diagnostics and apply audited moderation.
              </p>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              startInterventionMutation.mutate();
            }}
            className="grid grid-cols-1 sm:grid-cols-12 gap-2.5"
          >
            <Input
              className="sm:col-span-3"
              placeholder="Meeting code (abc-defg-hij)"
              value={intCode}
              onChange={(e) => setIntCode(e.target.value)}
              required
            />
            <Input
              className="sm:col-span-4"
              placeholder="Intervention reason (min 8 chars)..."
              value={intReason}
              onChange={(e) => setIntReason(e.target.value)}
              required
            />
            <Input
              className="sm:col-span-2"
              type="password"
              placeholder="Confirm password"
              value={reauthPassword}
              onChange={(e) => setReauthPassword(e.target.value)}
            />
            <Input
              className="sm:col-span-1"
              placeholder="2FA"
              value={reauthTotp}
              onChange={(e) => setReauthTotp(e.target.value)}
            />
            <Button
              type="submit"
              className="sm:col-span-2"
              variant="destructive"
              loading={startInterventionMutation.isPending}
            >
              Start Intervention
            </Button>
          </form>

          {diagnosticsData && (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-sm">{diagnosticsData.meeting.title}</span>{' '}
                  <Badge variant="warning">{diagnosticsData.meeting.status}</Badge>{' '}
                  {diagnosticsData.meeting.isLocked && <Badge variant="danger">Locked</Badge>}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      interventionActionMutation.mutate({
                        action: diagnosticsData.meeting.isLocked ? 'unlock_meeting' : 'lock_meeting',
                      })
                    }
                  >
                    {diagnosticsData.meeting.isLocked ? <Unlock className="h-3 w-3" /> : <Lock className="h-3 w-3" />}
                    {diagnosticsData.meeting.isLocked ? 'Unlock' : 'Lock'}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      interventionActionMutation.mutate({ action: 'disable_screen_share' })
                    }
                  >
                    <MonitorOff className="h-3 w-3" />
                    Disable Screen Share
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => interventionActionMutation.mutate({ action: 'stop_recording' })}
                  >
                    <StopCircle className="h-3 w-3" />
                    Stop Recording
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => interventionActionMutation.mutate({ action: 'end_meeting' })}
                  >
                    <PowerOff className="h-3 w-3" />
                    End Meeting
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="font-medium text-[var(--text-secondary)]">
                  Participants &amp; Connection Diagnostics ({diagnosticsData.participants.length})
                </div>
                {diagnosticsData.participants.map((p) => (
                  <div
                    key={p.identity}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--bg-surface)] px-3 py-2 border border-[var(--border-subtle)]"
                  >
                    <div>
                      <span className="font-medium">{p.displayName}</span>{' '}
                      <Badge variant="default">{p.role}</Badge>{' '}
                      <span className="text-[10px] text-[var(--text-muted)]">
                        {p.presenceState} · Mic: {p.isMuted ? 'Muted' : 'Live'} · Cam: {p.isCameraOff ? 'Off' : 'On'}{' '}
                        {p.isScreenSharing ? '· Presenting' : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          interventionActionMutation.mutate({
                            action: 'mute_participant',
                            targetIdentity: p.identity,
                          })
                        }
                      >
                        <MicOff className="h-3 w-3" />
                        Mute
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-[var(--danger)]"
                        onClick={() =>
                          interventionActionMutation.mutate({
                            action: 'remove_participant',
                            targetIdentity: p.identity,
                          })
                        }
                      >
                        <UserX className="h-3 w-3" />
                        Remove
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>
      )}

      {/* Standard Consent-Gated Observer Mode */}
      <Card className="p-5 space-y-4">
        <div className="flex items-start gap-2.5 text-[var(--text-secondary)]">
          <ShieldCheck className="h-4 w-4 text-[var(--success)] shrink-0 mt-0.5" />
          <span>
            <strong>Support Observer Mode:</strong> Requests explicit host approval before joining visibly in read-only mode (camera, mic, screen share, and recording disabled).
          </span>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            requestMutation.mutate();
          }}
          className="grid grid-cols-1 sm:grid-cols-12 gap-3"
        >
          <Input
            className="sm:col-span-3"
            value={meetingCode}
            onChange={(e) => setMeetingCode(e.target.value)}
            placeholder="Meeting code (abc-defg-hij)"
            required
          />
          <Input
            className="sm:col-span-5"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Support reason shown to host..."
            required
          />
          <Input
            className="sm:col-span-2"
            type="number"
            min={5}
            max={120}
            value={durationMinutes}
            onChange={(e) => setDurationMinutes(e.target.value)}
          />
          <Button type="submit" className="sm:col-span-2" loading={requestMutation.isPending}>
            Request access
          </Button>
        </form>
      </Card>

      {/* Unified Support & Intervention History */}
      <Card className="p-5 space-y-3">
        <h3 className="text-sm font-semibold">Support &amp; Intervention Audit Sessions</h3>
        {isLoading ? (
          <div className="text-[var(--text-muted)]">Loading sessions...</div>
        ) : sessions.length === 0 ? (
          <div className="text-[var(--text-muted)]">No support sessions recorded yet.</div>
        ) : (
          <div className="space-y-2">
            {sessions.map((s) => (
              <div
                key={s._id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] p-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2 font-medium">
                    <span className="capitalize">
                      {s.mode === 'emergency_intervention' ? 'Emergency Intervention' : s.targetType.replace('_', ' ')}
                    </span>
                    <span className="font-mono text-[11px]">{s.targetId}</span>
                    <Badge
                      variant={
                        s.status === 'active' || s.status === 'approved'
                          ? 'success'
                          : s.status === 'denied' || s.status === 'revoked' || s.status === 'expired'
                            ? 'danger'
                            : 'default'
                      }
                    >
                      {s.status}
                    </Badge>
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Admin: {s.supportAdminEmail} · Basis: {s.permissionBasis} · Reason: {s.reason} · Expires {new Date(s.expiresAt).toLocaleTimeString()}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {s.mode === 'emergency_intervention' && s.status === 'active' && canIntervene && (
                    <Button size="sm" variant="secondary" onClick={() => setActiveIntSessionId(s._id)}>
                      Open Diagnostics
                    </Button>
                  )}
                  {s.mode !== 'emergency_intervention' &&
                    s.targetType === 'meeting' &&
                    (s.status === 'approved' || s.status === 'active') && (
                      <Button size="sm" loading={joinMutation.isPending} onClick={() => joinMutation.mutate(s._id)}>
                        Enter as Observer
                      </Button>
                    )}
                  {['requested', 'approved', 'active'].includes(s.status) && (
                    <Button size="sm" variant="ghost" onClick={() => closeMutation.mutate(s._id)}>
                      <XCircle className="h-3.5 w-3.5 text-[var(--danger)]" />
                      End
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
