import { filesApi, recordingsApi } from '@/api/endpoints';

export class ClientMeetingRecorder {
  constructor({ meetingCode, recordingId, mode = 'video', room }) {
    this.meetingCode = meetingCode;
    this.recordingId = recordingId;
    this.mode = mode;
    this.room = room;
    this.chunks = [];
    this.mediaRecorder = null;
    this.audioCtx = null;
    this.canvas = null;
    this.rafId = null;
    this.startedAt = 0;
  }

  start() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.audioCtx = new AudioCtx();
    const dest = this.audioCtx.createMediaStreamDestination();

    // Mix all active local + remote audio tracks from LiveKit Room
    const attachAudioStream = (mediaTrack) => {
      if (!mediaTrack) return;
      try {
        const src = this.audioCtx.createMediaStreamSource(new MediaStream([mediaTrack]));
        src.connect(dest);
      } catch {
        // ignore muted/unready audio track
      }
    };

    this.room?.localParticipant?.audioTrackPublications?.forEach((pub) => {
      if (pub.track?.mediaStreamTrack) attachAudioStream(pub.track.mediaStreamTrack);
    });
    this.room?.remoteParticipants?.forEach((p) => {
      p.audioTrackPublications?.forEach((pub) => {
        if (pub.track?.mediaStreamTrack) attachAudioStream(pub.track.mediaStreamTrack);
      });
    });

    const tracks = [...dest.stream.getAudioTracks()];

    if (this.mode === 'video') {
      this.canvas = document.createElement('canvas');
      this.canvas.width = 1280;
      this.canvas.height = 720;
      const ctx = this.canvas.getContext('2d');

      const drawFrame = () => {
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

        const videos = Array.from(document.querySelectorAll('video[data-meridian-stage="true"]')).filter(
          (v) => v.readyState >= 2 && v.videoWidth > 0
        );

        if (videos.length === 0) {
          ctx.fillStyle = '#94A3B8';
          ctx.font = '600 26px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('Meridian Meeting Recording', 640, 360);
        } else {
          const cols = Math.ceil(Math.sqrt(videos.length));
          const rows = Math.ceil(videos.length / cols);
          const cellW = this.canvas.width / cols;
          const cellH = this.canvas.height / rows;
          videos.forEach((vid, i) => {
            const col = i % cols;
            const row = Math.floor(i / cols);
            const scale = Math.min(cellW / vid.videoWidth, cellH / vid.videoHeight);
            const dw = vid.videoWidth * scale;
            const dh = vid.videoHeight * scale;
            const dx = col * cellW + (cellW - dw) / 2;
            const dy = row * cellH + (cellH - dh) / 2;
            ctx.drawImage(vid, dx, dy, dw, dh);
          });
        }
        this.rafId = requestAnimationFrame(drawFrame);
      };
      drawFrame();
      const videoStream = this.canvas.captureStream(24);
      tracks.push(...videoStream.getVideoTracks());
    }

    const combined = new MediaStream(tracks);
    const mimeType =
      this.mode === 'audio_only'
        ? MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : 'audio/webm'
        : MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
          ? 'video/webm;codecs=vp8,opus'
          : 'video/webm';

    this.mediaRecorder = new MediaRecorder(combined, { mimeType, videoBitsPerSecond: 1_200_000 });
    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };
    this.startedAt = Date.now();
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

    const blob = await new Promise((resolve) => {
      this.mediaRecorder.onstop = () => {
        resolve(new Blob(this.chunks, { type: this.mediaRecorder.mimeType || 'video/webm' }));
      };
      if (this.mediaRecorder.state !== 'inactive') {
        this.mediaRecorder.stop();
      } else {
        resolve(new Blob(this.chunks, { type: 'video/webm' }));
      }
    });

    if (this.rafId) cancelAnimationFrame(this.rafId);
    if (this.audioCtx) this.audioCtx.close().catch(() => {});

    const durationSec = Math.max(1, Math.round((Date.now() - this.startedAt) / 1000));

    // Direct signed upload to Cloudinary (never sends large blob through Express!)
    const sign = await filesApi.signUpload({
      meetingCode: this.meetingCode,
      purpose: 'recording',
      fileName: `recording-${this.recordingId}.webm`,
      mimeType: blob.type.split(';')[0] || 'video/webm',
      sizeBytes: blob.size,
    });

    const form = new FormData();
    form.append('file', blob, `recording-${this.recordingId}.webm`);
    form.append('api_key', sign.apiKey);
    form.append('timestamp', String(sign.timestamp));
    form.append('signature', sign.signature);
    form.append('folder', sign.folder);
    form.append('public_id', sign.publicId);
    form.append('type', sign.deliveryType);

    const uploadRes = await fetch(sign.uploadUrl, { method: 'POST', body: form });
    if (!uploadRes.ok) {
      throw new Error('Direct recording upload to Cloudinary failed');
    }
    const uploaded = await uploadRes.json();

    return recordingsApi.clientComplete(this.meetingCode, {
      recordingId: this.recordingId,
      cloudinaryPublicId: uploaded.public_id,
      sizeBytes: blob.size,
      durationSec,
      format: uploaded.format || 'webm',
    });
  }
}
