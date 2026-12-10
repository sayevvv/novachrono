import { clamp, linearRange, smootherstepRange } from '../engine/math';
import { HERO_TIMELINE } from '../engine/ringToWall';
import { StoryScrollState } from '../engine/storyController';

const EDITORIAL_SUBTITLES: readonly string[] = [
  'Born bearing an unspoken mark, his Time Magic stood apart from every mage alive, a gift so rare it felt borrowed from fate itself.',
  'He reached across borders and bloodlines, offering a hand to outcasts and building a kingdom where merit outshone birth.',
  'Crowned the 28th Wizard King, he guarded every life beneath the sky with a gentle smile, the purest light the Clover Kingdom had ever known.',
  'When ruin fell from the heavens, he traded his own life without hesitation, spending all his stored time so tomorrow could survive.',
  'Reborn in a boy’s body, the missing years began to whisper. Every kindness and every victory had been quietly guided by another will sleeping inside his chest.',
  'Two souls in one flesh. Never the master of time, only a puppet shaped by his own twin. The hidden traitor waiting at the end was...',
];

export class TextChoreography {
  private readonly heroBackdrop: HTMLElement;
  private readonly wordmarkWrap: HTMLElement;
  private readonly wordmarkSpan: HTMLElement;
  private readonly heroCredit: HTMLAnchorElement;
  private readonly characterWrap: HTMLElement;
  private readonly fingersFrontWrap: HTMLElement;

  private readonly orbitBackdrop: HTMLElement;
  private readonly orbitTypoTop: HTMLElement;
  private readonly orbitTypoBottom: HTMLElement;
  private readonly orbitTypoTopLine: HTMLElement | null;
  private readonly orbitTypoBottomLine: HTMLElement | null;

  private readonly editorialCaption: HTMLElement | null;
  private readonly editorialBodyEl: HTMLElement | null;
  private currentEditorialIdx = -1;

  private readonly zogratisBackdrop: HTMLElement;
  private readonly zogratisWordmarkWrap: HTMLElement;
  private readonly zogratisWordmarkSpan: HTMLElement;
  private readonly zogratisSubtitle: HTMLElement | null;
  private readonly zogratisCharWrap: HTMLElement;
  private readonly zogratisHandFront: HTMLElement;
  private readonly zogratisHandFrontInner: HTMLElement;

  private readonly heroSec: HTMLElement;
  private readonly profileSec: HTMLElement;
  private readonly catSec: HTMLElement;
  private readonly zogratisSec: HTMLElement;

  constructor() {
    this.heroBackdrop = document.getElementById('hero-backdrop')!;
    this.wordmarkWrap = document.getElementById('hero-wordmark')!;
    this.wordmarkSpan = document.getElementById('hero-wordmark-span')!;
    this.heroCredit = document.getElementById('hero-credit') as HTMLAnchorElement;
    this.characterWrap = document.getElementById('hero-character')!;
    this.fingersFrontWrap = document.getElementById('hero-fingers-front')!;

    this.orbitBackdrop = document.getElementById('orbit-backdrop')!;
    this.orbitTypoTop = document.getElementById('orbit-typo-top')!;
    this.orbitTypoBottom = document.getElementById('orbit-typo-bottom')!;
    this.orbitTypoTopLine = this.orbitTypoTop.querySelector('.orbit-typo__line');
    this.orbitTypoBottomLine = this.orbitTypoBottom.querySelector('.orbit-typo__line');

    this.editorialCaption = document.getElementById('editorial-caption');
    this.editorialBodyEl = document.getElementById('editorial-caption-body');

    this.zogratisBackdrop = document.getElementById('zogratis-backdrop')!;
    this.zogratisWordmarkWrap = document.getElementById('zogratis-wordmark')!;
    this.zogratisWordmarkSpan = document.getElementById('zogratis-wordmark-span')!;
    this.zogratisSubtitle = document.getElementById('zogratis-subtitle');
    this.zogratisCharWrap = document.getElementById('zogratis-character')!;
    this.zogratisHandFront = document.getElementById('zogratis-hand-front')!;
    this.zogratisHandFrontInner = document.getElementById('zogratis-hand-front-inner')!;

    this.heroSec = document.getElementById('section-hero')!;
    this.profileSec = document.getElementById('section-profile')!;
    this.catSec = document.getElementById('section-disciplines')!;
    this.zogratisSec = document.getElementById('section-zogratis')!;

    this.fitWordmark();
    if ('fonts' in document) {
      document.fonts.ready.then(() => this.fitWordmark());
    }
  }

