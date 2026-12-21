import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Ban,
  CheckCircle2,
  Crown,
  Disc,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  MonitorOff,
  Power,
  Shield,
  ShieldAlert,
  Sliders,
  Trash2,
  Unlock,
  UserCheck,
  UserX,
  Video,
  VideoOff,
  VolumeX,
} from 'lucide-react';
import { toast } from 'sonner';
import { ownerApi } from '@/api/endpoints';
import { getApiErrorMessage } from '@/api/client';

const TABS = [
  { id: 'participants', label: 'Participants', icon: UserCheck },
  { id: 'audio', label: 'Audio', icon: Mic },
  { id: 'video', label: 'Video', icon: Video },
  { id: 'screen_share', label: 'Screen Share', icon: MonitorOff },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'security', label: 'Security', icon: Lock },
  { id: 'recording', label: 'Recording', icon: Disc },
  { id: 'lifecycle', label: 'Lifecycle', icon: Power },
  { id: 'host_config', label: 'Host Config', icon: Sliders },
];

export function OwnerHostControlPanel({ meetingCode, ghostToken, onSelectMeetingCode }) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState('participants');
  const [reason, setReason] = useState('');
  const [confirmAction, setConfirmAction] = useState(null);
  const [newPasscode, setNewPasscode] = useState('');
  const [codeInput, setCodeInput] = useState(meetingCode || '');

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['owner-meeting-control', meetingCode],
    queryFn: () => ownerApi.meetingDetail(meetingCode, ghostToken),
    enabled: Boolean(meetingCode && ghostToken),
    refetchInterval: 6000,
  });

  const actionMutation = useMutation({
    mutationFn: ({ action, payload = {}, actionReason }) =>
      ownerApi.meetingAction(
        meetingCode,
        { action, payload, reason: actionReason || reason || `Owner host control: ${action}` },
        ghostToken
      ),
    onSuccess: (res) => {
      toast.success(`Executed: ${res.action.replace(/_/g, ' ')}`);
      setConfirmAction(null);
      setReason('');
      queryClient.invalidateQueries({ queryKey: ['owner-meeting-control', meetingCode] });
      queryClient.invalidateQueries({ queryKey: ['owner-radar-meetings'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const runAction = (action, payload = {}, { confirmTitle = '', destructive = false } = {}) => {
    if (confirmTitle) {
      setConfirmAction({ action, payload, confirmTitle, destructive });
      return;
    }
    actionMutation.mutate({ action, payload });
  };

  if (!meetingCode) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-8 text-center space-y-4">
        <Shield className="h-10 w-10 text-violet-400 mx-auto" />
        <div className="text-lg font-semibold text-white">Select or Enter a Meeting for Host Control Access</div>
        <p className="text-xs text-slate-400 max-w-md mx-auto">
          Pick any live meeting from Live Meeting Radar or enter a meeting code below to exercise full host-equivalent controls while preserving original host attribution.
        </p>
        <div className="flex justify-center gap-2 max-w-sm mx-auto">
          <input
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value)}
            placeholder="e.g. abc-1234-xyz"
            className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white placeholder:text-slate-500"
          />
          <button
            type="button"
            onClick={() => codeInput.trim() && onSelectMeetingCode?.(codeInput.trim())}
            className="rounded-xl bg-violet-600 hover:bg-violet-500 px-4 py-2 text-sm font-medium text-white cursor-pointer"
          >
            Load
          </button>
        </div>
      </div>
    );
  }

  if (isLoading || !data) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-8 text-sm text-slate-400">
        Loading authoritative host controls for {meetingCode}...
      </div>
    );
  }

  const { meeting, participants = [], recordings = [], moderationMessages = [], activeIntervention } = data;
  const admitted = participants.filter((p) => p.status === 'admitted');
  const waiting = participants.filter((p) => p.status === 'waiting');
  const blocked = participants.filter((p) => p.status === 'blocked' || p.status === 'removed');

  return (
    <div className="space-y-4">
      {/* Authority Header */}
      <div className="rounded-2xl border border-violet-500/30 bg-gradient-to-r from-[#111528] via-[#0E1320] to-[#0D111A] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-violet-500/20 border border-violet-500/40 px-2.5 py-0.5 text-[11px] font-semibold text-violet-300">
                OWNER HOST CONTROL ACCESS
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase ${
                  meeting.status === 'live'
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                    : meeting.status === 'suspended'
                      ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                      : 'bg-slate-800 text-slate-300'
                }`}
              >
                {meeting.status}
              </span>
              {activeIntervention && (
                <span className="rounded-full bg-amber-500/20 border border-amber-500/30 px-2.5 py-0.5 text-[11px] font-medium text-amber-300">
                  Intervention Active ({activeIntervention.actionsCount} actions)
                </span>
              )}
            </div>
            <h2 className="text-lg font-semibold text-white">{meeting.title}</h2>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-400">
              <span>
                Code: <code className="text-blue-300 font-mono">{meeting.meetingCode}</code>
              </span>
              <span>Original Host: {meeting.originalHostName}</span>
              <span>Current Host: {meeting.currentHostName} ({meeting.currentHostEmail})</span>
              <span>Participants: {admitted.length} active · {waiting.length} waiting</span>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {!activeIntervention ? (
              <button
                type="button"
                onClick={() => runAction('start_intervention', { interventionType: 'host_control_access' })}
                className="rounded-xl bg-blue-600 hover:bg-blue-500 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
              >
                Start Intervention Log
              </button>
            ) : (
              <button
                type="button"
                onClick={() => runAction('end_intervention')}
                className="rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
              >
                Close Intervention Log
              </button>
            )}
            <button
              type="button"
              onClick={() => refetch()}
              className="rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 px-3 py-1.5 text-xs text-slate-300 cursor-pointer"
            >
              Refresh State
            </button>
          </div>
        </div>
      </div>

      {/* Confirm Dialog Bar */}
      {confirmAction && (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-950/30 p-4 space-y-3">
          <div className="text-sm font-semibold text-rose-200 flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-rose-400" />
            Confirm action: {confirmAction.confirmTitle}
          </div>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Mandatory audit reason..."
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
          />
          <div className="flex gap-2 justify-end">
            <button
              type="button"
              onClick={() => setConfirmAction(null)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={actionMutation.isPending}
              onClick={() =>
                actionMutation.mutate({
                  action: confirmAction.action,
                  payload: confirmAction.payload,
                  actionReason: reason || confirmAction.confirmTitle,
                })
              }
              className="rounded-lg bg-rose-600 hover:bg-rose-500 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
            >
              Confirm & Execute
            </button>
          </div>
        </div>
      )}

      {/* 9-Tab Navigation */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-800 bg-[#0B0E16] p-1.5">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-violet-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/70'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* 1. PARTICIPANTS */}
      {tab === 'participants' && (
        <div className="space-y-4">
          {waiting.length > 0 && (
            <div className="rounded-2xl border border-amber-500/30 bg-[#0D111A] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold text-amber-300 uppercase">
                  Waiting Room Queue ({waiting.length})
                </div>
                <button
                  type="button"
                  onClick={() => runAction('admit_all')}
                  className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1 text-xs font-medium text-white cursor-pointer"
                >
                  Admit All
                </button>
              </div>
              <div className="divide-y divide-slate-800/70 text-xs">
                {waiting.map((w) => (
                  <div key={w._id} className="flex items-center justify-between py-2">
                    <div>
                      <span className="font-medium text-white">{w.displayName}</span>{' '}
                      <span className="text-slate-500 font-mono">({w.participantIdentity})</span>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          runAction('admit_participant', { targetIdentity: w.participantIdentity })
                        }
                        className="rounded-md bg-emerald-600/80 hover:bg-emerald-500 px-2.5 py-1 text-white cursor-pointer"
                      >
                        Admit
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          runAction('reject_participant', { targetIdentity: w.participantIdentity })
                        }
                        className="rounded-md bg-rose-600/80 hover:bg-rose-500 px-2.5 py-1 text-white cursor-pointer"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-2xl border border-slate-800 bg-[#0D111A] overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-300">
                Active &amp; Admitted Participants ({admitted.length})
              </span>
            </div>
            <div className="divide-y divide-slate-800/70">
              {admitted.length === 0 ? (
                <div className="p-6 text-xs text-slate-500 text-center">
                  No admitted participants currently in this room.
                </div>
              ) : (
                admitted.map((p) => (
                  <div key={p._id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-white">{p.displayName}</span>
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 uppercase">
                          {p.role}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {p.participantIdentity}
                        </span>
                        {p.presenceState && (
                          <span className="text-[11px] text-emerald-400">· {p.presenceState}</span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2 text-[11px] text-slate-400">
                        <span>Mic: {p.isMuted ? 'Muted' : 'Live'} (allow: {p.canSpeak ? 'Yes' : 'No'})</span>
                        <span>· Cam: {p.canShareVideo ? 'Allowed' : 'Restricted'}</span>
                        <span>· Share: {p.canShareScreen ? 'Allowed' : 'Restricted'}</span>
                        <span>· Chat: {p.canChat !== false ? 'Allowed' : 'Blocked'}</span>
                        <span>· Net: {p.connectionQuality || 'unknown'}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => runAction('mute_participant', { targetIdentity: p.participantIdentity })}
                        className="rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-slate-200 cursor-pointer"
                      >
                        Mute
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          runAction('set_participant_permissions', {
                            targetIdentity: p.participantIdentity,
                            canSpeak: !p.canSpeak,
                          })
                        }
                        className="rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-slate-200 cursor-pointer"
                      >
                        {p.canSpeak ? 'Restrict Mic' : 'Allow Mic'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          runAction(
                            p.canShareVideo ? 'disable_participant_video' : 'restore_participant_video',
                            { targetIdentity: p.participantIdentity }
                          )
                        }
                        className="rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-slate-200 cursor-pointer"
                      >
                        {p.canShareVideo ? 'Disable Cam' : 'Allow Cam'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          runAction('set_participant_permissions', {
                            targetIdentity: p.participantIdentity,
                            canChat: p.canChat === false,
                          })
                        }
                        className="rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-slate-200 cursor-pointer"
                      >
                        {p.canChat === false ? 'Allow Chat' : 'Mute Chat'}
                      </button>
                      {p.role !== 'host' && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              runAction(
                                'remove_participant',
                                { targetIdentity: p.participantIdentity },
                                { confirmTitle: `Remove ${p.displayName}`, destructive: true }
                              )
                            }
                            className="rounded-lg bg-amber-600/80 hover:bg-amber-500 px-2.5 py-1 text-white cursor-pointer"
                          >
                            Remove
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              runAction(
                                'block_participant',
                                { targetIdentity: p.participantIdentity },
                                { confirmTitle: `Block ${p.displayName} from rejoining`, destructive: true }
                              )
                            }
                            className="rounded-lg bg-rose-600 hover:bg-rose-500 px-2.5 py-1 text-white cursor-pointer"
                          >
                            Block Rejoin
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {blocked.length > 0 && (
            <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-4 space-y-2">
              <div className="text-xs font-semibold text-rose-300">Removed / Blocked Participants ({blocked.length})</div>
              <div className="divide-y divide-slate-800/70 text-xs">
                {blocked.map((b) => (
                  <div key={b._id} className="flex items-center justify-between py-2">
                    <span className="text-slate-300">
                      {b.displayName} <span className="text-slate-500 font-mono">({b.status})</span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        runAction('restore_participant_access', { targetIdentity: b.participantIdentity })
                      }
                      className="rounded-lg bg-emerald-600/80 hover:bg-emerald-500 px-2.5 py-1 text-white cursor-pointer"
                    >
                      Restore Access
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. AUDIO CONTROLS */}
      {tab === 'audio' && (
        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-5 space-y-4 text-xs">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => runAction('mute_all', { restrictUnmute: false })}
              className="rounded-xl bg-amber-600 hover:bg-amber-500 px-4 py-2 font-medium text-white cursor-pointer flex items-center gap-1.5"
            >
              <VolumeX className="h-4 w-4" /> Mute All Participants
            </button>
            <button
              type="button"
              onClick={() =>
                runAction(
                  'mute_all',
                  { restrictUnmute: true },
                  { confirmTitle: 'Mute all and lock participant unmuting' }
                )
              }
              className="rounded-xl bg-rose-600 hover:bg-rose-500 px-4 py-2 font-medium text-white cursor-pointer flex items-center gap-1.5"
            >
              <MicOff className="h-4 w-4" /> Mute All &amp; Lock Unmute
            </button>
            <button
              type="button"
              onClick={() =>
                runAction('update_audio_policy', {
                  audioPolicy: { allowSelfUnmute: !meeting.audioPolicy?.allowSelfUnmute },
                })
              }
              className="rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 px-4 py-2 text-slate-200 cursor-pointer"
            >
              Self-Unmute: {meeting.audioPolicy?.allowSelfUnmute !== false ? 'Allowed (Disable)' : 'Locked (Restore)'}
            </button>
            <button
              type="button"
              onClick={() =>
                runAction('update_audio_policy', {
                  audioPolicy: { muteOnEntry: !meeting.audioPolicy?.muteOnEntry },
                })
              }
              className="rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 px-4 py-2 text-slate-200 cursor-pointer"
            >
              Mute on Entry: {meeting.audioPolicy?.muteOnEntry ? 'ON' : 'OFF'}
            </button>
          </div>
          <div className="divide-y divide-slate-800/70">
            {admitted.map((p) => (
              <div key={p._id} className="flex items-center justify-between py-2.5">
                <span className="text-slate-200">
                  {p.displayName} — {p.isMuted ? 'Muted' : 'Unmuted'} · {p.canSpeak ? 'Can Unmute' : 'Audio Locked'}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => runAction('mute_participant', { targetIdentity: p.participantIdentity })}
                    className="rounded-lg bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-slate-200 cursor-pointer"
                  >
                    Force Mute
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      runAction('request_participant_unmute', { targetIdentity: p.participantIdentity })
                    }
                    className="rounded-lg bg-blue-600/80 hover:bg-blue-500 px-2.5 py-1 text-white cursor-pointer"
                  >
                    Request Unmute
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. VIDEO CONTROLS */}
      {tab === 'video' && (
        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-5 space-y-4 text-xs">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                runAction('update_video_policy', {
                  videoPolicy: { allowVideo: !meeting.videoPolicy?.allowVideo },
                })
              }
              className="rounded-xl bg-violet-600 hover:bg-violet-500 px-4 py-2 font-medium text-white cursor-pointer"
            >
              Meeting-Wide Video: {meeting.videoPolicy?.allowVideo !== false ? 'Allowed (Disable All)' : 'Disabled (Restore)'}
            </button>
            <button
              type="button"
              onClick={() =>
                runAction('update_video_policy', {
                  videoPolicy: { defaultVideoOn: !meeting.videoPolicy?.defaultVideoOn },
                })
              }
              className="rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 px-4 py-2 text-slate-200 cursor-pointer"
            >
              Join With Camera On: {meeting.videoPolicy?.defaultVideoOn !== false ? 'ON' : 'OFF'}
            </button>
          </div>
          <div className="divide-y divide-slate-800/70">
            {admitted.map((p) => (
              <div key={p._id} className="flex items-center justify-between py-2.5">
                <span className="text-slate-200">
                  {p.displayName} — Camera {p.isCameraOff ? 'Off' : 'On'} ({p.canShareVideo ? 'Permitted' : 'Blocked'})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    runAction(
                      p.canShareVideo ? 'disable_participant_video' : 'restore_participant_video',
                      { targetIdentity: p.participantIdentity }
                    )
                  }
                  className="rounded-lg bg-slate-800 hover:bg-slate-700 px-3 py-1 text-slate-200 cursor-pointer"
                >
                  {p.canShareVideo ? 'Disable Video' : 'Restore Video'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. SCREEN SHARE */}
      {tab === 'screen_share' && (
        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-semibold text-white">
                Active Sharer: {meeting.screenSharePolicy?.activeSharerIdentity || 'None'}
              </div>
              <div className="text-slate-400">
                Policy Mode: <span className="text-blue-300">{meeting.screenSharePolicy?.mode}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => runAction('stop_active_screen_share')}
              className="rounded-xl bg-rose-600 hover:bg-rose-500 px-4 py-2 font-medium text-white cursor-pointer"
            >
              Stop Active Screen Share
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {['everyone', 'host_only', 'approval_required'].map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() =>
                  runAction('update_screen_share_policy', { screenSharePolicy: { mode } })
                }
                className={`rounded-xl px-3.5 py-2 font-medium cursor-pointer border ${
                  meeting.screenSharePolicy?.mode === mode
                    ? 'border-violet-500 bg-violet-600/20 text-violet-200'
                    : 'border-slate-700 bg-slate-900 text-slate-400'
                }`}
              >
                {mode.replace(/_/g, ' ')}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 5. CHAT */}
      {tab === 'chat' && (
        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-5 space-y-4 text-xs">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                runAction('update_chat_policy', { chatPolicy: { enabled: !meeting.chatPolicy?.enabled } })
              }
              className="rounded-xl bg-violet-600 hover:bg-violet-500 px-3.5 py-2 font-medium text-white cursor-pointer"
            >
              Meeting Chat: {meeting.chatPolicy?.enabled !== false ? 'Enabled (Disable)' : 'Disabled (Enable)'}
            </button>
            <button
              type="button"
              onClick={() =>
                runAction('update_chat_policy', {
                  chatPolicy: { announcementsOnly: !meeting.chatPolicy?.announcementsOnly },
                })
              }
              className="rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-slate-200 cursor-pointer"
            >
              Announcements Only: {meeting.chatPolicy?.announcementsOnly ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              onClick={() =>
                runAction('update_chat_policy', {
                  chatPolicy: { allowPrivate: !meeting.chatPolicy?.allowPrivate },
                })
              }
              className="rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-slate-200 cursor-pointer"
            >
              Private DMs: {meeting.chatPolicy?.allowPrivate !== false ? 'Allowed' : 'Blocked'}
            </button>
          </div>
          {!activeIntervention ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-slate-400">
              Start an explicit audited Intervention above if you need to inspect or delete reported public chat messages. Total messages: {data.chatCount}.
            </div>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {moderationMessages.length === 0 ? (
                <div className="text-slate-500">No public messages to moderate.</div>
              ) : (
                moderationMessages.map((m) => (
                  <div key={m._id} className="flex items-start justify-between gap-3 rounded-xl bg-slate-900/80 p-3 border border-slate-800">
                    <div>
                      <span className="font-semibold text-blue-300">{m.senderName}:</span>{' '}
                      <span className="text-slate-200">{m.content}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        runAction(
                          'delete_chat_message',
                          { messageId: m._id },
                          { confirmTitle: 'Delete inappropriate chat message', destructive: true }
                        )
                      }
                      className="text-rose-400 hover:text-rose-300 shrink-0 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {/* 6. SECURITY */}
      {tab === 'security' && (
        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-5 space-y-4 text-xs">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => runAction(meeting.isLocked ? 'unlock_meeting' : 'lock_meeting')}
              className={`rounded-xl px-4 py-2 font-medium text-white cursor-pointer flex items-center gap-1.5 ${
                meeting.isLocked ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-rose-600 hover:bg-rose-500'
              }`}
            >
              {meeting.isLocked ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
              {meeting.isLocked ? 'Unlock Meeting' : 'Lock Meeting'}
            </button>
            <button
              type="button"
              onClick={() =>
                runAction('update_security_controls', {
                  waitingRoomEnabled: !meeting.waitingRoomEnabled,
                })
              }
              className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-slate-200 cursor-pointer"
            >
              Waiting Room: {meeting.waitingRoomEnabled ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              onClick={() =>
                runAction(meeting.publicLinkDisabled ? 'enable_public_link' : 'disable_public_link')
              }
              className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-slate-200 cursor-pointer"
            >
              Public Link: {meeting.publicLinkDisabled ? 'Disabled' : 'Active'}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-slate-400">Access Policy:</span>
            {['open', 'authenticated_only', 'invite_only'].map((ap) => (
              <button
                key={ap}
                type="button"
                onClick={() => runAction('update_security_controls', { accessPolicy: ap })}
                className={`rounded-lg px-3 py-1.5 border cursor-pointer ${
                  meeting.accessPolicy === ap
                    ? 'border-blue-500 bg-blue-600/20 text-blue-200'
                    : 'border-slate-700 bg-slate-900 text-slate-400'
                }`}
              >
                {ap.replace(/_/g, ' ')}
              </button>
            ))}
          </div>
          <div className="flex gap-2 max-w-sm">
            <input
              value={newPasscode}
              onChange={(e) => setNewPasscode(e.target.value)}
              placeholder="Set or change passcode..."
              className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
            />
            <button
              type="button"
              onClick={() => {
                runAction('update_security_controls', { passcode: newPasscode });
                setNewPasscode('');
              }}
              className="rounded-xl bg-blue-600 hover:bg-blue-500 px-3.5 py-2 font-medium text-white cursor-pointer"
            >
              Apply
            </button>
          </div>
        </div>
      )}

      {/* 7. RECORDING */}
      {tab === 'recording' && (
        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-semibold text-white">Recording State: {meeting.recordingState}</div>
              <div className="text-slate-400">
                Policy: {meeting.recordingPolicy?.mode || 'host_only'} (private cloud Drive files are not accessible from Owner controls)
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                runAction('stop_recording', {}, { confirmTitle: 'Force-stop active recording', destructive: true })
              }
              className="rounded-xl bg-rose-600 hover:bg-rose-500 px-4 py-2 font-medium text-white cursor-pointer"
            >
              Stop Active Recording
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {['host_only', 'host_and_cohosts', 'disabled'].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => runAction('update_recording_policy', { recordingPolicy: { mode: m } })}
                className={`rounded-lg px-3 py-1.5 border cursor-pointer ${
                  (meeting.recordingPolicy?.mode || 'host_only') === m
                    ? 'border-violet-500 bg-violet-600/20 text-violet-200'
                    : 'border-slate-700 bg-slate-900 text-slate-400'
                }`}
              >
                {m.replace(/_/g, ' ')}
              </button>
            ))}
          </div>
          {recordings.length > 0 && (
            <div className="divide-y divide-slate-800/70">
              {recordings.map((r) => (
                <div key={r._id} className="py-2 flex justify-between text-slate-300">
                  <span>{r.title} ({r.mode})</span>
                  <span className="font-mono text-slate-400">
                    {r.status} · {r.destination || 'unset'} ({r.uploadStatus || 'pending'})
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 8. LIFECYCLE */}
      {tab === 'lifecycle' && (
        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-5 space-y-4 text-xs">
          <div className="flex flex-wrap gap-2">
            {meeting.status === 'suspended' ? (
              <button
                type="button"
                onClick={() => runAction('resume_meeting')}
                className="rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 py-2 font-medium text-white cursor-pointer"
              >
                Resume Meeting
              </button>
            ) : (
              <button
                type="button"
                onClick={() =>
                  runAction(
                    'suspend_meeting',
                    {},
                    { confirmTitle: `Suspend meeting ${meeting.meetingCode}`, destructive: true }
                  )
                }
                className="rounded-xl bg-amber-600 hover:bg-amber-500 px-4 py-2 font-medium text-white cursor-pointer"
              >
                Suspend Meeting
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                runAction(
                  'terminate_meeting',
                  {},
                  { confirmTitle: `Terminate meeting ${meeting.meetingCode} for everyone`, destructive: true }
                )
              }
              className="rounded-xl bg-rose-600 hover:bg-rose-500 px-4 py-2 font-medium text-white cursor-pointer"
            >
              Terminate Meeting For Everyone
            </button>
          </div>
          <div className="space-y-2 border-t border-slate-800 pt-3">
            <div className="font-semibold text-slate-300">
              Authorized Host Transfer (Original Host stays recorded as {meeting.originalHostName})
            </div>
            <div className="flex flex-wrap gap-2">
              {admitted
                .filter((p) => p.userId && String(p.userId) !== String(meeting.hostId))
                .map((p) => (
                  <button
                    key={p._id}
                    type="button"
                    onClick={() =>
                      runAction(
                        'transfer_host',
                        { targetIdentity: p.participantIdentity },
                        { confirmTitle: `Transfer Host role to ${p.displayName}` }
                      )
                    }
                    className="rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-slate-200 cursor-pointer flex items-center gap-1"
                  >
                    <Crown className="h-3.5 w-3.5 text-amber-400" />
                    Transfer to {p.displayName}
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* 9. HOST CONFIGURATION */}
      {tab === 'host_config' && (
        <div className="rounded-2xl border border-slate-800 bg-[#0D111A] p-5 space-y-3 text-xs">
          <div className="font-semibold text-white">Live Meeting Policy Snapshot</div>
          <pre className="rounded-xl bg-slate-950 border border-slate-800 p-3 text-[11px] text-slate-300 overflow-x-auto">
            {JSON.stringify(
              {
                accessPolicy: meeting.accessPolicy,
                waitingRoomEnabled: meeting.waitingRoomEnabled,
                joinBeforeHost: meeting.joinBeforeHost,
                isLocked: meeting.isLocked,
                publicLinkDisabled: meeting.publicLinkDisabled,
                audioPolicy: meeting.audioPolicy,
                videoPolicy: meeting.videoPolicy,
                screenSharePolicy: meeting.screenSharePolicy,
                chatPolicy: meeting.chatPolicy,
                recordingPolicy: meeting.recordingPolicy,
              },
              null,
              2
            )}
          </pre>
        </div>
      )}
    </div>
  );
}
