import { clamp } from '../engine/math';

const VIDEO_SRC = '/video/section4-touch.mp4';
const VIDEO_DURATION = 4.0;
const VIDEO_FPS = 30;

/**
 * Frame-accurate, zero-stall scroll scrubber for Section 4's Remotion-rendered
 * 4-second all-intra H.264 manga sequence (`/video/section4-touch.mp4`).
 *
 * - Preloads the stitched MP4 into an in-memory Blob URL so scrubbing forward and
 *   backward never waits on HTTP range requests.
 * - Coalesces rapid scroll seeks via `seeking` / `seeked` so every resting frame
 *   lands accurately without choking the hardware video decoder.
 * - Dynamically transitions the full-viewport surround from pure `#FFFFFF` (Julius)
 *   to pure `#000000` (Lucius) in exact lockstep with the forehead-touch inversion wipe.
 */
export class ScrollVideoController {
  private readonly sectionEl: HTMLElement;
  private readonly videoEl: HTMLVideoElement;
  private objectUrl: string | null = null;
  private preloadStarted = false;
  private ready = false;
  private pendingTime: number | null = null;
  private lastAppliedTime = -1;

  constructor(sectionEl: HTMLElement, videoEl: HTMLVideoElement) {
    this.sectionEl = sectionEl;
    this.videoEl = videoEl;

    this.videoEl.muted = true;
    this.videoEl.playsInline = true;
    this.videoEl.preload = 'auto';

    this.videoEl.addEventListener('loadeddata', () => {
      this.ready = true;
      this.videoEl.pause();
      this.syncSurround(this.videoEl.currentTime);
      if (this.pendingTime !== null) {
        this.applySeek(this.pendingTime);
      }
    });

    this.videoEl.addEventListener('seeked', () => {
      this.syncSurround(this.videoEl.currentTime);
      if (this.pendingTime !== null && Math.abs(this.videoEl.currentTime - this.pendingTime) > 0.012) {
        this.applySeek(this.pendingTime);
      }
    });
  }

  /**
   * Starts background blob preloading of the Section 4 MP4 once initial Hero load completes,
   * avoiding 8 MB bandwidth contention on first paint while ensuring zero-stall scrubbing.
   */
  public preload() {
    if (this.preloadStarted) return;
    this.preloadStarted = true;
    void this.preloadBlob();
  }

  private async preloadBlob(): Promise<void> {
    try {
      const res = await fetch(VIDEO_SRC);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      this.objectUrl = URL.createObjectURL(blob);
      this.videoEl.src = this.objectUrl;
      this.videoEl.load();
    } catch {
      // Fallback directly to static URL if blob fetch fails
      this.videoEl.src = VIDEO_SRC;
      this.videoEl.load();
    }
  }

  private applySeek(targetTime: number) {
    const dur =
      Number.isFinite(this.videoEl.duration) && this.videoEl.duration > 0.5
        ? this.videoEl.duration
        : VIDEO_DURATION;
    // Clamp slightly below exact duration so the final frame (frame 119, Lucius smiling) stays painted cleanly
    const safeTime = clamp(targetTime, 0, Math.max(0, dur - 0.034));
    this.pendingTime = safeTime;
    if (!this.ready || this.videoEl.readyState < 2) return;
    if (this.videoEl.seeking) return;
    if (Math.abs(this.videoEl.currentTime - safeTime) <= 0.01 && Math.abs(this.lastAppliedTime - safeTime) <= 0.01) {
      return;
    }
    this.lastAppliedTime = safeTime;
    try {
      this.videoEl.currentTime = safeTime;
    } catch {
      // Ignore transient seek errors prior to metadata decode
    }
  }

  /**
   * Keep the full-viewport surround locked to the exact perimeter luminance of the
   * currently displayed Remotion frame (0..59 = #FFFFFF, 60..61 = #000000 negative
   * impact flash, 62 = #FFFFFF radial wipe ring, 63..119 = #000000 Lucius void)
   * so there are never any grey pillarbox seams on any aspect ratio.
   */
  private syncSurround(timeSec: number) {
    const frame = Math.floor((timeSec + 0.002) * VIDEO_FPS);
    const isDark = frame === 60 || frame === 61 || frame >= 63;
    this.sectionEl.style.backgroundColor = isDark ? '#000000' : '#ffffff';
  }

  public update(touchFade: number, touchProgress: number, inkProgress: number, footerFade: number) {
    // Stay painted on final frame (Lucius smiling) while the center ink spread engulfs it,
    // then cleanly hide underneath the solid black ink peak (inkProgress >= 0.55) so Section 5 takes over
    if (touchFade > 0.002 && !this.preloadStarted) {
      this.preload();
    }

    const inkHidden = inkProgress >= 0.55;
    const visibleAlpha = inkHidden ? 0 : touchFade * (1 - footerFade * 0.2);
    const isVisible = touchFade > 0.002 && !inkHidden && footerFade < 0.995;

    this.sectionEl.classList.toggle('is-on', isVisible);
    if (!isVisible) {
      this.sectionEl.style.opacity = '0';
      return;
    }

    this.sectionEl.style.opacity = clamp(visibleAlpha, 0, 1).toFixed(3);

    // Subtle entrance lift as Section 4 materializes from Section 3's "...ME." finale
    const liftY = (1 - touchFade) * 18;
    const scale = 0.985 + 0.015 * touchFade;
    this.videoEl.style.transform =
      touchFade < 0.999 ? `translate3d(0, ${liftY.toFixed(1)}px, 0) scale(${scale.toFixed(4)})` : '';

    // Scrub the exact 4.0-second Remotion video linked 1:1 to scroll progress
    const targetTime = clamp(touchProgress, 0, 1) * VIDEO_DURATION;
    this.applySeek(targetTime);
    this.syncSurround(this.ready ? this.videoEl.currentTime : targetTime);
  }

  public dispose() {
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
  }
}
