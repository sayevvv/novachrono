import { clamp } from '../engine/math';

const INK_VERT = /* glsl */ `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const INK_FRAG = /* glsl */ `
precision highp float;

uniform vec2 uResolution;
uniform float uProgress;

varying vec2 vUv;

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 5; i++) {
    v += a * vnoise(p);
    p = rot * p * 2.03 + vec2(13.1, 7.7);
    a *= 0.5;
  }
  return v;
}

float smoother(float x) {
  x = clamp(x, 0.0, 1.0);
  return x * x * x * (x * (x * 6.0 - 15.0) + 10.0);
}

// Organic sumi-e ink field radiating from the exact center of the viewport:
// Combines radial distance, angular dendritic ink tendrils, domain-warped fluid lobes,
// and fine absorbent-paper capillary grain.
float inkDistance(vec2 p, float seedShift) {
  float d = length(p);
  float ang = atan(p.y, p.x);

  // Domain-warped fluid lobes
  vec2 q = vec2(
    fbm(p * 2.8 + vec2(seedShift, 1.4)),
    fbm(p * 2.8 + vec2(5.2 + seedShift, 3.1))
  );
  vec2 r = vec2(
    fbm(p * 4.4 + 1.45 * q + vec2(1.7, 9.2)),
    fbm(p * 4.4 + 1.45 * q + vec2(8.3, 2.8))
  );
  float lobes = fbm(p * 3.8 + 1.55 * r);

  // Radial dendritic ink fingers shooting outward from center
  vec2 dirVec = vec2(cos(ang), sin(ang));
  float rays = fbm(dirVec * 3.4 + vec2(d * 1.9, seedShift * 0.7));
  float fineRays = fbm(dirVec * 7.8 + vec2(d * 3.4, seedShift * 1.3));

  // Fine absorbent manga-paper micro-bleed edge
  float grain = fbm(p * 24.0 + r * 2.0);

  // Zero warp right at exact dead center so ink always starts as a tight drop at (50%, 50%)
  float warpEnv = smoothstep(0.0, 0.14, d);
  float warp = warpEnv * (
    (lobes - 0.5) * 0.36 +
    (rays - 0.5) * 0.28 +
    (fineRays - 0.5) * 0.12 +
    (grain - 0.5) * 0.048
  );
  return d + warp;
}

