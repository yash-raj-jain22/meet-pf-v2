import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  Bell,
  Calendar,
  CalendarPlus,
  Check,
  Clock,
  Copy,
  Disc,
  ExternalLink,
  FileText,
  HardDrive,
  Keyboard,
  Layers,
  Link2,
  Plus,
  Search,
  Trash2,
  UserCheck,
  Video,
} from 'lucide-react';
import { toast } from 'sonner';
import { meetingsApi, recordingsApi, schedulingApi, templatesApi, usersApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { formatDateTimeInZone, getDetectedTimeZone } from '@/lib/timezone';
import { AppHeader } from '@/components/layout/AppHeader';
import { DashboardNewsletterBanner } from '@/components/dashboard/DashboardNewsletterBanner';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge, Card, EmptyState, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/surfaces';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/overlays';
import { extractMeetingCodeFromInput, formatBytes, formatMeetingLink } from '@/lib/utils';

export function DashboardPage() {
  const { user } = useSelector((s) => s.auth);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [joinInput, setJoinInput] = useState('');
  const [creating, setCreating] = useState(false);
  const [copiedPersonal, setCopiedPersonal] = useState(false);
  const [overviewSearch, setOverviewSearch] = useState('');
  const [dateFilter, setDateFilter] = useState('all');

  const { data: upcomingData, isLoading: loadingUpcoming } = useQuery({
    queryKey: ['scheduled-upcoming'],
    queryFn: schedulingApi.upcoming,
    enabled: Boolean(user),
  });

  const { data: historyData, isLoading: loadingHistory } = useQuery({
    queryKey: ['meeting-history', 'recent'],
    queryFn: () => meetingsApi.history(''),
    enabled: Boolean(user),
  });

  const { data: recData, isLoading: loadingRecordings } = useQuery({
    queryKey: ['dashboard-recordings'],
    queryFn: () => recordingsApi.listUserRecordings({ limit: 5 }),
    enabled: Boolean(user),
  });

  const { data: templatesData } = useQuery({
    queryKey: ['meeting-templates'],
    queryFn: templatesApi.list,
    enabled: Boolean(user),
  });

  const { data: notifData } = useQuery({
    queryKey: ['notifications-unread-count'],
    queryFn: () => usersApi.notifications({ unreadOnly: true, limit: 1 }),
    enabled: Boolean(user),
  });

  const cancelMutation = useMutation({
    mutationFn: schedulingApi.cancel,
    onSuccess: () => {
      toast.success('Scheduled meeting cancelled');
      queryClient.invalidateQueries({ queryKey: ['scheduled-upcoming'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const handleStartInstant = async (type = 'instant', templateId) => {
    setCreating(true);
    try {
      const res = await meetingsApi.create({
        type,
        ...(templateId ? { templateId } : {}),
      });
      navigate(`/join/${res.meeting.meetingCode}?new=1`);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not start meeting'));
    } finally {
      setCreating(false);
    }
  };

  const handleJoinSubmit = (e) => {
    e.preventDefault();
    const code = extractMeetingCodeFromInput(joinInput);
    if (!code) return;
    navigate(`/join/${code}`);
  };

  const handleCopyPersonal = async () => {
    if (!user?.personalMeetingCode) return;
    const link = formatMeetingLink(user.personalMeetingCode);
    await navigator.clipboard.writeText(link);
    setCopiedPersonal(true);
    toast.success('Personal meeting link copied');
    setTimeout(() => setCopiedPersonal(false), 2000);
  };

  const rawUpcoming = upcomingData?.meetings || [];
  const rawHistory = historyData?.meetings || [];

  const upcomingMeetings = useMemo(() => {
    const q = overviewSearch.trim().toLowerCase();
    const now = new Date();
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    const weekAhead = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

    return rawUpcoming.filter((m) => {
      if (q) {
        const hay = `${m.title || ''} ${m.meetingCode || ''} ${m.hostId?.name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (dateFilter !== 'all') {
        const t = new Date(m.startTime);
        if (dateFilter === 'today' && (t < now || t > endOfToday)) return false;
        if (dateFilter === 'week' && (t < now || t > weekAhead)) return false;
      }
      return true;
    });
  }, [rawUpcoming, overviewSearch, dateFilter]);

  const recentMeetings = useMemo(() => {
    const q = overviewSearch.trim().toLowerCase();
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    return rawHistory
      .filter((m) => {
        if (q) {
          const hay = `${m.title || ''} ${m.meetingCode || ''} ${m.hostName || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        if (dateFilter !== 'all') {
          const t = new Date(m.startedAt || m.createdAt);
          if (dateFilter === 'today' && t < startOfToday) return false;
          if (dateFilter === 'week' && t < weekAgo) return false;
        }
        return true;
      })
      .slice(0, 6);
  }, [rawHistory, overviewSearch, dateFilter]);

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)]">
      <AppHeader />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-10 sm:px-6 lg:py-16">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-start">
          {/* Left Column: Simple, Google Meet-inspired Hero Actions */}
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22 }}
            className="lg:col-span-6 space-y-6 lg:pt-6"
          >
            <div className="space-y-3">
              <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-[var(--text-primary)] leading-[1.15]">
                Private video meetings, effortless from start to finish.
              </h1>
              <p className="text-base text-[var(--text-secondary)] max-w-xl leading-relaxed">
                Start an instant room, join with a code, or check your schedule. Everything stays
                simple outside the call and powerful once you step inside.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="pill"
                    size="lg"
                    loading={creating}
                    className="h-12 px-6 text-[15px]"
                  >
                    <Video className="h-4 w-4" />
                    New meeting
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-64">
                  <DropdownMenuItem onClick={() => handleStartInstant('instant')}>
                    <Plus className="h-4 w-4 text-[var(--accent-primary)]" />
                    Start an instant meeting
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate('/schedule')}>
                    <Calendar className="h-4 w-4 text-[var(--accent-primary)]" />
                    Schedule a meeting
                  </DropdownMenuItem>
                  {(templatesData?.templates || []).length > 0 && (
                    <>
                      <DropdownMenuSeparator />
                      <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                        Start from template
                      </div>
                      {(templatesData?.templates || []).slice(0, 4).map((tpl) => (
                        <DropdownMenuItem
                          key={tpl._id}
                          onClick={() => handleStartInstant('instant', tpl._id)}
                        >
                          <Layers className="h-4 w-4 text-[var(--accent-primary)]" />
                          <span className="truncate">{tpl.name}</span>
                        </DropdownMenuItem>
                      ))}
                    </>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => handleStartInstant('personal')}>
                    <UserCheck className="h-4 w-4" />
                    Start personal room
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={handleCopyPersonal}>
                    <Link2 className="h-4 w-4" />
                    Copy personal meeting link
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <form onSubmit={handleJoinSubmit} className="flex flex-1 items-center gap-2 max-w-md">
                <div className="relative flex-1">
                  <Keyboard className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                  <Input
                    value={joinInput}
                    onChange={(e) => setJoinInput(e.target.value)}
                    placeholder="Enter a code or link"
                    aria-label="Enter a meeting code or link"
                    className="h-12 pl-10 rounded-full bg-[var(--bg-surface)]"
                  />
                </div>
                {joinInput.trim().length > 0 && (
                  <Button type="submit" variant="ghost" className="h-12 px-4 rounded-full text-[var(--accent-primary)] font-semibold">
                    Join
                  </Button>
                )}
              </form>
            </div>

            {/* Subtle Personal Room Strip */}
            {user?.personalMeetingCode && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 max-w-xl">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[var(--text-muted)]">
                    Personal meeting link
                  </div>
                  <div className="mt-0.5 truncate font-mono text-sm text-[var(--text-primary)]">
                    {formatMeetingLink(user.personalMeetingCode)}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button variant="secondary" size="sm" onClick={handleCopyPersonal}>
                    {copiedPersonal ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[var(--success)]" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy
                      </>
                    )}
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => handleStartInstant('personal')}
                    loading={creating}
                  >
                    Open
                  </Button>
                </div>
              </div>
            )}
          </motion.section>

          {/* Right Column: Clean Upcoming & Recent Meetings Card */}
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: 0.05 }}
            className="lg:col-span-6"
          >
            <Card className="p-5 sm:p-6 shadow-[var(--shadow-sm)]">
              <Tabs defaultValue="upcoming">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-subtle)]">
                  <TabsList>
                    <TabsTrigger value="upcoming">
                      Upcoming ({upcomingMeetings.length})
                    </TabsTrigger>
                    <TabsTrigger value="recent">Recent</TabsTrigger>
                    <TabsTrigger value="recordings">
                      Recordings ({(recData?.recordings || []).length})
                    </TabsTrigger>
                  </TabsList>
                  <Link
                    to="/schedule"
                    className="text-xs font-medium text-[var(--accent-primary)] hover:underline inline-flex items-center gap-1"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Schedule
                  </Link>
                </div>

                {/* Concise Activity Summary Strip */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--bg-surface-subtle)]/70 px-3 py-2 text-[11px] text-[var(--text-secondary)]">
                  <div className="flex flex-wrap items-center gap-3">
                    <span>
                      <strong className="text-[var(--text-primary)]">{rawHistory.length}</strong> recent calls
                    </span>
                    <span>·</span>
                    <span>
                      <strong className="text-[var(--text-primary)]">{(recData?.recordings || []).length}</strong> saved recordings
                    </span>
                    {notifData?.unreadCount > 0 && (
                      <>
                        <span>·</span>
                        <Link
                          to="/notifications"
                          className="inline-flex items-center gap-1 font-medium text-[var(--accent-primary)] hover:underline"
                        >
                          <Bell className="h-3 w-3" />
                          {notifData.unreadCount} unread alert(s)
                        </Link>
                      </>
                    )}
                  </div>
                  <Link
                    to="/settings"
                    className="font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline"
                  >
                    Settings
                  </Link>
                </div>

                <div className="mt-3 flex flex-col sm:flex-row sm:items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                    <Input
                      value={overviewSearch}
                      onChange={(e) => setOverviewSearch(e.target.value)}
                      placeholder="Filter meetings by title or code..."
                      aria-label="Filter meetings"
                      className="h-8 pl-8 text-xs"
                    />
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {[
                      { id: 'all', label: 'All' },
                      { id: 'today', label: 'Today' },
                      { id: 'week', label: '7 days' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDateFilter(opt.id)}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                          dateFilter === opt.id
                            ? 'bg-[var(--accent-primary)] text-white'
                            : 'bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <TabsContent value="upcoming" className="mt-4 space-y-3">
                  {loadingUpcoming ? (
                    <div className="space-y-3 py-2">
                      <Skeleton className="h-16 w-full rounded-xl" />
                      <Skeleton className="h-16 w-full rounded-xl" />
                    </div>
                  ) : upcomingMeetings.length === 0 ? (
                    <EmptyState
                      icon={Calendar}
                      title="No upcoming meetings"
                      description="Schedule a one-time or recurring call to send invitations and reminders."
                      action={
                        <Button variant="secondary" size="sm" onClick={() => navigate('/schedule')}>
                          Schedule a meeting
                        </Button>
                      }
                    />
                  ) : (
                    upcomingMeetings.map((m) => (
                      <div
                        key={m._id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-3.5 hover:bg-[var(--bg-surface-subtle)]/60 transition-colors"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-sm truncate">{m.title}</span>
                            {m.recurrence?.frequency !== 'none' && (
                              <Badge variant="accent">{m.recurrence.frequency}</Badge>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]">
                            <span>
                              {formatDateTimeInZone(
                                m.startTime,
                                user?.preferences?.notifications?.timezone &&
                                  user.preferences.notifications.timezone !== 'UTC'
                                  ? user.preferences.notifications.timezone
                                  : getDetectedTimeZone(),
                                { dateStyle: 'medium', timeStyle: 'short' }
                              )}
                            </span>
                            <span>·</span>
                            <span>{m.durationMinutes} min</span>
                            <span>·</span>
                            <span>
                              {m.reminderConfig?.mode === 'disabled' || m.reminderMinutesBefore === 0
                                ? 'Reminders off'
                                : 'Reminders on'}
                            </span>
                            {m.hostId?.name && (
                              <>
                                <span>·</span>
                                <span>Host: {m.hostId.name}</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            size="sm"
                            onClick={() => navigate(`/join/${m.meetingCode}`)}
                          >
                            Join
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label="Copy link"
                            onClick={async () => {
                              await navigator.clipboard.writeText(formatMeetingLink(m.meetingCode));
                              toast.success('Invitation link copied');
                            }}
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label="Export .ics"
                            title="Export to calendar (.ics)"
                            onClick={async () => {
                              try {
                                await schedulingApi.downloadIcs(m._id, m.meetingCode);
                                toast.success('Calendar event downloaded (.ics)');
                              } catch (err) {
                                toast.error(getApiErrorMessage(err));
                              }
                            }}
                          >
                            <CalendarPlus className="h-3.5 w-3.5" />
                          </Button>
                          {String(m.hostId?._id || m.hostId) === String(user?.id || user?._id) && (
                            <>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label="Edit"
                                onClick={() => navigate(`/schedule?edit=${m._id}`)}
                              >
                                <Calendar className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label="Cancel"
                                onClick={() => cancelMutation.mutate(m._id)}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </TabsContent>

                <TabsContent value="recent" className="mt-4 space-y-3">
                  {loadingHistory ? (
                    <div className="py-10 text-center text-sm text-[var(--text-muted)]">
                      Loading recent meetings...
                    </div>
                  ) : recentMeetings.length === 0 ? (
                    <div className="py-10 text-center space-y-2">
                      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--bg-surface-subtle)] text-[var(--text-muted)]">
                        <Clock className="h-5 w-5" />
                      </div>
                      <div className="text-sm font-medium">No recent meetings</div>
                      <p className="text-xs text-[var(--text-muted)]">
                        Recordings, transcripts, and AI summaries appear here after your calls.
                      </p>
                    </div>
                  ) : (
                    <>
                      {recentMeetings.map((m) => (
                        <div
                          key={m.id || m._id}
                          className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-3.5"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-sm truncate">{m.title}</span>
                              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                                {m.meetingCode}
                              </span>
                              <Badge variant={m.status === 'ended' ? 'default' : 'success'}>
                                {m.status}
                              </Badge>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-secondary)]">
                              {m.hostName && <span>Host: {m.hostName}</span>}
                              <span>·</span>
                              <span>{m.participantCount} participant(s)</span>
                              {m.recordingsCount > 0 && <Badge variant="accent">Recording</Badge>}
                              {m.hasTranscript && <Badge variant="success">Transcript</Badge>}
                              {m.summaryStatus === 'ready' && <Badge variant="accent">Summary</Badge>}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => navigate(`/meetings/${m.meetingCode}/summary`)}
                            >
                              <FileText className="h-3.5 w-3.5" />
                              Details
                            </Button>
                            {m.status !== 'ended' && (
                              <Button
                                size="sm"
                                onClick={() => navigate(`/join/${m.meetingCode}`)}
                              >
                                Join
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}

                      <div className="pt-2 text-right">
                        <Link
                          to="/history"
                          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-primary)] hover:underline"
                        >
                          View all history
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Link>
                      </div>
                    </>
                  )}
                </TabsContent>

                <TabsContent value="recordings" className="mt-4 space-y-3">
                  {loadingRecordings ? (
                    <div className="py-10 text-center text-sm text-[var(--text-muted)]">
                      Loading recordings...
                    </div>
                  ) : (recData?.recordings || []).length === 0 ? (
                    <div className="py-10 text-center space-y-2">
                      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--bg-surface-subtle)] text-[var(--text-muted)]">
                        <Disc className="h-5 w-5" />
                      </div>
                      <div className="text-sm font-medium">No saved recordings</div>
                      <p className="text-xs text-[var(--text-muted)] max-w-xs mx-auto">
                        Recordings saved to your Google Drive or application storage appear here.
                      </p>
                      <Button variant="secondary" size="sm" onClick={() => navigate('/settings?tab=recording')}>
                        Configure destination
                      </Button>
                    </div>
                  ) : (
                    <>
                      {(recData?.recordings || []).map((rec) => (
                        <div
                          key={rec._id}
                          className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-3.5"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-sm truncate">
                                {rec.title || rec.meetingId?.title || 'Meeting Recording'}
                              </span>
                              <Badge variant={rec.destination === 'google_drive' ? 'accent' : 'default'}>
                                {rec.destination === 'google_drive' ? (
                                  <>
                                    <HardDrive className="h-2.5 w-2.5" />
                                    Drive
                                  </>
                                ) : (
                                  'App Storage'
                                )}
                              </Badge>
                              {rec.uploadStatus === 'failed' && (
                                <Badge variant="danger">Failed</Badge>
                              )}
                            </div>
                            <div className="text-xs text-[var(--text-secondary)]">
                              {new Date(rec.createdAt).toLocaleDateString()}
                              {rec.sizeBytes > 0 ? ` · ${formatBytes(rec.sizeBytes)}` : ''}
                              {rec.destinationFolderName ? ` · ${rec.destinationFolderName}` : ''}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {rec.driveWebViewLink && (
                              <a href={rec.driveWebViewLink} target="_blank" rel="noreferrer">
                                <Button size="sm" variant="outline">
                                  <ExternalLink className="h-3.5 w-3.5" />
                                  Drive
                                </Button>
                              </a>
                            )}
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => navigate('/recordings')}
                            >
                              Manage
                            </Button>
                          </div>
                        </div>
                      ))}

                      <div className="pt-2 text-right">
                        <Link
                          to="/recordings"
                          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-primary)] hover:underline"
                        >
                          Open recording library
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Link>
                      </div>
                    </>
                  )}
                </TabsContent>
              </Tabs>
            </Card>
          </motion.section>
        </div>

        <div className="mt-8">
          <DashboardNewsletterBanner enabled={Boolean(user)} />
        </div>
      </main>

      <LegalFooter />
    </div>
  );
}
