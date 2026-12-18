import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckSquare,
  Download,
  FileText,
  Play,
  Search,
  Send,
  Sparkles,
  Users,
  Video,
} from 'lucide-react';
import { toast } from 'sonner';
import { meetingsApi, recordingsApi, transcriptsApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { AppHeader } from '@/components/layout/AppHeader';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge, Card } from '@/components/ui/surfaces';
import { formatDuration } from '@/lib/utils';
import { PersonalNotesPanel } from '@/components/meeting/PersonalNotesPanel';

export function MeetingSummaryPage() {
  const { code } = useParams();
  const queryClient = useQueryClient();

  const [transcriptSearch, setTranscriptSearch] = useState('');
  const [aiQuestion, setAiQuestion] = useState('');
  const [aiAnswer, setAiAnswer] = useState(null);
  const [askingAi, setAskingAi] = useState(false);
  const [activePlaybackUrl, setActivePlaybackUrl] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['meeting-summary', code],
    queryFn: () => meetingsApi.summary(code),
    refetchInterval: (query) =>
      query.state.data?.transcript?.aiSummary?.status === 'queued' ||
      query.state.data?.transcript?.aiSummary?.status === 'processing'
        ? 3000
        : false,
  });

  const handleGenerateSummary = async () => {
    try {
      await transcriptsApi.generateSummary(code);
      toast.success('AI summary queued');
      queryClient.invalidateQueries({ queryKey: ['meeting-summary', code] });
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  const handleAskAi = async (e) => {
    e.preventDefault();
    if (!aiQuestion.trim()) return;
    setAskingAi(true);
    try {
      const res = await transcriptsApi.askAi(code, aiQuestion.trim());
      setAiAnswer(res);
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    } finally {
      setAskingAi(false);
    }
  };

  const handleRecordingAccess = async (recId, download = false) => {
    try {
      const res = await recordingsApi.getDownloadUrl(recId, download);
      if (download) {
        window.open(res.url, '_blank', 'noopener,noreferrer');
      } else {
        setActivePlaybackUrl(res.url);
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  const meeting = data?.meeting;
  const participants = data?.participants || [];
  const recordings = data?.recordings || [];
  const transcript = data?.transcript;
  const summary = transcript?.aiSummary;

  const filteredSegments = (transcript?.segments || []).filter((s) =>
    transcriptSearch.trim()
      ? s.text.toLowerCase().includes(transcriptSearch.toLowerCase()) ||
        s.speakerName.toLowerCase().includes(transcriptSearch.toLowerCase())
      : true
  );

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)]">
      <AppHeader />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 space-y-6">
        {isLoading ? (
          <div className="py-20 text-center text-sm text-[var(--text-muted)]">
            Loading meeting summary...
          </div>
        ) : !meeting ? (
          <Card className="p-10 text-center text-sm text-[var(--text-muted)]">
            Meeting summary unavailable.
          </Card>
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <h1 className="text-2xl font-semibold">{meeting.title}</h1>
                  <Badge variant="default" className="font-mono">
                    {meeting.meetingCode}
                  </Badge>
                </div>
                <p className="text-sm text-[var(--text-secondary)]">
                  {meeting.startedAt
                    ? `Started ${new Date(meeting.startedAt).toLocaleString()}`
                    : 'Not started yet'}
                  {meeting.endedAt ? ` · Ended ${new Date(meeting.endedAt).toLocaleTimeString()}` : ''}
                </p>
              </div>
              {transcript?.segments?.length > 0 && (
                <Button onClick={handleGenerateSummary} variant="secondary">
                  <Sparkles className="h-4 w-4 text-[var(--accent-primary)]" />
                  {summary?.status === 'ready' ? 'Regenerate AI summary' : 'Generate AI summary'}
                </Button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Left: AI Summary, Recordings, Ask Transcript */}
              <div className="lg:col-span-7 space-y-6">
                <Card className="p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-[var(--accent-primary)]" />
                      AI Meeting Summary
                    </h2>
                    {summary?.provider && <Badge variant="accent">{summary.provider}</Badge>}
                  </div>

                  {!summary || summary.status === 'none' ? (
                    <p className="text-sm text-[var(--text-muted)]">
                      No AI summary generated yet. Enable captions during a meeting to capture a
                      transcript for summarization.
                    </p>
                  ) : summary.status === 'queued' || summary.status === 'processing' ? (
                    <p className="text-sm text-[var(--accent-primary)]">
                      Generating summary asynchronously in background worker...
                    </p>
                  ) : (
                    <div className="space-y-4 text-sm">
                      <p className="leading-relaxed text-[var(--text-primary)]">{summary.overview}</p>

                      {summary.keyPoints?.length > 0 && (
                        <div>
                          <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1.5">
                            Key Discussion Points
                          </h3>
                          <ul className="list-disc pl-5 space-y-1 text-[var(--text-secondary)]">
                            {summary.keyPoints.map((pt, i) => (
                              <li key={i}>{pt}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {summary.decisions?.length > 0 && (
                        <div>
                          <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1.5">
                            Decisions
                          </h3>
                          <ul className="list-disc pl-5 space-y-1 text-[var(--text-secondary)]">
                            {summary.decisions.map((d, i) => (
                              <li key={i}>{d}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {summary.actionItems?.length > 0 && (
                        <div>
                          <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1.5">
                            Action Items
                          </h3>
                          <div className="space-y-1.5">
                            {summary.actionItems.map((item, i) => (
                              <div
                                key={i}
                                className="flex items-start gap-2 rounded-lg bg-[var(--bg-surface-subtle)] p-2.5 text-xs"
                              >
                                <CheckSquare className="h-4 w-4 text-[var(--accent-primary)] shrink-0 mt-0.5" />
                                <div>
                                  <div className="font-medium">{item.task}</div>
                                  {item.owner && (
                                    <div className="text-[var(--text-muted)]">Owner: {item.owner}</div>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </Card>

                {/* Ask Questions About Transcript */}
                <Card className="p-5 space-y-3">
                  <h2 className="text-base font-semibold">Ask about this meeting</h2>
                  <form onSubmit={handleAskAi} className="flex gap-2">
                    <Input
                      value={aiQuestion}
                      onChange={(e) => setAiQuestion(e.target.value)}
                      placeholder="What decisions were made about deployment?"
                    />
                    <Button type="submit" loading={askingAi}>
                      <Send className="h-4 w-4" />
                    </Button>
                  </form>
                  {aiAnswer && (
                    <div className="rounded-xl bg-[var(--bg-surface-subtle)] p-3.5 text-sm space-y-1">
                      <div className="text-xs text-[var(--text-muted)]">
                        Answered via {aiAnswer.provider}
                      </div>
                      <p className="whitespace-pre-wrap leading-relaxed">{aiAnswer.answer}</p>
                    </div>
                  )}
                </Card>

                {/* Recordings */}
                <Card className="p-5 space-y-3">
                  <h2 className="text-base font-semibold flex items-center gap-2">
                    <Video className="h-4 w-4 text-[var(--accent-primary)]" />
                    Recordings ({recordings.length})
                  </h2>

                  {activePlaybackUrl && (
                    <video
                      src={activePlaybackUrl}
                      controls
                      autoPlay
                      className="w-full rounded-xl bg-black aspect-video"
                    />
                  )}

                  {recordings.length === 0 ? (
                    <p className="text-sm text-[var(--text-muted)]">No recordings saved for this call.</p>
                  ) : (
                    <div className="space-y-2">
                      {recordings.map((rec) => (
                        <div
                          key={rec._id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] p-3 text-sm"
                        >
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-medium truncate">{rec.title || 'Meeting Recording'}</span>
                              <Badge variant={rec.destination === 'google_drive' ? 'accent' : 'default'}>
                                {rec.destination === 'google_drive' ? 'Google Drive' : 'App Storage'}
                              </Badge>
                              {rec.uploadStatus && rec.uploadStatus !== 'completed' && (
                                <Badge variant={rec.uploadStatus === 'failed' ? 'danger' : 'warning'}>
                                  {rec.uploadStatus}
                                </Badge>
                              )}
                            </div>
                            <div className="text-xs text-[var(--text-muted)]">
                              {rec.mode} · {rec.status} · {formatDuration(rec.durationSec)}
                              {rec.destinationFolderName ? ` · Folder: ${rec.destinationFolderName}` : ''}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {rec.uploadStatus === 'completed' && (
                              <>
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => handleRecordingAccess(rec._id, false)}
                                >
                                  <Play className="h-3.5 w-3.5" />
                                  Play
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => handleRecordingAccess(rec._id, true)}
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </Button>
                              </>
                            )}
                            {rec.driveWebViewLink && (
                              <a href={rec.driveWebViewLink} target="_blank" rel="noreferrer">
                                <Button size="sm" variant="outline">
                                  Drive
                                </Button>
                              </a>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                <Card id="notes" className="p-5">
                  <PersonalNotesPanel meetingCode={code} />
                </Card>
              </div>

              {/* Right: Transcript & Attendees */}
              <div className="lg:col-span-5 space-y-6">
                <Card className="p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold flex items-center gap-2">
                      <FileText className="h-4 w-4 text-[var(--accent-primary)]" />
                      Transcript
                    </h2>
                    {transcript?.segments?.length > 0 && (
                      <div className="flex gap-2 text-xs">
                        <a
                          href={transcriptsApi.exportUrl(code, 'txt')}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[var(--accent-primary)] hover:underline"
                        >
                          TXT
                        </a>
                        <a
                          href={transcriptsApi.exportUrl(code, 'srt')}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[var(--accent-primary)] hover:underline"
                        >
                          SRT
                        </a>
                        <a
                          href={transcriptsApi.exportUrl(code, 'json')}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[var(--accent-primary)] hover:underline"
                        >
                          JSON
                        </a>
                      </div>
                    )}
                  </div>

                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                    <Input
                      value={transcriptSearch}
                      onChange={(e) => setTranscriptSearch(e.target.value)}
                      placeholder="Search spoken text..."
                      className="h-9 pl-8 text-xs"
                    />
                  </div>

                  <div className="max-h-96 overflow-y-auto space-y-2.5 pr-1">
                    {filteredSegments.length === 0 ? (
                      <p className="py-8 text-center text-xs text-[var(--text-muted)]">
                        No transcript segments recorded.
                      </p>
                    ) : (
                      filteredSegments.map((s) => (
                        <div key={s.id} className="rounded-lg bg-[var(--bg-canvas)] p-2.5 text-xs">
                          <div className="flex justify-between text-[var(--text-muted)] mb-0.5">
                            <span className="font-semibold text-[var(--text-primary)]">
                              {s.speakerName}
                            </span>
                            <span className="font-mono">{formatDuration(s.relativeSec)}</span>
                          </div>
                          <p className="text-[var(--text-secondary)] leading-relaxed">{s.text}</p>
                        </div>
                      ))
                    )}
                  </div>
                </Card>

                <Card className="p-5 space-y-3">
                  <h2 className="text-base font-semibold flex items-center gap-2">
                    <Users className="h-4 w-4 text-[var(--accent-primary)]" />
                    Participants ({participants.length})
                  </h2>
                  <div className="space-y-2">
                    {participants.map((p) => (
                      <div
                        key={p.participantIdentity}
                        className="flex items-center justify-between text-xs rounded-lg bg-[var(--bg-canvas)] px-3 py-2"
                      >
                        <span className="font-medium">{p.displayName}</span>
                        <Badge variant="default">{p.role}</Badge>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>
            </div>
          </>
        )}
      </main>

      <LegalFooter />
    </div>
  );
}
