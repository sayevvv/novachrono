import {
  AirState,
  CardPose,
  Lens,
  Quat,
  Rect,
  V,
  Vec2,
  Vec3,
  aspectToShape,
  blendCardAir,
  clamp,
  lerp,
  projectPoint,
  quatFromEuler,
  quatMul,
  quatSlerp,
  relaxAir,
  smootherstep,
  smootherstepRange,
  softRamp,
  stepAir,
  unprojectPoint,
} from './math';

export interface FormationCard {
  key: number;
  picture: number;
  at: Vec3;
  q: Quat;
  size: number;
  haze: number;
  shape: Vec2 | null;
  bend?: number;
  shows?: number;
  layer?: number;
}

const KEY_BASE = 30_000_000;
const DEG = Math.PI / 180;

const shiftZ = ([x, y, z]: Vec3): Vec3 => [x, y, V + z];
const posMod = (a: number, n: number) => ((a % n) + n) % n;

function mulberry(seed: number): () => number {
  let t = seed | 0;
  return () => {
    t = (t + 0x6d2b79f5) | 0;
    let e = t;
    e = Math.imul(e ^ (e >>> 15), e | 1);
    e ^= e + Math.imul(e ^ (e >>> 7), e | 61);
    return ((e ^ (e >>> 14)) >>> 0) / 4294967296;
  };
}

function computeBaseBox(w: number, h: number): { base: { width: number; height: number }; zoom: number } {
  const m = Math.max(1, Math.min(w, h));
  return {
    base: { width: (1080 * w) / m, height: (1080 * h) / m },
    zoom: m / 1080,
  };
}

// =============================================================================
// Full-Page Editorial Masonry Card-Flash Sequence
// Spans edge-to-edge across the entire viewport (100vw x 100svh), flashing
// through 6 distinct featured posters with crisp focus beats, 3D depth-parallax
// pullbacks, subtle editorial perspective tilt, and staggered surrounding columns.
// =============================================================================

interface EditorialGridSampler {
  sample: (stepPos: number, liveClock: number, extraPullBack?: number) => FormationCard[];
  routeLength: number;
}

