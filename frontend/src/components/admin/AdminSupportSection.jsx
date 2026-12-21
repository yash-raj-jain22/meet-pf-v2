import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, ShieldCheck, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { adminApi } from '@/api/endpoints';
import { getApiErrorMessage, setStoredMeetingToken } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge, Card } from '@/components/ui/surfaces';

export function AdminSupportSection() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [meetingCode, setMeetingCode] = useState('');
  const [reason, setReason] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(30);

  const { data, isLoading } = useQuery({
    queryKey: ['admin-support-sessions'],
    queryFn: adminApi.supportSessions,
    refetchInterval: 8000,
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
      queryClient.invalidateQueries({ queryKey: ['admin-support-sessions'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const sessions = data?.sessions || [];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <Eye className="h-5 w-5 text-[var(--accent-primary)]" />
          Support &amp; Observer Mode
        </h2>
        <p className="text-xs text-[var(--text-secondary)]">
          Transparent troubleshooting with mandatory host/owner consent, visible participant indicator, read-only permissions, and full audit logging.
        </p>
      </div>

      <Card className="p-5 space-y-4">
        <div className="flex items-start gap-2.5 text-xs text-[var(--text-secondary)]">
          <ShieldCheck className="h-4 w-4 text-[var(--success)] shrink-0 mt-0.5" />
          <span>
            Admins never enter meetings silently or access user recordings without explicit consent. Approved Observer Mode disables mic, camera, screen sharing, and recording.
          </span>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            requestMutation.mutate();
          }}
          className="grid grid-cols-1 sm:grid-cols-12 gap-3 text-xs"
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

      <Card className="p-5 space-y-3">
        <h3 className="text-sm font-semibold">Support Access Sessions &amp; Audit History</h3>
        {isLoading ? (
          <div className="text-xs text-[var(--text-muted)]">Loading sessions...</div>
        ) : sessions.length === 0 ? (
          <div className="text-xs text-[var(--text-muted)]">No support observer requests yet.</div>
        ) : (
          <div className="space-y-2">
            {sessions.map((s) => (
              <div
                key={s._id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] p-3 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2 font-medium">
                    <span className="capitalize">{s.targetType.replace('_', ' ')}</span>
                    <span className="font-mono text-[11px]">{s.targetId}</span>
                    <Badge
                      variant={
                        s.status === 'active' || s.status === 'approved'
                          ? 'success'
                          : s.status === 'denied' || s.status === 'revoked'
                            ? 'danger'
                            : 'default'
                      }
                    >
                      {s.status}
                    </Badge>
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Admin: {s.supportAdminEmail} · Reason: {s.reason} · Expires {new Date(s.expiresAt).toLocaleTimeString()}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {s.targetType === 'meeting' && (s.status === 'approved' || s.status === 'active') && (
                    <Button
                      size="sm"
                      loading={joinMutation.isPending}
                      onClick={() => joinMutation.mutate(s._id)}
                    >
                      Enter as Observer
                    </Button>
                  )}
                  {['requested', 'approved', 'active'].includes(s.status) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => closeMutation.mutate(s._id)}
                    >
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
