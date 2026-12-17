#!/usr/bin/env node
// Synthesises the in-game orchestral war theme (game/audio/war_overture.mp3).
// Pure JS DSP, no dependencies: additive "saw" strings/brass, formant choir,
// timpani, taiko, snare rolls, cymbal swells and a Freeverb-style hall.
// 96 BPM, D minor, 24 bars = 60 s seamless loop (reverb tail folded into bar 1).
//
// Usage: node tools/gen_war_music.js [output.wav]
const fs = require('fs');
const path = require('path');

const SR = 44100;
const BPM = 96;
const BEAT = 60 / BPM;
const BAR = BEAT * 4;
const BARS = 24;
const DURATION = BAR * BARS; // 60 s
const TAIL = 2.5;
const N = Math.round(DURATION * SR);
const M = Math.round((DURATION + TAIL) * SR);
const TAU = Math.PI * 2;

const dryL = new Float64Array(M);
const dryR = new Float64Array(M);
const wetL = new Float64Array(M);
const wetR = new Float64Array(M);

const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const panGains = (pan) => {
  const a = ((pan + 1) * Math.PI) / 4;
  return [Math.cos(a), Math.sin(a)];
};

function addBuffer(buf, startSec, pan, gain, send) {
  const start = Math.round(startSec * SR);
  const [gl, gr] = panGains(pan);
  for (let i = 0; i < buf.length; i++) {
    const j = start + i;
    if (j >= M) break;
    if (j < 0) continue;
    const v = buf[i] * gain;
    dryL[j] += v * gl;
    dryR[j] += v * gr;
    if (send > 0) {
      wetL[j] += v * send * gl;
      wetR[j] += v * send * gr;
    }
  }
}

