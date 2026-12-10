import * as THREE from 'three';
import {
  CardPose,
  Lens,
  Rect,
  SmoothPaper,
  V,
  aspectToShape,
  clampPaperCurvature,
  smoothPaper,
} from './math';
import {
  CARD_FRAGMENT_SHADER,
  CARD_VERTEX_SHADER,
  EARTH_AURA_FRAGMENT_SHADER,
  EARTH_AURA_VERTEX_SHADER,
  EARTH_FRAGMENT_SHADER,
  EARTH_VERTEX_SHADER,
  FULLSCREEN_VERTEX_SHADER,
  POST_CFG,
  POST_FRAGMENT_SHADER,
  WAKE_FRAGMENT_SHADER,
  makeMaskFragmentShader,
} from './shaders';
import type { RigLayerMotion } from '../ui/characterRig';
import type { EarthPose } from './zogratisGlobe';

export const PAPER_COLOR: [number, number, number] = [245 / 255, 245 / 255, 247 / 255];
const CARD_SEGMENTS = 44;
const CAMERA_NEAR = 10;
const CAMERA_FAR = V * 40;
const WAKE_MAX_SIDE = 160;
const WAKE_MIN_SPEED = 12;
const WAKE_LIFE = POST_CFG.wakeTau * 7;
const WAKE_RADIUS_FRAC = 0.05;
const WAKE_TAKE_RATE = 22;
const MAX_SPRITE_LAYERS = 6;

const SPRITE_VERTEX_SHADER = /* glsl */ `
uniform vec3 uPos;
uniform vec2 uSize;
uniform float uSlotDepth;
uniform float uTime;
uniform float uRigActive;
uniform vec2 uPin;
uniform vec2 uTip;
uniform vec4 uWaveA; // amp, alongAmp, freq, speed
uniform vec4 uWaveB; // phase, crossPhase, power, shadeAmt

varying vec2 vUv;
varying float vDepth;
varying float vShade;

void main() {
  vUv = uv;
  vDepth = uSlotDepth;
  vShade = 1.0;

  vec3 localPos = vec3(position.x * uSize.x, position.y * uSize.y, 0.0);

  if (uRigActive > 0.5 && uWaveA.x > 0.0001) {
    // Convert Three.js bottom-left uv -> PNG top-left UV so bone coords match CharacterRigRenderer 1:1
    vec2 p = vec2(uv.x, 1.0 - uv.y);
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

    localPos.x += delta.x * uSize.x;
    localPos.y -= delta.y * uSize.y;
    vShade = 1.0 + w * uWaveB.w * (wave1 * 0.72 + wave2 * 0.28);
  }

  vec3 world = uPos + localPos;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

const SPRITE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform sampler2D uMap;
uniform float uOpacity;

varying vec2 vUv;
varying float vDepth;
varying float vShade;

void main() {
  vec4 col = texture2D(uMap, vUv);
  float a = col.a * uOpacity;
  if (a < 0.004) discard;
  gl_FragDepth = vDepth;
  gl_FragColor = vec4(clamp(col.rgb * vShade, 0.0, 1.0), a);
}
`;

export interface PointerState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  active: boolean;
}

export interface PostParams {
  appear: number;
  prism: number;
  edges: number;
  R: number;
  a: number;
  centre?: [number, number];
  globeMode?: boolean;
  blueAura?: boolean;
  time?: number;
  groundColor?: [number, number, number];
}

export interface EarthTextures {
  day: THREE.Texture;
  specular: THREE.Texture;
  normal: THREE.Texture;
  clouds: THREE.Texture;
}

export interface ClipBoxes {
  box: Rect;
  frame: Rect;
  round?: number;
  softEdge?: number;
}

export interface RiggedSpriteLayer {
  texture: THREE.Texture;
  motion?: RigLayerMotion | null;
}

export interface CenterSprite {
  texture?: THREE.Texture;
  layers?: RiggedSpriteLayer[];
  at: [number, number, number];
  width: number;
  height: number;
  opacity: number;
  zSplit: number;
  time?: number;
}

const INSTANCE_ATTRS = {
  iAt: 3,
  iQ: 4,
  iShape: 4,
  iPaper: 4,
  iLens: 4,
  iLook: 4,
  iDrum: 4,
  iMore: 4,
  iLayer: 1,
  iSheet: 4,
  iSheetAnim: 2,
} as const;

type AttrName = keyof typeof INSTANCE_ATTRS;

interface InstancedBatch {
  geo: THREE.InstancedBufferGeometry;
  arrays: Record<AttrName, Float32Array>;
  capacity: number;
  mesh: THREE.Mesh;
}

function createDummyTexture(): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  tex.needsUpdate = true;
  return tex;
}

