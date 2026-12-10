export interface RigLayerMotion {
  /** Normalized image UV [0..1, 0..1] (origin top-left) where fabric attaches (0 displacement) */
  pin: [number, number];
  /** Normalized image UV [0..1, 0..1] toward the furthest free billowing hem/tip */
  tip: [number, number];
  /** Primary perpendicular billow amplitude in normalized UV units (0 = static) */
  amp: number;
  /** Subtle longitudinal stretch/foreshortening amplitude in UV units */
  alongAmp?: number;
  /** Traveling wave spatial frequency along bone axis */
  freq: number;
  /** Wave oscillation speed (rad/s) */
  speed: number;
  /** Initial phase offset (rad) */
  phase: number;
  /** Cross-axis phase twist so top & bottom edges of a wide cape ripple organically */
  crossPhase?: number;
  /** Weight falloff exponent from pin (0) to tip (1) — higher keeps shoulder even firmer */
  power?: number;
  /** Subtle cloth-fold lighting modulation strength */
  shadeAmt?: number;
  /** Prevent upward lift along bottom viewport border (y -> 1.0) for bottom-anchored illustrations */
  lockBottom?: boolean;
}

export interface RigLayerSpec {
  src: string;
  motion?: RigLayerMotion | null;
}

const RIG_VERT = /* glsl */ `
attribute vec2 aUv;

uniform float uTime;
uniform float uActive;
uniform float uLockBottom;
uniform vec2 uPin;
uniform vec2 uTip;
uniform vec4 uWaveA; // amp, alongAmp, freq, speed
uniform vec4 uWaveB; // phase, crossPhase, power, shadeAmt

varying vec2 vUv;
varying float vShade;

void main() {
  vUv = aUv;
  vShade = 1.0;

  vec2 p = aUv;
  if (uActive > 0.5 && uWaveA.x > 0.0001) {
    vec2 bone = uTip - uPin;
    float boneLen = max(length(bone), 0.001);
    vec2 dir = bone / boneLen;
    vec2 perp = vec2(-dir.y, dir.x);

    vec2 rel = p - uPin;
    float proj = dot(rel, dir) / boneLen;
    float crossCoord = dot(rel, perp) / boneLen;

    float t = clamp(proj, 0.0, 1.35);
    float w = pow(smoothstep(0.0, 1.0, t), max(0.5, uWaveB.z));

    float freq = uWaveA.z;
    float speed = uWaveA.w;
    float phase = uWaveB.x;
    float crossPhase = uWaveB.y;

    float wave1 = sin(t * freq - uTime * speed + phase + crossCoord * crossPhase);
    float wave2 = sin(t * freq * 1.92 - uTime * speed * 1.47 + phase * 1.63 - crossCoord * crossPhase * 1.35);
    float swell = sin(uTime * speed * 0.44 + phase * 0.7);

    float dispPerp = w * uWaveA.x * (0.68 * wave1 + 0.22 * wave2 + 0.24 * swell);
    float dispAlong = w * (uWaveA.y * cos(t * freq - uTime * speed + phase) - abs(dispPerp) * 0.24);

    vec2 delta = perp * dispPerp + dir * dispAlong;
    if (uLockBottom > 0.5) {
      // Never pull viewport-anchored cape hems inward off bottom/left/right borders (zero edge slivers)
      float botDamp = smoothstep(1.0, 0.84, aUv.y);
      if (delta.y < 0.0) delta.y *= botDamp;
      float leftDamp = smoothstep(0.0, 0.16, aUv.x);
      if (delta.x > 0.0) delta.x *= leftDamp;
      float rightDamp = smoothstep(1.0, 0.84, aUv.x);
      if (delta.x < 0.0) delta.x *= rightDamp;
    }

    p += delta;
    vShade = 1.0 + w * uWaveB.w * (wave1 * 0.72 + wave2 * 0.28);
  }

  vec2 clip = vec2(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0);
  gl_Position = vec4(clip, 0.0, 1.0);
}
`;

const RIG_FRAG = /* glsl */ `
precision highp float;

uniform sampler2D uTex;
varying vec2 vUv;
varying float vShade;

void main() {
  vec4 col = texture2D(uTex, vUv);
  if (col.a < 0.003) discard;
  vec3 lit = clamp(col.rgb * vShade, 0.0, 1.0);
  // Premultiplied alpha output eliminates dark/white fringe seams on antialiased outlines
  gl_FragColor = vec4(lit * col.a, col.a);
}
`;

interface LoadedLayer {
  tex: WebGLTexture;
  motion: RigLayerMotion | null;
}

