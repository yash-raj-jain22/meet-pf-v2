import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDispatch, useSelector } from 'react-redux';
import {
  Captions,
  ChevronUp,
  Disc,
  Hand,
  Info,
  LayoutGrid,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  MonitorUp,
  MoreVertical,
  PhoneOff,
  PictureInPicture2,
  Settings,
  Shapes,
  Shield,
  Smile,
  Users,
  Video,
  VideoOff,
} from 'lucide-react';
import { setActivePanel, setLayout } from '@/store/meetingSlice';
import { updateMediaPrefs } from '@/store/mediaPrefsSlice';
import { usersApi } from '@/api/endpoints';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/overlays';
import { AudioSettingsPopover } from './AudioSettingsPopover';
import { HostControlsPopover } from './HostControlsPopover';
import { VideoQualityPopover } from './VideoQualityPopover';
import { CAPTION_LANGUAGES } from './LiveCaptionsBar';

const REACTION_CHOICES = ['👍', '❤️', '👏', '😂', '😮', '🎉'];

export function MeetingToolbar({
  room,
  meeting,
  self,
  localMediaTruth = null,
  mediaErrors = null,
  audioPlaybackBlocked = false,
  isModerator,
  isPrimaryHost = false,
  isPresenting,
  floatingScreenShare = false,
  showSelfPip = true,
  onToggleFloatingScreenShare,
  onToggleSelfPip,
  onToggleMic,
  onToggleCam,
  onToggleHand,
  onSendReaction,
  onToggleScreenShare,
  onToggleFullscreen,
  onTogglePip,
  onLeaveClick,
  onEndMeetingClick,
  recordingControls,
}) {
  const dispatch = useDispatch();
  const prefs = useSelector((s) => s.mediaPrefs);
  const { activePanel, unreadChatCount, participants, waitingRoom, layout } = useSelector(
    (s) => s.meeting
  );

  const [shareSystemAudio, setShareSystemAudio] = useState(true);
  const [presentOpen, setPresentOpen] = useState(false);
  const [hostControlsOpen, setHostControlsOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 640
  );

  useEffect(() => {
    const onResize = () => setIsMobileViewport(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!hostControlsOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setHostControlsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hostControlsOpen]);

  const isObserver = Boolean(self?.isObserver || self?.role === 'observer');
  const micMuted = isObserver ? true : localMediaTruth ? localMediaTruth.micMuted : (self?.isMuted ?? prefs.micMuted);
  const camOff = isObserver ? true : localMediaTruth ? localMediaTruth.camOff : (self?.isCameraOff ?? prefs.camOff);

  const toolBtnClass = (active, danger = false) =>
    cn(
      'flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-full border transition-all cursor-pointer focus-visible:outline-2',
      danger
        ? 'border-transparent bg-[var(--danger)] text-white hover:bg-[var(--danger-hover)]'
        : active
          ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-primary)]'
          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)]'
    );

  const panelBtnClass = (panelName) =>
    cn(
      'relative flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full transition-colors cursor-pointer',
      activePanel === panelName
        ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)] hover:text-[var(--text-primary)]'
    );

  return (
    <TooltipProvider delayDuration={300}>
      <footer className="z-30 flex h-[76px] max-w-full shrink-0 items-center justify-between gap-1.5 sm:gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-toolbar)] px-2.5 sm:px-5 backdrop-blur-md">
        {/* Left: Time / Quality quick badge on desktop */}
        <div className="hidden md:flex items-center gap-2 min-w-[140px]">
          <span className="text-xs font-medium text-[var(--text-secondary)]">
            {new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </span>
          {prefs.pushToTalk && micMuted && (
            <span className="rounded-full bg-[var(--bg-surface-subtle)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
              Hold Space to talk
            </span>
          )}
        </div>

        {/* Center: Primary Media & Interaction Controls */}
        <div className="flex flex-1 md:flex-none items-center justify-center gap-1.5 sm:gap-2.5">
          {/* Mic + Audio Settings Chevron */}
          <div className="flex items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 shadow-xs">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  disabled={isObserver}
                  onClick={onToggleMic}
                  aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
                  className={cn(
                    'flex h-10 w-10 items-center justify-center rounded-full transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed',
                    micMuted
                      ? 'bg-[var(--danger)] text-white hover:bg-[var(--danger-hover)]'
                      : 'hover:bg-[var(--bg-surface-subtle)]'
                  )}
                >
                  {micMuted ? <MicOff className="h-[18px] w-[18px]" /> : <Mic className="h-[18px] w-[18px]" />}
                </button>
              </TooltipTrigger>
              <TooltipContent>
                {isObserver ? 'Read-only Support Observer mode' : micMuted ? 'Turn on microphone' : 'Turn off microphone'}
              </TooltipContent>
            </Tooltip>

            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="Audio settings"
                  className="hidden sm:flex h-8 w-6 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)] cursor-pointer"
                >
                  <ChevronUp className="h-3.5 w-3.5" />
                </button>
              </PopoverTrigger>
              <PopoverContent side="top" align="center" className="w-80">
                <AudioSettingsPopover room={room} audioError={mediaErrors?.audio} />
              </PopoverContent>
            </Popover>
          </div>

          {/* Camera + Video Quality Chevron */}
          <div className="flex items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 shadow-xs">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  disabled={isObserver}
                  onClick={onToggleCam}
                  aria-label={camOff ? 'Turn camera on' : 'Turn camera off'}
                  className={cn(
                    'flex h-10 w-10 items-center justify-center rounded-full transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed',
                    camOff
                      ? 'bg-[var(--danger)] text-white hover:bg-[var(--danger-hover)]'
                      : 'hover:bg-[var(--bg-surface-subtle)]'
                  )}
                >
                  {camOff ? <VideoOff className="h-[18px] w-[18px]" /> : <Video className="h-[18px] w-[18px]" />}
                </button>
              </TooltipTrigger>
              <TooltipContent>
                {isObserver ? 'Read-only Support Observer mode' : camOff ? 'Turn on camera' : 'Turn off camera'}
              </TooltipContent>
            </Tooltip>

            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="Video and quality settings"
                  className="hidden sm:flex h-8 w-6 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)] cursor-pointer"
                >
                  <ChevronUp className="h-3.5 w-3.5" />
                </button>
              </PopoverTrigger>
              <PopoverContent side="top" align="center" className="w-88">
                <VideoQualityPopover room={room} videoError={mediaErrors?.video} />
              </PopoverContent>
            </Popover>
          </div>

          {/* Captions */}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Toggle live captions"
                onClick={() => dispatch(updateMediaPrefs({ captionsEnabled: !prefs.captionsEnabled }))}
                className={cn(toolBtnClass(prefs.captionsEnabled), 'hidden sm:flex')}
              >
                <Captions className="h-[18px] w-[18px]" />
              </button>
            </TooltipTrigger>
            <TooltipContent>Captions</TooltipContent>
          </Tooltip>

          {/* Reactions */}
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                disabled={isObserver}
                aria-label="Send reaction"
                className={cn(toolBtnClass(false), 'hidden sm:flex disabled:opacity-45 disabled:cursor-not-allowed')}
              >
                <Smile className="h-[18px] w-[18px]" />
              </button>
            </PopoverTrigger>
            <PopoverContent side="top" className="w-auto p-2">
              <div className="flex items-center gap-1.5">
                {REACTION_CHOICES.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => onSendReaction(emoji)}
                    className="flex h-10 w-10 items-center justify-center rounded-full text-xl hover:bg-[var(--bg-surface-subtle)] hover:scale-110 transition-transform cursor-pointer"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>

          {/* Raise Hand */}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                disabled={isObserver}
                aria-label="Raise hand"
                onClick={onToggleHand}
                className={cn(toolBtnClass(Boolean(self?.isHandRaised)), 'hidden sm:flex disabled:opacity-45 disabled:cursor-not-allowed')}
              >
                <Hand className="h-[18px] w-[18px]" />
              </button>
            </TooltipTrigger>
            <TooltipContent>
              {isObserver ? 'Read-only Support Observer mode' : self?.isHandRaised ? 'Lower hand' : 'Raise hand'}
            </TooltipContent>
          </Tooltip>

          {/* Present Now */}
          <Popover open={presentOpen} onOpenChange={(nextOpen) => !isObserver && setPresentOpen(nextOpen)}>
            <PopoverTrigger asChild>
              <button
                type="button"
                disabled={isObserver}
                aria-label="Present screen"
                className={cn(toolBtnClass(isPresenting), 'hidden sm:flex disabled:opacity-45 disabled:cursor-not-allowed')}
              >
                <MonitorUp className="h-[18px] w-[18px]" />
              </button>
            </PopoverTrigger>
            <PopoverContent side="top" className="w-72 space-y-3">
              <div className="text-sm font-semibold">
                {isPresenting ? 'Presentation active' : 'Present your screen'}
              </div>
              {!isPresenting ? (
                <>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Share your entire screen, an application window, or a browser tab.
                  </p>
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={shareSystemAudio}
                      onChange={(e) => setShareSystemAudio(e.target.checked)}
                    />
                    Include system / tab audio (where supported)
                  </label>
                  <div className="space-y-1">
                    <label className="text-[11px] text-[var(--text-secondary)]">
                      Screen share optimization
                    </label>
                    <select
                      value={prefs.screenShareContentHint || 'clarity'}
                      onChange={(e) =>
                        dispatch(updateMediaPrefs({ screenShareContentHint: e.target.value }))
                      }
                      className="h-8 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs"
                    >
                      <option value="clarity">Sharp text &amp; slides (15 fps)</option>
                      <option value="motion">Smooth video &amp; motion (30 fps)</option>
                      <option value="low_bandwidth">Low-bandwidth saver (720p · 12 fps)</option>
                    </select>
                  </div>
                  <Button
                    className="w-full"
                    size="sm"
                    onClick={() => {
                      setPresentOpen(false);
                      onToggleScreenShare(true, shareSystemAudio);
                    }}
                  >
                    Choose screen to share
                  </Button>
                </>
              ) : (
                <div className="space-y-2">
                  <Button
                    variant="secondary"
                    className="w-full"
                    size="sm"
                    onClick={() => {
                      setPresentOpen(false);
                      onToggleFloatingScreenShare?.(!floatingScreenShare);
                    }}
                  >
                    <Minimize2 className="h-3.5 w-3.5" />
                    {floatingScreenShare ? 'Expand shared screen' : 'Float screen preview'}
                  </Button>
                  <Button
                    variant="destructive"
                    className="w-full"
                    size="sm"
                    onClick={() => {
                      setPresentOpen(false);
                      onToggleScreenShare(false);
                    }}
                  >
                    Stop presenting
                  </Button>
                </div>
              )}
            </PopoverContent>
          </Popover>

          {/* More Meeting Options */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" aria-label="More options" className={toolBtnClass(false)}>
                <MoreVertical className="h-[18px] w-[18px]" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="center" className="w-64">
              <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Meeting Layout
              </div>
              {[
                { id: 'auto', label: 'Auto (Adaptive)' },
                { id: 'gallery', label: 'Gallery Grid' },
                { id: 'speaker', label: 'Speaker View' },
                { id: 'focus', label: 'Focus (Pinned)' },
                { id: 'sidebar', label: 'Sidebar Strip' },
                { id: 'presentation', label: 'Presentation' },
                { id: 'spotlight', label: 'Spotlight' },
                { id: 'compact', label: 'Compact View' },
              ].map((item) => (
                <DropdownMenuItem key={item.id} onClick={() => dispatch(setLayout(item.id))}>
                  <LayoutGrid className="h-4 w-4" />
                  <span className="flex-1">{item.label}</span>
                  {layout === item.id && <span className="text-[var(--accent-primary)] font-semibold">✓</span>}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />

              <div className="sm:hidden flex items-center justify-between gap-1 px-2 py-1.5">
                {REACTION_CHOICES.map((emoji) => (
                  <DropdownMenuItem
                    key={emoji}
                    onClick={() => onSendReaction(emoji)}
                    className="flex h-8 w-8 items-center justify-center p-0 text-base rounded-full"
                  >
                    {emoji}
                  </DropdownMenuItem>
                ))}
              </div>
              <DropdownMenuSeparator className="sm:hidden" />

              <DropdownMenuItem
                className="sm:hidden"
                onClick={onToggleHand}
              >
                <Hand className="h-4 w-4" />
                {self?.isHandRaised ? 'Lower hand' : 'Raise hand'}
              </DropdownMenuItem>

              <DropdownMenuItem
                className="sm:hidden"
                onClick={() =>
                  dispatch(updateMediaPrefs({ captionsEnabled: !prefs.captionsEnabled }))
                }
              >
                <Captions className="h-4 w-4" />
                {prefs.captionsEnabled ? 'Turn off captions' : 'Turn on captions'}
              </DropdownMenuItem>

              <DropdownMenuItem
                className="sm:hidden"
                onClick={() => onToggleScreenShare(!isPresenting, shareSystemAudio)}
              >
                <MonitorUp className="h-4 w-4" />
                {isPresenting ? 'Stop presenting' : 'Present screen'}
              </DropdownMenuItem>

              <DropdownMenuItem
                className="sm:hidden"
                onClick={() => dispatch(setActivePanel('activities'))}
              >
                <Shapes className="h-4 w-4" />
                Activities
              </DropdownMenuItem>

              <DropdownMenuItem
                className="md:hidden"
                onClick={() => dispatch(setActivePanel('info'))}
              >
                <Info className="h-4 w-4" />
                Meeting details & diagnostics
              </DropdownMenuItem>

              <DropdownMenuItem onClick={onToggleFullscreen}>
                <Maximize2 className="h-4 w-4" />
                Toggle fullscreen
              </DropdownMenuItem>

              {(Boolean(window.documentPictureInPicture) || document.pictureInPictureEnabled) && (
                <DropdownMenuItem onClick={onTogglePip}>
                  <PictureInPicture2 className="h-4 w-4" />
                  {window.documentPictureInPicture
                    ? 'Floating mini meeting window'
                    : 'Browser Picture-in-picture'}
                </DropdownMenuItem>
              )}

              <DropdownMenuItem
                onClick={() => {
                  const next = !(prefs.autoPipOnTabSwitch ?? true);
                  dispatch(updateMediaPrefs({ autoPipOnTabSwitch: next }));
                  usersApi.updatePreferences({ meeting: { autoMinimizeOnTabSwitch: next } }).catch(() => {});
                }}
              >
                <PictureInPicture2 className="h-4 w-4" />
                Auto-minimize on tab switch {(prefs.autoPipOnTabSwitch ?? true) ? '✓' : ''}
              </DropdownMenuItem>

              {participants.length >= 2 && onToggleSelfPip && (
                <DropdownMenuItem onClick={() => onToggleSelfPip(!showSelfPip)}>
                  <Video className="h-4 w-4" />
                  {showSelfPip ? 'Keep self-view in grid' : 'Float self-view window'}
                </DropdownMenuItem>
              )}

              {isModerator &&
                (isPrimaryHost || meeting?.recordingPolicy?.mode === 'host_and_cohosts') && (
                <>
                  <DropdownMenuSeparator />
                  {meeting?.recordingState === 'idle' ? (
                    <DropdownMenuItem
                      onClick={() =>
                        recordingControls?.openStartDialog
                          ? recordingControls.openStartDialog()
                          : recordingControls?.start({ mode: 'video', accessPolicy: 'host_only' })
                      }
                    >
                      <Disc className="h-4 w-4 text-[var(--danger)]" />
                      Start recording
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem onClick={() => recordingControls?.stop()}>
                      <Disc className="h-4 w-4 text-[var(--danger)]" />
                      Stop recording
                    </DropdownMenuItem>
                  )}
                </>
              )}

              <DropdownMenuSeparator />
              <div className="px-2.5 py-1.5 text-[11px] text-[var(--text-muted)]">
                Caption language:
                <select
                  value={prefs.captionLanguage}
                  onChange={(e) =>
                    dispatch(updateMediaPrefs({ captionLanguage: e.target.value }))
                  }
                  className="mt-1 h-7 w-full rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1.5 text-xs text-[var(--text-primary)]"
                >
                  {CAPTION_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </div>

              <DropdownMenuItem onClick={() => window.open('/settings', '_blank')}>
                <Settings className="h-4 w-4" />
                Personal settings
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Leave Call Pill */}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Leave meeting"
                onClick={onLeaveClick}
                className="ml-0.5 sm:ml-1 flex h-10 sm:h-11 items-center gap-2 rounded-full bg-[var(--danger)] px-3.5 sm:px-5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[var(--danger-hover)] cursor-pointer"
              >
                <PhoneOff className="h-[18px] w-[18px]" />
                <span className="hidden lg:inline">Leave</span>
              </button>
            </TooltipTrigger>
            <TooltipContent>Leave meeting</TooltipContent>
          </Tooltip>
        </div>

        {/* Right: Side Panel Toggles */}
        <div className="flex items-center gap-0.5 sm:gap-1 min-w-0">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Meeting details and transcript"
                onClick={() => dispatch(setActivePanel('info'))}
                className={cn(panelBtnClass('info'), 'hidden md:flex')}
              >
                <Info className="h-[18px] w-[18px]" />
              </button>
            </TooltipTrigger>
            <TooltipContent>Meeting details</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Participants"
                onClick={() => dispatch(setActivePanel('people'))}
                className={panelBtnClass('people')}
              >
                <Users className="h-[18px] w-[18px]" />
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--bg-surface-subtle)] px-1 text-[10px] font-semibold text-[var(--text-primary)]">
                  {participants.length}
                </span>
                {isModerator && waitingRoom.length > 0 && (
                  <span className="absolute bottom-0.5 right-0.5 h-2.5 w-2.5 rounded-full bg-[var(--accent-primary)] ring-2 ring-[var(--bg-surface)]" />
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent>Participants</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Meeting chat"
                onClick={() => dispatch(setActivePanel('chat'))}
                className={panelBtnClass('chat')}
              >
                <MessageSquare className="h-[18px] w-[18px]" />
                {unreadChatCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--accent-primary)] px-1 text-[10px] font-semibold text-white">
                    {unreadChatCount}
                  </span>
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent>Chat</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Activities"
                onClick={() => dispatch(setActivePanel('activities'))}
                className={cn(panelBtnClass('activities'), 'hidden sm:flex')}
              >
                <Shapes className="h-[18px] w-[18px]" />
              </button>
            </TooltipTrigger>
            <TooltipContent>Activities (Polls, Q&A, Whiteboard, Breakouts)</TooltipContent>
          </Tooltip>

          {isModerator && (
            isMobileViewport ? (
              <>
                <button
                  type="button"
                  aria-label="Host controls"
                  aria-expanded={hostControlsOpen}
                  onClick={() => setHostControlsOpen((v) => !v)}
                  className={cn(
                    'relative flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full transition-colors cursor-pointer',
                    hostControlsOpen
                      ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)] hover:text-[var(--text-primary)]'
                  )}
                >
                  <Shield className="h-[18px] w-[18px]" />
                  {waitingRoom.length > 0 && (
                    <span className="absolute bottom-0.5 right-0.5 h-2.5 w-2.5 rounded-full bg-[var(--accent-primary)] ring-2 ring-[var(--bg-surface)]" />
                  )}
                </button>
                {hostControlsOpen &&
                  typeof document !== 'undefined' &&
                  createPortal(
                    <div
                      className="fixed inset-0 z-50 flex flex-col justify-end bg-black/45 p-2"
                      onClick={() => setHostControlsOpen(false)}
                    >
                      <div
                        className="max-h-[82dvh] rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-lg)] overflow-hidden"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <HostControlsPopover
                          meetingCode={meeting?.meetingCode}
                          meeting={meeting}
                          participants={participants}
                          selfIdentity={self?.participantIdentity}
                          isPrimaryHost={isPrimaryHost}
                          recordingControls={recordingControls}
                          onEndMeetingClick={onEndMeetingClick}
                          onClose={() => setHostControlsOpen(false)}
                        />
                      </div>
                    </div>,
                    document.body
                  )}
              </>
            ) : (
              <Popover open={hostControlsOpen} onOpenChange={setHostControlsOpen}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        aria-label="Host controls"
                        aria-expanded={hostControlsOpen}
                        className={cn(
                          'relative flex h-10 w-10 items-center justify-center rounded-full transition-colors cursor-pointer',
                          hostControlsOpen
                            ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-subtle)] hover:text-[var(--text-primary)]'
                        )}
                      >
                        <Shield className="h-[18px] w-[18px]" />
                        {waitingRoom.length > 0 && (
                          <span className="absolute bottom-0.5 right-0.5 h-2.5 w-2.5 rounded-full bg-[var(--accent-primary)] ring-2 ring-[var(--bg-surface)]" />
                        )}
                      </button>
                    </PopoverTrigger>
                  </TooltipTrigger>
                  <TooltipContent>Host controls</TooltipContent>
                </Tooltip>
                <PopoverContent
                  side="top"
                  align="end"
                  className="w-[420px] max-w-[calc(100vw-24px)] p-0 overflow-hidden"
                >
                  <HostControlsPopover
                    meetingCode={meeting?.meetingCode}
                    meeting={meeting}
                    participants={participants}
                    selfIdentity={self?.participantIdentity}
                    isPrimaryHost={isPrimaryHost}
                    recordingControls={recordingControls}
                    onEndMeetingClick={onEndMeetingClick}
                    onClose={() => setHostControlsOpen(false)}
                  />
                </PopoverContent>
              </Popover>
            )
          )}
        </div>
      </footer>
    </TooltipProvider>
  );
}
