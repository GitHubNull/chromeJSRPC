#!/usr/bin/env node
/**
 * Pure-code BGM synthesizer: writes a 44.1kHz 16-bit stereo WAV bed
 * (warm pad + sub pulse + pluck arp + soft noise air) with ducking under
 * the voiceover intervals taken from a timeline JSON.
 *
 * Usage: node audio/bgm.mjs --timeline tmp/promo/audio/timeline-landscape.json \
 *          --out tmp/promo/audio/bgm-landscape.wav
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const SR = 44100;
const BPM = 100;
const BEAT = 60 / BPM;
const BAR = BEAT * 4;

function parseArgs(argv) {
  const opts = { timeline: '', out: '' };
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === '--timeline') opts.timeline = argv[++i];
    else if (argv[i] === '--out') opts.out = argv[++i];
    else throw new Error(`unknown arg ${argv[i]}`);
  }
  if (!opts.timeline || !opts.out) throw new Error('usage: bgm.mjs --timeline <json> --out <wav>');
  return opts;
}

const CHORDS = [
  { root: 45, notes: [57, 60, 64, 67, 71] }, // Am9
  { root: 41, notes: [53, 57, 60, 64, 67] }, // Fmaj9
  { root: 48, notes: [55, 59, 64, 67, 71] }, // Cmaj9
  { root: 43, notes: [55, 59, 62, 64, 69] }, // G6/9
];

const midiToHz = (m) => 440 * 2 ** ((m - 69) / 12);

function writeWav(path, left, right) {
  const n = left.length;
  const buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 4, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i += 1) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    buf.writeInt16LE(Math.round(l * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(r * 32767), 44 + i * 4 + 2);
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, buf);
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function makeDuckEnvelope(duration, lines) {
  const env = new Float32Array(Math.ceil(duration * SR));
  env.fill(1);
  const attack = 0.28;
  const release = 0.45;
  const duckLevel = 0.42;
  for (const line of lines) {
    const a = Math.max(0, line.start - attack);
    const b = Math.min(duration, line.end + release);
    for (let s = Math.floor(a * SR); s < Math.floor(b * SR) && s < env.length; s += 1) {
      const t = s / SR;
      let g;
      if (t < line.start) g = smoothstep(0, 1, 1 - (line.start - t) / attack);
      else if (t <= line.end) g = 1;
      else g = smoothstep(0, 1, 1 - (t - line.end) / release);
      env[s] = Math.min(env[s], 1 - (1 - duckLevel) * g);
    }
  }
  return env;
}

function render(duration, timeline) {
  const total = Math.ceil(duration * SR);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  const lines = timeline.cues || [];
  const duck = makeDuckEnvelope(duration, lines);

  const bars = Math.ceil(duration / BAR) + 1;
  let noiseState = 0;
  let noiseSeed = 1234567;
  const rand = () => {
    noiseSeed = (noiseSeed * 1103515245 + 12345) & 0x7fffffff;
    return (noiseSeed / 0x7fffffff) * 2 - 1;
  };

  for (let bar = 0; bar < bars; bar += 1) {
    const chord = CHORDS[Math.floor(bar / 2) % CHORDS.length];
    const barStart = bar * BAR;

    // Pad: detuned sine stacks with slow attack/release, stereo spread.
    const padVoices = [];
    chord.notes.forEach((note, idx) => {
      for (const detune of [-0.07, 0, 0.07]) {
        padVoices.push({
          hz: midiToHz(note + detune / 10),
          pan: ((idx % 3) - 1) * 0.55 + detune * 2,
          phase: (idx * 1.7 + detune * 9) % (Math.PI * 2),
          amp: 0.05,
        });
      }
    });

    // Sub bass: root pulses on beats 1 and 3 (plus soft offbeat).
    const bassHz = midiToHz(chord.root - 12);

    // Pluck arp pattern: 8th notes over chord tones.
    const arpSteps = [0, 2, 4, 2, 1, 3, 4, 3];

    // Noise air: one-pole low-passed shimmer.
    for (let s = Math.floor(barStart * SR); s < Math.floor((barStart + BAR) * SR) && s < total; s += 1) {
      const t = s / SR;
      const tBar = t - barStart;
      const barProgress = tBar / BAR;
      const padEnv =
        smoothstep(0, 0.7, tBar) * (1 - smoothstep(BAR - 0.9, BAR, tBar));
      let l = 0;
      let r = 0;
      for (const v of padVoices) {
        const w = Math.sin(2 * Math.PI * v.hz * t + v.phase);
        const w2 = Math.sin(2 * Math.PI * v.hz * 2 * t + v.phase * 0.7) * 0.18;
        const sample = (w + w2) * v.amp * padEnv * (0.85 + 0.15 * Math.sin(2 * Math.PI * 0.13 * t));
        l += sample * (1 - v.pan) * 0.5;
        r += sample * (1 + v.pan) * 0.5;
      }
      // Sub pulse: beat 0 and beat 2 with smooth cosine envelope.
      const beatPos = (tBar / BEAT) % 4;
      const pulseEnv = Math.max(0, Math.cos(((beatPos % 2) - 0.18) * Math.PI)) ** 2;
      const bass = (Math.sin(2 * Math.PI * bassHz * t) + 0.22 * Math.sin(4 * Math.PI * bassHz * t)) * 0.16 * pulseEnv;
      l += bass;
      r += bass;

      // Pluck arp: 8th notes, triangle with fast decay.
      const step = Math.floor(tBar / (BEAT / 2)) % 8;
      const stepT = (tBar % (BEAT / 2)) / (BEAT / 2);
      const pluckNote = chord.notes[arpSteps[step] % chord.notes.length] + 12;
      const pluckHz = midiToHz(pluckNote);
      const pluckEnv = Math.exp(-stepT * 5.5) * (1 - smoothstep(0.85, 1, stepT));
      const ph = (pluckHz * t) % 1;
      const tri = 4 * Math.abs(ph - 0.5) - 1;
      const pluck = tri * pluckEnv * 0.038;
      l += pluck * (step % 2 === 0 ? 0.7 : 0.45);
      r += pluck * (step % 2 === 0 ? 0.45 : 0.7);

      // Noise air: very quiet filtered hiss swelling mid-bar.
      noiseState += 0.045 * (rand() - noiseState);
      const air = noiseState * 0.05 * (0.4 + 0.6 * Math.sin(Math.PI * barProgress));
      l += air;
      r += air * 0.9;

      const gain = duck[s];
      left[s] += l * gain;
      right[s] += r * gain;
    }
  }

  // Global fade in/out + gentle soft clip.
  const fadeIn = 0.8;
  const fadeOut = 1.4;
  for (let s = 0; s < total; s += 1) {
    const t = s / SR;
    let g = 1;
    if (t < fadeIn) g *= smoothstep(0, 1, t / fadeIn);
    if (t > duration - fadeOut) g *= smoothstep(0, 1, (duration - t) / fadeOut);
    left[s] = Math.tanh(left[s] * g * 1.7) * 0.72;
    right[s] = Math.tanh(right[s] * g * 1.7) * 0.72;
  }
  return { left, right };
}

function main() {
  const opts = parseArgs(process.argv);
  const timeline = JSON.parse(readFileSync(opts.timeline, 'utf8'));
  const { left, right } = render(timeline.duration, timeline);
  writeWav(opts.out, left, right);
  console.log(`BGM_OK ${opts.out} duration=${timeline.duration.toFixed(2)}s`);
}

main();
