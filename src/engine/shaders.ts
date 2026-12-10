// Exact GLSL shaders ported 1:1 from premotio.com's WebGL2 pipeline:
// 1. Card instanced vertex shader (cylindrical bend, half-wave flutter, drum roll, per-card depth slot)
// 2. Card fragment shader (pixel-accurate rounded rect SDF, subtle edge shade, directional light, frame clip)
// 3. 2-pass occupancy mask pyramid (32x32 tile skip optimization)
// 4. Advected 2D mouse wake velocity + curl fluid shader
// 5. Dual-pass spectral chromatic aberration & optical ray compositor (HALF + FULL)

export const POST_CFG = {
  lens: 0.2,
  spread: 0.42,
  nearSmear: 0.24,
  nearSplit: 0.22,
  edge: 0.2,
  farSmear: 0.028,
  farSplit: 0.03,
  wakeShift: 0.011,
  wakeRays: 0.03,
  wakeMost: 0.035,
  wakeGlint: 0.035,
  noseSplit: 0.25,
  noseApart: 20,
  noseRound: 0.08,
  maxSpeed: 1700,
  wakeTau: 0.35,
  tapsFull: 16,
  halfBlendMin: 4,
  halfBlendMax: 8,
};

export const CARD_VERTEX_SHADER = /* glsl */ `
attribute vec3 iAt;
attribute vec4 iQ;
attribute vec4 iShape;
attribute vec4 iPaper;
attribute vec4 iLens;
attribute vec4 iLook;
attribute vec4 iDrum;
attribute vec4 iMore;
attribute float iLayer;
attribute vec4 iSheet;
attribute vec2 iSheetAnim;

uniform float slots;
uniform float globeMode;

varying vec2 vUv;
varying vec2 vSheetUv;
varying vec3 vNormal;
varying vec3 vLit;
varying float vGrimoire;
varying float vBendShade;
flat varying vec4 vCut;
flat varying vec4 vLook;

vec3 turned(vec4 q, vec3 v) {
  return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}

vec3 laneAt(float a, vec4 drum) {
  float over = abs(a) - drum.y;
  if (over <= 0.0) return vec3(a, 0.0, 0.0);
  float turn = min(over / drum.z, 1.5707963);
  return vec3(sign(a) * (drum.y + drum.z * sin(turn)), -drum.z * (1.0 - cos(turn)), sign(a) * turn);
}

// Flat-plateau C1 circular-arc profile for the full-page spine elastica:
// f(0)=0, f'(0)=0, f(1)=1, f'(1)=0 with broad constant-radius curvature f'(t) = 1.25 * (1 - (2t-1)^4).
float paperArcProfile(float t) {
  return t * t * (5.0 - t * (10.0 - t * (10.0 - 4.0 * t)));
}

// Smooth C1-start continuous tip-roll profile for the wind-bent top-outer corner:
// f(0)=0, f'(0)=0 (zero hinge crease), gentle peak f'=1.33, and f'(1)=1.0 so the corner tip
// keeps curving smoothly through (u=1, v=1) instead of flattening into a rigid 90 deg triangle.
float cornerBendProfile(float t) {
  return t * t * (2.0 - t);
}

// Spine-anchored inextensible grimoire paper sheet with:
// 1. 3-point Gauss-Legendre rotational air-drag cantilever elastica (clamped tangent at inner spine u = 0)
// 2. True inextensible 3-point Gauss-Legendre diagonal top-outer corner wind-resistance bend
//    (top-left on front-left/left pages) strictly vanishing before both spine (u = 0) and bottom edge (v = 0)
// 3. Outward-travelling aeroelastic paper flutter ripple concentrated toward the free upper-outer corner
vec3 evalGrimoireSheet(vec2 uvC, vec2 dims, vec4 sheet, vec2 anim, out float cornerMask) {
  float u = clamp(uvC.x, 0.0, 1.0);
  float v = clamp(uvC.y, 0.0, 1.0);

  float spineBend = sheet.y;
  float cornerCurl = sheet.z;
  float flutterAmp = sheet.w;
  float wavePhase = anim.x;
  float hingeShift = anim.y;

  // 1. Rotational air-drag body elastica: firmer near bottom palm pocket (v = 0), supple toward free top (v = 1)
  float vSmooth = smoothstep(0.0, 1.0, v);
  float bodyTheta = spineBend * mix(0.28, 1.0, vSmooth);

  float Lx = dims.x;
  float Ly = dims.y;
  float sX = u * Lx;

  // 3-point Gauss-Legendre inextensible arc-length integration along radial span u in [0, 1]
  float th1 = bodyTheta * paperArcProfile(0.11270167 * u);
  float th2 = bodyTheta * paperArcProfile(0.50000000 * u);
  float th3 = bodyTheta * paperArcProfile(0.88729833 * u);

  float px = -0.5 * Lx + sX * (0.27777778 * cos(th1) + 0.44444444 * cos(th2) + 0.27777778 * cos(th3));
  float py = (v - 0.5) * Ly;
  float pz = sX * (0.27777778 * sin(th1) + 0.44444444 * sin(th2) + 0.27777778 * sin(th3));

  float thU = bodyTheta * paperArcProfile(u);
  float ct = cos(thU);
  float st = sin(thU);

  // 2. True inextensible diagonal top-outer corner wind-resistance bend (~50 deg oblique hinge):
  //    Guarantees exact zero displacement along spine (u = 0) and bottom edge (v = 0) for any aspect ratio,
  //    while focusing a supple, broad wind bend across the upper-outer / top-left corner with zero dog-ear crease.
  const float dx = 0.64278761; // cos(50 deg)
  const float dy = 0.76604444; // sin(50 deg)
  float maxSafeH = min(Lx * dx, Ly * dy) * 0.93;
  float H = min(Lx * clamp(0.56 + hingeShift, 0.50, 0.59), maxSafeH);

  float xLoc = (u - 1.0) * Lx;
  float yLoc = (v - 1.0) * Ly;
  float s = max(0.0, H + xLoc * dx + yLoc * dy);
  float xi = clamp(s / max(H, 1e-4), 0.0, 1.0);
  cornerMask = xi * xi;

  float phU = 0.0;
  if (s > 1e-5) {
    float ph1 = cornerCurl * cornerBendProfile(0.11270167 * xi);
    float ph2 = cornerCurl * cornerBendProfile(0.50000000 * xi);
    float ph3 = cornerCurl * cornerBendProfile(0.88729833 * xi);
    phU = cornerCurl * cornerBendProfile(xi);
    float dd = s * (0.27777778 * cos(ph1) + 0.44444444 * cos(ph2) + 0.27777778 * cos(ph3) - 1.0);
    float dz = s * (0.27777778 * sin(ph1) + 0.44444444 * sin(ph2) + 0.27777778 * sin(ph3));

    px += dd * dx * ct - dz * st;
    py += dd * dy;
    pz += dd * dx * st + dz * ct;
  }

  // 3. Smooth long-wavelength outward-travelling aeroelastic paper flutter (peaking at the free top corner)
  float flutterEnv = u * u * mix(0.10, 1.0, vSmooth) * (0.38 + 0.85 * cornerMask);
  float wave1 = sin(u * 2.5 + v * 1.3 - wavePhase);
  float wave2 = 0.26 * sin(u * 4.2 + v * 2.0 - wavePhase * 1.45 + 0.9);
  float ripple = flutterAmp * flutterEnv * (wave1 + wave2);

  float cph = cos(phU);
  float sph = sin(phU);
  float nbx = -dx * sph;
  float nby = -dy * sph;
  float nbz = cph;

  px += ripple * (nbx * ct - nbz * st);
  py += ripple * nby;
  pz += ripple * (nbx * st + nbz * ct);

  return vec3(px, py, pz);
}

void main() {
  vUv = uv;
  vSheetUv = uv;
  vCut = vec4(iShape.zw, iLook.x, iShape.x / iShape.y);
  vLook = vec4(iLook.yzw, iLayer);

  vec2 dims = iShape.xy;
  float bend = iPaper.x;
  float axis = iPaper.y;
  float flutter = iPaper.z;
  float size = iLens.w;
  vec4 drum = iDrum;

  vec2 drawn = position.xy * dims;
  float c = cos(axis);
  float s = sin(axis);
  float across = drawn.x * c + drawn.y * s;
  float lengthAlong = -drawn.x * s + drawn.y * c;

  float bent = across;
  float z = 0.0;
  float tilt = 0.0;
  if (abs(bend) > 1e-4) {
    float r = dims.x / bend;
    tilt = across / r;
    bent = r * sin(tilt);
    z = r * (1.0 - cos(tilt));
  }

  float k = 3.14159265 / max(dims.x, dims.y);
  float wave = lengthAlong * k + iPaper.w;
  z += flutter * sin(wave);

  vec3 lie = normalize(vec3(-sin(tilt), -flutter * k * cos(wave), cos(tilt)));
  vec3 local = vec3(bent * c - lengthAlong * s, bent * s + lengthAlong * c, z);
  vec3 localNorm = vec3(lie.x * c - lie.y * s, lie.x * s + lie.y * c, lie.z);

  // Exact spherical exponential-map dome when forming Section 5's complete 3D pages globe:
  // Every vertex of every page lies mathematically on the exact unit sphere r = 1.0 (centered at 0,0,-1)
  if (globeMode > 0.5) {
    float ang = length(drawn);
    vec2 radDir = ang > 1e-5 ? drawn / ang : vec2(1.0, 0.0);
    float sinA = sin(ang);
    float cosA = cos(ang);
    vec3 sphPos = vec3(radDir * sinA, cosA - 1.0);
    vec3 sphNorm = normalize(vec3(sphPos.x, sphPos.y, sphPos.z + 1.0));
    sphPos += sphNorm * (flutter * sin(wave));
    local = mix(local, sphPos, globeMode);
    localNorm = normalize(mix(localNorm, sphNorm, globeMode));
  }

  float gWeight = clamp(iSheet.x, 0.0, 1.0);
  vGrimoire = gWeight;
  vBendShade = 0.0;

  if (gWeight > 0.001) {
    float cMask = 0.0;
    float dummyMask = 0.0;
    vec3 gPos = evalGrimoireSheet(uv, dims, iSheet, iSheetAnim, cMask);
    float eps = 0.004;
    vec3 gDu =
      evalGrimoireSheet(vec2(min(1.0, uv.x + eps), uv.y), dims, iSheet, iSheetAnim, dummyMask) -
      evalGrimoireSheet(vec2(max(0.0, uv.x - eps), uv.y), dims, iSheet, iSheetAnim, dummyMask);
    vec3 gDv =
      evalGrimoireSheet(vec2(uv.x, min(1.0, uv.y + eps)), dims, iSheet, iSheetAnim, dummyMask) -
      evalGrimoireSheet(vec2(uv.x, max(0.0, uv.y - eps)), dims, iSheet, iSheetAnim, dummyMask);
    vec3 gCross = cross(gDu, gDv);
    vec3 gNorm = length(gCross) > 1e-6 ? normalize(gCross) : vec3(0.0, 0.0, 1.0);

    local = mix(local, gPos, gWeight);
    vec3 mixN = mix(localNorm, gNorm, gWeight);
    localNorm = length(mixN) > 1e-6 ? normalize(mixN) : gNorm;
    float bendEnergy = clamp(abs(gPos.z) / max(dims.x * 0.26, 0.01), 0.0, 1.0);
    float cornerEnergy = clamp(cMask * abs(iSheet.z) / 0.90, 0.0, 1.0);
    vBendShade = gWeight * max(bendEnergy * 0.55, cornerEnergy);
  }

  float darker = 0.0;
  if (drum.w > 0.0) {
    vec3 m = laneAt(drum.x, drum);
    vec3 p = laneAt(drum.x + drawn.y, drum);
    float up = p.x - m.x;
    float back = p.y - m.y;
    vec3 rolled = vec3(drawn.x, up * cos(m.z) - back * sin(m.z), up * sin(m.z) + back * cos(m.z));
    local = mix(local, rolled, drum.w);
    darker = drum.w * iMore.x * min(1.0, 1.0 - cos(p.z));
  }

  vec3 world = iAt + turned(iQ, local * size);
  vec3 normal = normalize(turned(iQ, localNorm));

  vNormal = mat3(viewMatrix) * normal;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);

  float far = clamp((gl_Position.w - iMore.z) / max(iMore.w - iMore.z, 0.001), 0.0, 1.0);
  vLit = vec3(1.0, darker, (slots - 1.0 - iMore.y + 0.999 * far) / max(slots, 1.0));
  gl_Position.xy = gl_Position.xy * iLens.x + iLens.yz * gl_Position.w;
}
`;

