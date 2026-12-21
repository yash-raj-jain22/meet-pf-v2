import React, { useState } from 'react';
import { useSelector } from 'react-redux';
import { Check, Copy, Download, FileText, Link2, NotebookPen, Search } from 'lucide-react';
import { toast } from 'sonner';
import { transcriptsApi } from '@/api/endpoints';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/surfaces';
import { DiagnosticsPanel } from '@/components/meeting/DiagnosticsPanel';
import { PersonalNotesPanel } from '@/components/meeting/PersonalNotesPanel';
import { formatMeetingLink } from '@/lib/utils';

export function MeetingInfoPanel({
  meetingCode,
  meeting,
  room = null,
  socketConnected = true,
  mediaErrors = null,
  audioPlaybackBlocked = false,
}) {
  const [section, setSection] = useState('details'); // details | notes
  const [copied, setCopied] = useState(false);
  const [transcriptQuery, setTranscriptQuery] = useState('');
  const segments = useSelector((s) => s.meeting.transcriptSegments);

  const link = formatMeetingLink(meetingCode);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(link);
    setCopied(true);
    toast.success('Joining info copied to clipboard');
    setTimeout(() => setCopied(false), 2000);
  };

  const filteredSegments = segments.filter((seg) =>
    transcriptQuery.trim()
      ? seg.text.toLowerCase().includes(transcriptQuery.toLowerCase()) ||
        seg.speakerName.toLowerCase().includes(transcriptQuery.toLowerCase())
      : true
  );

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto pr-1 text-sm">
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--bg-surface-subtle)] p-1 shrink-0">
        <button
          type="button"
          onClick={() => setSection('details')}
          className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium cursor-pointer transition-colors ${
            section === 'details'
              ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs'
              : 'text-[var(--text-secondary)]'
          }`}
        >
          <Link2 className="h-3.5 w-3.5" />
          Details & Transcript
        </button>
        <button
          type="button"
          onClick={() => setSection('notes')}
          className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium cursor-pointer transition-colors ${
            section === 'notes'
              ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs'
              : 'text-[var(--text-secondary)]'
          }`}
        >
          <NotebookPen className="h-3.5 w-3.5" />
          Private Notes
        </button>
      </div>

      {section === 'notes' ? (
        <div className="flex-1 min-h-0 flex flex-col">
          <PersonalNotesPanel meetingCode={meetingCode} compact />
        </div>
      ) : (
        <>
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 space-y-3">
        <div>
          <div className="text-xs font-medium text-[var(--text-muted)]">Joining info</div>
          <div className="mt-1 break-all font-mono text-xs text-[var(--text-primary)]">{link}</div>
        </div>

        <Button size="sm" variant="secondary" className="w-full" onClick={handleCopy}>
          {copied ? <Check className="h-3.5 w-3.5 text-[var(--success)]" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? 'Copied link' : 'Copy joining link'}
        </Button>

        <div className="flex flex-wrap gap-1.5 pt-1 text-xs">
          <Badge variant="default">
            <Link2 className="h-3 w-3" />
            {meetingCode}
          </Badge>
          <Badge variant="default">
            Access: {meeting?.accessPolicy?.replace('_', ' ') || 'open'}
          </Badge>
          {meeting?.hasPasscode && <Badge variant="accent">Passcode protected</Badge>}
          {meeting?.waitingRoomEnabled && <Badge variant="accent">Waiting room</Badge>}
        </div>
      </div>

      <DiagnosticsPanel
        room={room}
        socketConnected={socketConnected}
        mediaErrors={mediaErrors}
        audioPlaybackBlocked={audioPlaybackBlocked}
        compact
      />

      {/* Live Searchable Transcript Drawer */}
      <div className="flex-1 flex flex-col min-h-0 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold flex items-center gap-1.5">
            <FileText className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
            Live Transcript ({segments.length})
          </span>
          {segments.length > 0 && (
            <a
              href={transcriptsApi.exportUrl(meetingCode, 'txt')}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs text-[var(--accent-primary)] hover:underline"
            >
              <Download className="h-3 w-3" />
              Export
            </a>
          )}
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
          <Input
            value={transcriptQuery}
            onChange={(e) => setTranscriptQuery(e.target.value)}
            placeholder="Search transcript..."
            className="h-8 pl-8 text-xs"
          />
        </div>

        <div className="flex-1 overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 space-y-2">
          {filteredSegments.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              Enable captions (CC) to record live speech segments into the searchable transcript.
            </div>
          ) : (
            filteredSegments.map((seg) => (
              <div key={seg.id} className="text-xs space-y-0.5">
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span className="font-semibold text-[var(--text-primary)]">{seg.speakerName}</span>
                  <span className="font-mono">
                    {String(Math.floor((seg.relativeSec || 0) / 60)).padStart(2, '0')}:
                    {String(Math.floor((seg.relativeSec || 0) % 60)).padStart(2, '0')}
                  </span>
                </div>
                <p className="text-[var(--text-secondary)] leading-relaxed">{seg.text}</p>
              </div>
            ))
          )}
        </div>
      </div>
        </>
      )}
    </div>
  );
}