/**
 * Lightweight 60fps WebGL 2D Live2D-style skeletal cloth-wave rig renderer.
 * Renders cleanly separated illustration layers on a subdivided 48x32 mesh so
 * capes, fur mantles, and braided tassels billow continuously with zero seam tears
 * while keeping head/hand core layers pixel-locked to 3D elements.
 */
export class CharacterRigRenderer {
  private readonly canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private vbo: WebGLBuffer | null = null;
  private ibo: WebGLBuffer | null = null;
  private indexCount = 0;

  private uTime: WebGLUniformLocation | null = null;
  private uActive: WebGLUniformLocation | null = null;
  private uLockBottom: WebGLUniformLocation | null = null;
  private uPin: WebGLUniformLocation | null = null;
  private uTip: WebGLUniformLocation | null = null;
  private uWaveA: WebGLUniformLocation | null = null;
  private uWaveB: WebGLUniformLocation | null = null;
  private uTex: WebGLUniformLocation | null = null;

  private layers: LoadedLayer[] = [];
  private ready = false;
  private time = 0;
  private readonly reducedMotion: boolean;

  constructor(
    canvas: HTMLCanvasElement,
    width: number,
    height: number,
    specs: RigLayerSpec[],
    onReady?: () => void
  ) {
    this.canvas = canvas;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Hi-res backing store preserving exact natural aspect ratio for crisp ink crosshatching
    const scale = 1.5;
    this.canvas.width = Math.round(width * scale);
    this.canvas.height = Math.round(height * scale);

    this.initGL();
    this.loadLayers(specs).then(() => {
      this.ready = true;
      this.drawFrame(0);
      onReady?.();
    });
  }

  private initGL() {
    const gl =
      (this.canvas.getContext('webgl2', {
        alpha: true,
        premultipliedAlpha: true,
        antialias: true,
        depth: false,
        stencil: false,
        powerPreference: 'high-performance',
      }) as WebGLRenderingContext | null) ||
      this.canvas.getContext('webgl', {
        alpha: true,
        premultipliedAlpha: true,
        antialias: true,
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
        console.error('CharacterRig shader error:', gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, RIG_VERT);
    const fs = compile(gl.FRAGMENT_SHADER, RIG_FRAG);
    if (!vs || !fs) return;

    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error('CharacterRig link error:', gl.getProgramInfoLog(prog));
      return;
    }

    this.program = prog;
    this.uTime = gl.getUniformLocation(prog, 'uTime');
    this.uActive = gl.getUniformLocation(prog, 'uActive');
    this.uLockBottom = gl.getUniformLocation(prog, 'uLockBottom');
    this.uPin = gl.getUniformLocation(prog, 'uPin');
    this.uTip = gl.getUniformLocation(prog, 'uTip');
    this.uWaveA = gl.getUniformLocation(prog, 'uWaveA');
    this.uWaveB = gl.getUniformLocation(prog, 'uWaveB');
    this.uTex = gl.getUniformLocation(prog, 'uTex');

    // Build 48x32 subdivided grid over UV [0,1]x[0,1] for silky smooth cloth deformation
    const cols = 48;
    const rows = 32;
    const verts = new Float32Array((cols + 1) * (rows + 1) * 2);
    let vi = 0;
    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      for (let c = 0; c <= cols; c++) {
        verts[vi++] = c / cols;
        verts[vi++] = v;
      }
    }

    const indices = new Uint16Array(cols * rows * 6);
    let ii = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i0 = r * (cols + 1) + c;
        const i1 = i0 + 1;
        const i2 = i0 + (cols + 1);
        const i3 = i2 + 1;
        indices[ii++] = i0;
        indices[ii++] = i2;
        indices[ii++] = i1;
        indices[ii++] = i1;
        indices[ii++] = i2;
        indices[ii++] = i3;
      }
    }
    this.indexCount = indices.length;

    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    this.vbo = vbo;

    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    this.ibo = ibo;

    const loc = gl.getAttribLocation(prog, 'aUv');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  private async loadLayers(specs: RigLayerSpec[]) {
    const gl = this.gl;
    if (!gl) return;

    const loadImg = (src: string) =>
      new Promise<HTMLImageElement | null>((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = src;
      });

    const imgs = await Promise.all(specs.map((s) => loadImg(s.src)));
    const loaded: LoadedLayer[] = [];

    for (let i = 0; i < specs.length; i++) {
      const img = imgs[i];
      if (!img) continue;
      const tex = gl.createTexture();
      if (!tex) continue;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      loaded.push({ tex, motion: specs[i].motion ?? null });
    }
    this.layers = loaded;
  }

  private drawFrame(t: number) {
    const gl = this.gl;
    if (!gl || !this.program || this.layers.length === 0) return;

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.uniform1f(this.uTime, this.reducedMotion ? 0 : t);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(this.uTex, 0);

    for (let i = 0; i < this.layers.length; i++) {
      const layer = this.layers[i];
      gl.bindTexture(gl.TEXTURE_2D, layer.tex);
      if (layer.motion && !this.reducedMotion) {
        const m = layer.motion;
        gl.uniform1f(this.uActive, 1);
        gl.uniform1f(this.uLockBottom, m.lockBottom ? 1 : 0);
        gl.uniform2f(this.uPin, m.pin[0], m.pin[1]);
        gl.uniform2f(this.uTip, m.tip[0], m.tip[1]);
        gl.uniform4f(this.uWaveA, m.amp, m.alongAmp ?? 0, m.freq, m.speed);
        gl.uniform4f(
          this.uWaveB,
          m.phase,
          m.crossPhase ?? 0,
          m.power ?? 1.45,
          m.shadeAmt ?? 0.045
        );
      } else {
        gl.uniform1f(this.uActive, 0);
        gl.uniform1f(this.uLockBottom, 0);
        gl.uniform4f(this.uWaveA, 0, 0, 1, 1);
        gl.uniform4f(this.uWaveB, 0, 0, 1, 0);
      }
      gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_SHORT, 0);
    }
  }

  public update(dt: number, visible: boolean) {
    if (!this.ready || !visible) return;
    this.time += Math.min(0.05, Math.max(0, dt));
    this.drawFrame(this.time);
  }

  public dispose() {
    const gl = this.gl;
    if (!gl) return;
    for (const l of this.layers) gl.deleteTexture(l.tex);
    if (this.vbo) gl.deleteBuffer(this.vbo);
    if (this.ibo) gl.deleteBuffer(this.ibo);
    if (this.program) gl.deleteProgram(this.program);
  }
}

