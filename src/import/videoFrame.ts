import { coverOutputSize } from './crop';

// IMPORT_PLAN G5: one still frame of the video the person uploaded, for the recipe's main photo.
// Entirely in the browser (<video> + canvas): the video itself is never stored. The page's CSP already
// allows blob: for media (the duration check) and for images (the preview).

const SEEK_WAIT_MS = 4000;

/**
 * Where in a video to take the frame: 30% of the way in, or one second when the duration is unknown
 * (a recorded clip often reports Infinity or nothing). A very short clip is taken near its start.
 */
export function frameTime(duration: number | null): number {
  if (duration === null || !Number.isFinite(duration) || duration <= 0) return 1;
  return duration * 0.3;
}

/**
 * A frame at 30% of the clip (one second in when the duration is unknown), re-encoded as WebP (quality 0.9,
 * long side at most 1600). Rejects when the browser can't decode the video or gives no frame in time;
 * the caller then goes on without a cover.
 */
export function captureVideoFrame(file: Blob, timeoutMs = 12_000): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    let done = false;
    let seekTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (error: unknown, blob?: Blob) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(seekTimer);
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      if (blob) resolve(blob);
      else reject(error instanceof Error ? error : new Error('no frame'));
    };
    const draw = () => {
      if (done) return;
      if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
        finish(new Error('no frame to draw'));
        return;
      }
      const { width, height } = coverOutputSize(video.videoWidth, video.videoHeight);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        finish(new Error('2D canvas is not available'));
        return;
      }
      ctx.drawImage(video, 0, 0, width, height);
      canvas.toBlob((b) => (b ? finish(undefined, b) : finish(new Error('encode failed'))), 'image/webp', 0.9);
    };
    const timer = setTimeout(() => finish(new Error('timed out')), timeoutMs);
    video.onerror = () => finish(new Error('the video could not be decoded'));
    video.onseeked = draw;
    video.onloadedmetadata = () => {
      const d = Number.isFinite(video.duration) ? video.duration : null;
      // Never seek to the very end (there may be no frame there), and never to exactly 0 (no "seeked" event then).
      const at = Math.max(0.01, d === null ? frameTime(null) : Math.min(frameTime(d), Math.max(0.01, d - 0.05)));
      video.currentTime = at;
      // A browser that never answers the seek still has the first frame loaded: use it after a short wait.
      seekTimer = setTimeout(draw, SEEK_WAIT_MS);
    };
    video.src = url;
  });
}