// RBJ biquad, processed in place over a buffer.
function biquadCoefs(type, f, q) {
  const w0 = (TAU * f) / SR;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lp') {
    b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else if (type === 'hp') {
    b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else { // band-pass (constant peak gain)
    b0 = alpha; b1 = 0; b2 = -alpha;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

function shelfCoefs(type, f, gainDb) {
  const A = Math.pow(10, gainDb / 40);
  const w0 = (TAU * f) / SR;
  const cos = Math.cos(w0), sin = Math.sin(w0);
  const alpha = sin / 2 * Math.sqrt(2);
  const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
  let b0, b1, b2, a0, a1, a2;
  if (type === 'highshelf') {
    b0 = A * ((A + 1) + (A - 1) * cos + twoSqrtAAlpha);
    b1 = -2 * A * ((A - 1) + (A + 1) * cos);
    b2 = A * ((A + 1) + (A - 1) * cos - twoSqrtAAlpha);
    a0 = (A + 1) - (A - 1) * cos + twoSqrtAAlpha;
    a1 = 2 * ((A - 1) - (A + 1) * cos);
    a2 = (A + 1) - (A - 1) * cos - twoSqrtAAlpha;
  } else {
    b0 = A * ((A + 1) - (A - 1) * cos + twoSqrtAAlpha);
    b1 = 2 * A * ((A - 1) - (A + 1) * cos);
    b2 = A * ((A + 1) - (A - 1) * cos - twoSqrtAAlpha);
    a0 = (A + 1) + (A - 1) * cos + twoSqrtAAlpha;
    a1 = -2 * ((A - 1) + (A + 1) * cos);
    a2 = (A + 1) + (A - 1) * cos - twoSqrtAAlpha;
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

function applyFilter(buf, coefs) {
  const { b0, b1, b2, a1, a2 } = coefs;
  let s1 = 0, s2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    const y = b0 * x + s1;
    s1 = b1 * x - a1 * y + s2;
    s2 = b2 * x - a2 * y;
    buf[i] = y;
  }
  return buf;
}

// ---------------------------------------------------------------------------
// Pitched instruments
// ---------------------------------------------------------------------------
function synthNote(freq, dur, o) {
  const len = Math.max(1, Math.round(dur * SR));
  const out = new Float32Array(len);
  const K = Math.max(1, Math.min(o.harmonics || 10, Math.floor((SR * 0.42) / freq)));
  const att = Math.min(o.attack ?? 0.02, dur * 0.5);
  const rel = Math.min(o.release ?? 0.08, dur * 0.7);
  const base = freq * Math.pow(2, (o.detuneCents || 0) / 1200);
  const rolloff = o.rolloff || 1.1;
  const vibHz = o.vibHz || 0;
  const vibCents = o.vibCents || 0;
  const vibDelay = o.vibDelay ?? 0.22;
  const pluck = !!o.pluck;
  const decayTau = o.decayTau || 0.09;
  const sus = o.sustain ?? 0.85;
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    let f = base;
    if (vibHz && t > vibDelay) {
      const ramp = Math.min(1, (t - vibDelay) / 0.35);
      f *= Math.pow(2, (vibCents * ramp * Math.sin(TAU * vibHz * t)) / 1200);
    }
    phase += (TAU * f) / SR;
    let v = 0;
    for (let k = 1; k <= K; k++) v += Math.sin(k * phase) / Math.pow(k, rolloff);
    let env;
    if (t < att) env = t / att;
    else if (pluck) env = Math.exp(-(t - att) / decayTau);
    else env = sus + (1 - sus) * Math.exp(-(t - att) / 0.18);
    if (t > dur - rel) env *= Math.max(0, (dur - t) / rel);
    out[i] = v * env;
  }
  return out;
}

function addStringShort(midi, t, dur, vel, opts = {}) {
  const f = midiHz(midi);
  const pan = opts.pan ?? -0.22;
  for (const [det, off, w] of [[-5, 0, 0.55], [4, 0.007, 0.45]]) {
    const buf = synthNote(f, dur, {
      harmonics: 15, rolloff: 1.05, attack: 0.008, pluck: true, decayTau: 0.085,
      release: 0.04, detuneCents: det,
    });
    applyFilter(buf, biquadCoefs('lp', 3400, 0.7));
    addBuffer(buf, t + off, pan, vel * w * 0.5, 0.18);
  }
}

function addStringsPad(midi, t, dur, vel, pan = 0.2) {
  const f = midiHz(midi);
  for (const [det, off, w] of [[-7, 0, 0.5], [6, 0.012, 0.5]]) {
    const buf = synthNote(f, dur, {
      harmonics: 12, rolloff: 1.15, attack: 0.32, release: 0.45, sustain: 0.9,
      vibHz: 5.2, vibCents: 4, vibDelay: 0.3, detuneCents: det,
    });
    applyFilter(buf, biquadCoefs('lp', 3100, 0.7));
    addBuffer(buf, t + off, pan, vel * w, 0.5);
  }
}

function addBrass(midi, t, dur, vel, opts = {}) {
  const f = midiHz(midi);
  const pan = opts.pan ?? -0.1;
  const bright = opts.bright ?? 0.7; // 0 = horn, 1 = trumpet
  const harmonics = 12 + Math.round(8 * bright);
  const rolloff = 1.14 - 0.24 * bright;
  const lpF = 1350 + 1500 * bright;
  for (const [det, off, w] of [[-5, 0, 0.34], [-1, 0.009, 0.33], [4, 0.016, 0.33]]) {
    const buf = synthNote(f, dur, {
      harmonics, rolloff, attack: 0.055, release: 0.16, sustain: 0.86,
      vibHz: 5.3, vibCents: 6, vibDelay: 0.2, detuneCents: det,
    });
    applyFilter(buf, biquadCoefs('lp', lpF, 0.8));
    for (let i = 0; i < buf.length; i++) buf[i] = Math.tanh(buf[i] * 1.25) * 0.8;
    addBuffer(buf, t + off, pan, vel * w, 0.42);
  }
}

function addChoir(midi, t, dur, vel, pan = 0) {
  const f = midiHz(midi);
  const K = Math.max(1, Math.min(26, Math.floor(3400 / f)));
  const weights = [];
  let wsum = 0;
  const G = (x, fc, bw) => Math.exp(-0.5 * Math.pow((x - fc) / bw, 2));
  for (let k = 1; k <= K; k++) {
    const x = k * f;
    const w = (1.0 * G(x, 700, 160) + 0.7 * G(x, 1150, 190) + 0.4 * G(x, 2700, 320) + 0.12) / Math.sqrt(k);
    weights.push(w);
    wsum += w;
  }
  const len = Math.round(dur * SR);
  const att = Math.min(0.3, dur * 0.4);
  const rel = Math.min(0.55, dur * 0.5);
  for (const [det, off, w, p] of [[-8, 0, 0.5, -0.36], [7, 0.014, 0.5, 0.36]]) {
    const buf = new Float32Array(len);
    let phase = 0;
    const base = f * Math.pow(2, det / 1200);
    for (let i = 0; i < len; i++) {
      const tt = i / SR;
      let ff = base;
      if (tt > 0.3) ff *= Math.pow(2, (6 * Math.min(1, (tt - 0.3) / 0.4) * Math.sin(TAU * 4.6 * tt)) / 1200);
      phase += (TAU * ff) / SR;
      let v = 0;
      for (let k = 1; k <= K; k++) v += weights[k - 1] * Math.sin(k * phase + k * 0.3);
      v /= wsum;
      let env = tt < att ? tt / att : 0.92 + 0.08 * Math.exp(-(tt - att) / 0.3);
      if (tt > dur - rel) env *= Math.max(0, (dur - tt) / rel);
      buf[i] = v * env;
    }
    // breath noise
    const noise = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const tt = i / SR;
      let env = tt < att ? tt / att : 1;
      if (tt > dur - rel) env *= Math.max(0, (dur - tt) / rel);
      noise[i] = (Math.random() * 2 - 1) * env;
    }
    applyFilter(noise, biquadCoefs('bp', 1250, 0.7));
    for (let i = 0; i < len; i++) buf[i] += noise[i] * 0.09;
    addBuffer(buf, t + off, pan + p * (pan === 0 ? 1 : 0.4), vel * w, 0.6);
  }
}

// ---------------------------------------------------------------------------
// Percussion
// ---------------------------------------------------------------------------
function addTimpani(midi, t, vel) {
  const f0 = midiHz(midi);
  const len = Math.round(1.6 * SR);
  const buf = new Float32Array(len);
  let ph = 0, lp = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    const f = f0 * (1 + 0.1 * Math.exp(-tt / 0.028));
    ph += (TAU * f) / SR;
    let v = Math.sin(ph) + 0.4 * Math.sin(1.5 * ph) * Math.exp(-tt / 0.16) + 0.2 * Math.sin(2.02 * ph) * Math.exp(-tt / 0.08);
    const n = (Math.random() * 2 - 1) * Math.exp(-tt / 0.018);
    lp += 0.15 * (n - lp);
    v += lp * 1.1;
    const env = (1 - Math.exp(-tt / 0.003)) * Math.exp(-tt / 0.42);
    buf[i] = Math.tanh(v * env * 1.35) * vel;
  }
  addBuffer(buf, t, 0, 0.74, 0.45);
}

function addTaiko(t, vel) {
  const len = Math.round(0.85 * SR);
  const buf = new Float32Array(len);
  let ph = 0, lp = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    const f = 58 * (1 + 0.55 * Math.exp(-tt / 0.026));
    ph += (TAU * f) / SR;
    let v = Math.sin(ph) + 0.25 * Math.sin(2.01 * ph) * Math.exp(-tt / 0.05);
    const n = (Math.random() * 2 - 1) * Math.exp(-tt / 0.045);
    lp += 0.07 * (n - lp);
    v += lp * 2.2;
    const env = (1 - Math.exp(-tt / 0.002)) * Math.exp(-tt / 0.17);
    buf[i] = Math.tanh(v * env * 1.5) * vel;
  }
  addBuffer(buf, t, 0, 0.66, 0.32);
}

