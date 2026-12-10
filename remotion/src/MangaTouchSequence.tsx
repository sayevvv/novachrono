import React from 'react';
import { AbsoluteFill, Easing, Img, interpolate, staticFile, useCurrentFrame } from 'remotion';

/**
 * 4.0-Second (120 frames @ 30fps) Pixel-Preserving Manga Sequence:
 *
 * Act I  (Frames 0..57):   Top Panel (Julius on pure white) — original translucent stippled
 *                          holographic hand approaches smoothly from bottom-right toward his
 *                          forehead, landing at exact 1:1 original alignment at Frame 54 (1.80s),
 *                          triggering a forehead contact shockwave.
 * Act II (Frames 58..67):  Radial black-void mirror-inversion wipe erupting from the exact
 *                          forehead touch point (50%, 22.8%), switching to the Bottom Panel.
 * Act III (Frames 64..120): Bottom Panel (Lucius smiling in pitch-black void) — mirrored
 *                          holographic hand presses forward from bottom-left into exact 1:1
 *                          contact gesture, revealing he is the one touching Julius's forehead.
 */
export const MangaTouchSequence: React.FC = () => {
  const frame = useCurrentFrame();

  // Exact forehead fingertip contact center in normalized 1360x916 frame coordinates (340/680 = 50%, 104/458 = 22.7%)
  const touchX = 50.0;
  const touchY = 22.7;

  // =========================================================================
  // ACT I: Top Panel (Julius) + Approaching Holographic Hand (Frames 0..68)
  // =========================================================================
  const topCamScale = interpolate(frame, [0, 52, 55, 62], [1.0, 1.055, 1.072, 1.06], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.25, 0.1, 0.25, 1.0),
  });

  // Subtle tense micro-tremor right as the holographic fingertip closes in on Julius's brow
  const tensionEnv = interpolate(frame, [34, 53, 56, 62], [0, 1, 0.35, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const juliusShakeX = Math.sin(frame * 2.15) * 1.4 * tensionEnv;
  const juliusShakeY = Math.cos(frame * 1.73) * 1.1 * tensionEnv;

  // Holographic hand suspenseful, steady glide from bottom-right foreground -> exact (0,0) forehead contact at Frame 54
  const handApproachT = interpolate(frame, [4, 54], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.32, 0.06, 0.22, 1.0),
  });

  const topHandX = interpolate(handApproachT, [0, 1], [360, 0]);
  const topHandY = interpolate(handApproachT, [0, 1], [460, 0]);
  const topHandScale = interpolate(handApproachT, [0, 1], [1.32, 1.0]);
  const topHandRot = interpolate(handApproachT, [0, 1], [9.5, 0]);
  const topHandOpacity = interpolate(frame, [2, 12, 54], [0.0, 0.94, 1.0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  // Subtle organic floating sway while hand travels in mid-air (damps smoothly to exact 0 on contact)
  const floatEnv = Math.sin(Math.PI * handApproachT);
  const topHandFloatX = Math.sin(frame * 0.24) * 7 * floatEnv;
  const topHandFloatY = Math.cos(frame * 0.19) * 5 * floatEnv;

  // Delicate holographic stipple shimmer pulse (preserves 100% pure monochrome manga palette!)
  const holoPulseTop = 1 + Math.sin(frame * 0.72) * 0.035 * (1 - 0.5 * handApproachT);

  // Subtle hand-inked contact ripple right at forehead touch (Frames 53..65)
  const rippleT = interpolate(frame, [53, 65], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });
  const rippleRadius = interpolate(rippleT, [0, 1], [8, 860]);
  const rippleOpacity = interpolate(frame, [53, 55, 61, 65], [0, 0.52, 0.22, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  // =========================================================================
  // ACT II: Radial Mirror-Soul Wipe from Forehead Contact (Frames 58..68)
  // =========================================================================
  const revealT = interpolate(frame, [58, 68], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.55, 0.04, 0.28, 1.0),
  });
  const revealRadiusPct = interpolate(revealT, [0, 1], [0, 130]);

  // Crisp 2-frame pure monochrome negative impact flash right at touch inversion (Frames 60..61)
  const impactFlash = frame === 60 || frame === 61 ? 1.0 : 0.0;

  // =========================================================================
  // ACT III: Bottom Panel (Lucius Smiling) + Forward-Pressing Hand (Frames 58..120)
  // =========================================================================
  const botCamScale = interpolate(frame, [58, 74, 120], [1.08, 1.025, 1.075], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.22, 0.1, 0.25, 1.0),
  });

  // Lucius's mirrored holographic hand rises/presses forward from bottom-left into exact contact gesture,
  // then continues a subtle purposeful press toward the viewer/forehead plane
  const botHandReachT = interpolate(frame, [60, 86], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.18, 0.75, 0.24, 1.0),
  });
  const botHandPressT = interpolate(frame, [86, 120], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.35, 0.0, 0.25, 1.0),
  });

  const botHandX = interpolate(botHandReachT, [0, 1], [-105, 0]) + interpolate(botHandPressT, [0, 1], [0, 6]);
  const botHandY = interpolate(botHandReachT, [0, 1], [125, 0]) + interpolate(botHandPressT, [0, 1], [0, -8]);
  const botHandScale =
    interpolate(botHandReachT, [0, 1], [0.89, 1.0]) + interpolate(botHandPressT, [0, 1], [0, 0.028]);
  const botHandRot = interpolate(botHandReachT, [0, 1], [-4.5, 0]);
  const botHandOpacity = interpolate(frame, [58, 66], [0.55, 1.0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const holoPulseBot = 1 + Math.sin(frame * 0.55) * 0.025;

  const fullStyle: React.CSSProperties = {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    objectFit: 'fill',
  };

  return (
    <AbsoluteFill style={{ backgroundColor: '#ffffff', overflow: 'hidden' }}>
      {/* ==================== ACT I: TOP PANEL (JULIUS) ==================== */}
      {frame <= 70 && (
        <AbsoluteFill
          style={{
            backgroundColor: '#ffffff',
            transform: `translate3d(${juliusShakeX.toFixed(2)}px, ${juliusShakeY.toFixed(2)}px, 0) scale(${topCamScale.toFixed(5)})`,
            transformOrigin: `${touchX}% ${touchY}%`,
          }}
        >
          {/* 1. Original untouched Julius face layer */}
          <Img src={staticFile('manga/top_face.png')} style={fullStyle} />

          {/* 2. Original translucent holographic stippled hand approaching forehead */}
          <div
            style={{
              ...fullStyle,
              opacity: topHandOpacity,
              transform: `translate3d(${(topHandX + topHandFloatX).toFixed(2)}px, ${(topHandY + topHandFloatY).toFixed(2)}px, 0) scale(${topHandScale.toFixed(5)}) rotate(${topHandRot.toFixed(3)}deg)`,
              transformOrigin: '80% 92%',
              filter: `contrast(${holoPulseTop.toFixed(4)}) drop-shadow(0 0 8px rgba(0,0,0,0.08))`,
            }}
          >
            <Img src={staticFile('manga/top_hand.png')} style={fullStyle} />
          </div>

          {/* 3. Original Julius ink multiply passthrough so facial lines read cleanly THROUGH the translucent hand */}
          <Img
            src={staticFile('manga/top_ink_pass.png')}
            style={{
              ...fullStyle,
              mixBlendMode: 'multiply',
              opacity: 0.72,
            }}
          />

          {/* 4. Crisp manga contact shockwave rings radiating from exact forehead touch point */}
          {rippleOpacity > 0.005 && (
            <svg
              viewBox="0 0 1360 916"
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                pointerEvents: 'none',
                opacity: rippleOpacity,
              }}
            >
              <circle
                cx={1360 * (touchX / 100)}
                cy={916 * (touchY / 100)}
                r={rippleRadius}
                fill="none"
                stroke="#111111"
                strokeWidth={Math.max(1.0, 3.5 * (1 - rippleT))}
              />
              <circle
                cx={1360 * (touchX / 100)}
                cy={916 * (touchY / 100)}
                r={rippleRadius * 0.62}
                fill="none"
                stroke="#111111"
                strokeWidth={Math.max(0.8, 2.0 * (1 - rippleT))}
                strokeOpacity={0.5}
              />
            </svg>
          )}
        </AbsoluteFill>
      )}

      {/* ==================== ACT II & III: BOTTOM PANEL (LUCIUS) ==================== */}
      {frame >= 58 && (
        <AbsoluteFill
          style={{
            backgroundColor: '#000000',
            clipPath:
              revealT < 0.999
                ? `circle(${revealRadiusPct.toFixed(2)}% at ${touchX}% ${touchY}%)`
                : 'none',
          }}
        >
          <AbsoluteFill
            style={{
              backgroundColor: '#000000',
              transform: `scale(${botCamScale.toFixed(5)})`,
              transformOrigin: `${touchX}% 44%`,
            }}
          >
            {/* 1. Original untouched smiling Lucius in pure black void */}
            <Img src={staticFile('manga/bot_face.png')} style={fullStyle} />

            {/* 2. Original mirrored translucent stippled hand pressing forward from bottom-left */}
            <div
              style={{
                ...fullStyle,
                opacity: botHandOpacity,
                transform: `translate3d(${botHandX.toFixed(2)}px, ${botHandY.toFixed(2)}px, 0) scale(${botHandScale.toFixed(5)}) rotate(${botHandRot.toFixed(3)}deg)`,
                transformOrigin: '18% 92%',
                filter: `contrast(${holoPulseBot.toFixed(4)}) drop-shadow(0 0 10px rgba(255,255,255,0.14))`,
              }}
            >
              <Img src={staticFile('manga/bot_hand.png')} style={fullStyle} />
            </div>

            {/* 3. Original Lucius ink multiply passthrough so his chilling smile & nose read cleanly through the hand */}
            <Img
              src={staticFile('manga/bot_ink_pass.png')}
              style={{
                ...fullStyle,
                mixBlendMode: 'multiply',
                opacity: 0.74,
              }}
            />
          </AbsoluteFill>
        </AbsoluteFill>
      )}

      {/* ==================== IMPACT INVERSION FLASH AT EXACT TOUCH ==================== */}
      {impactFlash > 0.005 && (
        <AbsoluteFill
          style={{
            backgroundColor: '#ffffff',
            mixBlendMode: 'difference',
            opacity: impactFlash,
            pointerEvents: 'none',
          }}
        />
      )}
    </AbsoluteFill>
  );
};
