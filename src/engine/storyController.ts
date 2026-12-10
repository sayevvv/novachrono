import * as THREE from 'three';
import { CategoriesScene } from './categories';
import {
  CardPose,
  Lens,
  Rect,
  V,
  clamp,
  smootherstepRange,
  sortCardsBackToFront,
} from './math';
import { REGULAR_POSTER_COUNT, STORY_POSTER_INDICES, createPosterAtlas } from './posters';
import {
  CenterSprite,
  EarthTextures,
  PointerState,
  PostParams,
  RiggedSpriteLayer,
  StoryWebGLRenderer,
} from './renderer';
import { HERO_TIMELINE, ORBIT_CFG, RingAnchor, RingToWallScene } from './ringToWall';
import { EarthPose, GLOBE_CFG, GlobeAnchor, ZogratisGlobeScene } from './zogratisGlobe';
import type { RigLayerSpec } from '../ui/characterRig';

/** Section 2 NOVE-2 (702x960): billowing left crimson-gold cape, sweeping right cape tail & whipping red cord */
const NOVE2_RIG_SPECS: RigLayerSpec[] = [
  {
    src: '/character/rig/nove2/cord_left.png',
    motion: {
      pin: [145 / 702, 224 / 960],
      tip: [50 / 702, 355 / 960],
      amp: 0.032,
      alongAmp: 0.008,
      freq: 4.1,
      speed: 3.15,
      phase: 0.4,
      crossPhase: 0.9,
      power: 1.2,
      shadeAmt: 0.035,
    },
  },
  {
    src: '/character/rig/nove2/cape_right.png',
    motion: {
      pin: [574 / 702, 505 / 960],
      tip: [625 / 702, 850 / 960],
      amp: 0.036,
      alongAmp: 0.010,
      freq: 3.8,
      speed: 2.35,
      phase: 1.9,
      crossPhase: 2.0,
      power: 1.35,
      shadeAmt: 0.055,
    },
  },
  {
    src: '/character/rig/nove2/legs.png',
    motion: null,
  },
  {
    src: '/character/rig/nove2/cape_left.png',
    motion: {
      pin: [315 / 702, 518 / 960],
      tip: [88 / 702, 795 / 960],
      amp: 0.032,
      alongAmp: 0.009,
      freq: 3.6,
      speed: 2.15,
      phase: 0.85,
      crossPhase: 2.3,
      power: 1.35,
      shadeAmt: 0.06,
    },
  },
  {
    src: '/character/rig/nove2/body_top.png',
    motion: null,
  },
];

export const STORY_UNITS = {
  hero: HERO_TIMELINE.scroll, // 2.65 units: Circular Centered Ring -> Explosion -> Section 2 Orbit
  profileStays: 1.32,         // 1.32 units: Section 2 Orbit around NOVE-2 + 28th WIZARD / KING
  over: 1.65,                 // 1.65 units: Smooth unfurl from Section 2 Orbit -> Full-Page Masonry Grid
  editorial: 5.7,             // 5.70 units (2x): Section 3 Full-Page Editorial Masonry Sequence (ends on "...ME.")
  touchIn: 1.1,               // 1.10 units (2x): Smooth dissolve from "...ME." -> Section 4 White Manga Stage
  touch: 6.4,                 // 6.40 units (2x): Section 4 4.0-Second Remotion Scroll-Linked Sequence
  inkSpread: 3.0,             // 3.00 units (2x): Center sumi-e ink spread engulfing Section 4 -> blooming into Section 5
  zogratis: 3.8,              // 3.80 units (2x): Section 5 ZOGRATIS + Lucius + Complete 3D Pages Globe
};

export const STORY_TOTAL_UNITS =
  STORY_UNITS.hero +
  STORY_UNITS.profileStays +
  STORY_UNITS.over +
  STORY_UNITS.editorial +
  STORY_UNITS.touchIn +
  STORY_UNITS.touch +
  STORY_UNITS.inkSpread +
  STORY_UNITS.zogratis;