function makeEditorialGrid(
  aspects: number[],
  regularCount: number,
  storyPics: readonly number[],
  base: { width: number; height: number },
  isMobile: boolean
): EditorialGridSampler {
  // Curated 6-card chronological story route across the 7x7 staggered masonry grid:
  // Cards 1..5 flash sequentially through the 5 Julius story images; Card 6 lands on "...ME."
  const cfg = {
    route: [
      { c: 3, r: 3 }, // Card 1: Young Captain Julius (glowing forehead mark)
      { c: 2, r: 1 }, // Card 2: Captain Julius recruiting young Yami
      { c: 4, r: 2 }, // Card 3: 28th Wizard King Julius holding baby Charmy
      { c: 1, r: 4 }, // Card 4: Patry piercing Wizard King Julius with light sword
      { c: 3, r: 5 }, // Card 5: Reborn young Julius waving in forest
      { c: 6, r: 0 }, // Card 6 (LAST PAPER): "...ME." finale reveal
    ],
    fill: isMobile ? 84 : 80, // Focused poster fills ~80% of viewport height so columns frame all 4 edges
    gap: 3.4,                 // Crisp architectural white gap between masonry cards
    pullBack: 2.05,           // Dramatic 3D pullback during card-to-card swoops
    depth: 82,                // Rich Z-depth separation across surrounding columns while panning
    seed: 7,
  };

  const N = 7;
  const U = 1000;
  const numPics = Math.max(1, Math.min(regularCount, aspects.length));
  const grid = new Array<number>(49).fill(-1);
  const used = new Array<number>(numPics).fill(0);

  // Map each of the 6 exact primary route cells exclusively to its sequential story image (never tiled elsewhere!)
  const storyCellMap = new Map<string, { pic: number; order: number }>();
  for (let i = 0; i < cfg.route.length; i++) {
    const pt = cfg.route[i];
    const pic = storyPics[i];
    if (pic !== undefined && pic >= 0 && pic < aspects.length) {
      storyCellMap.set(`${pt.c},${pt.r}`, { pic, order: i });
    }
  }

  const atBaseGrid = (c: number, r: number) => grid[posMod(r, N) * N + posMod(c, N)];
  let cursor = 0;
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const ortho = [atBaseGrid(c - 1, r), atBaseGrid(c + 1, r), atBaseGrid(c, r - 1), atBaseGrid(c, r + 1)];
      const diag = [
        atBaseGrid(c - 1, r - 1),
        atBaseGrid(c + 1, r - 1),
        atBaseGrid(c - 1, r + 1),
        atBaseGrid(c + 1, r + 1),
      ];
      let best = 0;
      let bestScore = Infinity;
      for (let k = 0; k < numPics; k++) {
        const cand = (cursor + k) % numPics;
        const score =
          ortho.filter((x) => x === cand).length * 1000 +
          diag.filter((x) => x === cand).length * 100 +
          used[cand];
        if (score < bestScore) {
          best = cand;
          bestScore = score;
        }
      }
      grid[r * N + c] = best;
      used[best]++;
      cursor = (best + 1) % numPics;
    }
  }

  // Exact cell lookup: each of the 6 story panels appears ONLY on its unique route slot, never duplicated in background tiling
  const picAtCell = (c: number, r: number): number => {
    const hit = storyCellMap.get(`${c},${r}`);
    if (hit !== undefined) return hit.pic;
    return atBaseGrid(c, r);
  };

  const gapPx = (cfg.gap / 100) * U;
  const baseCellH = (c: number, r: number) => U / aspects[picAtCell(c, r)];
  const cols = Array.from({ length: N }, (_, c) => {
    const middles: number[] = [];
    let y = -baseCellH(c, 0) / 2;
    for (let r = 0; r < N; r++) {
      middles.push(y + baseCellH(c, r) / 2);
      y += baseCellH(c, r) + gapPx;
    }
    return { middles, total: y + baseCellH(c, 0) / 2 };
  });

  const rng = mulberry(cfg.seed);
  const avgH = cols.reduce((acc, col) => acc + col.total, 0) / N / N;
  const colJitter = cols.map(() => (rng() - 0.5) * avgH * 0.92);
  const stepX = U + gapPx;

  const cellPos = (c: number, r: number): Vec2 => {
    const col = cols[posMod(c, N)];
    const y = col.middles[posMod(r, N)] + Math.floor(r / N) * col.total;
    return [c * stepX, colJitter[posMod(c, N)] - y];
  };

  const zRand = Array.from({ length: 49 }, (_, i) => -1 + (2 * i) / 48);
  const rng2 = mulberry(cfg.seed);
  for (let i = zRand.length - 1; i > 0; i--) {
    const j = Math.floor(rng2() * (i + 1));
    [zRand[i], zRand[j]] = [zRand[j], zRand[i]];
  }
  const layers = zRand.map((v) => zRand.filter((x) => x < v).length);

  const distFor = (pt: { c: number; r: number }) => {
    const h = U / aspects[picAtCell(pt.c, pt.r)];
    return (V / (cfg.fill / 100)) * Math.max(U / base.width, h / base.height);
  };

  const maxCellH = Math.max(...Array.from({ length: 49 }, (_, i) => baseCellH(i % N, Math.floor(i / N))));
  const len = cfg.route.length;

  return {
    routeLength: len,
    sample(stepPos: number, liveClock: number, extraPullBack = 1): FormationCard[] {
      // Clamp cleanly across [0, len - 1] so Card 1 starts at 0 and the last paper ("...ME.") finishes cleanly at len - 1
      const u = clamp(stepPos, 0, len - 1);
      const atEnd = u >= len - 1 - 1e-5;
      const idx = atEnd ? len - 1 : Math.floor(u);
      const fracRaw = atEnd ? 0 : clamp(u - idx, 0, 1);

      // Crisp focus beat (0.00..0.26) so each card flashes cleanly in front of the viewer,
      // followed by a silky 3D depth-parallax swoop (0.26..1.00) to the next poster
      const dwellEnd = 0.26;
      const moveT = atEnd || fracRaw <= dwellEnd ? 0 : smootherstep((fracRaw - dwellEnd) / (1 - dwellEnd));
      const liveBreath = Math.sin(liveClock * 1.45) * 0.014;
      const dwellBreath = atEnd
        ? liveBreath
        : fracRaw <= dwellEnd
          ? Math.sin((fracRaw / dwellEnd) * Math.PI) * 0.018
          : 0;

      const a = cfg.route[idx];
      const b = cfg.route[Math.min(len - 1, idx + 1)];
      const [ax, ay] = cellPos(a.c, a.r);
      const [bx, by] = cellPos(b.c, b.r);
      const da = distFor(a);
      const db = distFor(b);

      const wave = Math.sin(Math.PI * moveT);
      const camX = ax + (bx - ax) * moveT;
      const camY = ay + (by - ay) * moveT;
      const distance =
        da * (db / da) ** moveT * (1 + (cfg.pullBack - 1) * wave - dwellBreath) * extraPullBack;

      // Subtle tactile editorial perspective bank + living subtle sway
      const dxDir = Math.sign(bx - ax) || 1;
      const dyDir = Math.sign(by - ay) || 1;
      const phase = stepPos * 1.15 + liveClock * 0.45;
      const ambientRoll = Math.sin(phase) * (atEnd ? 0.55 : 0.9) * DEG;
      const bankYaw = -dxDir * 3.4 * DEG * wave + Math.cos(phase * 0.78) * (atEnd ? 0.9 : 1.3) * DEG;
      const bankPitch = dyDir * 2.2 * DEG * wave - (atEnd ? 0.7 : 1.1) * DEG;
      const cardQ = quatMul(quatFromEuler(bankPitch, bankYaw, 0), quatFromEuler(0, 0, ambientRoll));

      // Include a subtle global depth parallax during transition pullbacks too
      const effWave = clamp(wave + (extraPullBack - 1) * 0.75, 0, 1.15);
      const farDist = distance + (cfg.depth / 100) * 0.5 * distance * effWave;
      const spanX = (base.width * farDist) / V + U * 1.35;
      const spanY = (base.height * farDist) / V + maxCellH * 1.25;
      const out: FormationCard[] = [];

      for (let c = Math.floor((camX - spanX) / stepX); c <= Math.ceil((camX + spanX) / stepX); c++) {
        const y0 = cellPos(c, 0)[1];
        const avgRow = cols[posMod(c, N)].total / N;
        const rLo = Math.floor((y0 - (camY + spanY)) / avgRow) - 2;
        const rHi = Math.ceil((y0 - (camY - spanY)) / avgRow) + 2;
        for (let r = rLo; r <= rHi; r++) {
          const idx49 = posMod(r, N) * N + posMod(c, N);
          const [px, py] = cellPos(c, r);
          const storyHit = storyCellMap.get(`${c},${r}`);
          const pic = picAtCell(c, r);
          const pz = (cfg.depth / 100) * 0.5 * distance * zRand[idx49] * effWave + (storyHit ? 4 : 0);
          const [sw, sh] = aspectToShape(aspects[pic]);
          const size = U / sw;
          const at = shiftZ([px - camX, py - camY, pz - distance]);
          const scale = V / Math.max(1, V - at[2]);
          if (
            Math.abs(at[0] * scale) - (sw * size * scale) / 2 < base.width * 0.68 &&
            Math.abs(at[1] * scale) - (sh * size * scale) / 2 < base.height * 0.68
          ) {
            out.push({
              key: KEY_BASE + 10_000_000 + (c + 1000) * 2000 + (r + 1000),
              picture: pic,
              at,
              q: cardQ,
              size,
              haze: 0,
              shape: null,
              layer: storyHit ? 54 + storyHit.order : layers[idx49],
            });
          }
        }
      }
      return out;
    },
  };
}