export const CARD_FRAGMENT_SHADER = /* glsl */ `
precision highp sampler2DArray;

uniform sampler2DArray layers;
uniform float shade;
uniform vec4 box;
uniform float boxRound;
uniform vec4 frame;
uniform vec3 ground;
uniform float softEdge;
uniform float useRealDepth;
uniform float globeMode;

varying vec2 vUv;
varying vec2 vSheetUv;
varying vec3 vNormal;
varying vec3 vLit;
varying float vGrimoire;
varying float vBendShade;
flat varying vec4 vCut;
flat varying vec4 vLook;

float paperHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float paperSmoothNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(paperHash(i), paperHash(i + vec2(1.0, 0.0)), u.x),
    mix(paperHash(i + vec2(0.0, 1.0)), paperHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  if (vLit.x < 0.003) discard;

  float corner = vCut.z;
  float clip = vLook.x;
  vec2 uv = vUv;
  vec3 n = normalize(vNormal);

  float isBack = 0.0;
  if (!gl_FrontFacing) {
    uv.x = 1.0 - uv.x;
    n = -n;
    isBack = 1.0;
  }

  vec2 at = 0.5 + (uv - 0.5) * vCut.xy;
  vec4 col = texture(layers, vec3(at, vLook.w));

  // Pixel-accurate rounded corners SDF (clamp fwidth so grazing silhouette folds on bent paper never punch holes!)
  vec2 px = clamp(fwidth(vUv), vec2(1e-5), vec2(0.045));
  vec2 halfSize = 0.5 / px;
  float r = 0.5 * corner * (1.0 / px.x + vCut.w / px.y);
  vec2 q = abs(vUv - 0.5) / px - (halfSize - r);
  float inside = r - length(max(q, 0.0)) - min(max(q.x, q.y), 0.0);

  // Subtle dark border on Sections 2 & 3; crisp thin cut-paper edge on Section 1 grimoire
  float nearBorder = smoothstep(0.42, 0.485, max(abs(vUv.x - 0.5), abs(vUv.y - 0.5)));
  float edgeBand = (1.0 - smoothstep(0.0, 1.4, inside)) * mix(1.0, nearBorder, vGrimoire);
  col.rgb *= 1.0 - mix(0.14, 0.035, vGrimoire) * edgeBand;

  if (vGrimoire > 0.005) {
    // Crisp cut-paper outer & top edge highlight so nested grimoire leaves separate like real thin paper
    float freeMask = smoothstep(0.06, 0.24, vSheetUv.x) * nearBorder;
    float cutRim = vGrimoire * freeMask * (1.0 - smoothstep(0.5, 2.4, inside)) * smoothstep(0.18, 0.72, inside);
    col.rgb = mix(col.rgb, mix(col.rgb, vec3(0.98, 0.965, 0.935), 0.52), cutRim * 0.52);

    // Smooth anti-aliased matte paper micro-fiber grain anchored in paper UV space (zero temporal shimmer)
    float f1 = paperSmoothNoise(vSheetUv * vec2(115.0, 138.0));
    float f2 = paperSmoothNoise(vSheetUv * vec2(38.0, 210.0) + vec2(13.7, 4.2));
    float fiber = ((f1 * 0.62 + f2 * 0.38) - 0.5) * 0.022 * vGrimoire;
    col.rgb += fiber;
  }

  // Sections 2 & 3 directional shading (unchanged)
  float litCard = dot(n, normalize(vec3(-0.35, 0.5, 0.8)));
  float dimCard = 1.0 - shade * (1.0 - smoothstep(-0.1, 0.8, litCard));

  // Section 1 grimoire paper shading: raking front-right directional wrap lighting so
  // wind-bent top-left & top-outer corners reveal clear, continuous real-paper tonal roll-off across the curve
  float litPaper = dot(n, normalize(vec3(0.60, 0.14, 0.79)));
  float paperWrap = clamp((litPaper + 0.28) / 1.28, 0.0, 1.0);
  float dimPaper = mix(0.54, 1.03, smoothstep(0.0, 1.0, paperWrap));
  float dim = mix(dimCard, dimPaper, vGrimoire);

  // Book-spine gutter AO + subtle palm-pocket shadow + curved-corner paper sheen + thin-paper scatter
  float gNear = 1.0 - smoothstep(0.0, 0.44, vSheetUv.x);
  float spineAO = 1.0 - 0.36 * vGrimoire * gNear * gNear;
  float palmNear = 1.0 - smoothstep(0.0, 0.24, vSheetUv.y);
  float palmAO = 1.0 - 0.13 * vGrimoire * palmNear * palmNear;

  float grazing = clamp(1.0 - abs(n.z), 0.0, 1.0);
  float cornerCrest = smoothstep(0.08, 0.72, vBendShade) * (1.0 - 0.42 * smoothstep(0.72, 1.0, vBendShade));
  float paperSheen = vGrimoire * (
    0.068 * grazing * grazing +
    0.070 * cornerCrest * smoothstep(0.10, 0.88, litPaper)
  );
  float thinScatter = vGrimoire * 0.042 * (1.0 - smoothstep(-0.18, 0.48, litPaper)) * smoothstep(0.18, 0.95, vSheetUv.x);

  // Wall / frame clipping with subtle right-edge feather when softEdge > 0
  float keep = 1.0;
  if (clip > 0.0) {
    vec4 b = clip > 1.0 ? frame : box;
    vec2 f = gl_FragCoord.xy;
    float br = clip > 1.0 ? 0.0 : boxRound;
    if (br > 0.0) {
      vec2 o = abs(f - 0.5 * (b.xy + b.zw)) - (0.5 * (b.zw - b.xy) - br);
      keep = clamp(br - length(max(o, 0.0)) - min(max(o.x, o.y), 0.0) + 0.5, 0.0, 1.0);
    } else {
      float rightFade = softEdge > 0.5 ? smoothstep(0.0, softEdge, b.z - f.x) : clamp(b.z - f.x + 0.5, 0.0, 1.0);
      keep =
        clamp(f.x - b.x + 0.5, 0.0, 1.0) *
        rightFade *
        clamp(f.y - b.y + 0.5, 0.0, 1.0) *
        clamp(b.w - f.y + 0.5, 0.0, 1.0);
    }
  }

  float a = vLit.x * clamp(inside, 0.0, 1.0) * keep * vLook.z;
  if (useRealDepth > 0.5) {
    // Discard sub-pixel exterior dust before hardware Z-write while preserving smooth
    // anti-aliased edge coverage on both 1x and 2x DPR displays (paired with 4x MSAA on sheetsRT).
    if (inside < 0.08 || a < 0.004) discard;
    a = vLit.x * smoothstep(0.08, 1.08, inside) * keep * vLook.z;
  } else if (a < 0.004) {
    discard;
  }

  gl_FragDepth = mix(vLit.z, gl_FragCoord.z, useRealDepth);
  vec3 shaded = col.rgb * dim * spineAO * palmAO * (1.0 - vLit.y) + vec3(paperSheen + thinScatter) * vec3(1.0, 0.985, 0.96);

  if (globeMode > 0.5) {
    // Dramatic 3D planetary globe shading: bright upper-front key lighting, smooth horizon roll-off,
    // darkened interior back-hemisphere pages, and a subtle cool crystalline rim echoing Reference Image 2
    float litGlobe = dot(n, normalize(vec3(-0.18, 0.62, 0.76)));
    float frontShade = mix(0.30, 1.12, smoothstep(-0.28, 0.86, litGlobe));
    float backMult = mix(1.0, 0.24, isBack);
    float rimPow = pow(1.0 - clamp(abs(n.z), 0.0, 1.0), 2.6);
    vec3 rimGlow = vec3(0.40, 0.74, 1.0) * rimPow * 0.28 * (1.0 - isBack);
    // Crisp dark architectural page-edge separation on the spherical shell
    float pageSeam = 1.0 - 0.16 * (1.0 - smoothstep(0.0, 1.8, inside));
    vec3 globeShaded = col.rgb * frontShade * backMult * pageSeam + rimGlow;
    shaded = mix(shaded, globeShaded, globeMode);
  }

  gl_FragColor = vec4(mix(clamp(shaded, 0.0, 1.0), ground, vLook.y), a);
}
`;

