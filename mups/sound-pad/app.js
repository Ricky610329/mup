'use strict';
// =====================================================================
// Sound Pad: 16-pad synth + step sequencer shared by a user and an AI.
// Sections: 1 pads/notes  2 audio engine  3 voices  4 song model + parsing
//           5 transport    6 UI             7 notifications/state  8 MUP functions  9 lifecycle
// =====================================================================

// ---------------------------------------------------------------- 1. pads / notes
const PAD_NAMES = ['kick', 'snare', 'clap', 'rim', 'hihat', 'openhat', 'ride', 'crash', 'bass', 'bass2', 'sub', 'pluck', 'brass', 'synth', 'stab', 'perc'];
const PITCHED = ['bass', 'bass2', 'sub', 'pluck', 'brass', 'synth', 'stab'];
const CHORDY = ['brass', 'stab'];
const PAD_LIST = PAD_NAMES.join(', ');
const PAD_ALIASES = {
  'hi-hat': 'hihat', 'hi hat': 'hihat', 'hh': 'hihat', 'hat': 'hihat', 'hats': 'hihat', 'closedhat': 'hihat', 'closed hat': 'hihat', 'closed hihat': 'hihat', 'closedhihat': 'hihat',
  'open hat': 'openhat', 'open hihat': 'openhat', 'open hi-hat': 'openhat', 'openhihat': 'openhat', 'oh': 'openhat', 'ohat': 'openhat',
  'bd': 'kick', 'bass drum': 'kick', 'bassdrum': 'kick', 'kick drum': 'kick', 'kickdrum': 'kick', '808': 'sub', 'sd': 'snare', 'snare drum': 'snare', 'snaredrum': 'snare',
  'handclap': 'clap', 'hand clap': 'clap', 'claps': 'clap', 'rimshot': 'rim', 'rim shot': 'rim', 'sidestick': 'rim', 'cymbal': 'crash', 'crash cymbal': 'crash', 'ride cymbal': 'ride',
  'bassline': 'bass', 'bass line': 'bass', 'bass 1': 'bass', 'bass 2': 'bass2', 'subbass': 'sub', 'sub bass': 'sub', 'horn': 'brass', 'horns': 'brass', 'lead': 'synth', 'chord': 'stab', 'chords': 'stab',
  'percussion': 'perc', 'tom': 'perc', 'conga': 'perc'
};
function resolvePad(s) {
  if (typeof s !== 'string') return null;
  const k = s.trim().toLowerCase();
  if (PAD_NAMES.includes(k)) return k;
  if (PAD_ALIASES[k]) return PAD_ALIASES[k];
  const flat = k.replace(/[^a-z0-9]/g, '');
  if (PAD_NAMES.includes(flat)) return flat;
  for (const [a, v] of Object.entries(PAD_ALIASES)) if (a.replace(/[^a-z0-9]/g, '') === flat) return v;
  return null;
}
const padColors = {
  kick: '#dc2626', snare: '#ea580c', clap: '#e05030', rim: '#f06040',
  hihat: '#ca8a04', openhat: '#d4a017', ride: '#b8960c', crash: '#c49a10',
  bass: '#9333ea', bass2: '#a855f7', sub: '#7c3aed', pluck: '#8b5cf6',
  brass: '#2563eb', synth: '#3b82f6', stab: '#1d4ed8', perc: '#6366f1'
};
const SEC_COLORS = ['#2563EB', '#10B981', '#F59E0B', '#EC4899', '#8B5CF6', '#06B6D4', '#EF4444', '#84CC16'];

