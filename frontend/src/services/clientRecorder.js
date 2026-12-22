import { RoomEvent, Track } from 'livekit-client';
import { filesApi, recordingsApi } from '@/api/endpoints';

const CHUNK_SIZE_BYTES = 4 * 1024 * 1024; // 4 MB aligned with Google Drive resumable upload multiples of 256 KB

const DEFAULT_BRANDING = {
  brandName: 'Meridian',
  tagline: 'Private Video Conferencing',
  accentColor: '#4F46E5',
  showIntro: true,
  introDurationSec: 3.5,
  showOutro: true,
  outroDurationSec: 2.5,
  showWatermark: true,
};

function parseJsonSafe(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function formatXhrFailure(xhr, fallbackPrefix = 'Google Drive upload failed') {
  const parsed = parseJsonSafe(xhr.responseText);
  const googleMsg = parsed?.error?.message || parsed?.error_description;
  return googleMsg ? `${fallbackPrefix}: ${googleMsg}` : `${fallbackPrefix} (HTTP ${xhr.status})`;
}

function uploadChunkWithXhr(uploadUrl, chunk, startByte, totalBytes, mimeType, onProgress) {
  return new Promise((resolve, reject) => {
    const endByte = startByte + chunk.size - 1;
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', mimeType);
    xhr.setRequestHeader('Content-Range', `bytes ${startByte}-${endByte}/${totalBytes}`);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) {
        const overall = Math.min(99, Math.round(((startByte + e.loaded) / totalBytes) * 100));
        onProgress(overall);
      }
    };

    xhr.onload = () => {
      if (xhr.status === 200 || xhr.status === 201) {
        const data = parseJsonSafe(xhr.responseText) || {};
        resolve({ done: true, status: xhr.status, data });
        return;
      }
      if (xhr.status === 308) {
        const range = xhr.getResponseHeader('Range');
        let nextOffset = startByte + chunk.size;
        if (range) {
          const match = range.match(/bytes=0-(\d+)/);
          if (match) nextOffset = Number(match[1]) + 1;
        }
        resolve({ done: false, status: 308, nextOffset });
        return;
      }
      reject(new Error(formatXhrFailure(xhr)));
    };

    xhr.onerror = () => reject(new Error('Network or CORS error while uploading to Google Drive'));
    xhr.send(chunk);
  });
}

function queryOrFinalizeResumableUpload(uploadUrl, totalBytes) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Range', `bytes */${totalBytes}`);
    xhr.onload = () => {
      if (xhr.status === 200 || xhr.status === 201) {
        const data = parseJsonSafe(xhr.responseText) || {};
        resolve({ done: true, status: xhr.status, data });
        return;
      }
      if (xhr.status === 308) {
        resolve({ done: false, status: 308, range: xhr.getResponseHeader('Range') || '' });
        return;
      }
      reject(new Error(formatXhrFailure(xhr, 'Google Drive upload finalization failed')));
    };
    xhr.onerror = () => reject(new Error('Network error while confirming Google Drive upload'));
    xhr.send();
  });
}

function drawMeridianMark(ctx, cx, cy, size, accentColor) {
  const r = size / 2;
  ctx.save();
  const grad = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  grad.addColorStop(0, accentColor || '#4F46E5');
  grad.addColorStop(1, '#2563EB');

  ctx.beginPath();
  ctx.roundRect(cx - r, cy - r, size, size, size * 0.24);
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = Math.max(2, size * 0.09);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.45, cy + r * 0.35);
  ctx.lineTo(cx - r * 0.45, cy - r * 0.35);
  ctx.lineTo(cx, cy + r * 0.05);
  ctx.lineTo(cx + r * 0.45, cy - r * 0.35);
  ctx.lineTo(cx + r * 0.45, cy + r * 0.35);
  ctx.stroke();
  ctx.restore();
}