export const FULLSCREEN_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export function makeMaskFragmentShader(step: number, channel: 'a' | 'r'): string {
  const half = step / 2;
  return /* glsl */ `
precision highp float;
uniform sampler2D from;
uniform vec2 texel;
void main() {
  vec2 base = floor(gl_FragCoord.xy) * ${step}.0;
  float anyHit = 0.0;
  for (int j = 0; j < ${half}; j++) {
    for (int i = 0; i < ${half}; i++) {
      anyHit = max(anyHit, texture2D(from, (base + vec2(float(i), float(j)) * 2.0 + 1.0) * texel).${channel});
    }
  }
  gl_FragColor = vec4(anyHit > 0.0 ? 1.0 : 0.0);
}
`;
}

export const WAKE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;
uniform sampler2D field;
uniform vec2 texel;
uniform vec2 frame;
uniform float dt;
uniform vec2 from;
uniform vec2 to;
uniform vec2 force;
uniform float radius;
uniform float take;
varying vec2 vUv;

vec2 at(vec2 uv) {
  return texture2D(field, uv).xy;
}

void main() {
  vec2 uv = vUv - at(vUv) * dt / frame;
  vec2 e = vec2(texel.x, 0.0);
  vec2 n = vec2(0.0, texel.y);
  vec2 c = at(uv);
  vec2 E = at(uv + e);
  vec2 W = at(uv - e);
  vec2 N = at(uv + n);
  vec2 S = at(uv - n);
  vec2 NE = at(uv + e + n);
  vec2 NW = at(uv - e + n);
  vec2 SE = at(uv + e - n);
  vec2 SW = at(uv - e - n);

  vec2 gathers = vec2(
    E.x - 2.0 * c.x + W.x + 0.25 * (NE.y - NW.y - SE.y + SW.y),
    N.y - 2.0 * c.y + S.y + 0.25 * (NE.x - NW.x - SE.x + SW.x)
  );
  c = (c + 0.2 * gathers) * exp(-dt / ${POST_CFG.wakeTau.toFixed(3)});

  vec2 p = vUv * frame;
  vec2 stroke = to - from;
  float along = clamp(dot(p - from, stroke) / max(dot(stroke, stroke), 1e-6), 0.0, 1.0);
  float d = length(p - from - stroke * along);
  c += (force - c) * take * exp(-d * d / (radius * radius)) * step(1e-3, dot(force, force));

  gl_FragColor = vec4(c, (E.y - W.y) - (N.x - S.x), 1.0);
}
`;

export const POST_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform sampler2D sheets;
uniform sampler2D mask;
uniform vec2 cell;
uniform sampler2D wake;
uniform float stirred;
uniform vec2 nose;
uniform vec2 size;
uniform vec2 centre;
uniform vec2 ring;
uniform float appear;
uniform float prism;
uniform float edges;
uniform vec3 paper;
uniform sampler2D halfRays;
uniform float halfOn;
uniform float pixel;
uniform float blueAura;
uniform float uTime;

varying vec2 vUv;

float auraHash(float n) {
  return fract(sin(n) * 43758.5453123);
}

vec4 tap(vec2 p) {
  vec2 uv = p / size;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec4(0.0);
  return texture2D(sheets, uv);
}

// Triangular RGB spectral dispersion kernel (red -> green -> blue),
// shifting to an electric cyan-cobalt glitch spectrum when blueAura > 0.5
vec3 spectrum(float t) {
  vec3 c = clamp(abs(mod(t * 4.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  vec3 rainbow = mix(vec3(1.0), c, 0.85);
  if (blueAura < 0.01) return rainbow;
  // Electric cobalt -> cyan -> ice-white spectral rays (matches hover blue-glitch aura!)
  vec3 blueSpec = mix(
    vec3(0.06, 0.42, 1.0),
    mix(vec3(0.28, 0.86, 1.0), vec3(0.85, 0.96, 1.0), smoothstep(0.55, 1.0, t)),
    smoothstep(0.0, 0.65, t)
  );
  return mix(rainbow, blueSpec, blueAura * 0.82);
}

float ease(float x) {
  x = clamp(x, 0.0, 1.0);
  return x * x * (3.0 - 2.0 * x);
}

bool bare(vec2 p, vec2 dir, float reach) {
  float span = reach + 4.0;
  float steps = max(1.0, ceil(span / 32.0));
  if (steps + 1.0 > 9.0) return false;
  for (int k = 0; k < 9; k++) {
    if (float(k) > steps) break;
    if (texture2D(mask, (p + dir * span * (float(k) / steps - 0.5)) * cell).r > 0.0) return false;
  }
  return true;
}

vec4 rays(vec2 p, vec2 dir, float reach, out vec3 cover) {
  vec3 colour = vec3(0.0);
  cover = vec3(0.0);
  if (reach < 0.75 * pixel) {
    vec4 c = tap(p);
    cover = vec3(c.a);
    return c;
  }
  if (bare(p, dir, reach)) return vec4(0.0);
  vec3 weights = vec3(0.0);

#ifdef HALF
  uvec2 h = uvec2(gl_FragCoord.xy) * uvec2(1597334677u, 3812015801u);
  float grain = float((h.x ^ h.y) * 1597334677u) / 4294967296.0;
  const int most = 32;
  float apart = 1.5;
#else
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  const int most = ${POST_CFG.tapsFull};
  float apart = 3.0;
#endif

  float taps = clamp(ceil(reach / (apart * pixel)), 4.0, float(most));
  for (int i = 0; i < most; i++) {
    if (float(i) >= taps) break;
    float t = (float(i) + grain) / taps;
    vec4 c = tap(p + dir * reach * (t - 0.5));
    vec3 k = spectrum(t);
    colour += c.rgb * k;
    cover += c.a * k;
    weights += k;
  }
  cover /= weights;
  return vec4(colour / weights, 1.0);
}

void main() {
  vec2 p = vUv * size;
  vec2 c = p - centre;
  float dist = length(c);
  vec2 dir = dist > 0.0 ? c / dist : vec2(0.0);
  float shorter = min(size.x, size.y);

  // Subtle center optical lens pull
  float far0 = dist / shorter;
  float pull = ${POST_CFG.lens.toFixed(3)} * appear * exp(-far0 * far0 / ${(2 * POST_CFG.spread ** 2).toFixed(4)});

  // Interactive pointer fluid wake
  vec2 flow = vec2(0.0);
  float curl = 0.0;
  if (stirred > 0.5) {
    vec4 w = texture2D(wake, vUv);
    flow = w.xy;
    curl = w.z;
  }
  float speed = length(flow);
  vec2 seenAt = c * (1.0 - pull) - flow * ${POST_CFG.wakeShift.toFixed(4)} * pixel;
  float d = length(seenAt);

  // Annular spectral prism around ring radius + soft outer screen-edge prism
  float x = (d - ring.x) / max(ring.y, 1.0);
  float near = prism * exp(-pow((x + 1.0) / 0.6, 2.0));
  // When blueAura is active (Section 5 Earth), wrap an organic flickering electric-blue chromatic dispersion
  // halo right along Earth's curved outer rim & fluid wake (matching the hover fluid-wake glitch aura!)
  float auraRim = blueAura * exp(-pow((d - ring.x * 1.02) / max(ring.y * 0.52, 1.0), 2.0));
  vec2 e = abs(2.0 * vUv - 1.0);
  float far = edges * ease((max(e.x, e.y) - ${(1 - POST_CFG.edge).toFixed(3)}) / ${POST_CFG.edge.toFixed(3)});
  float reach =
    ring.y * near * ${(POST_CFG.nearSmear + POST_CFG.nearSplit).toFixed(3)} +
    ring.y * auraRim * 0.42 +
    shorter * far * ${(POST_CFG.farSmear + POST_CFG.farSplit).toFixed(3)};

  vec2 stretch = dir * reach;
  if (blueAura > 0.5) {
    // Smooth organic turbulent glitching chromatic rim rays (zero hard wedge steps — pure fluid-wake blue aura!)
    float ang = atan(c.y, c.x);
    float wA = sin(ang * 5.0 - uTime * 4.2) * cos(ang * 3.0 + uTime * 2.9);
    float wB = sin(ang * 13.0 + uTime * 9.5) * 0.5 + 0.5;
    float wC = sin(ang * 23.0 - uTime * 15.0) * 0.5 + 0.5;
    float burst = smoothstep(0.52, 0.96, wB * 0.65 + wC * 0.35);
    vec2 tang = vec2(-dir.y, dir.x);
    float rimMask = auraRim * smoothstep(ring.x * 0.78, ring.x * 0.96, d);
    stretch += (dir * (11.0 + burst * 22.0) + tang * (wA * 14.0)) * pixel * rimMask;
    seenAt += tang * (wA * burst * 6.5 * pixel * rimMask);
  }
  if (speed > 1.0) {
    vec2 way = flow / speed;
    float wakeScale = mix(${POST_CFG.wakeRays.toFixed(4)}, 0.048, blueAura);
    float wakeMax = mix(${POST_CFG.wakeMost.toFixed(4)}, 0.062, blueAura);
    float drawn = min(speed * wakeScale, shorter / pixel * wakeMax) * pixel;
    stretch += (dot(way, dir) < 0.0 ? -way : way) * drawn;
  }

  float drawnOut = length(stretch);
  vec2 way = drawnOut > 0.0 ? stretch / drawnOut : dir;
  float light = appear * exp(-pow(d / max(0.8 * (ring.x - ring.y), 1.0), 2.0));

#ifdef HALF
  if (drawnOut < ${(POST_CFG.halfBlendMin / 2).toFixed(1)} * pixel) {
    gl_FragColor = vec4(0.0);
    return;
  }
  vec3 cover;
  vec4 seen = rays(centre + seenAt, way, drawnOut, cover);
  float a = clamp(max(cover.r, max(cover.g, cover.b)), 0.0, 1.0);
  vec3 rgb = mix(seen.rgb, cover, light) + paper * max(vec3(0.0), vec3(a) - cover);
  gl_FragColor = vec4(rgb, a);
#else
  float drawnFar = halfOn * smoothstep(${POST_CFG.halfBlendMin.toFixed(1)} * pixel, ${POST_CFG.halfBlendMax.toFixed(1)} * pixel, drawnOut);
  vec4 comp = vec4(0.0);
  if (drawnFar < 1.0) {
    vec3 cover;
    vec4 seen = rays(centre + seenAt, way, drawnOut, cover);
    float a = clamp(max(cover.r, max(cover.g, cover.b)), 0.0, 1.0);
    vec3 rgb = mix(seen.rgb, cover, light) + paper * max(vec3(0.0), vec3(a) - cover);
    comp = vec4(rgb, a);
  }
  if (drawnFar > 0.0) {
    comp = mix(comp, texture2D(halfRays, vUv), drawnFar);
  }
  vec3 colour = comp.rgb;
  float alpha = clamp(comp.a, 0.0, 1.0);
  colour *= 1.0 + ${POST_CFG.wakeGlint.toFixed(4)} * clamp(curl / 500.0, -1.0, 1.0);
  if (speed > 1.0 && alpha > 0.001) {
    vec2 apart = flow / speed * ${POST_CFG.noseApart.toFixed(1)} * pixel / size;
    vec3 parted = vec3(length(texture2D(wake, vUv + apart).xy), speed, length(texture2D(wake, vUv - apart).xy));
    vec2 round = (vUv * size - nose) / (${POST_CFG.noseRound.toFixed(3)} * shorter);
    colour +=
      ${POST_CFG.noseSplit.toFixed(3)} * exp(-dot(round, round)) * (parted - dot(parted, vec3(1.0 / 3.0))) / ${POST_CFG.maxSpeed.toFixed(1)} * alpha;
  }

  if (blueAura > 0.5 && alpha > 0.001) {
    // Constantly active fluid-swirled electric-blue glitching aura fringe around Earth's silhouette
    float curlEnergy = clamp(abs(curl) / 220.0 + speed / 1350.0, 0.0, 1.0);
    float rimOuter = smoothstep(ring.x * 0.82, ring.x * 1.02, d) * auraRim;
    float ang = atan(c.y, c.x);
    float shimmerA = sin(ang * 9.0 - uTime * 8.5) * 0.5 + 0.5;
    float shimmerB = sin(ang * 19.0 + uTime * 14.0) * 0.5 + 0.5;
    float arcSpark = smoothstep(0.48, 0.96, shimmerA * 0.6 + shimmerB * 0.4);
    float splitDist = (5.0 + 11.0 * arcSpark) * pixel;
    vec4 tapOut = tap(centre + seenAt + dir * splitDist);
    vec4 tapIn = tap(centre + seenAt - dir * splitDist);
    float rimSplit = clamp(abs(tapOut.a - tapIn.a) * 0.85, 0.0, 1.0) * rimOuter;
    // Vivid electric blue / cyan chromatic dispersion glow matching hover wake aura
    vec3 electricBlue = mix(vec3(0.04, 0.46, 1.0), vec3(0.38, 0.92, 1.0), clamp(curlEnergy * 0.75 + arcSpark * 0.45, 0.0, 1.0));
    colour += electricBlue * (rimOuter * (0.34 + 0.44 * curlEnergy) + rimSplit * (0.62 + 0.50 * arcSpark)) * alpha;
    alpha = clamp(alpha + rimSplit * 0.40, 0.0, 1.0);
  }

  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy + 17.0, vec2(0.06711056, 0.00583715))));
  gl_FragColor = vec4(clamp(colour + (noise - 0.5) / 255.0 * alpha, 0.0, 1.0), alpha);
#endif
}
`;