const NOTE_BASE = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const midiName = (m) => NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
const midiFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);
function parseNoteName(s) {
  const m = /^([A-Ga-g])([#b♯♭]?)(-?\d)?$/.exec(String(s).trim());
  if (!m) return null;
  let semi = NOTE_BASE[m[1].toLowerCase()];
  if (m[2] === '#' || m[2] === '♯') semi++;
  if (m[2] === 'b' || m[2] === '♭') semi--;
  return { semi, oct: m[3] === undefined ? null : parseInt(m[3], 10) };
}
const CHORD_Q = { '': [0, 4, 7], 'maj': [0, 4, 7], 'm': [0, 3, 7], 'min': [0, 3, 7], '-': [0, 3, 7], '7': [0, 4, 7, 10], 'maj7': [0, 4, 7, 11], 'M7': [0, 4, 7, 11], 'm7': [0, 3, 7, 10], 'min7': [0, 3, 7, 10], '-7': [0, 3, 7, 10], 'dim': [0, 3, 6], 'dim7': [0, 3, 6, 9], 'm7b5': [0, 3, 6, 10], 'aug': [0, 4, 8], '+': [0, 4, 8], 'sus2': [0, 2, 7], 'sus4': [0, 5, 7], 'sus': [0, 5, 7], '6': [0, 4, 7, 9], 'm6': [0, 3, 7, 9], '9': [0, 4, 7, 10, 14], 'm9': [0, 3, 7, 10, 14], 'maj9': [0, 4, 7, 11, 14], 'add9': [0, 4, 7, 14], '5': [0, 7] };
function parseChordSymbol(s, oct) {
  const m = /^([A-Ga-g])([#b♯♭]?)(.*)$/.exec(String(s).trim());
  if (!m) return null;
  const q = CHORD_Q[m[3]];
  if (!q) return null;
  let semi = NOTE_BASE[m[1].toLowerCase()];
  if (m[2] === '#' || m[2] === '♯') semi++;
  if (m[2] === 'b' || m[2] === '♭') semi--;
  const base = (oct + 1) * 12 + semi;
  return q.map((i) => base + i);
}
// One pitch spec -> array of MIDI numbers (a chord for brass/stab, one note otherwise). null if not understood.
function parsePitch(v, pad) {
  const defOct = pad === 'sub' || pad === 'bass' || pad === 'bass2' ? 2 : pad === 'pluck' || pad === 'synth' ? 4 : 4;
  let out = null;
  if (typeof v === 'number' && isFinite(v)) out = [Math.round(v)];
  else if (Array.isArray(v)) {
    const all = v.map((x) => parsePitch(x, pad));
    if (all.some((x) => !x)) return null;
    out = [].concat(...all);
  } else if (typeof v === 'string') {
    const s = v.trim();
    if (/^-?\d+(\.\d+)?$/.test(s)) out = [Math.round(parseFloat(s))];
    else {
      const n = parseNoteName(s);
      const chordLike = CHORDY.includes(pad);
      if (n && (n.oct !== null || !chordLike)) out = [(n.oct === null ? defOct + 1 : n.oct + 1) * 12 + n.semi];
      else if (chordLike || /^[A-Ga-g][#b]?[^0-9]/.test(s)) out = parseChordSymbol(s, 3);
      else if (s.indexOf(' ') > 0) return parsePitch(s.split(/\s+/), pad);
    }
  }
  if (!out || !out.length || out.some((m) => !(m >= 12 && m <= 120))) return null;
  return out;
}
// ---------------------------------------------------------------- 2. audio engine
// Signal path: voice -> per-hit gain (level x voice trim, 1.5 ms fade-in) -> bus -> mix (headroom, -4.4 dB)
//   -> limiter (safety only: threshold -4 dBFS, ratio 20, 2 ms attack; idle on typical material) -> master (the
//   user's volume slider, <= 1) -> destination. The meter's analyser hangs off `master`.
// The limiter is a DynamicsCompressorNode; it delays the signal by its fixed look-ahead, exactly as in Chord Pad,
// so the two panels stay aligned.
let ctx = null, master = null, analyser = null, liveBus = null, mixBus = null, limiter = null;
const MIX_GAIN = 0.6;
let masterVolume = 1;
let clockOffset = null; // audioTime - wallTime for a note that is heard at that wall time (output latency removed)
let nowOffset = null;   // ctx.currentTime - wallTime: the clock frame in which a voice that starts "now" is placed
const wall = () => (performance.timeOrigin + performance.now()) / 1000;
function ensureAudio() {
  try {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC({ latencyHint: 'interactive' });
      master = ctx.createGain(); master.gain.value = masterVolume; master.connect(ctx.destination);
      analyser = ctx.createAnalyser(); analyser.fftSize = 512; master.connect(analyser);
      limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -4; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.002; limiter.release.value = 0.15;
      // After the limiter each panel is turned down a further 3.5 dB. One panel alone then peaks near -4 dBFS,
      // and the two panels playing together (their outputs simply add) stay under full scale.
      const outTrim = ctx.createGain(); outTrim.gain.value = 0.668;
      limiter.connect(outTrim); outTrim.connect(master);
      mixBus = ctx.createGain(); mixBus.gain.value = MIX_GAIN; mixBus.connect(limiter);
      liveBus = ctx.createGain(); liveBus.gain.value = 1; liveBus.connect(mixBus);
      ctx.onstatechange = refreshAudioState;
    }
    if (ctx.state === 'suspended') { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); }
  } catch (e) { return ctx; }
  refreshAudioState();
  return ctx;
}
const audioRunning = () => !!ctx && ctx.state === 'running';
function refreshAudioState() {
  document.body.classList.toggle('need-gesture', !!ctx && ctx.state !== 'running' && !!tr && tr.playing);
}
// Wall clock -> audio clock (same code in Chord Pad). AudioContext.getOutputTimestamp() tells which context time is
// reaching the speakers at which performance time, so contextTime - performanceTime is the offset that makes a note
// scheduled for wall time T sound at T; it is steady to about 0.1 ms. currentTime minus the output latency (it moves
// in ~10 ms blocks) is the fallback while the timestamp is not yet valid, or where it is missing.
function readClockOffset() {
  if (!audioRunning() || ctx.currentTime < 0.3) return null;
  const w1 = wall(), c = ctx.currentTime, w2 = wall();
  const lat = typeof ctx.outputLatency === 'number' && ctx.outputLatency < 0.5 ? ctx.outputLatency : (ctx.baseLatency || 0);
  const rough = (c - lat) - (w1 + w2) / 2;
  try {
    const ts = ctx.getOutputTimestamp ? ctx.getOutputTimestamp() : null;
    if (ts && ts.performanceTime > 0 && ts.contextTime > 0) {
      const o = ts.contextTime - (performance.timeOrigin + ts.performanceTime) / 1000;
      if (Math.abs(o - rough) < 0.1) return { o, exact: true };
    }
  } catch (e) { /* fall back */ }
  return { o: rough, exact: false };
}
function updateClockOffset() {
  const r = readClockOffset();
  if (!r) { clockOffset = null; nowOffset = null; return; }
  nowOffset = r.o;
  if (clockOffset === null || Math.abs(r.o - clockOffset) > 0.03) clockOffset = r.o;
  else clockOffset += (r.o - clockOffset) * (r.exact ? 0.3 : 0.03);
}
// First user gesture anywhere in the panel unlocks audio (browsers block it until then).
['pointerdown', 'keydown', 'touchstart'].forEach((ev) => document.addEventListener(ev, () => { if (ctx || tr.playing) ensureAudio(); }, { capture: true, passive: true }));

function makeBus() { if (!ensureAudio() || !ctx) return null; const g = ctx.createGain(); g.connect(mixBus); g.hits = []; return g; }
// Stop: hits already scheduled for later (the scheduler works up to 0.2 s ahead) are cut before they start, and
// hits that are sounding fade out (time constant 30 ms, silent after about 0.2 s).
function fadeBus(bus) {
  if (!bus || !ctx) return;
  const t = ctx.currentTime;
  for (const h of bus.hits || []) if (h.t > t) { try { h.g.disconnect(); } catch (e) { /* ignore */ } }
  try { bus.gain.cancelScheduledValues(t); bus.gain.setValueAtTime(bus.gain.value, t); bus.gain.setTargetAtTime(0, t, 0.03); } catch (e) { /* ignore */ }
  setTimeout(() => { try { bus.disconnect(); } catch (e) { /* ignore */ } }, 1500);
}

// ---------------------------------------------------------------- 3. voices
// The sixteen voices below are the original panel's synth functions, ported node for node. The only changes:
//  - they take the start time `t` (the originals always used ctx.currentTime), so the sequencer can place them;
//  - they write to `o.bus` (a plain unity gain used to fade a stopped song) instead of straight to the destination;
//  - pitched voices accept `o.midi` (the "notes" feature of setSong/setTrack/play); without it they use the
//    original's own note tables and counters.
// Per-hit level is `vol` times the original per-voice factor, exactly as before.

// ---- Per-hit gain: level x the voice's trim, opened with a 1.5 ms linear fade-in so no hit starts with a step ----
// Trims (dB) bring each voice's single-hit momentary loudness (BS.1770, 400 ms window) at level 0.7 to a drum-mix
// target: kick -18, snare -19, bass/sub -20, bass2 -21, clap/crash -22, brass -23, pluck/synth/stab -24,
// openhat/rim/perc -25, hihat/ride -27 LUFS (before the -4.4 dB mix gain).
const TRIM_DB = { kick: -0.6, snare: 1.8, clap: 14.1, rim: 6.9, hihat: 2.3, openhat: 1.4, ride: 6.0, crash: -6.0, bass: 4.4, bass2: 3.7, sub: 1.6, pluck: 5.2, brass: 4.3, synth: 7.7, stab: 6.3, perc: 6.5 };
let curPad = null, curT = 0;
function masterGain(vol, bus) {
  const g = ctx.createGain();
  const v = vol * Math.pow(10, (TRIM_DB[curPad] || 0) / 20);
  g.gain.value = 0; // a new gain node is 1 until its first event; start it closed
  g.gain.setValueAtTime(0, curT);
  g.gain.linearRampToValueAtTime(v, curT + 0.0015);
  g.connect(bus || liveBus);
  if (bus && bus.hits) { bus.hits.push({ t: curT, g }); if (bus.hits.length > 96) bus.hits.splice(0, bus.hits.length - 96); }
  return g;
}

// ---- Noise buffer helper (a fresh random buffer per hit, as in the original) ----
function noiseBuf(duration) {
  const c = ctx;
  const buf = c.createBuffer(1, c.sampleRate * duration, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

function sKick(vol, t, o) {
  const c = ctx, out = masterGain(vol, o.bus);
  const osc = c.createOscillator(), g = c.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(150, t);
  osc.frequency.exponentialRampToValueAtTime(30, t + 0.15);
  g.gain.setValueAtTime(1, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
  osc.connect(g).connect(out);
  osc.start(t); osc.stop(t + 0.3);
}

function sSnare(vol, t, o) {
  const c = ctx, out = masterGain(vol, o.bus);
  const src = c.createBufferSource(); src.buffer = noiseBuf(0.12);
  const ng = c.createGain(); ng.gain.setValueAtTime(0.7, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
  const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1200;
  src.connect(hp).connect(ng).connect(out); src.start(t);
  const osc = c.createOscillator(), og = c.createGain();
  osc.type = 'triangle'; osc.frequency.value = 180;
  og.gain.setValueAtTime(0.5, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
  osc.connect(og).connect(out); osc.start(t); osc.stop(t + 0.08);
}

function sClap(vol, t, o) {
  const c = ctx, out = masterGain(vol, o.bus);
  for (let i = 0; i < 3; i++) {
    const src = c.createBufferSource(); src.buffer = noiseBuf(0.02);
    const g = c.createGain(), off = i * 0.008;
    g.gain.setValueAtTime(0.5, t + off); g.gain.exponentialRampToValueAtTime(0.001, t + off + 0.06);
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2500; bp.Q.value = 3;
    src.connect(bp).connect(g).connect(out); src.start(t + off);
  }
}

function sRim(vol, t, o) {
  const c = ctx, out = masterGain(vol, o.bus);
  const osc = c.createOscillator(), g = c.createGain();
  osc.type = 'triangle'; osc.frequency.value = 800;
  g.gain.setValueAtTime(0.6, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
  osc.connect(g).connect(out); osc.start(t); osc.stop(t + 0.04);
}

function sHihat(vol, t, o) {
  const c = ctx, out = masterGain(vol * 0.5, o.bus);
  const src = c.createBufferSource(); src.buffer = noiseBuf(0.04);
  const g = c.createGain(); g.gain.setValueAtTime(1, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
  const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 7000;
  src.connect(hp).connect(g).connect(out); src.start(t);
}

function sOpenhat(vol, t, o) {
  const c = ctx, out = masterGain(vol * 0.5, o.bus);
  const src = c.createBufferSource(); src.buffer = noiseBuf(0.18);
  const g = c.createGain(); g.gain.setValueAtTime(1, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
  const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 6000;
  const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 10000; bp.Q.value = 1;
  src.connect(hp).connect(bp).connect(g).connect(out); src.start(t);
}

function sRide(vol, t, o) {
  const c = ctx, out = masterGain(vol * 0.4, o.bus);
  const src = c.createBufferSource(); src.buffer = noiseBuf(0.3);
  const g = c.createGain(); g.gain.setValueAtTime(0.6, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
  const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 8000; bp.Q.value = 2;
  src.connect(bp).connect(g).connect(out); src.start(t);
  const osc = c.createOscillator(), og = c.createGain();
  osc.type = 'sine'; osc.frequency.value = 5500;
  og.gain.setValueAtTime(0.1, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
  osc.connect(og).connect(out); osc.start(t); osc.stop(t + 0.2);
}

function sCrash(vol, t, o) {
  const c = ctx, out = masterGain(vol * 0.5, o.bus);
  const src = c.createBufferSource(); src.buffer = noiseBuf(0.8);
  const g = c.createGain(); g.gain.setValueAtTime(1, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.8);
  const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 4000;
  src.connect(hp).connect(g).connect(out); src.start(t);
}

let bassStep = 0;
function sBass(vol, t, o) {
  const c = ctx, out = masterGain(vol, o.bus);
  const walk = [55, 55, 82.4, 55]; // A1 A1 E2 A1, counted per lane from the start of the section
  let freq;
  if (o.midi) freq = midiFreq(o.midi[0]); else freq = walk[(o.idx || 0) % walk.length];
  const osc = c.createOscillator(), g = c.createGain();
  const f = c.createBiquadFilter(); f.type = 'lowpass';
  osc.type = 'sawtooth'; osc.frequency.value = freq;
  f.frequency.setValueAtTime(800, t); f.frequency.exponentialRampToValueAtTime(200, t + 0.2);
  g.gain.setValueAtTime(0.8, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
  osc.connect(f).connect(g).connect(out); osc.start(t); osc.stop(t + 0.3);
}

let bassStep2 = 0;
function sBass2(vol, t, o) {
  const c = ctx, out = masterGain(vol, o.bus);
  const notes = [110, 110, 82.4, 98]; // A2 A2 E2 G2, counted per lane
  let freq;
  if (o.midi) freq = midiFreq(o.midi[0]); else freq = notes[(o.idx || 0) % notes.length];
  const osc = c.createOscillator(), g = c.createGain();
  osc.type = 'square'; osc.frequency.value = freq;
  const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 600;
  g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
  osc.connect(f).connect(g).connect(out); osc.start(t); osc.stop(t + 0.2);
}

function sSub(vol, t, o) {
  const c = ctx, out = masterGain(vol, o.bus);
  const osc = c.createOscillator(), g = c.createGain();
  osc.type = 'sine'; osc.frequency.value = o.midi ? midiFreq(o.midi[0]) : 55; // A1 unless notes are given
  g.gain.setValueAtTime(0.9, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
  osc.connect(g).connect(out); osc.start(t); osc.stop(t + 0.4);
}

function sPluck(vol, t, o) {
  const c = ctx, out = masterGain(vol * 0.6, o.bus);
  const notes = [440, 523.3, 659.3, 523.3]; // A4 C5 E5 C5, cycled per lane
  const freq = o.midi ? midiFreq(o.midi[0]) : notes[(o.idx || 0) % notes.length];
  const osc = c.createOscillator(), g = c.createGain();
  const f = c.createBiquadFilter(); f.type = 'lowpass';
  osc.type = 'sawtooth'; osc.frequency.value = freq;
  f.frequency.setValueAtTime(4000, t); f.frequency.exponentialRampToValueAtTime(500, t + 0.1);
  g.gain.setValueAtTime(0.7, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
  osc.connect(f).connect(g).connect(out); osc.start(t); osc.stop(t + 0.15);
}

let brassStep = 0;
function sBrass(vol, t, o) {
  const c = ctx, out = masterGain(vol * 0.35 * (o.midi ? Math.sqrt(4 / Math.max(1, o.midi.length)) : 1), o.bus); // as loud as a 4-note chord whatever the note count
  const chords = [[220, 261.6, 329.6, 392], [293.7, 349.2, 440, 523.3], [196, 246.9, 293.7, 349.2], [261.6, 329.6, 392, 493.9]];
  let chord;
  if (o.midi) chord = o.midi.map(midiFreq); else chord = chords[0]; // Am7 unless notes are given
  chord.forEach(freq => {
    const osc = c.createOscillator(), g = c.createGain();
    const f = c.createBiquadFilter(); f.type = 'lowpass';
    osc.type = 'square'; osc.frequency.value = freq;
    f.frequency.setValueAtTime(2000, t); f.frequency.exponentialRampToValueAtTime(400, t + 0.25);
    g.gain.setValueAtTime(0.3, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    osc.connect(f).connect(g).connect(out); osc.start(t); osc.stop(t + 0.35);
  });
}

function sSynth(vol, t, o) {
  const c = ctx, out = masterGain(vol * 0.5, o.bus);
  const notes = [659.3, 587.3, 523.3, 440]; // E5 D5 C5 A4, cycled per lane
  const freq = o.midi ? midiFreq(o.midi[0]) : notes[(o.idx || 0) % notes.length];
  const osc = c.createOscillator(), g = c.createGain();
  const f = c.createBiquadFilter(); f.type = 'lowpass';
  osc.type = 'sawtooth'; osc.frequency.value = freq;
  f.frequency.setValueAtTime(3000, t); f.frequency.exponentialRampToValueAtTime(600, t + 0.15);
  g.gain.setValueAtTime(0.6, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
  osc.connect(f).connect(g).connect(out); osc.start(t); osc.stop(t + 0.2);
}

function sStab(vol, t, o) {
  const c = ctx, out = masterGain(vol * 0.4 * (o.midi ? Math.sqrt(3 / Math.max(1, o.midi.length)) : 1), o.bus); // as loud as a 3-note chord
  const chord = o.midi ? o.midi.map(midiFreq) : [220, 261.6, 329.6]; // A3 C4 E4 (Am) unless notes are given
  chord.forEach(freq => {
    const osc = c.createOscillator(), g = c.createGain();
    osc.type = 'square'; osc.frequency.value = freq;
    g.gain.setValueAtTime(0.4, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    osc.connect(g).connect(out); osc.start(t); osc.stop(t + 0.1);
  });
}

function sPerc(vol, t, o) {
  const c = ctx, out = masterGain(vol * 0.5, o.bus);
  const osc = c.createOscillator(), g = c.createGain();
  osc.type = 'sine'; osc.frequency.setValueAtTime(1200, t);
  osc.frequency.exponentialRampToValueAtTime(300, t + 0.06);
  g.gain.setValueAtTime(0.6, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
  osc.connect(g).connect(out); osc.start(t); osc.stop(t + 0.1);
}

const VOICES = {
  kick: sKick, snare: sSnare, clap: sClap, rim: sRim,
  hihat: sHihat, openhat: sOpenhat, ride: sRide, crash: sCrash,
  bass: sBass, bass2: sBass2, sub: sSub, pluck: sPluck,
  brass: sBrass, synth: sSynth, stab: sStab, perc: sPerc
};
// Fire one pad sound at audio time `at` (seconds on the AudioContext clock). A hit that is due now starts at
// ctx.currentTime exactly, as every voice of the original panel did; a later one is placed on a render-quantum
// boundary (128 frames, 2.7 ms), which is where the original's voices always started.
function fire(pad, at, vol, opts) {
  const f = VOICES[pad];
  if (!f || !audioRunning()) return;
  const o = opts || {};
  // exact audio-clock time. A hit due now starts 15 ms ahead: currentTime moves in ~10 ms blocks, and an envelope
  // that starts in the already-rendered past would jump instead of ramping up from zero.
  const t = Math.max(at, ctx.currentTime + 0.015);
  curPad = pad; curT = t;
  try { f(vol, t, o); } catch (e) { /* never break the sequencer */ }
}
function auditionPad(pad, vol, midi) {
  if (!ensureAudio() || !ctx) return false;
  const o = { midi: midi && PITCHED.includes(pad) ? midi : null };
  const go = () => fire(pad, 0, vol, o);
  if (audioRunning()) { go(); return true; }
  // Browser still holds the context suspended: this is inside a user gesture, so resume and play as soon as it runs.
  try { ctx.resume().then(() => { if (audioRunning()) go(); }).catch(() => {}); } catch (e) { /* ignore */ }
  return false;
}

// ---------------------------------------------------------------- 4. song model + parsing
class UserError extends Error {}
const bad = (msg) => { throw new UserError(msg); };
// Defaults: 120 BPM, straight time (swing 0; swing only when asked for), pattern volume 0.7.
let bpm = 120, swing = 0, volume = 0.7;
// song: sections hold the patterns; order = list of section names (may repeat); loop = repeat at the end.
let song = { sections: [], order: [], loop: false };
let viewName = null;         // section shown in the step grid
let followPlay = true;       // the grid follows the playing section until the user picks one
const STEP_COUNTS = [4, 8, 12, 16, 24, 32];

const toNum = (v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
function parseBpm(v) {
  let n = v;
  if (typeof v === 'string') n = parseFloat(v.replace(/bpm/i, '').replace(',', '.').trim());
  if (typeof n !== 'number' || !isFinite(n) || n <= 0) bad(`bpm must be a positive number, e.g. 120 or "120bpm" (got ${JSON.stringify(v)}).`);
  if (n > 1000) bad(`bpm ${n} is out of range (the panel's tempo box accepts 30-300; drum and bass is about 170, hip hop 85-95, house 124).`);
  return Math.round(n * 10) / 10;
}
// As in the original panel: a number is clamped to 0..1. A string with a percent sign ("55%") is also accepted.
function parseSwing(v) {
  let n = v;
  if (typeof v === 'string') { const pct = v.includes('%'); n = parseFloat(v.replace('%', '')); if (pct && isFinite(n)) n /= 100; }
  if (typeof n !== 'number' || !isFinite(n)) bad(`swing must be a number from 0 (straight) to 1, e.g. 0 or 0.6 (got ${JSON.stringify(v)}).`);
  return Math.round(Math.max(0, Math.min(1, n)) * 100) / 100;
}
// Volumes are used as given, as in the original (0.7 is the normal level); nothing is rescaled.
function parseVol(v, what) {
  const n = toNum(v);
  if (!isFinite(n) || n < 0 || n > 10) bad(`${what || 'volume'} must be a number from 0 to 1 (got ${JSON.stringify(v)}); 0.7 is a normal level.`);
  return n;
}
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function parseSpb(v) {
  const n = toNum(v);
  if (!STEP_COUNTS.includes(n)) bad(`stepsPerBar must be one of ${STEP_COUNTS.join(', ')} (16 = sixteenth notes, 8 = eighth notes); got ${JSON.stringify(v)}.`);
  return n;
}
function parseBars(v, what) {
  const n = toNum(v);
  if (!isFinite(n) || n < 1 || n > 256 || Math.round(n) !== n) bad(`${what || 'bars'} must be a whole number from 1 to 256 (got ${JSON.stringify(v)}).`);
  return n;
}
// Pattern notation. playBars (the original interface) keeps the original panel's notation exactly ("literal"): every
// character is one step, 'x' or 'X' is a hit (both at the same level, no accents or ghost notes) and every other
// character, spaces and '|' included, is a rest that still takes up a step. setSong / setTrack (new in the upgrade)
// keep their more forgiving notation: x hit, X accent, o ghost, . rest, spaces and bar lines ignored.
const CHAR_VEL = { x: 1, X: 1.35, o: 0.55, O: 0.55, 1: 1 };
const REST_CHARS = '._-0~ \t\n\r|:,';
function charsToSteps(str, pad, warns, literal) {
  const out = [];
  if (literal) {
    const odd = new Set();
    for (const ch of str) {
      if (ch === 'x' || ch === 'X') out.push(1);
      else { out.push(0); if (!'.-_ '.includes(ch)) odd.add(ch); }
    }
    if (odd.size && warns) warns.push(`${pad}: ${[...odd].map((c) => JSON.stringify(c)).join(' ')} count as rests (playBars: only x or X make a hit; every character, spaces included, is one step)`);
    return out;
  }
  for (const ch of str) {
    if (ch === '|' || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === ',') continue;
    if (CHAR_VEL[ch] !== undefined) out.push(CHAR_VEL[ch]);
    else if (REST_CHARS.includes(ch)) out.push(0);
    else bad(`pattern for ${pad} contains the character '${ch}'. Use x (hit), X (accent), o (ghost) and . (rest), e.g. "x...x...x...x...".`);
  }
  return out;
}
// Normalise any accepted lane value into {kind:'chars'|'hits', ...}. Throws UserError.
function readLane(pad, val, warns, literal) {
  const lane = { vol: null, notes: null, mute: null, kind: null, chars: null, hits: null, beats: null };
  let pat = val;
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    pat = val.pattern !== undefined ? val.pattern : val.steps !== undefined ? val.steps : val.rhythm !== undefined ? val.rhythm : undefined;
    if (val.volume !== undefined) lane.vol = parseVol(val.volume, `volume for ${pad}`);
    if (val.mute !== undefined) lane.mute = !!val.mute;
    if (val.notes !== undefined) lane.notes = readNotes(pad, val.notes);
    if (val.hits !== undefined) { if (!Array.isArray(val.hits)) bad(`hits for ${pad} must be a list of 0-based step numbers, e.g. [0,4,8,12].`); lane.kind = 'hits'; lane.hits = val.hits.map((h) => { const n = toNum(h); if (!isFinite(n) || n < 0) bad(`hits for ${pad} must be non-negative numbers (got ${JSON.stringify(h)}).`); return n; }); }
    else if (val.beats !== undefined) { if (!Array.isArray(val.beats)) bad(`beats for ${pad} must be a list of 0-based beat positions, e.g. [0,1,2.5].`); lane.kind = 'hits'; lane.beats = val.beats.map((h) => { const n = toNum(h); if (!isFinite(n) || n < 0) bad(`beats for ${pad} must be non-negative numbers (got ${JSON.stringify(h)}).`); return n; }); }
    if (lane.kind === 'hits') return lane;
    if (pat === undefined) return lane; // only volume / notes / mute
  }
  if (typeof pat === 'string') { lane.kind = 'chars'; lane.chars = charsToSteps(pat.trim().toLowerCase() === 'clear' ? '' : pat, pad, warns, literal); return lane; }
  if (Array.isArray(pat)) {
    if (pat.every((x) => typeof x === 'string')) { lane.kind = 'chars'; lane.chars = charsToSteps(pat.join(''), pad, warns, literal); return lane; }
    if (pat.every((x) => typeof x === 'number' || typeof x === 'boolean')) {
      const flags = pat.length >= 4 && pat.every((x) => x === 0 || x === 1 || x === true || x === false);
      if (flags) { lane.kind = 'chars'; lane.chars = pat.map((x) => (x ? 1 : 0)); return lane; }
      lane.kind = 'hits'; lane.hits = pat.map((n) => { if (!(n >= 0)) bad(`step positions for ${pad} must be non-negative (got ${n}).`); return n; });
      return lane;
    }
    bad(`pattern for ${pad} is a list with mixed contents. Use a string like "x...x..." or a list of step numbers like [0,4,8,12].`);
  }
  bad(`pattern for ${pad} must be a string such as "x...x...", a list of step numbers such as [0,4,8,12], or an object {pattern, volume, notes}; got ${val === null ? 'null' : typeof pat === 'undefined' ? 'nothing' : typeof pat}.`);
}
function readNotes(pad, v) {
  if (!PITCHED.includes(pad)) return null; // drums ignore notes (reported as a warning by the caller)
  const arr = Array.isArray(v) ? v : [v];
  if (arr.length === 0) return null;
  return arr.map((x) => {
    const m = parsePitch(x, pad);
    if (!m) bad(`could not read the note ${JSON.stringify(x)} for ${pad}. Use note names (E1, Bb2, F#3), MIDI numbers (40)${CHORDY.includes(pad) ? ' or chord names (Am7, G)' : ''}.`);
    return m;
  });
}
// Fit a raw lane into `bars` x spb steps. Returns {steps, note?}.
function fitLane(pad, lane, spb, bars, warns, literal) {
  const total = spb * bars;
  if (lane.kind === 'hits') {
    const steps = new Array(total).fill(0);
    const idx = lane.beats ? lane.beats.map((b) => { const s = b * spb / 4; const r = Math.round(s); if (Math.abs(s - r) > 0.01) warns.push(`${pad}: beat ${b} is not on the ${spb}-step grid; moved to step ${r}`); return r; }) : lane.hits;
    const maxI = Math.max(0, ...idx.map((i) => Math.round(i)));
    const period = Math.min(total, (Math.floor(maxI / spb) + 1) * spb);
    for (const i of idx) { const r = Math.round(i); if (r >= total) bad(`${pad}: step position ${i} is outside the section (valid positions are 0-${total - 1}: ${plural(bars, 'bar')} x ${spb} steps).`); for (let k = r; k < total; k += period) steps[k] = 1; }
    if (period < total && total % period !== 0) warns.push(`${pad}: the positions cover ${period} steps and repeat across ${total}; the last repeat is cut short`);
    return steps;
  }
  // A pattern longer than the section is cut. A shorter one repeats until the section is full: playBars repeats it exactly
  // as written, as in the original panel; setSong / setTrack first pad it with rests to a whole number of bars.
  let c = lane.chars.slice();
  const L = c.length;
  if (L === 0) return new Array(total).fill(0);
  if (L > total) {
    const dropped = c.slice(total).filter((v) => v > 0).length;
    warns.push(`${pad}: pattern has ${L} steps but the section has ${total} (${bars} bar${bars > 1 ? 's' : ''} x ${spb}); the extra ${L - total} were dropped${dropped ? ` (${dropped} hit${dropped > 1 ? 's' : ''} lost; use more bars)` : ''}`);
    return c.slice(0, total);
  }
  if (!literal && L < total && total % L !== 0) {
    const L2 = Math.ceil(L / spb) * spb;
    if (L2 !== L) { warns.push(`${pad}: ${L} steps is not a whole number of bars at ${spb} steps per bar; padded with ${L2 - L} rest${L2 - L > 1 ? 's' : ''} to ${L2}`); c = c.concat(new Array(L2 - L).fill(0)); }
  }
  if (c.length < total && total % c.length !== 0) warns.push(`${pad}: the ${c.length}-step pattern repeats across ${total} steps and the last repeat is cut short`);
  const out = [];
  while (out.length < total) for (const v of c) { if (out.length < total) out.push(v); }
  return out;
}
function rawBarsNeeded(lane, spb) {
  if (lane.kind === 'hits') { const m = lane.beats ? Math.max(0, ...lane.beats.map((b) => Math.round(b * spb / 4))) : Math.max(0, ...lane.hits.map(Math.round)); return Math.floor(m / spb) + 1; }
  if (lane.kind === 'chars') return Math.max(1, Math.ceil(lane.chars.length / spb));
  return 1;
}
function normaliseTracks(tracks) {
  if (tracks && typeof tracks === 'object' && !Array.isArray(tracks)) return Object.entries(tracks);
  if (Array.isArray(tracks)) {
    return tracks.map((t, i) => {
      if (!t || typeof t !== 'object') bad(`tracks[${i}] must be an object like {"pad":"kick","pattern":"x...x..."}.`);
      const name = t.pad ?? t.name ?? t.track ?? t.instrument ?? t.sound;
      if (typeof name !== 'string') bad(`tracks[${i}] needs a "pad" name (${PAD_LIST}).`);
      return [name, t];
    });
  }
  return bad('tracks must be an object mapping pad name to pattern, e.g. {"kick":"x...x...","snare":"....x..."} (or a list of {pad, pattern}).');
}
function padOrFail(name) {
  const p = resolvePad(name);
  if (!p) bad(`unknown pad ${JSON.stringify(name)}. The pads are: ${PAD_LIST}.`);
  return p;
}
// literal = playBars: the original notation and the original way of ignoring a track whose pad name is unknown.
function buildSection(spec, spb, defaultBars, idx, warns, usedNames, strict, literal) {
  if (!spec || typeof spec !== 'object') bad(`sections[${idx}] must be an object like {"name":"groove","bars":4,"tracks":{"kick":"x...x..."}}.`);
  const entries = normaliseTracks(spec.tracks ?? spec.patterns ?? spec.pads ?? {});
  const raw = [];
  for (const [name, val] of entries) {
    let pad;
    if (literal) { pad = resolvePad(name); if (!pad) { warns.push(`unknown pad ${JSON.stringify(name)} ignored (the pads are: ${PAD_LIST})`); continue; } }
    else pad = padOrFail(name);
    const lane = readLane(pad, val, warns, literal);
    if (val && typeof val === 'object' && !Array.isArray(val) && val.notes !== undefined && !PITCHED.includes(pad)) warns.push(`${pad}: notes ignored (drum pads are not pitched)`);
    raw.push([pad, lane]);
  }
  let bars;
  if (spec.bars !== undefined && spec.bars !== null) bars = parseBars(spec.bars, `sections[${idx}].bars`);
  else bars = defaultBars !== undefined ? defaultBars : Math.max(1, ...raw.map(([, l]) => rawBarsNeeded(l, spb)));
  const wantName = typeof spec.name === 'string' && spec.name.trim() ? spec.name.trim().slice(0, 24) : null;
  if (strict && wantName && usedNames.has(wantName.toLowerCase())) bad(`two sections are named "${wantName}"; section names must be unique (not case-sensitive). To play a section twice, list its name twice in \`order\`.`);
  const name = uniqueName(wantName, usedNames);
  const lanes = {};
  for (const [pad, lane] of raw) {
    const steps = lane.kind ? fitLane(pad, lane, spb, bars, warns, literal) : new Array(spb * bars).fill(0);
    lanes[pad] = { steps, notes: lane.notes, volume: lane.vol, mute: lane.mute === true, literal: !!literal };
  }
  return { name, bars, spb, lanes, vol: null };
}
function uniqueName(want, used) {
  let name = want;
  if (!name) { let i = 0; do { name = i < 26 ? String.fromCharCode(65 + i) : 'S' + (i + 1); i++; } while (used.has(name.toLowerCase())); }
  else if (used.has(name.toLowerCase())) { let i = 2; while (used.has((name + ' ' + i).toLowerCase())) i++; name = name + ' ' + i; }
  used.add(name.toLowerCase());
  return name;
}
const getSection = (name) => (name == null ? null : song.sections.find((s) => s.name.toLowerCase() === String(name).trim().toLowerCase()) || null);
function totalBars() { return song.order.reduce((n, nm) => n + ((getSection(nm) || { bars: 0 }).bars), 0); }
function barOffset(oi) { let n = 0; for (let i = 0; i < oi && i < song.order.length; i++) n += (getSection(song.order[i]) || { bars: 0 }).bars; return n; }
// Pattern text in the notation that built the section: bars separated by a space and X / o for accents / ghosts for
// setSong sections; plain x and . with no separators for a playBars section (spaces would be steps there).
function encode(steps, spb, literal) {
  let s = '';
  for (let i = 0; i < steps.length; i++) {
    if (!literal && i && i % spb === 0) s += ' ';
    const v = steps[i];
    s += literal ? (v > 0 ? 'x' : '.') : (v > 1.1 ? 'X' : v > 0.8 ? 'x' : v > 0 ? 'o' : '.');
  }
  return s;
}
const hitCount = (steps) => steps.reduce((n, v) => n + (v > 0 ? 1 : 0), 0);
function laneNames(sec) { return PAD_NAMES.filter((p) => sec.lanes[p]); }
function sectionLine(sec) {
  const lanes = laneNames(sec).map((p) => `${p}${sec.lanes[p].mute ? '(muted)' : ''}`);
  return `${sec.name} (${plural(sec.bars, 'bar')}${lanes.length ? ': ' + lanes.join(', ') : ', empty'})`;
}
function songLine() {
  if (!song.order.length) return 'empty (no pattern)';
  return `${totalBars()} bars at ${song.sections[0] ? song.sections[0].spb : 16} steps/bar: ` + song.order.map((n) => { const s = getSection(n); return s ? sectionLine(s) : n; }).join(' > ');
}

// ---------------------------------------------------------------- 5. transport
// Timing: a 25 ms tick looks 200 ms ahead and schedules every hit in that window at its exact grid time on the audio
// clock (start(t)). Grid times are sums of exact step lengths (swing applied per step pair), so timer jitter never
// moves a hit and nothing accumulates. The wall-clock grid is converted to audio time with one offset fixed at
// the start of playback (tr.aoff), so later clock readings cannot nudge notes either.
// ORIGINAL_STEP_TIMING = true restores the old behaviour (hits started when the tick saw them, up to 0.1 s early).
const ORIGINAL_STEP_TIMING = false;
const LOOKAHEAD = ORIGINAL_STEP_TIMING ? 0.1 : 0.2, TICK_MS = 25;
let tr = { playing: false, finishing: false, fired: false, bus: null, timer: null, cues: [], oi: 0, step: 0, next: 0, startEmitted: false, loops: 0, pending: [], cur: null, startedAt: 0 };
const barSec = () => 240 / bpm;
function swingOn(spb) { return swing > 0 && (spb === 4 || spb === 8 || spb === 16 || spb === 32); }
function stepDur(spb, step) {
  const base = barSec() / spb;
  if (!swingOn(spb)) return base;
  return step % 2 === 0 ? base * (1 + swing * 0.33) : base * (1 - swing * 0.33);
}
function pairSec(spb) { return barSec() / spb; }
function emit(name, data) { try { mup.emitEvent(name, data); } catch (e) { /* host not connected */ } }

function startTransport(opts) {
  const o = opts || {};
  if (!song.order.length) return null;
  const wasPlaying = tr.playing;
  // locate fromBar before touching the running transport
  let oi = 0, step = 0;
  const fromBar = Math.max(0, Math.round((o.fromBar || 1) - 1));
  if (fromBar > 0) {
    let acc = 0, found = false;
    for (let i = 0; i < song.order.length; i++) {
      const sec = getSection(song.order[i]); if (!sec) continue;
      if (fromBar < acc + sec.bars) { oi = i; step = (fromBar - acc) * sec.spb; found = true; break; }
      acc += sec.bars;
    }
    if (!found) bad(`fromBar ${fromBar + 1} is beyond the end of the song (${totalBars()} bars).`);
  }
  killTransport(true);
  ensureAudio();
  if (o.loop !== undefined && o.loop !== null) song.loop = !!o.loop;
  const now = wall();
  const bs = barSec();
  // A cold audio clock (suspended, or running for under 0.25 s) cannot place the first notes: start a little later.
  const cold = !audioRunning() || ctx.currentTime < 0.25;
  let t0 = now + 0.08 + (cold ? 0.4 : 0);
  if (o.sync === 'bar') t0 = Math.ceil((now + (cold ? 0.65 : 0.25)) / bs) * bs;
  tr = { playing: true, finishing: false, fired: false, bus: makeBus(), timer: null, cues: [], oi, step, next: t0, startEmitted: false, loops: 0, pending: [], cur: null, startedAt: t0, aoff: null };
  tr.timer = setInterval(tick, TICK_MS);
  followPlay = true;
  setPlayUI(true);
  refreshAudioState();
  tick();
  return { t0, wasPlaying };
}
function killTransport(silent) {
  if (tr.timer) clearInterval(tr.timer);
  const was = tr.playing;
  if (tr.bus) fadeBus(tr.bus);
  tr = { playing: false, finishing: false, fired: false, bus: null, timer: null, cues: [], oi: 0, step: 0, next: 0, startEmitted: false, loops: 0, pending: [], cur: null, startedAt: 0 };
  clearNow();
  if (!silent) setPlayUI(false);
  refreshAudioState();
  return was;
}
function stopTransport(reason) {
  if (!tr.playing) return false;
  const bar = currentBar();
  killTransport(false);
  emit('playback-end', { bars: totalBars(), reason: reason || 'stopped', bar });
  hidePlayheads();
  scheduleState(true);
  return true;
}
function currentBar() { const c = tr.cur; if (!c) return 0; return barOffset(c.oi) + Math.floor(c.step / c.spb) + 1; }

function tick() {
  if (!tr.playing) return;
  updateClockOffset();
  const now = wall();
  if (tr.next < now - 0.15 && !tr.finishing) tr.next = now + 0.03; // fell behind (throttled tab): skip ahead instead of clumping
  while (!tr.finishing && tr.next < now + LOOKAHEAD) scheduleStep();
  while (tr.cues.length && tr.cues[0].t <= now + 0.004) popCue(tr.cues.shift());
}
function scheduleStep() {
  let sec = getSection(song.order[tr.oi]);
  while (!sec && tr.oi < song.order.length) { tr.oi++; tr.step = 0; sec = getSection(song.order[tr.oi]); }
  if (!sec || tr.oi >= song.order.length) {
    if (song.loop && song.order.length && song.order.some((n) => getSection(n))) { tr.oi = 0; tr.step = 0; tr.loops++; tr.pending.push(['loop', { count: tr.loops }]); return; }
    tr.finishing = true;
    tr.cues.push({ t: tr.next, end: true });
    return;
  }
  const spb = sec.spb, total = sec.bars * spb;
  if (tr.step >= total) {
    tr.oi++; tr.step = 0;
    // As in the original panel, a pattern queued by playBars starts as soon as the sequencer sees the previous one end
    // (up to 100 ms before its nominal end) and re-anchors the grid there.
    const nx = ORIGINAL_STEP_TIMING ? getSection(song.order[tr.oi]) : null;
    if (nx && nx.reanchor) tr.next = Math.min(tr.next, wall());
    return;
  }
  const t = tr.next, events = tr.pending; tr.pending = [];
  const exact = !ORIGINAL_STEP_TIMING || !tr.fired; // the first step is placed exactly; later ones start when the tick sees them
  if (!tr.startEmitted) { tr.startEmitted = true; events.push(['playback-start', { bars: totalBars(), bpm, sections: song.order.length, index: 0, startsAtEpochMs: Math.round(t * 1000), barMs: Math.round(barSec() * 1000) }]); }
  if (tr.step === 0) events.push(['section-start', { section: sec.name, index: tr.oi, bar: barOffset(tr.oi) + 1, bars: sec.bars }]);
  if (tr.step % spb === 0) events.push(['bar-start', { bar: barOffset(tr.oi) + Math.floor(tr.step / spb) + 1, section: sec.name }]);
  const hits = [];
  for (const pad of PAD_NAMES) {
    const lane = sec.lanes[pad];
    if (!lane || lane.mute) continue;
    const v = lane.steps[tr.step];
    if (!(v > 0)) continue;
    hits.push(pad);
    if (!audioRunning() || clockOffset === null) continue;
    if (tr.aoff === null) tr.aoff = clockOffset;
    let n = 0; for (let i = 0; i < tr.step; i++) if (lane.steps[i] > 0) n++;
    const o = { bus: tr.bus, idx: n };
    if (lane.notes) o.midi = lane.notes[n % lane.notes.length];
    // The original panel placed every step, the first included, at ctx.currentTime; keeping all of them in that
    // frame keeps the spacing between steps exactly as it was.
    fire(pad, exact ? t + (ORIGINAL_STEP_TIMING ? nowOffset : tr.aoff) : 0, (lane.volume != null ? lane.volume : (sec.vol != null ? sec.vol : volume)) * v, o);
  }
  tr.fired = true;
  // the cue (flash, playhead, events) is due when the sound starts
  tr.cues.push({ t: exact ? t : Math.min(t, wall()), oi: tr.oi, step: tr.step, spb, bars: sec.bars, name: sec.name, dur: stepDur(spb, tr.step), hits, events });
  tr.next += stepDur(spb, tr.step);
  tr.step++;
}
function popCue(c) {
  if (c.end) {
    tr.playing = false; tr.finishing = false;
    if (tr.timer) { clearInterval(tr.timer); tr.timer = null; }
    const bus = tr.bus; tr.bus = null; setTimeout(() => { try { bus && bus.disconnect(); } catch (e) { /* ignore */ } }, 3000);
    setPlayUI(false); hidePlayheads(); clearNow(); refreshAudioState();
    emit('playback-end', { bars: totalBars(), reason: 'finished' });
    scheduleState(true);
    return;
  }
  tr.cur = c;
  for (const pad of c.hits) flashPad(pad);
  for (const [name, data] of c.events) emit(name, data);
  markNow(c);
}

// ---------------------------------------------------------------- 6. UI
const $ = (id) => document.getElementById(id);
const els = {
  play: $('playBtn'), playLabel: $('playLabel'), bpmInput: $('bpmInput'), swing: $('swingSlider'), loop: $('loopBtn'), clear: $('clearBtn'),
  vol: $('volSlider'), meter: $('meter'), tlTrack: $('tlTrack'), tlHead: $('tlHead'), seq: $('seq'), lanes: $('lanes'), pads: $('padGrid'),
  statusLine: $('statusLine'), statusText: $('statusText'), tempoBox: $('tempoBox'), swingBox: $('swingBox'), volBox: $('volBox'), swingVal: $('swingVal'), volVal: $('volVal'),
  more: $('moreBtn'), menu: $('menu'), laneMenu: $('laneMenu'), menuSwing: $('menuSwing'), menuVol: $('menuVol'), menuLoop: $('menuLoop'), padToggle: $('padToggle')
};
const padEls = {};
const meterSegs = [...els.meter.children];
let secEls = [];       // timeline blocks by order index
let laneEls = {};      // pad -> {row, cells:[]}
let phEl = null;
let aiTimer = null;
let rulerEls = [], rulerBase = 0, rulerCur = -1;   // bar numbers above the grid
let callerLlm = false;                              // true while a model call is being handled: only then does the panel draw the AI's mark

// ---- status line (one 24px line; a note about the model's last action replaces it for 4 s)
let statusNote = null, statusNoteMark = false, statusNoteTimer = null, statusKey = '';
// The few icons the panel draws itself (inner markup from docs/icons/icons.json, Lucide).
const ICONS = {
  play: '<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>',
  layers: '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"/><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>'
};
const iconSvg = (name, cls) => `<svg class="ic${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
// A status part is a string, a number ({n}), an icon ({ic}), a position ({pos}), a quiet separator ({dim}) or a name ({name}).
const sn = (n) => ({ n });
function baseStatus() {
  if (!song.sections.length) return ['尚無節奏'];
  const total = totalBars();
  if (tr.playing && tr.cur) {
    const c = tr.cur, beat = Math.floor((c.step % c.spb) / Math.max(1, c.spb / 4)) + 1;
    return [{ ic: 'play' }, { pos: currentBar() + '.' + beat }, { dim: '/' }, sn(total), '小節', { dim: '·' }, { name: c.name }];
  }
  return [{ ic: 'layers' }, sn(song.order.length), { dim: '·' }, sn(total), '小節'];
}
function statusTip() {
  if (statusNote !== null || !song.sections.length) return '';
  if (tr.playing && tr.cur) { const c = tr.cur, beat = Math.floor((c.step % c.spb) / Math.max(1, c.spb / 4)) + 1; return `第 ${currentBar()} 小節第 ${beat} 拍，共 ${totalBars()} 小節，${c.name}`; }
  return `${song.order.length} 個段落，共 ${totalBars()} 小節`;
}
function renderStatus() {
  const parts = statusNote !== null ? (Array.isArray(statusNote) ? statusNote : [statusNote]) : baseStatus();
  const key = (statusNote !== null ? 'n' : 'b') + JSON.stringify(parts);
  if (key === statusKey) return;
  statusKey = key;
  els.statusLine.classList.toggle('note', statusNote !== null && statusNoteMark);
  const box = els.statusText; box.textContent = '';
  box.title = statusTip();
  const span = (cls, text) => { const s = document.createElement('span'); s.className = cls; s.textContent = text; box.appendChild(s); };
  for (const p of parts) {
    if (typeof p === 'string') box.appendChild(document.createTextNode(p));
    else if (p.ic) box.insertAdjacentHTML('beforeend', iconSvg(p.ic, p.ic === 'play' ? 'fill' : ''));
    else if (p.pos !== undefined) span('num pos', p.pos);
    else if (p.dim !== undefined) span('dim', p.dim);
    else if (p.name !== undefined) span('name', p.name);
    else span('num', String(p.n));
  }
}
function setStatus(text, mark) {
  statusNote = text; statusNoteMark = !!mark; statusKey = '';
  clearTimeout(statusNoteTimer);
  statusNoteTimer = setTimeout(() => { statusNote = null; renderStatus(); }, 4000);
  renderStatus();
}
// restart the highlighter animation on the given elements
function restartMark(list) {
  list.forEach((e) => e.classList.remove('ai-new'));
  void els.seq.offsetWidth;
  list.forEach((e) => e.classList.add('ai-new'));
}
function readoutSync() {
  els.swingVal.textContent = Math.round(+els.swing.value) + '%';
  els.volVal.textContent = Math.round(+els.vol.value) + '%';
  els.menuSwing.value = els.swing.value; els.menuVol.value = els.vol.value;
  els.menuLoop.setAttribute('aria-checked', String(!!song.loop));
  for (const r of [els.swing, els.vol, els.menuSwing, els.menuVol]) r.style.setProperty('--p', (+r.value / (+r.max || 100) * 100) + '%');   // the filled part of a slider
}

// ---- pads strip: open while there is nothing else to look at, or when the panel is tall enough; the person can override
let padsOverride = null;
function padsOpen() { return padsOverride !== null ? padsOverride : (!song.sections.length || window.innerHeight >= 440); }
function applyPadsOpen() {
  const open = padsOpen();
  document.body.classList.toggle('pads-shut', !open);
  els.padToggle.title = open ? '收合打擊墊' : '展開打擊墊';
  els.padToggle.setAttribute('aria-label', els.padToggle.title);
  els.padToggle.setAttribute('aria-expanded', String(open));
}

function applyColors() {
  for (const pad of PAD_NAMES) {
    const c = padColors[pad];
    if (padEls[pad]) { if (c) padEls[pad].style.setProperty('--pad-color', c); else padEls[pad].style.removeProperty('--pad-color'); }
    const l = laneEls[pad];
    if (l) { if (c) l.row.style.setProperty('--pad-color', c); else l.row.style.removeProperty('--pad-color'); }
  }
}
function buildPads() {
  for (const name of PAD_NAMES) {
    const el = document.createElement('button');
    el.type = 'button'; el.className = 'pad'; el.dataset.pad = name; el.setAttribute('aria-label', `${name} 打擊墊`);
    el.innerHTML = `<span class="led"></span><span class="name">${name}</span>`;
    el.addEventListener('pointerdown', (e) => { if (e.button !== undefined && e.button > 0) return; e.preventDefault(); el.classList.add('pressed'); userTapPad(name); });
    const up = () => el.classList.remove('pressed');
    el.addEventListener('pointerup', up); el.addEventListener('pointerleave', up); el.addEventListener('pointercancel', up);
    el.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); el.classList.add('pressed'); userTapPad(name); } });
    el.addEventListener('keyup', up);
    els.pads.appendChild(el);
    padEls[name] = el;
  }
  applyColors();
}
const flashTimers = {};
function flashPad(name, ms) {
  const el = padEls[name]; if (!el) return;
  el.classList.add('hit');
  clearTimeout(flashTimers[name]);
  flashTimers[name] = setTimeout(() => el.classList.remove('hit'), ms || 110);
  const l = laneEls[name];
  if (l) { l.row.classList.add('hit'); clearTimeout(flashTimers['l' + name]); flashTimers['l' + name] = setTimeout(() => l.row.classList.remove('hit'), ms || 110); }
}
function setPlayUI(playing) {
  els.play.classList.toggle('playing', playing);
  els.play.setAttribute('aria-label', playing ? '停止' : '播放');
  els.play.title = playing ? '停止' : '播放';
  els.playLabel.textContent = playing ? '停止' : '播放';
  updatePosText();
}
function updatePosText() { renderStatus(); updateRulerCur(); }
// the bar being played is shown in the ruler above the grid (bar numbers count the whole song)
function updateRulerCur() {
  const c = tr.playing ? tr.cur : null;
  const first = laneEls[Object.keys(laneEls)[0]];
  let want = -1;
  if (c && first && first.sec.name === c.name) want = Math.floor(c.step / c.spb);
  if (want === rulerCur) return;
  if (rulerEls[rulerCur]) rulerEls[rulerCur].classList.remove('cur');
  rulerCur = want;
  if (rulerEls[want]) rulerEls[want].classList.add('cur');
}
function markNow(c) {
  secEls.forEach((e, i) => e.classList.toggle('now', i === c.oi));
  if (followPlay && viewName !== c.name) { viewName = c.name; renderLanes(); }
  updatePosText();
}
function clearNow() { secEls.forEach((e) => e.classList.remove('now')); updatePosText(); }
function hidePlayheads() { els.tlHead.classList.remove('show'); if (phEl) phEl.classList.remove('show'); }

function renderTimeline() {
  els.tlTrack.innerHTML = ''; secEls = [];
  document.body.classList.toggle('one-sec', song.order.length <= 1);
  song.order.forEach((nm, oi) => {
    const sec = getSection(nm); if (!sec) return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'sec' + (sec.name === viewName ? ' view' : '');
    b.style.flex = `${sec.bars} 1 0`;
    b.innerHTML = '<span class="sec-name"></span><span class="sec-bars"><span class="num"></span></span>';
    b.firstChild.textContent = sec.name;
    b.querySelector('.sec-bars .num').textContent = String(sec.bars);
    b.title = `${sec.name}，${sec.bars} 小節`;
    b.addEventListener('click', () => { viewName = sec.name; followPlay = false; renderTimeline(); renderLanes(); });
    els.tlTrack.appendChild(b);
    secEls[oi] = b;
  });
}
function viewSection() { return getSection(viewName) || song.sections[0] || null; }
function fitLaneHeight() {
  const n = Object.keys(laneEls).length;
  const h = els.lanes.clientHeight;
  if (!h) return;
  const lh = Math.max(18, Math.min(48, Math.floor((h - 22 - 40) / Math.max(1, n))));
  els.lanes.style.setProperty('--lane-h', lh + 'px');
  if (phEl) { const rows = els.lanes.querySelectorAll('.lane'); const last = rows[rows.length - 1]; phEl.style.height = (last ? last.offsetTop + last.offsetHeight : h) + 'px'; }
}
// open a floating menu next to its button, kept inside the panel
function placeMenu(menu, btn, alignRight) {
  menu.classList.add('open');
  const b = btn.getBoundingClientRect(), mw = menu.offsetWidth, mh = menu.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
  let x = alignRight ? b.right - mw : b.left;
  x = Math.max(4, Math.min(x, vw - mw - 4));
  let y = b.bottom + 4;
  if (y + mh > vh - 4) y = b.top - mh - 4;
  y = Math.max(4, y);
  menu.style.left = x + 'px'; menu.style.top = y + 'px';
}
function closeMenus() { els.menu.classList.remove('open'); els.laneMenu.classList.remove('open'); els.more.setAttribute('aria-expanded', 'false'); }
function openLaneMenu(btn, sec, free) {
  const m = els.laneMenu; m.innerHTML = '';
  free.forEach((p, i) => {
    if (i > 0 && PAD_NAMES.indexOf(p) % 4 === 0) m.appendChild(document.createElement('hr'));
    const it = document.createElement('button');
    it.type = 'button'; it.className = 'item'; it.setAttribute('role', 'menuitem');
    if (padColors[p]) it.style.setProperty('--pad-color', padColors[p]);
    it.innerHTML = '<span class="nm"><i></i><span></span></span>'; it.querySelector('span span').textContent = p;
    it.addEventListener('click', () => {
      closeMenus();
      sec.lanes[p] = { steps: new Array(sec.bars * sec.spb).fill(0), notes: null, volume: null, mute: false };
      renderLanes(); noteEdit(sec, p, 'add', 0); scheduleState();
    });
    m.appendChild(it);
  });
  closeMenus();
  m.style.maxHeight = (window.innerHeight - 8) + 'px'; m.style.overflowY = 'auto';
  placeMenu(m, btn, false);
}
function renderLanes() {
  const sec = viewSection();
  els.lanes.innerHTML = ''; laneEls = {}; phEl = null; rulerEls = []; rulerCur = -1;
  document.body.classList.toggle('no-song', !song.sections.length);
  if (!sec) { refreshPadUsed(); return; }
  if (sec.name !== viewName) viewName = sec.name;
  const total = sec.bars * sec.spb, beatEvery = Math.max(1, sec.spb / 4);
  // ruler: one bar number per bar, on the same columns as the cells
  const firstAt = song.order.indexOf(sec.name);
  rulerBase = firstAt >= 0 ? barOffset(firstAt) : 0;
  if (tr.playing && tr.cur && tr.cur.name === sec.name) rulerBase = barOffset(tr.cur.oi);
  const ruler = document.createElement('div'); ruler.className = 'ruler';
  ruler.innerHTML = '<div class="gap"></div><div class="rcells"></div>';
  const rc = ruler.lastChild; rc.style.gridTemplateColumns = `repeat(${total}, minmax(0, 1fr))`;
  for (let b = 0; b < sec.bars; b++) {
    const r = document.createElement('div'); r.className = 'rb' + (b > 0 ? ' sb' : '');
    r.style.gridColumn = `${b * sec.spb + 1} / span ${sec.spb}`; r.textContent = String(rulerBase + b + 1);
    rc.appendChild(r); rulerEls.push(r);
  }
  els.lanes.appendChild(ruler);
  let li = 0;
  for (const pad of laneNames(sec)) {
    const lane = sec.lanes[pad];
    const row = document.createElement('div');
    row.className = 'lane' + (lane.mute ? ' muted' : ''); row.style.setProperty('--i', li++);
    if (padColors[pad]) row.style.setProperty('--pad-color', padColors[pad]);
    const lab = document.createElement('button');
    lab.type = 'button'; lab.className = 'lane-label'; lab.title = `${pad}：點一下${lane.mute ? '取消靜音' : '靜音'}`;
    lab.innerHTML = '<i></i><span></span>'; lab.lastChild.textContent = pad;
    lab.addEventListener('click', () => { lane.mute = !lane.mute; row.classList.toggle('muted', lane.mute); lab.title = `${pad}：點一下${lane.mute ? '取消靜音' : '靜音'}`; noteEdit(sec, pad, 'mute', lane.mute ? 1 : 0); scheduleState(); });
    const cellsEl = document.createElement('div');
    cellsEl.className = 'cells'; cellsEl.style.gridTemplateColumns = `repeat(${total}, minmax(0, 1fr))`;
    const cells = [];
    for (let i = 0; i < total; i++) {
      const c = document.createElement('div');
      c.className = 'cell' + (i % sec.spb === 0 ? ' bar-start' + (i === 0 ? ' first' : '') : '') + (Math.floor(i / beatEvery) % 2 ? ' alt' : '');
      paintCell(c, lane.steps[i]);
      c.dataset.i = i;
      cellsEl.appendChild(c); cells.push(c);
    }
    cellsEl.addEventListener('pointerdown', (e) => {
      const c = e.target.closest('.cell'); if (!c) return;
      e.preventDefault();
      const on = !(lane.steps[+c.dataset.i] > 0);
      paint.active = true; paint.on = on; paint.sec = sec; paint.pad = pad; paint.lane = lane; paint.cells = cells;
      setStep(sec, pad, lane, cells, +c.dataset.i, on);
    });
    cellsEl.addEventListener('pointerover', (e) => {
      if (!paint.active || paint.lane !== lane) return;
      const c = e.target.closest('.cell'); if (c) setStep(sec, pad, lane, cells, +c.dataset.i, paint.on);
    });
    row.appendChild(lab); row.appendChild(cellsEl);
    els.lanes.appendChild(row);
    laneEls[pad] = { row, cells, cellsEl, sec };
  }
  // the way to add a track: a plain button that opens the list of pads without one yet
  const free = PAD_NAMES.filter((p) => !sec.lanes[p]);
  if (free.length) {
    const wrap = document.createElement('div'); wrap.className = 'add-lane';
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn'; btn.innerHTML = iconSvg('plus') + '<span>音軌</span>';
    btn.title = '新增音軌'; btn.setAttribute('aria-label', '新增音軌'); btn.setAttribute('aria-haspopup', 'true');
    btn.addEventListener('click', (e) => { e.stopPropagation(); if (els.laneMenu.classList.contains('open')) closeMenus(); else openLaneMenu(btn, sec, free); });
    wrap.appendChild(btn); els.lanes.appendChild(wrap);
  }
  phEl = document.createElement('div'); phEl.className = 'ph'; els.lanes.appendChild(phEl);
  applyColors(); refreshPadUsed(); fitLaneHeight(); updateRulerCur();
}
const paint = { active: false, on: false };
window.addEventListener('pointerup', () => { paint.active = false; });
window.addEventListener('pointercancel', () => { paint.active = false; });
function paintCell(c, v) {
  c.classList.toggle('on', v > 0); c.classList.toggle('acc', v > 1.1); c.classList.toggle('ghost', v > 0 && v < 0.8);
}
function setStep(sec, pad, lane, cells, i, on) {
  const cur = lane.steps[i] > 0;
  if (cur === on) return;
  lane.steps[i] = on ? 1 : 0;
  paintCell(cells[i], lane.steps[i]);
  if (on) { ensureAudio(); auditionPad(pad, 0.7, lane.notes ? lane.notes[0] : null); flashPad(pad, 90); }
  noteEdit(sec, pad, 'step', on ? 1 : -1);
  scheduleState();
}
function refreshPadUsed() {
  const used = new Set(); song.sections.forEach((s) => laneNames(s).forEach((p) => used.add(p)));
  for (const p of PAD_NAMES) padEls[p].classList.toggle('used', used.has(p));
}
function renderAll() {
  if (!getSection(viewName)) viewName = song.sections[0] ? song.sections[0].name : null;
  document.body.classList.toggle('no-song', !song.sections.length);
  renderTimeline(); renderLanes();
  els.bpmInput.value = String(bpm);
  els.swing.value = String(Math.round(swing * 100));
  els.loop.setAttribute('aria-pressed', String(!!song.loop));
  readoutSync(); applyPadsOpen();
  updatePosText();
}
// The AI's mark. Only a model call draws it (callerLlm is set by reg()); the person's own edits get none.
function highlightAi(sectionNames, pads, label) {
  if (!callerLlm) return;
  clearTimeout(aiTimer);
  if (sectionNames && sectionNames.length) {
    const first = getSection(sectionNames[0]);
    if (first && !tr.playing) { viewName = first.name; renderTimeline(); renderLanes(); }
  }
  const marked = (sectionNames && sectionNames.length ? [] : secEls.filter(Boolean)).concat(Object.values(laneEls).map((l) => l.row), (pads || []).map((p) => padEls[p]).filter(Boolean));
  restartMark(marked);
  if (label) setStatus(label, true);
  aiTimer = setTimeout(() => {
    document.querySelectorAll('.ai-new').forEach((e) => e.classList.remove('ai-new'));
  }, 2900);
}
// the model changed the tempo or swing: mark the controls and say so in the status line
function markSettings(what, label) {
  readoutSync();
  if (!callerLlm) return;
  clearTimeout(aiTimer);
  restartMark(what.map((id) => els[id]).filter(Boolean));
  setStatus(label, true);
  aiTimer = setTimeout(() => { document.querySelectorAll('.ai-new').forEach((e) => e.classList.remove('ai-new')); }, 2900);
}

// meter + playhead (rAF)
let meterLevel = 0, lastSegs = -1;
const mbuf = new Float32Array(512);
function frame() {
  requestAnimationFrame(frame);
  let peak = 0;
  if (analyser && audioRunning()) { analyser.getFloatTimeDomainData(mbuf); for (let i = 0; i < mbuf.length; i++) { const a = Math.abs(mbuf[i]); if (a > peak) peak = a; } }
  meterLevel = Math.max(peak, meterLevel * 0.88);
  const segs = Math.min(8, Math.round(Math.sqrt(meterLevel) * 9));
  if (segs !== lastSegs) { lastSegs = segs; meterSegs.forEach((s, i) => { s.className = i < segs ? 'on' + (i >= 7 ? ' hot' : i >= 5 ? ' warn' : '') : ''; }); }
  const c = tr.cur;
  if (!tr.playing || !c) return;
  const frac = Math.max(0, Math.min(1, (wall() - c.t) / c.dur));
  const inSec = (c.step + frac) / (c.bars * c.spb);
  const be = secEls[c.oi];
  if (be) { els.tlHead.style.left = (be.offsetLeft + be.offsetWidth * inSec + els.tlTrack.offsetLeft) + 'px'; els.tlHead.classList.add('show'); }
  const l = laneEls[Object.keys(laneEls)[0]];
  if (l && phEl && l.sec.name === c.name) {
    const cell = l.cells[c.step];
    if (cell) { phEl.style.left = (cell.offsetLeft + cell.offsetWidth * frac) + 'px'; phEl.classList.add('show'); }
  } else if (phEl) phEl.classList.remove('show');
}

// ---------------------------------------------------------------- 7. notifications + state
function notify(action, summary, data) { try { mup.notifyInteraction(action, summary, data); } catch (e) { /* host not connected */ } }
const batch = { taps: {}, tapTimer: null, tapFirst: 0, edits: {}, editTimer: null, tempoTimer: null };
function userTapPad(name) {
  ensureAudio();
  auditionPad(name, 0.8);
  flashPad(name, 120);
  batch.taps[name] = (batch.taps[name] || 0) + 1;
  if (!batch.tapFirst) batch.tapFirst = Date.now();
  clearTimeout(batch.tapTimer);
  batch.tapTimer = setTimeout(flushTaps, Date.now() - batch.tapFirst > 3000 ? 0 : 1100);
}
function flushTaps() {
  const taps = batch.taps; batch.taps = {}; batch.tapFirst = 0; clearTimeout(batch.tapTimer);
  const parts = Object.entries(taps).map(([p, n]) => `${p} x${n}`);
  if (!parts.length) return;
  notify('pad-tap', `User tapped pads live: ${parts.join(', ')} (audition only, not recorded in the song)`, { taps });
}
function noteEdit(sec, pad, kind, delta) {
  const key = sec.name;
  const e = batch.edits[key] || (batch.edits[key] = { sec, lanes: {} });
  const l = e.lanes[pad] || (e.lanes[pad] = { on: 0, off: 0, mute: null, added: false });
  if (kind === 'step') { if (delta > 0) l.on++; else l.off++; }
  else if (kind === 'mute') l.mute = delta === 1;
  else if (kind === 'add') l.added = true;
  clearTimeout(batch.editTimer);
  batch.editTimer = setTimeout(flushEdits, 1500);
}
function flushEdits() {
  const edits = batch.edits; batch.edits = {}; clearTimeout(batch.editTimer);
  for (const e of Object.values(edits)) {
    const sec = getSection(e.sec.name) || e.sec;
    const parts = [], now = {};
    for (const [pad, l] of Object.entries(e.lanes)) {
      const bits = [];
      if (l.added) bits.push('added the lane');
      if (l.on) bits.push(`+${l.on} step${l.on > 1 ? 's' : ''}`);
      if (l.off) bits.push(`-${l.off} step${l.off > 1 ? 's' : ''}`);
      if (l.mute !== null) bits.push(l.mute ? 'muted' : 'unmuted');
      parts.push(`${pad} ${bits.join(' ')}`);
      if (sec.lanes[pad]) now[pad] = encode(sec.lanes[pad].steps, sec.spb, sec.lanes[pad].literal);
    }
    const shown = Object.entries(now).slice(0, 3).map(([p, s]) => `${p}: ${s.length > 70 ? s.slice(0, 70) + '...' : s}`).join(' | ');
    notify('step-edit', `User edited the step grid of section "${sec.name}": ${parts.join('; ')}.${shown ? ' Now ' + shown : ''}`, { section: sec.name, lanes: now });
  }
}
function stateSummary() {
  const head = `${bpm} BPM, swing ${swing}`;
  const playing = tr.playing ? ` Playing${tr.cur ? ` bar ${currentBar()}/${totalBars()} (${tr.cur.name})` : ''}${song.loop ? ', looping' : ''}.` : ' Stopped.';
  return `Sound Pad: ${head}. Song: ${songLine()}.${playing}`;
}
function serialise() {
  return {
    bpm, swing, volume, loop: song.loop, order: song.order.slice(),
    sections: song.sections.map((s) => ({ name: s.name, bars: s.bars, spb: s.spb, sv: s.vol, lanes: Object.fromEntries(laneNames(s).map((p) => [p, { p: encode(s.lanes[p].steps, s.spb, s.lanes[p].literal), n: s.lanes[p].notes, v: s.lanes[p].volume, m: s.lanes[p].mute }])) })),
    playing: tr.playing
  };
}
function restore(d) {
  if (!d || !Array.isArray(d.sections)) return;
  const warns = [], used = new Set(), secs = [];
  for (const s of d.sections) {
    const tracks = {};
    for (const [p, l] of Object.entries(s.lanes || {})) tracks[p] = { pattern: l.p, notes: l.n || undefined, volume: l.v == null ? undefined : l.v, mute: !!l.m };
    const sec = buildSection({ name: s.name, bars: s.bars, tracks }, s.spb || 16, undefined, secs.length, warns, used);
    sec.vol = typeof s.sv === 'number' ? s.sv : null;
    secs.push(sec);
  }
  song = { sections: secs, order: (d.order || secs.map((s) => s.name)).filter((n) => secs.some((s) => s.name === n)), loop: !!d.loop };
  if (typeof d.bpm === 'number') bpm = d.bpm;
  if (typeof d.swing === 'number') swing = d.swing;
  if (typeof d.volume === 'number') volume = d.volume;
}
let stateTimer = null, lastStateAt = 0;
function scheduleState(now) {
  clearTimeout(stateTimer);
  const wait = now ? 0 : Math.max(350, 600 - (Date.now() - lastStateAt));
  stateTimer = setTimeout(() => { lastStateAt = Date.now(); try { mup.updateState(stateSummary(), serialise()); } catch (e) { /* ignore */ } }, wait);
}
setInterval(() => { if (tr.playing && tr.cur && Date.now() - lastStateAt > 2500) scheduleState(true); }, 1000);

// ---------------------------------------------------------------- toolbar wiring (user actions)
function userStart() {
  if (!song.order.length) { setStatus(['沒有節奏可播放'], false); return; }
  startTransport({ sync: 'now' });
  notify('play', `User started playback (${totalBars()} bars at ${bpm} BPM${song.loop ? ', looping' : ''})`, { bpm, bars: totalBars() });
  scheduleState(true);
}
function userStop() {
  const bar = currentBar();
  if (stopTransport('user')) notify('stop', `User stopped playback at bar ${bar}/${totalBars()}`, { bar });
}
els.play.addEventListener('click', () => { ensureAudio(); if (tr.playing) userStop(); else userStart(); });
function commitTempoNotify() {
  clearTimeout(batch.tempoTimer);
  batch.tempoTimer = setTimeout(() => { notify('tempo', `User set tempo to ${bpm} BPM, swing ${swing}`, { bpm, swing }); scheduleState(); }, 700);
}
function setBpmUI(v) {
  const n = Math.max(30, Math.min(300, Math.round(toNum(v))));
  if (!isFinite(n)) { els.bpmInput.value = String(bpm); return; }
  bpm = n; els.bpmInput.value = String(bpm); commitTempoNotify();
}
els.bpmInput.addEventListener('change', () => setBpmUI(els.bpmInput.value));
els.bpmInput.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') els.bpmInput.blur(); });
$('bpmDown').addEventListener('click', () => setBpmUI(bpm - (bpm > 60 ? 1 : 1)));
$('bpmUp').addEventListener('click', () => setBpmUI(bpm + 1));
els.swing.addEventListener('input', () => { swing = Math.round(+els.swing.value) / 100; commitTempoNotify(); readoutSync(); });
els.vol.addEventListener('input', () => { masterVolume = +els.vol.value / 100; if (master) master.gain.value = masterVolume; readoutSync(); });
els.loop.addEventListener('click', () => { song.loop = !song.loop; els.loop.setAttribute('aria-pressed', String(song.loop)); readoutSync(); notify('loop', `User turned looping ${song.loop ? 'on' : 'off'}`, { loop: song.loop }); scheduleState(); });
els.clear.addEventListener('click', () => {
  if (!song.sections.length) return;
  const was = songLine();
  clearSongNow(); notify('clear', `User cleared the song (was ${was})`, {});
});
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && (e.target === document.body || e.target === document.documentElement)) { e.preventDefault(); els.play.click(); }
});
window.addEventListener('blur', () => { paint.active = false; });
new ResizeObserver(() => fitLaneHeight()).observe(els.seq);

// ---- the more menu, the add-track menu and the pads toggle (display only)
els.more.addEventListener('click', (e) => {
  e.stopPropagation();
  if (els.menu.classList.contains('open')) { closeMenus(); return; }
  closeMenus(); readoutSync(); placeMenu(els.menu, els.more, true); els.more.setAttribute('aria-expanded', 'true');
});
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.menu') && !e.target.closest('#moreBtn') && !e.target.closest('.add-lane')) closeMenus(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenus(); });
els.menuSwing.addEventListener('input', () => { els.swing.value = els.menuSwing.value; els.swing.dispatchEvent(new Event('input')); });
els.menuVol.addEventListener('input', () => { els.vol.value = els.menuVol.value; els.vol.dispatchEvent(new Event('input')); });
els.menuLoop.addEventListener('click', () => { els.loop.click(); });
els.clear.addEventListener('click', () => closeMenus());
els.padToggle.addEventListener('click', () => { padsOverride = !padsOpen(); applyPadsOpen(); });
window.addEventListener('resize', () => { closeMenus(); applyPadsOpen(); });

function clearSongNow() {
  if (tr.playing) stopTransport('cleared');
  song = { sections: [], order: [], loop: false }; viewName = null;
  renderAll(); scheduleState(true);
}

// ---------------------------------------------------------------- 8. MUP functions
const ok = (text, data) => ({ content: [{ type: 'text', text }].concat(data ? [{ type: 'data', data }] : []), isError: false });
const fail = (text) => ({ content: [{ type: 'text', text: 'Error: ' + text }], isError: true });
function reg(name, example, handler) {
  mup.registerFunction(name, async (rawArgs, source) => {
    const ai = source !== 'user';
    callerLlm = source === 'llm';   // display only: the AI's mark is drawn for model calls
    const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};
    try { return await handler(args, ai); }
    catch (e) {
      if (e instanceof UserError) return fail(e.message + (example ? ` Example: ${example}` : ''));
      console.warn('sound-pad: unexpected failure in ' + name, e);
      return fail(`${name} could not be completed because of an unexpected problem; nothing was changed. Check the arguments against the schema. Example: ${example}`);
    }
    finally { callerLlm = false; }
  });
}
const audioNote = () => (audioRunning() ? '' : ' Note: the browser has not unlocked audio yet (the user must click the panel once); the sequencer and visuals still run.');
const tempoText = () => `${bpm} BPM, swing ${swing}, one bar = ${Math.round(barSec() * 1000)} ms`;
function applyTempoArgs(a) {
  const nb = a.bpm !== undefined && a.bpm !== null ? parseBpm(a.bpm) : null;
  const ns = a.swing !== undefined && a.swing !== null ? parseSwing(a.swing) : null;
  return () => { if (nb !== null) bpm = nb; if (ns !== null) swing = ns; els.bpmInput.value = String(bpm); els.swing.value = String(Math.round(swing * 100)); };
}
function lanesSummary(sec) {
  return laneNames(sec).map((p) => { const l = sec.lanes[p]; return `${p} ${hitCount(l.steps)} hit${hitCount(l.steps) === 1 ? '' : 's'}${l.notes ? ' (notes ' + l.notes.map((m) => m.map(midiName).join('+')).join(' ') + ')' : ''}${l.mute ? ' (muted)' : ''}`; }).join('; ') || 'no tracks';
}
const warnTail = (w) => (w.length ? ` Adjusted: ${w.join('; ')}.` : '');
const EX_SONG = '{"bpm":170,"sections":[{"name":"groove","bars":4,"tracks":{"kick":"x.........x.....","snare":"....x.......x...","hihat":"x.x.x.x.x.x.x.x."}}],"play":true}';

reg('setBPM', '{"bpm":120,"swing":0}', (a, ai) => {
  // As in the original panel, a call without a bpm sets the default tempo of 120.
  const noBpm = a.bpm === undefined || a.bpm === null || a.bpm === 0 || a.bpm === '';
  const apply = applyTempoArgs(noBpm ? { ...a, bpm: 120 } : a);
  apply();
  if (!ai) commitTempoNotify();
  scheduleState();
  markSettings(a.swing !== undefined && a.swing !== null ? ['tempoBox', 'swingBox'] : ['tempoBox'], ['速度 ', sn(bpm), ' BPM'].concat(a.swing !== undefined && a.swing !== null ? [' · 擺動 ', sn(Math.round(swing * 100)), '%'] : []));
  return ok(`Tempo set: ${tempoText()}.${noBpm ? ' (no bpm was given, so the default 120 is used)' : ''}${tr.playing ? ' Playing; the new tempo applies from the next step.' : ''}`, { bpm, swing, barMs: Math.round(barSec() * 1000) });
});

function startFromHandler(a, ai, verb) {
  const sync = a.sync === 'bar' ? 'bar' : a.sync === undefined || a.sync === 'now' || a.sync === null ? 'now' : bad(`sync must be "now" or "bar" (got ${JSON.stringify(a.sync)}).`);
  const r = startTransport({ fromBar: a.fromBar !== undefined && a.fromBar !== null ? parseBars(a.fromBar, 'fromBar') : 1, loop: a.loop, sync });
  const inMs = Math.round((r.t0 - wall()) * 1000);
  return ok(`${verb} ${plural(totalBars(), 'bar')} at ${bpm} BPM (${songLine()}). Sound starts in ${inMs} ms${sync === 'bar' ? ' on the next bar line of the shared clock' : ''}; downbeat at wall-clock ${Math.round(r.t0 * 1000)} ms, bar = ${Math.round(barSec() * 1000)} ms, song length ${Math.round(totalBars() * barSec() * 1000)} ms${song.loop ? ' (looping)' : ''}.${audioNote()}`,
    { playing: true, bars: totalBars(), bpm, startsInMs: inMs, downbeatEpochMs: Math.round(r.t0 * 1000), barMs: Math.round(barSec() * 1000), loop: song.loop, audioReady: audioRunning() });
}

reg('setSong', EX_SONG, (a, ai) => {
  const warns = [];
  const doTempo = applyTempoArgs(a);
  const spb = parseSpb(a.stepsPerBar !== undefined && a.stepsPerBar !== null ? a.stepsPerBar : 16);
  let specs = a.sections;
  if (specs === undefined || specs === null) {
    if (a.tracks === undefined || a.tracks === null) bad('setSong needs `sections` (a list of {name, bars, tracks}) or, for one section, `tracks` (pad name -> pattern).');
    specs = [{ name: a.name, bars: a.bars, tracks: a.tracks }];
  } else if (!Array.isArray(specs)) {
    if (typeof specs === 'object' && specs.tracks !== undefined) specs = [specs]; else bad('sections must be a list of section objects, e.g. [{"name":"groove","bars":4,"tracks":{"kick":"x...x..."}}].');
  }
  if (!specs.length) bad('sections is empty. Give at least one section, or call clearSong to erase the song.');
  if (specs.length > 32) bad('at most 32 sections are supported.');
  let vol = null; if (a.volume !== undefined && a.volume !== null) vol = parseVol(a.volume);
  const used = new Set();
  const sections = specs.map((s, i) => buildSection(s, spb, undefined, i, warns, used, true));
  let order = sections.map((s) => s.name);
  if (a.order !== undefined && a.order !== null) {
    if (!Array.isArray(a.order) || !a.order.length) bad(`order must be a list of section names, e.g. ${JSON.stringify(order)}.`);
    if (a.order.length > 256) bad('order is too long (max 256 entries).');
    order = a.order.map((n) => {
      const f = sections.find((s) => s.name.toLowerCase() === String(n).trim().toLowerCase());
      if (!f) bad(`order refers to an unknown section ${JSON.stringify(n)}. Sections: ${sections.map((s) => s.name).join(', ')}.`);
      return f.name;
    });
  }
  if (a.sync !== undefined && a.sync !== null && a.sync !== 'now' && a.sync !== 'bar') bad(`sync must be "now" or "bar" (got ${JSON.stringify(a.sync)}).`);
  const sync = a.sync === 'bar' ? 'bar' : 'now';
  // commit
  const wasPlaying = tr.playing;
  if (wasPlaying) killTransport(true);
  doTempo(); if (vol !== null) volume = vol;
  song = { sections, order, loop: a.loop !== undefined && a.loop !== null ? !!a.loop : false };
  viewName = sections[0].name; followPlay = true;
  renderAll();
  const written = [...new Set(sections.flatMap(laneNames))];
  if (ai) highlightAi(null, written, ['寫入 ', sn(totalBars()), ' 小節 · ', sn(written.length), ' 音軌']);
  scheduleState(true);
  const lines = sections.map((s) => `${s.name}: ${plural(s.bars, 'bar')}, ${s.spb} steps/bar; ${lanesSummary(s)}`);
  let text = `Song written: ${plural(totalBars(), 'bar')} at ${bpm} BPM, swing ${swing}, ${spb} steps per bar. Play order: ${order.join(' > ')}${song.loop ? ' (loops)' : ''}. ${lines.join(' | ')}.${warnTail(warns)}`;
  const wantPlay = a.play === true || (a.play === undefined && wasPlaying);
  if (wantPlay) {
    const r = startTransport({ sync });
    text += ` Playing: sound starts in ${Math.round((r.t0 - wall()) * 1000)} ms${sync === 'bar' ? ' on the next bar line' : ''}; the song is ${Math.round(totalBars() * barSec() * 1000)} ms long.${audioNote()}`;
  } else {
    if (wasPlaying) { setPlayUI(false); emit('playback-end', { bars: totalBars(), reason: 'replaced' }); }
    text += ' Not playing yet; call startPlayback to hear it.';
  }
  return ok(text, { bars: totalBars(), bpm, swing, stepsPerBar: spb, order, playing: tr.playing, tracks: written });
});

reg('playBars', '{"tracks":{"kick":"x...x...","snare":"..x...x."},"bars":4}', (a, ai) => {
  const warns = [];
  if (a.tracks === undefined || a.tracks === null) bad('playBars needs `tracks`: a map of pad name -> pattern string.');
  const spb = parseSpb(a.stepsPerBar !== undefined && a.stepsPerBar !== null ? a.stepsPerBar : 8);
  const bars = a.bars !== undefined && a.bars !== null ? parseBars(a.bars) : 4;
  // As in the original panel, every playBars call carries its own level: 0.7 unless it says otherwise.
  const vol = a.volume !== undefined && a.volume !== null ? parseVol(a.volume) : 0.7;
  const queue = tr.playing && !tr.finishing;
  const used = new Set(song.sections.map((s) => s.name.toLowerCase()));
  if (!queue) used.clear();
  const sec = buildSection({ name: a.name, bars, tracks: a.tracks }, spb, bars, 0, warns, used, false, true);
  sec.vol = vol;
  let text;
  if (queue) {
    sec.reanchor = true;
    song.sections.push(sec); song.order.push(sec.name);
    renderTimeline(); refreshPadUsed();
    text = `Queued section ${sec.name}: ${plural(sec.bars, 'bar')} (${Math.round(sec.bars * barSec() * 1000)} ms) after the current pattern at ${bpm} BPM. Song is now ${plural(totalBars(), 'bar')}.`;
  } else {
    song = { sections: [sec], order: [sec.name], loop: false };
    viewName = sec.name; renderAll();
    const r = startTransport({ sync: 'now' });
    text = `Playing section ${sec.name}: ${plural(sec.bars, 'bar')} at ${bpm} BPM, ${spb} steps per bar (${Math.round(sec.bars * barSec() * 1000)} ms). ${lanesSummary(sec)}.${audioNote()}`;
  }
  text += warnTail(warns);
  if (ai) highlightAi(queue ? [] : null, laneNames(sec), [queue ? '接上 ' : '寫入 ', sn(sec.bars), ' 小節 · ', sn(laneNames(sec).length), ' 音軌']);
  scheduleState(true);
  return ok(text, { section: sec.name, bars: sec.bars, durationMs: Math.round(sec.bars * barSec() * 1000), bpm, stepsPerBar: spb, queued: queue, totalBars: totalBars() });
});

reg('setTrack', '{"pad":"hihat","pattern":"x.x.x.x.x.x.x.xx","section":"groove"}', (a, ai) => {
  if (typeof a.pad !== 'string') bad(`setTrack needs "pad" (${PAD_LIST}).`);
  const pad = padOrFail(a.pad);
  const warns = [];
  let sec = a.section !== undefined && a.section !== null ? getSection(a.section) : viewSection();
  if (a.section !== undefined && a.section !== null && !sec) bad(`there is no section named ${JSON.stringify(a.section)}. Sections: ${song.sections.map((s) => s.name).join(', ') || '(none; write a song with setSong first, or omit "section" to create one)'}.`);
  const spec = { pattern: a.pattern, hits: a.hits, beats: a.beats, volume: a.volume, notes: a.notes, mute: a.mute };
  Object.keys(spec).forEach((k) => spec[k] === undefined && delete spec[k]);
  if (!Object.keys(spec).length) bad('setTrack needs at least one of pattern, hits, beats, volume, notes or mute.');
  const lane = readLane(pad, spec, warns);
  if (a.notes !== undefined && !PITCHED.includes(pad)) warns.push(`notes ignored (${pad} is not pitched)`);
  let created = false;
  if (!sec) {
    const bars = lane.kind ? rawBarsNeeded(lane, 16) : 1;
    sec = { name: 'A', bars: Math.min(bars, 64), spb: 16, lanes: {} };
    song = { sections: [sec], order: [sec.name], loop: false }; created = true;
  }
  const exists = !!sec.lanes[pad];
  const target = sec.lanes[pad] || { steps: new Array(sec.bars * sec.spb).fill(0), notes: null, volume: null, mute: false };
  if (lane.kind) { target.steps = fitLane(pad, lane, sec.spb, sec.bars, warns); target.literal = false; }
  if (lane.vol !== null) target.volume = lane.vol;
  if (spec.notes !== undefined) target.notes = lane.notes;
  if (lane.mute !== null) target.mute = lane.mute;
  sec.lanes[pad] = target;
  if (!getSection(viewName) || (a.section && !tr.playing)) viewName = sec.name;
  renderAll();
  if (ai) { highlightAi([sec.name], [pad], ['更新 ', pad, ' · ', sec.name]); Object.keys(laneEls).forEach((p) => { if (p !== pad && laneEls[p]) laneEls[p].row.classList.remove('ai-new'); }); }
  scheduleState(true);
  return ok(`${created ? 'Created section A and ' : ''}${exists ? 'Updated' : 'Added'} ${pad} in section ${sec.name} (${plural(sec.bars, 'bar')} x ${sec.spb} steps): ${encode(target.steps, sec.spb, target.literal)} (${hitCount(target.steps)} hits${target.volume != null ? ', volume ' + target.volume : ''}${target.notes ? ', notes ' + target.notes.map((m) => m.map(midiName).join('+')).join(' ') : ''}${target.mute ? ', muted' : ''}).${warnTail(warns)}${tr.playing ? ' Playing; the change is audible from the next steps.' : ''}`,
    { section: sec.name, pad, pattern: encode(target.steps, sec.spb, target.literal) });
});

reg('startPlayback', '{"sync":"bar"}', (a, ai) => {
  if (!song.order.length) bad('there is no song to play yet. Write one first with setSong, e.g. ' + EX_SONG);
  return startFromHandler(a, ai, 'Playing');
});

reg('play', '{"pad":"kick","volume":0.8}', (a, ai) => {
  if (typeof a.pad !== 'string') bad(`play needs "pad" (${PAD_LIST}).`);
  const pad = padOrFail(a.pad);
  const vol = a.volume !== undefined && a.volume !== null ? parseVol(a.volume) : 0.8;
  let midi = null;
  if (a.note !== undefined && a.note !== null) {
    if (!PITCHED.includes(pad)) bad(`${pad} is a drum pad and has no pitch; note only works for ${PITCHED.join(', ')}.`);
    midi = parsePitch(a.note, pad);
    if (!midi) bad(`could not read the note ${JSON.stringify(a.note)}. Use a note name (E1, Bb2, F#3), a MIDI number, or for brass/stab a chord name (Am7).`);
  }
  const sounded = auditionPad(pad, vol, midi);
  flashPad(pad, 220);
  return ok(`Played ${pad}${midi ? ' (' + midi.map(midiName).join('+') + ')' : ''} at volume ${vol}.${sounded ? '' : audioNote() || ' Audio is not available in this browser.'}`);
});

reg('stop', '{}', (a, ai) => {
  const was = stopTransport('stopped');
  return ok(was ? `Stopped and rewound. The song (${songLine()}) is still loaded; startPlayback plays it again.` : `Nothing was playing. ${song.order.length ? 'The song (' + songLine() + ') is loaded.' : 'No song is loaded.'}`, { playing: false });
});

reg('getState', '{}', () => {
  const bar = tr.playing && tr.cur ? currentBar() : null;
  const sections = song.sections.map((s) => ({ name: s.name, bars: s.bars, stepsPerBar: s.spb, tracks: Object.fromEntries(laneNames(s).map((p) => [p, { pattern: encode(s.lanes[p].steps, s.spb, s.lanes[p].literal), ...(s.lanes[p].volume != null ? { volume: s.lanes[p].volume } : {}), ...(s.lanes[p].notes ? { notes: s.lanes[p].notes.map((m) => m.map(midiName).join('+')) } : {}), ...(s.lanes[p].mute ? { muted: true } : {}) }])) }));
  const lines = song.sections.map((s) => `[${s.name}] ${plural(s.bars, 'bar')} x ${s.spb} steps\n` + laneNames(s).map((p) => `  ${p.padEnd(8)} ${encode(s.lanes[p].steps, s.spb, s.lanes[p].literal)}${s.lanes[p].notes ? '  notes ' + s.lanes[p].notes.map((m) => m.map(midiName).join('+')).join(' ') : ''}${s.lanes[p].volume != null ? '  vol ' + s.lanes[p].volume : ''}${s.lanes[p].mute ? '  MUTED' : ''}`).join('\n'));
  const text = `Sound Pad: ${tempoText()}. ${song.order.length ? `Song ${totalBars()} bars, order ${song.order.join(' > ')}${song.loop ? ' (loops)' : ''}.` : 'The song is empty.'} ${tr.playing ? `PLAYING${bar ? ` at bar ${bar}/${totalBars()} in section ${tr.cur.name}` : ''}.` : 'Stopped.'} Audio ${audioRunning() ? 'enabled' : 'not unlocked yet (needs a user click)'}.${lines.length ? '\n' + lines.join('\n') : ''}`;
  return ok(text, { bpm, swing, volume, loop: song.loop, playing: tr.playing, bar, totalBars: totalBars(), order: song.order, audioReady: audioRunning(), sections });
});

reg('clearSong', '{}', () => {
  const had = song.sections.length > 0;
  clearSongNow();
  return ok(had ? 'Song erased. Tempo and swing are kept. Write a new one with setSong.' : 'The song was already empty.');
});

reg('setPadColors', '{"colors":{"kick":"#e53e3e","bass":null}}', (a) => {
  const colors = a.colors;
  if (!colors || typeof colors !== 'object' || Array.isArray(colors)) bad('colors must be an object mapping pad name to a CSS colour, e.g. {"kick":"#e53e3e","bass":null}.');
  const done = [], reset = [];
  const plan = [];
  for (const [name, color] of Object.entries(colors)) {
    const pad = padOrFail(name);
    if (color === null || color === '' || color === 'default') { plan.push([pad, null]); continue; }
    if (typeof color !== 'string' || !(window.CSS && CSS.supports('color', color))) bad(`${JSON.stringify(color)} is not a CSS colour for ${pad}. Use a hex colour such as "#e53e3e" (or null to reset).`);
    plan.push([pad, color]);
  }
  if (!plan.length) bad('colors is empty. Example: {"colors":{"kick":"#e53e3e"}}.');
  for (const [pad, color] of plan) { if (color) { padColors[pad] = color; done.push(pad); } else { delete padColors[pad]; reset.push(pad); } }
  applyColors();
  if (callerLlm) { const names = [...done, ...reset]; restartMark(names.map((p) => padEls[p]).filter(Boolean)); clearTimeout(aiTimer); setStatus(['改了 ', sn(names.length), ' 個顏色'], true); aiTimer = setTimeout(() => { document.querySelectorAll('.ai-new').forEach((e) => e.classList.remove('ai-new')); }, 2900); }
  return ok(`Colours updated: ${done.length ? 'set ' + done.join(', ') : ''}${done.length && reset.length ? '; ' : ''}${reset.length ? 'reset ' + reset.join(', ') : ''}.`);
});

// ---------------------------------------------------------------- 9. lifecycle
buildPads();
renderAll();
requestAnimationFrame(frame);
mup.onReady((params) => {
  if (params && params.theme === 'dark') document.body.classList.add('dark');
  ensureAudio(); // create (and, where the browser allows, start) the audio clock early so the first notes are on time
  const saved = params && params.savedState;
  if (saved && typeof saved === 'object' && Array.isArray(saved.sections)) { try { restore(saved); viewName = null; renderAll(); } catch (e) { /* ignore a bad saved state */ } }
  mup.updateState(stateSummary(), serialise());
});
mup.onThemeChange((theme) => { document.body.classList.toggle('dark', theme === 'dark'); });