function cardZRange(card: CardPose, w: number, h: number, flutter: number): [number, number] {
  const halfDiag = Math.hypot(w, h) * 0.5;
  const sheet = card.sheet;
  const sheetReach =
    sheet && sheet.weight > 0.001
      ? sheet.weight *
        (0.55 * w * (Math.abs(sheet.spineBend) + Math.abs(sheet.cornerCurl)) +
          Math.abs(sheet.flutterAmp) * 1.5)
      : 0;
  const reach = card.size * (halfDiag + Math.abs(flutter) + sheetReach);
  const minZ = card.at[2] - reach;
  const maxZ = card.at[2] + reach;
  const clampZ = (z: number) => Math.min(CAMERA_FAR, Math.max(CAMERA_NEAR, z));
  const near = clampZ(V - maxZ);
  const far = Math.max(near + 0.001, clampZ(V - minZ));
  return [near, far];
}

export class StoryWebGLRenderer {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly camera: THREE.PerspectiveCamera;

  private readonly cardScene: THREE.Scene;
  private readonly quadGeo: THREE.PlaneGeometry;
  private readonly cardMaterial: THREE.ShaderMaterial;
  private readonly backBatch: InstancedBatch;
  private readonly frontBatch: InstancedBatch;

  private readonly spriteGeo: THREE.PlaneGeometry;
  private readonly spriteMats: THREE.ShaderMaterial[];
  private readonly spriteMeshes: THREE.Mesh[];

  private readonly earthGeo: THREE.SphereGeometry;
  private readonly earthMat: THREE.ShaderMaterial;
  private readonly earthMesh: THREE.Mesh;
  private readonly earthAuraGeo: THREE.SphereGeometry;
  private readonly earthAuraMat: THREE.ShaderMaterial;
  private readonly earthAuraMesh: THREE.Mesh;

  private readonly fsGeo: THREE.PlaneGeometry;
  private readonly fsScene: THREE.Scene;
  private readonly fsCamera: THREE.OrthographicCamera;
  private readonly fsQuad: THREE.Mesh;

  private readonly dummyTex: THREE.DataTexture;
  private readonly maskMatA: THREE.ShaderMaterial;
  private readonly maskMatB: THREE.ShaderMaterial;
  private maskRTA: THREE.WebGLRenderTarget | null = null;
  private maskRTB: THREE.WebGLRenderTarget | null = null;

  private readonly wakeMat: THREE.ShaderMaterial;
  private wakeRTs: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null = null;
  private wakeSupported = false;
  private wakeLastPos: [number, number] | null = null;
  private wakeIdle = Infinity;
  private wakeLive = false;
  private wakeNose: [number, number] = [0, 0];
  private auraOrbPhase = 0;
  private auraLastPosA: [number, number] | null = null;
  private auraLastPosB: [number, number] | null = null;

  private readonly postUniforms: Record<string, THREE.IUniform>;
  private readonly postMatFull: THREE.ShaderMaterial;
  private readonly postMatHalf: THREE.ShaderMaterial;
  private sheetsRT: THREE.WebGLRenderTarget | null = null;
  private halfRaysRT: THREE.WebGLRenderTarget | null = null;

  private readonly aspects: number[];
  private paperState = new Map<number, SmoothPaper>();
  private cssWidth = 1;
  private cssHeight = 1;
  private pixelRatio = 1;

  constructor(canvas: HTMLCanvasElement, atlas: THREE.DataArrayTexture, aspects: number[]) {
    this.aspects = aspects;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: true,
      premultipliedAlpha: true,
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x000000, 0);

    this.camera = new THREE.PerspectiveCamera(48, 1, CAMERA_NEAR, CAMERA_FAR);
    this.camera.position.set(0, 0, V);

    this.dummyTex = createDummyTexture();
    this.cardScene = new THREE.Scene();
    this.quadGeo = new THREE.PlaneGeometry(1, 1, CARD_SEGMENTS, CARD_SEGMENTS);

    this.cardMaterial = new THREE.ShaderMaterial({
      uniforms: {
        layers: { value: atlas },
        shade: { value: 0.3 },
        box: { value: new THREE.Vector4(0, 0, 1, 1) },
        boxRound: { value: 0 },
        frame: { value: new THREE.Vector4(0, 0, 1, 1) },
        ground: { value: new THREE.Vector3(...PAPER_COLOR) },
        slots: { value: 1 },
        softEdge: { value: 0 },
        useRealDepth: { value: 0 },
        globeMode: { value: 0 },
      },
      vertexShader: CARD_VERTEX_SHADER,
      fragmentShader: CARD_FRAGMENT_SHADER,
      side: THREE.DoubleSide,
      transparent: true,
      depthTest: true,
      depthWrite: true,
      forceSinglePass: true,
    });

