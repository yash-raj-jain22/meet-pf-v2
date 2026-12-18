import React, { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { Check, Loader2, Lock, NotebookPen, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { notesApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Badge } from '@/components/ui/surfaces';

export function PersonalNotesPanel({ meetingCode, compact = false }) {
  const { user } = useSelector((s) => s.auth);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(Boolean(user));
  const [saveState, setSaveState] = useState('idle'); // idle | saving | saved | error
  const [lastSavedAt, setLastSavedAt] = useState(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const hydratedRef = useRef(false);
  const dirtyRef = useRef(false);
  const timerRef = useRef(null);

  useEffect(() => {
    if (!user || !meetingCode) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    hydratedRef.current = false;
    dirtyRef.current = false;

    notesApi
      .get(meetingCode)
      .then((res) => {
        if (cancelled) return;
        setTitle(res.note?.title || '');
        setContent(res.note?.content || '');
        setLastSavedAt(res.note?.updatedAt || null);
        setSaveState(res.note ? 'saved' : 'idle');
      })
      .catch(() => {
        if (!cancelled) setSaveState('error');
      })
      .finally(() => {
        if (!cancelled) {
          hydratedRef.current = true;
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [meetingCode, user]);

  const persistNow = async (nextTitle, nextContent) => {
    if (!user || !meetingCode) return;
    setSaveState('saving');
    try {
      const res = await notesApi.save(meetingCode, { title: nextTitle, content: nextContent });
      dirtyRef.current = false;
      setSaveState('saved');
      setLastSavedAt(res.note?.updatedAt || new Date().toISOString());
    } catch (err) {
      setSaveState('error');
      toast.error(getApiErrorMessage(err, 'Could not save private note'));
    }
  };

  useEffect(() => {
    if (!hydratedRef.current || !dirtyRef.current) return undefined;
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      persistNow(title, content);
    }, 650);
    return () => clearTimeout(timerRef.current);
  }, [title, content, meetingCode]);

  const handleDelete = async () => {
    clearTimeout(timerRef.current);
    try {
      await notesApi.remove(meetingCode);
      dirtyRef.current = false;
      setTitle('');
      setContent('');
      setLastSavedAt(null);
      setSaveState('idle');
      setConfirmClear(false);
      toast.success('Private note deleted');
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  if (!user) {
    return (
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 text-center space-y-1.5">
        <Lock className="mx-auto h-4 w-4 text-[var(--text-muted)]" />
        <div className="text-xs font-medium">Sign in for personal notes</div>
        <p className="text-[11px] text-[var(--text-muted)]">
          Personal meeting notes are stored privately on your account across calls and history.
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <NotebookPen className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
          <span className="font-semibold text-[var(--text-primary)]">Personal notes</span>
          <Badge variant="default" className="text-[10px]">
            <Lock className="h-2.5 w-2.5" />
            Private to you
          </Badge>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
          {saveState === 'saving' && (
            <span className="inline-flex items-center gap-1 text-[var(--accent-primary)]">
              <Loader2 className="h-3 w-3 animate-spin" />
              Saving...
            </span>
          )}
          {saveState === 'saved' && (
            <span className="inline-flex items-center gap-1 text-[var(--success)]">
              <Check className="h-3 w-3" />
              Saved
              {lastSavedAt
                ? ` · ${new Date(lastSavedAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}`
                : ''}
            </span>
          )}
          {saveState === 'error' && <span className="text-[var(--danger)]">Save failed</span>}
        </div>
      </div>

      <p className="text-[11px] text-[var(--text-muted)]">
        Private scratchpad visible only to you — never posted to chat or shared with attendees.
      </p>

      {loading ? (
        <div className="py-8 text-center text-xs text-[var(--text-muted)]">Loading notes...</div>
      ) : (
        <>
          <Input
            value={title}
            onChange={(e) => {
              dirtyRef.current = true;
              setTitle(e.target.value);
            }}
            onBlur={() => dirtyRef.current && persistNow(title, content)}
            placeholder="Note title (optional)"
            className="h-8 text-xs"
          />

          <Textarea
            value={content}
            onChange={(e) => {
              dirtyRef.current = true;
              setContent(e.target.value);
            }}
            onBlur={() => dirtyRef.current && persistNow(title, content)}
            placeholder="Write key takeaways, follow-ups, or reminders for yourself..."
            className={compact ? 'flex-1 min-h-[210px] resize-none text-xs leading-relaxed' : 'min-h-[180px] text-sm leading-relaxed'}
          />

          <div className="flex items-center justify-between gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={saveState === 'saving'}
              onClick={() => persistNow(title, content)}
            >
              Save note
            </Button>

            {(title || content) && (
              confirmClear ? (
                <div className="flex items-center gap-1.5">
                  <Button type="button" size="sm" variant="outline" onClick={() => setConfirmClear(false)}>
                    Cancel
                  </Button>
                  <Button type="button" size="sm" variant="destructive" onClick={handleDelete}>
                    Confirm delete
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirmClear(true)}
                  className="text-[var(--danger)]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete note
                </Button>
              )
            )}
          </div>
        </>
      )}
    </div>
  );
}
