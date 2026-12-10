import * as THREE from 'three';
import { ASPECT_POSTER } from './math';

export const POSTER_WIDTH = 720;
export const POSTER_HEIGHT = 1019;
export const REGULAR_POSTER_COUNT = 9;
export const STORY_POSTER_INDICES = [9, 10, 11, 12, 13, 14] as const;
export const FINALE_POSTER_INDEX = 14;
export const POSTER_COUNT = 15;

interface PosterSpec {
  id: number;
  src: string;
  bg: string;
  aspect?: number;
  drawOverlay: (ctx: CanvasRenderingContext2D, img: HTMLImageElement | null, w: number, h: number) => void;
}

function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const ir = img.naturalWidth / Math.max(1, img.naturalHeight);
  const tr = w / h;
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;
  if (ir > tr) {
    sw = img.naturalHeight * tr;
    sx = (img.naturalWidth - sw) * 0.5;
  } else {
    sh = img.naturalWidth / tr;
    sy = (img.naturalHeight - sh) * 0.5;
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

function drawGrimoirePlate(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  w: number,
  h: number,
  edgeDark = 0.14
) {
  if (img) drawCover(ctx, img, 0, 0, w, h);
  // Subtle antique folio perimeter burn so thin paper edges hold crisp tonal definition
  const rGrad = ctx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.34, w * 0.5, h * 0.5, Math.hypot(w, h) * 0.56);
  rGrad.addColorStop(0, 'rgba(34, 24, 14, 0)');
  rGrad.addColorStop(1, `rgba(34, 24, 14, ${edgeDark})`);
  ctx.fillStyle = rGrad;
  ctx.fillRect(0, 0, w, h);
}

const POSTER_SPECS: PosterSpec[] = [
  // 1. Weathered medieval occult grimoire page (crimson pentagram seal, summoning circle & runes)
  {
    id: 0,
    src: '/posters/1.jpg',
    bg: '#C7AE8B',
    drawOverlay(ctx, img, w, h) {
      drawGrimoirePlate(ctx, img, w, h, 0.14);
    },
  },
  // 2. 17th-century copperplate engraving — The Ptolemaic System & Baroque herald angel
  {
    id: 1,
    src: '/posters/2.jpg',
    bg: '#CBBFA9',
    drawOverlay(ctx, img, w, h) {
      drawGrimoirePlate(ctx, img, w, h, 0.12);
    },
  },
  // 3. Medieval 12-phase lunar calendar & zodiacal wheel manuscript folio ("45")
  {
    id: 2,
    src: '/posters/3.jpg',
    bg: '#BFA77C',
    drawOverlay(ctx, img, w, h) {
      drawGrimoirePlate(ctx, img, w, h, 0.14);
    },
  },
  // 4. 17th-century copperplate engraving — The Pythagorean System & grand SOL solar astrolabe
  {
    id: 3,
    src: '/posters/4.jpg',
    bg: '#C2B49A',
    drawOverlay(ctx, img, w, h) {
      drawGrimoirePlate(ctx, img, w, h, 0.12);
    },
  },
  // 5. Aged brown-ochre time-magic hourglass & lunar/zodiacal compass manuscript
  {
    id: 4,
    src: '/posters/5.jpg',
    bg: '#B39368',
    drawOverlay(ctx, img, w, h) {
      drawGrimoirePlate(ctx, img, w, h, 0.15);
    },
  },
  // 6. 17th-century copperplate engraving — Systema Chronos astronomical clockwork & eclipse wheels
  {
    id: 5,
    src: '/posters/6.jpg',
    bg: '#B7AA95',
    drawOverlay(ctx, img, w, h) {
      drawGrimoirePlate(ctx, img, w, h, 0.12);
    },
  },
  // 7. Weathered ochre-cream vellum crimson & iron-gall occult chrono-mandala folio
  {
    id: 6,
    src: '/posters/7.jpg',
    bg: '#C8B08A',
    drawOverlay(ctx, img, w, h) {
      drawGrimoirePlate(ctx, img, w, h, 0.14);
    },
  },
  // 8. 17th-century copperplate engraving — Monumental celestial armillary sphere ("Mundum Tradidit")
  {
    id: 7,
    src: '/posters/8.jpg',
    bg: '#C6BFAD',
    drawOverlay(ctx, img, w, h) {
      drawGrimoirePlate(ctx, img, w, h, 0.12);
    },
  },
  // 9. 17th-century copperplate engraving — Planisphaerium Coeleste twin celestial star-map hemispheres
  {
    id: 8,
    src: '/posters/9.jpg',
    bg: '#C5BBA6',
    drawOverlay(ctx, img, w, h) {
      drawGrimoirePlate(ctx, img, w, h, 0.12);
    },
  },
  // 10..15. Section 3 Sequential Highlighted Story Panels (1 -> 5 Julius chronological arc + 6 "...ME." finale)
  //         Each fills full UV [0..1]x[0..1] uncropped; card geometry uses exact natural image aspect ratio.
  {
    id: STORY_POSTER_INDICES[0],
    src: '/posters/story-1.jpg',
    bg: '#132145',
    aspect: 943 / 1024,
    drawOverlay(ctx, img, w, h) {
      if (img) ctx.drawImage(img, 0, 0, w, h);
    },
  },
  {
    id: STORY_POSTER_INDICES[1],
    src: '/posters/story-2.jpg',
    bg: '#79B6CE',
    aspect: 720 / 719,
    drawOverlay(ctx, img, w, h) {
      if (img) ctx.drawImage(img, 0, 0, w, h);
    },
  },
  {
    id: STORY_POSTER_INDICES[2],
    src: '/posters/story-3.jpg',
    bg: '#344862',
    aspect: 586 / 707,
    drawOverlay(ctx, img, w, h) {
      if (img) ctx.drawImage(img, 0, 0, w, h);
    },
  },
  {
    id: STORY_POSTER_INDICES[3],
    src: '/posters/story-4.jpg',
    bg: '#1D2736',
    aspect: 736 / 563,
    drawOverlay(ctx, img, w, h) {
      if (img) ctx.drawImage(img, 0, 0, w, h);
    },
  },
  {
    id: STORY_POSTER_INDICES[4],
    src: '/posters/story-5.jpg',
    bg: '#1A0A0E',
    aspect: 720 / 719,
    drawOverlay(ctx, img, w, h) {
      if (img) ctx.drawImage(img, 0, 0, w, h);
    },
  },
  {
    id: FINALE_POSTER_INDEX,
    src: '/posters/finale-me.jpg',
    bg: '#16111A',
    aspect: 1024 / 972,
    drawOverlay(ctx, img, w, h) {
      if (img) ctx.drawImage(img, 0, 0, w, h);
    },
  },
];

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export interface PosterAtlas {
  texture: THREE.DataArrayTexture;
  aspects: number[];
  dispose: () => void;
}