export class ClientMeetingRecorder {
  constructor({
    meetingCode,
    recordingId,
    mode = 'video',
    destination = 'google_drive',
    recordingTitle = 'Meeting Recording',
    meetingTitle = 'Meridian Meeting',
    branding = null,
    room,
    onUploadProgress = null,
  }) {
    this.meetingCode = meetingCode;
    this.recordingId = recordingId;
    this.mode = mode;
    this.destination = destination;
    this.recordingTitle = recordingTitle;
    this.meetingTitle = meetingTitle || recordingTitle || 'Meridian Meeting';
    this.branding = { ...DEFAULT_BRANDING, ...(branding || {}) };
    this.room = room;
    this.onUploadProgress = onUploadProgress;
    this.chunks = [];
    this.mediaRecorder = null;
    this.audioCtx = null;
    this.audioDest = null;
    this.silenceNode = null;
    this.connectedAudioTrackIds = new Set();
    this.videoElements = new Map(); // key -> { videoEl, track, label, isScreen, isHost }
    this.roomCleanups = [];
    this.canvas = null;
    this.rafId = null;
    this.drawIntervalId = null;
    this.startedAt = 0;
    this.outroStartedAt = 0;
    this.phase = 'intro'; // 'intro' | 'meeting' | 'outro'
    this.formattedDate = new Date().toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }

  _connectAudioTrack(mediaTrack) {
    if (!mediaTrack || mediaTrack.readyState !== 'live' || !this.audioCtx || !this.audioDest) return;
    if (this.connectedAudioTrackIds.has(mediaTrack.id)) return;
    try {
      const src = this.audioCtx.createMediaStreamSource(new MediaStream([mediaTrack]));
      src.connect(this.audioDest);
      this.connectedAudioTrackIds.add(mediaTrack.id);
    } catch {
      // ignore unready/muted audio track
    }
  }

  _syncVideoTracks() {
    if (this.mode !== 'video' || !this.room) return;
    const desired = new Map();

    const addPub = (participant, pub, isSelf) => {
      const isScreen = pub?.source === Track.Source.ScreenShare;
      const isCam = pub?.source === Track.Source.Camera;
      if (!isScreen && !isCam) return;
      const track = pub?.videoTrack || pub?.track;
      const ms = track?.mediaStreamTrack;
      if (!track || !ms || ms.readyState !== 'live' || pub.isMuted) return;
      const key = `${participant.identity}:${pub.source}`;
      desired.set(key, {
        track,
        msTrackId: ms.id,
        label: isScreen
          ? `${participant.name || (isSelf ? 'You' : participant.identity)} (Screen)`
          : isSelf
            ? `${participant.name || 'Host'} (You)`
            : participant.name || participant.identity,
        isScreen,
        isSelf,
      });
    };

    const lp = this.room.localParticipant;
    if (lp) {
      lp.videoTrackPublications?.forEach((pub) => addPub(lp, pub, true));
    }
    this.room.remoteParticipants?.forEach((rp) => {
      rp.videoTrackPublications?.forEach((pub) => addPub(rp, pub, false));
    });

    // Remove stale tracks
    for (const [key, entry] of this.videoElements.entries()) {
      const next = desired.get(key);
      if (!next || next.msTrackId !== entry.msTrackId) {
        try {
          entry.track.detach(entry.videoEl);
        } catch {
          // ignore
        }
        entry.videoEl.srcObject = null;
        this.videoElements.delete(key);
      }
    }

    // Add new or replaced tracks
    for (const [key, item] of desired.entries()) {
      if (this.videoElements.has(key)) {
        this.videoElements.get(key).label = item.label;
        continue;
      }
      const el = document.createElement('video');
      el.muted = true;
      el.playsInline = true;
      el.autoplay = true;
      item.track.attach(el);
      el.play?.().catch(() => {});
      this.videoElements.set(key, {
        ...item,
        videoEl: el,
      });
    }
  }