// =============================================================================
// Section 3 Full-Page Editorial Masonry Sequence & Smooth 2 -> 3 Handoff
// =============================================================================

export class CategoriesScene {
  private readonly aspects: number[];
  private readonly regularCount: number;
  private readonly storyPics: readonly number[];
  private viewW = 1440;
  private viewH = 900;
  private box: Rect = { left: 0, top: 0, width: 1440, height: 900 };
  private zoom = 1;
  private editorialGrid: EditorialGridSampler | null = null;
  private airMap = new Map<number, AirState>();
  private overPairing: Map<number, number> | null = null;
  private clock = 0;

  // Scroll drives cleanly through all 5 hops (Card 1 -> Card 6 "...ME." finale) across the first 88% of Section 3,
  // then holds cleanly on the "...ME." finale for the closing beat before Section 4
  private readonly scrollCardSpan = 5.0;

  constructor(aspects: number[], regularCount = aspects.length, storyPics: readonly number[] = []) {
    this.aspects = aspects;
    this.regularCount = regularCount;
    this.storyPics = storyPics;
  }

  public resetOverPairing() {
    this.overPairing = null;
    this.clock = 0;
  }

  public resize(viewW: number, viewH: number, _box?: Rect) {
    this.viewW = Math.max(1, viewW);
    this.viewH = Math.max(1, viewH);
    // Span Section 3 edge-to-edge across the full viewport
    this.box = { left: 0, top: 0, width: this.viewW, height: this.viewH };
    const { base, zoom } = computeBaseBox(this.viewW, this.viewH);
    this.zoom = zoom;
    this.editorialGrid = makeEditorialGrid(
      this.aspects,
      this.regularCount,
      this.storyPics,
      base,
      this.viewW <= 820
    );
    this.airMap.clear();
    this.overPairing = null;
  }

