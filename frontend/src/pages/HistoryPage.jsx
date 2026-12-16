import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Clock, FileText, Search, Video } from 'lucide-react';
import { meetingsApi } from '@/api/endpoints';
import { AppHeader } from '@/components/layout/AppHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge, Card } from '@/components/ui/surfaces';

export function HistoryPage() {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['meeting-history', query],
    queryFn: () => meetingsApi.history(query),
  });

  const meetings = data?.meetings || [];

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)]">
      <AppHeader />

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold">Meeting history</h1>
            <p className="text-sm text-[var(--text-secondary)]">
              Access recordings, transcripts, and AI summaries from your past meetings.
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

        {isLoading ? (
          <div className="py-16 text-center text-sm text-[var(--text-muted)]">Loading history...</div>
        ) : meetings.length === 0 ? (
          <Card className="p-12 text-center space-y-2">
            <Clock className="mx-auto h-7 w-7 text-[var(--text-muted)]" />
            <div className="text-sm font-medium">No meetings found</div>
          </Card>
        ) : (
          <div className="space-y-3">
            {meetings.map((m) => (
              <Card key={m.id || m._id} className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-semibold text-base truncate">{m.title}</h2>
                    <span className="font-mono text-xs text-[var(--text-muted)]">{m.meetingCode}</span>
                    <Badge variant={m.status === 'ended' ? 'default' : 'success'}>
                      {m.status}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]">
                    <span>{m.participantCount} participant(s)</span>
                    {m.startedAt && (
                      <span>Started {new Date(m.startedAt).toLocaleString()}</span>
                    )}
                    {m.recordingsCount > 0 && <Badge variant="accent">{m.recordingsCount} recording(s)</Badge>}
                    {m.hasTranscript && <Badge variant="success">Transcript</Badge>}
                    {m.summaryStatus === 'ready' && <Badge variant="accent">AI Summary</Badge>}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => navigate(`/meetings/${m.meetingCode}/summary`)}
                  >
                    <FileText className="h-3.5 w-3.5" />
                    Summary & Media
                  </Button>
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
    </div>
  );
}
