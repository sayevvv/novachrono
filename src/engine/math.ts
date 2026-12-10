export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number]; // [x, y, z, w]

export const V = 1000;
export const ASPECT_POSTER = 720 / 1019;

export interface Lens {
  zoom: number;
  shift: Vec2;
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DrumSpec {
  middle: number;
  flat: number;
  radius: number;
  shade: number;
  weight?: number;
}

export interface GrimoireSheetSpec {
  weight: number;
  spineBend: number;
  cornerCurl: number;
  flutterAmp: number;
  wavePhase: number;
  hingeShift: number;
}

export interface CardPose {
  key: number;
  picture: number;
  at: Vec3;
  q: Quat;
  size: number;
  bend: number;
  axis: number;
  flutter: number;
  phase: number;
  corner: number;
  clip: number; // 0 = unclipped, 1 = box clip, 2 = frame clip
  haze: number;
  shows?: number;
  shape?: Vec2 | null;
  lens?: Lens | null;
  drum?: DrumSpec | null;
  sheet?: GrimoireSheetSpec | null;
  layer?: number;
}

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function smootherstep(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * u * (u * (6 * u - 15) + 10);
}

export function smootherstepRange(x: number, [a, b]: readonly [number, number]): number {
  return smootherstep((x - a) / (b - a));
}

export function linearRange(x: number, [a, b]: readonly [number, number]): number {
  return clamp((x - a) / (b - a), 0, 1);
}

export function hermite5(p0: number, v0: number, a0: number, p1: number, t: number): number {
  const u = clamp(t, 0, 1);
  const u2 = u * u;
  const u3 = u2 * u;
  const u4 = u3 * u;
  const u5 = u4 * u;
  return (
    p0 * (1 - 10 * u3 + 15 * u4 - 6 * u5) +
    v0 * (u - 6 * u3 + 8 * u4 - 3 * u5) +
    a0 * (0.5 * u2 - 1.5 * u3 + 1.5 * u4 - 0.5 * u5) +
    p1 * (10 * u3 - 15 * u4 + 6 * u5)
  );
}

export function hermite5U(t: number): number {
  return hermite5(0, 0, 0, 1, t);
}

export function hermite5W(t: number): number {
  const u = clamp(t, 0, 1);
  return -4 * u ** 3 + 7 * u ** 4 - 3 * u ** 5;
}

export function softRamp(x: number, edge = 0.25): number {
  const n = 1 / (1 - edge);
  const r = (e: number) => n * edge * (e ** 3 - e ** 4 / 2);
  const u = clamp(x, 0, 1);
  if (u < edge) return r(u / edge);
  if (u > 1 - edge) return 1 - r((1 - u) / edge);
  return n * (u - edge / 2);
}

export function softMin(a: number, b: number, k: number): number {
  if (k <= 0) return Math.min(a, b);
  if (a <= b - k) return a;
  if (a >= b + k) return b;
  return b - (b + k - a) ** 2 / (4 * k);
}

export function wrapAngleHalf(a: number): number {
  return Math.atan2(Math.sin(2 * a), Math.cos(2 * a)) / 2;
}

export function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

export function seedRng(seed: number): () => number {
  let t = seed | 0;
  return () => {
    t = (t + 0x6d2b79f5) | 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// --- Vector & Quaternion Math ---

export function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function norm3(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 1];
}

export function quatNorm(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  return l > 1e-12 ? [q[0] / l, q[1] / l, q[2] / l, q[3] / l] : [0, 0, 0, 1];
}

export function quatConj(q: Quat): Quat {
  return [-q[0], -q[1], -q[2], q[3]];
}

export function quatMul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

export function quatFromEuler(rx: number, ry: number, rz: number): Quat {
  const cx = Math.cos(rx * 0.5);
  const sx = Math.sin(rx * 0.5);
  const cy = Math.cos(ry * 0.5);
  const sy = Math.sin(ry * 0.5);
  const cz = Math.cos(rz * 0.5);
  const sz = Math.sin(rz * 0.5);
  return [
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ];
}

export function quatFromAxisAngleVec(rotVec: Vec3): Quat {
  const angle = Math.hypot(rotVec[0], rotVec[1], rotVec[2]);
  if (angle < 1e-12) return [0, 0, 0, 1];
  const half = angle * 0.5;
  const s = Math.sin(half) / angle;
  return [rotVec[0] * s, rotVec[1] * s, rotVec[2] * s, Math.cos(half)];
}

export function quatRotate(q: Quat, v: Vec3): Vec3 {
  const qx = q[0];
  const qy = q[1];
  const qz = q[2];
  const qw = q[3];
  const tx = 2 * (qy * v[2] - qz * v[1]);
  const ty = 2 * (qz * v[0] - qx * v[2]);
  const tz = 2 * (qx * v[1] - qy * v[0]);
  return [
    v[0] + qw * tx + (qy * tz - qz * ty),
    v[1] + qw * ty + (qz * tx - qx * tz),
    v[2] + qw * tz + (qx * ty - qy * tx),
  ];
}

/** Exact Shepperd basis -> quaternion (N_ in premotio) */
export function basisToQuat(e: Vec3, t: Vec3, n: Vec3): Quat {
  const r = e[0] + t[1] + n[2];
  if (r > 0) {
    const i = 0.5 / Math.sqrt(r + 1);
    return [(t[2] - n[1]) * i, (n[0] - e[2]) * i, (e[1] - t[0]) * i, 0.25 / i];
  }
  if (e[0] > t[1] && e[0] > n[2]) {
    const s = 2 * Math.sqrt(1 + e[0] - t[1] - n[2]);
    return [0.25 * s, (t[0] + e[1]) / s, (n[0] + e[2]) / s, (t[2] - n[1]) / s];
  }
  if (t[1] > n[2]) {
    const s = 2 * Math.sqrt(1 + t[1] - e[0] - n[2]);
    return [(t[0] + e[1]) / s, 0.25 * s, (n[1] + t[2]) / s, (n[0] - e[2]) / s];
  }
  const s = 2 * Math.sqrt(1 + n[2] - e[0] - t[1]);
  return [(n[0] + e[2]) / s, (n[1] + t[2]) / s, 0.25 * s, (e[1] - t[0]) / s];
}

/** Shortest-path slerp (U in premotio) */
export function quatSlerp(a: Quat, b: Quat, t: number): Quat {
  let bx = b[0];
  let by = b[1];
  let bz = b[2];
  let bw = b[3];
  let cos = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (cos < 0) {
    cos = -cos;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  if (cos > 0.9995) {
    return quatNorm([
      lerp(a[0], bx, t),
      lerp(a[1], by, t),
      lerp(a[2], bz, t),
      lerp(a[3], bw, t),
    ]);
  }
  const theta = Math.acos(clamp(cos, -1, 1));
  const sinT = Math.sin(theta);
  const w0 = Math.sin((1 - t) * theta) / sinT;
  const w1 = Math.sin(t * theta) / sinT;
  return [a[0] * w0 + bx * w1, a[1] * w0 + by * w1, a[2] * w0 + bz * w1, a[3] * w0 + bw * w1];
}

export function aspectToShape(aspect: number): Vec2 {
  return aspect >= 1 ? [1, 1 / aspect] : [aspect, 1];
}

export function cardCorners3D(card: CardPose, w: number, h: number): Vec3[] {
  const hw = w * card.size * 0.5;
  const hh = h * card.size * 0.5;
  const pts: [number, number][] = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ];
  return pts.map(([x, y]) => {
    const r = quatRotate(card.q, [x, y, 0]);
    return [card.at[0] + r[0], card.at[1] + r[1], card.at[2] + r[2]];
  });
}

export function projectPoint(p: Vec3, lens: Lens, viewW: number, viewH: number): [number, number, number] {
  const dz = Math.max(1, V - p[2]);
  return [
    viewW * 0.5 + lens.shift[0] + (lens.zoom * V * p[0]) / dz,
    viewH * 0.5 + lens.shift[1] - (lens.zoom * V * p[1]) / dz,
    lens.zoom / dz,
  ];
}

export function unprojectPoint(
  screen: [number, number, number],
  lens: Lens,
  viewW: number,
  viewH: number
): Vec3 {
  const dz = lens.zoom / Math.max(1e-9, screen[2]);
  const inv = dz / lens.zoom / V;
  return [
    (screen[0] - viewW * 0.5 - lens.shift[0]) * inv,
    -(screen[1] - viewH * 0.5 - lens.shift[1]) * inv,
    V - dz,
  ];
}

// --- Exact Aerodynamic Paper Bend & Flutter Physics (dm, fm, gm, Sm, Cm) ---

export const PAPER_CFG = {
  full: 2400,
  bend: 1.1,
  flutter: 0.05,
  takes: 10,
  lets: 5,
  swing: 4,
};

export interface AirState {
  at: Vec3;
  bend: number;
  bends: number;
  axis: number;
  flutter: number;
  flutters: number;
  phase: number;
  line?: number;
  aim?: number;
}

function spring1D(pos: number, vel: number, target: number, dt: number): [number, number] {
  const rate = Math.abs(target) > Math.abs(pos) ? PAPER_CFG.takes : PAPER_CFG.lets;
  const diff = pos - target;
  const c2 = vel + rate * diff;
  const decay = Math.exp(-rate * dt);
  return [target + (diff + c2 * dt) * decay, (vel - rate * c2 * dt) * decay];
}

export function stepAir(
  prev: AirState | undefined,
  at: Vec3,
  q: Quat,
  dt: number,
  speedScale = 1
): AirState {
  if (!prev) {
    return { at, bend: 0, bends: 0, axis: 0, flutter: 0, flutters: 0, phase: 0 };
  }
  if (dt <= 0) return { ...prev, at };
  const invDt = speedScale / dt;
  const vel: Vec3 = [
    (at[0] - prev.at[0]) * invDt,
    (at[1] - prev.at[1]) * invDt,
    (at[2] - prev.at[2]) * invDt,
  ];
  const speed = Math.hypot(vel[0], vel[1], vel[2]);
  const vz = dot3(vel, quatRotate(q, [0, 0, 1]));
  const vx = dot3(vel, quatRotate(q, [1, 0, 0]));
  const vy = dot3(vel, quatRotate(q, [0, 1, 0]));
  const targetBend = Math.tanh(-vz / PAPER_CFG.full) * PAPER_CFG.bend;
  const targetFlutter = Math.tanh(speed / PAPER_CFG.full) * PAPER_CFG.flutter;
  const targetAxis = Math.hypot(vx, vy) > 0.3 * Math.abs(vz) && speed > 1 ? Math.atan2(vy, vx) : 0;
  const [bend, bends] = spring1D(prev.bend, prev.bends, targetBend, dt);
  const [flutter, flutters] = spring1D(prev.flutter, prev.flutters, targetFlutter, dt);
  return {
    at,
    bend,
    bends,
    axis: prev.axis + Math.atan(Math.tan(targetAxis - prev.axis)) * (1 - Math.exp(-dt * PAPER_CFG.swing)),
    flutter,
    flutters,
    phase: prev.phase + dt * (6 + 12 * Math.min(1, speed / PAPER_CFG.full)),
    line: prev.line,
    aim: prev.aim,
  };
}

export function relaxAir(prev: AirState, at: Vec3, dt: number): AirState {
  const [bend, bends] = spring1D(prev.bend, prev.bends, 0, dt);
  const [flutter, flutters] = spring1D(prev.flutter, prev.flutters, 0, dt);
  return { ...prev, at, bend, bends, flutter, flutters };
}

const AXIS_TURN_CAP = Math.PI / 8;

export function blendCardAir(card: CardPose, air: AirState, dt: number): [CardPose, AirState] {
  const airBend = air.bend;
  const bendAlong = (theta: number) =>
    card.bend * Math.cos(theta - card.axis) ** 2 + airBend * Math.cos(theta - air.axis) ** 2;
  const c0 = Math.cos(card.axis);
  const s0 = Math.sin(card.axis);
  const c1 = Math.cos(air.axis);
  const s1 = Math.sin(air.axis);
  const xx = card.bend * c0 * c0 + airBend * c1 * c1;
  const yy = card.bend * s0 * s0 + airBend * s1 * s1;
  const xy = card.bend * c0 * s0 + airBend * c1 * s1;
  const p = Math.atan2(2 * xy, xx - yy) / 2;
  const major =
    Math.abs(card.bend) + Math.abs(airBend) < 1e-9
      ? air.axis
      : Math.abs(bendAlong(p)) >= Math.abs(bendAlong(p + Math.PI / 2))
        ? p
        : p + Math.PI / 2;
  const prevLine = air.line ?? major;
  const b1 = Math.abs(bendAlong(major));
  const b2 = Math.abs(bendAlong(major + Math.PI / 2));
  const aniso = b1 > 1e-9 ? ((b1 - b2) / b1) ** 2 : 0;
  const deltaAim = air.aim === undefined ? 0 : wrapAngleHalf(major - air.aim);
  const stepped = prevLine + (dt > 0 && Math.abs(deltaAim) < AXIS_TURN_CAP ? deltaAim * aniso : 0);
  const line = stepped + wrapAngleHalf(major - stepped) * (1 - Math.exp(-dt * PAPER_CFG.swing));
  const fx = card.flutter * Math.cos(card.phase) + air.flutter * Math.cos(air.phase);
  const fy = card.flutter * Math.sin(card.phase) + air.flutter * Math.sin(air.phase);
  return [
    {
      ...card,
      bend: bendAlong(line),
      axis: line,
      flutter: Math.hypot(fx, fy),
      phase: fx === 0 && fy === 0 ? card.phase : Math.atan2(fy, fx),
    },
    { ...air, line, aim: major },
  ];
}

export function clampPaperCurvature(bend: number, flutter: number, w: number, h: number): [number, number] {
  const k = Math.PI / Math.max(w, h);
  const total = Math.abs(bend) / w + Math.abs(flutter) * k * k;
  const limit = 1 / (0.5 * w);
  if (total <= limit / 2) return [bend, flutter];
  const scale = softMin(total, limit, limit / 2) / total;
  return [bend * scale, flutter * scale];
}

export interface SmoothPaper {
  bend: number;
  flutter: number;
  axis: number;
  phase: number;
}

export function smoothPaper(prev: SmoothPaper | undefined, next: SmoothPaper, dt: number): SmoothPaper {
  if (!prev || dt <= 0) return next;
  const a = 1 - Math.exp(-Math.min(dt, 0.1) / 0.08);
  return {
    bend: prev.bend + (next.bend - prev.bend) * a,
    flutter: prev.flutter + (next.flutter - prev.flutter) * a,
    axis: prev.axis + wrapAngleHalf(next.axis - prev.axis) * a,
    phase: prev.phase + wrapAngle(next.phase - prev.phase) * a,
  };
}

// --- Exact Plane-Overlap Depth Sorting (Painter's Order + Cycle-Safe Topo Sort) ---

function clipPolygon2D(subject: Vec2[], clip: Vec2[]): Vec2[] {
  let out = subject;
  for (let i = 0; i < clip.length; i++) {
    const a = clip[i];
    const b = clip[(i + 1) % clip.length];
    const inp = out;
    out = [];
    if (!inp.length) break;
    const inside = (p: Vec2) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= -1e-6;
    let s = inp[inp.length - 1];
    let sIn = inside(s);
    for (const e of inp) {
      const eIn = inside(e);
      if (eIn !== sIn) {
        const dx1 = b[0] - a[0];
        const dy1 = b[1] - a[1];
        const dx2 = e[0] - s[0];
        const dy2 = e[1] - s[1];
        const denom = dx1 * dy2 - dy1 * dx2;
        if (Math.abs(denom) > 1e-9) {
          const t = ((s[0] - a[0]) * dy1 - (s[1] - a[1]) * dx1) / -denom;
          out.push([s[0] + t * dx2, s[1] + t * dy2]);
        }
      }
      if (eIn) out.push(e);
      s = e;
      sIn = eIn;
    }
  }
  return out;
}

function ensureCCW(poly: Vec2[]): Vec2[] {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    area += p[0] * q[1] - q[0] * p[1];
  }
  return area < 0 ? [...poly].reverse() : poly;
}

/**
 * Sorts cards strictly back-to-front so each card receives its own depth slot
 * in `gl_FragDepth` without interpenetration or z-fighting.
 */
export function sortCardsBackToFront(
  cards: CardPose[],
  aspects: number[],
  lens: Lens,
  viewW: number,
  viewH: number
): CardPose[] {
  const n = cards.length;
  if (n <= 1) return cards;

  // If every card specifies an explicit layer (Reveals, Trails, Grids, Rings, Carousel), respect layer order
  if (cards.every((c) => c.layer !== undefined)) {
    return [...cards].sort((a, b) => (a.layer ?? 0) - (b.layer ?? 0));
  }

  // Precompute 2D projected polygons, bounding boxes, plane equations, and center/span depths
  interface Entry {
    idx: number;
    card: CardPose;
    poly: Vec2[];
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    normal: Vec3;
    planeD: number;
    depth: number; // (V - z) / zoom (larger = farther)
    minDepth: number;
    maxDepth: number;
  }

  const entries: Entry[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const card = cards[i];
    const [w, h] = card.shape ?? aspectToShape(aspects[card.picture] ?? ASPECT_POSTER);
    const l = card.lens ?? lens;
    const corners = cardCorners3D(card, w, h);
    let minDepth = Infinity;
    let maxDepth = -Infinity;
    const rawPoly: Vec2[] = corners.map((c) => {
      const p = projectPoint(c, l, viewW, viewH);
      const d = 1 / Math.max(1e-9, p[2]);
      if (d < minDepth) minDepth = d;
      if (d > maxDepth) maxDepth = d;
      return [p[0], p[1]];
    });
    const poly = ensureCCW(rawPoly);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [x, y] of poly) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const normal = quatRotate(card.q, [0, 0, 1]);
    const planeD = dot3(normal, card.at);
    // Transform center to unified view-space depth accounting for per-card lens
    const centerProj = projectPoint(card.at, l, viewW, viewH);
    const depth = 1 / Math.max(1e-9, centerProj[2]);
    entries[i] = {
      idx: i,
      card,
      poly,
      minX,
      maxX,
      minY,
      maxY,
      normal,
      planeD,
      depth,
      minDepth,
      maxDepth,
    };
  }

