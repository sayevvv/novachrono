import {
  AirState,
  CardPose,
  GrimoireSheetSpec,
  Lens,
  Quat,
  Rect,
  V,
  Vec2,
  Vec3,
  aspectToShape,
  basisToQuat,
  blendCardAir,
  clamp,
  cross3,
  dot3,
  hermite5,
  hermite5U,
  hermite5W,
  lerp,
  norm3,
  quatConj,
  quatFromAxisAngleVec,
  quatFromEuler,
  quatMul,
  quatRotate,
  quatSlerp,
  relaxAir,
  seedRng,
  smootherstep,
  smootherstepRange,
  stepAir,
} from './math';

// =============================================================================
// Section 1: Hand-Anchored Circular Centered Motion Ring (56 tight tall+wide pages)
// -> Premotio Quintic Hermite 3D Explosion with Aerodynamic Paper Bending
// -> Section 2: High-Angle Cylindrical Orbit Ring Encircling NOVE-2 (Julius)
// =============================================================================

const DEG = Math.PI / 180;

export const RING_CFG = {
  inner: 0.28,
  above: 22 * DEG,
  nearest: 3.2,
  wide: 0.29,
  high: 0.25,
  count: 56,
  cardShape: [1.0, 1.18] as Vec2,
  paperCorner: 0.008, // Crisp real grimoire page corners (vs rounded UI card)
};

// Aerodynamic wind parameters for Julius's coverless circular grimoire in Section 1:
// Every page trails smoothly behind its continuous spin in nested parallel paper ribbons, while
// a gentle forward-downward breeze radiating across Julius's open grimoire naturally flexes both
// the left/front-left top-left corners and right-arc upper-outer corners forward & downward with
// elastic wind-restriction breathing, keeping front/back edge-on leaves sleek and dog-ear free.
export const GRIMOIRE_WIND_CFG = {
  windDir: norm3([0.12, -0.32, 0.94]),
  baseSpineBend: 0.16,
  windSpineBend: 0.025,
  gustSpineBend: 0.02,
  baseCornerCurl: 0.04,
  windCornerCurl: 0.82,
  gustCornerCurl: 0.075,
  baseFlutter: 0.011,
  windFlutter: 0.012,
  waveSpeed: 2.55,
};

// High-angle orbiting carousel around NOVE-2 framing monumental "28th  WIZARD" (top-left) & "KING" (bottom-right):
// +36° pitch so back pages glide cleanly behind Julius's head and front pages sweep in front of his boots,
// with +10° diagonal roll raising the right arc and dipping the left arc.
export const ORBIT_CFG = {
  count: 12,
  fill: 0.76,
  tip: 36 * DEG,
  roll: 10 * DEG,
  centerZ: -370,
  centerYOffset: 26,
  idleOmega: 0.22, // Continuous hypnotic orbit around NOVE-2 (rad/s)
  scrollTurns: 0.55, // Extra orbit rotation when scrolling through Section 2
  corner: 0.015,
};

export const FLY_CFG = {
  spin: 0.34,
  lies: 0.78,
  left: 0.22,
  over: 0.92,
  sway: 4.5 * DEG,
  swings: 0.9,
  drift: 0.032,
};

export const HERO_TIMELINE = {
  scroll: 2.65,
  ringHoldEnd: 0.02,
  land: [0.08, 0.94] as const,
  fly: 0.50,
  mask: [0.64, 0.96] as const,
  heroTextOut: [0.02, 0.36] as const,
  profileTextIn: [0.54, 0.88] as const,
};

const BURST_MARGIN = 14;
const BURST_SLIDES = 8;
const IDLE_OMEGA = 0.66;       // 3x faster continuous Hero grimoire spin (3 * 0.22 rad/s)
const HOVER_SLOW_OMEGA = 0.14; // Smooth decelerated inspection speed when hovering over the grimoire
const RING_KEY_BASE = 10_000_000;
const ORBIT_KEY_BASE = 20_000_000;

export interface RingAnchor {
  centre: Vec3;
  radius: number;
}

export interface RingGeom {
  centre: Vec3;
  axis: Vec3;
  front: Vec3;
  side: Vec3;
  radius: number;
  count: number;
  width: number;
}

export interface OrbitGeom {
  centre: Vec3;
  tiltQ: Quat;
  radius: number;
  cardW: number;
  bend: number;
  count: number;
}

interface ThrownState {
  at: Vec3;
  velocity: Vec3;
  curve: Vec3;
  q: Quat;
  spin: Vec3;
}

interface ReleaseSchedule {
  n: number;
  goes: number[];
  slides: number[];
  lets: number[];
  gate: number;
  scrollTurn: (p: number) => number;
  scrollPace: (p: number) => number;
}

interface PageTrait {
  stiffness: number;
  hingeShift: number;
  phaseOffset: number;
  heightJitter: number;
  radialJitter: number;
  pitchJitter: number;
}

interface CastPlan {
  ring: RingGeom;
  orbit: OrbitGeom;
  schedule: ReleaseSchedule;
  keys: number[];
  pictures: number[];
  traits: PageTrait[];
  orbitSlot: number[]; // 0..ORBIT_CFG.count-1 for cards that lock into orbit; -1 for outward burst scatter cards
  scatterTarget: Vec3[]; // Off-screen dramatic burst target for non-orbiting cards
}

// --- Hero Hand-Ring Geometry ---