export interface StoryScrollState {
  heights: number;       // Raw scroll position in `unit` (`1.4 * innerHeight`)
  progress: number;      // [0..1] across Section 1 (Circular Ring -> Explosion -> Orbit)
  slide: number;         // Section 2 orbit scroll rotation offset
  over: number;          // [0..1] transition from Section 2 -> Section 3
  editorial: number;     // [0..1] progression through Section 3 full-page editorial card sequence
  touchFade: number;     // [0..1] smooth crossfade into Section 4 manga touch stage
  touchProgress: number; // [0..1] 1:1 scrub progress across the 4-second Remotion manga video
  inkProgress: number;   // [0..1] center sumi-e ink spread (0..0.56 engulf, 0.56..1.0 reveal Section 5)
  zogratisReveal: number;// [0..1] Section 5 emergence locked to Phase 2 of ink spread
  zogratisScroll: number;// [0..1] gentle planetary globe rotation across Section 5
  activeSection: 0 | 1 | 2 | 3 | 4;
}

export function evaluateStoryTimeline(heights: number): StoryScrollState {
  const h = Math.max(0, heights);
  const heroEnd = STORY_UNITS.hero;
  const wallEnd = heroEnd + STORY_UNITS.profileStays;
  const overEnd = wallEnd + STORY_UNITS.over;
  const editorialEnd = overEnd + STORY_UNITS.editorial;
  const touchStart = editorialEnd + STORY_UNITS.touchIn;
  const touchEnd = touchStart + STORY_UNITS.touch;
  const inkEnd = touchEnd + STORY_UNITS.inkSpread;

  const progress = clamp(h / heroEnd, 0, 1);
  // Subtle orbit rotation builds as the cards land and continues smoothly through Section 2
  const slide = Math.max(0, (h - heroEnd * 0.65) / (STORY_UNITS.profileStays + heroEnd * 0.35));
  const over = clamp((h - wallEnd) / STORY_UNITS.over, 0, 1);
  const editorial = clamp((h - overEnd) / STORY_UNITS.editorial, 0, 1);
  const touchFade = smootherstepRange((h - editorialEnd) / STORY_UNITS.touchIn, [0, 1]);
  const touchProgress = clamp((h - touchStart) / STORY_UNITS.touch, 0, 1);
  const inkProgress = clamp((h - touchEnd) / STORY_UNITS.inkSpread, 0, 1);
  const zogratisReveal = clamp((inkProgress - 0.52) / 0.48, 0, 1);
  const zogratisScroll = clamp((h - inkEnd) / STORY_UNITS.zogratis, 0, 1);

  let activeSection: 0 | 1 | 2 | 3 | 4 = 0;
  if (inkProgress >= 0.56) {
    activeSection = 4;
  } else if (h >= editorialEnd + STORY_UNITS.touchIn * 0.5) {
    activeSection = 3;
  } else if (h >= wallEnd + STORY_UNITS.over * 0.65) {
    activeSection = 2;
  } else if (h >= heroEnd * 0.72) {
    activeSection = 1;
  }

  return {
    heights: h,
    progress,
    slide,
    over,
    editorial,
    touchFade,
    touchProgress,
    inkProgress,
    zogratisReveal,
    zogratisScroll,
    activeSection,
  };
}

export class StoryController {
  private readonly canvas: HTMLCanvasElement;
  private readonly wallEl: HTMLElement;
  private readonly categoriesEl: HTMLElement;
  private readonly characterImg: HTMLElement | null;
  private readonly zogratisImg: HTMLElement | null;

  private gl: StoryWebGLRenderer | null = null;
  private ringToWall: RingToWallScene | null = null;
  private categories: CategoriesScene | null = null;
  private zogratisGlobe: ZogratisGlobeScene | null = null;
  private aspects: number[] = [];
  private disposeAtlas: (() => void) | null = null;
  private nove2Layers: RiggedSpriteLayer[] = [];
  private nove2Aspect = 702 / 960;
  private nove2Time = 0;
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private earthTextures: EarthTextures | null = null;

  private viewW = 1440;
  private viewH = 900;
  private handScreenPos: [number, number] = [622, 336];
  private handRingRadius = 190;
  private pointer: PointerState = { x: 0, y: 0, vx: 0, vy: 0, active: false };
  private lastPointerX = 0;
  private lastPointerY = 0;
  private lastPointerTime = 0;
  private webglIdleCleared = false;

  constructor(canvas: HTMLCanvasElement, wallEl: HTMLElement, categoriesEl: HTMLElement) {
    this.canvas = canvas;
    this.wallEl = wallEl;
    this.categoriesEl = categoriesEl;
    this.characterImg = document.getElementById('hero-character-img');
    this.zogratisImg = document.getElementById('zogratis-character-img');
  }

