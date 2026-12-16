import React, { useEffect, useState } from 'react';
import { Check, Copy, Disc, Lock, Shield, Wifi, WifiOff } from 'lucide-react';
import { toast } from 'sonner';
import { MeridianLogo } from '@/components/brand/MeridianLogo';
import { Badge } from '@/components/ui/surfaces';
import { formatDuration, formatMeetingLink } from '@/lib/utils';

export function MeetingHeader({ meeting, socketConnected, activeBreakoutRoom }) {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const start = meeting?.startedAt ? new Date(meeting.startedAt).getTime() : Date.now();
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - start) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [meeting?.startedAt]);

  const handleCopy = async () => {
    if (!meeting?.meetingCode) return;
    await navigator.clipboard.writeText(formatMeetingLink(meeting.meetingCode));
    setCopied(true);
    toast.success('Meeting link copied');
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-3 px-4 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/92 backdrop-blur-md">
      <div className="flex items-center gap-3 min-w-0">
        <MeridianLogo size={26} showWordmark={false} />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-sm font-semibold truncate">{meeting?.title || 'Meeting'}</h1>
            {meeting?.isLocked && (
              <Badge variant="danger">
                <Lock className="h-3 w-3" />
                Locked
              </Badge>
            )}
            {activeBreakoutRoom && (
              <Badge variant="accent">Breakout: {activeBreakoutRoom.name}</Badge>
            )}
          </div>
          <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 font-mono hover:text-[var(--accent-primary)] cursor-pointer"
              title="Copy joining link"
            >
              {meeting?.meetingCode}
              {copied ? <Check className="h-3 w-3 text-[var(--success)]" /> : <Copy className="h-3 w-3" />}
            </button>
            <span>·</span>
            <span className="font-mono">{formatDuration(elapsedSec)}</span>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {meeting?.recordingState === 'recording' && (
          <Badge variant="danger" className="animate-pulse">
            <Disc className="h-3 w-3" />
            REC
          </Badge>
        )}
        {meeting?.recordingState === 'paused' && (
          <Badge variant="warning">
            <Disc className="h-3 w-3" />
            Paused
          </Badge>
        )}
        {meeting?.waitingRoomEnabled && (
          <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
            <Shield className="h-3.5 w-3.5" />
            Waiting room
          </span>
        )}
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
            socketConnected
              ? 'bg-[var(--success-soft)] text-[var(--success)]'
              : 'bg-[var(--warning-soft)] text-[var(--warning)]'
          }`}
        >
          {socketConnected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
          <span className="hidden sm:inline">{socketConnected ? 'Synced' : 'Reconnecting'}</span>
        </span>
      </div>
    </header>
  );
}