  public getLens(): Lens {
    return {
      zoom: this.zoom,
      shift: [0, 0],
    };
  }

  public getBox(): Rect {
    return this.box;
  }

  private toCardPose(c: FormationCard, lens: Lens): CardPose {
    return {
      key: c.key,
      picture: c.picture,
      at: c.at,
      q: c.q,
      size: c.size,
      bend: c.bend ?? 0,
      axis: 0,
      flutter: 0,
      phase: 0,
      corner: 0,
      clip: 0, // Full-viewport unclipped!
      haze: c.haze,
      shows: c.shows ?? 1,
      shape: c.shape,
      lens,
      layer: c.layer,
    };
  }

  private sampleEditorial(stepPos: number, lens: Lens, extraPullBack = 1): CardPose[] {
    if (!this.editorialGrid) return [];
    return this.editorialGrid.sample(stepPos, this.clock, extraPullBack).map((c) => this.toCardPose(c, lens));
  }

  /**
   * Ultra-smooth Section 2 (12 curved orbiting pages around NOVE-2)
   * -> Section 3 (Full-Page Editorial Masonry Card-Flash Sequence) transition (`over` in [0, 1]).
   *
   * - Matches the 12 orbiting cards cleanly to the 12 most central masonry slots
   *   (prioritizing same poster + shortest screen distance so zero cards cross awkwardly or pop textures).
   * - Unbends cards smoothly from cylinder curvature (`bend -> 0`) into the monumental masonry grid
   *   while the surrounding full-bleed peripheral columns emerge softly out of 3D depth.
   */
  public stepOver(
    over: number,
    orbitCards: CardPose[],
    orbitLens: Lens,
    _wallBox: Rect,
    dt: number
  ): { cards: CardPose[]; lens: Lens; clipRect: Rect } {
    // Advance ambient breathing clock gently while keeping Card 1 dead-center at stepPos = 0 for a zero-jump handoff
    this.clock += dt;

    const catLens = this.getLens();
    // Slight spatial pullback arc during mid-transition so the full masonry grid opens dramatically
    // before settling cleanly forward into Featured Card #1 at over = 1
    const entryPull = 1 + 0.48 * Math.sin(Math.PI * smootherstepRange(over, [0.12, 1.0]));
    const targetCards = this.sampleEditorial(0, catLens, entryPull);

    // Sort target masonry cards by distance from viewport center so the 12 hero/surrounding cards
    // are driven directly by the 12 arriving orbiting cards
    const cx = this.viewW * 0.5;
    const cy = this.viewH * 0.5;
    const targetWithScreen = targetCards.map((c) => {
      const proj = projectPoint(c.at, catLens, this.viewW, this.viewH);
      const dist = Math.hypot(proj[0] - cx, proj[1] - cy);
      return { card: c, proj, dist };
    });
    targetWithScreen.sort((a, b) => a.dist - b.dist);

    const matchedCount = Math.min(orbitCards.length, targetWithScreen.length);
    const centralTargets = targetWithScreen.slice(0, matchedCount);

    // Project Section 2 orbit cards once
    const srcProjected = orbitCards.map((c) => ({
      card: c,
      proj: projectPoint(c.at, orbitLens, this.viewW, this.viewH),
      used: false,
    }));

    // Lock the orbitKey -> targetKey pairing when entering the transition so cards NEVER swap
    // slots mid-flight even as the Section 2 orbit continues moving smoothly
    if (!this.overPairing || this.overPairing.size !== matchedCount) {
      const pairing = new Map<number, number>();
      for (const dst of centralTargets) {
        let bestIdx = -1;
        let bestCost = Infinity;
        for (let j = 0; j < srcProjected.length; j++) {
          if (srcProjected[j].used) continue;
          const d = Math.hypot(srcProjected[j].proj[0] - dst.proj[0], srcProjected[j].proj[1] - dst.proj[1]);
          const samePicBonus = srcProjected[j].card.picture === dst.card.picture ? 0.55 : 1.0;
          const cost = d * samePicBonus;
          if (cost < bestCost) {
            bestCost = cost;
            bestIdx = j;
          }
        }
        if (bestIdx >= 0) {
          srcProjected[bestIdx].used = true;
          pairing.set(srcProjected[bestIdx].card.key, dst.card.key);
        }
      }
      this.overPairing = pairing;
    }

    const targetByKey = new Map(targetWithScreen.map((t) => [t.card.key, t]));
    const matchedTargetKeys = new Set<number>();
    const pairs: { src: (typeof srcProjected)[number]; dst: (typeof targetWithScreen)[number] }[] = [];

    for (const src of srcProjected) {
      const targetKey = this.overPairing.get(src.card.key);
      if (targetKey !== undefined) {
        const dst = targetByKey.get(targetKey);
        if (dst) {
          pairs.push({ src, dst });
          matchedTargetKeys.add(dst.card.key);
        }
      }
    }
    // Sort pairs concentrically from center outward so the full-page masonry grid blooms symmetrically
    pairs.sort((a, b) => a.dst.dist - b.dst.dist);
    const peripheralTargets = targetWithScreen.filter((t) => !matchedTargetKeys.has(t.card.key));

    const out: CardPose[] = [];

    // 1. Peripheral masonry cards (far left/right/top/bottom full-page columns) rise smoothly
    //    forward out of depth & paper haze so the full-width wall is 100% seamless by over = 1
    for (let i = 0; i < peripheralTargets.length; i++) {
      const { card: dst, dist } = peripheralTargets[i];
      const normDist = clamp(dist / Math.max(1, Math.hypot(cx, cy)), 0, 1);
      const start = 0.34 + normDist * 0.22;
      const u = smootherstepRange(over, [start, Math.min(0.98, start + 0.42)]);
      if (u <= 0.004) continue;
      const depthLift = (1 - u) * 580;
      out.push({
        ...dst,
        at: [dst.at[0], dst.at[1], dst.at[2] - depthLift],
        haze: clamp((1 - u) * 0.95, 0, 1),
        shows: u,
        lens: catLens,
      });
    }

    // 2. The 12 orbiting cards smoothly unfurl, flatten their cylindrical bend, and glide
    //    into the central masonry slots (center hero card + immediate 4-sided neighbors!)
    for (let i = 0; i < pairs.length; i++) {
      const { src, dst } = pairs[i];
      const stagger = (i / Math.max(1, pairs.length)) * 0.18;
      const u = softRamp(clamp((over - stagger) / 0.78, 0, 1), 0.28);

      const p0 = src.proj;
      const p1 = dst.proj;
      const arcZ = Math.sin(Math.PI * u) * 0.10;
      const sx = lerp(p0[0], p1[0], u);
      const sy = lerp(p0[1], p1[1], u) - Math.sin(Math.PI * u) * 42;
      const invZ = lerp(p0[2], p1[2], u) * (1 + arcZ);
      const screenSize = lerp(src.card.size * p0[2], dst.card.size * p1[2], u);

      const blendLens: Lens = {
        zoom: orbitLens.zoom * (catLens.zoom / orbitLens.zoom) ** u,
        shift: [
          lerp(orbitLens.shift[0], catLens.shift[0], u),
          lerp(orbitLens.shift[1], catLens.shift[1], u),
        ],
      };
      const at = unprojectPoint([sx, sy, invZ], blendLens, this.viewW, this.viewH);
      const q = quatSlerp(src.card.q, dst.card.q, smootherstepRange(u, [0.08, 0.92]));
      const size = screenSize / Math.max(1e-6, invZ);
      const [s0w, s0h] = src.card.shape ?? aspectToShape(this.aspects[src.card.picture]);
      const [s1w, s1h] = dst.card.shape ?? aspectToShape(this.aspects[dst.card.picture]);

      // Swap picture cleanly at the peak of motion blur/bend if the matched slot had a different poster
      const pic = u < 0.45 ? src.card.picture : dst.card.picture;

      out.push({
        key: dst.card.key,
        picture: pic,
        at,
        q,
        size,
        bend: lerp(src.card.bend, 0, smootherstepRange(u, [0.0, 0.78])),
        axis: 0,
        flutter: 0,
        phase: 0,
        corner: lerp(src.card.corner, 0, u),
        clip: 0,
        haze: lerp(src.card.haze, dst.card.haze, u),
        shows: 1,
        shape: [lerp(s0w, s1w, u), lerp(s0h, s1h, u)],
        lens: blendLens,
        layer: dst.card.layer,
      });
    }

    const cards = this.applyAir(out, dt, lerp(0.42, 0.16, smootherstepRange(over, [0.65, 1.0])));
    return { cards, lens: catLens, clipRect: this.box };
  }

