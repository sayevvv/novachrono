import './styles.css';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { clamp, smootherstepRange } from './engine/math';
import {
  STORY_TOTAL_UNITS,
  STORY_UNITS,
  StoryController,
  evaluateStoryTimeline,
} from './engine/storyController';
import { SoundDirectionEngine } from './audio/soundEngine';
import { TickRuler, bindScrollRulerInteraction } from './ui/rulers';
import { CharacterRigRenderer, JULIUS_HERO_RIG, LUCIUS_ZOGRATIS_RIG } from './ui/characterRig';
import { InkSpreadTransition } from './ui/inkSpread';
import { ScrollVideoController } from './ui/scrollVideo';
import { TextChoreography } from './ui/textChoreo';

gsap.registerPlugin(ScrollTrigger);

// Smooth critically damped scroll inertia for liquid Section 1 -> Section 2 transitions
const SPRING_K = 14;
const LAG_KNEE = 0.10;
const LAG_MOST = 0.20;

function clampLag(err: number): number {
  const a = Math.abs(err);
  if (a <= LAG_KNEE) return err;
  return Math.sign(err) * (LAG_KNEE + (LAG_MOST - LAG_KNEE) * Math.tanh((a - LAG_KNEE) / (LAG_MOST - LAG_KNEE)));
}

function stepSpring(x: number, v: number, target: number, dt: number, omega: number): [number, number] {
  const diff = x - target;
  const c2 = v + omega * diff;
  const decay = Math.exp(-omega * dt);
  const nx = target + (diff + c2 * dt) * decay;
  const nv = (v - omega * c2 * dt) * decay;
  if (Math.abs(nx - target) < 1e-5 && Math.abs(nv) < 1e-4) {
    return [target, 0];
  }
  return [nx, nv];
}

