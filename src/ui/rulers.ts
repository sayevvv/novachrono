import { clamp, lerp } from '../engine/math';

// Exact AppRuler / ScrollRuler canvas tick scale ported from premotio (DNDwzQ6k.js)
const RULER_CFG = {
  pitch: 11,
  rest: 10,
  full: 20,
  ramp: 55,
};

function lerpColor(t: number): string {
  // Interpolates #d9d9d9 (217, 217, 217) -> #1d1d1f (29, 29, 31) via #6e6e73
  const r = Math.round(lerp(217, 72, t));
  const g = Math.round(lerp(217, 72, t));
  const b = Math.round(lerp(217, 76, t));
  return `rgb(${r},${g},${b})`;
}

export class TickRuler {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly align: 'left' | 'right';
  private focusFrac = 0;
  private hoverY: number | null = null;
  private cssW = 0;
  private cssH = 0;
  private rootScale = 1;

  constructor(canvas: HTMLCanvasElement, align: 'left' | 'right') {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.align = align;
  }

  public resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.cssW = Math.max(1, rect.width);
    this.cssH = Math.max(1, rect.height);
    const rootSize = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    this.rootScale = rootSize / 16;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.cssW * dpr);
    this.canvas.height = Math.round(this.cssH * dpr);
    if (this.ctx) {
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    this.draw();
  }

  public setFocus(fraction: number) {
    const next = clamp(fraction, 0, 1);
    if (Math.abs(next - this.focusFrac) > 1e-4) {
      this.focusFrac = next;
      this.draw();
    }
  }

  public setHoverY(y: number | null) {
    this.hoverY = y;
    this.draw();
  }

  public draw() {
    const ctx = this.ctx;
    if (!ctx || this.cssH < 2 || this.cssW < 2) return;

    const scale = this.rootScale;
    const pitch = RULER_CFG.pitch * scale;
    const restLen = Math.min(this.cssW * 0.55, RULER_CFG.rest * scale);
    const fullLen = Math.min(this.cssW, RULER_CFG.full * scale);
    const ramp = RULER_CFG.ramp * scale;

    ctx.clearRect(0, 0, this.cssW, this.cssH);

    const focusY = this.hoverY !== null ? this.hoverY : this.focusFrac * this.cssH;
    const count = Math.floor(this.cssH / pitch);
    const offset = (this.cssH - count * pitch) * 0.5;

    for (let i = 0; i <= count; i++) {
      const y = Math.round(offset + i * pitch) + 0.5;
      const dist = Math.abs(y - focusY);
      const swell = dist < ramp ? 0.5 + 0.5 * Math.cos((Math.PI * dist) / ramp) : 0;
      const len = lerp(restLen, fullLen, swell);

      ctx.strokeStyle = lerpColor(swell);
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (this.align === 'right') {
        ctx.moveTo(this.cssW - len, y);
        ctx.lineTo(this.cssW, y);
      } else {
        ctx.moveTo(0, y);
        ctx.lineTo(len, y);
      }
      ctx.stroke();
    }
  }
}

export function bindScrollRulerInteraction(
  container: HTMLElement,
  ruler: TickRuler,
  onScrubFraction: (frac: number) => void
) {
  let dragging = false;

  const scrubAt = (clientY: number) => {
    const rect = container.getBoundingClientRect();
    const frac = clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1);
    onScrubFraction(frac);
  };

  container.addEventListener('pointerdown', (e) => {
    dragging = true;
    container.setPointerCapture(e.pointerId);
    scrubAt(e.clientY);
  });

  container.addEventListener('pointermove', (e) => {
    const rect = container.getBoundingClientRect();
    ruler.setHoverY(e.clientY - rect.top);
    if (dragging) scrubAt(e.clientY);
  });

  container.addEventListener('pointerup', (e) => {
    dragging = false;
    if (container.hasPointerCapture(e.pointerId)) {
      container.releasePointerCapture(e.pointerId);
    }
  });

  container.addEventListener('pointerleave', () => {
    if (!dragging) ruler.setHoverY(null);
  });
}