  /**
   * Drives the Full-Page Section 3 Editorial Masonry Sequence (`editorialProgress` in [0, 1]).
   * Advances smoothly across Cards 1..5 and settles cleanly on the final "...ME." paper across [0.86..1.0].
   */
  public stepEditorial(
    editorialProgress: number,
    dt: number
  ): { cards: CardPose[]; lens: Lens; clipRect: Rect } {
    this.clock += dt;
    const lens = this.getLens();
    const seqT = clamp(editorialProgress / 0.86, 0, 1);

    const stepPos = seqT * this.scrollCardSpan;
    const rawCards = this.sampleEditorial(stepPos, lens, 1);
    const cards = this.applyAir(rawCards, dt, 0.24);
    return { cards, lens, clipRect: this.box };
  }

  private applyAir(raw: CardPose[], dt: number, scale = 0.24): CardPose[] {
    const effDt = Math.min(Math.max(dt, 1 / 120), 0.05);
    const nextAir = new Map<number, AirState>();
    const out = raw.map((card) => {
      const prev = this.airMap.get(card.key);
      const stepped = prev
        ? stepAir(prev, card.at, card.q, effDt, scale)
        : relaxAir(
            { at: card.at, bend: 0, bends: 0, axis: 0, flutter: 0, flutters: 0, phase: 0 },
            card.at,
            effDt
          );
      const [bent, state] = blendCardAir(card, stepped, effDt);
      nextAir.set(card.key, state);
      return bent;
    });
    this.airMap = nextAir;
    return out;
  }
}