function addSnare(t, vel, tau = 0.07) {
  const len = Math.round(Math.max(0.18, tau * 6) * SR);
  const buf = new Float32Array(len);
  let ph = 0;
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    buf[i] = (Math.random() * 2 - 1) * Math.exp(-tt / tau);
  }
  applyFilter(buf, biquadCoefs('bp', 1900, 0.7));
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    ph += (TAU * 185) / SR;
    buf[i] = (buf[i] * 1.6 + Math.sin(ph) * Math.exp(-tt / 0.045) * 0.5) * vel;
  }
  addBuffer(buf, t, 0.12, 0.64, 0.3);
}

function addCrash(t, vel) {
  const len = Math.round(2.6 * SR);
  const buf = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    const env = (tt < 0.004 ? tt / 0.004 : Math.exp(-(tt - 0.004) / 0.75));
    buf[i] = (Math.random() * 2 - 1) * env;
  }
  applyFilter(buf, biquadCoefs('hp', 3200, 0.7));
  addBuffer(buf, t, 0.15, 0.52 * vel, 0.5);
}

function addSwell(t, dur, vel) {
  const len = Math.round((dur + 0.9) * SR);
  const buf = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const tt = i / SR;
    let env;
    if (tt < dur) env = Math.pow(tt / dur, 2.4);
    else env = Math.exp(-(tt - dur) / 0.16);
    buf[i] = (Math.random() * 2 - 1) * env;
  }
  applyFilter(buf, biquadCoefs('hp', 2300, 0.7));
  addBuffer(buf, t, -0.1, 0.36 * vel, 0.6);
}