  _syncAllRoomTracks() {
    if (!this.room) return;
    this.room.localParticipant?.audioTrackPublications?.forEach((pub) => {
      if (pub.track?.mediaStreamTrack) this._connectAudioTrack(pub.track.mediaStreamTrack);
    });
    this.room.remoteParticipants?.forEach((rp) => {
      rp.audioTrackPublications?.forEach((pub) => {
        if (pub.track?.mediaStreamTrack) this._connectAudioTrack(pub.track.mediaStreamTrack);
      });
    });
    this._syncVideoTracks();
  }

  _drawTile(ctx, entry, x, y, w, h) {
    const vid = entry.videoEl;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 14);
    ctx.clip();
    ctx.fillStyle = '#111827';
    ctx.fillRect(x, y, w, h);

    if (vid && vid.readyState >= 2 && vid.videoWidth > 0) {
      const scale = entry.isScreen
        ? Math.min(w / vid.videoWidth, h / vid.videoHeight)
        : Math.max(w / vid.videoWidth, h / vid.videoHeight);
      const dw = vid.videoWidth * scale;
      const dh = vid.videoHeight * scale;
      const dx = x + (w - dw) / 2;
      const dy = y + (h - dh) / 2;
      ctx.drawImage(vid, dx, dy, dw, dh);
    }

