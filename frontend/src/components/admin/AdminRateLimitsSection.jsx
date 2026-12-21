import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Gauge, Lock, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '@/api/client';
import { adminApi } from '@/api/endpoints';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Badge, Card, EmptyState, Skeleton } from '@/components/ui/surfaces';

export function AdminRateLimitsSection() {
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState({});

  const { data, isLoading } = useQuery({
    queryKey: ['admin-rate-limits'],
    queryFn: adminApi.rateLimits,
    refetchInterval: 20000,
  });

  useEffect(() => {
    if (data?.rules) {
      const next = {};
      for (const [k, rule] of Object.entries(data.rules)) {
        next[k] = {
          enabled: rule.enabled,
          windowSec: Math.round((rule.windowMs || 60000) / 1000),
          max: rule.max,
        };
      }
      setDrafts(next);
    }
  }, [data?.rules]);

  const updateMutation = useMutation({
    mutationFn: ({ category, payload }) => adminApi.updateRateLimit(category, payload),
    onSuccess: (_res, { category }) => {
      toast.success(`Updated rate limit for "${category}"`);
      queryClient.invalidateQueries({ queryKey: ['admin-rate-limits'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const rules = data?.rules || {};
  const blockedByCategory = data?.blockedByCategory || {};
  const recentEvents = data?.recentEvents || [];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <Gauge className="h-5 w-5 text-[var(--accent-primary)]" />
          Rate Limiting &amp; Abuse Protection
        </h2>
        <p className="text-xs text-[var(--text-secondary)]">
          Shared MongoDB-backed quotas protecting authentication, Socket.IO chat, AI calls, uploads, and public forms. Security floors cannot be disabled.
        </p>
      </div>

      <Card className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/60 text-[var(--text-secondary)]">
            <tr>
              <th className="px-4 py-3 font-medium">Category</th>
              <th className="px-4 py-3 font-medium">Enabled</th>
              <th className="px-4 py-3 font-medium">Window (sec)</th>
              <th className="px-4 py-3 font-medium">Max Requests</th>
              <th className="px-4 py-3 font-medium">Blocked</th>
              <th className="px-4 py-3 font-medium text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {Object.entries(rules).map(([category, rule]) => {
              const draft = drafts[category] || {
                enabled: rule.enabled,
                windowSec: Math.round((rule.windowMs || 60000) / 1000),
                max: rule.max,
              };
              const blockedCount = blockedByCategory[category] || 0;

              return (
                <tr key={category} className="hover:bg-[var(--bg-surface-subtle)]/40">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5 font-medium text-sm">
                      <span>{category}</span>
                      {rule.lockedSecurityFloor && (
                        <Badge variant="accent" className="text-[10px]">
                          <Lock className="h-2.5 w-2.5" />
                          Security Floor
                        </Badge>
                      )}
                    </div>
                    <div className="text-[var(--text-muted)]">{rule.label}</div>
                  </td>
                  <td className="px-4 py-3">
                    <Switch
                      checked={draft.enabled}
                      disabled={rule.lockedSecurityFloor}
                      onCheckedChange={(checked) =>
                        setDrafts((p) => ({
                          ...p,
                          [category]: { ...draft, enabled: checked },
                        }))
                      }
                    />
                  </td>
                  <td className="px-4 py-3 w-28">
                    <Input
                      type="number"
                      min={5}
                      max={3600}
                      value={draft.windowSec}
                      onChange={(e) =>
                        setDrafts((p) => ({
                          ...p,
                          [category]: { ...draft, windowSec: Number(e.target.value) },
                        }))
                      }
                      className="h-8 text-xs font-mono"
                    />
                  </td>
                  <td className="px-4 py-3 w-36">
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="number"
                        min={rule.minAllowedMax}
                        max={rule.maxAllowedMax}
                        value={draft.max}
                        onChange={(e) =>
                          setDrafts((p) => ({
                            ...p,
                            [category]: { ...draft, max: Number(e.target.value) },
                          }))
                        }
                        className="h-8 text-xs font-mono"
                      />
                      <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                        ({rule.minAllowedMax}–{rule.maxAllowedMax})
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono">
                    <Badge variant={blockedCount > 0 ? 'warning' : 'default'}>{blockedCount}</Badge>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Button
                      size="xs"
                      variant="secondary"
                      loading={
                        updateMutation.isPending && updateMutation.variables?.category === category
                      }
                      onClick={() =>
                        updateMutation.mutate({
                          category,
                          payload: {
                            enabled: draft.enabled,
                            windowMs: Math.max(5, Number(draft.windowSec)) * 1000,
                            max: Number(draft.max),
                          },
                        })
                      }
                    >
                      Save
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>

      <Card className="p-5 space-y-3">
        <h3 className="text-sm font-semibold">Recent Blocked Rate-Limit Events</h3>
        {recentEvents.length === 0 ? (
          <EmptyState
            icon={ShieldAlert}
            title="No recent rate-limit blocks"
            description="429 and Socket.IO throttling events will appear here automatically when thresholds are triggered."
          />
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto text-xs">
            {recentEvents.map((ev) => (
              <div
                key={ev._id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--bg-canvas)] px-3 py-2"
              >
                <div>
                  <Badge variant="warning" className="mr-2">
                    {ev.category}
                  </Badge>
                  <span className="font-mono">{ev.route || ev.meetingCode || 'endpoint'}</span>
                  <span className="text-[var(--text-muted)] ml-2">
                    count {ev.count}/{ev.limit} · retry in {ev.retryAfterSec}s
                  </span>
                </div>
                <span className="text-[var(--text-muted)]">
                  {new Date(ev.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
