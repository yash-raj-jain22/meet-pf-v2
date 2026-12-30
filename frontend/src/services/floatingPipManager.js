import { RoomEvent, Track } from 'livekit-client';
import { getInitials } from '@/lib/utils';
import { readLocalMediaTruth } from './mediaEngine';

const SPEAKER_HOLD_MS = 1600;

export function getPipCapabilities() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { documentPip: false, videoPip: false, mediaSessionAutoPip: false };
  }
  return {
    documentPip: Boolean(window.documentPictureInPicture?.requestWindow),
    videoPip: Boolean(document.pictureInPictureEnabled),
    mediaSessionAutoPip:
      typeof navigator !== 'undefined' &&
      'mediaSession' in navigator &&
      typeof navigator.mediaSession?.setActionHandler === 'function',
  };
}

function isLiveTrack(pub) {
  return Boolean(
    pub?.track &&
      !pub.isMuted &&
      pub.track.mediaStreamTrack?.readyState !== 'ended'
  );
}

/**
 * Resolves the optimal participant / screen track for Floating / Auto-PiP views.
 * Priority:
 *  1. Active Screen Share (unless caller toggled `preferSpeakerDuringShare`)
 *  2. User's pinned participant or host's spotlight participant (locked against speaker switching)
 *  3. Debounced Active Speaker (1.6s hold hysteresis to ignore brief noise spikes)
 *  4. Any active remote camera -> first remote -> local participant
 */
export function resolvePipTarget({
  room,
  meetingState,
  preferSpeakerDuringShare = false,
  speakerHysteresis = null,
}) {
  const participants = meetingState?.participants || [];
  const selfIdentity = meetingState?.self?.participantIdentity || '';
  const pinnedIdentity = meetingState?.pinnedIdentity || '';
  const spotlightIdentity = meetingState?.meeting?.spotlightIdentity || '';
  const activeSpeakerIdentity = meetingState?.activeSpeakerIdentity || '';
  const activeSharerId = meetingState?.meeting?.screenSharePolicy?.activeSharerIdentity || '';

  const lkParticipants = room
    ? [room.localParticipant, ...Array.from(room.remoteParticipants?.values?.() || [])].filter(Boolean)
    : [];
  const findLk = (identity) => lkParticipants.find((p) => p.identity === identity) || null;
  const findParticipantDoc = (identity) =>
    participants.find((p) => p.participantIdentity === identity) || null;

  // 1. Check active screen share
  let screenLk = null;
  let screenPub = null;
  for (const lk of lkParticipants) {
    const sp = lk.getTrackPublication(Track.Source.ScreenShare);
    if (isLiveTrack(sp)) {
      screenLk = lk;
      screenPub = sp;
      break;
    }
  }
  const hasScreenShare = Boolean(screenPub || activeSharerId);

  // Determine active speaker with hysteresis (unless pinned/spotlighted)
  const lockedIdentity = pinnedIdentity || spotlightIdentity;
  let chosenSpeakerId = lockedIdentity;
  if (!chosenSpeakerId) {
    const now = Date.now();
    const state = speakerHysteresis;
    const prevId = state?.currentIdentity || '';
    const prevExists = Boolean(prevId && findParticipantDoc(prevId));

    if (!activeSpeakerIdentity || activeSpeakerIdentity === selfIdentity) {
      chosenSpeakerId = prevExists ? prevId : '';
    } else if (!state) {
      chosenSpeakerId = activeSpeakerIdentity;
    } else if (!prevExists || activeSpeakerIdentity === prevId) {
      state.currentIdentity = activeSpeakerIdentity;
      if (!state.lastSwitchAt) state.lastSwitchAt = now;
      chosenSpeakerId = activeSpeakerIdentity;
    } else if (now - (state.lastSwitchAt || 0) >= SPEAKER_HOLD_MS) {
      state.currentIdentity = activeSpeakerIdentity;
      state.lastSwitchAt = now;
      chosenSpeakerId = activeSpeakerIdentity;
    } else {
      chosenSpeakerId = prevId;
    }
  }

  if (hasScreenShare && !preferSpeakerDuringShare) {
    const sharerId = screenLk?.identity || activeSharerId;
    const sharerDoc = findParticipantDoc(sharerId);
    const activeDoc = chosenSpeakerId ? findParticipantDoc(chosenSpeakerId) : null;
    const name = sharerDoc?.displayName || screenLk?.name || 'Presenter';
    return {
      mode: 'screen',
      identity: sharerId,
      displayName: `${name} (Screen)`,
      subtitle: activeDoc
        ? `Speaking: ${activeDoc.displayName}`
        : `${participants.length} in meeting`,
      initials: getInitials(name),
      avatarUrl: sharerDoc?.avatarUrl || '',
      avatarColor: sharerDoc?.avatarColor || '#4F46E5',
      videoTrack: screenPub?.track || null,
      isCameraOff: !screenPub?.track,
      isMuted: Boolean(sharerDoc?.isMuted),
      isSpeaking: false,
      isPinned: false,
      hasScreenShare: true,
    };
  }

  const preferredOrder = [
    chosenSpeakerId,
    participants.find((p) => p.participantIdentity !== selfIdentity && !p.isCameraOff)?.participantIdentity,
    participants.find((p) => p.participantIdentity !== selfIdentity)?.participantIdentity,
    selfIdentity,
  ].filter(Boolean);

  const chosenIdentity = preferredOrder.find((id) => findParticipantDoc(id) || findLk(id)) || '';
  const chosenDoc = findParticipantDoc(chosenIdentity) || meetingState?.self || null;
  const chosenLk = findLk(chosenIdentity);
  const camPub = chosenLk?.getTrackPublication(Track.Source.Camera);
  const liveCamTrack = isLiveTrack(camPub) ? camPub.track : null;
  const displayName = chosenDoc?.displayName || chosenLk?.name || 'Participant';

  return {
    mode: 'speaker',
    identity: chosenIdentity,
    displayName: chosenIdentity === selfIdentity ? `${displayName} (You)` : displayName,
    subtitle: lockedIdentity && chosenIdentity === lockedIdentity
      ? pinnedIdentity
        ? 'Pinned'
        : 'Spotlight'
      : chosenIdentity === activeSpeakerIdentity && !chosenDoc?.isMuted
        ? 'Speaking'
        : `${participants.length} in meeting`,
    initials: getInitials(displayName),
    avatarUrl: chosenDoc?.avatarUrl || '',
    avatarColor: chosenDoc?.avatarColor || '#4F46E5',
    videoTrack: liveCamTrack,
    isCameraOff: !liveCamTrack || Boolean(chosenDoc?.isCameraOff),
    isMuted: Boolean(chosenDoc?.isMuted),
    isSpeaking: Boolean(chosenIdentity && chosenIdentity === activeSpeakerIdentity && !chosenDoc?.isMuted),
    isPinned: Boolean(pinnedIdentity && chosenIdentity === pinnedIdentity),
    hasScreenShare,
  };
}