export function buildRing(
  viewW: number,
  viewH: number,
  count: number,
  anchor?: RingAnchor | null
): RingGeom {
  const wideFactor = viewW <= 820 ? 0.34 : RING_CFG.wide;
  const defaultRadius = Math.min(wideFactor * viewW, RING_CFG.high * viewH, V / RING_CFG.nearest);
  const radius = anchor ? anchor.radius : defaultRadius;
  const centre: Vec3 = anchor ? anchor.centre : [0, Math.round(viewH * 0.14), 0];
  const q = quatFromEuler(RING_CFG.above, 0, 0);
  return {
    centre,
    axis: quatRotate(q, [0, 1, 0]),
    front: quatRotate(q, [0, 0, 1]),
    side: [1, 0, 0],
    radius,
    count,
    width: (1 - RING_CFG.inner) * radius,
  };
}

function ringRadial(ring: RingGeom, ang: number): Vec3 {
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  return [
    ca * ring.front[0] + sa * ring.side[0],
    ca * ring.front[1] + sa * ring.side[1],
    ca * ring.front[2] + sa * ring.side[2],
  ];
}

function ringTangent(ring: RingGeom, ang: number): Vec3 {
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  return [
    -sa * ring.front[0] + ca * ring.side[0],
    -sa * ring.front[1] + ca * ring.side[1],
    -sa * ring.front[2] + ca * ring.side[2],
  ];
}

function ringAngle(ring: RingGeom, idx: number, turn: number): number {
  return (2 * Math.PI * idx) / ring.count + turn;
}

// --- Section 2 High-Angle Cylindrical Orbit Ring Around NOVE-2 ---

export function buildOrbit(viewW: number, viewH: number): OrbitGeom {
  const isMobile = viewW <= 820;
  // Calibrated so desktop (1440x900) R ≈ 650px, 1920x1080 R ≈ 750px, mobile R ≈ 275px:
  // Back pages glide behind Julius's head below "28th  WIZARD", front pages cross cleanly over his boots above "KING"
  const radius = isMobile
    ? clamp(Math.min(viewW * 0.72, viewH * 0.36), 240, 320)
    : clamp(Math.min(viewW * 0.45, viewH * 0.72), 480, 760);
  const yOffset = isMobile ? 16 : Math.round(ORBIT_CFG.centerYOffset * clamp(viewH / 900, 0.85, 1.2));
  const tiltQ = quatMul(quatFromEuler(0, 0, ORBIT_CFG.roll), quatFromEuler(ORBIT_CFG.tip, 0, 0));
  const cardW = (ORBIT_CFG.fill * 2 * Math.PI * radius) / ORBIT_CFG.count;
  const bend = -cardW / radius;
  const centre: Vec3 = [0, yOffset, ORBIT_CFG.centerZ];
  return {
    centre,
    tiltQ,
    radius,
    cardW,
    bend,
    count: ORBIT_CFG.count,
  };
}

function orbitCardPose(
  orbit: OrbitGeom,
  slotIdx: number,
  orbitAngle: number,
  picture: number,
  aspects: number[]
): CardPose {
  const ang = (2 * Math.PI * slotIdx) / orbit.count + orbitAngle;
  const local: Vec3 = [orbit.radius * Math.sin(ang), 0, orbit.radius * Math.cos(ang)];
  const rotated = quatRotate(orbit.tiltQ, local);
  const q = quatMul(orbit.tiltQ, quatFromEuler(0, ang, 0));
  const [sw] = aspectToShape(aspects[picture]);
  return {
    key: ORBIT_KEY_BASE + slotIdx,
    picture,
    at: [orbit.centre[0] + rotated[0], orbit.centre[1] + rotated[1], orbit.centre[2] + rotated[2]],
    q,
    size: orbit.cardW / sw,
    bend: orbit.bend,
    axis: 0,
    flutter: 0,
    phase: 0,
    corner: ORBIT_CFG.corner,
    clip: 0,
    haze: 0,
    shows: 1,
    shape: null,
  };
}

// --- Release Schedule (exact C2 quartic ramp from premotio Q_) ---

const quarticZ = (u: number) => u * u * u - (u * u * u * u) / 2;

function buildReleaseSchedule(count: number): ReleaseSchedule {
  const step = (2 * Math.PI) / count;
  const a = HERO_TIMELINE.ringHoldEnd;
  const ir = HERO_TIMELINE.land[1] - HERO_TIMELINE.fly;
  const o = (ir - a) / (count - 1 + BURST_SLIDES);
  const s = BURST_SLIDES * o;
  const c = a + s;
  const omega = step / o;

  const scrollTurn = (p: number): number => {
    if (p <= 0) return 0;
    if (p <= c) return omega * c * quarticZ(p / c);
    let t = omega * c * 0.5;
    if (p <= ir) return t + omega * (p - c);
    t += omega * (ir - c);
    const u = Math.min(1, (p - ir) / s);
    return t + omega * s * (u - quarticZ(u));
  };

  const scrollPace = (p: number) => {
    const eps = 1e-5;
    return (scrollTurn(p + eps) - scrollTurn(Math.max(0, p - eps))) / (p + eps - Math.max(0, p - eps));
  };

  const h = Math.round((Math.PI / 2 - scrollTurn(c)) / step);
  const gate = h * step + scrollTurn(c);
  const goes = Array.from({ length: count }, (_, k) => (((h - k) % count) + count) % count);
  const slides = new Array<number>(count).fill(0);
  const lets = new Array<number>(count).fill(0);
  for (let k = 0; k < count; k++) {
    const idx = goes[k];
    slides[idx] = a + k * o;
    lets[idx] = c + k * o;
  }

  return { n: count, goes, slides, lets, gate, scrollTurn, scrollPace };
}

