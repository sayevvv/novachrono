import {
  Quat,
  V,
  Vec3,
  clamp,
  lerp,
  quatFromAxisAngleVec,
  quatMul,
  smootherstep,
} from './math';
import { PointerState } from './renderer';

export interface GlobeAnchor {
  /** World-space sphere center at z = centerZ ([worldX, worldY, centerZ]) */
  centre: Vec3;
  /** World-space radius at z = centerZ */
  radius: number;
  /** Screen-space pixel center [sx, sy] for hover hit-testing & post aura */
  screenCentre: [number, number];
  /** Screen-space pixel radius */
  screenRadius: number;
}

export interface EarthPose {
  at: Vec3;
  radius: number;
  q: Quat;
  cloudOffset: number;
  opacity: number;
  time: number;
  screenCentre: [number, number];
  screenRadius: number;
}

export const GLOBE_CFG = {
  /** Keep Earth comfortably in front of camera near plane while filling Lucius's hand pocket cleanly */
  centerZ: -220,
  /** Idle planetary rotation speed (rad/s) */
  idleOmega: 0.24,
  /** Smooth decelerated rotation when hovering over Earth (rad/s) */
  hoverOmega: 0.065,
  /** Independent atmospheric cloud drift (rad/s) */
  cloudOmega: 0.032,
  /** Tilt equatorial & mid-latitude continents cleanly into Lucius's hand */
  tiltX: -0.34,
  tiltZ: -0.18,
  /** Starting longitude showcasing Eurasia, India, SE Asia, Africa & Europe immediately on arrival */
  initialLon: 2.35,
};

export class ZogratisGlobeScene {
  private viewW = 1440;
  private viewH = 900;
  private anchor: GlobeAnchor = {
    centre: [0, -320, GLOBE_CFG.centerZ],
    radius: 340,
    screenCentre: [720, 860],
    screenRadius: 280,
  };

  private spinAngle = GLOBE_CFG.initialLon;
  private cloudOffset = 0;
  private currentOmega = GLOBE_CFG.idleOmega;
  private tiltOffsetX = 0;
  private tiltOffsetY = 0;
  private elapsed = 0;

  public resize(viewW: number, viewH: number, anchor: GlobeAnchor) {
    this.viewW = Math.max(1, viewW);
    this.viewH = Math.max(1, viewH);
    this.anchor = anchor;
  }

  public getAnchor(): GlobeAnchor {
    return this.anchor;
  }

  public step(
    reveal: number,
    scrollSpin: number,
    dt: number,
    pointer: PointerState,
    footerFade = 0
  ): EarthPose {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    this.elapsed += safeDt;

    // Detect pointer hover over Earth -> smooth deceleration + subtle magnetic 3D tilt
    let hovered = false;
    let targetTiltX = 0;
    let targetTiltY = 0;
    if (pointer.active && reveal > 0.35 && footerFade < 0.5) {
      const dx = pointer.x - this.anchor.screenCentre[0];
      const dy = pointer.y - this.anchor.screenCentre[1];
      if (Math.hypot(dx, dy) <= this.anchor.screenRadius * 1.15) {
        hovered = true;
      }
      targetTiltY = clamp((pointer.x / this.viewW - 0.5) * 0.28, -0.16, 0.16);
      targetTiltX = clamp((pointer.y / this.viewH - 0.5) * 0.20, -0.12, 0.12);
    }

    const targetOmega = hovered ? GLOBE_CFG.hoverOmega : GLOBE_CFG.idleOmega;
    const damp = 1 - Math.exp(-safeDt * 4.5);
    this.currentOmega += (targetOmega - this.currentOmega) * damp;
    this.spinAngle += this.currentOmega * safeDt;
    this.cloudOffset += GLOBE_CFG.cloudOmega * safeDt;

    const tiltDamp = 1 - Math.exp(-safeDt * 5.0);
    this.tiltOffsetX += (targetTiltX - this.tiltOffsetX) * tiltDamp;
    this.tiltOffsetY += (targetTiltY - this.tiltOffsetY) * tiltDamp;

    const rev = smootherstep(reveal);
    const out = smootherstep(footerFade);
    const opacity = rev * (1 - out);

    // Dramatic emergence scale & gentle spin settle as Earth materializes from the ink spread
    const emergeScale = lerp(0.62, 1.0, rev) * lerp(1.0, 0.92, out);
    const emergeLiftY = (1 - rev) * -68 * (1 + Math.abs(GLOBE_CFG.centerZ) / V);
    const breathe = 1 + Math.sin(this.elapsed * 1.4) * 0.005;
    const radius = this.anchor.radius * emergeScale * breathe;

    const at: Vec3 = [
      this.anchor.centre[0],
      this.anchor.centre[1] + emergeLiftY,
      this.anchor.centre[2],
    ];

    const spinY = this.spinAngle + scrollSpin * 1.45 + (1 - rev) * -1.1;
    const qTiltX = quatFromAxisAngleVec([GLOBE_CFG.tiltX + this.tiltOffsetX, 0, 0]);
    const qTiltZ = quatFromAxisAngleVec([0, 0, GLOBE_CFG.tiltZ]);
    const qTiltY = quatFromAxisAngleVec([0, this.tiltOffsetY, 0]);
    const qSpin = quatFromAxisAngleVec([0, spinY, 0]);
    const q = quatMul(quatMul(quatMul(qTiltZ, qTiltX), qTiltY), qSpin);

    return {
      at,
      radius,
      q,
      cloudOffset: this.cloudOffset,
      opacity,
      time: this.elapsed,
      screenCentre: [this.anchor.screenCentre[0], this.anchor.screenCentre[1]],
      screenRadius: this.anchor.screenRadius * emergeScale,
    };
  }
}