export async function createPosterAtlas(maxAnisotropy = 8): Promise<PosterAtlas> {
  // Wait briefly for Inter Tight webfont to be ready so Swiss typography renders sharply
  if ('fonts' in document) {
    await Promise.race([
      document.fonts.ready,
      new Promise((r) => setTimeout(r, 600)),
    ]);
  }

  const images = await Promise.all(POSTER_SPECS.map((spec) => loadImage(spec.src)));

  const w = POSTER_WIDTH;
  const h = POSTER_HEIGHT;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Could not acquire 2D canvas context for poster atlas');

  const rowBytes = w * 4;
  const data = new Uint8Array(w * h * 4 * POSTER_COUNT);

  for (let i = 0; i < POSTER_COUNT; i++) {
    const spec = POSTER_SPECS[i];
    ctx.fillStyle = spec.bg;
    ctx.fillRect(0, 0, w, h);
    spec.drawOverlay(ctx, images[i], w, h);

    const pixels = ctx.getImageData(0, 0, w, h).data;
    // Flip Y for OpenGL texture coordinates (row 0 at bottom)
    for (let y = 0; y < h; y++) {
      const srcOffset = (h - 1 - y) * rowBytes;
      const dstOffset = (i * h + y) * rowBytes;
      data.set(pixels.subarray(srcOffset, srcOffset + rowBytes), dstOffset);
    }
  }

  const texture = new THREE.DataArrayTexture(data, w, h, POSTER_COUNT);
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.colorSpace = THREE.NoColorSpace; // Output is already sRGB baked directly to paper
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = Math.min(8, maxAnisotropy);
  texture.needsUpdate = true;

  const aspects = POSTER_SPECS.map((spec, i) => {
    const img = images[i];
    if (spec.aspect && img && img.naturalWidth > 0 && img.naturalHeight > 0) {
      return img.naturalWidth / img.naturalHeight;
    }
    return spec.aspect ?? ASPECT_POSTER;
  });

  return {
    texture,
    aspects,
    dispose() {
      texture.dispose();
    },
  };
}