// ---------------------------------------------------------------------------
// Score
// ---------------------------------------------------------------------------
const CH = {
  Dm: { root: 50, tones: [50, 53, 57, 62] },
  Bb: { root: 46, tones: [46, 50, 53, 58] },
  F: { root: 41, tones: [41, 48, 53, 57] },
  C: { root: 48, tones: [48, 52, 55, 60] },
};
const PROG = [
  'Dm', 'Dm', 'Bb', 'C', 'Dm', 'Dm', 'Bb', 'C',
  'Dm', 'Dm', 'Bb', 'Bb', 'F', 'F', 'C', 'C',
  'Dm', 'Dm', 'Bb', 'C',
  'Dm', 'Dm', 'Bb', 'C',
];
const barTime = (bar1) => (bar1 - 1) * BAR; // bar1 is 1-based
const beatOffset = (bar1, beat) => barTime(bar1) + beat * BEAT;

// Horn/trumpet theme for bars 9-16 (beat offsets are from the bar start).
const THEME = {
  9: [[0, 1, 69], [1, 1.5, 74], [2.5, 0.5, 72], [3, 1, 69]],
  10: [[0, 1, 65], [1, 0.5, 67], [1.5, 0.5, 69], [2, 1, 64], [3, 1, 62]],
  11: [[0, 1, 70], [1, 1.5, 74], [2.5, 0.5, 72], [3, 1, 70]],
  12: [[0, 1, 67], [1, 0.5, 69], [1.5, 0.5, 70], [2, 2, 65]],
  13: [[0, 1, 72], [1, 1.5, 77], [2.5, 0.5, 76], [3, 1, 72]],
  14: [[0, 1, 69], [1, 0.5, 70], [1.5, 0.5, 72], [2, 2, 69]],
  15: [[0, 1, 72], [1, 1, 76], [2, 1.5, 79], [3.5, 0.5, 76]],
  16: [[0, 1, 72], [1, 1, 74], [2, 2, 76]],
};
// Climax melody for bars 17-20 (horns + trumpets an octave up).
const CLIMAX = {
  17: [[0, 1.5, 74], [1.5, 0.5, 76], [2, 2, 77]],
  18: [[0, 1, 76], [1, 1, 74], [2, 2, 69]],
  19: [[0, 1.5, 77], [1.5, 0.5, 76], [2, 1, 74], [3, 1, 72]],
  20: [[0, 1, 76], [1, 1, 74], [2, 1, 72], [3, 1, 76]],
};
// Low horn call in the bridge (bars 21-24).
const BRIDGE_HORN = {
  21: [[0, 4, 50]],
  22: [[0, 2, 50], [2, 2, 52]],
  23: [[0, 4, 53]],
  24: [[0, 2, 52], [2, 2, 48]],
};
// Quiet foreshadowing horn phrase over bars 3-4.
const DISTANT_HORN = {
  3: [[2, 1.5, 65]],
  4: [[0, 1, 69], [1, 0.5, 67], [1.5, 0.5, 65], [2, 2, 62]],
};

