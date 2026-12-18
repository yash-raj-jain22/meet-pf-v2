import { filesApi, recordingsApi } from '@/api/endpoints';

const CHUNK_SIZE_BYTES = 4 * 1024 * 1024; // 4 MB aligned with Google Drive resumable upload multiples of 256 KB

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
        try {
          resolve({ done: true, data: JSON.parse(xhr.responseText || '{}') });
        } catch {
          reject(new Error('Invalid response from Google Drive upload'));
        }
        return;
      }
      if (xhr.status === 308) {
        const range = xhr.getResponseHeader('Range');
        let nextOffset = startByte + chunk.size;
        if (range) {
          const match = range.match(/bytes=0-(\d+)/);
          if (match) nextOffset = Number(match[1]) + 1;
        }
        resolve({ done: false, nextOffset });
        return;
      }
      reject(new Error(`Google Drive upload failed (HTTP ${xhr.status})`));
    };

    xhr.onerror = () => reject(new Error('Network error while uploading to Google Drive'));
    xhr.send(chunk);
  });
}

export class ClientMeetingRecorder {
  constructor({
    meetingCode,
    recordingId,
    mode = 'video',
    destination = 'google_drive',
    recordingTitle = 'Meeting Recording',
    room,
    onUploadProgress = null,
  }) {
    this.meetingCode = meetingCode;
    this.recordingId = recordingId;
    this.mode = mode;
    this.destination = destination;
    this.recordingTitle = recordingTitle;
    this.room = room;
    this.onUploadProgress = onUploadProgress;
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
    const cleanMime = blob.type.split(';')[0] || (this.mode === 'audio_only' ? 'audio/webm' : 'video/webm');
    const fileName = `${this.recordingTitle.replace(/[^a-zA-Z0-9._ -]+/g, '').trim() || `recording-${this.recordingId}`}.webm`;

    try {
      if (this.destination === 'google_drive') {
        const session = await recordingsApi.createDriveUploadSession(
          this.meetingCode,
          this.recordingId,
          { fileName, mimeType: cleanMime }
        );

        let offset = 0;
        let uploadedMeta = null;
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
            uploadedMeta = stepResult.data;
            break;
          }
          offset = stepResult?.nextOffset ?? end;
        }

        if (!uploadedMeta?.id) {
          throw new Error('Google Drive upload finished without returning a file ID');
        }
        this.onUploadProgress?.(100);

        return recordingsApi.clientComplete(this.meetingCode, {
          recordingId: this.recordingId,
          driveFileId: uploadedMeta.id,
          sizeBytes: blob.size,
          durationSec,
          format: 'webm',
        });
      }

      // Explicit app_storage (Cloudinary) path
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
