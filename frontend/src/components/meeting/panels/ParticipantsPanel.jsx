import React, { useState } from 'react';
import {
  Check,
  Crown,
  Hand,
  Mic,
  MicOff,
  MoreVertical,
  Pin,
  PinOff,
  Search,
  Shield,
  Star,
  UserCheck,
  UserMinus,
  UserX,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { participantsApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { Badge } from '@/components/ui/surfaces';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/overlays';
import { getInitials } from '@/lib/utils';

export function ParticipantsPanel({
  meetingCode,
  participants,
  waitingRoom,
  selfIdentity,
  isModerator,
  isPrimaryHost,
  pinnedIdentity = '',
  spotlightIdentity = '',
  onTogglePin,
  onToggleSpotlight,
}) {
  const [search, setSearch] = useState('');
  const [restrictUnmuteOnMuteAll, setRestrictUnmuteOnMuteAll] = useState(false);

  const filtered = participants.filter((p) =>
    p.displayName.toLowerCase().includes(search.trim().toLowerCase())
  );

  const raisedHands = [...participants]
    .filter((p) => p.isHandRaised)
    .sort((a, b) => new Date(a.handRaisedAt || 0) - new Date(b.handRaisedAt || 0));

  const runAction = async (fn, successMsg) => {
    try {
      await fn();
      if (successMsg) toast.success(successMsg);
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  return (
    <div className="flex h-full flex-col gap-3">
      {/* Waiting Room Queue */}
      {isModerator && waitingRoom.length > 0 && (
        <div className="rounded-xl border border-[var(--accent-primary)]/30 bg-[var(--accent-soft)] p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--accent-primary)]">
              Waiting room ({waitingRoom.length})
            </span>
            <Button
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={() =>
                runAction(
                  () => participantsApi.admit(meetingCode, { admitAll: true }),
                  'Admitted all waiting guests'
                )
              }
            >
              Admit all
            </Button>
          </div>
          <div className="space-y-2 max-h-40 overflow-y-auto">
            {waitingRoom.map((w) => (
              <div
                key={w.participantIdentity}
                className="flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-surface)] px-2.5 py-2 text-xs"
              >
                <span className="font-medium truncate">{w.displayName}</span>
                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Admit"
                    onClick={() =>
                      runAction(() =>
                        participantsApi.admit(meetingCode, {
                          participantIdentity: w.participantIdentity,
                        })
                      )
                    }
                  >
                    <Check className="h-4 w-4 text-[var(--success)]" />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Reject"
                    onClick={() =>
                      runAction(() => participantsApi.reject(meetingCode, w.participantIdentity))
                    }
                  >
                    <X className="h-4 w-4 text-[var(--danger)]" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Raised Hand Queue */}
      {raisedHands.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-[var(--warning-soft)] p-3 space-y-1.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--warning)]">
            <Hand className="h-3.5 w-3.5" />
            Raised hands queue ({raisedHands.length})
          </div>
          <div className="flex flex-wrap gap-1.5">
            {raisedHands.map((p, idx) => (
              <Badge key={p.participantIdentity} variant="warning">
                {idx + 1}. {p.displayName}
              </Badge>
            ))}
          </div>
        </div>
      )}

      {/* Search & Host Mute All */}
      <div className="space-y-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search participants"
            className="h-9 pl-8 text-xs"
          />
        </div>

        {isModerator && (
          <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--bg-surface-subtle)] p-2.5">
            <label className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={restrictUnmuteOnMuteAll}
                onChange={(e) => setRestrictUnmuteOnMuteAll(e.target.checked)}
                className="rounded"
              />
              Lock unmute
            </label>
            <Button
              size="sm"
              variant="secondary"
              className="h-7 text-xs"
              onClick={() =>
                runAction(
                  () => participantsApi.muteAll(meetingCode, restrictUnmuteOnMuteAll),
                  'Muted all participants'
                )
              }
            >
              <MicOff className="h-3.5 w-3.5" />
              Mute all
            </Button>
          </div>
        )}
      </div>

      {/* Participant List */}
      <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
        {filtered.map((p) => {
          const isSelf = p.participantIdentity === selfIdentity;
          return (
            <div
              key={p.participantIdentity}
              className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 hover:bg-[var(--bg-surface-subtle)] transition-colors"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <UserAvatar
                  name={p.displayName}
                  avatarUrl={p.avatarUrl}
                  avatarColor={p.avatarColor}
                  size="sm"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-sm font-medium truncate">
                    <span className="truncate">
                      {p.displayName}
                      {isSelf ? ' (You)' : ''}
                    </span>
                    {p.role === 'host' && <Crown className="h-3.5 w-3.5 text-amber-500 shrink-0" />}
                    {p.role === 'cohost' && <Shield className="h-3.5 w-3.5 text-sky-500 shrink-0" />}
                    {spotlightIdentity === p.participantIdentity && (
                      <Badge variant="accent" className="text-[10px] px-1.5 py-0">Spotlight</Badge>
                    )}
                    {pinnedIdentity === p.participantIdentity && (
                      <Pin className="h-3 w-3 text-[var(--accent-primary)] shrink-0" title="Pinned for me" />
                    )}
                    {p.isObserver && (
                      <Badge variant="warning" className="text-[10px] px-1.5 py-0">Observer</Badge>
                    )}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] capitalize flex items-center gap-1.5">
                    <span>
                      {p.role === 'cohost' ? 'Co-host' : p.role}
                      {!p.canSpeak && ' · Speaking restricted'}
                    </span>
                    {(p.presenceState === 'reconnecting' || p.presenceState === 'disconnected') && (
                      <span className="inline-flex items-center rounded-full bg-[var(--warning-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--warning)] normal-case">
                        Reconnecting
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {p.isHandRaised && <Hand className="h-3.5 w-3.5 text-amber-500" />}
                {p.isMuted ? (
                  <MicOff className="h-3.5 w-3.5 text-[var(--danger)]" />
                ) : (
                  <Mic className="h-3.5 w-3.5 text-[var(--success)]" />
                )}
                {p.isCameraOff ? (
                  <VideoOff className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                ) : (
                  <Video className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                )}

                {onTogglePin && (
                  <button
                    type="button"
                    onClick={() => onTogglePin(p.participantIdentity)}
                    aria-label={pinnedIdentity === p.participantIdentity ? 'Unpin for me' : 'Pin for me'}
                    title={pinnedIdentity === p.participantIdentity ? 'Unpin for me' : 'Pin for me'}
                    className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {pinnedIdentity === p.participantIdentity ? (
                      <PinOff className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                    ) : (
                      <Pin className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}

                {isModerator && onToggleSpotlight && (
                  <button
                    type="button"
                    onClick={() => onToggleSpotlight(p.participantIdentity)}
                    aria-label={
                      spotlightIdentity === p.participantIdentity
                        ? 'Remove spotlight for all'
                        : 'Spotlight for everyone'
                    }
                    title={
                      spotlightIdentity === p.participantIdentity
                        ? 'Remove spotlight for all'
                        : 'Spotlight for everyone'
                    }
                    className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-violet-500 cursor-pointer"
                  >
                    <Star
                      className={`h-3.5 w-3.5 ${
                        spotlightIdentity === p.participantIdentity
                          ? 'fill-violet-500 text-violet-500'
                          : ''
                      }`}
                    />
                  </button>
                )}

                {isModerator && !isSelf && p.role !== 'host' && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" aria-label="Manage participant">
                        <MoreVertical className="h-3.5 w-3.5" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onClick={() =>
                          runAction(() => participantsApi.mute(meetingCode, p.participantIdentity))
                        }
                      >
                        <MicOff className="h-4 w-4" />
                        Mute mic
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() =>
                          runAction(() =>
                            participantsApi.updatePermissions(meetingCode, p.participantIdentity, {
                              canSpeak: !p.canSpeak,
                            })
                          )
                        }
                      >
                        <Mic className="h-4 w-4" />
                        {p.canSpeak ? 'Restrict speaking' : 'Allow to speak'}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() =>
                          runAction(() =>
                            participantsApi.updatePermissions(meetingCode, p.participantIdentity, {
                              canShareVideo: !p.canShareVideo,
                            })
                          )
                        }
                      >
                        <VideoOff className="h-4 w-4" />
                        {p.canShareVideo ? 'Disable camera' : 'Allow camera'}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() =>
                          runAction(() =>
                            participantsApi.updatePermissions(meetingCode, p.participantIdentity, {
                              canShareScreen: !p.canShareScreen,
                            })
                          )
                        }
                      >
                        <UserCheck className="h-4 w-4" />
                        {p.canShareScreen ? 'Disallow screen share' : 'Allow screen share'}
                      </DropdownMenuItem>

                      {isPrimaryHost && p.userId && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onClick={() =>
                              runAction(() =>
                                participantsApi.updateRole(
                                  meetingCode,
                                  p.participantIdentity,
                                  p.role === 'cohost' ? 'participant' : 'cohost'
                                )
                              )
                            }
                          >
                            <Shield className="h-4 w-4" />
                            {p.role === 'cohost' ? 'Demote co-host' : 'Promote to co-host'}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() =>
                              runAction(
                                () => participantsApi.transferHost(meetingCode, p.participantIdentity),
                                `Transferred host to ${p.displayName}`
                              )
                            }
                          >
                            <Crown className="h-4 w-4" />
                            Transfer host
                          </DropdownMenuItem>
                        </>
                      )}

                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="text-[var(--danger)]"
                        onClick={() =>
                          runAction(() =>
                            participantsApi.remove(meetingCode, p.participantIdentity, false)
                          )
                        }
                      >
                        <UserMinus className="h-4 w-4" />
                        Remove
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className="text-[var(--danger)]"
                        onClick={() =>
                          runAction(() =>
                            participantsApi.remove(meetingCode, p.participantIdentity, true)
                          )
                        }
                      >
                        <UserX className="h-4 w-4" />
                        Remove & block rejoin
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
