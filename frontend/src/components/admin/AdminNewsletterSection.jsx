import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, MailCheck, Search, ShieldOff, Trash2, Users } from 'lucide-react';
import { toast } from 'sonner';
import { api, getApiErrorMessage } from '@/api/client';
import { adminApi } from '@/api/endpoints';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Badge, Card, EmptyState, Skeleton } from '@/components/ui/surfaces';

const AVAILABLE_SEGMENTS = [
  'general',
  'product_updates',
  'feature_announcements',
  'newsletter',
  'early_access',
];

export function AdminNewsletterSection() {
  const queryClient = useQueryClient();
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [editingSub, setEditingSub] = useState(null);
  const [segmentDraft, setSegmentDraft] = useState([]);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [exporting, setExporting] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['admin-newsletter-subscribers', q, statusFilter],
    queryFn: () => adminApi.newsletterSubscribers({ q, status: statusFilter }),
  });

  const subscribers = data?.subscribers || [];

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }) => adminApi.updateSubscriber(id, payload),
    onSuccess: () => {
      toast.success('Subscriber updated');
      setEditingSub(null);
      queryClient.invalidateQueries({ queryKey: ['admin-newsletter-subscribers'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => adminApi.deleteSubscriber(id),
    onSuccess: () => {
      toast.success('Subscriber removed');
      setConfirmDelete(null);
      queryClient.invalidateQueries({ queryKey: ['admin-newsletter-subscribers'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const handleExportCsv = async () => {
    try {
      setExporting(true);
      const res = await api.get('/admin/newsletter/export', { responseType: 'blob' });
      const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `meridian-subscribers-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('Active subscribers exported as CSV');
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  const subscribedCount = subscribers.filter((s) => s.status === 'subscribed' && !s.suppressed).length;
  const pendingCount = subscribers.filter((s) => s.status === 'pending').length;
  const suppressedCount = subscribers.filter((s) => s.suppressed || s.status === 'suppressed').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <MailCheck className="h-5 w-5 text-[var(--accent-primary)]" />
            Newsletter Subscribers &amp; Preferences
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Manage double-opt-in subscribers, audience segments, and suppression lists.
          </p>
        </div>

        <Button
          variant="secondary"
          size="sm"
          loading={exporting}
          onClick={handleExportCsv}
        >
          <Download className="h-3.5 w-3.5" />
          Export Verified CSV
        </Button>
      </div>

      {/* Summary metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">Matching View</div>
          <div className="text-xl font-semibold mt-0.5">{subscribers.length}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">Active Verified</div>
          <div className="text-xl font-semibold mt-0.5 text-[var(--success)]">{subscribedCount}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">Pending Opt-in</div>
          <div className="text-xl font-semibold mt-0.5">{pendingCount}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">Suppressed</div>
          <div className="text-xl font-semibold mt-0.5 text-[var(--danger)]">{suppressedCount}</div>
        </Card>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search email or subscriber name..."
            className="h-9 pl-8 text-xs"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs"
        >
          <option value="all">All statuses</option>
          <option value="subscribed">Verified Subscribed</option>
          <option value="pending">Pending Confirmation</option>
          <option value="unsubscribed">Unsubscribed</option>
          <option value="suppressed">Suppressed</option>
        </select>
      </div>

      <Card className="overflow-x-auto">
        {isLoading ? (
          <div className="p-5 space-y-2.5">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : subscribers.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No subscribers match your filter"
            description="Only visitors who explicitly opt in via double opt-in confirmation appear here."
          />
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/60 text-[var(--text-secondary)]">
              <tr>
                <th className="px-4 py-3 font-medium">Subscriber</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Preferences</th>
                <th className="px-4 py-3 font-medium">Segments</th>
                <th className="px-4 py-3 font-medium">Consented</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {subscribers.map((sub) => {
                const isSup = sub.suppressed || sub.status === 'suppressed';
                return (
                  <tr key={sub.id || sub._id} className="hover:bg-[var(--bg-surface-subtle)]/40">
                    <td className="px-4 py-3">
                      <div className="font-medium text-sm">{sub.name || 'Subscriber'}</div>
                      <div className="text-[var(--text-muted)]">{sub.email}</div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        variant={
                          isSup
                            ? 'danger'
                            : sub.status === 'subscribed'
                              ? 'success'
                              : sub.status === 'pending'
                                ? 'warning'
                                : 'default'
                        }
                      >
                        {isSup ? `suppressed (${sub.suppressionReason || 'manual'})` : sub.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-[11px] text-[var(--text-secondary)]">
                      {[
                        sub.preferences?.productUpdates !== false && 'Updates',
                        sub.preferences?.featureAnnouncements !== false && 'Features',
                        sub.preferences?.newsletters !== false && 'Newsletters',
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'None'}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {(sub.segments?.length ? sub.segments : ['general']).map((seg) => (
                          <Badge key={seg} variant="default" className="text-[10px]">
                            {seg}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[var(--text-secondary)]">
                      {sub.verifiedAt
                        ? new Date(sub.verifiedAt).toLocaleDateString()
                        : sub.consentTimestamp
                          ? `Pending (${new Date(sub.consentTimestamp).toLocaleDateString()})`
                          : '—'}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-1">
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => {
                          setEditingSub(sub);
                          setSegmentDraft(sub.segments || []);
                        }}
                      >
                        Segments
                      </Button>
                      <Button
                        size="xs"
                        variant={isSup ? 'outline' : 'ghost'}
                        disabled={updateMutation.isPending}
                        onClick={() =>
                          updateMutation.mutate({
                            id: sub.id || sub._id,
                            payload: {
                              suppressed: !isSup,
                              suppressionReason: !isSup ? 'admin_manual' : '',
                            },
                          })
                        }
                      >
                        <ShieldOff className="h-3 w-3" />
                        {isSup ? 'Restore' : 'Suppress'}
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        className="text-[var(--danger)]"
                        title="Delete subscriber"
                        onClick={() => setConfirmDelete(sub)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>

      {/* Edit Segments Modal */}
      <Dialog open={Boolean(editingSub)} onOpenChange={() => setEditingSub(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Manage Segments</DialogTitle>
            <DialogDescription>
              Assign audience segments for {editingSub?.email}.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap gap-2 py-2">
            {AVAILABLE_SEGMENTS.map((seg) => {
              const selected = segmentDraft.includes(seg);
              return (
                <button
                  key={seg}
                  type="button"
                  onClick={() =>
                    setSegmentDraft((prev) =>
                      selected ? prev.filter((x) => x !== seg) : [...prev, seg]
                    )
                  }
                  className={`rounded-full border px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                    selected
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                      : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)]'
                  }`}
                >
                  {seg}
                </button>
              );
            })}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingSub(null)}>
              Cancel
            </Button>
            <Button
              loading={updateMutation.isPending}
              onClick={() =>
                updateMutation.mutate({
                  id: editingSub.id || editingSub._id,
                  payload: { segments: segmentDraft },
                })
              }
            >
              Save Segments
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm Delete Modal */}
      <Dialog open={Boolean(confirmDelete)} onOpenChange={() => setConfirmDelete(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Remove subscriber?</DialogTitle>
            <DialogDescription>
              Permanently remove {confirmDelete?.email} from the newsletter list.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              loading={deleteMutation.isPending}
              onClick={() => deleteMutation.mutate(confirmDelete.id || confirmDelete._id)}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