/**
 * Marks the optimal active-speaker/pinned stage <video> element with `autoPictureInPicture = true`
 * for native browser automatic Video PiP fallback when switching tabs.
 */
export function syncAutoPipVideoTarget(room, meetingState, enabled) {
  if (typeof document === 'undefined') return;
  const videos = Array.from(document.querySelectorAll('video[data-meridian-stage="true"]'));
  if (!videos.length) return;

  if (!enabled) {
    videos.forEach((v) => {
      try {
        v.autoPictureInPicture = false;
      } catch {
        // ignore
      }
    });
    return;
  }

  const target = resolvePipTarget({ room, meetingState });
  let best = null;
  if (target.identity) {
    best = videos.find(
      (v) =>
        v.dataset.participantIdentity === target.identity &&
        v.readyState >= 2 &&
        v.videoWidth > 0
    );
  }
  if (!best) {
    best = videos.find((v) => v.readyState >= 2 && v.videoWidth > 0) || videos[0];
  }

  videos.forEach((v) => {
    try {
      v.autoPictureInPicture = v === best;
    } catch {
      // ignore
    }
  });
}

export async function requestBestVideoPip({ room, meetingState }) {
  if (typeof document === 'undefined' || !document.pictureInPictureEnabled) {
    return { opened: false, reason: 'VIDEO_PIP_UNSUPPORTED' };
  }
  const target = resolvePipTarget({ room, meetingState });
  const videos = Array.from(document.querySelectorAll('video[data-meridian-stage="true"]'));
  const candidate =
    (target.identity &&
      videos.find(
        (v) =>
          v.dataset.participantIdentity === target.identity &&
          v.readyState >= 2 &&
          v.videoWidth > 0
      )) ||
    videos.find((v) => v.readyState >= 2 && v.videoWidth > 0) ||
    videos[0];

  if (!candidate) {
    return { opened: false, reason: 'NO_ACTIVE_VIDEO' };
  }

  if (document.pictureInPictureElement === candidate) {
    await document.exitPictureInPicture().catch(() => {});
    return { opened: false, exited: true };
  }
  await candidate.requestPictureInPicture();
  return { opened: true };
}

/**
 * Opens an always-on-top live-reactive Google Meet-style Document Picture-in-Picture window
 * that tracks active speakers, pinned participants, screen shares, and honest media control states.
 */