// ============================================================================
// SECTION 5 — 3D PLANET EARTH SURFACE + SWIRLING CLOUDS + ELECTRIC-BLUE CORONA
// ============================================================================

export const EARTH_VERTEX_SHADER = /* glsl */ `
uniform vec3 uPos;
uniform float uRadius;
uniform vec4 uQuat;

varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vTangent;
varying vec3 vBitangent;
varying vec3 vViewDir;

vec3 turned(vec4 q, vec3 v) {
  return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}

void main() {
  vUv = uv;
  vec3 nLocal = normalize(normal);
  // Analytic spherical East/North tangent frame (zero UV seam derivative artifacts)
  vec3 rawEast = vec3(nLocal.z, 0.0, -nLocal.x);
  vec3 eastLocal = length(rawEast) > 1e-4 ? normalize(rawEast) : vec3(1.0, 0.0, 0.0);
  vec3 northLocal = normalize(cross(nLocal, eastLocal));

  vec3 nWorld = normalize(turned(uQuat, nLocal));
  vec3 tWorld = normalize(turned(uQuat, eastLocal));
  vec3 bWorld = normalize(turned(uQuat, northLocal));

  vec3 world = uPos + nWorld * uRadius;
  vec4 viewPos = viewMatrix * vec4(world, 1.0);

  vNormal = normalize(mat3(viewMatrix) * nWorld);
  vTangent = normalize(mat3(viewMatrix) * tWorld);
  vBitangent = normalize(mat3(viewMatrix) * bWorld);
  vViewDir = normalize(-viewPos.xyz);

  gl_Position = projectionMatrix * viewPos;
}
`;