  public async init(): Promise<void> {
    const atlas = await createPosterAtlas(8);
    this.aspects = atlas.aspects;
    this.disposeAtlas = atlas.dispose;

    this.gl = new StoryWebGLRenderer(this.canvas, atlas.texture, this.aspects);
    atlas.texture.anisotropy = Math.min(8, this.gl.renderer.capabilities.getMaxAnisotropy());
    // Sections 1 & 2 use the 9 regular editorial plates; Section 3 spotlights the 6 sequential story panels (1..5 + "...ME.")
    this.ringToWall = new RingToWallScene(this.aspects.slice(0, REGULAR_POSTER_COUNT));
    this.categories = new CategoriesScene(this.aspects, REGULAR_POSTER_COUNT, STORY_POSTER_INDICES);
    this.zogratisGlobe = new ZogratisGlobeScene();

    const maxAniso = Math.min(8, this.gl.renderer.capabilities.getMaxAnisotropy());
    const loader = new THREE.TextureLoader();

    // Load NOVE-2's 5 cleanly separated robe/cape/cord/body layers for Section 2's 2D cloth-rigged 3D center character
    const loadRigTex = (url: string) =>
      new Promise<THREE.Texture>((resolve, reject) => {
        loader.load(
          url,
          (tex) => {
            tex.colorSpace = THREE.NoColorSpace;
            tex.minFilter = THREE.LinearMipmapLinearFilter;
            tex.magFilter = THREE.LinearFilter;
            tex.generateMipmaps = true;
            tex.anisotropy = maxAniso;
            resolve(tex);
          },
          undefined,
          reject
        );
      });

    Promise.all(NOVE2_RIG_SPECS.map((s) => loadRigTex(s.src)))
      .then((textures) => {
        const refImg = textures[textures.length - 1]?.image;
        if (refImg && refImg.width && refImg.height) {
          this.nove2Aspect = refImg.width / refImg.height;
        }
        this.nove2Layers = textures.map((texture, i) => ({
          texture,
          motion: this.reducedMotion ? null : (NOVE2_RIG_SPECS[i].motion ?? null),
        }));
      })
      .catch((err) => {
        console.error('Failed to load NOVE-2 rigged layers:', err);
      });

    // Load NASA 2K Planet Earth textures (albedo, ocean specular, topographic normal, swirling clouds)
    const loadEarthTex = (url: string) =>
      new Promise<THREE.Texture>((resolve, reject) => {
        loader.load(
          url,
          (tex) => {
            tex.colorSpace = THREE.NoColorSpace;
            tex.wrapS = THREE.RepeatWrapping;
            tex.wrapT = THREE.ClampToEdgeWrapping;
            tex.minFilter = THREE.LinearMipmapLinearFilter;
            tex.magFilter = THREE.LinearFilter;
            tex.generateMipmaps = true;
            tex.anisotropy = maxAniso;
            resolve(tex);
          },
          undefined,
          reject
        );
      });

    Promise.all([
      loadEarthTex('/earth/earth_atmos_2048.jpg'),
      loadEarthTex('/earth/earth_specular_2048.jpg'),
      loadEarthTex('/earth/earth_normal_2048.jpg'),
      loadEarthTex('/earth/earth_clouds_1024.png'),
    ])
      .then(([day, specular, normal, clouds]) => {
        this.earthTextures = { day, specular, normal, clouds };
        this.gl?.setEarthTextures(this.earthTextures);
      })
      .catch((err) => {
        console.error('Failed to load Earth globe textures:', err);
      });

    this.resize();
    this.bindPointer();
  }