function playTheme(score, opts) {
  for (const [bar, notes] of Object.entries(score)) {
    for (const [beat, durBeats, midi] of notes) {
      addBrass(midi + (opts.transpose || 0), beatOffset(+bar, beat), durBeats * BEAT * 0.96,
        opts.vel, { pan: opts.pan, bright: opts.bright });
    }
  }
}

// --- A: bars 1-8, ostinato + war drums --------------------------------------
const BASS_PATTERN = [0, 0, 0, 7, 0, 0, 7, 0];
for (let bar = 1; bar <= 8; bar++) {
  const ch = CH[PROG[bar - 1]];
  const root = ch.root - 12; // D2-ish
  const t0 = barTime(bar);
  addStringsPad(root, t0, BAR * 0.98, 0.22, -0.3);
  addStringsPad(ch.tones[1] - 12, t0, BAR * 0.98, 0.13, -0.15);
  for (let i = 0; i < BASS_PATTERN.length; i++) {
    const t = t0 + i * BEAT * 0.5;
    addStringShort(root + BASS_PATTERN[i], t, 0.24, i % 2 === 0 ? 0.52 : 0.38, { pan: -0.24 });
  }
  addTimpani(root, t0, 0.5);
  if (bar % 2 === 0) {
    addTimpani(root, t0 + 3.5 * BEAT, 0.3);
  }
  addTimpani(ch.root - 12, t0 + 2 * BEAT, 0.38);
  addTaiko(t0, 0.32);
  addTaiko(t0 + 2.5 * BEAT, 0.24);
}
playTheme(DISTANT_HORN, { vel: 0.38, pan: -0.18, bright: 0.25 });
// build into bar 9
for (let i = 0; i < 16; i++) addSnare(beatOffset(8, i * 0.25), 0.16 + (i / 15) * 0.5, 0.045);
addSwell(beatOffset(8, 0), 4 * BEAT, 0.8);

// --- B: bars 9-16, horn theme + moving ostinato -----------------------------
const OST16 = [0, 0, 0, 7, 0, 0, 7, 0, 0, 0, 12, 0, 7, 0, 0, 7];
for (let bar = 9; bar <= 16; bar++) {
  const ch = CH[PROG[bar - 1]];
  const root = ch.root - 12;
  const t0 = barTime(bar);
  addStringsPad(root, t0, BAR * 0.98, 0.24, -0.3);
  addStringsPad(ch.tones[2] + 12, t0, BAR * 0.98, 0.17, 0.3);
  addStringsPad(ch.tones[3] + 12, t0, BAR * 0.98, 0.11, 0.36);
  addBrass(root, t0, BAR * 0.95, 0.34, { pan: -0.22, bright: 0.35 }); // low brass
  addBrass(ch.root - 12 + 7, t0, BAR * 0.95, 0.26, { pan: -0.18, bright: 0.3 });
  for (let i = 0; i < 16; i++) {
    const t = t0 + i * BEAT * 0.25;
    addStringShort(root + OST16[i], t, 0.16, i % 4 === 0 ? 0.62 : 0.44, { pan: -0.22 });
  }
  addTimpani(root, t0, 0.62);
  addTimpani(root, t0 + 2 * BEAT, 0.5);
  const tk = [[0, 0.85], [0.75, 0.4], [1.5, 0.6], [2.5, 0.8], [3, 0.5]];
  for (const [b, v] of tk) addTaiko(t0 + b * BEAT, v);
  if (bar % 2 === 0) {
    addTimpani(root, t0 + 3 * BEAT, 0.4);
    for (let i = 0; i < 4; i++) addTimpani(root, t0 + (3 + i * 0.25) * BEAT, 0.3 + i * 0.08);
  }
  addSnare(t0 + 1 * BEAT, 0.28, 0.04);
  addSnare(t0 + 3 * BEAT, 0.28, 0.04);
}
playTheme(THEME, { vel: 0.62, pan: -0.08, bright: 0.72 });
// build into bar 17
for (let i = 0; i < 16; i++) addSnare(beatOffset(16, i * 0.25), 0.18 + (i / 15) * 0.55, 0.045);
addSwell(beatOffset(16, 0), 4 * BEAT, 0.9);
for (let i = 0; i < 16; i++) addTimpani(CH.C.root - 12, beatOffset(16, i * 0.25), 0.25 + (i / 15) * 0.45);