  // Ray depth along camera ray passing through screen point (sx, sy) onto entry's 3D plane,
  // clamped strictly to the card's actual 3D corner depth span so near-edge-on planes never overshoot
  const rayDepthOnPlane = (e: Entry, sx: number, sy: number): number | null => {
    const l = e.card.lens ?? lens;
    const rx = (sx - viewW * 0.5 - l.shift[0]) / (l.zoom * V);
    const ry = -(sy - viewH * 0.5 - l.shift[1]) / (l.zoom * V);
    const rz = -1;
    const denom = e.normal[0] * rx + e.normal[1] * ry + e.normal[2] * rz;
    if (Math.abs(denom) < 0.04) return e.depth;
    // Camera is at [0, 0, V]; ray = [0, 0, V] + t * [rx, ry, -1] => z = V - t => t = V - z
    const t = (e.planeD - e.normal[2] * V) / denom;
    if (t <= 1) return e.depth;
    return clamp(t / l.zoom, e.minDepth, e.maxDepth);
  };

  // Start with center-depth sorted order (farthest first -> largest depth first)
  const order = entries.map((_, i) => i).sort((a, b) => entries[b].depth - entries[a].depth);

  // Local pairwise occlusion graph for overlapping pairs
  const adj: number[][] = Array.from({ length: n }, () => []);
  const indeg = new Int32Array(n);