  /**
   * Scales both edge-to-edge Playfair serif spans (`NOVACHRONO` in Section 1 &
   * `ZOGRATIS` in Section 5) so each fills the exact viewport width with sharp
   * extra-condensed vertical stature.
   */
  public fitWordmark() {
    const padX = Math.max(12, window.innerWidth * 0.014);
    const targetW = Math.max(100, window.innerWidth - padX * 2);

    const fitSpan = (span: HTMLElement) => {
      span.style.fontSize = '100px';
      const rect = span.getBoundingClientRect();
      if (rect.width > 10) {
        const exactPx = (100 * targetW) / rect.width;
        span.style.fontSize = `${exactPx.toFixed(2)}px`;
      }
    };

    fitSpan(this.wordmarkSpan);
    fitSpan(this.zogratisWordmarkSpan);

    // On mobile (<= 820px), span Section 2's "28th WIZARD" & "KING" edge-to-edge left-to-right;
    // leave desktop (> 820px) completely untouched on its original CSS rules
    if (window.innerWidth <= 820) {
      if (this.orbitTypoTopLine) fitSpan(this.orbitTypoTopLine);
      if (this.orbitTypoBottomLine) fitSpan(this.orbitTypoBottomLine);
    } else {
      if (this.orbitTypoTopLine) this.orbitTypoTopLine.style.fontSize = '';
      if (this.orbitTypoBottomLine) this.orbitTypoBottomLine.style.fontSize = '';
    }

    // Anchor "By SAYEV" snug right below the bottom-left serif baseline of NOVACHRONO
    // (compensating for the empty descender area inside uppercase Playfair's bounding box)
    const savedTransform = this.wordmarkWrap.style.transform;
    this.wordmarkWrap.style.transform = '';
    const fitted = this.wordmarkSpan.getBoundingClientRect();
    this.wordmarkWrap.style.transform = savedTransform;
    const baselineBottom = fitted.bottom - fitted.height * 0.13;
    const gapY = Math.max(6, Math.min(14, window.innerHeight * 0.01));
    this.heroCredit.style.left = `${(fitted.left + 2).toFixed(1)}px`;
    this.heroCredit.style.top = `${(baselineBottom + gapY).toFixed(1)}px`;

    // Center "The Wizard Emperor" horizontally right below ZOGRATIS's serif baseline
    if (this.zogratisSubtitle) {
      const savedZogTransform = this.zogratisWordmarkWrap.style.transform;
      this.zogratisWordmarkWrap.style.transform = '';
      const zogFitted = this.zogratisWordmarkSpan.getBoundingClientRect();
      this.zogratisWordmarkWrap.style.transform = savedZogTransform;
      const zogBaselineBottom = zogFitted.bottom - zogFitted.height * 0.12;
      this.zogratisSubtitle.style.top = `${(zogBaselineBottom + gapY).toFixed(1)}px`;
    }
  }

