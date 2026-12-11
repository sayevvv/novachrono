import { clamp, smootherstepRange } from '../engine/math';
import type { StoryScrollState } from '../engine/storyController';

const AUDIO_URLS = {
  medieval: '/audio/score-medieval.mp3',
  ominous: '/audio/score-ominous.mp3',
  paperSwoosh: '/audio/sfx-paper-swoosh.mp3',
  pageFlip: '/audio/sfx-page-flip.mp3',
  foreheadOmen: '/audio/sfx-forehead-omen.mp3',
} as const;

type AudioKey = keyof typeof AUDIO_URLS;

/**
 * Adaptive scroll-linked sound direction & music scoring engine for NOVACHRONO.
 *
 * Uses pre-generated ElevenLabs audio stems (`public/audio/*.mp3`) mixed in real time
 * through Web Audio API:
 * - Sections 1–3: Soft medieval chamber score (harp, lute, warm strings)
 * - Section transitions & card flashes: Tactile antique parchment swooshes & page flips
 * - Section 4 (Forehead Touch) -> Ink Spread -> Section 5 (ZOGRATIS):
 *   Smooth filter + crossfade transition from soft medieval into ominous dark scoring,
 *   punctuated by a deep time-stop resonance impact on forehead contact.
 */
export class SoundDirectionEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private medievalGain: GainNode | null = null;
  private medievalFilter: BiquadFilterNode | null = null;
  private ominousGain: GainNode | null = null;
  private ominousFilter: BiquadFilterNode | null = null;
  private sfxGain: GainNode | null = null;

  private medievalSource: AudioBufferSourceNode | null = null;
  private ominousSource: AudioBufferSourceNode | null = null;

  private buffers = new Map<AudioKey, AudioBuffer>();
  private loadingPromise: Promise<void> | null = null;
  private loopsStarted = false;

  private enabled = false;
  private tabHidden = false;
  private lastState: StoryScrollState | null = null;
  private lastFooterFade = 0;

  // Edge-trigger trackers so transitions play cleanly once per crossing (with cooldown)
  private prevProgress = 0;
  private prevOver = 0;
  private prevEditorialCard = 0;
  private prevTouchProgress = 0;
  private prevInkProgress = 0;
  private lastSwooshAt = 0;
  private lastFlipAt = 0;
  private lastOmenAt = 0;

  private readonly toggleBtn: HTMLButtonElement | null;
  private readonly labelEl: HTMLElement | null;

  constructor(toggleBtn: HTMLButtonElement | null = null) {
    this.toggleBtn = toggleBtn;
    this.labelEl = toggleBtn?.querySelector('.sound-toggle__label') ?? null;

    this.toggleBtn?.addEventListener('click', () => {
      void this.toggle();
    });

    // Respect tab visibility so background music never lingers when switching tabs
    document.addEventListener('visibilitychange', () => {
      this.tabHidden = document.hidden;
      this.applyMasterGain(0.35);
    });

    this.syncButtonUI();
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public async toggle(): Promise<void> {
    if (this.enabled) {
      this.disable();
    } else {
      await this.enable();
    }
  }

  public async enable(): Promise<void> {
    if (this.enabled) return;
    this.enabled = true;
    this.syncButtonUI();
    await this.ensureStarted();
    this.applyMasterGain(0.9);
    if (this.lastState) {
      this.applyScoreMix(this.lastState, this.lastFooterFade, 0.7);
    }
  }

  public disable(): void {
    if (!this.enabled) return;
    this.enabled = false;
    this.applyMasterGain(0.45);
    this.syncButtonUI();
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    const ctx = new AudioCtx();
    // Transparent soft-knee limiter prevents clipping when loud paper SFX stack with the score
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -5;
    limiter.knee.value = 12;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.14;
    limiter.connect(ctx.destination);

    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(limiter);

    // Medieval stem chain (warm lowpass sweeps down as time slows into Section 4)
    const medFilter = ctx.createBiquadFilter();
    medFilter.type = 'lowpass';
    medFilter.frequency.value = 16000;
    medFilter.Q.value = 0.65;
    const medGain = ctx.createGain();
    medGain.gain.value = 0.44;
    medFilter.connect(medGain);
    medGain.connect(master);

    // Ominous stem chain (subtle lowpass opens up dramatically as the forehead touch nears)
    const omFilter = ctx.createBiquadFilter();
    omFilter.type = 'lowpass';
    omFilter.frequency.value = 900;
    omFilter.Q.value = 0.7;
    const omGain = ctx.createGain();
    omGain.gain.value = 0;
    omFilter.connect(omGain);
    omGain.connect(master);

    // Prominent paper & transition SFX bus
    const sfx = ctx.createGain();
    sfx.gain.value = 1.55;
    sfx.connect(master);

    this.ctx = ctx;
    this.masterGain = master;
    this.medievalFilter = medFilter;
    this.medievalGain = medGain;
    this.ominousFilter = omFilter;
    this.ominousGain = omGain;
    this.sfxGain = sfx;
    return ctx;
  }

  private async ensureStarted(): Promise<void> {
    const ctx = this.ensureContext();
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Ignore browser gesture refusal until direct click
      }
    }

    if (!this.loadingPromise) {
      this.loadingPromise = this.loadAllBuffers(ctx);
    }
    await this.loadingPromise;

    if (!this.loopsStarted && this.enabled) {
      this.startScoreLoops(ctx);
    }
  }

  private async loadAllBuffers(ctx: AudioContext): Promise<void> {
    const entries = Object.entries(AUDIO_URLS) as [AudioKey, string][];
    await Promise.all(
      entries.map(async ([key, url]) => {
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          const decoded = await ctx.decodeAudioData(arr);
          this.buffers.set(key, decoded);
        } catch (err) {
          console.warn(`Audio asset ${url} failed to decode:`, err);
        }
      })
    );
  }

  private startScoreLoops(ctx: AudioContext) {
    if (this.loopsStarted) return;
    const medBuf = this.buffers.get('medieval');
    const omBuf = this.buffers.get('ominous');

    if (medBuf && this.medievalFilter) {
      const src = ctx.createBufferSource();
      src.buffer = medBuf;
      src.loop = true;
      src.connect(this.medievalFilter);
      src.start(0);
      this.medievalSource = src;
    }

    if (omBuf && this.ominousFilter) {
      const src = ctx.createBufferSource();
      src.buffer = omBuf;
      src.loop = true;
      src.connect(this.ominousFilter);
      src.start(0);
      this.ominousSource = src;
    }

    this.loopsStarted = true;
  }

  private applyMasterGain(rampSec: number) {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const target = this.enabled && !this.tabHidden ? 0.92 : 0;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(target, now, Math.max(0.04, rampSec * 0.35));
  }

  /**
   * Computes smooth, cinematic medieval -> ominous music balance from scroll state.
   */
  private applyScoreMix(state: StoryScrollState, footerFade: number, tau = 0.22) {
    if (!this.ctx || !this.medievalGain || !this.ominousGain || !this.medievalFilter || !this.ominousFilter) {
      return;
    }

    // Keep soft medieval pure through Cards 1..5, then swell boldly into the ominous score right as "...ME." lands
    const meArrival = smootherstepRange(state.editorial, [0.77, 0.89]) * 0.85;
    const climaxPeak = smootherstepRange(state.touchFade, [0.0, 0.75]) * 0.15;
    const zogratisHold = smootherstepRange(state.inkProgress, [0.1, 0.55]);

    const dread = clamp(Math.max(meArrival + climaxPeak, zogratisHold), 0, 1);

    // Gently hush both stems on the minimalist closing contact page
    const contactDuck = 1 - footerFade * 0.72;

    // Equal-power-inspired crossfade: warm medieval at start -> powerful ominous score from forehead sequence onward
    const medLevel = Math.cos(dread * Math.PI * 0.5) * 0.46 * contactDuck;
    const omLevel = Math.sin(dread * Math.PI * 0.5) * 1.28 * contactDuck;

    // Subtle filter motion makes the medieval score feel like time slowing before darkness swells in
    const medCutoff = 16000 * Math.pow(0.045, dread); // 16kHz -> ~720Hz as dread builds
    const omCutoff = 1100 + 16900 * smootherstepRange(dread, [0.04, 0.55]); // Opens swiftly into full ominous spectrum

    const now = this.ctx.currentTime;
    this.medievalGain.gain.setTargetAtTime(medLevel, now, tau);
    this.ominousGain.gain.setTargetAtTime(omLevel, now, tau);
    this.medievalFilter.frequency.setTargetAtTime(medCutoff, now, tau);
    this.ominousFilter.frequency.setTargetAtTime(omCutoff, now, tau);
  }

  private playOneShot(key: AudioKey, volume: number, playbackRate = 1.0) {
    if (!this.enabled || this.tabHidden || !this.ctx || !this.sfxGain) return;
    const buf = this.buffers.get(key);
    if (!buf) return;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = playbackRate;

    const gain = this.ctx.createGain();
    gain.gain.value = volume;

    src.connect(gain);
    gain.connect(this.sfxGain);
    src.start(0);
  }

  /**
   * Called every animation frame with live scroll timeline state.
   * Updates adaptive music mix and triggers paper transition SFX.
   */
  public update(state: StoryScrollState, footerFade: number) {
    this.lastState = state;
    this.lastFooterFade = footerFade;

    const onDarkStage =
      ((state.touchFade > 0.65 && state.touchProgress >= 0.45) || state.inkProgress >= 0.48) &&
      footerFade < 0.62;
    this.toggleBtn?.classList.toggle('is-dark', onDarkStage);

    const nowMs = performance.now();

    if (this.enabled && this.loopsStarted) {
      this.applyScoreMix(state, footerFade, 0.22);

      // 1. Section 1 <-> Section 2 transition: bold parchment grimoire burst swoosh
      const crossedHeroToOrbit =
        (this.prevProgress < 0.14 && state.progress >= 0.14) ||
        (this.prevProgress > 0.82 && state.progress <= 0.82);
      if (crossedHeroToOrbit && nowMs - this.lastSwooshAt > 850) {
        this.lastSwooshAt = nowMs;
        this.playOneShot('paperSwoosh', 0.96, 1.0 + (Math.random() - 0.5) * 0.06);
      }

      // 2. Section 2 <-> Section 3 transition: orbiting grimoire pages unfolding into full-page archive
      const crossedOrbitToEditorial =
        (this.prevOver < 0.12 && state.over >= 0.12) ||
        (this.prevOver > 0.88 && state.over <= 0.88);
      if (crossedOrbitToEditorial && nowMs - this.lastSwooshAt > 850) {
        this.lastSwooshAt = nowMs;
        this.playOneShot('paperSwoosh', 0.9, 0.92 + (Math.random() - 0.5) * 0.05);
      }

      // 3. Section 3 sequential card flashes: loud, crisp antique parchment page turn per panel
      if (state.over >= 0.95 && state.touchFade < 0.25) {
        const seqT = clamp(state.editorial / 0.86, 0, 1);
        const cardIdx = Math.min(5, Math.floor(seqT * 5 + 0.18));
        if (cardIdx !== this.prevEditorialCard && nowMs - this.lastFlipAt > 260) {
          this.lastFlipAt = nowMs;
          this.playOneShot('pageFlip', 0.88, 0.94 + Math.random() * 0.14);
        }
        this.prevEditorialCard = cardIdx;
      }

      // 4. Section 4 forehead contact & Sumi-e ink eruption: ominous resonance pulse
      const hitForeheadContact = this.prevTouchProgress < 0.43 && state.touchProgress >= 0.43;
      const hitInkSpread = this.prevInkProgress < 0.16 && state.inkProgress >= 0.16;
      if ((hitForeheadContact || hitInkSpread) && nowMs - this.lastOmenAt > 2200) {
        this.lastOmenAt = nowMs;
        this.playOneShot('foreheadOmen', hitForeheadContact ? 0.85 : 0.68, hitForeheadContact ? 1.0 : 0.86);
      }
    }

    this.prevProgress = state.progress;
    this.prevOver = state.over;
    this.prevTouchProgress = state.touchProgress;
    this.prevInkProgress = state.inkProgress;
  }

  private syncButtonUI() {
    if (!this.toggleBtn) return;
    this.toggleBtn.classList.toggle('is-active', this.enabled);
    this.toggleBtn.setAttribute('aria-pressed', this.enabled ? 'true' : 'false');
    this.toggleBtn.setAttribute(
      'aria-label',
      this.enabled ? 'Turn sound off' : 'Turn sound on'
    );
    if (this.labelEl) {
      this.labelEl.textContent = this.enabled ? 'SOUND ON' : 'SOUND OFF';
    }
  }

  public dispose() {
    try {
      this.medievalSource?.stop();
      this.ominousSource?.stop();
    } catch {
      // Ignore already stopped sources
    }
    void this.ctx?.close();
  }
}