async function bootstrap() {
  const canvas = document.getElementById('story-scene') as HTMLCanvasElement;
  const storyEl = document.getElementById('story')!;
  const stageEl = document.getElementById('story-stage')!;
  const roomEl = document.getElementById('story-room')!;
  const markEl = document.getElementById('studio')!;
  const wallEl = document.getElementById('library-wall')!;
  const catCardsEl = document.getElementById('categories-cards')!;
  const scrollRulerEl = document.getElementById('scroll-ruler')!;
  const scrollRulerCanvas = document.getElementById('scroll-ruler-canvas') as HTMLCanvasElement;
  const touchSectionEl = document.getElementById('section-touch')!;
  const touchVideoEl = document.getElementById('touch-video') as HTMLVideoElement;
  const inkSpreadCanvas = document.getElementById('ink-spread-canvas') as HTMLCanvasElement;
  const heroCharCanvas = document.getElementById('hero-character-img') as HTMLCanvasElement;
  const zogratisCharCanvas = document.getElementById('zogratis-character-img') as HTMLCanvasElement;
  const loaderEl = document.getElementById('site-loader');
  const onboardEl = document.getElementById('audio-onboard');
  const onboardEnableBtn = document.getElementById('audio-onboard-enable');
  const onboardSkipBtn = document.getElementById('audio-onboard-skip');
  const soundToggleBtn = document.getElementById('sound-toggle') as HTMLButtonElement | null;
  const loadStartMs = performance.now();

  const scrollRuler = new TickRuler(scrollRulerCanvas, 'right');
  const scrollVideo = new ScrollVideoController(touchSectionEl, touchVideoEl);
  const inkSpread = new InkSpreadTransition(inkSpreadCanvas);
  const choreo = new TextChoreography();
  const soundEngine = new SoundDirectionEngine(soundToggleBtn);

  let unitPx = 1.4 * window.innerHeight;
  let cachedStoryBottom = 1;
  let cachedMaxScroll = 1;

  const layoutStory = () => {
    const vh = window.innerHeight;
    unitPx = 1.4 * vh;
    roomEl.style.height = `${Math.round(STORY_TOTAL_UNITS * unitPx)}px`;
    stageEl.style.height = `${vh}px`;
    markEl.style.top = `${Math.round(STORY_UNITS.hero * unitPx)}px`;
    cachedStoryBottom = storyEl.offsetTop + storyEl.offsetHeight - vh;
    cachedMaxScroll = Math.max(1, document.documentElement.scrollHeight - vh);
    scrollRuler.resize();
    inkSpread.resize();
  };

  layoutStory();

  // Initialize WebGL story engine + 2D cloth-rigged character canvases (Hero Julius & Section 5 Lucius)
  const controller = new StoryController(canvas, wallEl, catCardsEl);
  let resolveHeroRig!: () => void;
  const heroRigReady = new Promise<void>((r) => {
    resolveHeroRig = r;
  });
  const heroRig = new CharacterRigRenderer(heroCharCanvas, 1024, 576, JULIUS_HERO_RIG, () => {
    controller.resize();
    resolveHeroRig();
  });
  const luciusRig = new CharacterRigRenderer(zogratisCharCanvas, 1024, 576, LUCIUS_ZOGRATIS_RIG, () =>
    controller.resize()
  );

  // Post-load audio onboarding: reveals a clean full-viewport frosted blur over the live Hero until user chooses
  let onboardingOpen = Boolean(onboardEl);
  let lenisRef: Lenis | null = null;

  const dismissOnboarding = (enableAudio: boolean) => {
    if (!onboardEl || !onboardingOpen) return;
    onboardingOpen = false;
    if (enableAudio) {
      void soundEngine.enable();
    }
    onboardEl.classList.remove('is-visible');
    onboardEl.classList.add('is-dismissed');
    soundToggleBtn?.classList.add('is-ready');
    document.documentElement.classList.remove('is-loading');
    layoutStory();
    lenisRef?.start();
    window.setTimeout(() => {
      onboardEl.remove();
    }, 750);
  };

  onboardEnableBtn?.addEventListener('click', () => dismissOnboarding(true));
  onboardSkipBtn?.addEventListener('click', () => dismissOnboarding(false));
  window.addEventListener('keydown', (e) => {
    if (onboardingOpen && e.key === 'Escape') dismissOnboarding(false);
  });

  // Safety fallback so initial loader always transitions cleanly into onboarding even on slow/offline connections
  const dismissLoader = () => {
    if (!loaderEl || loaderEl.classList.contains('is-done')) return;
    loaderEl.classList.add('is-done');
    if (onboardEl && onboardingOpen) {
      onboardEl.classList.add('is-visible');
    } else {
      document.documentElement.classList.remove('is-loading');
      lenisRef?.start();
    }
    window.setTimeout(() => {
      loaderEl.remove();
    }, 750);
  };
  const loaderSafetyTimer = window.setTimeout(dismissLoader, 4500);

  const fontsReady =
    'fonts' in document
      ? Promise.race([document.fonts.ready, new Promise<void>((r) => setTimeout(r, 1100))])
      : Promise.resolve();

  await Promise.all([controller.init(), heroRigReady, fontsReady]);
  choreo.fitWordmark();
  // Defer Section 4's 8 MB MP4 preload until Hero is ready so first paint has zero bandwidth contention
  scrollVideo.preload();

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const minLoaderMs = reducedMotion ? 220 : 1050;
  const remainingMs = Math.max(0, minLoaderMs - (performance.now() - loadStartMs));
  window.setTimeout(() => {
    window.clearTimeout(loaderSafetyTimer);
    dismissLoader();
  }, remainingMs);

  // Section 3 (6 sequential Julius story panels) mindful scroll speed limit boundaries
  const SEC3_START_UNITS = STORY_UNITS.hero + STORY_UNITS.profileStays + STORY_UNITS.over;
  const SEC3_END_UNITS = SEC3_START_UNITS + STORY_UNITS.editorial;
  const MAX_SEC3_UNITS_PER_SEC = 0.78; // Scaled for 2x editorial span (~0.8 story panels/sec max on fast flicks)
  let lastVirtualScrollMs = performance.now();
  let rulerScrubUntilMs = 0;

  // Smooth scrolling via Lenis synced to GSAP ticker (weighted deceleration + mindful Section 3 speed limit)
  const lenis = new Lenis({
    duration: reducedMotion ? 0 : 0.78,
    easing: (t) => 1 - (1 - t) ** 3,
    autoRaf: false,
    smoothWheel: true,
    allowNestedScroll: true,
    virtualScroll: (data) => {
      if (onboardingOpen) return false;
      if (reducedMotion || Math.abs(data.deltaY) < 0.01) return true;
      const nowMs = performance.now();
      const eventDt = clamp((nowMs - lastVirtualScrollMs) / 1000, 0.006, 0.085);
      lastVirtualScrollMs = nowMs;

      const curUnits = Math.max(0, window.scrollY) / Math.max(1, unitPx);
      // Smoothly ramp speed-limit engagement entering Section 3 and release cleanly into Section 4
      const enterWeight = smootherstepRange(curUnits, [SEC3_START_UNITS - 0.32, SEC3_START_UNITS + 0.04]);
      const exitWeight = 1 - smootherstepRange(curUnits, [SEC3_END_UNITS - 0.05, SEC3_END_UNITS + 0.22]);
      const brake = enterWeight * exitWeight;

      if (brake > 0.005) {
        // Time-normalized smooth velocity ceiling so trackpads & notched mice feel equally deliberate
        const maxPxPerSec = MAX_SEC3_UNITS_PER_SEC * unitPx;
        const maxStepPx = Math.max(14, maxPxPerSec * eventDt * 1.35);
        const damped = maxStepPx * Math.tanh((data.deltaY * 0.56) / maxStepPx);
        data.deltaY = data.deltaY + (damped - data.deltaY) * brake;
      }
      return true;
    },
  });
  lenisRef = lenis;
  if (onboardingOpen) {
    lenis.stop();
  }

  lenis.on('scroll', ScrollTrigger.update);

  const spring = { raw: 0, shown: 0, vel: 0, ready: false };

  const syncScrollRaw = () => {
    const rawUnits = Math.max(0, window.scrollY) / Math.max(1, unitPx);
    spring.raw = rawUnits;
    if (!spring.ready || reducedMotion) {
      spring.ready = true;
      spring.shown = rawUnits;
      spring.vel = 0;
    }
  };

  ScrollTrigger.create({
    trigger: storyEl,
    start: 'top top',
    end: 'max',
    onUpdate: syncScrollRaw,
    onRefresh: syncScrollRaw,
  });

  // Interactive right-edge ScrollRuler scrub (bypasses Section 3 speed limit for instant manual jump)
  bindScrollRulerInteraction(scrollRulerEl, scrollRuler, (frac) => {
    rulerScrubUntilMs = performance.now() + 300;
    const targetY = frac * cachedMaxScroll;
    lenis.scrollTo(targetY, { immediate: true });
    spring.shown = targetY / Math.max(1, unitPx);
    spring.vel = 0;
  });

  // Resize handling
  let resizeTimer: number | null = null;
  window.addEventListener('resize', () => {
    if (resizeTimer) window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      layoutStory();
      choreo.fitWordmark();
      controller.resize();
      ScrollTrigger.refresh();
    }, 60);
  });

  // Main render loop driven by GSAP ticker
  let lastTime = performance.now();
  let sec3CapBlend = 0;
  gsap.ticker.add((timeSec) => {
    if (document.hidden) return;

    lenis.raf(timeSec * 1000);

    const now = performance.now();
    const dt = Math.min(0.05, Math.max(1 / 240, (now - lastTime) / 1000));
    lastTime = now;

    syncScrollRaw();
    const isRulerScrub = now < rulerScrubUntilMs;
    const inSec3 =
      !reducedMotion &&
      !isRulerScrub &&
      spring.shown >= SEC3_START_UNITS - 0.06 &&
      spring.shown <= SEC3_END_UNITS + 0.04;

    // Smoothly blend in/out of the Section 3 visual cap so exiting never jumps
    const capTarget = inSec3 ? 1 : 0;
    sec3CapBlend += (capTarget - sec3CapBlend) * Math.min(1, dt * (inSec3 ? 16 : 5));
    if (isRulerScrub || reducedMotion) sec3CapBlend = 0;

    if (!reducedMotion && (spring.shown !== spring.raw || spring.vel !== 0)) {
      const [nx, nv] = stepSpring(spring.shown, spring.vel, spring.raw, dt, SPRING_K);
      if (inSec3) {
        // Also cap visual progression rate on mobile touch / scrollbar drag inside Section 3
        const maxDelta = MAX_SEC3_UNITS_PER_SEC * 1.12 * dt;
        const step = nx - spring.shown;
        if (Math.abs(step) > maxDelta) {
          spring.shown += Math.sign(step) * maxDelta;
          spring.vel = Math.sign(step) * MAX_SEC3_UNITS_PER_SEC;
        } else {
          spring.shown = nx;
          spring.vel = nv;
        }
      } else {
        spring.shown = nx;
        spring.vel = nv;
      }
    }

    const normalUnits = Math.max(0, spring.raw - clampLag(spring.raw - spring.shown));
    const cappedUnits = Math.max(0, spring.shown);
    const dampedUnits = normalUnits + (cappedUnits - normalUnits) * sec3CapBlend;
    const state = evaluateStoryTimeline(dampedUnits);

    // Compute footer fade using cached layout metrics (zero per-frame layout reflows)
    const pastStory = window.scrollY - cachedStoryBottom;
    const footerFade = clamp(pastStory / Math.max(1, window.innerHeight * 0.55), 0, 1);

    choreo.update(state, footerFade);
    heroRig.update(dt, state.progress < 0.42);
    luciusRig.update(dt, state.inkProgress >= 0.52 && footerFade < 0.995);
    scrollVideo.update(state.touchFade, state.touchProgress, state.inkProgress, footerFade);
    inkSpread.update(state.inkProgress, footerFade);
    soundEngine.update(state, footerFade);

    scrollRuler.setFocus(window.scrollY / cachedMaxScroll);

    controller.renderFrame(state, dt, footerFade);
  });
  gsap.ticker.lagSmoothing(0);
}

bootstrap().catch((err) => {
  console.error('NOVACHRONO failed to initialize:', err);
});