    // Nameplate in bottom-left safe corner
    ctx.font = '600 15px Inter, system-ui, sans-serif';
    const textW = Math.min(w - 28, ctx.measureText(entry.label).width + 20);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.62)';
    ctx.beginPath();
    ctx.roundRect(x + 10, y + h - 34, textW, 24, 8);
    ctx.fill();
    ctx.fillStyle = '#F8FAFC';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(entry.label, x + 20, y + h - 22, w - 36);
    ctx.restore();
  }

  _renderFrame(ctx) {
    const W = this.canvas.width;
    const H = this.canvas.height;
    const now = Date.now();
    const elapsedSec = (now - this.startedAt) / 1000;
    const introDur = this.branding.showIntro ? Number(this.branding.introDurationSec || 3.5) : 0;

    if (this.phase === 'intro' && elapsedSec >= introDur) {
      this.phase = 'meeting';
    }

    if (this.phase === 'intro') {
      const progress = Math.min(1, elapsedSec / Math.max(0.5, introDur));
      const fadeAlpha = progress < 0.2 ? progress / 0.2 : progress > 0.85 ? (1 - progress) / 0.15 : 1;

      const bg = ctx.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, '#090D16');
      bg.addColorStop(1, '#111827');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, fadeAlpha));
      drawMeridianMark(ctx, W / 2, H / 2 - 92, 76, this.branding.accentColor);

      ctx.fillStyle = '#E2E8F0';
      ctx.font = '700 22px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(this.branding.brandName || 'Meridian').toUpperCase(), W / 2, H / 2 - 20);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 40px Inter, system-ui, sans-serif';
      ctx.fillText(this.meetingTitle, W / 2, H / 2 + 34, W - 160);

      ctx.fillStyle = '#94A3B8';
      ctx.font = '500 18px Inter, system-ui, sans-serif';
      ctx.fillText(`${this.formattedDate} · ${this.branding.tagline}`, W / 2, H / 2 + 78, W - 160);
      ctx.restore();
      return;
    }

    if (this.phase === 'outro') {
      const outroDur = Number(this.branding.outroDurationSec || 2.5);
      const outElapsed = (now - this.outroStartedAt) / 1000;
      const alpha = Math.min(1, outElapsed / 0.45);

      const bg = ctx.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, '#090D16');
      bg.addColorStop(1, '#111827');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      ctx.save();
      ctx.globalAlpha = alpha;
      drawMeridianMark(ctx, W / 2, H / 2 - 64, 62, this.branding.accentColor);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 30px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`Recorded with ${this.branding.brandName || 'Meridian'}`, W / 2, H / 2 + 12);

      ctx.fillStyle = '#94A3B8';
      ctx.font = '500 18px Inter, system-ui, sans-serif';
      const totalMins = Math.floor(Math.max(1, (this.outroStartedAt - this.startedAt) / 1000) / 60);
      const totalSecs = Math.round(Math.max(1, (this.outroStartedAt - this.startedAt) / 1000)) % 60;
      ctx.fillText(
        `${this.meetingTitle} · ${totalMins}m ${String(totalSecs).padStart(2, '0')}s`,
        W / 2,
        H / 2 + 50,
        W - 160
      );
      if (outElapsed >= outroDur) {
        ctx.globalAlpha = 1;
      }
      ctx.restore();
      return;
    }

    // Active meeting composition
    ctx.fillStyle = '#0B1120';
    ctx.fillRect(0, 0, W, H);

    const entries = Array.from(this.videoElements.values()).filter(
      (e) => e.videoEl?.readyState >= 2 && e.videoEl?.videoWidth > 0
    );
    const screenEntries = entries.filter((e) => e.isScreen);
    const camEntries = entries.filter((e) => !e.isScreen);

    const pad = 16;
    const topSafe = this.branding.showWatermark ? 54 : 16;
    const stageH = H - topSafe - pad;

    if (entries.length === 0) {
      ctx.fillStyle = '#94A3B8';
      ctx.font = '600 24px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(this.meetingTitle, W / 2, H / 2 - 12);
      ctx.font = '400 16px Inter, system-ui, sans-serif';
      ctx.fillText('All cameras are currently off · Audio recording active', W / 2, H / 2 + 22);
    } else if (screenEntries.length > 0) {
      const stripW = camEntries.length > 0 ? 250 : 0;
      const gap = camEntries.length > 0 ? 12 : 0;
      const mainW = W - pad * 2 - stripW - gap;
      this._drawTile(ctx, screenEntries[0], pad, topSafe, mainW, stageH);

      if (camEntries.length > 0) {
        const visibleCams = camEntries.slice(0, 4);
        const camH = (stageH - gap * (visibleCams.length - 1)) / visibleCams.length;
        visibleCams.forEach((cam, idx) => {
          this._drawTile(
            ctx,
            cam,
            pad + mainW + gap,
            topSafe + idx * (camH + gap),
            stripW,
            camH
          );
        });
      }
    } else {
      const cols = Math.ceil(Math.sqrt(camEntries.length));
      const rows = Math.ceil(camEntries.length / cols);
      const gap = 12;
      const cellW = (W - pad * 2 - gap * (cols - 1)) / cols;
      const cellH = (stageH - gap * (rows - 1)) / rows;
      camEntries.forEach((entry, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        this._drawTile(
          ctx,
          entry,
          pad + col * (cellW + gap),
          topSafe + row * (cellH + gap),
          cellW,
          cellH
        );
      });
    }

    // Subtle safe-margin top-left branding badge (never covers tiles)
    if (this.branding.showWatermark) {
      ctx.save();
      drawMeridianMark(ctx, 30, 28, 22, this.branding.accentColor);
      ctx.fillStyle = '#F8FAFC';
      ctx.font = '600 14px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${this.branding.brandName || 'Meridian'} · ${this.meetingTitle}`, 48, 28, W - 200);
      ctx.restore();
    }
  }

  start() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.audioCtx = new AudioCtx();
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    this.audioDest = this.audioCtx.createMediaStreamDestination();

    try {
      const osc = this.audioCtx.createOscillator();
      const silentGain = this.audioCtx.createGain();
      silentGain.gain.value = 0;
      osc.connect(silentGain);
      silentGain.connect(this.audioDest);
      osc.start();
      this.silenceNode = osc;
    } catch {
      // ignore if oscillator cannot initialize
    }

    this._syncAllRoomTracks();

    if (this.room) {
      const onTrackSync = () => this._syncAllRoomTracks();
      const events = [
        RoomEvent.LocalTrackPublished,
        RoomEvent.LocalTrackUnpublished,
        RoomEvent.TrackSubscribed,
        RoomEvent.TrackUnsubscribed,
        RoomEvent.TrackMuted,
        RoomEvent.TrackUnmuted,
      ];
      events.forEach((ev) => {
        this.room.on(ev, onTrackSync);
        this.roomCleanups.push(() => this.room.off(ev, onTrackSync));
      });
    }

    const tracks = [...this.audioDest.stream.getAudioTracks()];

    if (this.mode === 'video') {
      this.canvas = document.createElement('canvas');
      this.canvas.width = 1280;
      this.canvas.height = 720;
      const ctx = this.canvas.getContext('2d');
      this.startedAt = Date.now();
      this.phase = this.branding.showIntro ? 'intro' : 'meeting';

      const drawLoop = () => {
        this._renderFrame(ctx);
        this.rafId = requestAnimationFrame(drawLoop);
      };
      drawLoop();
      this.drawIntervalId = setInterval(() => {
        if (document.hidden) this._renderFrame(ctx);
      }, 200);
      const videoStream = this.canvas.captureStream(24);
      tracks.push(...videoStream.getVideoTracks());
    } else {
      this.startedAt = Date.now();
    }

    const combined = new MediaStream(tracks);
    const mimeType =
      this.mode === 'audio_only'
        ? MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : 'audio/webm'
        : MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
          ? 'video/webm;codecs=vp8,opus'
          : MediaRecorder.isTypeSupported('video/webm')
            ? 'video/webm'
            : '';

    this.mediaRecorder = mimeType
      ? new MediaRecorder(combined, { mimeType, videoBitsPerSecond: 1_500_000 })
      : new MediaRecorder(combined);
    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };
    this.mediaRecorder.start(1000);
  }

  pause() {
    if (this.mediaRecorder?.state === 'recording') this.mediaRecorder.pause();
  }

  resume() {
    if (this.mediaRecorder?.state === 'paused') this.mediaRecorder.resume();
  }

  async stopAndUpload() {
    if (!this.mediaRecorder) return null;

    // Render Meridian-branded outro cleanly before stopping MediaRecorder
    if (
      this.mode === 'video' &&
      this.branding.showOutro &&
      this.mediaRecorder.state === 'recording'
    ) {
      this.phase = 'outro';
      this.outroStartedAt = Date.now();
      const outroMs = Math.max(1000, Math.round(Number(this.branding.outroDurationSec || 2.5) * 1000));
      await new Promise((r) => setTimeout(r, outroMs));
    }

    const blob = await new Promise((resolve) => {
      this.mediaRecorder.onstop = () => {
        resolve(new Blob(this.chunks, { type: this.mediaRecorder.mimeType || 'video/webm' }));
      };
      if (this.mediaRecorder.state !== 'inactive') {
        if (this.mediaRecorder.state === 'recording') {
          try {
            this.mediaRecorder.requestData();
          } catch {
            // ignore
          }
        }
        this.mediaRecorder.stop();
      } else {
        resolve(new Blob(this.chunks, { type: this.mediaRecorder.mimeType || 'video/webm' }));
      }
    });

    if (this.rafId) cancelAnimationFrame(this.rafId);
    if (this.drawIntervalId) clearInterval(this.drawIntervalId);
    this.roomCleanups.forEach((off) => off());
    this.roomCleanups = [];
    for (const entry of this.videoElements.values()) {
      try {
        entry.track.detach(entry.videoEl);
      } catch {
        // ignore
      }
      entry.videoEl.srcObject = null;
    }
    this.videoElements.clear();
    try {
      this.silenceNode?.stop();
    } catch {
      // ignore
    }
    if (this.audioCtx) this.audioCtx.close().catch(() => {});

    const durationSec = Math.max(1, Math.round((Date.now() - this.startedAt) / 1000));
    const cleanMime = blob.type.split(';')[0] || (this.mode === 'audio_only' ? 'audio/webm' : 'video/webm');
    const fileName = `${this.recordingTitle.replace(/[^a-zA-Z0-9._ -]+/g, '').trim() || `recording-${this.recordingId}`}.webm`;

    try {
      if (!blob || blob.size === 0) {
        throw new Error(
          'No media data was captured (0 bytes). Record for at least 1 second before stopping or check microphone/camera access.'
        );
      }

      if (this.destination === 'google_drive') {
        const session = await recordingsApi.createDriveUploadSession(
          this.meetingCode,
          this.recordingId,
          { fileName, mimeType: cleanMime, sizeBytes: blob.size }
        );

        let offset = 0;
        let uploadedMeta = null;
        let httpCompleted = false;
        while (offset < blob.size) {
          const end = Math.min(blob.size, offset + CHUNK_SIZE_BYTES);
          const slice = blob.slice(offset, end);

          let attempt = 0;
          let stepResult = null;
          while (attempt < 3) {
            try {
              stepResult = await uploadChunkWithXhr(
                session.uploadUrl,
                slice,
                offset,
                blob.size,
                cleanMime,
                this.onUploadProgress
              );
              break;
            } catch (chunkErr) {
              attempt += 1;
              if (attempt >= 3) throw chunkErr;
              await new Promise((r) => setTimeout(r, 1000 * attempt));
            }
          }

          if (stepResult?.done) {
            httpCompleted = true;
            uploadedMeta = stepResult.data;
            break;
          }
          offset = stepResult?.nextOffset ?? end;
        }

        if (!uploadedMeta?.id) {
          try {
            const finalized = await queryOrFinalizeResumableUpload(session.uploadUrl, blob.size);
            if (finalized?.done) {
              httpCompleted = true;
              uploadedMeta = finalized.data;
            }
          } catch {
            // Fall through to server-side lookup
          }
        }

        if (!uploadedMeta?.id && !httpCompleted) {
          throw new Error(
            `Google Drive upload incomplete after transferring ${offset}/${blob.size} bytes`
          );
        }
        this.onUploadProgress?.(100);

        return recordingsApi.clientComplete(this.meetingCode, {
          recordingId: this.recordingId,
          ...(uploadedMeta?.id ? { driveFileId: uploadedMeta.id } : { uploadedViaSession: true }),
          sizeBytes: blob.size,
          durationSec,
          format: 'webm',
        });
      }

      const sign = await filesApi.signUpload({
        meetingCode: this.meetingCode,
        purpose: 'recording',
        fileName,
        mimeType: cleanMime,
        sizeBytes: blob.size,
      });

      const form = new FormData();
      form.append('file', blob, fileName);
      form.append('api_key', sign.apiKey);
      form.append('timestamp', String(sign.timestamp));
      form.append('signature', sign.signature);
      form.append('folder', sign.folder);
      form.append('public_id', sign.publicId);
      form.append('type', sign.deliveryType);

      const uploadRes = await fetch(sign.uploadUrl, { method: 'POST', body: form });
      if (!uploadRes.ok) {
        throw new Error('Direct recording upload to application storage failed');
      }
      const uploaded = await uploadRes.json();
      this.onUploadProgress?.(100);

      return recordingsApi.clientComplete(this.meetingCode, {
        recordingId: this.recordingId,
        cloudinaryPublicId: uploaded.public_id,
        sizeBytes: blob.size,
        durationSec,
        format: uploaded.format || 'webm',
      });
    } catch (err) {
      await recordingsApi
        .clientUploadFailed(this.meetingCode, {
          recordingId: this.recordingId,
          errorMessage: err?.message || 'Recording upload failed',
          actionRequired: err?.response?.data?.error?.code === 'GOOGLE_DRIVE_REVOKED',
        })
        .catch(() => {});
      throw err;
    }
  }
}
