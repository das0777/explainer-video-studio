#!/usr/bin/env node
/**
 * Generative ambient pad + sub bass + chime, written straight to a 16-bit
 * stereo WAV. No npm dependencies (Node's buffer API is enough for a WAV).
 *
 * Reads config from project.json (`music.chords`, `music.chordDur`) and
 * chime trigger times from timings.json (one chime per scene start), so a
 * project never needs music CLI flags — only its own two JSON files.
 *
 * Usage: node engine/music.js <project_dir> <out.wav>
 *
 * Phase for every oscillator is computed directly from absolute time
 * (freq * t), never accumulated frame-to-frame — accumulated phase is what
 * caused notes to double up across chord crossfades in the original build.
 */
const fs = require('fs');
const path = require('path');

const SR = 44100;

const SEMITONE = { C:0, 'C#':1, Db:1, D:2, 'D#':3, Eb:3, E:4, F:5, 'F#':6, Gb:6,
                    G:7, 'G#':8, Ab:8, A:9, 'A#':10, Bb:10, B:11 };
const MAJOR = [0, 4, 7];
const MINOR = [0, 3, 7];

function parseChord(name) {
  const m = name.match(/^([A-G][#b]?)(m)?$/);
  if (!m) throw new Error(`bad chord name "${name}"`);
  const root = SEMITONE[m[1]];
  const intervals = m[2] === 'm' ? MINOR : MAJOR;
  return { root, intervals };
}

function noteFreq(semitoneFromC, octaveShift = 0) {
  // C4 = 261.63 Hz
  return 261.63 * Math.pow(2, semitoneFromC / 12) * Math.pow(2, octaveShift);
}

function raisedCosine(x) {
  // 0..1 -> 0..1 smooth fade, used at chord-segment edges to avoid clicks
  return 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, x)));
}

function synth(durationSec, chords, chordDur, chimeMarks) {
  const n = Math.ceil(durationSec * SR);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const fadeSec = 0.4;

  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const chordIdx = Math.floor(t / chordDur) % chords.length;
    const { root, intervals } = parseChord(chords[chordIdx]);
    const tInChord = t - Math.floor(t / chordDur) * chordDur;
    const edge = Math.min(tInChord, chordDur - tInChord);
    const chordEnv = raisedCosine(edge / fadeSec);

    let pad = 0;
    for (const iv of intervals) {
      const f = noteFreq(root + iv, -1); // octave 3-ish pad
      pad += Math.sin(2 * Math.PI * f * t);
    }
    pad = (pad / intervals.length) * 0.22 * chordEnv;

    const subFreq = noteFreq(root, -2);
    const sub = Math.sin(2 * Math.PI * subFreq * t) * 0.14 * chordEnv;

    let chime = 0;
    for (const mark of chimeMarks) {
      const dt = t - mark;
      if (dt >= 0 && dt < 0.6) {
        const f = noteFreq(root + 12 + 4, 0);
        const env = Math.exp(-dt * 6.5);
        chime += Math.sin(2 * Math.PI * f * dt) * env * 0.12;
      }
    }

    const mono = pad + sub + chime;
    // Cheap pseudo-reverb: short delayed+attenuated copy, offset L/R for width
    const delaySamplesL = Math.round(0.17 * SR);
    const delaySamplesR = Math.round(0.21 * SR);
    const echoL = i >= delaySamplesL ? (left[i - delaySamplesL] || 0) * 0.22 : 0;
    const echoR = i >= delaySamplesR ? (right[i - delaySamplesR] || 0) * 0.22 : 0;

    left[i] = mono + echoL;
    right[i] = mono + echoR;
  }
  return { left, right };
}

function writeWav(outPath, left, right) {
  const n = left.length;
  const bytesPerSample = 2;
  const blockAlign = bytesPerSample * 2; // stereo
  const dataSize = n * blockAlign;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(2, 22); // channels
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * blockAlign, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  let offset = 44;
  // Find peak for soft normalisation to avoid clipping before ffmpeg loudnorm
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const scale = peak > 0.9 ? 0.9 / peak : 1;

  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(left[i] * scale * 32767))), offset);
    offset += 2;
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(right[i] * scale * 32767))), offset);
    offset += 2;
  }
  fs.writeFileSync(outPath, buf);
}

function main() {
  const [, , projectDir, outPath] = process.argv;
  if (!projectDir || !outPath) {
    console.error('usage: node engine/music.js <project_dir> <out.wav>');
    process.exit(1);
  }
  const project = JSON.parse(fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8'));
  const timings = JSON.parse(fs.readFileSync(path.join(projectDir, 'timings.json'), 'utf8'));

  const musicCfg = project.music || {};
  const chords = musicCfg.chords || ['C', 'Am', 'F', 'G'];
  const chordDur = musicCfg.chordDur || 4.8;
  const duration = timings.totalDuration + 1.5;
  const chimeMarks = timings.scenes.map(s => s.start);

  console.log(`[music] ${duration.toFixed(1)}s, chords=${chords.join('-')}, ${chimeMarks.length} chimes`);
  const { left, right } = synth(duration, chords, chordDur, chimeMarks);
  writeWav(outPath, left, right);
  console.log(`[music] wrote ${outPath}`);
}

main();