  private bindPointer() {
    const onMove = (e: PointerEvent) => {
      const now = performance.now();
      const dt = Math.max(0.004, (now - this.lastPointerTime) / 1000);
      if (this.pointer.active) {
        this.pointer.vx = (e.clientX - this.lastPointerX) / dt;
        this.pointer.vy = (e.clientY - this.lastPointerY) / dt;
      } else {
        this.pointer.vx = 0;
        this.pointer.vy = 0;
      }
      this.pointer.x = e.clientX;
      this.pointer.y = e.clientY;
      this.pointer.active = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.lastPointerTime = now;
    };
    const onLeave = () => {
      this.pointer.active = false;
      this.pointer.vx = 0;
      this.pointer.vy = 0;
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerleave', onLeave, { passive: true });
  }

  private measureRect(el: HTMLElement, fallback: Rect): Rect {
    const r = el.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return fallback;
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  }

  private computeHandRingAnchor(): RingAnchor {
    // Mobile viewport (<= 820px): center the grimoire boldly in the open hero space rather than anchoring to the bottom hand
    if (this.viewW <= 820) {
      const sx = this.viewW * 0.5;
      const sy = this.viewH * 0.455;
      const radius = clamp(Math.min(this.viewW * 0.385, this.viewH * 0.21), 132, 215);

      this.handScreenPos = [sx, sy];
      this.handRingRadius = radius;

      return {
        centre: [sx - this.viewW * 0.5, this.viewH * 0.5 - sy, 0],
        radius,
      };
    }

    // Source julius-hand.png natural aspect is 1024x576 (16:9).
    // Hand palm cup horizontal center = 43.0%, vertical levitation right above cupped fingers = 30.5%.
    const imgRatio = 1024 / 576;
    let drawLeft = 0;
    let drawTop = this.viewH - this.viewW / imgRatio;
    let drawW = this.viewW;
    let drawH = this.viewW / imgRatio;

    if (this.characterImg) {
      const r = this.characterImg.getBoundingClientRect();
      if (r.width > 20 && r.height > 20) {
        // Compute exact rendered image content rect under object-fit: cover, object-position: bottom center
        const boxRatio = r.width / r.height;
        if (boxRatio > imgRatio) {
          // Width-constrained: image fills width, vertically cropped from top (anchored to bottom)
          drawW = r.width;
          drawH = r.width / imgRatio;
          drawLeft = r.left;
          drawTop = r.bottom - drawH;
        } else {
          // Height-constrained: image fills height, horizontally centered
          drawH = r.height;
          drawW = r.height * imgRatio;
          drawLeft = r.left + (r.width - drawW) * 0.5;
          drawTop = r.top;
        }
      }
    }

    const sx = drawLeft + drawW * 0.435;
    const sy = drawTop + drawH * 0.375;
    const radius = clamp(drawW * 0.146, 82, 232);

    this.handScreenPos = [sx, sy];
    this.handRingRadius = radius;

    return {
      centre: [sx - this.viewW * 0.5, this.viewH * 0.5 - sy, 0],
      radius,
    };
  }

  private computeZogratisGlobeAnchor(): GlobeAnchor {
    // Source lucius-zogratis.png natural aspect is 1024x576 (16:9).
    // Reference placement (Image 2): globe centered at cx = 49.5% width, cy = 104.8% height,
    // radius = 21.8% width — nestled snugly beneath his cupped palm, pinky & outstretched thumb.
    const imgRatio = 1024 / 576;
    const isMobile = this.viewW <= 820;
    let drawW = this.viewW;
    let drawH = this.viewW / imgRatio;
    let drawLeft = 0;
    let drawTop = this.viewH - drawH;

    if (this.zogratisImg) {
      const r = this.zogratisImg.getBoundingClientRect();
      if (r.width > 20 && r.height > 20) {
        if (isMobile) {
          // Mobile uses object-fit: cover, object-position: bottom center
          const boxRatio = r.width / r.height;
          if (boxRatio > imgRatio) {
            drawW = r.width;
            drawH = r.width / imgRatio;
            drawLeft = r.left;
            drawTop = r.bottom - drawH;
          } else {
            drawH = r.height;
            drawW = r.height * imgRatio;
            drawLeft = r.left + (r.width - drawW) * 0.5;
            drawTop = r.top;
          }
        } else {
          drawLeft = r.left;
          drawTop = r.top;
          drawW = r.width;
          drawH = r.height;
        }
      }
    }

    const sx = drawLeft + drawW * 0.4951;
    const sy = drawTop + drawH * 1.052;
    const screenR = drawW * 0.218;

    // Exact perspective conversion from screen silhouette radius & center -> world coordinates at z = centerZ
    const dz = V - GLOBE_CFG.centerZ;
    const worldX = (sx - this.viewW * 0.5) * (dz / V);
    const worldY = (this.viewH * 0.5 - sy) * (dz / V);
    const k = screenR / V;
    const worldR = (dz * k) / Math.sqrt(1 + k * k);

    return {
      centre: [worldX, worldY, GLOBE_CFG.centerZ],
      radius: worldR,
      screenCentre: [sx, sy],
      screenRadius: screenR,
    };
  }

  public resize() {
    this.viewW = Math.max(1, window.innerWidth);
    this.viewH = Math.max(1, window.innerHeight);

    const wallFallback: Rect = {
      left: -115,
      top: 0,
      width: Math.min(825, this.viewW * 0.58),
      height: this.viewH,
    };
    const catFallback: Rect = {
      left: this.viewW * 0.55,
      top: 0,
      width: this.viewW * 0.45,
      height: this.viewH,
    };

    const wallBox = this.measureRect(this.wallEl, wallFallback);
    const catBox = this.measureRect(this.categoriesEl, catFallback);
    const handAnchor = this.computeHandRingAnchor();
    const globeAnchor = this.computeZogratisGlobeAnchor();

    this.gl?.resize(this.viewW, this.viewH);
    this.ringToWall?.resize(this.viewW, this.viewH, wallBox, handAnchor);
    this.categories?.resize(this.viewW, this.viewH, catBox);
    this.zogratisGlobe?.resize(this.viewW, this.viewH, globeAnchor);
  }

  public renderFrame(state: StoryScrollState, dt: number, footerFade: number) {
    if (!this.gl || !this.ringToWall || !this.categories) return;

    // Smoothly decay pointer velocity if mouse stops moving
    if (performance.now() - this.lastPointerTime > 48) {
      this.pointer.vx *= 0.82;
      this.pointer.vy *= 0.82;
    }

    // Ring post-processing radius/band locked directly to the hand-anchored circular ring
    const ringR = clamp(this.handRingRadius * 1.02, 74, 240);
    const ringA = clamp(this.handRingRadius * 0.36, 26, 86);

    let cards: CardPose[] = [];
    let lens: Lens = { zoom: 1, shift: [0, 0] };
    let clipRect: Rect = { left: 0, top: 0, width: this.viewW, height: this.viewH };
    let frameRect: Rect = this.ringToWall.getWallBox();
    let softEdge = 0;

    let post: PostParams = {
      appear: 0,
      prism: 0,
      edges: 1,
      R: ringR,
      a: ringA,
    };

    const wallEnd = STORY_UNITS.hero + STORY_UNITS.profileStays;
    const overEnd = wallEnd + STORY_UNITS.over;
    let centerSprite: CenterSprite | null = null;
    let earthPose: EarthPose | null = null;

    if (state.heights <= wallEnd) {
      // Section 1 (Hand-Anchored Circular Ring -> Explosion) + Section 2 (High-Angle Orbit Ring Around NOVE-2)
      this.categories.resetOverPairing();
      const res = this.ringToWall.step(state.progress, state.slide, dt, this.pointer);
      cards = res.cards;
      lens = res.lens;
      clipRect = res.clipRect;
      frameRect = this.ringToWall.getWallBox();
      softEdge = res.softEdge;

      // Materialize cloth-rigged NOVE-2 smoothly into the open 3D orbit center right after the Hero ring clears
      const noveIn = smootherstepRange(state.progress, [0.54, 0.86]);
      if (this.nove2Layers.length > 0 && noveIn > 0.004) {
        this.nove2Time += Math.min(0.05, Math.max(0, dt));
        const dz = V - ORBIT_CFG.centerZ;
        const scale = 0.90 + 0.10 * noveIn;
        const isMobile = this.viewW <= 820;
        const screenFrac = isMobile ? 0.46 : 0.67;
        const worldH = screenFrac * this.viewH * (dz / V) * scale;
        const worldW = worldH * this.nove2Aspect;
        const baseY = isMobile ? -12 : -28 * clamp(this.viewH / 900, 0.85, 1.25);
        const riseY = (1 - noveIn) * -28;
        centerSprite = {
          layers: this.nove2Layers,
          at: [0, (baseY + riseY) * (dz / V), ORBIT_CFG.centerZ],
          width: worldW,
          height: worldH,
          opacity: noveIn,
          zSplit: ORBIT_CFG.centerZ,
          time: this.nove2Time,
        };
      }

      const landT = smootherstepRange(state.progress, HERO_TIMELINE.land);
      const cx = this.handScreenPos[0] + (this.viewW * 0.5 - this.handScreenPos[0]) * landT;
      const cy = this.handScreenPos[1] + (this.viewH * 0.5 - this.handScreenPos[1]) * landT;
      post = {
        appear: 0,
        prism: (0.035 + 0.11 * Math.sin(Math.PI * landT)) * (1 - landT),
        edges: 1.0 - 0.15 * landT,
        R: ringR,
        a: ringA,
        centre: [cx, cy],
      };
    } else if (state.heights < overEnd) {
      // Transition from Section 2 Orbit Ring Around NOVE-2 -> Section 3 Identity Carousel
      const wallStep = this.ringToWall.step(1, state.slide, dt, this.pointer);
      const res = this.categories.stepOver(
        state.over,
        wallStep.cards,
        wallStep.lens,
        this.ringToWall.getWallBox(),
        dt
      );
      cards = res.cards;
      lens = res.lens;
      clipRect = res.clipRect;
      frameRect = this.categories.getBox();
      softEdge = 0;

      // Fade cloth-rigged NOVE-2 out smoothly as the orbiting pages unfurl into the full-page Section 3 masonry grid
      const noveOut = 1 - smootherstepRange(state.over, [0.0, 0.30]);
      if (this.nove2Layers.length > 0 && noveOut > 0.004) {
        this.nove2Time += Math.min(0.05, Math.max(0, dt));
        const dz = V - ORBIT_CFG.centerZ;
        const isMobile = this.viewW <= 820;
        const screenFrac = isMobile ? 0.46 : 0.67;
        const recede = 0.88 + 0.12 * noveOut;
        const worldH = screenFrac * this.viewH * (dz / V) * recede;
        const worldW = worldH * this.nove2Aspect;
        const baseY = isMobile ? -12 : -28 * clamp(this.viewH / 900, 0.85, 1.25);
        centerSprite = {
          layers: this.nove2Layers,
          at: [0, baseY * (dz / V), ORBIT_CFG.centerZ],
          width: worldW,
          height: worldH,
          opacity: noveOut,
          zSplit: ORBIT_CFG.centerZ,
          time: this.nove2Time,
        };
      }

      post = {
        appear: 0,
        prism: 0,
        edges: 0.85 * (1 - state.over) + 0.65 * state.over,
        R: ringR,
        a: ringA,
      };
    } else if (state.inkProgress >= 0.52 && footerFade < 0.995 && this.zogratisGlobe) {
      // Section 5: ZOGRATIS — 3D Planet Earth cradled inside Lucius's hand with constantly active electric-blue glitching aura
      earthPose = this.zogratisGlobe.step(
        state.zogratisReveal,
        state.zogratisScroll,
        dt,
        this.pointer,
        footerFade
      );
      cards = [];
      lens = { zoom: 1, shift: [0, 0] };
      clipRect = { left: 0, top: 0, width: this.viewW, height: this.viewH };
      frameRect = clipRect;
      softEdge = 0;

      post = {
        appear: 0,
        prism: 0.16,
        edges: 0,
        R: earthPose.screenRadius,
        a: earthPose.screenRadius * 0.28,
        centre: earthPose.screenCentre,
        blueAura: true,
        time: earthPose.time,
        groundColor: [0, 0, 0],
      };
    } else if (state.touchFade >= 0.995 || footerFade >= 0.995) {
      // Section 4 active (Remotion manga video) or Contact page active: clear WebGL2 once and idle GPU
      if (!this.webglIdleCleared) {
        this.gl.clear();
        this.webglIdleCleared = true;
      }
      return;
    } else {
      // Section 3: Full-Page Editorial Masonry Card-Flash Sequence
      const res = this.categories.stepEditorial(state.editorial, dt);
      cards = res.cards;
      lens = res.lens;
      clipRect = res.clipRect;
      frameRect = this.categories.getBox();
      softEdge = 0;

      // Fade Section 3 cards cleanly as Section 4's manga sequence dissolves in (or into footer)
      const fadeOut = clamp(Math.max(state.touchFade, footerFade), 0, 1);
      if (fadeOut > 0.001) {
        const keep = 1 - fadeOut;
        cards = cards.map((c) => ({
          ...c,
          haze: Math.min(1, c.haze + fadeOut),
          shows: (c.shows ?? 1) * keep,
        }));
      }

      post = {
        appear: 0,
        prism: 0,
        edges: 0.65 * (1 - fadeOut),
        R: ringR,
        a: ringA,
      };
    }

    this.webglIdleCleared = false;
    const sorted = sortCardsBackToFront(cards, this.aspects, lens, this.viewW, this.viewH);

    this.gl.render(
      sorted,
      lens,
      { box: clipRect, frame: frameRect, round: 0, softEdge },
      post,
      this.pointer,
      dt,
      centerSprite,
      earthPose
    );
  }

  public dispose() {
    this.gl?.dispose();
    this.disposeAtlas?.();
    for (const l of this.nove2Layers) l.texture.dispose();
    this.earthTextures?.day.dispose();
    this.earthTextures?.specular.dispose();
    this.earthTextures?.normal.dispose();
    this.earthTextures?.clouds.dispose();
  }
}