// --- Quintic Hermite 3D Flight Trajectory (J_, K_, F from premotio) ---

function spinTime(u: number): number {
  const t = clamp(u / FLY_CFG.spin, 0, 1);
  return FLY_CFG.spin * (t - (t ** 6 - 3 * t ** 5 + 2.5 * t ** 4));
}

function flyPose(
  thrown: ThrownState,
  targetAt: Vec3,
  targetQ: Quat,
  ground: { middle: Vec3; turn: Quat },
  u: number,
  flyDur: number,
  cardSize: number,
  phaseOffset: number
): { at: Vec3; q: Quat; over: number } {
  const s = quatRotate(ground.turn, [1, 0, 0]);
  const c = quatRotate(ground.turn, [0, 1, 0]);
  const l = quatRotate(ground.turn, [0, 0, 1]);

  const toLocal = (p: Vec3): Vec3 => {
    const d: Vec3 = [p[0] - ground.middle[0], p[1] - ground.middle[1], p[2] - ground.middle[2]];
    return [dot3(d, s), dot3(d, c), dot3(d, l)];
  };
  const vecLocal = (v: Vec3): Vec3 => [dot3(v, s), dot3(v, c), dot3(v, l)];

  const f = toLocal(thrown.at);
  const p = toLocal(targetAt);
  const m = vecLocal(thrown.velocity).map((v) => v * flyDur) as Vec3;
  const h = vecLocal(thrown.curve).map((v) => v * flyDur * flyDur) as Vec3;

  const overSpan = FLY_CFG.over;
  const g = u / overSpan;
  const vx = hermite5(f[0], m[0] * overSpan, h[0] * overSpan * overSpan, p[0], g);
  const vy = hermite5(f[1], m[1] * overSpan, h[1] * overSpan * overSpan, p[1], g);

  const y = FLY_CFG.lies;
  const b = f[2] + (p[2] - f[2]) * (1 - FLY_CFG.left);
  const x = (p[2] - b) / (1 - y);
  const S =
    u < y
      ? hermite5(f[2], m[2] * y, h[2] * y * y, b, u / y) + x * y * hermite5W(u / y)
      : hermite5(b, x * (1 - y), 0, p[2], (u - y) / (1 - y));

  const env = hermite5U((u - y * 0.6) / 0.3) * (1 - hermite5U((u - 0.78) / 0.22));
  const waveAng = 2 * Math.PI * FLY_CFG.swings * u + phaseOffset;
  const travelAng = Math.atan2(p[1] - f[1], p[0] - f[0]);
  const perp: Vec2 = [-Math.sin(travelAng), Math.cos(travelAng)];
  const driftAmt = FLY_CFG.drift * cardSize * env * Math.sin(waveAng);

  const at: Vec3 = [
    ground.middle[0] + s[0] * (vx + perp[0] * driftAmt) + c[0] * (vy + perp[1] * driftAmt) + l[0] * S,
    ground.middle[1] + s[1] * (vx + perp[0] * driftAmt) + c[1] * (vy + perp[1] * driftAmt) + l[1] * S,
    ground.middle[2] + s[2] * (vx + perp[0] * driftAmt) + c[2] * (vy + perp[1] * driftAmt) + l[2] * S,
  ];

  const spinQ = (t: number) =>
    quatFromAxisAngleVec([
      thrown.spin[0] * flyDur * t,
      thrown.spin[1] * flyDur * t,
      thrown.spin[2] * flyDur * t,
    ]);
  const endSpin = quatMul(spinQ(spinTime(1)), thrown.q);
  const deltaQ = quatMul(targetQ, quatConj(endSpin));
  const swayAxis: Vec3 = [
    s[0] * perp[1] - c[0] * perp[0],
    s[1] * perp[1] - c[1] * perp[0],
    s[2] * perp[1] - c[2] * perp[0],
  ];
  const swayAmt = FLY_CFG.sway * env * Math.cos(waveAng);
  const swayQ = quatFromAxisAngleVec([
    swayAxis[0] * swayAmt,
    swayAxis[1] * swayAmt,
    swayAxis[2] * swayAmt,
  ]);
  const baseQ = quatMul(
    quatSlerp([0, 0, 0, 1], deltaQ, hermite5U(u / FLY_CFG.lies)),
    quatMul(spinQ(spinTime(u)), thrown.q)
  );

  return {
    at,
    q: quatMul(swayQ, baseQ),
    over: hermite5U(u / FLY_CFG.over),
  };
}

// =============================================================================
// Hero Hand-Ring -> Explosion -> Section 2 Orbiting Ring Around NOVE-2
// =============================================================================

export class RingToWallScene {
  private readonly aspects: number[];
  private viewW = 1440;
  private viewH = 900;
  private ringAnchor: RingAnchor | null = null;
  private plan: CastPlan | null = null;
  private airMap = new Map<number, AirState>();
  private idleTurn = 0;
  private orbitClock = 0;
  private windTime = 0;
  private smoothIdleOmega = IDLE_OMEGA;
  private smoothSpinBoost = 0;
  private smoothPtrGust = 0;
  private smoothPtrDir: Vec2 = [0, 0];
  private smoothPtrRel: Vec2 = [0, 0];
  private lastProgress = 0;

  constructor(aspects: number[]) {
    this.aspects = aspects;
  }

