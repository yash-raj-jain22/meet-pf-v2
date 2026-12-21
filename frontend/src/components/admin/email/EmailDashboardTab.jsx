import React from 'react';
import { Activity, AlertTriangle, CheckCircle2, Clock, MailCheck, Webhook } from 'lucide-react';
import { Badge, Card } from '@/components/ui/surfaces';

export function EmailDashboardTab({ overview }) {
  const summary = overview?.summary || {};
  const queue = overview?.queueMetrics || {};
  const status = overview?.status || {};
  const providerHealth = overview?.providerHealth || {};
  const recentLogs = overview?.recentLogs || [];

  const metrics = [
    { label: 'Accepted by API', value: summary.accepted ?? 0, tone: 'text-[var(--text-primary)]' },
    { label: 'Confirmed Delivered', value: summary.delivered ?? 0, tone: 'text-[var(--success)]' },
    { label: 'Opened / Clicked', value: `${summary.opened ?? 0} / ${summary.clicked ?? 0}`, tone: 'text-[var(--accent-primary)]' },
    { label: 'Failed / Bounced / Amb.', value: `${summary.failed ?? 0} / ${summary.bounced ?? 0} / ${summary.ambiguous ?? 0}`, tone: 'text-[var(--danger)]' },
    { label: 'Suppressed', value: summary.suppressed ?? 0, tone: 'text-[var(--text-secondary)]' },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
        {metrics.map((m) => (
          <Card key={m.label} className="p-4">
            <div className="text-[var(--text-muted)]">{m.label}</div>
            <div className={`text-lg font-semibold mt-1 ${m.tone}`}>{m.value}</div>
          </Card>
        ))}
      </div>

      {/* Provider Health & Priority Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
        <Card className="p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold">Brevo REST API v3</span>
            <Badge variant={status?.brevo?.reachable ? 'success' : status?.brevo?.enabled ? 'danger' : 'default'}>
              {status?.brevo?.status || 'unknown'}
            </Badge>
          </div>
          <div className="text-[var(--text-secondary)]">
            Endpoint: <span className="font-mono">api.brevo.com:443</span>
          </div>
          <div className="text-[var(--text-secondary)]">
            Sender: <strong>{status?.brevo?.senderEmail || 'Unset'}</strong>{' '}
            {status?.brevo?.senderVerified === true && (
              <span className="text-[var(--success)]">(Verified)</span>
            )}
            {status?.brevo?.senderVerified === false && (
              <span className="text-[var(--danger)]">(Not verified on Brevo!)</span>
            )}
          </div>
          {providerHealth?.brevo?.lastSuccessAt && (
            <div className="text-[11px] text-[var(--text-muted)]">
              Last sent: {new Date(providerHealth.brevo.lastSuccessAt).toLocaleString()}
            </div>
          )}
          {(status?.brevo?.error || providerHealth?.brevo?.lastErrorMessage) && (
            <div className="text-[11px] text-[var(--danger)] truncate" title={status?.brevo?.error || providerHealth?.brevo?.lastErrorMessage}>
              {status?.brevo?.error || providerHealth?.brevo?.lastErrorMessage}
            </div>
          )}
        </Card>

        <Card className="p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold">Gmail REST API v1</span>
            <Badge variant={status?.gmail?.reachable ? 'success' : status?.gmail?.enabled ? 'warning' : 'default'}>
              {status?.gmail?.status || 'disabled'}
            </Badge>
          </div>
          <div className="text-[var(--text-secondary)]">
            Endpoint: <span className="font-mono">gmail.googleapis.com:443</span>
          </div>
          <div className="text-[var(--text-secondary)]">
            Sender: <strong>{status?.gmail?.senderEmail || 'Not authorized'}</strong>
          </div>
          {providerHealth?.gmail_api?.lastSuccessAt && (
            <div className="text-[11px] text-[var(--text-muted)]">
              Last sent: {new Date(providerHealth.gmail_api.lastSuccessAt).toLocaleString()}
            </div>
          )}
          {(status?.gmail?.error || providerHealth?.gmail_api?.lastErrorMessage) && (
            <div className="text-[11px] text-[var(--danger)] truncate" title={status?.gmail?.error || providerHealth?.gmail_api?.lastErrorMessage}>
              {status?.gmail?.error || providerHealth?.gmail_api?.lastErrorMessage}
            </div>
          )}
        </Card>

        <Card className="p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
              Priority Queue
            </span>
            <Badge variant={queue.failedJobsCount > 0 ? 'warning' : 'success'}>
              {queue.processingCount || 0} running
            </Badge>
          </div>
          <div className="grid grid-cols-3 gap-2 pt-1 text-center">
            <div className="rounded-lg bg-[var(--bg-surface-subtle)] p-2">
              <div className="text-[10px] text-[var(--text-muted)]">High (OTP)</div>
              <div className="font-semibold">{queue.pendingHigh ?? 0}</div>
            </div>
            <div className="rounded-lg bg-[var(--bg-surface-subtle)] p-2">
              <div className="text-[10px] text-[var(--text-muted)]">Normal</div>
              <div className="font-semibold">{queue.pendingNormal ?? 0}</div>
            </div>
            <div className="rounded-lg bg-[var(--bg-surface-subtle)] p-2">
              <div className="text-[10px] text-[var(--text-muted)]">Low (Batch)</div>
              <div className="font-semibold">{queue.pendingLow ?? 0}</div>
            </div>
          </div>
          <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1">
            <Webhook className="h-3 w-3 shrink-0" />
            Webhook endpoint: <span className="font-mono">/api/v1/webhooks/brevo</span>
          </div>
        </Card>
      </div>

      {/* Recent Delivery Logs */}
      <Card className="p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold flex items-center gap-1.5">
            <Activity className="h-4 w-4 text-[var(--accent-primary)]" />
            Recent Delivery Telemetry
          </h3>
          <span className="text-[11px] text-[var(--text-muted)]">
            Accepted means provider accepted API POST; Delivered requires Brevo webhook events.
          </span>
        </div>

        <div className="overflow-x-auto max-h-96">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
              <tr>
                <th className="py-2 pr-3">Recipient</th>
                <th className="py-2 pr-3">From &amp; Source</th>
                <th className="py-2 pr-3">Subject</th>
                <th className="py-2 pr-3">Provider</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {recentLogs.slice(0, 30).map((log) => (
                <tr key={log._id}>
                  <td className="py-2 pr-3 truncate max-w-[150px]">{log.to}</td>
                  <td className="py-2 pr-3">
                    <div className="truncate max-w-[160px]">{log.from || '—'}</div>
                    {log.senderSource && (
                      <div className="text-[10px] text-[var(--text-muted)]">{log.senderSource}</div>
                    )}
                  </td>
                  <td className="py-2 pr-3 truncate max-w-[190px]">{log.subject}</td>
                  <td className="py-2 pr-3 font-mono text-[11px]">
                    {log.provider}
                    {log.fallbackUsed ? ' (fallback)' : ''}
                    {Array.isArray(log.attempts) && log.attempts.length > 1 && (
                      <div className="text-[10px] text-[var(--text-muted)]">
                        {log.attempts.length} attempts
                      </div>
                    )}
                  </td>
                  <td className="py-2 pr-3">
                    <Badge
                      variant={
                        ['failed', 'bounced', 'ambiguous'].includes(log.status)
                          ? 'danger'
                          : log.status === 'suppressed' || log.status === 'skipped'
                            ? 'warning'
                            : 'success'
                      }
                    >
                      {log.status}
                    </Badge>
                    {log.errorMessage && (
                      <div
                        className="mt-0.5 text-[10px] text-[var(--danger)] max-w-[220px] truncate"
                        title={log.errorMessage}
                      >
                        {log.errorMessage}
                      </div>
                    )}
                  </td>
                  <td className="py-2 text-[var(--text-muted)] whitespace-nowrap">
                    {new Date(log.createdAt).toLocaleString()}
                  </td>
                </tr>
              ))}
              {recentLogs.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">
                    <MailCheck className="mx-auto mb-1.5 h-5 w-5 opacity-60" />
                    No email delivery records yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