// --- C: bars 17-20, full tutti ---------------------------------------------
for (let bar = 17; bar <= 20; bar++) {
  const ch = CH[PROG[bar - 1]];
  const root = ch.root - 12;
  const t0 = barTime(bar);
  // low + high strings
  addStringsPad(root, t0, BAR * 0.98, 0.3, -0.3);
  addStringsPad(ch.tones[0] + 12, t0, BAR * 0.98, 0.26, 0.22);
  addStringsPad(ch.tones[2] + 12, t0, BAR * 0.98, 0.22, 0.3);
  // low brass + choir
  addBrass(root, t0, BAR * 0.95, 0.4, { pan: -0.22, bright: 0.45 });
  addBrass(root + 7, t0, BAR * 0.95, 0.3, { pan: -0.16, bright: 0.4 });
  for (const tone of [ch.tones[0] + 12, ch.tones[2] + 12, ch.tones[3] + 12]) {
    addChoir(tone, t0, BAR * 0.97, 0.52, 0);
  }
  // ostinato
  for (let i = 0; i < 16; i++) {
    const t = t0 + i * BEAT * 0.25;
    addStringShort(root + OST16[i], t, 0.16, i % 4 === 0 ? 0.66 : 0.48, { pan: -0.22 });
  }
  addTimpani(root, t0, 0.72);
  addTimpani(root, t0 + 2 * BEAT, 0.55);
  addTaiko(t0, 0.95);
  for (const [b, v] of [[0.5, 0.45], [1, 0.6], [1.5, 0.5], [2.5, 0.85], [2.75, 0.4], [3.25, 0.55], [3.75, 0.5]]) {
    addTaiko(t0 + b * BEAT, v);
  }
  addSnare(t0 + 1 * BEAT, 0.34, 0.04);
  addSnare(t0 + 3 * BEAT, 0.34, 0.04);
}
addCrash(barTime(17), 0.6);
playTheme(CLIMAX, { vel: 0.68, pan: -0.05, bright: 0.85 });
playTheme(CLIMAX, { vel: 0.64, pan: 0.2, bright: 1, transpose: 12 });
// roll into the bridge
for (let i = 0; i < 8; i++) addSnare(beatOffset(20, 2 + i * 0.25), 0.25 + (i / 7) * 0.5, 0.045);

// --- D: bars 21-24, bridge / loop turn --------------------------------------
for (let bar = 21; bar <= 24; bar++) {
  const ch = CH[PROG[bar - 1]];
  const root = ch.root - 12;
  const t0 = barTime(bar);
  addStringsPad(root, t0, BAR * 1.02, 0.34, -0.3);
  addStringsPad(root + 7, t0, BAR * 1.02, 0.22, -0.2);
  addStringsPad(ch.tones[2] + 12, t0, BAR * 1.02, 0.2, 0.26);
  for (const tone of [ch.tones[1] + 12, ch.tones[2] + 12]) addChoir(tone, t0, BAR * 0.98, 0.3, 0);
  addTaiko(t0, 0.55);
  addTaiko(t0 + 2.5 * BEAT, 0.35);
}
playTheme(BRIDGE_HORN, { vel: 0.55, pan: -0.14, bright: 0.45 });
// timpani roll bars 22-23
for (let i = 0; i < 32; i++) {
  const bar = i < 16 ? 22 : 23;
  const beat = (i % 16) * 0.25;
  addTimpani(CH.Dm.root - 12, beatOffset(bar, beat), 0.2 + (i / 31) * 0.55);
}
addTimpani(CH.Dm.root - 12, beatOffset(24, 0), 0.7);
addTimpani(CH.Dm.root - 12, beatOffset(24, 3), 0.55);
addTimpani(CH.C.root - 12, beatOffset(24, 3.5), 0.6);
// snare + cymbal swell to loop back into bar 1
for (let i = 0; i < 8; i++) addSnare(beatOffset(24, 2 + i * 0.25), 0.2 + (i / 7) * 0.6, 0.045);
addSwell(beatOffset(24, 2), 2 * BEAT, 0.85);