  public update(state: StoryScrollState, footerFade = 0) {
    // 1. Toggle active sections
    const heroVisible = state.progress < 0.28;
    const profileVisible =
      state.progress >= HERO_TIMELINE.profileTextIn[0] - 0.04 && state.over < 0.35;
    const catVisible = state.over >= 0.58 && footerFade < 0.96;

    this.heroSec.classList.toggle('is-on', heroVisible);
    this.profileSec.classList.toggle('is-on', profileVisible);
    this.catSec.classList.toggle('is-on', catVisible);

    // 2. Smoothly dissolve the Hero Backdrop (NOVACHRONO serif span + Julius hand + 4 front fingers)
    const heroOut = linearRange(state.progress, [0.02, 0.38]);
    const wordFade = smootherstepRange(heroOut, [0.0, 0.82]);
    const charFade = smootherstepRange(heroOut, [0.1, 1.0]);

    const heroHidden = heroOut >= 0.999 ? 'hidden' : 'visible';
    this.heroBackdrop.style.visibility = heroHidden;
    this.fingersFrontWrap.style.visibility = heroHidden;
    const wordOpacity = (1 - wordFade).toFixed(3);
    const wordTransform =
      wordFade > 0.001 ? `translate3d(0, ${(-wordFade * 34).toFixed(1)}px, 0)` : '';
    this.wordmarkWrap.style.opacity = wordOpacity;
    this.wordmarkWrap.style.transform = wordTransform;
    this.heroCredit.style.visibility = wordFade >= 0.995 ? 'hidden' : 'visible';
    this.heroCredit.style.pointerEvents = wordFade > 0.35 ? 'none' : 'auto';
    this.heroCredit.style.opacity = wordOpacity;
    this.heroCredit.style.transform = wordTransform;
    const charOpacity = (1 - charFade).toFixed(3);
    const charScale = (1 - charFade * 0.035).toFixed(4);
    const charTransform =
      charFade > 0.001
        ? `translate3d(0, ${(charFade * 42).toFixed(1)}px, 0) scale(${charScale})`
        : '';
    this.characterWrap.style.opacity = charOpacity;
    this.characterWrap.style.transform = charTransform;
    this.fingersFrontWrap.style.opacity = charOpacity;
    this.fingersFrontWrap.style.transform = charTransform;

    // 3. Section 2 Monumental Typography ("28th  WIZARD" top-left, "KING" bottom-right)
    //    Sits at z-index: 1 behind the WebGL2 orbiting pages for editorial 3D depth
    const orbitTypoIn = smootherstepRange(state.progress, [0.54, 0.88]);
    const orbitTypoOut = smootherstepRange(state.over, [0.0, 0.3]);
    const orbitTypoAlpha = orbitTypoIn * (1 - orbitTypoOut);
    if (orbitTypoAlpha <= 0.002) {
      this.orbitBackdrop.style.visibility = 'hidden';
      this.orbitTypoTop.style.opacity = '0';
      this.orbitTypoBottom.style.opacity = '0';
    } else {
      this.orbitBackdrop.style.visibility = 'visible';
      const topY = (1 - orbitTypoIn) * -32 - orbitTypoOut * 28;
      const botY = (1 - orbitTypoIn) * 32 + orbitTypoOut * 28;
      const alphaStr = orbitTypoAlpha.toFixed(3);
      this.orbitTypoTop.style.opacity = alphaStr;
      this.orbitTypoTop.style.transform = `translate3d(0, ${topY.toFixed(1)}px, 0)`;
      this.orbitTypoBottom.style.opacity = alphaStr;
      this.orbitTypoBottom.style.transform = `translate3d(0, ${botY.toFixed(1)}px, 0)`;
    }

    // 3B. Section 3 Sequential Storyline Caption (Cards 1..6 ending on "...ME.", strictly hidden before Section 4)
    if (this.editorialCaption) {
      const sec3Enter = smootherstepRange(state.over, [0.82, 0.99]);
      // Fade completely out before Section 4 forehead sequence takes over (zero text in forehead scene!)
      const sec3Exit = 1 - smootherstepRange(state.touchFade, [0.0, 0.28]);
      const sec3Window = sec3Enter * sec3Exit * (1 - footerFade);

      if (sec3Window <= 0.004) {
        this.editorialCaption.style.visibility = 'hidden';
        this.editorialCaption.style.opacity = '0';
      } else {
        const seqT = clamp(state.editorial / 0.86, 0, 1);
        const stepPos = seqT * 5.0; // [0..5] across the 6 sequential story cards

        // Match each card's focused dwell [idx..idx+0.26] with silky fade out/in across card swoops
        let activeIdx = 0;
        let beatAlpha = 0;
        let beatSlideY = 0;

        if (stepPos >= 4.55) {
          activeIdx = 5; // Card 6 ("...ME.") holds cleanly through [0.86..1.0]
          beatAlpha = smootherstepRange(stepPos, [4.62, 4.92]);
          beatSlideY = (1 - beatAlpha) * 10;
        } else {
          const idx = Math.floor(stepPos);
          const frac = stepPos - idx;
          if (frac <= 0.52) {
            activeIdx = idx;
            const fadeOut = 1 - smootherstepRange(frac, [0.28, 0.50]);
            beatAlpha = fadeOut;
            beatSlideY = -(1 - fadeOut) * 8;
          } else {
            activeIdx = Math.min(5, idx + 1);
            const fadeIn = smootherstepRange(frac, [0.68, 0.94]);
            beatAlpha = fadeIn;
            beatSlideY = (1 - fadeIn) * 10;
          }
        }

        const totalAlpha = sec3Window * beatAlpha;
        if (totalAlpha <= 0.004) {
          this.editorialCaption.style.visibility = 'hidden';
          this.editorialCaption.style.opacity = '0';
        } else {
          if (activeIdx !== this.currentEditorialIdx) {
            this.currentEditorialIdx = activeIdx;
            if (this.editorialBodyEl) {
              this.editorialBodyEl.textContent = EDITORIAL_SUBTITLES[activeIdx];
            }
          }
          const exitDriftY = (1 - sec3Exit) * -10 + (1 - sec3Enter) * 12;
          this.editorialCaption.style.visibility = 'visible';
          this.editorialCaption.style.opacity = totalAlpha.toFixed(3);
          this.editorialCaption.style.transform = `translate3d(-50%, ${(beatSlideY + exitDriftY).toFixed(1)}px, 0)`;
        }
      }
    }

    // 4. Section 5 — ZOGRATIS Dark Stage (edge-to-edge white Playfair serif + Lucius + foreground hand)
    //    Activates cleanly underneath the solid black ink peak (inkProgress >= 0.54) and blooms out of the ink
    const zogActive = state.inkProgress >= 0.54 && footerFade < 0.995;
    this.zogratisSec.classList.toggle('is-on', zogActive);
    if (!zogActive) {
      this.zogratisBackdrop.style.visibility = 'hidden';
      this.zogratisBackdrop.style.opacity = '0';
      this.zogratisHandFront.style.visibility = 'hidden';
      this.zogratisHandFront.style.opacity = '0';
    } else {
      const rev = smootherstepRange(state.zogratisReveal, [0, 1]);
      const stageAlpha = (1 - footerFade).toFixed(3);
      this.zogratisBackdrop.style.visibility = 'visible';
      this.zogratisBackdrop.style.opacity = stageAlpha;
      this.zogratisHandFront.style.visibility = 'visible';
      this.zogratisHandFront.style.opacity = stageAlpha;

      // Subtle commanding entrance settle as the center ink parts over Lucius & ZOGRATIS
      const zWordY = (1 - rev) * -22;
      const zWordOpacity = (0.35 + 0.65 * rev).toFixed(3);
      const zWordTransform = rev < 0.999 ? `translate3d(0, ${zWordY.toFixed(1)}px, 0)` : '';
      this.zogratisWordmarkWrap.style.opacity = zWordOpacity;
      this.zogratisWordmarkWrap.style.transform = zWordTransform;
      if (this.zogratisSubtitle) {
        this.zogratisSubtitle.style.opacity = zWordOpacity;
        this.zogratisSubtitle.style.transform = zWordTransform;
      }

      const zCharScale = 1 + (1 - rev) * 0.032;
      const zCharTransform =
        rev < 0.999 ? `scale(${zCharScale.toFixed(4)})` : '';
      this.zogratisCharWrap.style.transform = zCharTransform;
      this.zogratisHandFrontInner.style.transform = zCharTransform;
    }
  }
}
