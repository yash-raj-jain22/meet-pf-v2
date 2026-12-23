import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bell,
  Clock,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { adminApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Badge, Card } from '@/components/ui/surfaces';
import { formatReminderTimingLabel } from '@/lib/timezone';

const PRESET_TIMINGS = [5, 10, 15, 30, 60, 120, 1440];

function statusBadgeVariant(status) {
  switch (status) {
    case 'delivered':
      return 'success';
    case 'accepted':
    case 'pending':
      return 'accent';
    case 'processing':
      return 'warning';
    case 'failed':
      return 'danger';
    default:
      return 'default';
  }
}

export function AdminRemindersSection() {
  const queryClient = useQueryClient();

  const [statusFilter, setStatusFilter] = useState('');
  const [channelFilter, setChannelFilter] = useState('');
  const [meetingFilter, setMeetingFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const { data: settingsData, isLoading: loadingSettings } = useQuery({
    queryKey: ['admin-reminder-settings'],
    queryFn: adminApi.reminderSettings,
  });

  const { data: tplData } = useQuery({
    queryKey: ['admin-reminder-templates'],
    queryFn: () => adminApi.emailTemplates({ category: 'meeting_reminder' }),
  });

  const {
    data: monitoringData,
    isLoading: loadingMonitoring,
    isFetching: fetchingMonitoring,
    refetch: refetchMonitoring,
  } = useQuery({
    queryKey: ['admin-reminder-monitoring', statusFilter, channelFilter, meetingFilter, dateFrom, dateTo],
    queryFn: () =>
      adminApi.reminderMonitoring({
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(channelFilter ? { channel: channelFilter } : {}),
        ...(meetingFilter.trim() ? { meetingCode: meetingFilter.trim() } : {}),
        ...(dateFrom ? { dateFrom } : {}),
        ...(dateTo ? { dateTo } : {}),
        limit: 50,
      }),
  });

  const [draft, setDraft] = useState(null);
  const [customMinuteInput, setCustomMinuteInput] = useState('');

  useEffect(() => {
    if (settingsData?.settings) {
      setDraft(settingsData.settings);
    }
  }, [settingsData]);

  const saveMutation = useMutation({
    mutationFn: (payload) => adminApi.saveReminderSettings(payload),
    onSuccess: (res) => {
      setDraft(res.settings);
      toast.success('Global reminder policy saved & synchronized');
      queryClient.invalidateQueries({ queryKey: ['admin-reminder-settings'] });
      queryClient.invalidateQueries({ queryKey: ['admin-reminder-monitoring'] });
      queryClient.invalidateQueries({ queryKey: ['reminder-policy'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const sweepMutation = useMutation({
    mutationFn: adminApi.processDueReminders,
    onSuccess: (res) => {
      toast.success(`Processed ${res.processed || 0} due reminder(s)`);
      queryClient.invalidateQueries({ queryKey: ['admin-reminder-monitoring'] });
      queryClient.invalidateQueries({ queryKey: ['admin-reminder-settings'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const retryMutation = useMutation({
    mutationFn: adminApi.retryReminder,
    onSuccess: () => {
      toast.success('Reminder queued for retry');
      queryClient.invalidateQueries({ queryKey: ['admin-reminder-monitoring'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const cancelMutation = useMutation({
    mutationFn: adminApi.cancelReminder,
    onSuccess: () => {
      toast.success('Pending reminder cancelled');
      queryClient.invalidateQueries({ queryKey: ['admin-reminder-monitoring'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const counts = monitoringData?.counts || settingsData?.counts || {};
  const reminderTemplates = tplData?.templates || [];

  const toggleAvailableTiming = (m) => {
    if (!draft) return;
    const exists = draft.availableTimings.includes(m);
    const nextAvail = exists
      ? draft.availableTimings.filter((x) => x !== m)
      : [...draft.availableTimings, m].sort((a, b) => b - a);
    if (!nextAvail.length) {
      toast.error('At least one reminder timing option must remain available');
      return;
    }
    const nextDefault = draft.defaultTimings.filter((x) => nextAvail.includes(x));
    setDraft({
      ...draft,
      availableTimings: nextAvail,
      defaultTimings: nextDefault.length ? nextDefault : [nextAvail[0]],
    });
  };

  const toggleDefaultTiming = (m) => {
    if (!draft || !draft.availableTimings.includes(m)) return;
    const exists = draft.defaultTimings.includes(m);
    const nextDefault = exists
      ? draft.defaultTimings.filter((x) => x !== m)
      : [...draft.defaultTimings, m].sort((a, b) => b - a);
    if (!nextDefault.length) {
      toast.error('Select at least one global default timing');
      return;
    }
    setDraft({ ...draft, defaultTimings: nextDefault });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Meeting Reminders & Delivery</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Configure global reminder channels, timing options, retry policy, templates, and monitor live MongoDB job status.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            loading={sweepMutation.isPending}
            onClick={() => sweepMutation.mutate()}
          >
            <Play className="h-3.5 w-3.5" />
            Run due sweep now
          </Button>
          <Button
            size="sm"
            variant="outline"
            loading={fetchingMonitoring}
            onClick={() => refetchMonitoring()}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Monitoring Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
        {[
          { label: 'Total', val: counts.total ?? 0, tone: '' },
          { label: 'Pending', val: counts.pending ?? 0, tone: 'text-[var(--accent-primary)]' },
          { label: 'Processing', val: counts.processing ?? 0, tone: 'text-[var(--warning)]' },
          { label: 'Accepted', val: counts.accepted ?? 0, tone: 'text-sky-500' },
          { label: 'Delivered', val: counts.delivered ?? 0, tone: 'text-[var(--success)]' },
          { label: 'Failed', val: counts.failed ?? 0, tone: 'text-[var(--danger)]' },
          { label: 'Cancelled', val: counts.cancelled ?? 0, tone: 'text-[var(--text-muted)]' },
        ].map((c) => (
          <Card key={c.label} className="p-3.5">
            <div className="text-[11px] text-[var(--text-muted)]">{c.label}</div>
            <div className={`text-xl font-semibold mt-0.5 ${c.tone}`}>{c.val}</div>
          </Card>
        ))}
      </div>

      {/* Global Admin Policy */}
      {loadingSettings || !draft ? (
        <Card className="p-6 text-xs text-[var(--text-muted)]">Loading reminder configuration...</Card>
      ) : (
        <Card className="p-6 space-y-5 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
            <div>
              <h2 className="text-base font-semibold flex items-center gap-2">
                <Bell className="h-4 w-4 text-[var(--accent-primary)]" />
                Global Reminder Configuration
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Disabling a channel globally prevents users from overriding it without erasing their saved preferences.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium">
                {draft.enabled ? 'System Enabled' : 'System Disabled'}
              </span>
              <Switch
                checked={Boolean(draft.enabled)}
                onCheckedChange={(v) => setDraft({ ...draft, enabled: v })}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {[
              { key: 'email', label: 'Email reminders (Brevo / Gmail API)' },
              { key: 'inApp', label: 'In-app Notification Center alerts' },
              { key: 'browser', label: 'Browser notifications (open tabs)' },
            ].map((ch) => (
              <div
                key={ch.key}
                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] p-3 text-xs"
              >
                <span className="font-medium">{ch.label}</span>
                <Switch
                  checked={Boolean(draft.channels?.[ch.key])}
                  disabled={!draft.enabled}
                  onCheckedChange={(v) =>
                    setDraft({
                      ...draft,
                      channels: { ...draft.channels, [ch.key]: v },
                    })
                  }
                />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-1">
            <div className="space-y-2">
              <div className="text-xs font-semibold">Allowed reminder timing options</div>
              <div className="flex flex-wrap gap-1.5">
                {[...new Set([...PRESET_TIMINGS, ...draft.availableTimings])]
                  .sort((a, b) => b - a)
                  .map((m) => {
                    const active = draft.availableTimings.includes(m);
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => toggleAvailableTiming(m)}
                        className={`rounded-full px-3 py-1 text-xs font-medium cursor-pointer transition-colors ${
                          active
                            ? 'bg-[var(--accent-primary)] text-white'
                            : 'border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)]'
                        }`}
                      >
                        {formatReminderTimingLabel(m)}
                      </button>
                    );
                  })}
              </div>
              <div className="flex items-center gap-2 pt-1">
                <Input
                  type="number"
                  min={1}
                  max={10080}
                  placeholder="Custom min (e.g. 45)"
                  value={customMinuteInput}
                  onChange={(e) => setCustomMinuteInput(e.target.value)}
                  className="h-8 w-44 text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const val = Math.round(Number(customMinuteInput));
                    if (!Number.isFinite(val) || val < 1 || val > 10080) {
                      toast.error('Enter minutes between 1 and 10080');
                      return;
                    }
                    if (!draft.availableTimings.includes(val)) {
                      setDraft({
                        ...draft,
                        availableTimings: [...draft.availableTimings, val].sort((a, b) => b - a),
                      });
                    }
                    setCustomMinuteInput('');
                  }}
                >
                  Add option
                </Button>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold">Global default timing(s)</div>
              <p className="text-[11px] text-[var(--text-muted)]">
                Applied for invitees without a Meridian account or users who haven&apos;t customized timings.
              </p>
              <div className="flex flex-wrap gap-1.5">
                {draft.availableTimings.map((m) => {
                  const active = draft.defaultTimings.includes(m);
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => toggleDefaultTiming(m)}
                      className={`rounded-full px-3 py-1 text-xs font-medium cursor-pointer transition-colors ${
                        active
                          ? 'bg-[var(--success)] text-white'
                          : 'border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)]'
                      }`}
                    >
                      {formatReminderTimingLabel(m)}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-1">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                Max retry attempts
              </label>
              <Input
                type="number"
                min={1}
                max={10}
                value={draft.maxRetryAttempts}
                onChange={(e) => setDraft({ ...draft, maxRetryAttempts: Number(e.target.value) })}
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                Retry backoff (sec)
              </label>
              <Input
                type="number"
                min={10}
                max={3600}
                value={draft.retryBackoffSeconds}
                onChange={(e) => setDraft({ ...draft, retryBackoffSeconds: Number(e.target.value) })}
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                Batch limit / tick
              </label>
              <Input
                type="number"
                min={1}
                max={200}
                value={draft.deliveryBatchLimit}
                onChange={(e) => setDraft({ ...draft, deliveryBatchLimit: Number(e.target.value) })}
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                Late grace (min)
              </label>
              <Input
                type="number"
                min={0}
                max={720}
                value={draft.lateGraceMinutes}
                onChange={(e) => setDraft({ ...draft, lateGraceMinutes: Number(e.target.value) })}
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                Retention (days)
              </label>
              <Input
                type="number"
                min={1}
                max={365}
                value={draft.retentionDays}
                onChange={(e) => setDraft({ ...draft, retentionDays: Number(e.target.value) })}
                className="h-9 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 border-t border-[var(--border-subtle)] pt-4">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                Email reminder template
              </label>
              <select
                value={draft.emailTemplateKey}
                onChange={(e) => setDraft({ ...draft, emailTemplateKey: e.target.value })}
                className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs"
              >
                <option value="builtin_default">Meridian Built-in Reminder Layout</option>
                {reminderTemplates.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.name} ({t.key})
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                In-app title template
              </label>
              <Input
                value={draft.inAppTitleTemplate}
                onChange={(e) => setDraft({ ...draft, inAppTitleTemplate: e.target.value })}
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                In-app body template
              </label>
              <Input
                value={draft.inAppBodyTemplate}
                onChange={(e) => setDraft({ ...draft, inAppBodyTemplate: e.target.value })}
                className="h-9 text-xs"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <Button loading={saveMutation.isPending} onClick={() => saveMutation.mutate(draft)}>
              <Save className="h-4 w-4" />
              Save reminder settings
            </Button>
          </div>
        </Card>
      )}

      {/* Next Scheduled + Recent Failures */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-5 space-y-3">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Clock className="h-4 w-4 text-[var(--accent-primary)]" />
            Next Scheduled Reminders ({monitoringData?.nextScheduled?.length || 0})
          </h2>
          {!monitoringData?.nextScheduled?.length ? (
            <div className="py-6 text-center text-xs text-[var(--text-muted)]">
              No pending reminders queued.
            </div>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {monitoringData.nextScheduled.map((r) => (
                <div
                  key={r._id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] p-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium truncate">
                      {r.meetingTitle} ({r.meetingCode})
                    </div>
                    <div className="text-[var(--text-muted)] truncate">
                      {r.recipientEmail || r.recipientName} · {r.channel} · {formatReminderTimingLabel(r.minutesBefore)}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-medium">
                      {new Date(r.scheduledFor).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">{r.recipientTimezone}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-[var(--danger)]" />
            Recent Delivery Failures ({monitoringData?.recentFailures?.length || 0})
          </h2>
          {!monitoringData?.recentFailures?.length ? (
            <div className="py-6 text-center text-xs text-[var(--text-muted)]">
              No failed reminder deliveries recorded.
            </div>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {monitoringData.recentFailures.map((r) => (
                <div
                  key={r._id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--danger)]/30 bg-[var(--danger-soft)]/30 p-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium truncate">
                      {r.meetingCode} · {r.channel} · {r.recipientEmail}
                    </div>
                    <div className="text-[var(--danger)] truncate">
                      {r.lastError || 'Delivery error'}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs shrink-0"
                    onClick={() => retryMutation.mutate(r._id)}
                  >
                    <RotateCcw className="h-3 w-3" />
                    Retry
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Filterable Reminder Job Log */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">Reminder Execution Log</h2>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              placeholder="Meeting code..."
              value={meetingFilter}
              onChange={(e) => setMeetingFilter(e.target.value)}
              className="h-8 w-36 text-xs"
            />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs"
            >
              <option value="">All statuses</option>
              <option value="pending">Pending</option>
              <option value="processing">Processing</option>
              <option value="accepted">Accepted (Provider)</option>
              <option value="delivered">Delivered</option>
              <option value="failed">Failed</option>
              <option value="cancelled">Cancelled</option>
              <option value="skipped">Skipped</option>
            </select>
            <select
              value={channelFilter}
              onChange={(e) => setChannelFilter(e.target.value)}
              className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs"
            >
              <option value="">All channels</option>
              <option value="email">Email</option>
              <option value="in_app">In-app</option>
              <option value="browser">Browser</option>
            </select>
            <Input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="h-8 w-36 text-xs"
            />
            <Input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="h-8 w-36 text-xs"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
              <tr>
                <th className="py-2 pr-3 font-medium">Meeting</th>
                <th className="py-2 pr-3 font-medium">Recipient</th>
                <th className="py-2 pr-3 font-medium">Channel</th>
                <th className="py-2 pr-3 font-medium">Window</th>
                <th className="py-2 pr-3 font-medium">Scheduled For</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2 pr-3 font-medium">Details</th>
                <th className="py-2 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {loadingMonitoring ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-[var(--text-muted)]">
                    Loading reminder records...
                  </td>
                </tr>
              ) : !(monitoringData?.items || []).length ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-[var(--text-muted)]">
                    No reminder records match the selected filters.
                  </td>
                </tr>
              ) : (
                monitoringData.items.map((r) => (
                  <tr key={r._id}>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium">{r.meetingTitle}</div>
                      <div className="font-mono text-[10px] text-[var(--text-muted)]">
                        {r.meetingCode}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div>{r.recipientEmail || r.recipientName}</div>
                      <div className="text-[10px] text-[var(--text-muted)]">{r.recipientTimezone}</div>
                    </td>
                    <td className="py-2.5 pr-3 capitalize">{r.channel.replace('_', '-')}</td>
                    <td className="py-2.5 pr-3">{formatReminderTimingLabel(r.minutesBefore)}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      {new Date(r.scheduledFor).toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3">
                      <Badge variant={statusBadgeVariant(r.status)}>{r.status}</Badge>
                    </td>
                    <td className="py-2.5 pr-3 max-w-[220px] truncate text-[var(--text-muted)]">
                      {r.lastError ||
                        r.cancelReason ||
                        r.deliveryResult?.skippedReason ||
                        r.deliveryResult?.providerStatus ||
                        `Attempts: ${r.attemptCount}`}
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      {r.status === 'pending' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs text-[var(--danger)]"
                          onClick={() => cancelMutation.mutate(r._id)}
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Cancel
                        </Button>
                      )}
                      {(r.status === 'failed' || r.status === 'cancelled' || r.status === 'skipped') &&
                        new Date(r.meetingEndTime) > new Date() && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs"
                            onClick={() => retryMutation.mutate(r._id)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Retry
                          </Button>
                        )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