  public resize(viewW: number, viewH: number, _wallBox: Rect, ringAnchor?: RingAnchor | null) {
    this.viewW = Math.max(1, viewW);
    this.viewH = Math.max(1, viewH);
    this.ringAnchor = ringAnchor ?? null;
    this.plan = this.buildPlan();
    this.airMap.clear();
  }

  private liveRingCentre(ring: RingGeom, orbit: OrbitGeom, p: number): Vec3 {
    // Gracefully glide the Hero hand-anchored ring toward viewport center as it unwinds into the orbit
    const driftT = smootherstepRange(p, [0.02, 0.44]);
    return [
      lerp(ring.centre[0], orbit.centre[0], driftT),
      lerp(ring.centre[1], orbit.centre[1], driftT),
      lerp(ring.centre[2], orbit.centre[2] * 0.25, driftT),
    ];
  }

  private thrownAtRelease(
    ring: RingGeom,
    orbit: OrbitGeom,
    sched: ReleaseSchedule,
    idx: number,
    idleTurn: number
  ): ThrownState {
    const pLet = sched.lets[idx];
    const eps = 1e-4;
    const c0 = this.liveRingCentre(ring, orbit, pLet);
    const cPrev = this.liveRingCentre(ring, orbit, Math.max(0, pLet - eps));
    const cNext = this.liveRingCentre(ring, orbit, Math.min(1, pLet + eps));
    const span = Math.min(1, pLet + eps) - Math.max(0, pLet - eps);
    const cVel: Vec3 = [
      (cNext[0] - cPrev[0]) / span,
      (cNext[1] - cPrev[1]) / span,
      (cNext[2] - cPrev[2]) / span,
    ];

    const ang = ringAngle(ring, idx, idleTurn + sched.scrollTurn(pLet));
    const dir = ringRadial(ring, ang);
    const tan = ringTangent(ring, ang);
    const burstR = ring.radius + ring.width / 2 + BURST_MARGIN;
    const omega = sched.scrollPace(pLet);

    return {
      at: [
        c0[0] + burstR * dir[0],
        c0[1] + burstR * dir[1],
        c0[2] + burstR * dir[2],
      ],
      velocity: [
        cVel[0] + tan[0] * burstR * omega,
        cVel[1] + tan[1] * burstR * omega,
        cVel[2] + tan[2] * burstR * omega,
      ],
      curve: [
        -dir[0] * burstR * omega * omega,
        -dir[1] * burstR * omega * omega,
        -dir[2] * burstR * omega * omega,
      ],
      q: basisToQuat(dir, ring.axis, cross3(dir, ring.axis)),
      spin: [
        ring.axis[0] * omega,
        ring.axis[1] * omega,
        ring.axis[2] * omega,
      ],
    };
  }

  private buildPlan(): CastPlan {
    const count = RING_CFG.count;
    const ring = buildRing(this.viewW, this.viewH, count, this.ringAnchor);
    const orbit = buildOrbit(this.viewW, this.viewH);
    const schedule = buildReleaseSchedule(count);

    // Select ORBIT_CFG.count evenly distributed peel slots to lock into the 12 orbit seats around NOVE-2
    const orbitSlot = new Array<number>(count).fill(-1);
    for (let s = 0; s < orbit.count; s++) {
      const goIdx = Math.min(count - 2, Math.round(((s + 0.5) / orbit.count) * (count - 3)) + 1);
      const cardIdx = schedule.goes[goIdx];
      orbitSlot[cardIdx] = s;
    }

    // Smooth outward spiral targets for the remaining 44 explosion cards (blooming radially past screen edges)
    const scatterTarget = new Array<Vec3>(count);
    for (let k = 0; k < count; k++) {
      const idx = schedule.goes[k];
      const ang = (2 * Math.PI * k) / count + 0.65;
      const dist = orbit.radius * (1.78 + 0.42 * (((k * 7) % 5) / 4));
      const local: Vec3 = [dist * Math.sin(ang), ((k % 3) - 1) * 150, dist * Math.cos(ang)];
      const rot = quatRotate(orbit.tiltQ, local);
      scatterTarget[idx] = [orbit.centre[0] + rot[0], orbit.centre[1] + rot[1], orbit.centre[2] + rot[2]];
    }

    // Graph-color posters so no two adjacent Hero ring pages AND no two adjacent Section 2 orbit pages repeat
    const numPics = this.aspects.length;
    const pictures = new Array<number>(count).fill(-1);
    const orbitPics = new Array<number>(orbit.count).fill(-1);
    const freq = new Array<number>(numPics).fill(0);

    for (let s = 0; s < orbit.count; s++) {
      const ban = new Set<number>();
      if (s > 0) ban.add(orbitPics[s - 1]);
      if (s === orbit.count - 1) ban.add(orbitPics[0]);
      let pick = -1;
      for (let p = 0; p < numPics; p++) {
        if (ban.has(p)) continue;
        if (pick < 0 || freq[p] < freq[pick]) pick = p;
      }
      orbitPics[s] = pick >= 0 ? pick : s % numPics;
      freq[orbitPics[s]]++;
    }
    for (let i = 0; i < count; i++) {
      if (orbitSlot[i] >= 0) pictures[i] = orbitPics[orbitSlot[i]];
    }
    for (let i = 0; i < count; i++) {
      if (pictures[i] >= 0) continue;
      const ban = new Set<number>();
      const prev = pictures[(i - 1 + count) % count];
      const next = pictures[(i + 1) % count];
      if (prev >= 0) ban.add(prev);
      if (next >= 0) ban.add(next);
      let pick = -1;
      for (let p = 0; p < numPics; p++) {
        if (ban.has(p)) continue;
        if (pick < 0 || freq[p] < freq[pick]) pick = p;
      }
      pictures[i] = pick >= 0 ? pick : i % numPics;
      freq[pictures[i]]++;
    }

    // Keep persistent keys for orbit cards so their aerodynamic state carries seamlessly from Hero -> Flight -> Orbit
    const keys = Array.from({ length: count }, (_, i) =>
      orbitSlot[i] >= 0 ? ORBIT_KEY_BASE + orbitSlot[i] : RING_KEY_BASE + i
    );

    // Subtle spatially coherent per-sheet traits: periodic around the 360 deg ring (zero seam
    // between page 55 and page 0) and strictly bounded below the 6.43 deg inter-page spacing
    const rng = seedRng(2808);
    const traits: PageTrait[] = Array.from({ length: count }, (_, i) => ({
      stiffness: 0.95 + rng() * 0.10,
      hingeShift: (rng() - 0.5) * 0.06,
      phaseOffset: (i / count) * 3 * 2 * Math.PI + (rng() - 0.5) * 0.14,
      heightJitter: (rng() - 0.5) * 0.011,
      radialJitter: (rng() - 0.5) * 0.008,
      pitchJitter: (rng() - 0.5) * 0.006,
    }));

    return {
      ring,
      orbit,
      schedule,
      keys,
      pictures,
      traits,
      orbitSlot,
      scatterTarget,
    };
  }

