import React, { useState } from 'react';
import { Disc, Lock, MicOff, Pause, Play, Shield, Square } from 'lucide-react';
import { toast } from 'sonner';
import { meetingsApi, participantsApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/surfaces';

export function HostControlsPanel({
  meetingCode,
  meeting,
  recordingControls,
}) {
  const [passcodeDraft, setPasscodeDraft] = useState('');
  const [auditEvents, setAuditEvents] = useState(null);
  const [recMode, setRecMode] = useState('video');
  const [recAccess, setRecAccess] = useState('host_only');

  const patchControls = async (payload, message) => {
    try {
      await meetingsApi.updateControls(meetingCode, payload);
      if (message) toast.success(message);
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  const loadAudit = async () => {
    try {
      const res = await meetingsApi.audit(meetingCode);
      setAuditEvents(res.events || []);
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  return (
    <div className="space-y-5 overflow-y-auto pr-1 text-xs">
      {/* Security */}
      <section className="space-y-2.5">
        <div className="flex items-center gap-1.5 font-semibold text-sm">
          <Lock className="h-4 w-4 text-[var(--accent-primary)]" />
          Meeting Security
        </div>

        <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
          <div className="flex items-center justify-between">
            <div>
              <div className="font-medium">Lock meeting</div>
              <div className="text-[var(--text-muted)]">Blocks new participants from entering</div>
            </div>
            <Switch
              checked={Boolean(meeting?.isLocked)}
              onCheckedChange={(v) => patchControls({ isLocked: v }, v ? 'Meeting locked' : 'Meeting unlocked')}
            />
          </div>

          <div className="flex items-center justify-between">
            <div>
              <div className="font-medium">Waiting room</div>
              <div className="text-[var(--text-muted)]">Admit guests manually</div>
            </div>
            <Switch
              checked={Boolean(meeting?.waitingRoomEnabled)}
              onCheckedChange={(v) => patchControls({ waitingRoomEnabled: v })}
            />
          </div>

          <div className="flex items-center justify-between">
            <span>Allow join before host</span>
            <Switch
              checked={Boolean(meeting?.joinBeforeHost)}
              onCheckedChange={(v) => patchControls({ joinBeforeHost: v })}
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-[var(--text-secondary)]">
              Access policy
            </label>
            <select
              value={meeting?.accessPolicy || 'open'}
              onChange={(e) => patchControls({ accessPolicy: e.target.value })}
              className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2"
            >
              <option value="open">Anyone with link or code</option>
              <option value="authenticated_only">Signed-in Meridian accounts only</option>
              <option value="invite_only">Invited participants only</option>
            </select>
          </div>

          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between">
              <span className="font-medium">Passcode</span>
              {meeting?.hasPasscode && <Badge variant="accent">Active</Badge>}
            </div>
            <div className="flex gap-1.5">
              <Input
                type="password"
                placeholder={meeting?.hasPasscode ? 'Replace passcode...' : 'Set passcode...'}
                value={passcodeDraft}
                onChange={(e) => setPasscodeDraft(e.target.value)}
                className="h-8 text-xs flex-1"
              />
              <Button
                size="sm"
                className="h-8"
                onClick={async () => {
                  await patchControls({ passcode: passcodeDraft || null }, 'Passcode updated');
                  setPasscodeDraft('');
                }}
              >
                Save
              </Button>
              {meeting?.hasPasscode && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8"
                  onClick={() => patchControls({ passcode: null }, 'Passcode removed')}
                >
                  Clear
                </Button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Audio & Video */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-sm">Audio & Video Permissions</span>
          <Button
            size="sm"
            variant="secondary"
            className="h-7 text-[11px]"
            onClick={() =>
              participantsApi
                .muteAll(meetingCode, false)
                .then(() => toast.success('Muted all participants'))
            }
          >
            <MicOff className="h-3 w-3" />
            Mute all
          </Button>
        </div>

        <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
          <div className="flex items-center justify-between">
            <span>Mute participants on entry</span>
            <Switch
              checked={Boolean(meeting?.audioPolicy?.muteOnEntry)}
              onCheckedChange={(v) => patchControls({ audioPolicy: { muteOnEntry: v } })}
            />
          </div>
          <div className="flex items-center justify-between">
            <span>Allow participants to unmute</span>
            <Switch
              checked={Boolean(meeting?.audioPolicy?.allowSelfUnmute)}
              onCheckedChange={(v) => patchControls({ audioPolicy: { allowSelfUnmute: v } })}
            />
          </div>
          <div className="flex items-center justify-between">
            <span>Allow participant video</span>
            <Switch
              checked={Boolean(meeting?.videoPolicy?.allowVideo)}
              onCheckedChange={(v) => patchControls({ videoPolicy: { allowVideo: v } })}
            />
          </div>
        </div>
      </section>

      {/* Screen Sharing */}
      <section className="space-y-2">
        <div className="font-semibold text-sm">Screen Sharing</div>
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
          <select
            value={meeting?.screenSharePolicy?.mode || 'everyone'}
            onChange={(e) => patchControls({ screenSharePolicy: { mode: e.target.value } })}
            className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2"
          >
            <option value="everyone">Everyone can share</option>
            <option value="host_only">Host & co-hosts only</option>
            <option value="selected">Selected participants only</option>
            <option value="approval_required">Require host approval</option>
          </select>
        </div>
      </section>

      {/* Chat & Activities */}
      <section className="space-y-2">
        <div className="font-semibold text-sm">Chat & Activities</div>
        <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
          <div className="flex items-center justify-between">
            <span>Enable meeting chat</span>
            <Switch
              checked={Boolean(meeting?.chatPolicy?.enabled)}
              onCheckedChange={(v) => patchControls({ chatPolicy: { enabled: v } })}
            />
          </div>
          <div className="flex items-center justify-between">
            <span>Allow private DMs</span>
            <Switch
              checked={Boolean(meeting?.chatPolicy?.allowPrivate)}
              onCheckedChange={(v) => patchControls({ chatPolicy: { allowPrivate: v } })}
            />
          </div>
          <div className="flex items-center justify-between">
            <span>Allow file attachments</span>
            <Switch
              checked={Boolean(meeting?.chatPolicy?.allowAttachments)}
              onCheckedChange={(v) => patchControls({ chatPolicy: { allowAttachments: v } })}
            />
          </div>
          <div className="flex items-center justify-between">
            <span>Host announcements only</span>
            <Switch
              checked={Boolean(meeting?.chatPolicy?.announcementsOnly)}
              onCheckedChange={(v) => patchControls({ chatPolicy: { announcementsOnly: v } })}
            />
          </div>
          <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-2">
            <span>Reactions</span>
            <Switch
              checked={Boolean(meeting?.activitiesPolicy?.reactionsEnabled)}
              onCheckedChange={(v) => patchControls({ activitiesPolicy: { reactionsEnabled: v } })}
            />
          </div>
          <div className="flex items-center justify-between">
            <span>Raise hand</span>
            <Switch
              checked={Boolean(meeting?.activitiesPolicy?.raiseHandEnabled)}
              onCheckedChange={(v) => patchControls({ activitiesPolicy: { raiseHandEnabled: v } })}
            />
          </div>
          <div className="flex items-center justify-between">
            <span>Q&A moderation queue</span>
            <Switch
              checked={Boolean(meeting?.activitiesPolicy?.qaModerationEnabled)}
              onCheckedChange={(v) =>
                patchControls({ activitiesPolicy: { qaModerationEnabled: v } })
              }
            />
          </div>
          <div className="flex items-center justify-between">
            <span>Participants can draw on Whiteboard</span>
            <Switch
              checked={Boolean(meeting?.activitiesPolicy?.whiteboardAllowParticipants)}
              onCheckedChange={(v) =>
                patchControls({ activitiesPolicy: { whiteboardAllowParticipants: v } })
              }
            />
          </div>
        </div>
      </section>

      {/* Recording */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-sm flex items-center gap-1.5">
            <Disc className="h-4 w-4 text-[var(--danger)]" />
            Recording
          </span>
          <Badge variant={meeting?.recordingState === 'recording' ? 'danger' : 'default'}>
            {meeting?.recordingState || 'idle'}
          </Badge>
        </div>

        <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
          {meeting?.recordingState === 'idle' ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={recMode}
                  onChange={(e) => setRecMode(e.target.value)}
                  className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2"
                >
                  <option value="video">Video + Audio</option>
                  <option value="audio_only">Audio only</option>
                </select>
                <select
                  value={recAccess}
                  onChange={(e) => setRecAccess(e.target.value)}
                  className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2"
                >
                  <option value="host_only">Host only</option>
                  <option value="participants">Participants</option>
                  <option value="invited">Invited only</option>
                </select>
              </div>
              <Button
                size="sm"
                variant="destructive"
                className="w-full"
                onClick={() =>
                  recordingControls?.openStartDialog
                    ? recordingControls.openStartDialog()
                    : recordingControls?.start({ mode: recMode, accessPolicy: recAccess })
                }
              >
                <Disc className="h-3.5 w-3.5" />
                Start recording
              </Button>
            </>
          ) : (
            <div className="flex gap-2">
              {meeting?.recordingState === 'recording' && (
                <Button
                  size="sm"
                  variant="secondary"
                  className="flex-1"
                  onClick={() => recordingControls?.pause()}
                >
                  <Pause className="h-3.5 w-3.5" />
                  Pause
                </Button>
              )}
              {meeting?.recordingState === 'paused' && (
                <Button
                  size="sm"
                  variant="secondary"
                  className="flex-1"
                  onClick={() => recordingControls?.resume()}
                >
                  <Play className="h-3.5 w-3.5" />
                  Resume
                </Button>
              )}
              <Button
                size="sm"
                variant="destructive"
                className="flex-1"
                onClick={() => recordingControls?.stop()}
              >
                <Square className="h-3.5 w-3.5" />
                Stop recording
              </Button>
            </div>
          )}
        </div>
      </section>

      {/* Audit Log */}
      <section className="space-y-2 pb-4">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-sm flex items-center gap-1.5">
            <Shield className="h-4 w-4 text-[var(--text-secondary)]" />
            Moderation Audit
          </span>
          <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={loadAudit}>
            Load events
          </Button>
        </div>

        {auditEvents && (
          <div className="max-h-40 overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 space-y-1.5">
            {auditEvents.map((ev) => (
              <div key={ev._id} className="text-[11px] flex justify-between gap-2">
                <span className="truncate">
                  <strong>{ev.actorName}</strong> · {ev.action}
                </span>
                <span className="text-[var(--text-muted)] shrink-0">
                  {new Date(ev.createdAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
