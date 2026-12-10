import 'dotenv/config';
import { ElevenLabsClient } from '@elevenlabs/elevenlabs-js';
import { access, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../public/audio');

const client = new ElevenLabsClient();

async function fileExists(p) {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Collects any Web ReadableStream or Node AsyncIterable audio response into a Buffer.
 */
async function streamToBuffer(audioStream) {
  const chunks = [];
  if (audioStream && typeof audioStream.getReader === 'function') {
    const reader = audioStream.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  }
  for await (const chunk of audioStream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function generateWithSfxFallback({ filename, prompt, durationSeconds, promptInfluence, loop }) {
  const outPath = path.join(OUT_DIR, filename);
  for (const modelId of ['eleven_text_to_sound_v3', 'eleven_text_to_sound_v2']) {
    try {
      console.log(`  -> Trying ${modelId} (${durationSeconds}s, loop=${loop})...`);
      const audio = await client.textToSoundEffects.convert(
        {
          text: prompt,
          modelId,
          durationSeconds,
          promptInfluence,
          loop,
          outputFormat: 'mp3_44100_128',
        },
        { timeoutInSeconds: 120, maxRetries: 2 }
      );
      const buf = await streamToBuffer(audio);
      await writeFile(outPath, buf);
      console.log(`  ✓ Saved ${filename} (${(buf.length / 1024).toFixed(1)} KB via ${modelId})`);
      return { filename, engine: modelId, bytes: buf.length };
    } catch (err) {
      console.warn(`  ! ${modelId} failed:`, err?.statusCode ?? '', err?.message ?? err, err?.cause?.message ?? '');
    }
  }
  throw new Error(`Failed to generate ${filename}`);
}

async function generateMusicTrack({ filename, prompt, musicLengthMs, sfxFallbackSeconds }) {
  const outPath = path.join(OUT_DIR, filename);
  if (await fileExists(outPath)) {
    console.log(`  • Skipping existing ${filename}`);
    return { filename, engine: 'cached', bytes: 0 };
  }
  try {
    console.log(`[ElevenLabs Music music_v2_5] Composing ${filename} (${musicLengthMs / 1000}s)...`);
    const audio = await client.music.compose(
      {
        prompt,
        musicLengthMs,
        modelId: 'music_v2_5',
        forceInstrumental: true,
      },
      { timeoutInSeconds: 120 }
    );
    const buf = await streamToBuffer(audio);
    await writeFile(outPath, buf);
    console.log(`  ✓ Saved ${filename} (${(buf.length / 1024).toFixed(1)} KB via music_v2_5)`);
    return { filename, engine: 'music_v2_5', bytes: buf.length };
  } catch (err) {
    const status = err?.statusCode ?? err?.status ?? '';
    console.warn(`  ! music.compose unavailable (${status || err?.message}); using ElevenLabs Sound Effects looping score...`);
    return generateWithSfxFallback({
      filename,
      prompt,
      durationSeconds: sfxFallbackSeconds,
      promptInfluence: 0.55,
      loop: true,
    });
  }
}

async function generateSfx({ filename, text, durationSeconds, promptInfluence = 0.7, loop = false }) {
  const outPath = path.join(OUT_DIR, filename);
  if (await fileExists(outPath)) {
    console.log(`  • Skipping existing ${filename}`);
    return { filename, engine: 'cached', bytes: 0 };
  }
  console.log(`[ElevenLabs SFX] Generating ${filename} (${durationSeconds}s)...`);
  return generateWithSfxFallback({
    filename,
    prompt: text,
    durationSeconds,
    promptInfluence,
    loop,
  });
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });

  // 1. Soft Medieval Royal Score (Sections 1, 2, 3 — Julius Novachrono)
  await generateMusicTrack({
    filename: 'score-medieval.mp3',
    prompt:
      'Soft, luminous medieval royal chamber instrumental music for a noble wizard king. Delicate Renaissance harp arpeggios, warm acoustic lute plucking, gentle legato cello warmth, and airy wooden flute notes in subtle stone hall acoustics. Slow contemplative 72 BPM in D Dorian, serene, timeless, warm, seamless ambient flow with no heavy drums or abrupt ending.',
    musicLengthMs: 42000,
    sfxFallbackSeconds: 22.0,
  });

  // 2. Ominous Dark Reveal Score (Section 4 Forehead Touch -> Ink Spread -> Section 5 ZOGRATIS)
  await generateMusicTrack({
    filename: 'score-ominous.mp3',
    prompt:
      'Dark, ominous, slow-burning gothic fantasy orchestral instrumental score evoking chilling betrayal and cosmic dread. Deep brooding sub-bass string drones, tense low cello tremolos, distant somber cathedral pipe organ chords, hollow echoing clock ticks in a vast void, and eerie ghostly wordless low choir pads. Slow 60 BPM in D Phrygian, sinister, grand, spine-chilling, seamless dark atmospheric loop.',
    musicLengthMs: 42000,
    sfxFallbackSeconds: 22.0,
  });

  // 3. Transition Paper Burst / Grimoire Unfurl Swoosh (Section 1 -> 2 & Section 2 -> 3)
  await generateSfx({
    filename: 'sfx-paper-swoosh.mp3',
    text: 'Dramatic rapid cascade of heavy antique parchment grimoire pages fanning and swirling through the air in a sweeping cinematic paper whoosh, crisp dry vellum flutter and airy resonance, clean studio foley recording',
    durationSeconds: 2.2,
    promptInfluence: 0.72,
  });

  // 4. Crisp Single Grimoire Page Turn (Section 3 card flashes & grimoire hover)
  await generateSfx({
    filename: 'sfx-page-flip.mp3',
    text: 'Single crisp heavy antique parchment manuscript page flipping swiftly with delicate dry paper rustle and soft air snap, close-mic clean studio foley sound',
    durationSeconds: 1.0,
    promptInfluence: 0.78,
  });

  // 5. Forehead Touch / Sumi-e Ink Ominous Pulse (Section 4 contact & ink reveal)
  await generateSfx({
    filename: 'sfx-forehead-omen.mp3',
    text: 'Chilling deep sub-bass time-freeze resonance boom paired with a hollow distant antique clock chime and dark rushing ethereal swell, supernatural dramatic cinematic reveal impact, clean studio mix',
    durationSeconds: 3.4,
    promptInfluence: 0.68,
  });

  console.log('\nAll NOVACHRONO ElevenLabs audio assets generated in public/audio/.');
}

main().catch((err) => {
  console.error('Audio generation failed:', err?.message || err);
  process.exit(1);
});