  private grimoireSheetFor(
    ring: RingGeom,
    trait: PageTrait,
    ang: number,
    weight: number
  ): GrimoireSheetSpec {
    const dir = ringRadial(ring, ang);
    const normal = cross3(dir, ring.axis); // Local +Z = -tan (trailing direction of ring spin)

    // Signed wind incidence: negative on LEFT/front-left (gently flexing top-left corners forward & down),
    // positive on RIGHT (gently flexing top-right corners forward & down), near 0 at front & back!
    const windCatch = dot3(GRIMOIRE_WIND_CFG.windDir, normal);
    const windMag = Math.abs(windCatch);
    // Smooth C-infinity cubic wind response (no slope singularity at zero crossing -> wide 3D page spacing)
    const windCurve = windCatch * (1.28 - 0.28 * windCatch * windCatch);
    // Subtle windward emphasis on the exposed left / front-left top-left corners
    const leftBonus = 1.0 + 0.14 * Math.max(0, -windCatch);

    // Foreground finger-cradle shelter on the front-right oblique arc (~+26°) so zero pages dog-ear
    const frDir = ringRadial(ring, 26 * DEG);
    const frAlign = Math.max(0, dot3(dir, frDir));
    const shelter = frAlign * frAlign * frAlign;

    // Organic travelling wind gusts rolling calmly around the circular grimoire
    const gustWave =
      0.58 * Math.sin(this.windTime * 1.15 - ang) +
      0.28 * Math.sin(this.windTime * 2.05 + ang * 2.0 + 0.85) +
      0.14 * Math.sin(this.windTime * 3.10 - ang * 3.0 + 1.9);
    const globalGust =
      1.0 + 0.16 * Math.sin(this.windTime * 0.72) + 0.09 * Math.sin(this.windTime * 1.65 + 1.2);

    // Localized elastic wind-restriction breathing: the top-left / upper-outer corner yields gently
    // to the oncoming breeze and springs back softly against paper fiber stiffness
    const smoothSign = Math.tanh(windCatch * 2.6);
    const restrictPhase = this.windTime * 2.40 - ang * 2.0 + trait.phaseOffset * 0.35;
    const cornerQuiver =
      smoothSign *
      (0.028 + 0.095 * windMag) *
      (0.78 * Math.sin(restrictPhase) + 0.22 * Math.sin(restrictPhase * 2.0 + 0.55)) *
      (1.0 - 0.65 * shelter);

    const spinBoost = this.smoothSpinBoost;
    // Spatially focus pointer breeze on pages closest to the cursor around the ring
    const ptrSector =
      0.48 +
      0.52 *
        clamp(0.5 + 0.5 * (dir[0] * this.smoothPtrRel[0] + dir[1] * this.smoothPtrRel[1]), 0, 1);
    const ptrBoost = this.smoothPtrGust * ptrSector;
    const ptrDirPush =
      (this.smoothPtrDir[0] * normal[0] + this.smoothPtrDir[1] * normal[1]) * ptrSector;

    const spineBend = clamp(
      (GRIMOIRE_WIND_CFG.baseSpineBend +
        0.050 * spinBoost +
        (GRIMOIRE_WIND_CFG.windSpineBend * windMag + GRIMOIRE_WIND_CFG.gustSpineBend * gustWave) *
          globalGust +
        0.028 * ptrBoost +
        0.018 * ptrDirPush -
        0.020 * shelter) *
        trait.stiffness,
      0.11,
      0.25
    );

    let rawCorner =
      GRIMOIRE_WIND_CFG.baseCornerCurl +
      GRIMOIRE_WIND_CFG.windCornerCurl * windCurve * leftBonus * globalGust +
      GRIMOIRE_WIND_CFG.gustCornerCurl * gustWave * (0.30 + 0.70 * windMag) +
      cornerQuiver +
      0.05 * spinBoost * smoothSign +
      0.11 * ptrBoost * smoothSign +
      0.05 * ptrDirPush * (1.0 - 0.6 * shelter);

    if (rawCorner > 0) {
      rawCorner *= 1.0 - 0.78 * shelter;
    }

    const cornerCurl = clamp(rawCorner * trait.stiffness, -1.08, 0.98);

    const flutterAmp = clamp(
      (GRIMOIRE_WIND_CFG.baseFlutter +
        GRIMOIRE_WIND_CFG.windFlutter * windMag * leftBonus +
        0.004 * Math.abs(gustWave) +
        0.007 * spinBoost +
        0.010 * ptrBoost) *
        trait.stiffness,
      0.008,
      0.028
    );

    return {
      weight,
      spineBend,
      cornerCurl,
      flutterAmp,
      wavePhase: this.windTime * (GRIMOIRE_WIND_CFG.waveSpeed + 1.4 * spinBoost) + trait.phaseOffset,
      hingeShift: trait.hingeShift,
    };
  }