// ---------------------------------------------------------------------------
// Reverb (Freeverb-style), master, wrap tail, write WAV
// ---------------------------------------------------------------------------
function reverb(input, spread, room = 0.85, damp = 0.32) {
  const out = new Float64Array(input.length);
  const combs = [1116, 1188, 1277, 1356, 1422, 1491].map((d) => d + spread);
  const allpasses = [556, 441, 341].map((d) => d + spread);
  for (const d of combs) {
    const buf = new Float64Array(d);
    let idx = 0, store = 0;
    for (let i = 0; i < input.length; i++) {
      const y = buf[idx];
      store = y * (1 - damp) + store * damp;
      buf[idx] = input[i] + store * room;
      out[i] += y;
      if (++idx >= d) idx = 0;
    }
  }
  let cur = out;
  for (const d of allpasses) {
    const buf = new Float64Array(d);
    const next = new Float64Array(input.length);
    let idx = 0;
    for (let i = 0; i < input.length; i++) {
      const buffered = buf[idx];
      next[i] = -cur[i] + buffered;
      buf[idx] = cur[i] + buffered * 0.5;
      if (++idx >= d) idx = 0;
    }
    cur = next;
  }
  return cur;
}

const revL = reverb(wetL, 0);
const revR = reverb(wetR, 23);
const outL = new Float64Array(N);
const outR = new Float64Array(N);
const REV = 0.95;
for (let i = 0; i < M; i++) {
  const j = i < N ? i : i - N; // fold the tail back onto the loop start
  outL[j] += dryL[i] + revL[i] * 0.16 * REV;
  outR[j] += dryR[i] + revR[i] * 0.16 * REV;
}
applyFilter(outL, biquadCoefs('hp', 36, 0.7));
applyFilter(outR, biquadCoefs('hp', 36, 0.7));
// master tone: trim the sub thump, lift presence/air for an orchestral hall
for (const buf of [outL, outR]) {
  applyFilter(buf, shelfCoefs('lowshelf', 110, -3.5));
  applyFilter(buf, shelfCoefs('highshelf', 1600, 7.5));
}
let peak = 0;
for (let i = 0; i < N; i++) {
  outL[i] = Math.tanh(outL[i] * 0.9) / 0.9;
  outR[i] = Math.tanh(outR[i] * 0.9) / 0.9;
  peak = Math.max(peak, Math.abs(outL[i]), Math.abs(outR[i]));
}
const norm = 0.86 / (peak || 1);
for (let i = 0; i < N; i++) { outL[i] *= norm; outR[i] *= norm; }

const target = process.argv[2] || path.join(__dirname, '..', 'game', 'audio', 'war_overture.wav');
const dataBytes = N * 4;
const wav = Buffer.alloc(44 + dataBytes);
wav.write('RIFF', 0);
wav.writeUInt32LE(36 + dataBytes, 4);
wav.write('WAVE', 8);
wav.write('fmt ', 12);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(2, 22);
wav.writeUInt32LE(SR, 24);
wav.writeUInt32LE(SR * 4, 28);
wav.writeUInt16LE(4, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(dataBytes, 40);
for (let i = 0; i < N; i++) {
  wav.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(outL[i] * 32767))), 44 + i * 4);
  wav.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(outR[i] * 32767))), 46 + i * 4);
}
fs.writeFileSync(target, wav);
console.log(`wrote ${target} (${DURATION}s, peak ${peak.toFixed(3)} before norm)`);
