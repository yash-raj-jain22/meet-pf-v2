import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  BarChart3,
  Download,
  HardDrive,
  Mail,
  Sparkles,
  Users,
  Video,
} from 'lucide-react';
import { adminApi } from '@/api/endpoints';
import { Button } from '@/components/ui/button';
import { Badge, Card, Skeleton } from '@/components/ui/surfaces';
import { formatBytes, formatDuration } from '@/lib/utils';

function ProportionBar({ items = [] }) {
  const total = items.reduce((acc, i) => acc + (i.value || 0), 0);
  if (!total) {
    return (
      <div className="h-2 w-full rounded-full bg-[var(--bg-surface-subtle)]" />
    );
  }
  return (
    <div className="flex h-2 w-full overflow-hidden rounded-full bg-[var(--bg-surface-subtle)]">
      {items.map((item) => {
        const pct = Math.max(0, (item.value / total) * 100);
        if (!pct) return null;
        return (
          <div
            key={item.label}
            style={{ width: `${pct}%`, backgroundColor: item.color }}
            title={`${item.label}: ${item.value}`}
          />
        );
      })}
    </div>
  );
}

export function AdminAnalyticsSection() {
  const [range, setRange] = useState('30d');

  const { data, isLoading } = useQuery({
    queryKey: ['admin-analytics', range],
    queryFn: () => adminApi.analytics(range),
  });

  const handleExport = () => {
    const apiBase = import.meta.env.VITE_API_URL || '/api/v1';
    window.open(`${apiBase}/admin/analytics/export?range=${encodeURIComponent(range)}`, '_blank', 'noopener');
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      </div>
    );
  }

  const u = data?.users || {};
  const m = data?.meetings || {};
  const r = data?.recordings || {};
  const e = data?.emails || {};
  const sys = data?.system || {};
  const aiByProvider = data?.ai?.byProvider || [];
  const totalAiRequests = aiByProvider.reduce((a, b) => a + (b.requests || 0), 0);
  const totalAiTokens = aiByProvider.reduce((a, b) => a + (b.totalTokens || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-[var(--accent-primary)]" />
            Application Analytics
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Live database aggregations across accounts, meetings, recordings, email delivery, and AI providers.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex rounded-full bg-[var(--bg-surface-subtle)] p-0.5 text-xs">
            {[
              { id: '7d', label: '7D' },
              { id: '30d', label: '30D' },
              { id: '90d', label: '90D' },
              { id: 'all', label: 'All' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRange(opt.id)}
                className={`rounded-full px-3 py-1 font-medium cursor-pointer transition-colors ${
                  range === opt.id
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <Button size="sm" variant="secondary" onClick={handleExport}>
            <Download className="h-3.5 w-3.5" />
            Export JSON
          </Button>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>Accounts</span>
            <Users className="h-4 w-4 text-[var(--accent-primary)]" />
          </div>
          <div className="text-2xl font-semibold tabular-nums">{u.total ?? 0}</div>
          <ProportionBar
            items={[
              { label: 'Active', value: u.active || 0, color: 'var(--success)' },
              { label: 'Inactive 30d', value: u.inactive || 0, color: 'var(--warning)' },
              { label: 'Deactivated', value: u.deactivated || 0, color: 'var(--danger)' },
            ]}
          />
          <div className="text-[11px] text-[var(--text-muted)]">
            +{u.newAccounts ?? 0} new · {u.active ?? 0} active · {u.deactivated ?? 0} disabled
          </div>
        </Card>

        <Card className="p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>Meetings ({range})</span>
            <Video className="h-4 w-4 text-[var(--accent-primary)]" />
          </div>
          <div className="text-2xl font-semibold tabular-nums">{m.total ?? 0}</div>
          <div className="text-xs text-[var(--text-secondary)]">
            {m.active ?? 0} live · {m.scheduledUpcoming ?? 0} scheduled
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">
            Avg length {formatDuration(m.avgDurationSec || 0)} · {m.totalParticipantJoins ?? 0} joins
          </div>
        </Card>

        <Card className="p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>Recordings &amp; Storage</span>
            <HardDrive className="h-4 w-4 text-[var(--accent-primary)]" />
          </div>
          <div className="text-2xl font-semibold tabular-nums">{r.total ?? 0}</div>
          <div className="text-xs text-[var(--text-secondary)]">
            {formatBytes(r.totalStorageBytes || 0)} metadata total
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">
            {r.completedUploads ?? 0} uploaded · {r.failedUploads ?? 0} failed
          </div>
        </Card>

        <Card className="p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>Email &amp; AI Activity</span>
            <Mail className="h-4 w-4 text-[var(--accent-primary)]" />
          </div>
          <div className="text-2xl font-semibold tabular-nums">{e.sent ?? 0} emails</div>
          <div className="text-xs text-[var(--text-secondary)]">
            {e.verifiedSubscribers ?? 0} verified newsletter subscribers
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">
            {totalAiRequests} AI calls · {totalAiTokens.toLocaleString()} tokens
          </div>
        </Card>
      </div>

      {/* Breakdown & System Health */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-6 p-5 space-y-4">
          <h3 className="text-sm font-semibold">Storage Provider Breakdown</h3>
          <div className="space-y-2.5 text-xs">
            {Object.entries(r.byProvider || {}).length === 0 ? (
              <div className="text-[var(--text-muted)]">No recordings recorded in this range.</div>
            ) : (
              Object.entries(r.byProvider || {}).map(([prov, stats]) => (
                <div key={prov} className="flex items-center justify-between rounded-lg bg-[var(--bg-surface-subtle)]/60 px-3 py-2">
                  <span className="font-medium capitalize">{prov.replace('_', ' ')}</span>
                  <span className="text-[var(--text-secondary)] tabular-nums">
                    {stats.count} recording(s) · {formatBytes(stats.bytes || 0)}
                  </span>
                </div>
              ))
            )}
          </div>
        </Card>

        <Card className="lg:col-span-6 p-5 space-y-4">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Activity className="h-4 w-4 text-[var(--accent-primary)]" />
            Live System Health
          </h3>
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-lg border border-[var(--border-subtle)] p-2.5 flex items-center justify-between">
              <span>API &amp; MongoDB</span>
              <Badge variant="success">{sys.database || 'connected'}</Badge>
            </div>
            <div className="rounded-lg border border-[var(--border-subtle)] p-2.5 flex items-center justify-between">
              <span>LiveKit Cloud</span>
              <Badge variant={sys.livekit?.reachable ? 'success' : 'warning'}>
                {sys.livekit?.status || 'unknown'}
              </Badge>
            </div>
            <div className="rounded-lg border border-[var(--border-subtle)] p-2.5 flex items-center justify-between">
              <span>Socket.IO Clients</span>
              <Badge variant="default">{sys.socketConnections ?? 0} online</Badge>
            </div>
            <div className="rounded-lg border border-[var(--border-subtle)] p-2.5 flex items-center justify-between">
              <span>Worker Queue</span>
              <Badge variant={(sys.workerJobs?.failed || 0) > 0 ? 'warning' : 'success'}>
                {sys.workerJobs?.pending || 0} pending / {sys.workerJobs?.failed || 0} failed
              </Badge>
            </div>
          </div>
        </Card>
      </div>

      {/* AI Provider Usage Breakdown */}
      <Card className="p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[var(--accent-primary)]" />
            AI Provider Usage ({range})
          </h3>
          <Badge variant="default">Fallbacks triggered: {data?.ai?.fallbackCount ?? 0}</Badge>
        </div>
        {aiByProvider.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">No AI requests logged in this window.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                <tr>
                  <th className="py-2 pr-4">Provider</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Requests</th>
                  <th className="py-2 pr-4">Tokens</th>
                  <th className="py-2">Configured Cost Est.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {aiByProvider.map((row, idx) => (
                  <tr key={idx}>
                    <td className="py-2 pr-4 font-medium uppercase">{row._id?.provider}</td>
                    <td className="py-2 pr-4">{row._id?.status}</td>
                    <td className="py-2 pr-4 tabular-nums">{row.requests}</td>
                    <td className="py-2 pr-4 tabular-nums">{(row.totalTokens || 0).toLocaleString()}</td>
                    <td className="py-2 tabular-nums">
                      {row.estimatedCostUsd > 0 ? `$${row.estimatedCostUsd.toFixed(4)}` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
