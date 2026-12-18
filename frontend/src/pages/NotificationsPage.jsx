import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Calendar,
  CheckCheck,
  ExternalLink,
  Info,
  Sparkles,
  Trash2,
  Video,
} from 'lucide-react';
import { toast } from 'sonner';
import { usersApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { AppHeader } from '@/components/layout/AppHeader';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/surfaces';

function iconForType(type) {
  switch (type) {
    case 'meeting_invite':
    case 'meeting_reminder':
    case 'meeting_update':
      return Calendar;
    case 'recording_ready':
      return Video;
    case 'summary_ready':
      return Sparkles;
    default:
      return Info;
  }
}

function labelForType(type) {
  switch (type) {
    case 'meeting_invite':
      return 'Invitation';
    case 'meeting_reminder':
      return 'Reminder';
    case 'meeting_update':
      return 'Schedule update';
    case 'recording_ready':
      return 'Recording';
    case 'summary_ready':
      return 'AI Summary';
    default:
      return 'System';
  }
}

export function NotificationsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState('all');

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => usersApi.notifications({ limit: 80 }),
  });

  const markReadMutation = useMutation({
    mutationFn: usersApi.markNotificationRead,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const markAllMutation = useMutation({
    mutationFn: usersApi.markAllNotificationsRead,
    onSuccess: () => {
      toast.success('All notifications marked as read');
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const deleteMutation = useMutation({
    mutationFn: usersApi.deleteNotification,
    onSuccess: () => {
      toast.success('Notification removed');
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const clearMutation = useMutation({
    mutationFn: (all) => usersApi.clearNotifications(all),
    onSuccess: (_, all) => {
      toast.success(all ? 'Cleared all notifications' : 'Cleared read notifications');
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const notifications = data?.notifications || [];
  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.readAt).length,
    [notifications]
  );

  const visibleNotifications = useMemo(() => {
    if (filter === 'unread') return notifications.filter((n) => !n.readAt);
    return notifications;
  }, [notifications, filter]);

  const handleOpen = async (n) => {
    if (!n.readAt) {
      await markReadMutation.mutateAsync(n._id).catch(() => {});
    }
    if (n.link) {
      navigate(n.link);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)]">
      <AppHeader />

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-2xl font-semibold">Notifications</h1>
              {unreadCount > 0 && <Badge variant="accent">{unreadCount} unread</Badge>}
            </div>
            <p className="text-sm text-[var(--text-secondary)]">
              Meeting invitations, reminders, recording updates, and AI summary alerts.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={unreadCount === 0 || markAllMutation.isPending}
              onClick={() => markAllMutation.mutate()}
            >
              <CheckCheck className="h-4 w-4" />
              Mark all read
            </Button>
            {notifications.some((n) => Boolean(n.readAt)) && (
              <Button
                variant="outline"
                size="sm"
                disabled={clearMutation.isPending}
                onClick={() => clearMutation.mutate(false)}
              >
                Clear read
              </Button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
              filter === 'all'
                ? 'bg-[var(--accent-primary)] text-white'
                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:bg-[var(--bg-surface-subtle)]'
            }`}
          >
            All ({notifications.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('unread')}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
              filter === 'unread'
                ? 'bg-[var(--accent-primary)] text-white'
                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:bg-[var(--bg-surface-subtle)]'
            }`}
          >
            Unread ({unreadCount})
          </button>
        </div>

        {isLoading ? (
          <div className="py-16 text-center text-sm text-[var(--text-muted)]">
            Loading notifications...
          </div>
        ) : isError ? (
          <Card className="p-8 text-center space-y-3">
            <div className="text-sm font-medium">Could not load notifications</div>
            <Button variant="secondary" size="sm" onClick={() => refetch()}>
              Try again
            </Button>
          </Card>
        ) : visibleNotifications.length === 0 ? (
          <Card className="p-12 text-center space-y-2">
            <Bell className="mx-auto h-7 w-7 text-[var(--text-muted)]" />
            <div className="text-sm font-medium">
              {filter === 'unread' ? 'You are all caught up' : 'No notifications yet'}
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Invites, reminders, and processing alerts will appear here in real time.
            </p>
          </Card>
        ) : (
          <div className="space-y-2.5">
            {visibleNotifications.map((n) => {
              const Icon = iconForType(n.type);
              const isUnread = !n.readAt;
              return (
                <Card
                  key={n._id}
                  className={`p-4 flex items-start justify-between gap-4 transition-colors ${
                    isUnread ? 'border-[var(--accent-primary)]/40 bg-[var(--accent-soft)]/25' : ''
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                        isUnread
                          ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                          : 'bg-[var(--bg-surface-subtle)] text-[var(--text-muted)]'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold">{n.title}</span>
                        <Badge variant={isUnread ? 'accent' : 'default'}>
                          {labelForType(n.type)}
                        </Badge>
                        {isUnread && (
                          <span
                            className="h-2 w-2 rounded-full bg-[var(--accent-primary)]"
                            aria-label="Unread"
                          />
                        )}
                      </div>
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                        {n.body}
                      </p>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {new Date(n.createdAt).toLocaleString()}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {n.link && (
                      <Button variant="secondary" size="sm" onClick={() => handleOpen(n)}>
                        <ExternalLink className="h-3.5 w-3.5" />
                        Open
                      </Button>
                    )}
                    {isUnread && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Mark as read"
                        onClick={() => markReadMutation.mutate(n._id)}
                      >
                        <CheckCheck className="h-4 w-4 text-[var(--accent-primary)]" />
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Delete notification"
                      onClick={() => deleteMutation.mutate(n._id)}
                    >
                      <Trash2 className="h-4 w-4 text-[var(--text-muted)] hover:text-[var(--danger)]" />
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </main>

      <LegalFooter />
    </div>
  );
}