    // Two instanced batches sandwiching the multi-layer 2D cloth-rigged center character sprite in exact Painter's order
    this.backBatch = this.createBatch(128, 0);
    this.spriteGeo = new THREE.PlaneGeometry(1, 1, 40, 40);
    this.spriteMats = [];
    this.spriteMeshes = [];
    for (let i = 0; i < MAX_SPRITE_LAYERS; i++) {
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: this.dummyTex },
          uPos: { value: new THREE.Vector3(0, 0, 0) },
          uSize: { value: new THREE.Vector2(1, 1) },
          uOpacity: { value: 0 },
          uSlotDepth: { value: 0.5 },
          uTime: { value: 0 },
          uRigActive: { value: 0 },
          uPin: { value: new THREE.Vector2(0.5, 0.5) },
          uTip: { value: new THREE.Vector2(0.5, 0.5) },
          uWaveA: { value: new THREE.Vector4(0, 0, 1, 1) },
          uWaveB: { value: new THREE.Vector4(0, 0, 1, 0) },
        },
        vertexShader: SPRITE_VERTEX_SHADER,
        fragmentShader: SPRITE_FRAGMENT_SHADER,
        transparent: true,
        depthTest: true,
        depthWrite: true,
      });
      const mesh = new THREE.Mesh(this.spriteGeo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 1 + i * 0.05;
      mesh.visible = false;
      this.cardScene.add(mesh);
      this.spriteMats.push(mat);
      this.spriteMeshes.push(mesh);
    }

    this.frontBatch = this.createBatch(128, 2);

    // Section 5: 3D Planet Earth + outer electric-blue glitching atmospheric corona shell
    this.earthAuraGeo = new THREE.SphereGeometry(1, 80, 56);
    this.earthAuraMat = new THREE.ShaderMaterial({
      uniforms: {
        uPos: { value: new THREE.Vector3(0, 0, -220) },
        uRadius: { value: 360 },
        uQuat: { value: new THREE.Vector4(0, 0, 0, 1) },
        uOpacity: { value: 0 },
        uTime: { value: 0 },
      },
      vertexShader: EARTH_AURA_VERTEX_SHADER,
      fragmentShader: EARTH_AURA_FRAGMENT_SHADER,
      side: THREE.BackSide,
      transparent: true,
      depthTest: true,
      depthWrite: false,
    });
    this.earthAuraMesh = new THREE.Mesh(this.earthAuraGeo, this.earthAuraMat);
    this.earthAuraMesh.frustumCulled = false;
    this.earthAuraMesh.renderOrder = 3;
    this.earthAuraMesh.visible = false;
    this.cardScene.add(this.earthAuraMesh);

    this.earthGeo = new THREE.SphereGeometry(1, 96, 64);
    this.earthMat = new THREE.ShaderMaterial({
      uniforms: {
        uPos: { value: new THREE.Vector3(0, 0, -220) },
        uRadius: { value: 320 },
        uQuat: { value: new THREE.Vector4(0, 0, 0, 1) },
        uDayMap: { value: this.dummyTex },
        uSpecMap: { value: this.dummyTex },
        uNormalMap: { value: this.dummyTex },
        uCloudMap: { value: this.dummyTex },
        uCloudOffset: { value: 0 },
        uOpacity: { value: 0 },
        uTime: { value: 0 },
      },
      vertexShader: EARTH_VERTEX_SHADER,
      fragmentShader: EARTH_FRAGMENT_SHADER,
      side: THREE.FrontSide,
      transparent: true,
      depthTest: true,
      depthWrite: true,
    });
    this.earthMesh = new THREE.Mesh(this.earthGeo, this.earthMat);
    this.earthMesh.frustumCulled = false;
    this.earthMesh.renderOrder = 4;
    this.earthMesh.visible = false;
    this.cardScene.add(this.earthMesh);

    // Fullscreen post-processing stage
    this.fsGeo = new THREE.PlaneGeometry(2, 2);
    this.fsCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.fsScene = new THREE.Scene();

    this.maskMatA = new THREE.ShaderMaterial({
      uniforms: { from: { value: this.dummyTex }, texel: { value: new THREE.Vector2(1, 1) } },
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: makeMaskFragmentShader(4, 'a'),
      depthTest: false,
      depthWrite: false,
    });
    this.maskMatB = new THREE.ShaderMaterial({
      uniforms: { from: { value: this.dummyTex }, texel: { value: new THREE.Vector2(1, 1) } },
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: makeMaskFragmentShader(8, 'r'),
      depthTest: false,
      depthWrite: false,
    });

    this.wakeSupported =
      this.renderer.extensions.has('EXT_color_buffer_float') ||
      this.renderer.extensions.has('EXT_color_buffer_half_float');

    this.wakeMat = new THREE.ShaderMaterial({
      uniforms: {
        field: { value: this.dummyTex },
        texel: { value: new THREE.Vector2(1, 1) },
        frame: { value: new THREE.Vector2(1, 1) },
        dt: { value: 0 },
        from: { value: new THREE.Vector2(0, 0) },
        to: { value: new THREE.Vector2(0, 0) },
        force: { value: new THREE.Vector2(0, 0) },
        radius: { value: 40 },
        take: { value: 0 },
      },
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: WAKE_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
    });

    this.postUniforms = {
      sheets: { value: this.dummyTex },
      mask: { value: this.dummyTex },
      cell: { value: new THREE.Vector2(1, 1) },
      wake: { value: this.dummyTex },
      stirred: { value: 0 },
      nose: { value: new THREE.Vector2(0, 0) },
      size: { value: new THREE.Vector2(1, 1) },
      centre: { value: new THREE.Vector2(0, 0) },
      ring: { value: new THREE.Vector2(280, 99) },
      appear: { value: 0 },
      prism: { value: 0.28 },
      edges: { value: 1 },
      paper: { value: new THREE.Vector3(...PAPER_COLOR) },
      halfRays: { value: this.dummyTex },
      halfOn: { value: 1 },
      pixel: { value: 1 },
      blueAura: { value: 0 },
      uTime: { value: 0 },
    };

    this.postMatFull = new THREE.ShaderMaterial({
      uniforms: this.postUniforms,
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: POST_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
    });

    this.postMatHalf = new THREE.ShaderMaterial({
      uniforms: this.postUniforms,
      defines: { HALF: 1 },
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: POST_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
    });

    this.fsQuad = new THREE.Mesh(this.fsGeo, this.postMatFull);
    this.fsQuad.frustumCulled = false;
    this.fsScene.add(this.fsQuad);
  }

  public setEarthTextures(textures: EarthTextures) {
    this.earthMat.uniforms.uDayMap.value = textures.day;
    this.earthMat.uniforms.uSpecMap.value = textures.specular;
    this.earthMat.uniforms.uNormalMap.value = textures.normal;
    this.earthMat.uniforms.uCloudMap.value = textures.clouds;
  }

  private createBatch(capacity: number, renderOrder: number): InstancedBatch {
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = this.quadGeo.index;
    geo.setAttribute('position', this.quadGeo.getAttribute('position'));
    geo.setAttribute('uv', this.quadGeo.getAttribute('uv'));

    const arrays = {} as Record<AttrName, Float32Array>;
    for (const [name, size] of Object.entries(INSTANCE_ATTRS) as [AttrName, number][]) {
      const arr = new Float32Array(capacity * size);
      arrays[name] = arr;
      const attr = new THREE.InstancedBufferAttribute(arr, size);
      attr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(name, attr);
    }

    const mesh = new THREE.Mesh(geo, this.cardMaterial);
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder;
    mesh.visible = false;
    this.cardScene.add(mesh);

    return { geo, arrays, capacity, mesh };
  }

  private ensureBatchCapacity(batch: InstancedBatch, count: number) {
    if (count <= batch.capacity) return;
    const nextCap = Math.max(count, batch.capacity * 2);
    batch.geo.dispose();
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = this.quadGeo.index;
    geo.setAttribute('position', this.quadGeo.getAttribute('position'));
    geo.setAttribute('uv', this.quadGeo.getAttribute('uv'));

    const arrays = {} as Record<AttrName, Float32Array>;
    for (const [name, size] of Object.entries(INSTANCE_ATTRS) as [AttrName, number][]) {
      const arr = new Float32Array(nextCap * size);
      arrays[name] = arr;
      const attr = new THREE.InstancedBufferAttribute(arr, size);
      attr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(name, attr);
    }
    batch.geo = geo;
    batch.arrays = arrays;
    batch.capacity = nextCap;
    batch.mesh.geometry = geo;
  }

  private uploadBatch(
    batch: InstancedBatch,
    cards: CardPose[],
    slotOffset: number,
    lens: Lens,
    dt: number,
    prevPaper: Map<number, SmoothPaper>,
    nextPaper: Map<number, SmoothPaper>
  ) {
    const count = cards.length;
    if (count === 0) {
      batch.mesh.visible = false;
      batch.geo.instanceCount = 0;
      return;
    }
    this.ensureBatchCapacity(batch, count);
    const arr = batch.arrays;

    for (let i = 0; i < count; i++) {
      const c = cards[i];
      arr.iAt.set(c.at, i * 3);
      arr.iQ.set(c.q, i * 4);

      const aspect = this.aspects[c.picture] ?? 720 / 1019;
      const [bw, bh] = aspectToShape(aspect);
      const [sw, sh] = c.shape ?? [bw, bh];
      const wider = sw / sh > bw / bh;
      const cutX = wider ? 1 : (sw / sh) / (bw / bh);
      const cutY = wider ? (bw / bh) / (sw / sh) : 1;
      arr.iShape.set([sw, sh, cutX, cutY], i * 4);

      const [cbend, cflutter] = clampPaperCurvature(c.bend, c.flutter, sw, sh);
      const sp = smoothPaper(
        prevPaper.get(c.key),
        { bend: cbend, flutter: cflutter, axis: c.axis, phase: c.phase },
        dt
      );
      nextPaper.set(c.key, sp);
      arr.iPaper.set([sp.bend, sp.axis, sp.flutter, sp.phase], i * 4);

      const cl = c.lens ?? lens;
      arr.iLens.set(
        [cl.zoom, (2 * cl.shift[0]) / this.cssWidth, (-2 * cl.shift[1]) / this.cssHeight, c.size],
        i * 4
      );

      arr.iLook.set([c.corner, c.clip > 1 ? 2 : c.clip > 0 ? 1 : 0, c.haze, c.shows ?? 1], i * 4);

      const drum = c.drum;
      const hasDrum = drum && (drum.weight ?? 1) > 0;
      if (hasDrum) {
        arr.iDrum.set(
          [drum.middle / c.size, drum.flat / c.size, drum.radius / c.size, drum.weight ?? 1],
          i * 4
        );
      } else {
        arr.iDrum.set([0, 0, 1, 0], i * 4);
      }

      const [zNear, zFar] = cardZRange(c, sw, sh, sp.flutter);
      arr.iMore.set([hasDrum ? drum.shade : 0, slotOffset + i, zNear, zFar], i * 4);
      arr.iLayer[i] = c.picture;

      const sheet = c.sheet;
      if (sheet && sheet.weight > 0.001) {
        arr.iSheet.set([sheet.weight, sheet.spineBend, sheet.cornerCurl, sheet.flutterAmp], i * 4);
        arr.iSheetAnim.set([sheet.wavePhase, sheet.hingeShift], i * 2);
      } else {
        arr.iSheet.set([0, 0, 0, 0], i * 4);
        arr.iSheetAnim.set([0, 0], i * 2);
      }
    }

    batch.geo.instanceCount = count;
    batch.mesh.visible = true;
    for (const [name, size] of Object.entries(INSTANCE_ATTRS) as [AttrName, number][]) {
      const attr = batch.geo.getAttribute(name) as THREE.InstancedBufferAttribute;
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, count * size);
      attr.needsUpdate = true;
    }
  }

  public resize(width: number, height: number) {
    this.cssWidth = Math.max(1, width);
    this.cssHeight = Math.max(1, height);
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 2);

    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(this.cssWidth, this.cssHeight, false);

    this.camera.fov = (2 * Math.atan(this.cssHeight / 2 / V) * 180) / Math.PI;
    this.camera.aspect = this.cssWidth / this.cssHeight;
    this.camera.updateProjectionMatrix();

    const pw = Math.max(1, Math.round(this.cssWidth * this.pixelRatio));
    const ph = Math.max(1, Math.round(this.cssHeight * this.pixelRatio));

    if (!this.sheetsRT || this.sheetsRT.width !== pw || this.sheetsRT.height !== ph) {
      this.sheetsRT?.dispose();
      const maxSamples = this.renderer.capabilities.isWebGL2
        ? Math.min(4, this.renderer.capabilities.maxSamples || 0)
        : 0;
      this.sheetsRT = new THREE.WebGLRenderTarget(pw, ph, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
        depthBuffer: true,
        stencilBuffer: false,
        samples: maxSamples,
      });

      const mwA = Math.ceil(pw / 4);
      const mhA = Math.ceil(ph / 4);
      this.maskRTA?.dispose();
      this.maskRTA = new THREE.WebGLRenderTarget(mwA, mhA, {
        depthBuffer: false,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
      });

      const mwB = Math.ceil(mwA / 8);
      const mhB = Math.ceil(mhA / 8);
      this.maskRTB?.dispose();
      this.maskRTB = new THREE.WebGLRenderTarget(mwB, mhB, {
        depthBuffer: false,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
      });

      const hw = Math.ceil(pw / 2);
      const hh = Math.ceil(ph / 2);
      this.halfRaysRT?.dispose();
      this.halfRaysRT = new THREE.WebGLRenderTarget(hw, hh, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
    }
  }

  private injectWakePass(
    ww: number,
    wh: number,
    pw: number,
    ph: number,
    dt: number,
    from: [number, number],
    to: [number, number],
    force: [number, number],
    radiusScale = 1
  ) {
    if (!this.wakeRTs) return;
    const u = this.wakeMat.uniforms;
    u.field.value = this.wakeRTs[0].texture;
    u.texel.value.set(1 / ww, 1 / wh);
    u.frame.value.set(pw, ph);
    u.dt.value = Math.min(dt, 0.05);
    u.from.value.set(from[0], from[1]);
    u.to.value.set(to[0], to[1]);
    u.force.value.set(force[0], force[1]);
    u.radius.value = WAKE_RADIUS_FRAC * Math.min(pw, ph) * radiusScale;
    u.take.value = 1 - Math.exp(-Math.min(dt, 0.05) * WAKE_TAKE_RATE);

    this.fsQuad.material = this.wakeMat;
    this.renderer.setRenderTarget(this.wakeRTs[1]);
    this.renderer.render(this.fsScene, this.fsCamera);
    this.wakeRTs = [this.wakeRTs[1], this.wakeRTs[0]];
  }

  private stepWake(dt: number, pointer: PointerState, post: PostParams) {
    if (!this.wakeSupported) return;
    const pw = this.sheetsRT?.width ?? 1;
    const ph = this.sheetsRT?.height ?? 1;
    const maxSide = Math.max(pw, ph);
    const ww = Math.max(1, Math.round((pw / maxSide) * WAKE_MAX_SIDE));
    const wh = Math.max(1, Math.round((ph / maxSide) * WAKE_MAX_SIDE));

    if (!this.wakeRTs || this.wakeRTs[0].width !== ww || this.wakeRTs[0].height !== wh) {
      this.wakeRTs?.forEach((rt) => rt.dispose());
      const make = () =>
        new THREE.WebGLRenderTarget(ww, wh, {
          type: THREE.HalfFloatType,
          depthBuffer: false,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
        });
      this.wakeRTs = [make(), make()];
      for (const rt of this.wakeRTs) {
        this.renderer.setRenderTarget(rt);
        this.renderer.clearColor();
      }
    }

    this.wakeIdle += dt;
    let from: [number, number] = [0, 0];
    let to: [number, number] = [0, 0];
    let force: [number, number] = [0, 0];

    if (!pointer.active) {
      this.wakeLastPos = null;
      this.wakeLive = this.wakeIdle < WAKE_LIFE;
    } else {
      const px = pointer.x * this.pixelRatio;
      const py = ph - pointer.y * this.pixelRatio;
      const cur: [number, number] = [px, py];
      from = this.wakeLastPos ?? cur;
      this.wakeLastPos = cur;
      to = cur;
      this.wakeNose = cur;
      const speed = Math.hypot(pointer.vx, pointer.vy);
      if (speed >= WAKE_MIN_SPEED) {
        this.wakeIdle = 0;
        const cap = Math.min(1, POST_CFG.maxSpeed / speed);
        force = [pointer.vx * cap * this.pixelRatio, -pointer.vy * cap * this.pixelRatio];
        this.wakeLive = true;
      } else {
        this.wakeLive = this.wakeIdle < WAKE_LIFE;
      }
    }

    if (post.blueAura && post.centre) {
      // Autonomous continuous orbiting fluid-wake energy around Earth's visible dome rim,
      // keeping the exact hover "blue glitching aura" chromatic fluid dispersion constantly alive
      this.wakeIdle = 0;
      this.wakeLive = true;
      const safeDt = Math.min(0.05, Math.max(0.004, dt));
      this.auraOrbPhase += safeDt * 2.85;

      const cx = post.centre[0] * this.pixelRatio;
      const cy = ph - post.centre[1] * this.pixelRatio;
      const R = post.R * this.pixelRatio;
      const t = this.auraOrbPhase;

      // Primary energy arc sweeping back-and-forth across Earth's upper visible horizon (-0.10pi .. 1.10pi)
      const angA = Math.PI * 0.5 + Math.sin(t * 0.92) * Math.PI * 0.54;
      const rA = R * (0.94 + 0.08 * Math.sin(t * 3.7));
      const posA: [number, number] = [cx + Math.cos(angA) * rA, cy + Math.sin(angA) * rA];
      const prevA = this.auraLastPosA ?? posA;
      this.auraLastPosA = posA;
      const speedMag = 1480 * this.pixelRatio;
      const tangSignA = Math.cos(t * 0.92) >= 0 ? 1 : -1;
      const forceA: [number, number] = [
        (-Math.sin(angA) * tangSignA + Math.cos(angA) * 0.38) * speedMag,
        (Math.cos(angA) * tangSignA + Math.sin(angA) * 0.38) * speedMag,
      ];

      // Secondary counter-sweeping harmonic glitch wisp energizing the opposite flank simultaneously
      const angB = Math.PI * 0.5 - Math.sin(t * 1.28 + 1.45) * Math.PI * 0.50;
      const rB = R * (0.90 + 0.11 * Math.cos(t * 4.3));
      const posB: [number, number] = [cx + Math.cos(angB) * rB, cy + Math.sin(angB) * rB];
      const prevB = this.auraLastPosB ?? posB;
      this.auraLastPosB = posB;
      const tangSignB = Math.cos(t * 1.28 + 1.45) >= 0 ? -1 : 1;
      const forceB: [number, number] = [
        (-Math.sin(angB) * tangSignB + Math.cos(angB) * 0.44) * speedMag * 0.92,
        (Math.cos(angB) * tangSignB + Math.sin(angB) * 0.44) * speedMag * 0.92,
      ];

      // Keep wakeNose locked onto active orbital arc when user pointer isn't actively swiping
      if (Math.hypot(force[0], force[1]) < 1) {
        this.wakeNose = posA;
      }

      this.injectWakePass(ww, wh, pw, ph, safeDt * 0.5, prevA, posA, forceA, 1.38);
      this.injectWakePass(ww, wh, pw, ph, safeDt * 0.5, prevB, posB, forceB, 1.26);

      // Layer real user pointer fluid wake on top when hovering/swiping over Earth
      if (Math.hypot(force[0], force[1]) > 1) {
        this.injectWakePass(ww, wh, pw, ph, safeDt * 0.35, from, to, force, 1.1);
      }
      return;
    }

    this.auraLastPosA = null;
    this.auraLastPosB = null;
    if (!this.wakeLive) return;
    this.injectWakePass(ww, wh, pw, ph, dt, from, to, force, 1.0);
  }

  private rectToGL(rect: Rect): [number, number, number, number] {
    const pr = this.pixelRatio;
    const ph = this.cssHeight * pr;
    return [
      rect.left * pr,
      ph - (rect.top + rect.height) * pr,
      (rect.left + rect.width) * pr,
      ph - rect.top * pr,
    ];
  }

  public clear() {
    this.renderer.setRenderTarget(null);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear();
  }

  public render(
    cards: CardPose[],
    lens: Lens,
    clips: ClipBoxes,
    post: PostParams,
    pointer: PointerState,
    dt: number,
    centerSprite: CenterSprite | null = null,
    earthPose: EarthPose | null = null
  ) {
    if (!this.sheetsRT || !this.maskRTA || !this.maskRTB || !this.halfRaysRT) return;

    const prevPaper = this.paperState;
    const nextPaper = new Map<number, SmoothPaper>();
    const showSprite = !!(centerSprite && centerSprite.opacity > 0.004);
    const showEarth = !!(earthPose && earthPose.opacity > 0.004);

    if (showEarth && earthPose) {
      this.earthMesh.visible = true;
      this.earthAuraMesh.visible = true;
      this.earthMat.uniforms.uPos.value.set(...earthPose.at);
      this.earthMat.uniforms.uRadius.value = earthPose.radius;
      this.earthMat.uniforms.uQuat.value.set(...earthPose.q);
      this.earthMat.uniforms.uCloudOffset.value = earthPose.cloudOffset;
      this.earthMat.uniforms.uOpacity.value = earthPose.opacity;
      this.earthMat.uniforms.uTime.value = earthPose.time;

      this.earthAuraMat.uniforms.uPos.value.set(...earthPose.at);
      this.earthAuraMat.uniforms.uRadius.value = earthPose.radius * 1.155;
      this.earthAuraMat.uniforms.uQuat.value.set(...earthPose.q);
      this.earthAuraMat.uniforms.uOpacity.value = earthPose.opacity;
      this.earthAuraMat.uniforms.uTime.value = earthPose.time;
    } else {
      this.earthMesh.visible = false;
      this.earthAuraMesh.visible = false;
    }

    if (showSprite && centerSprite) {
      const backCards: CardPose[] = [];
      const frontCards: CardPose[] = [];
      for (const c of cards) {
        if (c.at[2] < centerSprite.zSplit) backCards.push(c);
        else frontCards.push(c);
      }

      const totalSlots = Math.max(1, backCards.length + 1 + frontCards.length);
      this.cardMaterial.uniforms.slots.value = totalSlots;

      this.uploadBatch(this.backBatch, backCards, 0, lens, dt, prevPaper, nextPaper);

      const spriteSlot = backCards.length;
      const spriteLayers: RiggedSpriteLayer[] =
        centerSprite.layers && centerSprite.layers.length > 0
          ? centerSprite.layers
          : centerSprite.texture
            ? [{ texture: centerSprite.texture, motion: null }]
            : [];
      const layerCount = Math.min(MAX_SPRITE_LAYERS, spriteLayers.length);
      const spriteTime = centerSprite.time ?? 0;

      for (let i = 0; i < MAX_SPRITE_LAYERS; i++) {
        const mesh = this.spriteMeshes[i];
        const mat = this.spriteMats[i];
        if (i < layerCount) {
          const layer = spriteLayers[i];
          const subOffset = 0.86 - (i / Math.max(1, layerCount)) * 0.72;
          mat.uniforms.uMap.value = layer.texture;
          mat.uniforms.uPos.value.set(...centerSprite.at);
          mat.uniforms.uSize.value.set(centerSprite.width, centerSprite.height);
          mat.uniforms.uOpacity.value = centerSprite.opacity;
          mat.uniforms.uSlotDepth.value = (totalSlots - 1 - spriteSlot + subOffset) / totalSlots;
          mat.uniforms.uTime.value = spriteTime;
          if (layer.motion) {
            const m = layer.motion;
            mat.uniforms.uRigActive.value = 1;
            mat.uniforms.uPin.value.set(m.pin[0], m.pin[1]);
            mat.uniforms.uTip.value.set(m.tip[0], m.tip[1]);
            mat.uniforms.uWaveA.value.set(m.amp, m.alongAmp ?? 0, m.freq, m.speed);
            mat.uniforms.uWaveB.value.set(
              m.phase,
              m.crossPhase ?? 0,
              m.power ?? 1.45,
              m.shadeAmt ?? 0.045
            );
          } else {
            mat.uniforms.uRigActive.value = 0;
          }
          mesh.visible = true;
        } else {
          mesh.visible = false;
        }
      }

      this.uploadBatch(this.frontBatch, frontCards, spriteSlot + 1, lens, dt, prevPaper, nextPaper);
    } else {
      const totalSlots = Math.max(1, cards.length);
      this.cardMaterial.uniforms.slots.value = totalSlots;
      this.uploadBatch(this.backBatch, cards, 0, lens, dt, prevPaper, nextPaper);
      for (const m of this.spriteMeshes) m.visible = false;
      this.frontBatch.mesh.visible = false;
      this.frontBatch.geo.instanceCount = 0;
    }

    this.paperState = nextPaper;

    const cu = this.cardMaterial.uniforms;
    cu.box.value.set(...this.rectToGL(clips.box));
    cu.frame.value.set(...this.rectToGL(clips.frame));
    cu.boxRound.value = (clips.round ?? 0) * this.pixelRatio;
    cu.softEdge.value = (clips.softEdge ?? 0) * this.pixelRatio;
    // Use exact 24-bit hardware perspective depth for Section 1's curved 3D grimoire sheets
    // and Section 5's complete 3D pages globe so overlapping curved pages resolve with 0% occlusion error;
    // preserve Painter slots for Sections 2 & 3
    const isGlobe = !!post.globeMode;
    const hasGrimoire = !showSprite && cards.some((c) => !!(c.sheet && c.sheet.weight > 0.001));
    cu.globeMode.value = isGlobe ? 1 : 0;
    cu.useRealDepth.value = hasGrimoire || isGlobe ? 1 : 0;
    const gCol = post.groundColor ?? PAPER_COLOR;
    cu.ground.value.set(gCol[0], gCol[1], gCol[2]);

    // 1. Render back cards -> 3D center character sprite -> front cards (or 3D Planet Earth + blue corona) into offscreen sheetsRT
    this.renderer.setRenderTarget(this.sheetsRT);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear(true, true, false);
    if (cards.length > 0 || showSprite || showEarth) {
      this.renderer.render(this.cardScene, this.camera);
    }

    // 2. Step mouse wake fluid simulation (+ continuous autonomous blue-aura orbit when active)
    this.stepWake(dt, pointer, post);

    // 3. Build 32x32 occupancy mask pyramid
    const pw = this.sheetsRT.width;
    const ph = this.sheetsRT.height;
    this.maskMatA.uniforms.from.value = this.sheetsRT.texture;
    this.maskMatA.uniforms.texel.value.set(1 / pw, 1 / ph);
    this.fsQuad.material = this.maskMatA;
    this.renderer.setRenderTarget(this.maskRTA);
    this.renderer.render(this.fsScene, this.fsCamera);

    this.maskMatB.uniforms.from.value = this.maskRTA.texture;
    this.maskMatB.uniforms.texel.value.set(1 / this.maskRTA.width, 1 / this.maskRTA.height);
    this.fsQuad.material = this.maskMatB;
    this.renderer.setRenderTarget(this.maskRTB);
    this.renderer.render(this.fsScene, this.fsCamera);

    // 4. Configure spectral post-processing uniforms
    const pu = this.postUniforms;
    pu.sheets.value = this.sheetsRT.texture;
    pu.mask.value = this.maskRTB.texture;
    pu.cell.value.set(1 / (this.maskRTB.width * 32), 1 / (this.maskRTB.height * 32));
    pu.wake.value = this.wakeLive && this.wakeRTs ? this.wakeRTs[0].texture : this.dummyTex;
    pu.stirred.value = this.wakeLive && this.wakeRTs ? 1 : 0;
    pu.nose.value.set(this.wakeNose[0], this.wakeNose[1]);
    pu.size.value.set(pw, ph);
    const cx = (post.centre ? post.centre[0] : this.cssWidth * 0.5) * this.pixelRatio;
    const cy = ph - (post.centre ? post.centre[1] : this.cssHeight * 0.5) * this.pixelRatio;
    pu.centre.value.set(cx, cy);
    pu.ring.value.set(post.R * this.pixelRatio, post.a * this.pixelRatio);
    pu.pixel.value = this.pixelRatio;
    pu.appear.value = post.appear;
    pu.prism.value = post.prism;
    pu.edges.value = post.edges;
    pu.paper.value.set(gCol[0], gCol[1], gCol[2]);
    pu.blueAura.value = post.blueAura ? 1 : 0;
    pu.uTime.value = post.time ?? 0;

    const needHalf = post.prism > 0 || post.edges > 0 || this.wakeLive || !!post.blueAura;
    pu.halfOn.value = needHalf ? 1 : 0;

    if (needHalf) {
      this.fsQuad.material = this.postMatHalf;
      this.renderer.setRenderTarget(this.halfRaysRT);
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.clearColor();
      this.renderer.render(this.fsScene, this.fsCamera);
      pu.halfRays.value = this.halfRaysRT.texture;
    }

    // 5. Final full-resolution transparent spectral composite to screen
    this.fsQuad.material = this.postMatFull;
    this.renderer.setRenderTarget(null);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clearColor();
    this.renderer.render(this.fsScene, this.fsCamera);
  }

  public dispose() {
    this.quadGeo.dispose();
    this.backBatch.geo.dispose();
    this.frontBatch.geo.dispose();
    this.cardMaterial.dispose();
    this.spriteGeo.dispose();
    for (const mat of this.spriteMats) mat.dispose();
    this.earthGeo.dispose();
    this.earthMat.dispose();
    this.earthAuraGeo.dispose();
    this.earthAuraMat.dispose();
    this.fsGeo.dispose();
    this.maskMatA.dispose();
    this.maskMatB.dispose();
    this.wakeMat.dispose();
    this.postMatFull.dispose();
    this.postMatHalf.dispose();
    this.dummyTex.dispose();
    this.sheetsRT?.dispose();
    this.maskRTA?.dispose();
    this.maskRTB?.dispose();
    this.halfRaysRT?.dispose();
    this.wakeRTs?.forEach((rt) => rt.dispose());
    this.renderer.dispose();
  }
}