// Scattered micro ink droplets right outside the advancing sumi-e front
float inkSplatter(vec2 p, float frontDist) {
  if (frontDist < -0.02 || frontDist > 0.16) return 0.0;
  vec2 cell = floor(p * 26.0);
  vec2 f = fract(p * 26.0) - 0.5;
  float rnd = hash21(cell + 19.3);
  if (rnd < 0.74) return 0.0;
  vec2 jitter = (vec2(hash21(cell + 3.1), hash21(cell + 7.9)) - 0.5) * 0.58;
  float dropR = mix(0.06, 0.24, fract(rnd * 37.1)) * (1.0 - smoothstep(0.0, 0.15, frontDist));
  float dDrop = length(f - jitter);
  return 1.0 - smoothstep(dropR * 0.55, dropR, dDrop);
}

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);
  float maxR = length(vec2(aspect * 0.5, 0.5)) + 0.38;

  // Phase 1 (0.00 -> 0.56): Organic sumi-e black ink spreads from exact center,
  // engulfing Section 4's white smiling face in fractal tendrils & ink splatters.
  if (uProgress <= 0.56) {
    float t1 = smoother(uProgress / 0.56);
    if (t1 <= 0.001) {
      gl_FragColor = vec4(0.0);
      return;
    }

    float field = inkDistance(p, 0.0);
    // Start strictly at -0.04 so center drop blossoms cleanly from 0px at t1 = 0
    float radius = mix(-0.04, maxR, pow(t1, 0.88));
    float edge = field - radius;

    // Crisp feathered sumi-e bleed edge (no muddy blur, razor ink boundary)
    float inkCore = 1.0 - smoothstep(-0.014, 0.010, edge);
    // Scattered ink droplets flying just ahead of the spreading pool
    float drops = inkSplatter(p, edge) * smoothstep(0.04, 0.22, t1) * (1.0 - smoothstep(0.82, 0.96, t1));
    float alpha = clamp(max(inkCore, drops), 0.0, 1.0);

    // Subtle damp ink-capillary graphite rim right along the wet bleeding edge
    // (gives dramatic tactile definition even where ink crosses dark regions)
    float wetRim = smoothstep(-0.022, -0.002, edge) * (1.0 - smoothstep(-0.002, 0.012, edge));
    float rimVis = wetRim * smoothstep(0.05, 0.20, t1) * (1.0 - smoothstep(0.84, 0.96, t1));
    vec3 col = mix(vec3(0.0), vec3(0.11, 0.11, 0.12), rimVis * 0.65);

    // Guarantee 100% solid pure black at Phase 1 handoff (t1 >= 0.95)
    float solidLock = smoothstep(0.92, 0.99, t1);
    alpha = max(alpha, solidLock);
    col *= (1.0 - solidLock);

    gl_FragColor = vec4(col * alpha, alpha);
    return;
  }

  // Phase 2 (0.56 -> 1.00): Center ink bloom parts organically from (50%, 50%) outward,
  // revealing Section 5 (Lucius's crimson gaze, ZOGRATIS serif wordmark & 3D Pages Globe).
  float t2 = smoother((uProgress - 0.56) / 0.44);
  if (t2 >= 0.999) {
    gl_FragColor = vec4(0.0);
    return;
  }

  float field2 = inkDistance(p, 4.7);
  float openRadius = mix(-0.06, maxR, pow(t2, 0.92));
  float edge2 = field2 - openRadius;

  // Outside openRadius = remaining black ink veil; inside = transparent window onto Section 5
  float veil = smoothstep(-0.016, 0.016, edge2);
  // Subtle receding ink droplets clinging briefly to the opening perimeter
  float trailingDrops = inkSplatter(p + vec2(0.11, -0.07), -edge2) * (1.0 - smoothstep(0.75, 0.96, t2));
  float alpha2 = clamp(max(veil, trailingDrops * 0.75), 0.0, 1.0);

  // Ensure exact 1.0 solid black right at Phase 1 -> Phase 2 seam (t2 <= 0.04)
  float seamLock = 1.0 - smoothstep(0.0, 0.05, t2);
  alpha2 = max(alpha2, seamLock);

  gl_FragColor = vec4(0.0, 0.0, 0.0, alpha2);
}
`;

export class InkSpreadTransition {
  private readonly canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private uResolution: WebGLUniformLocation | null = null;
  private uProgress: WebGLUniformLocation | null = null;
  private buffer: WebGLBuffer | null = null;
  private lastProgress = -1;
  private cssW = 1;
  private cssH = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.initGL();
    this.resize();
  }

  private initGL() {
    const gl =
      (this.canvas.getContext('webgl2', {
        alpha: true,
        premultipliedAlpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: 'high-performance',
      }) as WebGLRenderingContext | null) ||
      this.canvas.getContext('webgl', {
        alpha: true,
        premultipliedAlpha: true,
        antialias: false,
        depth: false,
        stencil: false,
      });

    if (!gl) return;
    this.gl = gl;

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.error('InkSpread shader error:', gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, INK_VERT);
    const fs = compile(gl.FRAGMENT_SHADER, INK_FRAG);
    if (!vs || !fs) return;

    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error('InkSpread link error:', gl.getProgramInfoLog(prog));
      return;
    }

    this.program = prog;
    this.uResolution = gl.getUniformLocation(prog, 'uResolution');
    this.uProgress = gl.getUniformLocation(prog, 'uProgress');

    // Fullscreen single triangle covering clip space [-1, 1]
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    this.buffer = buf;

    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  }

  public resize() {
    this.cssW = Math.max(1, window.innerWidth);
    this.cssH = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.max(1, Math.round(this.cssW * dpr));
    const ph = Math.max(1, Math.round(this.cssH * dpr));
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
    this.lastProgress = -1;
  }

  public update(inkProgress: number, footerFade: number) {
    const p = clamp(inkProgress, 0, 1);
    const active = p > 0.001 && p < 0.999 && footerFade < 0.95;

    if (!active) {
      if (this.canvas.style.visibility !== 'hidden') {
        this.canvas.style.visibility = 'hidden';
      }
      this.lastProgress = -1;
      return;
    }

    if (this.canvas.style.visibility !== 'visible') {
      this.canvas.style.visibility = 'visible';
    }

    if (Math.abs(p - this.lastProgress) < 0.0004) return;
    this.lastProgress = p;

    const gl = this.gl;
    if (!gl || !this.program) return;

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.uniform2f(this.uResolution, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.uProgress, p);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  public dispose() {
    if (this.gl) {
      if (this.buffer) this.gl.deleteBuffer(this.buffer);
      if (this.program) this.gl.deleteProgram(this.program);
    }
  }
}
