import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArchiveRestore,
  Calendar,
  Clock,
  Copy,
  FileText,
  NotebookPen,
  Search,
  Sparkles,
  Trash2,
  User,
  Users,
  Video,
} from 'lucide-react';
import { toast } from 'sonner';
import { meetingsApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { AppHeader } from '@/components/layout/AppHeader';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge, Card } from '@/components/ui/surfaces';
import { formatDuration } from '@/lib/utils';

export function HistoryPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [confirmDeleteCode, setConfirmDeleteCode] = useState(null);

  const includeArchived = filter === 'archived';

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['meeting-history', query, includeArchived],
    queryFn: () => meetingsApi.history(query, includeArchived),
  });

  const archiveMutation = useMutation({
    mutationFn: ({ code, archived }) => meetingsApi.archive(code, archived),
    onSuccess: (_res, vars) => {
      toast.success(vars.archived ? 'Meeting archived from history' : 'Meeting restored to history');
      queryClient.invalidateQueries({ queryKey: ['meeting-history'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const deleteMutation = useMutation({
    mutationFn: (code) => meetingsApi.deleteRecord(code),
    onSuccess: () => {
      setConfirmDeleteCode(null);
      toast.success('Meeting record deleted');
      queryClient.invalidateQueries({ queryKey: ['meeting-history'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const allMeetings = data?.meetings || [];
  const meetings = useMemo(() => {
    if (filter === 'archived') return allMeetings.filter((m) => m.isArchived);
    if (filter === 'recorded') return allMeetings.filter((m) => m.recordingsCount > 0);
    if (filter === 'transcript') return allMeetings.filter((m) => m.hasTranscript);
    if (filter === 'summary') return allMeetings.filter((m) => m.summaryStatus === 'ready');
    return allMeetings;
  }, [allMeetings, filter]);

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)]">
      <AppHeader />

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold">Meeting history</h1>
            <p className="text-sm text-[var(--text-secondary)]">
              Review past sessions, duration, participants, recordings, transcripts, and AI summaries.
            </p>
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search title or code..."
              className="pl-9"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'all', label: `All (${allMeetings.length})` },
            { id: 'recorded', label: 'Has Recording' },
            { id: 'transcript', label: 'Has Transcript' },
            { id: 'summary', label: 'AI Summary Ready' },
            { id: 'archived', label: 'Archived' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilter(item.id)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                filter === item.id
                  ? 'bg-[var(--accent-primary)] text-white'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:bg-[var(--bg-surface-subtle)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {isLoading ? (
          <div className="py-16 text-center text-sm text-[var(--text-muted)]">Loading history...</div>
        ) : isError ? (
          <Card className="p-8 text-center space-y-3">
            <div className="text-sm font-medium">Could not load meeting history</div>
            <Button variant="secondary" size="sm" onClick={() => refetch()}>
              Try again
            </Button>
          </Card>
        ) : meetings.length === 0 ? (
          <Card className="p-12 text-center space-y-2">
            <Clock className="mx-auto h-7 w-7 text-[var(--text-muted)]" />
            <div className="text-sm font-medium">No meetings found</div>
            <p className="text-xs text-[var(--text-muted)]">
              Try clearing your filter or search query.
            </p>
          </Card>
        ) : (
          <div className="space-y-3">
            {meetings.map((m) => (
              <Card key={m.id || m._id} className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-semibold text-base truncate">{m.title}</h2>
                    <span className="font-mono text-xs text-[var(--text-muted)]">{m.meetingCode}</span>
                    <Badge variant={m.status === 'ended' ? 'default' : 'success'}>
                      {m.status}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
                    <span className="inline-flex items-center gap-1">
                      <User className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                      Host: {m.hostName || 'Host'}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                      {m.participantCount} participant(s)
                    </span>
                    {(m.startedAt || m.createdAt) && (
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                        {new Date(m.startedAt || m.createdAt).toLocaleString([], {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                        {m.endedAt &&
                          ` – ${new Date(m.endedAt).toLocaleTimeString([], { timeStyle: 'short' })}`}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                      {m.durationSec > 0 ? formatDuration(m.durationSec) : 'Short session'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {m.recordingsCount > 0 ? (
                      <Badge variant="accent">{m.recordingsCount} recording(s)</Badge>
                    ) : (
                      <Badge variant="default">No recording</Badge>
                    )}
                    <Badge variant={m.hasTranscript ? 'success' : 'default'}>
                      {m.hasTranscript ? 'Transcript available' : 'No transcript'}
                    </Badge>
                    <Badge variant={m.summaryStatus === 'ready' ? 'accent' : 'default'}>
                      <Sparkles className="mr-1 h-3 w-3" />
                      {m.summaryStatus === 'ready'
                        ? 'AI Summary'
                        : m.summaryStatus === 'processing'
                        ? 'Summary processing'
                        : 'No summary'}
                    </Badge>
                    {m.hasPersonalNote && (
                      <Badge variant="default">
                        <NotebookPen className="mr-1 h-3 w-3" />
                        Private note
                      </Badge>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => navigate(`/meetings/${m.meetingCode}/summary`)}
                  >
                    <FileText className="h-3.5 w-3.5" />
                    Summary & Notes
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    title="Schedule a new meeting using these security and permission defaults"
                    onClick={() => navigate('/schedule', { state: { reuseMeeting: m } })}
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Reuse settings
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    title={m.isArchived ? 'Restore to active history' : 'Archive from history'}
                    loading={archiveMutation.isPending}
                    onClick={() =>
                      archiveMutation.mutate({ code: m.meetingCode, archived: !m.isArchived })
                    }
                  >
                    {m.isArchived ? (
                      <>
                        <ArchiveRestore className="h-3.5 w-3.5" />
                        Restore
                      </>
                    ) : (
                      <>
                        <Archive className="h-3.5 w-3.5" />
                        Archive
                      </>
                    )}
                  </Button>
                  {m.isHost && m.status !== 'live' && (
                    confirmDeleteCode === m.meetingCode ? (
                      <div className="flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setConfirmDeleteCode(null)}
                        >
                          Cancel
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          loading={deleteMutation.isPending}
                          onClick={() => deleteMutation.mutate(m.meetingCode)}
                        >
                          Confirm delete
                        </Button>
                      </div>
                    ) : (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Delete meeting record"
                        title="Delete meeting record permanently"
                        onClick={() => setConfirmDeleteCode(m.meetingCode)}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                      </Button>
                    )
                  )}
                  {m.status !== 'ended' && (
                    <Button size="sm" onClick={() => navigate(`/join/${m.meetingCode}`)}>
                      <Video className="h-3.5 w-3.5" />
                      Join
                    </Button>
                  )}
                </div>
              </Card>
            ))}
          </div>
        )}
      </main>

      <LegalFooter />
    </div>
  );
}