export async function openDocumentPipWindow({
  store,
  getRoom,
  onToggleMic,
  onToggleCam,
  onClosed,
}) {
  if (typeof window === 'undefined' || !window.documentPictureInPicture?.requestWindow) {
    throw new Error('DOCUMENT_PIP_UNSUPPORTED');
  }

  const pipWin = await window.documentPictureInPicture.requestWindow({
    width: 344,
    height: 256,
  });

  const doc = pipWin.document;
  const st0 = store.getState().meeting;
  doc.title = `Meridian · ${st0.meeting?.title || 'Meeting'}`;
  doc.body.style.cssText =
    'margin:0;background:#0b1120;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;display:flex;flex-direction:column;height:100vh;overflow:hidden;user-select:none;';

  const stage = doc.createElement('div');
  stage.style.cssText =
    'position:relative;flex:1;display:flex;align-items:center;justify-content:center;background:#111827;overflow:hidden;transition:box-shadow 150ms ease;';

  const vidEl = doc.createElement('video');
  vidEl.muted = true;
  vidEl.autoplay = true;
  vidEl.playsInline = true;
  vidEl.style.cssText = 'width:100%;height:100%;object-fit:contain;display:none;';
  stage.appendChild(vidEl);

  const avatarWrap = doc.createElement('div');
  avatarWrap.style.cssText =
    'display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:12px;text-align:center;';
  const avatarCircle = doc.createElement('div');
  avatarCircle.style.cssText =
    'width:64px;height:64px;border-radius:999px;display:flex;align-items:center;justify-content:center;font-size:20px;font-weight:700;color:#fff;overflow:hidden;box-shadow:0 4px 16px rgba(0,0,0,0.35);';
  const avatarStatus = doc.createElement('div');
  avatarStatus.style.cssText = 'font-size:12px;color:#cbd5e1;font-weight:500;';
  avatarWrap.appendChild(avatarCircle);
  avatarWrap.appendChild(avatarStatus);
  stage.appendChild(avatarWrap);

  const topPill = doc.createElement('div');
  topPill.style.cssText =
    'position:absolute;left:8px;top:8px;background:rgba(15,23,42,0.78);color:#e2e8f0;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:500;backdrop-filter:blur(4px);display:none;';
  stage.appendChild(topPill);

  const switchViewBtn = doc.createElement('button');
  switchViewBtn.style.cssText =
    'position:absolute;right:8px;top:8px;border:1px solid rgba(255,255,255,0.22);background:rgba(15,23,42,0.82);color:#fff;border-radius:999px;padding:3px 9px;font-size:10px;font-weight:600;cursor:pointer;display:none;';
  stage.appendChild(switchViewBtn);

  const nameBadge = doc.createElement('div');
  nameBadge.style.cssText =
    'position:absolute;left:8px;bottom:8px;background:rgba(0,0,0,0.72);padding:4px 10px;border-radius:999px;font-size:11px;font-weight:500;max-width:85%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
  stage.appendChild(nameBadge);

  const bar = doc.createElement('div');
  bar.style.cssText =
    'display:flex;align-items:center;justify-content:center;gap:8px;padding:8px 10px;background:#090d16;border-top:1px solid rgba(255,255,255,0.1);';

  const mkBtn = (label, onClick) => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText =
      'border:1px solid rgba(255,255,255,0.18);background:#1e293b;color:#fff;border-radius:999px;padding:5px 11px;font-size:11px;font-weight:600;cursor:pointer;';
    b.onclick = onClick;
    return b;
  };

  let preferSpeakerDuringShare = false;
  const speakerHysteresis = { currentIdentity: '', lastSwitchAt: 0 };
  let attachedTrack = null;
  let attachedTrackId = '';
  let closed = false;

  const micBtn = mkBtn('Mic', () => {
    onToggleMic?.();
  });
  const camBtn = mkBtn('Cam', () => {
    onToggleCam?.();
  });
  const backBtn = mkBtn('Return', () => {
    try {
      window.focus();
    } catch {
      // ignore
    }
    pipWin.close();
  });
  backBtn.style.background = '#4f46e5';
  backBtn.style.borderColor = '#6366f1';

  switchViewBtn.onclick = () => {
    preferSpeakerDuringShare = !preferSpeakerDuringShare;
    renderNow();
  };

  bar.appendChild(micBtn);
  bar.appendChild(camBtn);
  bar.appendChild(backBtn);
  doc.body.appendChild(stage);
  doc.body.appendChild(bar);

  const renderNow = () => {
    if (closed || pipWin.closed) return;
    const room = getRoom?.();
    const fullState = store.getState();
    const meetingState = fullState.meeting;
    const mediaPrefs = fullState.mediaPrefs;

    const target = resolvePipTarget({
      room,
      meetingState,
      preferSpeakerDuringShare,
      speakerHysteresis,
    });

    // Update video element attachment cleanly without recreating tracks
    const nextTrack = target.videoTrack;
    const nextTrackId = nextTrack?.mediaStreamTrack?.id || '';
    if (nextTrack && nextTrackId !== attachedTrackId) {
      if (attachedTrack) {
        try {
          attachedTrack.detach(vidEl);
        } catch {
          // ignore
        }
      }
      attachedTrack = nextTrack;
      attachedTrackId = nextTrackId;
      nextTrack.attach(vidEl);
      vidEl.play?.().catch(() => {});
    } else if (!nextTrack && attachedTrack) {
      try {
        attachedTrack.detach(vidEl);
      } catch {
        // ignore
      }
      attachedTrack = null;
      attachedTrackId = '';
      vidEl.srcObject = null;
    }

    if (nextTrack) {
      vidEl.style.display = 'block';
      vidEl.style.transform =
        target.identity === meetingState?.self?.participantIdentity &&
        target.mode === 'speaker' &&
        mediaPrefs?.mirrorVideo
          ? 'scaleX(-1)'
          : '';
      avatarWrap.style.display = 'none';
    } else {
      vidEl.style.display = 'none';
      avatarWrap.style.display = 'flex';
      avatarCircle.style.background = target.avatarColor || '#4F46E5';
      if (target.avatarUrl) {
        avatarCircle.innerHTML = `<img src="${target.avatarUrl.replace(/"/g, '&quot;')}" alt="" style="width:100%;height:100%;object-fit:cover;" />`;
      } else {
        avatarCircle.textContent = target.initials || '?';
      }
      avatarStatus.textContent = target.isCameraOff ? 'Camera off' : 'Connecting video...';
    }

    stage.style.boxShadow = target.isSpeaking
      ? 'inset 0 0 0 2px #6366f1'
      : 'none';

    nameBadge.textContent = `${target.isMuted ? '🔇 ' : ''}${target.displayName}`;

    if (target.subtitle) {
      topPill.textContent = target.subtitle;
      topPill.style.display = 'block';
    } else {
      topPill.style.display = 'none';
    }

    if (target.hasScreenShare) {
      switchViewBtn.style.display = 'inline-block';
      switchViewBtn.textContent = preferSpeakerDuringShare ? 'Show screen' : 'Show speaker';
    } else {
      switchViewBtn.style.display = 'none';
    }

    // Update honest local Mic/Cam controls
    const truth = room?.localParticipant ? readLocalMediaTruth(room) : null;
    const micMuted = truth ? truth.micMuted : Boolean(meetingState?.self?.isMuted);
    const camOff = truth ? truth.camOff : Boolean(meetingState?.self?.isCameraOff);
    const canSpeak = Boolean(meetingState?.isModerator || meetingState?.self?.canSpeak !== false);
    const canShareVideo = Boolean(
      meetingState?.isModerator || meetingState?.self?.canShareVideo !== false
    );

    micBtn.disabled = !canSpeak;
    micBtn.textContent = !canSpeak ? 'Mic locked' : micMuted ? 'Unmute' : 'Mute';
    micBtn.style.opacity = canSpeak ? '1' : '0.5';
    micBtn.style.background = micMuted ? '#991b1b' : '#1e293b';

    camBtn.disabled = !canShareVideo;
    camBtn.textContent = !canShareVideo ? 'Cam locked' : camOff ? 'Cam on' : 'Cam off';
    camBtn.style.opacity = canShareVideo ? '1' : '0.5';
    camBtn.style.background = camOff ? '#991b1b' : '#1e293b';
  };

  renderNow();

  const unsubscribeStore = store.subscribe(renderNow);
  const pollTimer = setInterval(renderNow, 900);

  const attachedRoom = getRoom?.();
  const roomEvents = [
    RoomEvent.ActiveSpeakersChanged,
    RoomEvent.TrackSubscribed,
    RoomEvent.TrackUnsubscribed,
    RoomEvent.TrackMuted,
    RoomEvent.TrackUnmuted,
    RoomEvent.LocalTrackPublished,
    RoomEvent.LocalTrackUnpublished,
    RoomEvent.ParticipantConnected,
    RoomEvent.ParticipantDisconnected,
  ];
  if (attachedRoom) {
    roomEvents.forEach((evt) => attachedRoom.on(evt, renderNow));
  }

  pipWin.addEventListener('pagehide', () => {
    closed = true;
    clearInterval(pollTimer);
    unsubscribeStore();
    if (attachedRoom) {
      roomEvents.forEach((evt) => attachedRoom.off(evt, renderNow));
    }
    if (attachedTrack) {
      try {
        attachedTrack.detach(vidEl);
      } catch {
        // ignore
      }
      attachedTrack = null;
    }
    onClosed?.(pipWin);
  });

  return pipWin;
}