export const EARTH_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform sampler2D uDayMap;
uniform sampler2D uSpecMap;
uniform sampler2D uNormalMap;
uniform sampler2D uCloudMap;
uniform float uCloudOffset;
uniform float uOpacity;
uniform float uTime;

varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vTangent;
varying vec3 vBitangent;
varying vec3 vViewDir;

float eHash(float n) {
  return fract(sin(n) * 43758.5453);
}

void main() {
  if (uOpacity < 0.004) discard;

  vec3 Ngeom = normalize(vNormal);
  vec3 Vdir = normalize(vViewDir);
  float ndv = clamp(dot(Ngeom, Vdir), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, 3.0);

  // Sample directly with hardware RepeatWrapping (no fract() -> zero 1px meridian mipmap seam!)
  vec2 uvBase = vUv;
  vec2 uvCloud = vec2(vUv.x + uCloudOffset, vUv.y);
  vec2 uvCloudShadow = vec2(vUv.x + uCloudOffset - 0.0035, clamp(vUv.y - 0.0025, 0.0, 1.0));

  vec3 dayCol = texture2D(uDayMap, uvBase).rgb;
  float specMask = texture2D(uSpecMap, uvBase).r;
  vec3 nTex = texture2D(uNormalMap, uvBase).xyz * 2.0 - 1.0;
  float cloud = texture2D(uCloudMap, uvCloud).r;
  float cloudShadow = texture2D(uCloudMap, uvCloudShadow).r;

  // Perturb normal with NASA topography map (stronger relief over land, smooth glassy oceans)
  float bumpStrength = mix(0.75, 0.08, specMask);
  vec3 N = normalize(
    Ngeom +
    normalize(vTangent) * (nTex.x * bumpStrength) +
    normalize(vBitangent) * (nTex.y * bumpStrength)
  );

  // Dramatic planetary sun lighting from upper-front-left (under Lucius's looming gaze)
  vec3 L = normalize(vec3(-0.34, 0.52, 0.78));
  float ndl = dot(N, L);
  float diff = smoothstep(-0.28, 0.90, ndl);
  float wrapLight = mix(0.14, 1.18, diff);

  // Rich deep cobalt oceans & crisp natural NASA continents
  vec3 oceanBoost = vec3(dayCol.r * 0.70, dayCol.g * 1.06, clamp(dayCol.b * 1.56 + 0.07, 0.0, 1.0));
  vec3 landBoost = pow(max(dayCol, vec3(0.0)), vec3(0.86)) * vec3(1.16, 1.20, 1.06);
  vec3 albedo = mix(landBoost, oceanBoost, smoothstep(0.18, 0.72, specMask));

  // Subtle cloud shadow darkening on continents/oceans below drifting clouds
  albedo *= (1.0 - cloudShadow * 0.34 * diff);

  // Crisp ocean specular sun glint
  vec3 H = normalize(L + Vdir);
  float spec = pow(max(dot(N, H), 0.0), 38.0) * specMask * smoothstep(-0.02, 0.45, ndl);
  vec3 specCol = vec3(0.55, 0.86, 1.0) * spec * 0.56;

  // Composite lit Earth surface + delicate translucent drifting NASA clouds
  vec3 surface = albedo * wrapLight + specCol;
  float cloudLit = mix(0.18, 1.06, smoothstep(-0.24, 0.85, dot(Ngeom, L)));
  vec3 cloudCol = vec3(0.90, 0.96, 1.0) * cloudLit;
  vec3 earth = mix(surface, cloudCol, clamp(cloud * 0.74, 0.0, 0.80));

  // Luminous Rayleigh-blue atmospheric scattering rim + organic flickering electric-blue horizon lip
  float atmosLip = pow(1.0 - ndv, 5.2);
  float rimWave = 0.78 + 0.22 * sin(vUv.x * 50.0 + uTime * 8.0) * cos(vUv.y * 36.0 - uTime * 6.5);
  vec3 atmosCol = mix(vec3(0.04, 0.48, 1.0), vec3(0.45, 0.92, 1.0), atmosLip);
  earth += atmosCol * (fresnel * 0.52 + atmosLip * 0.72) * rimWave;

  gl_FragColor = vec4(clamp(earth, 0.0, 1.0), uOpacity);
}
`;

export const EARTH_AURA_VERTEX_SHADER = /* glsl */ `
uniform vec3 uPos;
uniform float uRadius;
uniform vec4 uQuat;