  private ringCard(
    ring: RingGeom,
    idx: number,
    key: number,
    picture: number,
    turn: number,
    centre: Vec3,
    trait: PageTrait,
    grimoireWeight: number
  ): CardPose {
    const ang = ringAngle(ring, idx, turn);
    const dir = ringRadial(ring, ang);
    const [shapeW, shapeH] = RING_CFG.cardShape;
    const size = ring.width / shapeW;

    // Subtle real-grimoire page-stack breathing & hand-stacked paper irregularity (fades smoothly to 0 on peel)
    const breathe =
      Math.sin(this.windTime * 1.45 - ang * 2.0) * 0.0045 * size * shapeH * grimoireWeight;
    const heightOff = trait.heightJitter * size * shapeH * grimoireWeight + breathe;
    const radOff = trait.radialJitter * ring.radius * grimoireWeight;
    const midR = ((1 + RING_CFG.inner) / 2) * ring.radius + radOff;

    const at: Vec3 = [
      centre[0] + midR * dir[0] + ring.axis[0] * heightOff,
      centre[1] + midR * dir[1] + ring.axis[1] * heightOff,
      centre[2] + midR * dir[2] + ring.axis[2] * heightOff,
    ];
    let q = basisToQuat(dir, ring.axis, cross3(dir, ring.axis));
    if (grimoireWeight > 0.001) {
      const microCant = trait.pitchJitter * grimoireWeight;
      q = quatMul(q, quatFromEuler(microCant, 0, microCant * 0.55));
    }

    const sheet =
      grimoireWeight > 0.001 ? this.grimoireSheetFor(ring, trait, ang, grimoireWeight) : null;

    return {
      key,
      picture,
      at,
      q,
      size,
      bend: 0,
      axis: 0,
      flutter: 0,
      phase: 0,
      corner: RING_CFG.paperCorner,
      clip: 0,
      haze: 0,
      shows: 1,
      shape: [shapeW, shapeH],
      sheet,
    };
  }

  public getOrbitGeom(): OrbitGeom | null {
    return this.plan?.orbit ?? null;
  }

  public lensAt(_p: number): Lens {
    return { zoom: 1, shift: [0, 0] };
  }

