import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { promisify } from 'util';
import { logger } from '../config/logger.js';

const execFileAsync = promisify(execFile);

let testHandlers = null;
let cachedFfmpegStatus = { checkedAt: 0, available: false, binary: 'ffmpeg' };

/**
 * Allows automated tests to supply a deterministic FFmpeg/branding handler
 * without requiring a system-wide FFmpeg binary on Windows CI environments.
 */
export function setRecordingProcessorTestHandlers(handlers = null) {
  testHandlers = handlers;
  cachedFfmpegStatus = { checkedAt: 0, available: false, binary: 'ffmpeg' };
}

export function getFfmpegBinaryPath() {
  return process.env.FFMPEG_PATH || 'ffmpeg';
}

export async function probeFfmpegAvailability({ forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && cachedFfmpegStatus.checkedAt && now - cachedFfmpegStatus.checkedAt < 60_000) {
    return cachedFfmpegStatus;
  }

  const binary = getFfmpegBinaryPath();
  if (testHandlers?.ffmpegAvailable !== undefined) {
    cachedFfmpegStatus = {
      checkedAt: now,
      available: Boolean(testHandlers.ffmpegAvailable),
      binary,
    };
    return cachedFfmpegStatus;
  }

  try {
    await execFileAsync(binary, ['-version'], { timeout: 5000 });
    cachedFfmpegStatus = { checkedAt: now, available: true, binary };
  } catch {
    cachedFfmpegStatus = { checkedAt: now, available: false, binary };
  }
  return cachedFfmpegStatus;
}

function escapeDrawtext(value = '') {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

/**
 * Applies optional Meridian intro, watermark, and outro post-processing to a finalized
 * video recording independently in the backend worker.
 *
 * When FFmpeg is unavailable on the runtime host (e.g., slim Node containers or local dev),
 * it degrades honestly to `status: 'skipped'` without blocking cloud storage upload.
 */
export async function applyMeridianRecordingBranding({ recording, meeting, sourceUrl, policy }) {
  const noopCleanup = async () => {};
  const branding = policy?.recordingBranding || {};
  const wantsBranding = Boolean(
    branding.showIntro || branding.showWatermark || branding.showOutro
  );

  if (!recording || recording.mode === 'audio_only' || !wantsBranding) {
    return {
      status: 'skipped',
      details: recording?.mode === 'audio_only' ? 'Audio-only recording' : 'Branding disabled in policy',
      localFilePath: '',
      cleanup: noopCleanup,
    };
  }

  if (testHandlers?.applyBranding) {
    const mocked = await testHandlers.applyBranding({
      recording,
      meeting,
      sourceUrl,
      branding,
    });
    return {
      status: mocked?.status || 'applied',
      details: mocked?.details || 'Meridian branding applied',
      localFilePath: mocked?.localFilePath || '',
      sizeBytes: Number(mocked?.sizeBytes || 0),
      cleanup: typeof mocked?.cleanup === 'function' ? mocked.cleanup : noopCleanup,
    };
  }

  if (!sourceUrl || !/^https?:\/\//i.test(sourceUrl)) {
    return {
      status: 'skipped',
      details: 'No remote video source URL available for FFmpeg post-processing',
      localFilePath: '',
      cleanup: noopCleanup,
    };
  }

  const probe = await probeFfmpegAvailability();
  if (!probe.available) {
    return {
      status: 'skipped',
      details: 'FFmpeg binary not installed on worker host; preserving original Egress recording.',
      localFilePath: '',
      cleanup: noopCleanup,
    };
  }

  // Only route through local branded file when destination supports direct local stream upload cleanly
  if (recording.destination !== 'google_drive') {
    return {
      status: 'skipped',
      details: `Direct server URL transfer used for ${recording.destination}`,
      localFilePath: '',
      cleanup: noopCleanup,
    };
  }

  const workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'meridian-rec-'));
  const cleanup = async () => {
    await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
  };

  try {
    const ext = recording.format || 'mp4';
    const rawPath = path.join(workDir, `input.${ext}`);
    const outPath = path.join(workDir, `branded.${ext}`);

    const remoteRes = await fetch(sourceUrl);
    if (!remoteRes.ok || !remoteRes.body) {
      throw new Error(`Unable to download source file for branding (HTTP ${remoteRes.status})`);
    }
    await pipeline(Readable.fromWeb(remoteRes.body), fs.createWriteStream(rawPath));

    const brandLabel = escapeDrawtext(branding.brandName || 'Meridian');
    const titleLabel = escapeDrawtext(
      meeting?.title || recording.title || 'Private Meeting Recording'
    );
    const introDur = Math.max(1.5, Math.min(6, Number(branding.introDurationSec || 3.5)));

    const filters = [];
    if (branding.showWatermark) {
      filters.push(
        `drawtext=text='${brandLabel}':fontcolor=white@0.42:fontsize=18:x=w-tw-20:y=h-th-18:box=1:boxcolor=black@0.25:boxborderw=5`
      );
    }
    if (branding.showIntro) {
      filters.push(
        `drawtext=text='${brandLabel} - ${titleLabel}':fontcolor=white:fontsize=26:x=(w-tw)/2:y=36:box=1:boxcolor=black@0.55:boxborderw=10:enable='between(t,0,${introDur})'`
      );
    }

    const args = [
      '-y',
      '-i',
      rawPath,
      ...(filters.length ? ['-vf', filters.join(',')] : []),
      '-c:a',
      'copy',
      '-movflags',
      '+faststart',
      outPath,
    ];

    await execFileAsync(probe.binary, args, { timeout: 10 * 60 * 1000 });
    const stat = await fs.promises.stat(outPath);
    if (!stat.isFile() || stat.size <= 0) {
      throw new Error('Branded output file was empty after FFmpeg encoding');
    }

    return {
      status: 'applied',
      details: `Meridian branding applied (${branding.brandName || 'Meridian'})`,
      localFilePath: outPath,
      sizeBytes: stat.size,
      cleanup,
    };
  } catch (err) {
    logger.warn(
      { err, recordingId: String(recording._id) },
      'FFmpeg recording branding failed; falling back cleanly to original recording'
    );
    await cleanup();
    return {
      status: 'failed',
      details: err?.message || 'Branding skipped after encoding error',
      localFilePath: '',
      cleanup: noopCleanup,
    };
  }
}