varying vec3 vNormal;
varying vec3 vViewDir;
varying vec3 vLocalDir;

vec3 turned(vec4 q, vec3 v) {
  return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}

void main() {
  vec3 nLocal = normalize(normal);
  vLocalDir = nLocal;
  vec3 nWorld = normalize(turned(uQuat, nLocal));
  vec3 world = uPos + nWorld * uRadius;
  vec4 viewPos = viewMatrix * vec4(world, 1.0);

  vNormal = normalize(mat3(viewMatrix) * nWorld);
  vViewDir = normalize(-viewPos.xyz);

  gl_Position = projectionMatrix * viewPos;
}
`;

export const EARTH_AURA_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uOpacity;
uniform float uTime;

varying vec3 vNormal;
varying vec3 vViewDir;
varying vec3 vLocalDir;

float h21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float n2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(h21(i), h21(i + vec2(1.0, 0.0)), u.x),
    mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  if (uOpacity < 0.004) discard;

  // BackSide of 1.16R outer shell: dot(-vNormal, vViewDir) is 0.0 at outer silhouette, ~0.50 at Earth limb
  float ndv = clamp(dot(-normalize(vNormal), normalize(vViewDir)), 0.0, 1.0);
  // Smooth volumetric corona peaking tightly around Earth's horizon and fading cleanly to 0 at shell edge
  float corona = pow(ndv, 2.0) * smoothstep(0.0, 0.26, ndv);

  // Swirling electric-blue plasma tendrils & organic flickering aura wisps (zero hard sector wedges!)
  float ang = atan(vLocalDir.y, vLocalDir.x);
  vec2 unitRing = vec2(cos(ang), sin(ang));
  float w1 = n2(unitRing * 3.8 + vec2(uTime * 1.7, vLocalDir.z * 3.5 - uTime * 1.3));
  float w2 = n2(unitRing * 8.5 + vec2(-uTime * 3.2, vLocalDir.y * 6.5 + uTime * 2.4));
  float w3 = n2(unitRing * 16.0 + vec2(uTime * 5.4, -uTime * 4.1));
  float gFlare = smoothstep(0.58, 0.94, w2 * 0.55 + w3 * 0.45);

  float energy = corona * (0.52 + 0.56 * w1 + 0.42 * w2 + 0.48 * gFlare);
  vec3 col = mix(vec3(0.04, 0.44, 1.0), vec3(0.46, 0.94, 1.0), clamp(w2 * 0.60 + gFlare * 0.55 + ndv * 0.35, 0.0, 1.0));
  float alpha = clamp(energy * 0.90 * uOpacity, 0.0, 0.94);

  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, alpha);
}
`;
