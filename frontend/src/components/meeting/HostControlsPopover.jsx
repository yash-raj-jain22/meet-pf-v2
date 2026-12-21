import React, { useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
  BarChart3,
  Check,
  Crown,
  Disc,
  HelpCircle,
  LayoutGrid,
  Lock,
  Mic,
  MicOff,
  Pause,
  PenTool,
  PhoneOff,
  Play,
  Shield,
  Sliders,
  Square,
  Users,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { meetingsApi, participantsApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { setActivePanel } from '@/store/meetingSlice';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/surfaces';

const SECTIONS = [
  { id: 'security', label: 'Security', icon: Lock },
  { id: 'permissions', label: 'Permissions', icon: Sliders },
  { id: 'management', label: 'Manage', icon: Shield },
  { id: 'activities', label: 'Activities', icon: LayoutGrid },
];

export function HostControlsPopover({
  meetingCode,
  meeting,
  participants = [],
  selfIdentity = '',
  isPrimaryHost = false,
  recordingControls,
  onEndMeetingClick,
  onClose,
}) {
  const dispatch = useDispatch();
  const waitingRoom = useSelector((s) => s.meeting.waitingRoom || []);
  const [section, setSection] = useState('security');
  const [passcodeDraft, setPasscodeDraft] = useState('');
  const [auditEvents, setAuditEvents] = useState(null);
  const [confirmEnd, setConfirmEnd] = useState(false);

  const patchControls = async (payload, message) => {
    try {
      await meetingsApi.updateControls(meetingCode, payload);
      if (message) toast.success(message);
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  const runParticipantAction = async (fn, message) => {
    try {
      await fn();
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

  const otherParticipants = participants.filter((p) => p.participantIdentity !== selfIdentity);

  return (
    <div className="flex flex-col max-h-[68vh] sm:max-h-[540px] w-full text-xs">
      {/* Compact Header */}
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3 shrink-0">
        <div className="flex items-center gap-2">
          <Shield className="h-4 w-4 text-[var(--accent-primary)]" />
          <span className="text-sm font-semibold">Host Controls</span>
          {waitingRoom.length > 0 && (
            <Badge variant="accent">{waitingRoom.length} waiting</Badge>
          )}
        </div>
        <button
          type="button"
          aria-label="Close host controls"
          onClick={onClose}
          className="rounded-full p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface-subtle)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Section Tabs */}
      <div className="grid grid-cols-4 gap-1 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/50 p-1.5 shrink-0">
        {SECTIONS.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`flex items-center justify-center gap-1 rounded-lg py-1.5 px-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span className="whitespace-nowrap">{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
        {section === 'security' && (
          <div className="space-y-2.5">
            <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium">Lock meeting</div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Prevent new arrivals from joining
                  </div>
                </div>
                <Switch
                  checked={Boolean(meeting?.isLocked)}
                  onCheckedChange={(v) =>
                    patchControls({ isLocked: v }, v ? 'Meeting locked' : 'Meeting unlocked')
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium">Waiting room</div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Admit guests manually
                  </div>
                </div>
                <Switch
                  checked={Boolean(meeting?.waitingRoomEnabled)}
                  onCheckedChange={(v) => patchControls({ waitingRoomEnabled: v })}
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <span>Allow joining before host</span>
                <Switch
                  checked={Boolean(meeting?.joinBeforeHost)}
                  onCheckedChange={(v) => patchControls({ joinBeforeHost: v })}
                />
              </div>

              <div className="space-y-1 pt-1">
                <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Guest & access policy
                </label>
                <select
                  value={meeting?.accessPolicy || 'open'}
                  onChange={(e) => patchControls({ accessPolicy: e.target.value })}
                  className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs"
                >
                  <option value="open">Allow guests with link or code</option>
                  <option value="authenticated_only">Signed-in users only (no guests)</option>
                  <option value="invite_only">Invited attendees only</option>
                </select>
              </div>

              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between">
                  <span className="font-medium">Meeting passcode</span>
                  {meeting?.hasPasscode && <Badge variant="accent">Active</Badge>}
                </div>
                <div className="flex gap-1.5">
                  <Input
                    type="password"
                    placeholder={meeting?.hasPasscode ? 'Update passcode...' : 'Set passcode...'}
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

            {waitingRoom.length > 0 && (
              <div className="rounded-xl border border-[var(--accent-primary)]/30 bg-[var(--accent-soft)]/50 p-2.5 flex items-center justify-between gap-2">
                <span>
                  <strong>{waitingRoom.length}</strong> guest(s) waiting for admission
                </span>
                <div className="flex gap-1.5">
                  <Button
                    size="sm"
                    className="h-7 text-[11px]"
                    onClick={() =>
                      runParticipantAction(
                        () => participantsApi.admit(meetingCode, { admitAll: true }),
                        'Admitted all waiting guests'
                      )
                    }
                  >
                    Admit all
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-[11px]"
                    onClick={() => {
                      dispatch(setActivePanel('people'));
                      onClose?.();
                    }}
                  >
                    Review
                  </Button>
                </div>
              </div>
            )}

            {otherParticipants.length > 0 && (
              <div className="space-y-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[11px] text-[var(--text-secondary)]">
                    Remove or block participants
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      dispatch(setActivePanel('people'));
                      onClose?.();
                    }}
                    className="text-[11px] text-[var(--accent-primary)] hover:underline cursor-pointer"
                  >
                    Full list
                  </button>
                </div>
                <div className="max-h-28 overflow-y-auto space-y-1">
                  {otherParticipants.slice(0, 6).map((p) => (
                    <div
                      key={p.participantIdentity}
                      className="flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-surface)] px-2 py-1"
                    >
                      <span className="truncate font-medium">{p.displayName}</span>
                      <div className="flex gap-1 shrink-0">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[11px]"
                          onClick={() =>
                            runParticipantAction(
                              () => participantsApi.remove(meetingCode, p.participantIdentity, false),
                              `Removed ${p.displayName}`
                            )
                          }
                        >
                          Remove
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[11px] text-[var(--danger)]"
                          onClick={() =>
                            runParticipantAction(
                              () => participantsApi.remove(meetingCode, p.participantIdentity, true),
                              `Removed & blocked ${p.displayName}`
                            )
                          }
                        >
                          Block
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {section === 'permissions' && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
              <span className="font-medium">Silence all attendees</span>
              <Button
                size="sm"
                variant="secondary"
                className="h-7 text-[11px]"
                onClick={() =>
                  runParticipantAction(
                    () => participantsApi.muteAll(meetingCode, false),
                    'Muted all participants'
                  )
                }
              >
                <MicOff className="h-3 w-3" />
                Mute all
              </Button>
            </div>

            <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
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
                <span>Allow participant cameras</span>
                <Switch
                  checked={Boolean(meeting?.videoPolicy?.allowVideo)}
                  onCheckedChange={(v) => patchControls({ videoPolicy: { allowVideo: v } })}
                />
              </div>

              <div className="space-y-1 pt-1 border-t border-[var(--border-subtle)]">
                <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Screen sharing permission
                </label>
                <select
                  value={meeting?.screenSharePolicy?.mode || 'everyone'}
                  onChange={(e) => patchControls({ screenSharePolicy: { mode: e.target.value } })}
                  className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs"
                >
                  <option value="everyone">Everyone can share</option>
                  <option value="host_only">Host & co-hosts only</option>
                  <option value="selected">Selected speakers only</option>
                  <option value="approval_required">Require host approval</option>
                </select>
              </div>
            </div>

            <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
              <div className="flex items-center justify-between">
                <span>Meeting chat</span>
                <Switch
                  checked={Boolean(meeting?.chatPolicy?.enabled)}
                  onCheckedChange={(v) => patchControls({ chatPolicy: { enabled: v } })}
                />
              </div>
              <div className="flex items-center justify-between">
                <span>Private DMs</span>
                <Switch
                  checked={Boolean(meeting?.chatPolicy?.allowPrivate)}
                  onCheckedChange={(v) => patchControls({ chatPolicy: { allowPrivate: v } })}
                />
              </div>
              <div className="flex items-center justify-between">
                <span>File attachments</span>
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
                <span>Emoji reactions</span>
                <Switch
                  checked={Boolean(meeting?.activitiesPolicy?.reactionsEnabled)}
                  onCheckedChange={(v) =>
                    patchControls({ activitiesPolicy: { reactionsEnabled: v } })
                  }
                />
              </div>
              <div className="flex items-center justify-between">
                <span>Raise hand</span>
                <Switch
                  checked={Boolean(meeting?.activitiesPolicy?.raiseHandEnabled)}
                  onCheckedChange={(v) =>
                    patchControls({ activitiesPolicy: { raiseHandEnabled: v } })
                  }
                />
              </div>
            </div>

            {otherParticipants.length > 0 && (
              <div className="space-y-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
                <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Per-participant A/V permissions
                </div>
                <div className="max-h-28 overflow-y-auto space-y-1">
                  {otherParticipants.map((p) => (
                    <div
                      key={p.participantIdentity}
                      className="flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-surface)] px-2 py-1"
                    >
                      <span className="truncate font-medium">{p.displayName}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          size="icon-sm"
                          variant={p.canSpeak ? 'ghost' : 'outline'}
                          title={p.canSpeak ? 'Restrict microphone' : 'Allow speaking'}
                          onClick={() =>
                            runParticipantAction(() =>
                              participantsApi.updatePermissions(
                                meetingCode,
                                p.participantIdentity,
                                { canSpeak: !p.canSpeak }
                              )
                            )
                          }
                        >
                          {p.canSpeak ? (
                            <Mic className="h-3.5 w-3.5 text-[var(--success)]" />
                          ) : (
                            <MicOff className="h-3.5 w-3.5 text-[var(--danger)]" />
                          )}
                        </Button>
                        <Button
                          size="icon-sm"
                          variant={p.canShareVideo ? 'ghost' : 'outline'}
                          title={p.canShareVideo ? 'Restrict camera' : 'Allow camera'}
                          onClick={() =>
                            runParticipantAction(() =>
                              participantsApi.updatePermissions(
                                meetingCode,
                                p.participantIdentity,
                                { canShareVideo: !p.canShareVideo }
                              )
                            )
                          }
                        >
                          {p.canShareVideo ? (
                            <Video className="h-3.5 w-3.5 text-[var(--success)]" />
                          ) : (
                            <VideoOff className="h-3.5 w-3.5 text-[var(--danger)]" />
                          )}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {section === 'management' && (
          <div className="space-y-2.5">
            {/* Recording Controls */}
            <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold flex items-center gap-1.5">
                  <Disc className="h-3.5 w-3.5 text-[var(--danger)]" />
                  Recording
                </span>
                <Badge variant={meeting?.recordingState === 'recording' ? 'danger' : 'default'}>
                  {meeting?.recordingState || 'idle'}
                </Badge>
              </div>
              {meeting?.recordingState === 'idle' ? (
                isPrimaryHost || meeting?.recordingPolicy?.mode === 'host_and_cohosts' ? (
                  <Button
                    size="sm"
                    variant="destructive"
                    className="w-full"
                    onClick={() => {
                      onClose?.();
                      recordingControls?.openStartDialog?.();
                    }}
                  >
                    <Disc className="h-3.5 w-3.5" />
                    Choose destination & record
                  </Button>
                ) : (
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Recording is currently restricted to the primary meeting host.
                  </div>
                )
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

              {isPrimaryHost && (
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)] text-[11px]">
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">
                      Allow co-hosts to start recording
                    </div>
                    <div className="text-[var(--text-muted)]">
                      Co-hosts save to their own Google Drive account when enabled
                    </div>
                  </div>
                  <Switch
                    checked={meeting?.recordingPolicy?.mode === 'host_and_cohosts'}
                    onCheckedChange={(v) =>
                      patchControls(
                        { recordingPolicy: { mode: v ? 'host_and_cohosts' : 'host_only' } },
                        v
                          ? 'Co-hosts may record to their own Drive'
                          : 'Restricted recording to primary host'
                      )
                    }
                  />
                </div>
              )}
            </div>

            {/* Co-Hosts & Host Transfer */}
            {isPrimaryHost && (
              <div className="space-y-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                <div className="font-semibold">Co-hosts & Host Transfer</div>
                {otherParticipants.filter((p) => p.userId).length === 0 ? (
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Signed-in participants can be promoted to co-host or assigned host once they join.
                  </p>
                ) : (
                  <div className="max-h-32 overflow-y-auto space-y-1.5">
                    {otherParticipants
                      .filter((p) => p.userId)
                      .map((p) => (
                        <div
                          key={p.participantIdentity}
                          className="flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-surface)] px-2.5 py-1.5"
                        >
                          <span className="truncate font-medium">{p.displayName}</span>
                          <div className="flex gap-1 shrink-0">
                            <Button
                              size="sm"
                              variant={p.role === 'cohost' ? 'secondary' : 'outline'}
                              className="h-6 px-2 text-[11px]"
                              onClick={() =>
                                runParticipantAction(
                                  () =>
                                    participantsApi.updateRole(
                                      meetingCode,
                                      p.participantIdentity,
                                      p.role === 'cohost' ? 'participant' : 'cohost'
                                    ),
                                  p.role === 'cohost'
                                    ? `Removed co-host from ${p.displayName}`
                                    : `${p.displayName} is now a co-host`
                                )
                              }
                            >
                              {p.role === 'cohost' && <Check className="h-3 w-3" />}
                              Co-host
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 px-2 text-[11px]"
                              onClick={() =>
                                runParticipantAction(
                                  () =>
                                    participantsApi.updateRole(
                                      meetingCode,
                                      p.participantIdentity,
                                      'host'
                                    ),
                                  `Transferred host to ${p.displayName}`
                                )
                              }
                            >
                              <Crown className="h-3 w-3 text-amber-500" />
                              Transfer
                            </Button>
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}

            {/* End Meeting for Everyone */}
            {onEndMeetingClick && (
              <div className="rounded-xl border border-[var(--danger)]/30 bg-[var(--danger-soft)]/50 p-3 space-y-2">
                {!confirmEnd ? (
                  <Button
                    size="sm"
                    variant="destructive"
                    className="w-full"
                    onClick={() => setConfirmEnd(true)}
                  >
                    <PhoneOff className="h-3.5 w-3.5" />
                    End meeting for everyone
                  </Button>
                ) : (
                  <div className="space-y-2">
                    <div className="text-[11px] font-medium text-[var(--danger)]">
                      Disconnect all participants and close this room now?
                    </div>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="flex-1 h-7"
                        onClick={() => setConfirmEnd(false)}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        className="flex-1 h-7"
                        onClick={() => {
                          onClose?.();
                          onEndMeetingClick();
                        }}
                      >
                        Confirm end
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Moderation Audit */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[var(--text-secondary)]">Moderation log</span>
                <Button size="sm" variant="ghost" className="h-6 text-[11px]" onClick={loadAudit}>
                  Load recent
                </Button>
              </div>
              {auditEvents && (
                <div className="max-h-28 overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 space-y-1">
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
            </div>
          </div>
        )}

        {section === 'activities' && (
          <div className="space-y-2.5">
            <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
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

            <div className="grid grid-cols-2 gap-2">
              {[
                { label: 'Polls', icon: BarChart3, panel: 'activities' },
                { label: 'Q&A Queue', icon: HelpCircle, panel: 'activities' },
                { label: 'Whiteboard', icon: PenTool, panel: 'activities' },
                { label: 'Breakout Rooms', icon: Users, panel: 'activities' },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <Button
                    key={item.label}
                    variant="secondary"
                    size="sm"
                    className="justify-start h-9"
                    onClick={() => {
                      dispatch(setActivePanel(item.panel));
                      onClose?.();
                    }}
                  >
                    <Icon className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                    {item.label}
                  </Button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
