import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  Calendar,
  CalendarPlus,
  Check,
  Clock,
  Copy,
  FileText,
  Keyboard,
  Link2,
  Plus,
  Search,
  Trash2,
  UserCheck,
  Video,
} from 'lucide-react';
import { toast } from 'sonner';
import { meetingsApi, schedulingApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { AppHeader } from '@/components/layout/AppHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge, Card, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/surfaces';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/overlays';
import { extractMeetingCodeFromInput, formatMeetingLink } from '@/lib/utils';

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

  const cancelMutation = useMutation({
    mutationFn: schedulingApi.cancel,
    onSuccess: () => {
      toast.success('Scheduled meeting cancelled');
      queryClient.invalidateQueries({ queryKey: ['scheduled-upcoming'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const handleStartInstant = async (type = 'instant') => {
    setCreating(true);
    try {
      const res = await meetingsApi.create({ type });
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
    <div className="min-h-screen bg-[var(--bg-canvas)]">
      <AppHeader />

      <main className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:py-16">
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
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
                  <TabsList>
                    <TabsTrigger value="upcoming">
                      Upcoming ({upcomingMeetings.length})
                    </TabsTrigger>
                    <TabsTrigger value="recent">Recent</TabsTrigger>
                  </TabsList>
                  <Link
                    to="/schedule"
                    className="text-xs font-medium text-[var(--accent-primary)] hover:underline inline-flex items-center gap-1"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Schedule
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
                    <div className="py-10 text-center text-sm text-[var(--text-muted)]">
                      Loading schedule...
                    </div>
                  ) : upcomingMeetings.length === 0 ? (
                    <div className="py-10 text-center space-y-3">
                      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--bg-surface-subtle)] text-[var(--text-muted)]">
                        <Calendar className="h-5 w-5" />
                      </div>
                      <div className="text-sm font-medium">No upcoming meetings</div>
                      <p className="text-xs text-[var(--text-muted)] max-w-xs mx-auto">
                        Schedule a one-time or recurring call to send invitations and reminders.
                      </p>
                      <Button variant="secondary" size="sm" onClick={() => navigate('/schedule')}>
                        Schedule a meeting
                      </Button>
                    </div>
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
                              {new Date(m.startTime).toLocaleString([], {
                                month: 'short',
                                day: 'numeric',
                                hour: 'numeric',
                                minute: '2-digit',
                              })}
                            </span>
                            <span>·</span>
                            <span>{m.durationMinutes} min</span>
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
              </Tabs>
            </Card>
          </motion.section>
        </div>
      </main>
    </div>
  );
}
