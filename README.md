<h1 align="center">NOVACHRONO</h1>

<p align="center">
  An interactive WebGL2 editorial tribute to <strong>Julius Novachrono</strong> (28th Wizard King) and <strong>Lucius Zogratis</strong> (The Wizard Emperor).
</p>

<p align="center">
  <a href="https://juliusnovachrono.vercel.app/"><strong>Live Experience — juliusnovachrono.vercel.app</strong></a>
</p>

<p align="center">
  <img src="./docs/hero-preview.jpg" alt="NOVACHRONO Hero — Julius Novachrono with floating 3D antique Time-Magic grimoire" width="100%" />
</p>

---

## Story & Experience Flow

NOVACHRONO is a scroll-choreographed visual narrative told across five seamless stages, pairing antique parchment grimoire physics, cloth-rigged character illustrations, and adaptive Web Audio scoring:

1. **Initial Loader & Audio Onboarding** — Opens with a lightweight inline SVG outline of Julius's coverless grimoire (*"things take time."*), followed by a full-viewport frosted blur prompt (*"Turn on audio?"*) before revealing the live stage.
2. **Section 1 — NOVACHRONO (Hero)** — Edge-to-edge extra-condensed `Playfair` serif typography behind a 56-page spinning 3D antique grimoire anchored directly inside Julius's outstretched hand (with foreground fingers layered in front for 3D depth) and hover-responsive spin slowdown.
3. **Section 2 — 28th WIZARD KING** — The grimoire bursts outward into a tilted 12-page 3D orbit surrounding cloth-rigged Julius, framed by monumental editorial typography and his opening biography.
4. **Section 3 — The Chronicle (6 Story Panels)** — Orbiting pages unfurl into a full-viewport masonry sequence spotlighting six chronological moments of Julius's life through to **`...ME.`**, paced with a mindful scroll-speed governor and frameless cinema subtitles.
5. **Section 4 — Forehead Touch Climax** — A 4-second Remotion-rendered, all-intra H.264 sequence scrubbed 1:1 with scroll (with zero text) as the ominous score peaks.
6. **Sumi-e Ink Spread & Section 5 — ZOGRATIS** — A real-time GLSL fractal ink spread erupts from dead center, parting to reveal **ZOGRATIS — The Wizard Emperor**, cloth-rigged Lucius, and a 3D Planet Earth cradled in his hand inside a constantly active electric-blue fluid-wake aura.

---

## Technical Highlights

- **Custom WebGL2 Paper Physics Engine (`src/engine/`)** — Instanced curved sheet meshes (`THREE.DataArrayTexture`) with spine-anchored inextensible Gauss-Legendre bending, wind-curled upper corners, fluid-wake chromatic dispersion, and antique parchment / 17th-century copperplate folio plates.
- **2D WebGL Cloth Rigging (`src/ui/characterRig.ts`, `src/engine/renderer.ts`)** — Cleanly separated RGBA character layers (`julius`, `nove2`, `lucius`) animated on subdivided cloth-wave meshes with edge clamping so capes and fur mantles billow continuously while hands and faces stay pixel-locked to 3D elements.
- **Scroll-Linked Remotion Video Scrubber (`src/ui/scrollVideo.ts`, `remotion/`)** — Deferred in-memory Blob preloading of the all-intra MP4 for zero-stall forward/reverse frame scrubbing and synchronized `#FFFFFF` / `#000000` viewport surround.
- **Adaptive Sound Direction (`src/audio/soundEngine.ts`, `scripts/generate-audio.mjs`)** — ElevenLabs-generated medieval chamber score, ominous dark reveal score, and tactile parchment SFX mixed via Web Audio API with equal-power crossfading, low-pass sweeps, and a master soft-knee limiter.
- **Mindful Scroll Pacing (`src/main.ts`)** — Lenis smooth scrolling + GSAP ScrollTrigger with a time-normalized velocity ceiling in Section 3 and an interactive right-edge tick ruler (`src/ui/rulers.ts`) for instant scrubbing.
- **Responsive Desktop & Mobile Framing** — Dedicated mobile choreography (`<= 820px`) with centered hero grimoire, zoomed Julius framing, edge-to-edge Section 2 typography, and 9:16 forehead-centered Section 4 video crop.

---

## Project Structure

```text
novachrono/
├── index.html                  # Critical inline SVG loader, audio onboarding, and stage layers
├── src/
│   ├── main.ts                 # Bootstrap, Lenis + ScrollTrigger ticker, Section 3 speed limit
│   ├── styles.css              # Editorial typography, responsive rules, onboarding & subtitles
│   ├── audio/
│   │   └── soundEngine.ts      # Web Audio adaptive medieval -> ominous mixer & paper SFX
│   ├── engine/
│   │   ├── storyController.ts  # 5-section timeline evaluator & WebGL scene orchestrator
│   │   ├── ringToWall.ts       # 56-page Hero grimoire -> explosion -> 12-page 3D orbit
│   │   ├── categories.ts       # Section 3 full-page masonry & 6-card story route
│   │   ├── zogratisGlobe.ts    # Section 5 3D Planet Earth pose & interactive drift
│   │   ├── renderer.ts         # WebGL2 multi-pass pipeline, fluid wake & rigged NOVE-2 sprite
│   │   ├── shaders.ts          # Paper physics, chromatic post-process, Earth & aura shaders
│   │   ├── posters.ts          # WebGL2 DataArrayTexture atlas builder
│   │   └── math.ts             # Quaternions, aerodynamic paper bend & depth sorting
│   └── ui/
│       ├── characterRig.ts     # Subdivided WebGL 2D cloth-wave renderer (Hero & Lucius)
│       ├── inkSpread.ts        # Real-time GLSL center sumi-e ink spread transition
│       ├── scrollVideo.ts      # Frame-accurate Section 4 video scrubber
│       ├── textChoreo.ts       # Responsive wordmark fitting & subtitle choreography
│       └── rulers.ts           # Interactive right-edge canvas scroll ruler
├── public/
│   ├── audio/                  # Pre-generated ElevenLabs music stems & paper/omen SFX
│   ├── character/              # Foreground depth masks & cleanly separated rig layers
│   ├── earth/                  # 2K Planet Earth albedo, normal, specular & cloud textures
│   ├── posters/                # 9 antique grimoire plates + 6 sequential story panels
│   └── video/                  # Stitched all-intra H.264 Section 4 sequence
├── remotion/                   # Remotion composition source for Section 4
├── scripts/
│   └── generate-audio.mjs      # Server-side ElevenLabs audio stem generator (uses .env)
└── docs/
    └── hero-preview.jpg        # README Hero preview
```

---

## Getting Started

```bash
npm install
npm run dev
```

### Build for Production

```bash
npm run build
npm run preview
```

`npm run build` typechecks strictly (`tsc --noEmit`) and bundles a self-contained static site into `dist/` with split vendor chunks (`vendor-three`, `vendor-motion`), ready to deploy directly to **Vercel**, **Netlify**, or **Cloudflare Pages**.

### Optional: Regenerating Audio Assets

Audio files in `public/audio/` are pre-generated and committed so no API key is required to run or deploy the website. To regenerate them with your own ElevenLabs key:

```bash
# Put ELEVENLABS_API_KEY in .env (gitignored, never bundled into browser code)
npm run audio:generate
```

---

## Author

Created by **SAYEV** — [Instagram (@abdul.sayev)](https://www.instagram.com/abdul.sayev) · [LinkedIn (linkedin.com/in/shamilcoy)](https://www.linkedin.com/in/shamilcoy)
