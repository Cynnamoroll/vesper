import fs from 'node:fs/promises';

const SAMPLE_RATE = 48000;
const TWO_PI = Math.PI * 2;
const BPM = 120;
const BEAT_SEC = 60 / BPM; // 0.5s
const STEP_16 = BEAT_SEC / 4; // 0.125s

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

// Band-limited PolyBLEP correction to eliminate harsh saw/pulse aliasing
function polyBlep(t, dt) {
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1.0;
  }
  if (t > 1.0 - dt) {
    const x = (t - 1.0) / dt;
    return x * x + x + x + 1.0;
  }
  return 0.0;
}

function polySaw(phase, dt) {
  return 2.0 * phase - 1.0 - polyBlep(phase, dt);
}

function triWave(phase) {
  return 1.0 - 4.0 * Math.abs(Math.round(phase - 0.25) - (phase - 0.25));
}

// 2-pole resonant biquad filter (Audio EQ Cookbook)
class Biquad {
  constructor() {
    this.b0 = 1;
    this.b1 = 0;
    this.b2 = 0;
    this.a1 = 0;
    this.a2 = 0;
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }

  setLowpass(freq, q = 0.707) {
    const fc = clamp(freq, 25, SAMPLE_RATE * 0.44);
    const Q = clamp(q, 0.5, 8.0);
    const w0 = (TWO_PI * fc) / SAMPLE_RATE;
    const cosW = Math.cos(w0);
    const sinW = Math.sin(w0);
    const alpha = sinW / (2 * Q);
    const a0 = 1 + alpha;
    this.b0 = ((1 - cosW) * 0.5) / a0;
    this.b1 = (1 - cosW) / a0;
    this.b2 = this.b0;
    this.a1 = (-2 * cosW) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  setHighpass(freq, q = 0.707) {
    const fc = clamp(freq, 20, SAMPLE_RATE * 0.44);
    const Q = clamp(q, 0.5, 8.0);
    const w0 = (TWO_PI * fc) / SAMPLE_RATE;
    const cosW = Math.cos(w0);
    const sinW = Math.sin(w0);
    const alpha = sinW / (2 * Q);
    const a0 = 1 + alpha;
    this.b0 = ((1 + cosW) * 0.5) / a0;
    this.b1 = -(1 + cosW) / a0;
    this.b2 = this.b0;
    this.a1 = (-2 * cosW) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  setBandpass(freq, q = 1.2) {
    const fc = clamp(freq, 30, SAMPLE_RATE * 0.44);
    const Q = clamp(q, 0.5, 10.0);
    const w0 = (TWO_PI * fc) / SAMPLE_RATE;
    const cosW = Math.cos(w0);
    const sinW = Math.sin(w0);
    const alpha = sinW / (2 * Q);
    const a0 = 1 + alpha;
    this.b0 = alpha / a0;
    this.b1 = 0;
    this.b2 = -alpha / a0;
    this.a1 = (-2 * cosW) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  process(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

class PinkNoise {
  constructor(rng) {
    this.rng = rng;
    this.b0 = 0;
    this.b1 = 0;
    this.b2 = 0;
    this.b3 = 0;
    this.b4 = 0;
    this.b5 = 0;
    this.b6 = 0;
  }

  next() {
    const white = this.rng() * 2 - 1;
    this.b0 = 0.99886 * this.b0 + white * 0.0555179;
    this.b1 = 0.99332 * this.b1 + white * 0.0750759;
    this.b2 = 0.96900 * this.b2 + white * 0.1538520;
    this.b3 = 0.86650 * this.b3 + white * 0.3104856;
    this.b4 = 0.55000 * this.b4 + white * 0.5329522;
    this.b5 = -0.7616 * this.b5 - white * 0.0168980;
    const out = (this.b0 + this.b1 + this.b2 + this.b3 + this.b4 + this.b5 + this.b6 + white * 0.5362) * 0.11;
    this.b6 = white * 0.115926;
    return out;
  }
}

// Harmony schedule locked to 120 BPM bars & visual story arcs (Key: D minor)
// Dm9 -> Bbmaj7 -> Fmaj7 -> Csus4/C
const CHORDS = {
  Dm9: {
    bass: 38, // D2
    pad: [50, 57, 60, 64, 65], // D3 A3 C4 E4 F4
    arp: [62, 65, 69, 72, 76, 74, 69, 65], // D4 F4 A4 C5 E5 D5 A4 F4
    stab: [50, 57, 60, 64, 65, 69],
  },
  Bbmaj7: {
    bass: 34, // Bb1
    pad: [46, 53, 57, 62, 65], // Bb2 F3 A3 D4 F4
    arp: [58, 62, 65, 69, 74, 72, 69, 65], // Bb3 D4 F4 A4 D5 C5 A4 F4
    stab: [46, 53, 57, 62, 65, 69],
  },
  Fmaj7: {
    bass: 41, // F2
    pad: [48, 53, 57, 60, 64], // C3 F3 A3 C4 E4
    arp: [60, 65, 69, 72, 76, 72, 69, 65], // C4 F4 A4 C5 E5 C5 A4 F4
    stab: [53, 57, 60, 64, 69, 72],
  },
  Csus4: {
    bass: 36, // C2
    pad: [48, 55, 60, 65, 67], // C3 G3 C4 F4 G4
    arp: [60, 65, 67, 72, 74, 72, 67, 64], // C4 F4 G4 C5 D5 C5 G4 E4
    stab: [48, 55, 60, 64, 67, 72],
  },
};

const HARMONY_SEGMENTS = [
  { start: 0.0, end: 8.0, chord: CHORDS.Dm9 },
  { start: 8.0, end: 10.0, chord: CHORDS.Bbmaj7 },
  { start: 10.0, end: 12.0, chord: CHORDS.Fmaj7 },
  { start: 12.0, end: 14.0, chord: CHORDS.Csus4 },
  { start: 14.0, end: 15.0, chord: CHORDS.Bbmaj7 },
  { start: 15.0, end: 16.0, chord: CHORDS.Csus4 },
  { start: 16.0, end: 18.0, chord: CHORDS.Dm9 },
  { start: 18.0, end: 20.0, chord: CHORDS.Bbmaj7 },
  { start: 20.0, end: 22.0, chord: CHORDS.Fmaj7 },
  { start: 22.0, end: 24.0, chord: CHORDS.Csus4 },
  { start: 24.0, end: 26.0, chord: CHORDS.Dm9 },
  { start: 26.0, end: 28.0, chord: CHORDS.Bbmaj7 },
  { start: 28.0, end: 30.0, chord: CHORDS.Dm9 },
  { start: 30.0, end: 32.0, chord: CHORDS.Bbmaj7 },
  { start: 32.0, end: 34.0, chord: CHORDS.Fmaj7 },
  { start: 34.0, end: 36.0, chord: CHORDS.Csus4 },
  { start: 36.0, end: 38.0, chord: CHORDS.Dm9 },
  { start: 38.0, end: 40.0, chord: CHORDS.Bbmaj7 },
  { start: 40.0, end: 41.0, chord: CHORDS.Fmaj7 },
  { start: 41.0, end: 42.0, chord: CHORDS.Csus4 },
  { start: 42.0, end: 43.5, chord: CHORDS.Dm9 },
  { start: 43.5, end: 44.25, chord: CHORDS.Bbmaj7 },
  { start: 44.25, end: 45.0, chord: CHORDS.Csus4 },
  { start: 45.0, end: 60.0, chord: CHORDS.Dm9 },
];

function getChordAt(t) {
  for (let i = 0; i < HARMONY_SEGMENTS.length; i++) {
    const seg = HARMONY_SEGMENTS[i];
    if (t >= seg.start && t < seg.end) return seg.chord;
  }
  return CHORDS.Dm9;
}

function addStereoSample(L, R, idx, sample, pan = 0, gain = 1) {
  if (idx < 0 || idx >= L.length) return;
  const g = sample * gain;
  const angle = (clamp(pan, -1, 1) + 1) * (Math.PI * 0.25);
  L[idx] += g * Math.cos(angle);
  R[idx] += g * Math.sin(angle);
}

// Four-on-the-floor punchy electronic kick (130Hz -> 42Hz exponential sweep + soft transient click)
function renderKick(L, R, timeSec, gain = 0.82) {
  const startIdx = Math.round(timeSec * SAMPLE_RATE);
  const len = Math.round(0.32 * SAMPLE_RATE);
  let phase = 0;
  const clickLpf = new Biquad();
  clickLpf.setBandpass(2100, 1.4);

  for (let i = 0; i < len; i++) {
    const idx = startIdx + i;
    if (idx < 0 || idx >= L.length) continue;
    const t = i / SAMPLE_RATE;

    const freq = 42 + 92 * Math.exp(-t / 0.028);
    phase += (TWO_PI * freq) / SAMPLE_RATE;

    const attack = t < 0.0025 ? t / 0.0025 : 1.0;
    const bodyEnv = attack * Math.exp(-t / 0.105);
    const body = Math.sin(phase) * bodyEnv;

    const clickEnv = Math.exp(-t / 0.0045);
    const click = clickLpf.process(Math.sin(t * TWO_PI * 1900) * clickEnv) * 0.28;

    const out = Math.tanh((body + click) * 1.35) * gain;
    L[idx] += out;
    R[idx] += out;
  }
}

// Cinematic deep sub-boom for Cold Open (0.0s, 1.5s, 3.0s) and 24.0s Downbeat
function renderSubBoom(L, R, timeSec, gain = 0.72, dur = 1.15, fStart = 98, fEnd = 36.71) {
  const startIdx = Math.round(timeSec * SAMPLE_RATE);
  const len = Math.round(dur * SAMPLE_RATE);
  let phase = 0;
  let phase2 = 0;
  const lpf = new Biquad();
  lpf.setLowpass(160, 0.8);

  for (let i = 0; i < len; i++) {
    const idx = startIdx + i;
    if (idx < 0 || idx >= L.length) continue;
    const t = i / SAMPLE_RATE;
    const freq = fEnd + (fStart - fEnd) * Math.exp(-t / 0.055);
    phase += (TWO_PI * freq) / SAMPLE_RATE;
    phase2 += (TWO_PI * freq * 2.0) / SAMPLE_RATE;

    const atk = t < 0.006 ? t / 0.006 : 1.0;
    const env = atk * Math.exp(-t / (dur * 0.36));
    const sub = Math.sin(phase) * 0.85 + Math.sin(phase2) * 0.22 * Math.exp(-t / 0.16);
    const sig = Math.tanh(lpf.process(sub) * 1.4) * env * gain;
    L[idx] += sig;
    R[idx] += sig;
  }
}

// Crisp filtered closed / open hi-hat
function renderHat(L, R, timeSec, gain, isOpen, pan, rng) {
  const startIdx = Math.round(timeSec * SAMPLE_RATE);
  const dur = isOpen ? 0.24 : 0.055;
  const len = Math.round(dur * SAMPLE_RATE);
  const hpf = new Biquad();
  const bpf = new Biquad();
  hpf.setHighpass(isOpen ? 6800 : 8200, 0.85);
  bpf.setBandpass(isOpen ? 9800 : 11200, 1.1);

  for (let i = 0; i < len; i++) {
    const idx = startIdx + i;
    if (idx < 0 || idx >= L.length) continue;
    const t = i / SAMPLE_RATE;
    const noise = rng() * 2 - 1;
    const metal =
      Math.sin(TWO_PI * 5420 * t) * 0.16 +
      Math.sin(TWO_PI * 7890 * t) * 0.14 +
      Math.sin(TWO_PI * 10310 * t) * 0.12;
    const atk = t < 0.0018 ? t / 0.0018 : 1.0;
    const decayTau = isOpen ? 0.085 : 0.015;
    const env = atk * Math.exp(-t / decayTau);
    const sig = (hpf.process(noise) * 0.65 + bpf.process(noise + metal) * 0.35) * env;
    addStereoSample(L, R, idx, sig, pan, gain);
  }
}

// Warm muted stereo clap/snap on beats 2 & 4
function renderClap(L, R, timeSec, gain, rng) {
  const startIdx = Math.round(timeSec * SAMPLE_RATE);
  const len = Math.round(0.22 * SAMPLE_RATE);
  const bpfL = new Biquad();
  const bpfR = new Biquad();
  bpfL.setBandpass(1350, 1.15);
  bpfR.setBandpass(1520, 1.15);

  for (let i = 0; i < len; i++) {
    const idx = startIdx + i;
    if (idx < 0 || idx >= L.length) continue;
    const t = i / SAMPLE_RATE;
    // Multi-burst clap transient + warm air tail
    const b1 = t < 0.011 ? Math.exp(-t / 0.004) : 0;
    const b2 = t >= 0.011 && t < 0.022 ? Math.exp(-(t - 0.011) / 0.004) : 0;
    const b3 = t >= 0.022 ? Math.exp(-(t - 0.022) / 0.042) : 0;
    const env = b1 * 0.65 + b2 * 0.78 + b3;
    const nL = rng() * 2 - 1;
    const nR = rng() * 2 - 1;
    L[idx] += bpfL.process(nL) * env * gain;
    R[idx] += bpfR.process(nR) * env * gain;
  }
}

// Filtered pink/white noise riser sweeping cleanly into downbeats
function renderNoiseRiser(L, R, startSec, endSec, gain, fStart, fEnd, rng) {
  const startIdx = Math.round(startSec * SAMPLE_RATE);
  const endIdx = Math.round(endSec * SAMPLE_RATE);
  const len = Math.max(1, endIdx - startIdx);
  const pinkL = new PinkNoise(rng);
  const pinkR = new PinkNoise(rng);
  const bpfL = new Biquad();
  const bpfR = new Biquad();
  const lpfL = new Biquad();
  const lpfR = new Biquad();

  for (let i = 0; i < len; i++) {
    const idx = startIdx + i;
    if (idx < 0 || idx >= L.length) continue;
    const p = i / len;
    if ((i & 31) === 0) {
      const fc = fStart * Math.pow(fEnd / fStart, p * p);
      const q = lerp(1.1, 2.8, p);
      bpfL.setBandpass(fc * 0.96, q);
      bpfR.setBandpass(fc * 1.04, q);
      lpfL.setLowpass(fc * 1.5, 0.8);
      lpfR.setLowpass(fc * 1.5, 0.8);
    }
    const env = Math.pow(p, 1.85) * (p > 0.96 ? (1 - p) / 0.04 : 1.0);
    const nL = pinkL.next() * 0.8 + (rng() * 2 - 1) * 0.15;
    const nR = pinkR.next() * 0.8 + (rng() * 2 - 1) * 0.15;
    L[idx] += (bpfL.process(nL) * 0.65 + lpfL.process(nL) * 0.35) * env * gain;
    R[idx] += (bpfR.process(nR) * 0.65 + lpfR.process(nR) * 0.35) * env * gain;
  }
}

// Clean stereo submit / transition whoosh
function renderWhoosh(L, R, startSec, durSec, gain, fLow, fHigh, rng) {
  const startIdx = Math.round(startSec * SAMPLE_RATE);
  const len = Math.round(durSec * SAMPLE_RATE);
  const pinkL = new PinkNoise(rng);
  const pinkR = new PinkNoise(rng);
  const bpfL = new Biquad();
  const bpfR = new Biquad();

  for (let i = 0; i < len; i++) {
    const idx = startIdx + i;
    if (idx < 0 || idx >= L.length) continue;
    const p = i / len;
    const arc = Math.sin(p * Math.PI);
    if ((i & 31) === 0) {
      const fc = lerp(fLow, fHigh, arc);
      bpfL.setBandpass(fc * 0.94, 1.5);
      bpfR.setBandpass(fc * 1.06, 1.5);
    }
    const pan = lerp(-0.45, 0.45, p);
    const sigL = bpfL.process(pinkL.next()) * arc * gain;
    const sigR = bpfR.process(pinkR.next()) * arc * gain;
    L[idx] += sigL * (1 - pan * 0.3);
    R[idx] += sigR * (1 + pan * 0.3);
  }
}

// Tactile soft mechanical keystroke tick (short damped top-click + warm switch body)
function renderKeystroke(L, R, timeSec, gain, pitchMul, pan, rng) {
  const startIdx = Math.round(timeSec * SAMPLE_RATE);
  const len = Math.round(0.032 * SAMPLE_RATE);
  const bpf = new Biquad();
  bpf.setBandpass(2350 * pitchMul, 2.2);

  for (let i = 0; i < len; i++) {
    const idx = startIdx + i;
    if (idx < 0 || idx >= L.length) continue;
    const t = i / SAMPLE_RATE;
    const click = bpf.process((rng() * 2 - 1) * Math.exp(-t / 0.0022)) * 1.6;
    const thock = Math.sin(TWO_PI * (240 * pitchMul) * t) * Math.exp(-t / 0.006) * 0.38;
    addStereoSample(L, R, idx, click + thock, pan, gain);
  }
}

// Subtle, clean, muted tactile mechanical tap (ultra-short low-passed noise transient, zero tonal chime)
function renderTactileTap(L, R, timeSec, gain = 0.12, pan = 0, rng) {
  const startIdx = Math.round(timeSec * SAMPLE_RATE);
  const len = Math.round(0.013 * SAMPLE_RATE);
  const lpf = new Biquad();
  lpf.setLowpass(1050, 0.75);

  for (let i = 0; i < len; i++) {
    const idx = startIdx + i;
    if (idx < 0 || idx >= L.length) continue;
    const t = i / SAMPLE_RATE;
    const atk = t < 0.0008 ? t / 0.0008 : 1.0;
    const env = atk * Math.exp(-t / 0.0028);
    const sig = lpf.process(rng() * 2 - 1) * env;
    addStereoSample(L, R, idx, sig, pan, gain);
  }
}

// Rhythmic warm filtered chord stab synced to @vesper/* pills (37.0s, 38.0s, 39.0s, 40.0s)
function renderPillStab(L, R, timeSec, midiNotes, gain = 0.28, pan = 0) {
  const startIdx = Math.round(timeSec * SAMPLE_RATE);
  const dur = 0.42;
  const len = Math.round(dur * SAMPLE_RATE);
  const lpfL = new Biquad();
  const lpfR = new Biquad();

  const voices = [];
  for (let v = 0; v < midiNotes.length; v++) {
    const f = midiToHz(midiNotes[v]);
    voices.push({ f: f * 0.9965, ph: v * 0.17, pan: -0.35 + (v / midiNotes.length) * 0.7 });
    voices.push({ f: f * 1.0035, ph: v * 0.31 + 0.5, pan: 0.35 - (v / midiNotes.length) * 0.7 });
  }

  for (let i = 0; i < len; i++) {
    const idx = startIdx + i;
    if (idx < 0 || idx >= L.length) continue;
    const t = i / SAMPLE_RATE;
    if ((i & 15) === 0) {
      const fc = 420 + 3200 * Math.exp(-t / 0.075);
      lpfL.setLowpass(fc, 1.5);
      lpfR.setLowpass(fc * 1.04, 1.5);
    }
    const atk = t < 0.004 ? t / 0.004 : 1.0;
    const env = atk * Math.exp(-t / 0.12);

    let sumL = 0;
    let sumR = 0;
    for (let v = 0; v < voices.length; v++) {
      const vc = voices[v];
      const dt = vc.f / SAMPLE_RATE;
      vc.ph = (vc.ph + dt) % 1.0;
      const osc = polySaw(vc.ph, dt);
      const a = (clamp(vc.pan + pan * 0.3, -1, 1) + 1) * (Math.PI * 0.25);
      sumL += osc * Math.cos(a);
      sumR += osc * Math.sin(a);
    }
    const norm = (gain * env) / Math.sqrt(voices.length);
    L[idx] += lpfL.process(sumL) * norm;
    R[idx] += lpfR.process(sumR) * norm;
  }
}

// Dotted-8th stereo ping-pong delay with warm LPF in the feedback path
function applyPingPongDelay(srcL, srcR, dstL, dstR, delaySec = 0.375, feedback = 0.36, wet = 0.42, cutoffHz = 2100) {
  const delaySamples = Math.round(delaySec * SAMPLE_RATE);
  const bufL = new Float32Array(delaySamples);
  const bufR = new Float32Array(delaySamples);
  const lpfL = new Biquad();
  const lpfR = new Biquad();
  lpfL.setLowpass(cutoffHz, 0.75);
  lpfR.setLowpass(cutoffHz, 0.75);

  let wp = 0;
  const n = srcL.length;
  for (let i = 0; i < n; i++) {
    const dL = bufL[wp];
    const dR = bufR[wp];
    const fL = lpfL.process(dL);
    const fR = lpfR.process(dR);

    dstL[i] += srcL[i] + fL * wet;
    dstR[i] += srcR[i] + fR * wet;

    // Cross-feed L -> R -> L for lush stereo ping-pong width
    bufL[wp] = srcL[i] * 0.75 + srcR[i] * 0.25 + fR * feedback;
    bufR[wp] = srcR[i] * 0.75 + srcL[i] * 0.25 + fL * feedback;

    wp++;
    if (wp >= delaySamples) wp = 0;
  }
}

function encodeStereoWav16(L, R, sampleRate) {
  const numSamples = L.length;
  const numChannels = 2;
  const bitsPerSample = 16;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numSamples * blockAlign;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(byteRate, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const sL = Math.max(-1, Math.min(1, L[i]));
    const sR = Math.max(-1, Math.min(1, R[i]));
    buf.writeInt16LE(Math.round(sL * 32767), offset);
    buf.writeInt16LE(Math.round(sR * 32767), offset + 2);
    offset += 4;
  }
  return buf;
}

export async function generateSoundtrack(outputWavPath, durationSeconds = 48.0) {
  const totalSamples = Math.round(durationSeconds * SAMPLE_RATE);
  const rng = mulberry32(20261226);

  // Separate mixing stems
  const kickL = new Float32Array(totalSamples);
  const kickR = new Float32Array(totalSamples);
  const duckL = new Float32Array(totalSamples); // bass + pad + shimmer (sidechained)
  const duckR = new Float32Array(totalSamples);
  const arpDryL = new Float32Array(totalSamples); // arp + stabs -> ping-pong delay -> sidechain
  const arpDryR = new Float32Array(totalSamples);
  const percL = new Float32Array(totalSamples);
  const percR = new Float32Array(totalSamples);
  const sfxDryL = new Float32Array(totalSamples);
  const sfxDryR = new Float32Array(totalSamples);

  // ---------------------------------------------------------------------------
  // 1. Kick Schedule + Smooth Sidechain Envelope
  // ---------------------------------------------------------------------------
  const kickTimes = [];
  for (let t = 6.0; t < Math.min(durationSeconds, 45.0); t += BEAT_SEC) {
    // Brief pre-drop breath before 16.0s and tension kick-hold 22.5s - 24.0s
    if (t >= 15.49 && t < 15.99) continue;
    if (t >= 22.49 && t < 23.99) continue;
    kickTimes.push(t);
  }

  for (const kt of kickTimes) {
    const punchGain = Math.abs(kt - 24.0) < 0.01 ? 0.95 : 0.84;
    renderKick(kickL, kickR, kt, punchGain);
  }

  // Build smooth sample-accurate sidechain ducking gain curve
  const sidechain = new Float32Array(totalSamples);
  sidechain.fill(1.0);
  for (const kt of kickTimes) {
    const startIdx = Math.round(kt * SAMPLE_RATE);
    const duckLen = Math.round(0.32 * SAMPLE_RATE);
    for (let i = 0; i < duckLen; i++) {
      const idx = startIdx + i;
      if (idx < 0 || idx >= totalSamples) continue;
      const dt = i / SAMPLE_RATE;
      const atk = dt < 0.005 ? dt / 0.005 : 1.0;
      const release = Math.exp(-dt / 0.115);
      const duck = 1.0 - 0.56 * atk * release;
      if (duck < sidechain[idx]) sidechain[idx] = duck;
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Warm Stereo Pad + Soaring Beat 3 Shimmer (4.5s -> 48.0s)
  // ---------------------------------------------------------------------------
  {
    const padVoices = [];
    for (let v = 0; v < 5; v++) {
      const pan = lerp(-0.68, 0.68, v / 4);
      padVoices.push({
        phA: rng(),
        phB: rng(),
        phTri: rng(),
        freq: midiToHz(CHORDS.Dm9.pad[v]),
        pan,
      });
    }

    const shimmerPh = [rng(), rng(), rng()];
    const shimmerNotes = [74, 81, 88]; // D5, A5, E6
    const shimmerBpfL = new Biquad();
    const shimmerBpfR = new Biquad();
    shimmerBpfL.setBandpass(1850, 1.3);
    shimmerBpfR.setBandpass(2150, 1.3);

    const padLpfL = new Biquad();
    const padLpfR = new Biquad();

    for (let i = 0; i < totalSamples; i++) {
      const t = i / SAMPLE_RATE;
      if (t < 4.45) continue;

      const chord = getChordAt(t);

      // Update resonant LPF cutoff smoothly every 32 samples
      if ((i & 31) === 0) {
        let cutoff = 720;
        let q = 1.15;
        if (t < 6.0) {
          cutoff = lerp(520, 1050, (t - 4.45) / 1.55);
        } else if (t < 16.0) {
          cutoff = 980 + Math.sin(t * 0.7) * 180;
          if (t >= 14.5) cutoff = lerp(1050, 2200, (t - 14.5) / 1.5);
        } else if (t < 22.5) {
          cutoff = 1380 + Math.sin(t * 0.9) * 260;
        } else if (t < 24.0) {
          // Tension filter sweep into 24.0s Approve Once downbeat
          const p = (t - 22.5) / 1.5;
          cutoff = lerp(1400, 3200, p * p);
          q = lerp(1.2, 2.9, p);
        } else if (t < 28.0) {
          cutoff = lerp(2400, 1650, (t - 24.0) / 4.0);
          q = 1.35;
        } else if (t < 36.0) {
          cutoff = 1850 + Math.sin(t * 0.8) * 320;
        } else if (t < 42.0) {
          cutoff = 2350 + Math.sin(t * 1.1) * 350;
          q = 1.45;
        } else if (t < 45.0) {
          cutoff = lerp(1750, 1150, (t - 42.0) / 3.0);
        } else {
          // Lush Dm9 pad swell & warm fade
          const p = clamp((t - 45.0) / 2.8, 0, 1);
          cutoff = lerp(1650, 520, p * p);
          q = 1.1;
        }
        padLpfL.setLowpass(cutoff * 0.97, q);
        padLpfR.setLowpass(cutoff * 1.03, q);
      }

      // Smooth portamento between chord voicings
      let sL = 0;
      let sR = 0;
      for (let v = 0; v < 5; v++) {
        const vc = padVoices[v];
        const targetHz = midiToHz(chord.pad[v]);
        vc.freq += (targetHz - vc.freq) * 0.0009;

        const dtA = (vc.freq * 0.996) / SAMPLE_RATE;
        const dtB = (vc.freq * 1.004) / SAMPLE_RATE;
        const dtT = (vc.freq * 0.5) / SAMPLE_RATE;

        vc.phA = (vc.phA + dtA) % 1.0;
        vc.phB = (vc.phB + dtB) % 1.0;
        vc.phTri = (vc.phTri + dtT) % 1.0;

        const osc = (polySaw(vc.phA, dtA) + polySaw(vc.phB, dtB)) * 0.36 + triWave(vc.phTri) * 0.24;
        const angle = (vc.pan + 1) * (Math.PI * 0.25);
        sL += osc * Math.cos(angle);
        sR += osc * Math.sin(angle);
      }

      let padAmp = 0.20;
      if (t < 4.75) padAmp *= (t - 4.45) / 0.30;
      if (t >= 24.0 && t < 28.0) padAmp = 0.24;
      if (t >= 36.0 && t < 42.0) padAmp = 0.23;
      if (t >= 45.0) {
        const swell = Math.sin(clamp((t - 45.0) / 2.7, 0, 1) * Math.PI);
        padAmp = lerp(0.24, 0.34, swell);
      }

      duckL[i] += padLpfL.process(sL) * padAmp;
      duckR[i] += padLpfR.process(sR) * padAmp;

      // Soaring airy synth shimmer over Beat 3 Trace waterfall (28.0s - 36.0s) & Hero Lockup (45.0s - 47.6s)
      let shimAmp = 0;
      if (t >= 28.0 && t < 36.0) {
        const fadeIn = clamp((t - 28.0) / 0.8, 0, 1);
        const fadeOut = clamp((36.0 - t) / 0.6, 0, 1);
        shimAmp = 0.095 * fadeIn * fadeOut;
      } else if (t >= 45.0 && t < 47.6) {
        const fadeIn = clamp((t - 45.0) / 0.45, 0, 1);
        const fadeOut = clamp((47.6 - t) / 1.1, 0, 1);
        shimAmp = 0.085 * fadeIn * fadeOut;
      }
      if (shimAmp > 0.0001) {
        let sh = 0;
        for (let k = 0; k < 3; k++) {
          const vib = 1 + Math.sin(TWO_PI * (3.2 + k * 0.5) * t) * 0.003;
          const dt = (midiToHz(shimmerNotes[k]) * vib) / SAMPLE_RATE;
          shimmerPh[k] = (shimmerPh[k] + dt) % 1.0;
          sh += triWave(shimmerPh[k]) * (0.45 - k * 0.08);
        }
        const panMod = Math.sin(t * 1.4) * 0.45;
        duckL[i] += shimmerBpfL.process(sh) * shimAmp * (1 - panMod * 0.35);
        duckR[i] += shimmerBpfR.process(sh) * shimAmp * (1 + panMod * 0.35);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Cold Open Sub-Pulse + Rolling Filtered Analog Bassline (0.0s -> 48.0s)
  // ---------------------------------------------------------------------------
  {
    let phSub = 0;
    let phSawA = 0;
    let phSawB = 0;
    let currentHz = midiToHz(38);
    const bassLpf = new Biquad();

    // Rolling 16th-note groove pattern (velocity & octave)
    const bassPat = [
      { vel: 0.95, oct: 0 },
      { vel: 0.0, oct: 0 },
      { vel: 0.68, oct: 0 },
      { vel: 0.78, oct: 12 },
      { vel: 0.92, oct: 0 },
      { vel: 0.0, oct: 0 },
      { vel: 0.74, oct: 0 },
      { vel: 0.62, oct: 0 },
    ];

    for (let i = 0; i < totalSamples; i++) {
      const t = i / SAMPLE_RATE;

      // Sparse Cold Open cinematic sub pulse (0.0s - 4.5s)
      if (t < 4.5) {
        const fSub = midiToHz(26); // D1 = 36.71 Hz
        phSub = (phSub + fSub / SAMPLE_RATE) % 1.0;
        const pulseMod = 0.55 + 0.45 * Math.sin(TWO_PI * (t / 1.5) - Math.PI * 0.5);
        const introFade = clamp(t / 0.15, 0, 1);
        const subSig = (Math.sin(TWO_PI * phSub) * 0.8 + Math.sin(TWO_PI * phSub * 2) * 0.18) * pulseMod * introFade * 0.28;
        duckL[i] += subSig;
        duckR[i] += subSig;
        continue;
      }

      // Finale deep warm D1 + D2 sub-bass resolve (45.0s - 48.0s)
      if (t >= 45.0) {
        const fSub = midiToHz(26);
        phSub = (phSub + fSub / SAMPLE_RATE) % 1.0;
        const p = clamp((t - 45.0) / 2.8, 0, 1);
        const env = (1 - p * p) * clamp((t - 45.0) / 0.08, 0, 1);
        const subSig = (Math.sin(TWO_PI * phSub) * 0.82 + Math.sin(TWO_PI * phSub * 2) * 0.24) * env * 0.34;
        duckL[i] += subSig;
        duckR[i] += subSig;
        continue;
      }

      const chord = getChordAt(t);
      const stepIdx = Math.floor((t - 4.5) / STEP_16);
      const stepLocal = (t - 4.5) - stepIdx * STEP_16;
      const cell = bassPat[((stepIdx % 8) + 8) % 8];

      // Tension filter hold during 22.5s - 24.0s
      const isTension = t >= 22.5 && t < 24.0;
      const targetMidi = chord.bass + (isTension ? 0 : cell.oct);
      const targetHz = midiToHz(targetMidi);
      currentHz += (targetHz - currentHz) * 0.008;

      const dtSub = currentHz / SAMPLE_RATE;
      const dtA = (currentHz * 0.997) / SAMPLE_RATE;
      const dtB = (currentHz * 1.003) / SAMPLE_RATE;

      phSub = (phSub + dtSub) % 1.0;
      phSawA = (phSawA + dtA) % 1.0;
      phSawB = (phSawB + dtB) % 1.0;

      let env;
      if (isTension) {
        env = 0.72 * lerp(0.85, 1.15, (t - 22.5) / 1.5);
      } else if (cell.vel <= 0.01) {
        env = 0.18 * Math.exp(-stepLocal / 0.05);
      } else {
        const atk = stepLocal < 0.004 ? stepLocal / 0.004 : 1.0;
        env = cell.vel * atk * Math.exp(-stepLocal / 0.095);
      }

      if ((i & 15) === 0) {
        let baseCut = 210;
        let envCut = 780;
        if (t >= 16.0 && t < 22.5) {
          baseCut = 250;
          envCut = 960;
        } else if (isTension) {
          const p = (t - 22.5) / 1.5;
          baseCut = lerp(240, 1400, p * p);
          envCut = 220;
        } else if (t >= 24.0 && t < 42.0) {
          baseCut = 270;
          envCut = 1120;
        }
        bassLpf.setLowpass(baseCut + envCut * env, isTension ? 2.4 : 1.55);
      }

      const sawBody = (polySaw(phSawA, dtA) + polySaw(phSawB, dtB)) * 0.5;
      const filteredSaw = bassLpf.process(sawBody);
      const cleanSub = Math.sin(TWO_PI * phSub) * 0.62;
      const bassOut = Math.tanh((filteredSaw * 0.75 + cleanSub) * 1.2) * env * 0.36;

      duckL[i] += bassOut;
      duckR[i] += bassOut;
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Stereo Ping-Pong Filtered Pluck Arpeggio (16.0s -> 42.0s)
  // ---------------------------------------------------------------------------
  {
    const arpStartStep = Math.round(16.0 / STEP_16);
    const arpEndStep = Math.round(42.0 / STEP_16);

    for (let step = arpStartStep; step < arpEndStep; step++) {
      const t = step * STEP_16;
      // Sparse breath on last 0.25s before 24.0s Approve Once explosion
      if (t >= 23.74 && t < 23.99) continue;

      const chord = getChordAt(t);
      const localStep = step - arpStartStep;
      const noteIdx = localStep % chord.arp.length;
      let midi = chord.arp[noteIdx];

      // Soaring octave lift on Beat 3 (28-36s) and Peak Beat 4 (36-42s)
      if (t >= 28.0 && t < 36.0 && (localStep % 4 === 2)) midi += 12;
      if (t >= 36.0 && t < 42.0 && (localStep % 2 === 1)) midi += 12;

      const freq = midiToHz(midi);
      const startIdx = Math.round(t * SAMPLE_RATE);
      const dur = 0.21;
      const len = Math.round(dur * SAMPLE_RATE);

      const lpf = new Biquad();
      let phA = 0;
      let phB = 0.33;

      // Accent groove
      const accent = localStep % 4 === 0 ? 1.0 : localStep % 2 === 0 ? 0.78 : 0.62;
      let secGain = 0.16;
      if (t >= 24.0 && t < 28.0) secGain = 0.19;
      if (t >= 28.0 && t < 36.0) secGain = 0.18;
      if (t >= 36.0 && t < 42.0) secGain = 0.22;
      if (t >= 22.5 && t < 24.0) secGain *= lerp(1.0, 1.35, (t - 22.5) / 1.5);

      const pan = Math.sin(localStep * 0.85) * 0.55;

      for (let i = 0; i < len; i++) {
        const idx = startIdx + i;
        if (idx < 0 || idx >= totalSamples) continue;
        const dtSec = i / SAMPLE_RATE;
        if ((i & 15) === 0) {
          const fc = 360 + (t >= 36.0 ? 3400 : 2500) * Math.exp(-dtSec / 0.048);
          lpf.setLowpass(fc, 1.6);
        }
        const dtA = (freq * 0.998) / SAMPLE_RATE;
        const dtB = (freq * 1.002) / SAMPLE_RATE;
        phA = (phA + dtA) % 1.0;
        phB = (phB + dtB) % 1.0;

        const atk = dtSec < 0.0025 ? dtSec / 0.0025 : 1.0;
        const env = atk * Math.exp(-dtSec / 0.072);
        const raw = polySaw(phA, dtA) * 0.55 + triWave(phB) * 0.45;
        const sig = lpf.process(raw) * env * accent;
        addStereoSample(arpDryL, arpDryR, idx, sig, pan, secGain);
      }
    }
  }

  // 4 Rhythmic Synth Stabs synced to @vesper/* pills slamming in at 37.0s, 38.0s, 39.0s, 40.0s
  const pillStabs = [
    { t: 37.0, chord: CHORDS.Dm9.stab, pan: -0.35 },
    { t: 38.0, chord: CHORDS.Bbmaj7.stab, pan: 0.35 },
    { t: 39.0, chord: CHORDS.Bbmaj7.stab.map((m) => m + 2), pan: -0.25 },
    { t: 40.0, chord: CHORDS.Fmaj7.stab, pan: 0.25 },
  ];
  for (const ps of pillStabs) {
    renderPillStab(arpDryL, arpDryR, ps.t, ps.chord, 0.26, ps.pan);
  }

  // ---------------------------------------------------------------------------
  // 5. Crisp Filtered Hi-Hats, Open Hats & Stereo Claps (6.0s -> 45.0s)
  // ---------------------------------------------------------------------------
  {
    const hatStart = Math.round(6.0 / STEP_16);
    const hatEnd = Math.round(45.0 / STEP_16);
    const hatVel = [0.22, 0.12, 0.52, 0.18];

    for (let step = hatStart; step < hatEnd; step++) {
      const t = step * STEP_16;
      // Clean drop-out in tension hold (22.5-24.0s) and pre-16s breath (15.5-16.0s)
      if (t >= 15.5 && t < 16.0) continue;
      if (t >= 22.5 && t < 24.0) continue;

      const sub = step % 4;
      const isOffbeat = sub === 2;
      const openMode = isOffbeat && t >= 28.0 && t < 42.0;

      let sectionScale = 0.22;
      if (t >= 16.0 && t < 28.0) sectionScale = 0.26;
      if (t >= 28.0 && t < 42.0) sectionScale = 0.29;
      if (t >= 42.0) sectionScale = 0.18;

      const pan = sub === 1 ? -0.28 : sub === 3 ? 0.28 : isOffbeat ? 0.15 : -0.1;
      renderHat(percL, percR, t, hatVel[sub] * sectionScale, openMode, pan, rng);
    }

    // Soft stereo claps on beats 2 & 4 (every 1.0s starting at 8.5s -> 44.5s)
    for (let t = 8.5; t < 44.6; t += 1.0) {
      if (t >= 15.4 && t < 16.0) continue;
      if (t >= 22.4 && t < 24.0) continue;
      const clapGain = t >= 16.0 && t < 42.0 ? 0.26 : 0.17;
      renderClap(percL, percR, t, clapGain, rng);
    }
  }

  // ---------------------------------------------------------------------------
  // 6. Cold Open Sub-Booms, Risers, Downbeat Explosion & Tactile UI SFX
  // ---------------------------------------------------------------------------
  // Cold open sub-booms (0.0s, 1.5s, 3.0s)
  renderSubBoom(kickL, kickR, 0.0, 0.72, 1.1, 96, 36.71);
  renderSubBoom(kickL, kickR, 1.5, 0.74, 1.1, 102, 36.71);
  renderSubBoom(kickL, kickR, 3.0, 0.78, 1.15, 108, 36.71);

  // Riser 3.0s -> 4.5s into "Introducing Vesper." drop
  renderNoiseRiser(sfxDryL, sfxDryR, 3.0, 4.5, 0.34, 240, 4400, rng);
  renderSubBoom(kickL, kickR, 4.5, 0.68, 0.9, 115, 36.71);

  // Beat 1: Soft tactile mechanical keystroke ticks synced to typing (9.4s - 12.4s)
  {
    const cmdLen = 41; // '/handoff-to-eve "Apply preview migration"'
    for (let c = 0; c < cmdLen; c++) {
      const frac = c / cmdLen;
      // Match the subtle burst cadence in scene.html
      const tKey = 9.4 + frac * 2.95;
      const pitch = 0.92 + rng() * 0.18;
      const vel = 0.16 + rng() * 0.08;
      const pan = lerp(-0.18, 0.18, rng());
      renderKeystroke(sfxDryL, sfxDryR, tKey, vel, pitch, pan, rng);
    }
  }

  // 13.8s Enter submit tactile tap + whoosh + riser into 16.0s
  renderTactileTap(sfxDryL, sfxDryR, 13.8, 0.13, 0.0, rng);
  renderWhoosh(sfxDryL, sfxDryR, 13.8, 0.42, 0.26, 380, 2600, rng);
  renderNoiseRiser(sfxDryL, sfxDryR, 14.5, 16.0, 0.30, 320, 4200, rng);

  // 19.5s: Subtle tactile tap on `# Slack ^`
  renderTactileTap(sfxDryL, sfxDryR, 19.5, 0.12, 0.18, rng);

  // 22.5s - 24.0s: Tension riser -> clean downbeat sub-boom at 24.0s (`Approve Once`)
  renderNoiseRiser(sfxDryL, sfxDryR, 22.5, 24.0, 0.36, 340, 5200, rng);
  renderSubBoom(kickL, kickR, 24.0, 0.88, 1.35, 128, 36.71);

  // 28.0s: Subtle tactile tap on `Inspect Trace 7 spans`
  renderTactileTap(sfxDryL, sfxDryR, 28.0, 0.12, 0.15, rng);

  // Subtle transition air whooshes into Beat 4 (36.0s) and Finale (42.0s)
  renderWhoosh(sfxDryL, sfxDryR, 35.72, 0.38, 0.18, 420, 2800, rng);
  renderWhoosh(sfxDryL, sfxDryR, 41.72, 0.38, 0.18, 380, 2400, rng);

  // Finale (42.0s - 45.0s): Subtle terminal keystrokes
  {
    const cmd1Len = 23; // 'npm run setup:self-host'
    for (let c = 0; c < cmd1Len; c++) {
      const tKey = 42.15 + (c / cmd1Len) * 0.74;
      renderKeystroke(sfxDryL, sfxDryR, tKey, 0.12 + rng() * 0.05, 0.96 + rng() * 0.12, -0.1, rng);
    }
    const cmd2Len = 10; // 'eve deploy'
    for (let c = 0; c < cmd2Len; c++) {
      const tKey = 43.05 + (c / cmd2Len) * 0.38;
      renderKeystroke(sfxDryL, sfxDryR, tKey, 0.12 + rng() * 0.05, 1.0 + rng() * 0.12, 0.1, rng);
    }
  }

  // ---------------------------------------------------------------------------
  // 7. Stereo Ping-Pong Delay on Arpeggio/Stabs -> Master Bus Mix
  // ---------------------------------------------------------------------------
  const arpWetL = new Float32Array(totalSamples);
  const arpWetR = new Float32Array(totalSamples);
  applyPingPongDelay(arpDryL, arpDryR, arpWetL, arpWetR, 0.375, 0.38, 0.45, 2200);

  const masterL = new Float32Array(totalSamples);
  const masterR = new Float32Array(totalSamples);

  // DC-blocker state (22 Hz)
  const dcR = 0.997;
  let dcPrevXL = 0;
  let dcPrevYL = 0;
  let dcPrevXR = 0;
  let dcPrevYR = 0;

  let peak = 1e-6;
  const fadeStart = Math.max(0, durationSeconds - 0.85);
  const fadeEnd = Math.max(fadeStart + 0.05, durationSeconds - 0.16);

  for (let i = 0; i < totalSamples; i++) {
    const t = i / SAMPLE_RATE;
    const sc = sidechain[i];

    let xL = kickL[i] + (duckL[i] + arpWetL[i]) * sc + percL[i] + sfxDryL[i];
    let xR = kickR[i] + (duckR[i] + arpWetR[i]) * sc + percR[i] + sfxDryR[i];

    // Gentle DC block
    const yL = xL - dcPrevXL + dcR * dcPrevYL;
    dcPrevXL = xL;
    dcPrevYL = yL;

    const yR = xR - dcPrevXR + dcR * dcPrevYR;
    dcPrevXR = xR;
    dcPrevYR = yR;

    // Warm soft-clipping bus saturation
    const drive = 1.15;
    const invTanhDrive = 1 / Math.tanh(drive);
    let outL = Math.tanh(yL * drive) * invTanhDrive;
    let outR = Math.tanh(yR * drive) * invTanhDrive;

    // Clean fade-out to silence at 47.8s - 48.0s
    if (t >= fadeStart) {
      const p = clamp((t - fadeStart) / (fadeEnd - fadeStart), 0, 1);
      const fade = Math.cos(p * Math.PI * 0.5);
      const gain = fade * fade;
      outL *= gain;
      outR *= gain;
    }

    masterL[i] = outL;
    masterR[i] = outR;

    const aL = Math.abs(outL);
    const aR = Math.abs(outR);
    if (aL > peak) peak = aL;
    if (aR > peak) peak = aR;
  }

  // Exact peak normalization to -1.5 dBFS (0.8414), zero clipping
  const targetPeak = Math.pow(10, -1.5 / 20);
  const normGain = targetPeak / peak;
  for (let i = 0; i < totalSamples; i++) {
    masterL[i] *= normGain;
    masterR[i] *= normGain;
  }

  const wavBuffer = encodeStereoWav16(masterL, masterR, SAMPLE_RATE);
  await fs.writeFile(outputWavPath, wavBuffer);
  return {
    outputWavPath,
    sampleRate: SAMPLE_RATE,
    channels: 2,
    durationSeconds,
    bytes: wavBuffer.length,
  };
}