// ============================================================================
// CURATED 2D CLOTH-RIG PRESETS FOR HERO JULIUS & SECTION 5 LUCIUS ZOGRATIS
// ============================================================================

/** Section 1 Hero Julius (1024x576): billowing left crimson cape, whipping tassel cord & right cape tail */
export const JULIUS_HERO_RIG: RigLayerSpec[] = [
  {
    src: '/character/rig/julius/cord_left.png',
    motion: {
      pin: [320 / 1024, 306 / 576],
      tip: [250 / 1024, 362 / 576],
      amp: 0.022,
      alongAmp: 0.005,
      freq: 4.2,
      speed: 3.1,
      phase: 0.6,
      crossPhase: 0.8,
      power: 1.25,
      shadeAmt: 0.03,
    },
  },
  {
    src: '/character/rig/julius/cape_left.png',
    motion: {
      pin: [358 / 1024, 455 / 576],
      tip: [18 / 1024, 405 / 576],
      amp: 0.028,
      alongAmp: 0.008,
      freq: 3.8,
      speed: 2.35,
      phase: 0.0,
      crossPhase: 2.1,
      power: 1.35,
      shadeAmt: 0.055,
      lockBottom: true,
    },
  },
  {
    src: '/character/rig/julius/cape_right.png',
    motion: {
      pin: [856 / 1024, 458 / 576],
      tip: [1012 / 1024, 560 / 576],
      amp: 0.022,
      alongAmp: 0.006,
      freq: 3.6,
      speed: 2.15,
      phase: 1.85,
      crossPhase: 1.5,
      power: 1.35,
      shadeAmt: 0.045,
      lockBottom: true,
    },
  },
  {
    src: '/character/rig/julius/body.png',
    motion: null, // Rock-solid core locked to 3D grimoire & foreground 4 fingers
  },
];

/** Section 5 ZOGRATIS Lucius (1024x576): ominous billowing left & right shaggy fur cloak wings */
export const LUCIUS_ZOGRATIS_RIG: RigLayerSpec[] = [
  {
    src: '/character/rig/lucius/robe_left.png',
    motion: {
      pin: [396 / 1024, 310 / 576],
      tip: [60 / 1024, 370 / 576],
      amp: 0.024,
      alongAmp: 0.008,
      freq: 3.2,
      speed: 1.85,
      phase: 0.0,
      crossPhase: 2.4,
      power: 1.55,
      shadeAmt: 0.045,
      lockBottom: true,
    },
  },
  {
    src: '/character/rig/lucius/robe_right.png',
    motion: {
      pin: [628 / 1024, 310 / 576],
      tip: [964 / 1024, 370 / 576],
      amp: 0.024,
      alongAmp: 0.008,
      freq: 3.2,
      speed: 1.85,
      phase: 1.35,
      crossPhase: -2.4,
      power: 1.55,
      shadeAmt: 0.045,
      lockBottom: true,
    },
  },
  {
    src: '/character/rig/lucius/core.png',
    motion: null, // Rock-solid head, crimson eyes & cupped hand locked to Planet Earth & hand-front
  },
];