  public step(
    p: number,
    slide: number,
    dt: number,
    pointer: { x: number; y: number; active: boolean; vx?: number; vy?: number }
  ): { cards: CardPose[]; lens: Lens; clipRect: Rect; softEdge: number } {
    const fullRect: Rect = { left: 0, top: 0, width: this.viewW, height: this.viewH };
    const identityLens: Lens = { zoom: 1, shift: [0, 0] };

    if (!this.plan) {
      return { cards: [], lens: identityLens, clipRect: fullRect, softEdge: 0 };
    }

    const safeDt = dt <= 0 ? 0 : Math.min(dt, 0.05);
    const effDt = Math.max(safeDt, 1 / 120);

    const plan = this.plan;
    const sched = plan.schedule;

    // C2-smooth idle spin blend: eases cleanly from 1 -> 0 across p in [0, 0.06] so starting scroll NEVER stutters!
    const idleBlend = 1 - smootherstepRange(p, [0.0, 0.06]);

    // Detect pointer hovering over the hand-anchored circular grimoire ellipse
    const ringScreenX = this.viewW * 0.5 + plan.ring.centre[0];
    const ringScreenY = this.viewH * 0.5 - plan.ring.centre[1];
    const hoverRx = Math.max(70, plan.ring.radius * 1.18);
    const hoverRy = Math.max(60, plan.ring.radius * 0.92);
    const dxRing = pointer.active ? pointer.x - ringScreenX : Infinity;
    const dyRing = pointer.active ? pointer.y - ringScreenY : Infinity;
    const isHoveringGrimoire =
      pointer.active &&
      idleBlend > 0.05 &&
      (dxRing / hoverRx) ** 2 + (dyRing / hoverRy) ** 2 <= 1.0;

    // Smoothly brake spin speed on grimoire hover and smoothly spin back up on leave
    if (safeDt > 0) {
      const targetOmega = isHoveringGrimoire ? HOVER_SLOW_OMEGA : IDLE_OMEGA;
      const omegaRate = isHoveringGrimoire ? 5.2 : 3.6;
      this.smoothIdleOmega +=
        (targetOmega - this.smoothIdleOmega) * (1 - Math.exp(-safeDt * omegaRate));
    }

    // Advance continuous wind & orbit clocks (dt === 0 holds time cleanly; flutter gently calms on hover slowdown)
    const windSpeedScale = 0.72 + 0.40 * clamp(this.smoothIdleOmega / IDLE_OMEGA, 0, 1);
    this.windTime += safeDt * windSpeedScale;
    this.orbitClock += safeDt * ORBIT_CFG.idleOmega;
    const liveOrbitAngle = this.orbitClock + slide * ORBIT_CFG.scrollTurns * 2 * Math.PI;

    if (idleBlend > 1e-4 && safeDt > 0) {
      this.idleTurn = (this.idleTurn + safeDt * this.smoothIdleOmega * idleBlend) % (2 * Math.PI);
    }

    const activeTurn = this.idleTurn + sched.scrollTurn(p);
    const liveCentre = this.liveRingCentre(plan.ring, plan.orbit, p);

    // Smoothly track angular spin acceleration and directional proximity-weighted pointer breeze
    if (safeDt > 0) {
      const scrollRate = Math.abs(p - this.lastProgress) / effDt;
      const liveSpinBoost = clamp((scrollRate * sched.scrollPace(p)) / 3.2, 0, 1.35);
      this.smoothSpinBoost += (liveSpinBoost - this.smoothSpinBoost) * (1 - Math.exp(-safeDt * 8));

      const rawVx = pointer.active ? (pointer.vx ?? 0) : 0;
      const rawVy = pointer.active ? (pointer.vy ?? 0) : 0;
      const ptrSpeed = Math.hypot(rawVx, rawVy);

      // Weight cursor breeze by proximity to the hand-anchored grimoire ring
      const distToRing = pointer.active ? Math.hypot(dxRing, dyRing) : Infinity;
      const proxScale = pointer.active
        ? 0.35 + 0.65 * Math.exp(-((distToRing / Math.max(80, plan.ring.radius * 2.4)) ** 2))
        : 0;

      const targetPtrGust = clamp(ptrSpeed / 1350, 0, 1.0) * proxScale * idleBlend;
      const ptrRate = targetPtrGust > this.smoothPtrGust ? 10 : 3.5;
      this.smoothPtrGust += (targetPtrGust - this.smoothPtrGust) * (1 - Math.exp(-safeDt * ptrRate));

      const dirNorm = ptrSpeed > 1 ? Math.min(1, ptrSpeed / 1350) * proxScale * idleBlend / ptrSpeed : 0;
      const targetDirX = rawVx * dirNorm;
      const targetDirY = -rawVy * dirNorm; // World +Y is up, screen +Y is down
      const dirDecay = 1 - Math.exp(-safeDt * 6.5);
      this.smoothPtrDir = [
        this.smoothPtrDir[0] + (targetDirX - this.smoothPtrDir[0]) * dirDecay,
        this.smoothPtrDir[1] + (targetDirY - this.smoothPtrDir[1]) * dirDecay,
      ];

      const relX = pointer.active ? pointer.x - ringScreenX : 0;
      const relY = pointer.active ? -(pointer.y - ringScreenY) : 0; // World +Y is up
      const relLen = Math.hypot(relX, relY);
      const targetRelX = relLen > 4 ? relX / relLen : 0;
      const targetRelY = relLen > 4 ? relY / relLen : 0;
      this.smoothPtrRel = [
        this.smoothPtrRel[0] + (targetRelX - this.smoothPtrRel[0]) * dirDecay,
        this.smoothPtrRel[1] + (targetRelY - this.smoothPtrRel[1]) * dirDecay,
      ];
    }

    let pointerTiltX = 0;
    let pointerTiltY = 0;
    if (idleBlend > 0.01 && pointer.active) {
      pointerTiltX = (pointer.y / Math.max(1, this.viewH) - 0.5) * 0.06 * idleBlend;
      pointerTiltY = (pointer.x / Math.max(1, this.viewW) - 0.5) * 0.06 * idleBlend;
    }
    const applyPivotTilt = (card: CardPose, weight: number) => {
      if ((pointerTiltX === 0 && pointerTiltY === 0) || weight <= 0.001) return;
      const tiltQ = quatFromEuler(pointerTiltX * weight, pointerTiltY * weight, 0);
      const rel: Vec3 = [
        card.at[0] - liveCentre[0],
        card.at[1] - liveCentre[1],
        card.at[2] - liveCentre[2],
      ];
      const rot = quatRotate(tiltQ, rel);
      card.at = [liveCentre[0] + rot[0], liveCentre[1] + rot[1], liveCentre[2] + rot[2]];
      card.q = quatMul(tiltQ, card.q);
    };

    const ground = { middle: plan.orbit.centre, turn: plan.orbit.tiltQ };
    const rawCards: { card: CardPose; airScale: number }[] = [];

    for (let i = 0; i < plan.keys.length; i++) {
      const key = plan.keys[i];
      const pic = plan.pictures[i];
      const trait = plan.traits[i];
      const seat = plan.orbitSlot[i];

      if (p <= sched.slides[i]) {
        const base = this.ringCard(plan.ring, i, key, pic, activeTurn, liveCentre, trait, 1.0);
        applyPivotTilt(base, 1.0);
        rawCards.push({ card: base, airScale: 0.14 });
      } else if (p < sched.lets[i]) {
        // Smooth radial bloom off the drifting spinning ring (exact C0/C2 match at both slides[i] and lets[i]!)
        const u = (p - sched.slides[i]) / Math.max(1e-6, sched.lets[i] - sched.slides[i]);
        const gWeight = 1 - smootherstep(u);
        const base = this.ringCard(plan.ring, i, key, pic, activeTurn, liveCentre, trait, gWeight);
        const r =
          lerp(
            ((1 + RING_CFG.inner) / 2) * plan.ring.radius,
            plan.ring.radius + plan.ring.width / 2 + BURST_MARGIN,
            smootherstep(u)
          ) +
          trait.radialJitter * plan.ring.radius * gWeight;
        const ang = ringAngle(plan.ring, i, activeTurn);
        const dir = ringRadial(plan.ring, ang);
        const heightOff =
          (trait.heightJitter * base.size * RING_CFG.cardShape[1] +
            Math.sin(this.windTime * 1.45 - ang * 2.0) * 0.0045 * base.size * RING_CFG.cardShape[1]) *
          gWeight;
        base.at = [
          liveCentre[0] + r * dir[0] + plan.ring.axis[0] * heightOff,
          liveCentre[1] + r * dir[1] + plan.ring.axis[1] * heightOff,
          liveCentre[2] + r * dir[2] + plan.ring.axis[2] * heightOff,
        ];
        applyPivotTilt(base, gWeight);
        rawCards.push({ card: base, airScale: lerp(0.14, 0.55, u) });
      } else if (seat >= 0) {
        // Primary orbiting page: exact C2-continuous Hermite flight locking smoothly into live orbit around NOVE-2
        const target = orbitCardPose(plan.orbit, seat, liveOrbitAngle, pic, this.aspects);
        const u = (p - sched.lets[i]) / HERO_TIMELINE.fly;
        if (u >= 1) {
          rawCards.push({ card: target, airScale: 0.16 });
        } else {
          const base = this.ringCard(plan.ring, i, key, pic, activeTurn, liveCentre, trait, 0);
          const thrown = this.thrownAtRelease(plan.ring, plan.orbit, sched, i, this.idleTurn);
          const size = lerp(base.size, target.size, hermite5U(u / FLY_CFG.over));
          const flight = flyPose(
            thrown,
            target.at,
            target.q,
            ground,
            u,
            HERO_TIMELINE.fly,
            size,
            2.4 * i
          );
          const [s0w, s0h] = base.shape ?? RING_CFG.cardShape;
          const [s1w, s1h] = aspectToShape(this.aspects[pic]);
          rawCards.push({
            card: {
              ...base,
              at: flight.at,
              q: flight.q,
              size,
              bend: lerp(0, target.bend, smootherstepRange(u, [0.38, 1.0])),
              corner: lerp(base.corner, target.corner, flight.over),
              shape: [lerp(s0w, s1w, flight.over), lerp(s0h, s1h, flight.over)],
              sheet: null,
              clip: 0,
            },
            airScale: lerp(0.62, 0.16, smootherstepRange(u, [0.55, 1.0])),
          });
        }
      } else {
        // Secondary explosion cards: peel along exact natural spiral tangent and dissolve gently past outer perimeter
        const scatterFly = HERO_TIMELINE.fly * 0.92;
        const u = (p - sched.lets[i]) / scatterFly;
        if (u >= 1) continue;
        const base = this.ringCard(plan.ring, i, key, pic, activeTurn, liveCentre, trait, 0);
        const thrown = this.thrownAtRelease(plan.ring, plan.orbit, sched, i, this.idleTurn);
        const targetAt = plan.scatterTarget[i];
        const scatterQ = quatMul(plan.orbit.tiltQ, quatFromEuler(0, (2 * Math.PI * i) / plan.keys.length, 0));
        const size = lerp(base.size, plan.orbit.cardW * 1.15, hermite5U(u / FLY_CFG.over));
        const flight = flyPose(
          thrown,
          targetAt,
          scatterQ,
          ground,
          u,
          scatterFly,
          size,
          2.4 * i
        );
        const fade = 1 - smootherstepRange(u, [0.36, 0.94]);
        if (fade <= 0.004) continue;
        const [s0w, s0h] = base.shape ?? RING_CFG.cardShape;
        const [s1w, s1h] = aspectToShape(this.aspects[pic]);
        rawCards.push({
          card: {
            ...base,
            at: flight.at,
            q: flight.q,
            size,
            corner: lerp(base.corner, ORBIT_CFG.corner, flight.over),
            shape: [lerp(s0w, s1w, flight.over), lerp(s0h, s1h, flight.over)],
            sheet: null,
            haze: 1 - fade,
            shows: fade,
            clip: 0,
          },
          airScale: 0.58 * fade,
        });
      }
    }

    // Apply smooth velocity-driven aerodynamic paper bend & flutter with zero settling discontinuities
    const nextAir = new Map<number, AirState>();
    const scrollMoving = Math.abs(p - this.lastProgress) > 1e-5;

    const cards = rawCards.map(({ card, airScale }) => {
      const prev = this.airMap.get(card.key);
      const scale = scrollMoving ? airScale : Math.min(airScale, 0.22);
      const stepped =
        prev && !scrollMoving && p > 0.06 && p < 0.96
          ? relaxAir(prev, card.at, effDt)
          : stepAir(prev, card.at, card.q, effDt, scale);
      const [bentCard, nextState] = blendCardAir(card, stepped, effDt);
      nextAir.set(card.key, nextState);
      return bentCard;
    });

    this.airMap = nextAir;
    this.lastProgress = p;

    return { cards, lens: identityLens, clipRect: fullRect, softEdge: 0 };
  }

  public getWallBox(): Rect {
    return { left: 0, top: 0, width: this.viewW, height: this.viewH };
  }
}