  for (let ii = 0; ii < n; ii++) {
    const a = entries[order[ii]];
    for (let jj = ii + 1; jj < n; jj++) {
      const b = entries[order[jj]];
      if (a.maxX < b.minX || b.maxX < a.minX || a.maxY < b.minY || b.maxY < a.minY) continue;
      const inter = clipPolygon2D(a.poly, b.poly);
      if (inter.length < 3) continue;
      let cx = 0;
      let cy = 0;
      for (const p of inter) {
        cx += p[0];
        cy += p[1];
      }
      cx /= inter.length;
      cy /= inter.length;
      const da = rayDepthOnPlane(a, cx, cy);
      const db = rayDepthOnPlane(b, cx, cy);
      if (da !== null && db !== null && Math.abs(da - db) > 0.5) {
        if (da > db) {
          // a is farther than b => draw a before b
          adj[a.idx].push(b.idx);
          indeg[b.idx]++;
        } else {
          adj[b.idx].push(a.idx);
          indeg[a.idx]++;
        }
      }
    }
  }

  // Kahn's topological sort breaking ties by farthest center depth first
  const visited = new Uint8Array(n);
  const result: CardPose[] = [];
  for (let step = 0; step < n; step++) {
    let best = -1;
    let bestDepth = -Infinity;
    for (let i = 0; i < n; i++) {
      if (!visited[i] && indeg[i] === 0 && entries[i].depth > bestDepth) {
        bestDepth = entries[i].depth;
        best = i;
      }
    }
    if (best === -1) {
      // Break rare cycle by picking remaining farthest card
      for (let i = 0; i < n; i++) {
        if (!visited[i] && entries[i].depth > bestDepth) {
          bestDepth = entries[i].depth;
          best = i;
        }
      }
    }
    visited[best] = 1;
    result.push(cards[best]);
    for (const next of adj[best]) {
      indeg[next]--;
    }
  }

  return result;
}
