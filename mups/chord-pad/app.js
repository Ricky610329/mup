'use strict';
// =====================================================================
// Chord Pad: chord + melody instrument shared by a user and an AI.
// Sections: 1 theory/parsing  2 audio engine  3 voices  4 song model  5 transport
//           6 UI  7 notifications/state  8 MUP functions  9 lifecycle
// =====================================================================

// ---------------------------------------------------------------- 1. theory
const NOTE_BASE = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const midiName = (m, flats) => (flats ? FLATS : SHARPS)[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
const midiFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);
const ROOT_COLORS = { C: '#e53e3e', D: '#dd6b20', E: '#d69e2e', F: '#38a169', G: '#3182ce', A: '#5a67d8', B: '#805ad5' };
const pcColor = (m) => ROOT_COLORS[SHARPS[((m % 12) + 12) % 12].charAt(0)] || '#2563eb';
const accOf = (s) => (s === '#' || s === '♯' ? 1 : s === 'b' || s === '♭' ? -1 : 0);
class UserError extends Error {}
const bad = (msg) => { throw new UserError(msg); };
const toNum = (v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);

// Note token -> MIDI number or null. "C4", "eb3", "F#5", "C" (default octave), "60".
function parseNote(tok, defOct) {
  if (typeof tok === 'number') return isFinite(tok) && tok >= 12 && tok <= 120 ? Math.round(tok) : null;
  const s = String(tok).trim();
  if (/^\d{2,3}$/.test(s)) { const n = parseInt(s, 10); return n >= 12 && n <= 120 ? n : null; }
  const m = /^([A-Ga-g])([#b♯♭]?)(-?\d)?$/.exec(s);
  if (!m) return null;
  const oct = m[3] === undefined ? defOct : parseInt(m[3], 10);
  const midi = (oct + 1) * 12 + NOTE_BASE[m[1].toLowerCase()] + accOf(m[2]);
  return midi >= 12 && midi <= 120 ? midi : null;
}
const CQ = {};
function defQ(names, iv) { names.forEach((n) => { CQ[n] = iv; }); }
defQ(['', 'maj', 'M', 'major'], [0, 4, 7]);
defQ(['m', 'min', '-', 'minor', 'mi'], [0, 3, 7]);
defQ(['7', 'dom7'], [0, 4, 7, 10]);
defQ(['maj7', 'M7', 'Δ', 'Δ7', '△', '△7', 'ma7'], [0, 4, 7, 11]);
defQ(['m7', 'min7', '-7', 'mi7'], [0, 3, 7, 10]);
defQ(['mmaj7', 'mM7', 'minmaj7', 'm(maj7)'], [0, 3, 7, 11]);
defQ(['dim', 'o', '°'], [0, 3, 6]);
defQ(['dim7', 'o7', '°7'], [0, 3, 6, 9]);
defQ(['m7b5', 'min7b5', 'ø', 'ø7'], [0, 3, 6, 10]);
defQ(['aug', '+', 'aug5'], [0, 4, 8]);
defQ(['aug7', '+7', '7#5'], [0, 4, 8, 10]);
defQ(['sus2'], [0, 2, 7]);
defQ(['sus4', 'sus'], [0, 5, 7]);
defQ(['7sus4', '7sus'], [0, 5, 7, 10]);
defQ(['6', 'maj6'], [0, 4, 7, 9]);
defQ(['m6', 'min6'], [0, 3, 7, 9]);
defQ(['69', '6/9', '6add9'], [0, 4, 7, 9, 14]);
defQ(['9', 'dom9'], [0, 4, 7, 10, 14]);
defQ(['m9', 'min9', '-9'], [0, 3, 7, 10, 14]);
defQ(['maj9', 'M9'], [0, 4, 7, 11, 14]);
defQ(['9sus4'], [0, 5, 7, 10, 14]);
defQ(['11'], [0, 4, 7, 10, 14, 17]);
defQ(['m11', 'min11'], [0, 3, 7, 10, 14, 17]);
defQ(['13'], [0, 4, 7, 10, 14, 21]);
defQ(['add9'], [0, 4, 7, 14]);
defQ(['madd9'], [0, 3, 7, 14]);
defQ(['5'], [0, 7]);
defQ(['7b9'], [0, 4, 7, 10, 13]);
defQ(['7#9'], [0, 4, 7, 10, 15]);
defQ(['7b5'], [0, 4, 6, 10]);
const QUALITY_HELP = 'major (C), m, 7, maj7, m7, dim, dim7, m7b5, aug, sus2, sus4, 6, m6, 9, m9, maj9, 11, 13, add9, 5, 7b9, 7#9';
function qualityIntervals(q0, warns, whole) {
  const q = q0.replace(/[()\s,]/g, '');
  if (CQ[q]) return CQ[q];
  if (q.length > 2 && CQ[q.toLowerCase()]) return CQ[q.toLowerCase()];
  warns.push(`${whole}: unknown chord type "${q0}" (known: ${QUALITY_HELP}); played as ${/^(m|min|-)/.test(q) && !/^maj/i.test(q) ? 'minor' : 'major'}`);
  return /^(m|min|-)/.test(q) && !/^maj/i.test(q) ? CQ.m : CQ[''];
}
function keyInfo(k) {
  const m = /^([A-Ga-g])([#b♯♭]?)s*(m|min|minor|maj|major)?$/.exec(String(k || '').trim());
  if (!m) return null;
  const pc = (NOTE_BASE[m[1].toLowerCase()] + accOf(m[2]) + 12) % 12;
  const minor = !!m[3] && /^m(in|inor)?$/.test(m[3]);
  const explicit = m[2] ? accOf(m[2]) < 0 : null;
  const flats = explicit !== null ? explicit : (minor ? [2, 7, 0, 5, 10, 3] : [5, 10, 3, 8, 1, 6]).includes(pc);
  return { pc, minor, flats };
}
// Roman numeral -> chord symbol in the given key
function romanToSymbol(tok, key) {
  const m = /^([b#♭♯]?)(VII|VI|IV|V|III|II|I|vii|vi|iv|v|iii|ii|i)([°oø+]?)(.*)$/.exec(tok);
  if (!m) return null;
  const k = keyInfo(key);
  if (!k) bad(key ? `the key ${JSON.stringify(key)} was not understood; use a key such as "C", "Bb", "F#m" or "Am" (needed for the roman numeral chord ${JSON.stringify(tok)}).` : `chord ${JSON.stringify(tok)} is a roman numeral, which needs a key such as "C" or "Am" (parameter key).`);
  const degs = { i: 0, ii: 1, iii: 2, iv: 3, v: 4, vi: 5, vii: 6 };
  const idx = degs[m[2].toLowerCase()];
  const scale = k.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  const pc = (k.pc + scale[idx] + accOf(m[1]) + 12) % 12;
  const upper = m[2] === m[2].toUpperCase();
  const rest = m[4] || '';
  let q;
  if (m[3] === '°' || m[3] === 'o' || /^dim/.test(rest)) q = /7/.test(rest) ? 'dim7' : 'dim';
  else if (m[3] === 'ø') q = 'm7b5';
  else if (m[3] === '+') q = 'aug';
  else if (/^(maj7|M7|Δ)/.test(rest)) q = upper ? 'maj7' : 'mmaj7';
  else if (/^sus/.test(rest)) q = rest;
  else q = (upper ? '' : 'm') + rest;
  return (k.flats ? FLATS : SHARPS)[pc] + q;
}
function noteOctaveFor(pc, octave) { return octave != null ? (octave + 1) * 12 + pc : 53 + ((pc - 5 + 12) % 12); }
const NOTE_LIKE = /^[A-Ga-g][#b♯♭]?-?[0-4]$/;
// A chord spec (string symbol, list of notes, roman numeral) -> {name, midis, rest?}
function parseChord(spec, ctxo) {
  const o = ctxo || {}, warns = o.warns || [];
  if (Array.isArray(spec)) {
    if (!spec.length) bad('a chord given as a list of notes must not be empty, e.g. ["C4","E4","G4"].');
    const midis = spec.map((n) => { const m = parseNote(n, 4); if (m === null) bad(`could not read the note ${JSON.stringify(n)} in a chord list; use names like C4, Eb3, F#5 or MIDI numbers.`); return m; });
    return { name: detectChord(midis) || midis.map((m) => midiName(m)).join(' '), midis: midis.slice().sort((a, b) => a - b) };
  }
  if (typeof spec === 'number') { const m = parseNote(spec, 4); if (m === null) bad(`${spec} is not a usable MIDI note (12-120).`); return { name: midiName(m), midis: [m] }; }
  if (typeof spec !== 'string' || !spec.trim()) bad(`a chord must be a name such as "Am7" or a list of notes, got ${JSON.stringify(spec)}.`);
  let s = spec.trim();
  if (/^(-|rest|r|n\.?c\.?|none)$/i.test(s)) return { name: '', midis: [], rest: true };
  if (/\s/.test(s) && s.split(/\s+/).every((t) => parseNote(t, 4) !== null && /\d/.test(t))) return parseChord(s.split(/\s+/), o);
  let sym = s.replace('6/9', '69');
  const rom = /^[b#♭♯]?(VII|VI|IV|V|III|II|I|vii|vi|iv|v|iii|ii|i)([°oø+]?)/.test(s) ? romanToSymbol(s, o.key) : null;
  if (rom) sym = rom;
  if (NOTE_LIKE.test(sym) && !/^[A-Ga-g][#b]?[5]$/.test(sym)) bad(`${JSON.stringify(spec)} looks like a single note, not a chord name. Use a chord name (C, Am7) or, for a chord made of notes, a list such as ["C4","E4","G4"].`);
  const m = /^([A-Ga-g])([#b♯♭]?)([^/]*)(?:\/([A-Ga-g])([#b♯♭]?))?$/.exec(sym);
  if (!m) bad(`could not read the chord ${JSON.stringify(spec)}. Chord names look like C, Am, F#m7, Bb, Cmaj7, G7, Dsus4, Bdim, E7#9, G/B (supported types: ${QUALITY_HELP}).`);
  const pc = (NOTE_BASE[m[1].toLowerCase()] + accOf(m[2]) + 12) % 12;
  const iv = qualityIntervals(m[3], warns, spec);
  const root = noteOctaveFor(pc, o.octave != null ? o.octave : null);
  let midis = iv.map((i) => root + i);
  if (m[4]) {
    const bpc = (NOTE_BASE[m[4].toLowerCase()] + accOf(m[5]) + 12) % 12;
    midis = midis.filter((x) => ((x % 12) + 12) % 12 !== bpc);
    let b = midis[0] - 1; while (((b % 12) + 12) % 12 !== bpc) b--;
    midis.unshift(b);
  }
  const display = rom ? sym : (m[1].toUpperCase() + m[2].replace('♯', '#').replace('♭', 'b') + m[3] + (m[4] ? '/' + m[4].toUpperCase() + m[5] : ''));
  return { name: display, midis, root: pc };
}
const TEMPLATES = [['', [0, 4, 7]], ['m', [0, 3, 7]], ['7', [0, 4, 7, 10]], ['maj7', [0, 4, 7, 11]], ['m7', [0, 3, 7, 10]], ['dim', [0, 3, 6]], ['dim7', [0, 3, 6, 9]], ['m7b5', [0, 3, 6, 10]], ['aug', [0, 4, 8]], ['sus2', [0, 2, 7]], ['sus4', [0, 5, 7]], ['6', [0, 4, 7, 9]], ['m6', [0, 3, 7, 9]], ['add9', [0, 2, 4, 7]], ['5', [0, 7]]];
function detectChord(midis) {
  const pcs = [...new Set(midis.map((m) => ((m % 12) + 12) % 12))];
  if (pcs.length < 2) return null;
  const low = ((Math.min(...midis) % 12) + 12) % 12;
  const order = [low, ...pcs.filter((p) => p !== low)];
  for (const root of order) {
    const set = pcs.map((p) => (p - root + 12) % 12).sort((a, b) => a - b);
    for (const [name, iv] of TEMPLATES) {
      if (iv.length === set.length && iv.every((v, i) => v === set[i])) return SHARPS[root] + name + (root !== low ? '/' + SHARPS[low] : '');
    }
  }
  return null;
}
function parseArp(v, where) {
  if (v === undefined || v === null || v === false) return null;
  if (v === true) return 'up';
  const s = String(v).toLowerCase();
  if (s === 'up' || s === 'down' || s === 'updown') return s;
  if (s === 'true') return 'up';
  if (s === 'false' || s === 'none' || s === '') return null;
  return bad(`arpeggiate${where ? ' for ' + where : ''} must be true, "up", "down" or "updown" (got ${JSON.stringify(v)}).`);
}

// ---------------------------------------------------------------- 2. audio engine
let ctx = null, comp = null, shaper = null, master = null, analyser = null, dry = null, wet = null, inBus = null, liveBus = null, noiseBuf = null;
let masterVolume = 0.85, reverbAmt = 0.3;
let clockOffset = null;
const wall = () => (performance.timeOrigin + performance.now()) / 1000;
function makeImpulse(c, seconds, decay) {
  const len = Math.floor(c.sampleRate * seconds), buf = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch); let lp = 0;
    for (let i = 0; i < len; i++) { lp += ((Math.random() * 2 - 1) - lp) * (0.25 + 0.75 * (1 - i / len)); d[i] = lp * Math.pow(1 - i / len, decay) * 1.6; }
  }
  return buf;
}
function ensureAudio() {
  try {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC({ latencyHint: 'interactive' });
      inBus = ctx.createGain(); dry = ctx.createGain(); wet = ctx.createGain(); wet.gain.value = reverbAmt;
      const conv = ctx.createConvolver(); conv.buffer = makeImpulse(ctx, 2.2, 3);
      comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16; comp.knee.value = 10; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.2;
      shaper = ctx.createWaveShaper();
      const curve = new Float32Array(2048);
      for (let i = 0; i < curve.length; i++) { const x = (i / (curve.length - 1)) * 2 - 1; curve[i] = Math.tanh(x * 1.1) / Math.tanh(1.1); }
      shaper.curve = curve;
      master = ctx.createGain(); master.gain.value = masterVolume;
      analyser = ctx.createAnalyser(); analyser.fftSize = 1024;
      liveBus = ctx.createGain();
      liveBus.connect(inBus);
      inBus.connect(dry); inBus.connect(wet); wet.connect(conv); conv.connect(comp); dry.connect(comp);
      comp.connect(shaper); shaper.connect(master); master.connect(analyser); analyser.connect(ctx.destination);
      noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.5), ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      ctx.onstatechange = refreshAudioState;
    }
    if (ctx.state === 'suspended') { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); }
  } catch (e) { return ctx; }
  refreshAudioState();
  return ctx;
}
const audioRunning = () => !!ctx && ctx.state === 'running';
function refreshAudioState() { document.body.classList.toggle('need-gesture', !!ctx && ctx.state !== 'running' && !!tr && tr.playing); }
function updateClockOffset() {
  if (!audioRunning() || ctx.currentTime < 0.2) { clockOffset = null; return; } // not running, or the clock has only just started
  // Map wall-clock time to AudioContext time: read both clocks together and subtract the output latency
  // so that a note scheduled for wall time T is heard at T.
  const w1 = wall(), c = ctx.currentTime, w2 = wall();
  const lat = typeof ctx.outputLatency === 'number' && ctx.outputLatency < 0.5 ? ctx.outputLatency : (ctx.baseLatency || 0);
  const o = (c - lat) - (w1 + w2) / 2;
  // Slew slowly: currentTime advances in blocks, so only a large jump re-anchors; otherwise move at most 1 ms per tick.
  if (clockOffset === null || Math.abs(o - clockOffset) > 0.25) clockOffset = o;
  else clockOffset += Math.max(-0.001, Math.min(0.001, (o - clockOffset) * 0.05));
}
['pointerdown', 'keydown', 'touchstart'].forEach((ev) => document.addEventListener(ev, () => { if (ctx || tr.playing) ensureAudio(); }, { capture: true, passive: true }));
function makeBus() { if (!ensureAudio() || !ctx) return null; const g = ctx.createGain(); g.connect(inBus); return g; }
function fadeBus(bus) {
  if (!bus || !ctx) return;
  const t = ctx.currentTime;
  try { bus.gain.cancelScheduledValues(t); bus.gain.setTargetAtTime(0, t, 0.015); } catch (e) { /* ignore */ }
  setTimeout(() => { try { bus.disconnect(); } catch (e) { /* ignore */ } }, 500);
}

// ---------------------------------------------------------------- 3. voices
const VOICE_NAMES = ['piano', 'epiano', 'pad', 'organ', 'strings'];
const VOICE_LABEL = { piano: 'Piano', epiano: 'E.Piano', pad: 'Pad', organ: 'Organ', strings: 'Strings' };
const VOICE_DEFAULTS = { piano: { attack: 0.006, release: 0.35 }, epiano: { attack: 0.008, release: 0.4 }, pad: { attack: 0.3, release: 1.0 }, organ: { attack: 0.012, release: 0.06 }, strings: { attack: 0.15, release: 0.6 } };
const VOICE_ALIASES = { 'e.piano': 'epiano', 'e-piano': 'epiano', 'e piano': 'epiano', 'electric piano': 'epiano', 'electricpiano': 'epiano', 'rhodes': 'epiano', 'wurlitzer': 'epiano', 'keys': 'epiano', 'grand piano': 'piano', 'grandpiano': 'piano', 'acoustic piano': 'piano', 'synth pad': 'pad', 'synthpad': 'pad', 'warm pad': 'pad', 'synth': 'pad', 'string': 'strings', 'string ensemble': 'strings', 'violin': 'strings', 'violins': 'strings', 'orchestra': 'strings', 'hammond': 'organ', 'church organ': 'organ' };
function resolveVoice(v) {
  if (typeof v !== 'string') return null;
  const k = v.trim().toLowerCase();
  if (VOICE_NAMES.includes(k)) return k;
  return VOICE_ALIASES[k] || null;
}
let voice = 'piano', melodyVoice = null;          // melodyVoice null = same as voice
let userAttack = null, userRelease = null;         // null = per-voice default
function voiceParams(name) { const d = VOICE_DEFAULTS[name]; return { atk: userAttack !== null ? userAttack : d.attack, rel: userRelease !== null ? userRelease : d.release }; }
const LEVEL = { piano: 0.26, epiano: 0.24, pad: 0.1, organ: 0.07, strings: 0.11 };
// level shape over time while held (1 = peak)
const SHAPE = {
  piano: (x) => 0.3 * Math.exp(-x / 0.3) + 0.7 * Math.exp(-x / 3.2),
  epiano: (x) => 0.4 * Math.exp(-x / 0.45) + 0.6 * Math.exp(-x / 4),
  pad: () => 1, organ: () => 1, strings: (x) => 0.88 + 0.12 * Math.exp(-x / 0.8)
};
function envNode(c, t, peak, hold, atk, rel, shape, live) {
  const g = c.createGain();
  const total = live ? 3 : hold + rel * 1.6;
  const n = Math.max(32, Math.min(900, Math.ceil(total * 140)));
  const curve = new Float32Array(n);
  const lvHold = shape(hold);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * total;
    let v;
    if (live || x < hold) { const a = atk > 0 ? Math.min(1, x / atk) : 1; v = shape(x) * (a * a * (3 - 2 * a)); }
    else { const r = (x - hold) / (rel * 1.6); v = lvHold * Math.exp(-6 * r) * (1 - r * r * 0.0); }
    curve[i] = v * peak;
  }
  curve[n - 1] = 0;
  g.gain.setValueAtTime(0, t);
  g.gain.setValueCurveAtTime(curve, t, total);
  return { g, total };
}
// Build one note. Returns {release(when)} for live (user-held) notes.
function playNote(t, midi, durSec, vel, bus, which, live) {
  if (!audioRunning()) return null;
  const c = ctx, name = which === 'melody' && melodyVoice ? melodyVoice : voice;
  const { atk, rel } = voiceParams(name);
  const f = midiFreq(midi);
  const hold = live ? 3 : Math.max(0.05, durSec);
  t = Math.max(t, c.currentTime + 0.002);
  const peak = LEVEL[name] * Math.max(0.05, Math.min(1.2, vel));
  const { g, total } = envNode(c, t, peak, hold, name === 'organ' ? Math.max(atk, 0.01) : atk, rel, SHAPE[name], live);
  const rg = c.createGain(); g.connect(rg); rg.connect(bus);
  const oscs = [];
  const osc = (type, freq, det, dest) => { const o = c.createOscillator(); o.type = type; o.frequency.value = freq; if (det) o.detune.value = det; o.connect(dest || g); o.start(t); oscs.push(o); return o; };
  const mix = (dest, amt) => { const m = c.createGain(); m.gain.value = amt; m.connect(dest); return m; };
  switch (name) {
    case 'piano': {
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.4;
      const cut = Math.min(12000, f * (3 + vel * 9));
      lp.frequency.setValueAtTime(cut, t); lp.frequency.exponentialRampToValueAtTime(Math.max(600, f * 1.6), t + 1.4);
      lp.connect(g);
      osc('sine', f, -2, mix(lp, 0.55)); osc('sine', f, 2, mix(lp, 0.45));
      osc('triangle', f * 2.002, 0, mix(lp, 0.28)); osc('sine', f * 3.005, 0, mix(lp, 0.14)); osc('sine', f * 4.01, 0, mix(lp, 0.06));
      const n = c.createBufferSource(); n.buffer = noiseBuf; const nf = c.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = Math.min(4000, f * 3); nf.Q.value = 0.8;
      const ng = c.createGain(); ng.gain.setValueAtTime(0.0001, t); ng.gain.linearRampToValueAtTime(0.18 * vel, t + 0.002); ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
      n.connect(nf).connect(ng).connect(g); n.start(t, Math.random() * 0.3, 0.05);
      break;
    }
    case 'epiano': {
      const modG = c.createGain();
      modG.gain.setValueAtTime(f * 1.9, t); modG.gain.exponentialRampToValueAtTime(Math.max(1, f * 0.25), t + 0.7);
      const mod = c.createOscillator(); mod.type = 'sine'; mod.frequency.value = f; mod.connect(modG); mod.start(t); oscs.push(mod);
      const car = c.createOscillator(); car.type = 'sine'; car.frequency.value = f; modG.connect(car.frequency); car.connect(mix(g, 0.75)); car.start(t); oscs.push(car);
      osc('sine', f * 2, 3, mix(g, 0.12)); osc('triangle', f, -3, mix(g, 0.22));
      break;
    }
    case 'pad': {
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.8;
      lp.frequency.setValueAtTime(380, t); lp.frequency.linearRampToValueAtTime(Math.min(3200, f * 5 + 700), t + Math.max(0.5, atk + 0.4));
      lp.connect(g);
      [-9, 0, 9].forEach((d) => osc('sawtooth', f, d, mix(lp, 0.36)));
      osc('sine', f / 2, 0, mix(lp, 0.3));
      break;
    }
    case 'organ': {
      [[1, 0.5], [2, 0.42], [3, 0.3], [4, 0.16], [6, 0.1], [8, 0.06]].forEach(([h, a]) => { if (f * h < 9000) osc('sine', f * h, 0, mix(g, a)); });
      osc('sine', f / 2, 0, mix(g, 0.28));
      break;
    }
    case 'strings': {
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = Math.min(3600, f * 4 + 900); lp.Q.value = 0.5; lp.connect(g);
      const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 5.2 + (midi % 7) * 0.1; lg.gain.value = 7; lfo.connect(lg); lfo.start(t); oscs.push(lfo);
      [-6, 6].forEach((d) => { const o = osc('sawtooth', f, d, mix(lp, 0.4)); lg.connect(o.detune); });
      osc('triangle', f, 0, mix(lp, 0.4));
      break;
    }
  }
  const stopAt = t + (live ? 90 : total + 0.06);
  oscs.forEach((o) => { try { o.stop(stopAt); } catch (e) { /* ignore */ } });
  return {
    release(when) {
      const w = Math.max(when || c.currentTime, c.currentTime);
      try { rg.gain.cancelScheduledValues(w); rg.gain.setValueAtTime(1, w); rg.gain.setTargetAtTime(0, w, Math.max(0.03, rel / 4)); } catch (e) { /* ignore */ }
      oscs.forEach((o) => { try { o.stop(w + rel * 1.5 + 0.2); } catch (e) { /* ignore */ } });
    }
  };
}

// ---------------------------------------------------------------- 4. song model
let bpm = 120, swing = 0;
// song: lanes in beats. chords [{name, midis, beat, dur, arp, rest}], melody [{midi, beat, dur, vel}]
let song = { bars: 0, beatsPerBar: 4, chords: [], melody: [], bass: false, loop: false };
const hasSong = () => song.bars > 0 && (song.chords.length > 0 || song.melody.length > 0);
const totalBeats = () => song.bars * song.beatsPerBar;
const beatSec = () => 60 / bpm;
function parseBpm(v) {
  let n = v;
  if (typeof v === 'string') n = parseFloat(v.replace(/bpm/i, '').replace(',', '.').trim());
  if (typeof n !== 'number' || !isFinite(n)) bad(`bpm must be a number between 30 and 300, e.g. 90 or "90bpm" (got ${JSON.stringify(v)}).`);
  if (n < 30 || n > 300) bad(`bpm ${n} is out of range; use 30-300.`);
  return Math.round(n * 10) / 10;
}
function parseSwing(v) {
  let n = v;
  if (typeof v === 'string') { const pct = v.includes('%'); n = parseFloat(v.replace('%', '')); if (pct && isFinite(n)) n /= 100; }
  if (typeof n !== 'number' || !isFinite(n)) bad(`swing must be a number from 0 (straight) to 1 (got ${JSON.stringify(v)}).`);
  if (n > 1 && n <= 100) n /= 100;
  if (n < 0 || n > 1) bad(`swing ${v} is out of range; use 0 (straight) to 1.`);
  return Math.round(n * 100) / 100;
}
function parseBeats(v, what) {
  const n = toNum(v);
  if (!isFinite(n) || n <= 0 || n > 256) bad(`${what} must be a positive number of beats (got ${JSON.stringify(v)}). Example: 2 or 0.5.`);
  return n;
}
function parseOctave(v, what) {
  const n = toNum(v);
  if (!isFinite(n) || Math.round(n) !== n || n < 0 || n > 7) bad(`${what || 'octave'} must be a whole number from 0 to 7 (got ${JSON.stringify(v)}).`);
  return n;
}
function parseVel(v) {
  let n = toNum(v);
  if (!isFinite(n)) bad(`velocity must be a number from 0 to 1 (got ${JSON.stringify(v)}).`);
  if (n > 1 && n <= 10) n /= 10;
  else if (n > 10 && n <= 127) n /= 127;
  if (n < 0 || n > 1) bad(`velocity ${v} is out of range; use 0 to 1 (0.7 is a normal level).`);
  return n;
}
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function parseBeatsPerBar(v) {
  const n = toNum(v);
  if (!isFinite(n) || Math.round(n) !== n || n < 1 || n > 12) bad(`beatsPerBar must be a whole number from 1 to 12 (got ${JSON.stringify(v)}).`);
  return n;
}
// ---- chord lane
function splitTokens(s) { return s.replace(/[,;]/g, ' ').split(/\s+/).filter(Boolean); }
function chordToken(tok, o, prev) {
  let t = tok, beats = null;
  const dm = /^(.*?)(?::|\*)(\d+(?:\.\d+)?)$/.exec(t);
  if (dm) { t = dm[1]; beats = parseFloat(dm[2]); }
  if (t === '%') { if (!prev) bad('"%" (repeat the previous chord) cannot be the first chord.'); return { ...prev, beats }; }
  const c = parseChord(t, o);
  return { name: c.name, midis: c.midis, rest: !!c.rest, beats, arp: undefined };
}
// -> [{name, midis, dur, arp, rest}]
function parseProgression(v, o) {
  const bpb = o.beatsPerBar, out = [];
  const push = (c, dur, arp) => out.push({ name: c.name, midis: c.midis, dur, arp: arp === undefined ? o.arp : arp, rest: !!c.rest });
  const defBeats = o.defBeats != null ? o.defBeats : bpb;
  if (typeof v === 'string') {
    if (!v.trim()) bad('chords is empty. Example: "Am | F | C | G".');
    const hasBars = v.includes('|');
    const segs = hasBars ? v.split('|').map((x) => x.trim()).filter((x) => x.length) : v.split(/[,;\s]+/).filter(Boolean).map((x) => x);
    let prev = null;
    segs.forEach((seg) => {
      const toks = hasBars ? splitTokens(seg) : [seg];
      const items = toks.map((tk) => { const it = chordToken(tk, o, prev); prev = it; return it; });
      const explicit = items.reduce((n, it) => n + (it.beats || 0), 0);
      const free = items.filter((it) => !it.beats);
      const share = hasBars ? (free.length ? Math.max(0.25, (bpb - explicit) / free.length) : 0) : defBeats;
      items.forEach((it) => push(it, it.beats || share, undefined));
    });
    return out;
  }
  if (!Array.isArray(v)) bad('chords must be a bar chart string like "Am | F | C | G" or a list of chord names / {chord, beats}.');
  if (!v.length) bad('chords is empty. Example: ["Am","F","C","G"].');
  let prev = null;
  v.forEach((item, i) => {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const spec = item.chord ?? item.name ?? item.symbol ?? item.notes;
      if (spec === undefined) bad(`chords[${i}] needs a "chord" (name or list of notes); got ${JSON.stringify(item)}.`);
      let c;
      if (spec === '%') { if (!prev) bad('"%" cannot be the first chord.'); c = prev; } else c = parseChord(spec, o);
      prev = c;
      const rawDur = item.beats ?? item.duration ?? item.dur ?? item.length;
      const dur = rawDur !== undefined ? parseBeats(rawDur, `chords[${i}].${item.beats !== undefined ? 'beats' : 'duration'}`) : item.bars !== undefined ? parseBeats(item.bars, `chords[${i}].bars`) * bpb : defBeats;
      push(c, dur, item.arpeggiate !== undefined || item.arp !== undefined ? parseArp(item.arpeggiate ?? item.arp, `chords[${i}]`) : undefined);
    } else if (Array.isArray(item)) {
      const c = parseChord(item, o); prev = c; push(c, defBeats);
    } else {
      const it = chordToken(String(item), o, prev); prev = it;
      push(it, it.beats || defBeats, undefined);
    }
  });
  return out;
}
// ---- melody lane. -> {notes:[{midi,beat,dur,vel}], beats}
function parseMelody(v, defOct, warns) {
  const notes = [];
  let cursor = 0, end = 0;
  const add = (midi, start, dur, vel) => { notes.push({ midi, beat: start, dur, vel: vel == null ? 0.8 : vel }); };
  const tokenToNote = (tok, idx) => {
    const m = /^(.*?)(?::|\*)(\d+(?:\.\d+)?)$/.exec(tok);
    const name = m ? m[1] : tok, beats = m ? parseFloat(m[2]) : 1;
    if (!(beats > 0) || beats > 256) bad(`melody token ${JSON.stringify(tok)} (position ${idx + 1}) has an invalid length; use :beats such as C4:2 or D4:0.5.`);
    if (/^(-|r|R|_|\.|rest|~)$/.test(name)) return { rest: true, beats };
    const midi = parseNote(name, defOct);
    if (midi === null) bad(`could not read melody token ${JSON.stringify(tok)} (position ${idx + 1}). Notes look like C4, Eb3, F#5 (or a MIDI number such as 60); add :beats for a length (C4:2); - or r is a rest; | is a bar line. Example: "E5:2 D5 C5 | A4:4".`);
    return { midi, beats };
  };
  if (typeof v === 'string') {
    const toks = v.replace(/[,;]/g, ' ').split(/\s+/).filter((t) => t && !/^\|+$/.test(t));
    if (!toks.length) bad('melody is empty. Example: "E5:2 D5 C5 | A4:4".');
    toks.forEach((tk, i) => { const n = tokenToNote(tk.replace(/\|/g, ''), i); if (!n.rest) add(n.midi, cursor, n.beats * 1); cursor += n.beats; end = Math.max(end, cursor); });
    return { notes, beats: end };
  }
  if (!Array.isArray(v)) bad('melody must be a string like "E5:2 D5 C5 | A4:4" or a list of notes / {note, beats, start}.');
  if (!v.length) bad('melody is empty. Example: ["E5","D5","C5"].');
  v.forEach((item, i) => {
    let n;
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const pitch = item.note ?? item.pitch ?? item.midi ?? item.n;
      const beats = item.beats ?? item.duration ?? item.dur ?? item.length;
      const dur = beats !== undefined ? parseBeats(beats, `melody[${i}].beats`) : 1;
      const start = item.start ?? item.beat ?? item.at ?? item.time;
      if (start !== undefined) { const s = toNum(start); if (!isFinite(s) || s < 0) bad(`melody[${i}].start must be a beat position >= 0 (got ${JSON.stringify(start)}).`); cursor = s; }
      const vel = item.velocity !== undefined ? parseVel(item.velocity) : null;
      const pitches = Array.isArray(item.notes) ? item.notes : pitch === undefined || pitch === null || (typeof pitch === 'string' && /^(-|r|rest)$/i.test(pitch)) ? [] : [pitch];
      pitches.forEach((p) => { const m = parseNote(p, defOct); if (m === null) bad(`could not read the note ${JSON.stringify(p)} in melody[${i}]; use names like C4, Eb3, F#5 or MIDI numbers.`); add(m, cursor, dur, vel); });
      cursor += dur; end = Math.max(end, cursor);
    } else if (Array.isArray(item)) {
      const m = parseNote(item[0], defOct); const dur = item[1] !== undefined ? parseBeats(item[1], `melody[${i}][1]`) : 1;
      if (item[0] !== null && !/^(-|r|rest)$/i.test(String(item[0]))) { if (m === null) bad(`could not read the note ${JSON.stringify(item[0])} in melody[${i}].`); add(m, cursor, dur); }
      cursor += dur; end = Math.max(end, cursor);
    } else {
      n = tokenToNote(typeof item === 'number' ? String(item) : String(item).replace(/\|/g, ''), i);
      if (/^\|*$/.test(String(item))) return;
      if (!n.rest) add(n.midi, cursor, n.beats); cursor += n.beats; end = Math.max(end, cursor);
    }
  });
  if (notes.length > 600) bad('the melody has more than 600 notes; split it up.');
  return { notes, beats: end };
}
function tileChords(list, bpb, bars, warns) {
  const total = bars * bpb, out = [];
  let beat = 0;
  const lane = list.reduce((n, c) => n + c.dur, 0);
  if (lane <= 0) return out;
  let i = 0, guard = 0;
  while (beat < total - 1e-6 && guard++ < 2000) {
    const c = list[i % list.length];
    const dur = Math.min(c.dur, total - beat);
    out.push({ ...c, beat, dur });
    beat += dur; i++;
  }
  if (lane > total + 1e-6) warns.push(`the chord lane is ${Math.round(lane / bpb * 100) / 100} bars long but the song is ${bars}; chords after bar ${bars} were cut`);
  return out;
}
function tileMelody(list, laneBeats, total, warns, bpb) {
  if (laneBeats <= 0) return [];
  const out = [];
  const reps = Math.ceil(total / laneBeats);
  for (let r = 0; r < reps; r++) for (const n of list) { const b = n.beat + r * laneBeats; if (b < total - 1e-6) out.push({ ...n, beat: b, dur: Math.min(n.dur, total - b) }); }
  if (laneBeats > total + 1e-6) warns.push(`the melody is ${laneBeats / bpb} bars long but the song is ${total / bpb}; notes past the end were cut`);
  return out;
}
function melodyText() {
  const bpb = song.beatsPerBar;
  let cur = 0, bar = 0; const s = [];
  const sorted = song.melody.slice().sort((x, y) => x.beat - y.beat);
  const fmt = (n) => (Math.round(n * 100) / 100).toString();
  const bars = (upTo) => { while (Math.floor((upTo + 1e-6) / bpb) > bar) { s.push('|'); bar++; } };
  for (const n of sorted) {
    if (n.beat - cur > 1e-6) { bars(cur); s.push('-' + (Math.abs(n.beat - cur - 1) < 1e-6 ? '' : ':' + fmt(n.beat - cur))); }
    bars(n.beat);
    s.push(midiName(n.midi) + (Math.abs(n.dur - 1) < 1e-6 ? '' : ':' + fmt(n.dur)));
    cur = Math.max(cur, n.beat + n.dur);
  }
  return s.join(' ');
}
const barOf = (beat) => Math.floor((beat + 1e-6) / song.beatsPerBar) + 1;
// Bar chart in the notation setSong accepts: bars separated by |, chords sharing a bar split it equally, name:beats otherwise.
function chordLine() {
  const bpb = song.beatsPerBar, groups = [];
  for (const c of song.chords) {
    if (!groups.length || (c.beat % bpb) < 1e-6) groups.push([]);
    groups[groups.length - 1].push(c);
  }
  const r2 = (n) => Math.round(n * 100) / 100;
  return groups.map((g) => g.map((c) => (c.rest ? '-' : c.name) + (Math.abs(c.dur - bpb / g.length) > 1e-6 ? ':' + r2(c.dur) : '')).join(' ')).join(' | ');
}
function songLine() {
  if (!hasSong()) return 'empty';
  const parts = [`${song.bars} bars`];
  if (song.chords.length) parts.push(`chords ${chordLine()}`);
  if (song.melody.length) parts.push(`melody ${plural(song.melody.length, 'note')}`);
  return parts.join('; ');
}

// ---------------------------------------------------------------- 5. transport
const LOOKAHEAD = 0.25, TICK_MS = 25;
let tr = { playing: false, finishing: false, bus: null, timer: null, plan: [], ptr: 0, pass: 0, t0: 0, fromBeat: 0, cues: [], cur: null, loops: 0, startEmitted: false, silentStart: false };
function emit(name, data) { try { mup.emitEvent(name, data); } catch (e) { /* host not connected */ } }
function buildPlan() {
  const plan = [], bpb = song.beatsPerBar, total = totalBeats();
  for (let b = 0; b < song.bars; b++) plan.push({ beat: b * bpb, ord: 0, kind: 'bar', bar: b + 1 });
  song.chords.forEach((c, i) => {
    plan.push({ beat: c.beat, ord: 1, kind: 'chord', idx: i, chord: c });
    if (c.rest || !c.midis.length) return;
    if (song.bass) plan.push({ beat: c.beat, ord: 2, kind: 'note', midi: Math.max(24, c.midis[0] - 24 - (c.midis[0] - 24 > 52 ? 12 : 0)), dur: c.dur, vel: 0.9, which: 'chord', ci: i, bass: true });
    if (!c.arp) {
      c.midis.forEach((m) => plan.push({ beat: c.beat, ord: 2, kind: 'note', midi: m, dur: c.dur, vel: 0.8, which: 'chord', ci: i }));
    } else {
      const n = c.midis.length;
      const step = c.dur >= 2 ? 0.5 : Math.max(0.125, c.dur / n);
      let seq = c.midis.slice();
      if (c.arp === 'down') seq.reverse();
      else if (c.arp === 'updown' && n > 2) seq = seq.concat(c.midis.slice(1, -1).reverse());
      for (let k = 0, b = 0; b < c.dur - 1e-6 && k < 256; k++, b += step) {
        plan.push({ beat: c.beat + b, ord: 2, kind: 'note', midi: seq[k % seq.length], dur: Math.min(step * 1.7, c.dur - b), vel: 0.78, which: 'chord', ci: i });
      }
    }
  });
  song.melody.forEach((n) => plan.push({ beat: n.beat, ord: 3, kind: 'note', midi: n.midi, dur: Math.max(0.1, n.dur * 0.94), vel: n.vel, which: 'melody' }));
  plan.sort((a, b) => a.beat - b.beat || a.ord - b.ord);
  plan.push({ beat: total, ord: 9, kind: 'end' });
  return plan;
}
function swungBeat(beat) {
  if (swing <= 0) return beat;
  const fr = beat - Math.floor(beat);
  return Math.abs(fr - 0.5) < 0.02 ? beat + swing * 0.165 : beat;
}
function timeOf(pass, beat) {
  const total = totalBeats(), bs = beatSec();
  if (pass === 0) return tr.t0 + (swungBeat(beat) - tr.fromBeat) * bs;
  return tr.t0 + ((total - tr.fromBeat) + (pass - 1) * total + swungBeat(beat)) * bs;
}
function startTransport(opts) {
  const o = opts || {};
  if (!hasSong()) return null;
  const bpb = song.beatsPerBar;
  let fromBeat = 0;
  if (o.fromBeat !== undefined) fromBeat = o.fromBeat;
  else if (o.fromBar) {
    const fb = Math.round(o.fromBar) - 1;
    if (fb < 0 || fb >= song.bars) bad(`fromBar ${o.fromBar} is outside the song (it has ${song.bars} bars).`);
    fromBeat = fb * bpb;
  }
  killTransport(true);
  ensureAudio();
  if (o.loop !== undefined && o.loop !== null) song.loop = !!o.loop;
  const now = wall(), bs = beatSec();
  const barLen = bs * bpb;
  // A cold audio clock (suspended, or running for under 0.25 s) cannot place the first notes: start a little later.
  const cold = !audioRunning() || ctx.currentTime < 0.25;
  let t0 = now + 0.08 + (cold ? 0.4 : 0);
  if (o.sync === 'bar') t0 = Math.ceil((now + (cold ? 0.65 : 0.25)) / barLen) * barLen;
  const plan = buildPlan();
  let ptr = 0; while (ptr < plan.length && plan[ptr].beat < fromBeat - 1e-6) ptr++;
  tr = { playing: true, finishing: false, bus: makeBus(), timer: null, plan, ptr, pass: 0, t0, fromBeat, cues: [], cur: { beat: fromBeat, bar: Math.floor((fromBeat + 1e-6) / bpb) + 1 }, loops: 0, startEmitted: !!o.silent, silentStart: !!o.silent };
  tr.timer = setInterval(tick, TICK_MS);
  setPlayUI(true); refreshAudioState();
  tick();
  return { t0 };
}
function killTransport(silent) {
  if (tr.timer) clearInterval(tr.timer);
  const was = tr.playing;
  if (tr.bus) fadeBus(tr.bus);
  tr = { playing: false, finishing: false, bus: null, timer: null, plan: [], ptr: 0, pass: 0, t0: 0, fromBeat: 0, cues: [], cur: null, loops: 0, startEmitted: false, silentStart: false };
  clearLive(); clearStage();
  if (!silent) setPlayUI(false);
  refreshAudioState();
  return was;
}
function currentBeat() {
  if (!tr.playing || !tr.cur) return null;
  const p = tr.cur;
  return p.beat;
}
function stopTransport(reason) {
  if (!tr.playing) return false;
  const bar = currentBar();
  killTransport(false);
  emit('playback-end', { bars: song.bars, reason: reason || 'stopped', bar });
  hideHead(); scheduleState(true);
  return true;
}
function currentBar() { const b = currentBeat(); return b === null ? 0 : Math.min(song.bars, Math.floor((b + 1e-6) / song.beatsPerBar) + 1); }
function songBeatNow() {
  if (!tr.playing) return null;
  const elapsed = (wall() - tr.t0) / beatSec();
  if (elapsed < 0) return tr.fromBeat;
  const total = totalBeats(), first = total - tr.fromBeat;
  if (elapsed < first) return tr.fromBeat + elapsed;
  return ((elapsed - first) % total);
}
function tick() {
  if (!tr.playing) return;
  updateClockOffset();
  const now = wall();
  if (!tr.finishing && tr.ptr < tr.plan.length) {
    const nextT = timeOf(tr.pass, tr.plan[tr.ptr].beat);
    if (nextT < now - 0.25) { tr.t0 += (now + 0.05 - nextT); } // fell behind (throttled tab): shift forward instead of clumping
  }
  while (!tr.finishing && tr.ptr < tr.plan.length) {
    const ev = tr.plan[tr.ptr];
    const t = timeOf(tr.pass, ev.beat);
    if (t > now + LOOKAHEAD) break;
    if (ev.kind === 'end') {
      if (song.loop) { tr.pass++; tr.ptr = 0; tr.loops++; tr.cues.push({ t, kind: 'loop', count: tr.loops }); continue; }
      tr.finishing = true; tr.cues.push({ t, kind: 'end' }); break;
    }
    scheduleEv(ev, t);
    tr.ptr++;
  }
  while (tr.cues.length && tr.cues[0].t <= now + 0.004) popCue(tr.cues.shift());
}
function scheduleEv(ev, t) {
  if (ev.kind === 'bar') {
    const cue = { t, kind: 'bar', bar: ev.bar, beat: ev.beat, events: [] };
    if (!tr.startEmitted) { tr.startEmitted = true; cue.events.push(['playback-start', { bars: song.bars, bpm, beatsPerBar: song.beatsPerBar, chords: song.chords.length, melodyNotes: song.melody.length, startsAtEpochMs: Math.round(t * 1000), barMs: Math.round(beatSec() * song.beatsPerBar * 1000) }]); }
    cue.events.push(['bar-start', { bar: ev.bar }]);
    tr.cues.push(cue);
    return;
  }
  if (ev.kind === 'chord') {
    const c = ev.chord;
    tr.cues.push({ t, kind: 'chord', idx: ev.idx, beat: ev.beat, events: [['chord-start', { chord: c.rest ? null : c.name, index: ev.idx, bar: barOf(ev.beat), beat: Math.round(((ev.beat % song.beatsPerBar) + 1) * 100) / 100, notes: c.midis.map((m) => midiName(m)) }]] });
    return;
  }
  const dur = ev.dur * beatSec();
  const bus = tr.bus;
  if (audioRunning() && clockOffset !== null && bus) { try { playNote(t + clockOffset, ev.midi, dur, ev.vel, bus, ev.which, false); } catch (e) { /* never stall the sequencer */ } }
  tr.cues.push({ t, kind: 'on', midi: ev.midi, which: ev.which, ci: ev.ci, bass: ev.bass });
  tr.cues.push({ t: t + Math.min(dur, 8), kind: 'off', midi: ev.midi, which: ev.which, bass: ev.bass });
  tr.cues.sort((a, b) => a.t - b.t);
}
function popCue(c) {
  if (c.kind === 'end') {
    tr.playing = false; tr.finishing = false;
    if (tr.timer) { clearInterval(tr.timer); tr.timer = null; }
    const bus = tr.bus; tr.bus = null; setTimeout(() => { try { bus && bus.disconnect(); } catch (e) { /* ignore */ } }, 4000);
    setPlayUI(false); hideHead(); clearStage(); clearLive(); refreshAudioState();
    emit('playback-end', { bars: song.bars, reason: 'finished' });
    scheduleState(true);
    return;
  }
  if (c.kind === 'loop') { emit('loop', { count: c.count }); return; }
  if (c.kind === 'bar') { tr.cur = { beat: c.beat, bar: c.bar }; updatePosText(); }
  if (c.events) for (const [name, data] of c.events) emit(name, data);
  if (c.kind === 'chord') { const ch = song.chords[c.idx]; tr.cur = { ...(tr.cur || {}), beat: c.beat, chord: c.idx }; showChordNow(ch); markChordBlock(c.idx); }
  if (c.kind === 'on') { keyOn(c.midi, c.which === 'melody' ? '#2563eb' : pcColor(c.midi)); markNote(c.midi, true); }
  if (c.kind === 'off') { keyOff(c.midi); markNote(c.midi, false); }
}

// ---------------------------------------------------------------- 6. UI
const $ = (id) => document.getElementById(id);
const els = {
  play: $('playBtn'), playLabel: $('playLabel'), bpmInput: $('bpmInput'), voice: $('voiceSelect'), loop: $('loopBtn'), vol: $('volSlider'), pos: $('posInfo'), meter: $('meter'),
  stage: $('stage'), wave: $('waveform'), chordName: $('chordName'), chordNotes: $('chordNotes'), tl: $('timeline'), ruler: $('tlRuler'), body: $('tlBody'),
  chords: $('tlChords'), roll: $('tlRoll'), head: $('tlHead'), kb: $('keyboard'), toast: $('toast'), toastText: $('toastText')
};
const meterSegs = [...els.meter.children];
let keyEls = {}, kbLo = 48, kbHi = 83;
const held = {};
let chordBlocks = [], noteRects = [];

function setPlayUI(playing) {
  els.play.classList.toggle('playing', playing);
  els.play.setAttribute('aria-label', playing ? 'Stop' : 'Play');
  els.playLabel.textContent = playing ? 'Stop' : 'Play';
  updatePosText();
}
function updatePosText() {
  if (!hasSong()) { els.pos.textContent = ''; return; }
  els.pos.textContent = tr.playing && tr.cur && tr.cur.bar ? `Bar ${tr.cur.bar}/${song.bars}` : `${song.bars} bars`;
}
// ---- keyboard
const WHITE = [0, 2, 4, 5, 7, 9, 11];
function keyboardRange() {
  const all = song.melody.map((n) => n.midi).concat(...song.chords.map((c) => c.midis));
  let lo = 48, hi = 83;
  if (all.length) {
    const mn = Math.min(...all), mx = Math.max(...all);
    lo = Math.min(48, Math.floor(mn / 12) * 12);
    hi = Math.max(83, Math.floor(mx / 12) * 12 + 11);
    while (hi - lo > 59) { if (mn - lo > hi - mx) lo += 12; else hi -= 12; }
  }
  return [lo, hi];
}
function buildKeyboard() {
  const [lo, hi] = keyboardRange(); kbLo = lo; kbHi = hi;
  els.kb.innerHTML = ''; keyEls = {};
  let whites = 0;
  for (let m = lo; m <= hi; m++) if (WHITE.includes(m % 12)) whites++;
  const w = 100 / whites;
  let wi = 0;
  const mk = (m, black) => {
    const k = document.createElement('div');
    k.className = 'key ' + (black ? 'key-black' : 'key-white'); k.dataset.midi = m;
    k.setAttribute('aria-label', midiName(m));
    keyEls[m] = k; els.kb.appendChild(k); return k;
  };
  for (let m = lo; m <= hi; m++) {
    if (!WHITE.includes(m % 12)) continue;
    const k = mk(m, false); k.style.left = (wi * w) + '%'; k.style.width = w + '%';
    if (m % 12 === 0) { const l = document.createElement('span'); l.className = 'key-label'; l.textContent = 'C' + (Math.floor(m / 12) - 1); k.appendChild(l); }
    wi++;
  }
  wi = 0;
  for (let m = lo; m <= hi; m++) {
    if (WHITE.includes(m % 12)) { wi++; continue; }
    const k = mk(m, true); k.style.left = ((wi - 1) * w + w * 0.68) + '%'; k.style.width = (w * 0.62) + '%';
  }
  for (const m of Object.keys(held)) if (held[m] > 0) paintKey(+m);
}
const keyColor = {};
function paintKey(m) {
  const k = keyEls[m]; if (!k) return;
  if (held[m] > 0) { k.classList.add('active'); k.style.setProperty('--note-glow', keyColor[m] || '#2563eb'); }
  else { k.classList.remove('active'); k.style.removeProperty('--note-glow'); }
}
function keyOn(m, color) { held[m] = (held[m] || 0) + 1; keyColor[m] = color; paintKey(m); }
function keyOff(m) { if (held[m] > 0) held[m]--; paintKey(m); }
function clearLive() { for (const m of Object.keys(held)) { held[m] = 0; paintKey(+m); } noteRects.forEach((r) => r.el.classList.remove('now')); }
function flashKeys(midis, color, ms) { midis.forEach((m) => { keyOn(m, color); setTimeout(() => keyOff(m), ms); }); }

// ---- stage (current chord)
function showChordNow(ch) {
  if (!ch || ch.rest) { clearStage(); return; }
  const root = ch.midis.length ? pcColor(ch.midis[0]) : '#2563eb';
  els.chordName.textContent = ch.name || 'Chord';
  els.chordName.classList.remove('idle'); els.chordName.classList.add('active');
  els.chordName.style.setProperty('--chord-glow', root);
  els.chordNotes.textContent = ch.midis.map((m) => midiName(m)).join('  ');
}
function clearStage() {
  els.chordName.textContent = 'Ready';
  els.chordName.classList.remove('active'); els.chordName.classList.add('idle');
  els.chordNotes.textContent = '';
  chordBlocks.forEach((b) => b.classList.remove('now'));
}
function markChordBlock(i) { chordBlocks.forEach((b, j) => b.classList.toggle('now', j === i)); }
function markNote(midi, on) {
  const beat = songBeatNow();
  noteRects.forEach((r) => { if (r.n.midi === midi && (!on || (beat !== null && beat + 0.05 >= r.n.beat && beat < r.n.beat + r.n.dur + 0.05))) r.el.classList.toggle('now', on); });
}

// ---- timeline
function renderTimeline() {
  document.body.classList.toggle('has-song', hasSong());
  els.ruler.innerHTML = ''; els.chords.innerHTML = ''; els.roll.innerHTML = '';
  chordBlocks = []; noteRects = [];
  if (!hasSong()) { clearStage(); return; }
  const bars = song.bars, total = totalBeats(), bpb = song.beatsPerBar;
  const every = bars > 32 ? 4 : bars > 16 ? 2 : 1;
  for (let b = 0; b < bars; b++) {
    const t = document.createElement('b');
    t.style.left = (b / bars * 100) + '%'; t.style.width = (100 / bars) + '%'; t.textContent = b % every === 0 ? String(b + 1) : '';
    t.dataset.bar = b + 1;
    els.ruler.appendChild(t);
    if (b > 0) { const l = document.createElement('div'); l.className = 'tl-bar-line'; l.style.left = (b / bars * 100) + '%'; els.roll.appendChild(l); }
  }
  song.chords.forEach((c, i) => {
    const d = document.createElement('div');
    d.className = 'chord-block' + (c.rest ? ' rest' : '');
    d.style.left = (c.beat / total * 100) + '%'; d.style.width = (c.dur / total * 100) + '%';
    d.style.setProperty('--cc', c.rest || !c.midis.length ? '#94a3b8' : pcColor(c.midis[0])); d.style.setProperty('--d', Math.min(i * 90, 1200));
    d.textContent = c.rest ? '' : c.name; d.title = `${c.rest ? 'rest' : c.name} (bar ${barOf(c.beat)}, ${Math.round(c.dur * 100) / 100} beats)`;
    d.addEventListener('click', () => userAuditionChord(c));
    els.chords.appendChild(d); chordBlocks.push(d);
  });
  if (song.melody.length) {
    const mn = Math.min(...song.melody.map((n) => n.midi)), mx = Math.max(...song.melody.map((n) => n.midi)), rows = mx - mn + 1;
    song.melody.forEach((n, i) => {
      const d = document.createElement('div'); d.className = 'note-rect';
      d.style.left = (n.beat / total * 100) + '%'; d.style.width = Math.max(0.3, n.dur * 0.94 / total * 100) + '%';
      d.style.top = ((mx - n.midi) / rows * 100) + '%'; d.style.height = `max(4px, calc(${100 / rows}% - 1px))`;
      d.style.setProperty('--nc', pcColor(n.midi)); d.style.setProperty('--d', Math.min(i * 40, 1400));
      d.title = midiName(n.midi);
      els.roll.appendChild(d); noteRects.push({ el: d, n });
    });
  }
}
els.ruler.addEventListener('click', (e) => {
  if (!hasSong()) return;
  const r = els.ruler.getBoundingClientRect();
  const bar = Math.max(1, Math.min(song.bars, Math.floor((e.clientX - r.left) / r.width * song.bars) + 1));
  ensureAudio();
  startTransport({ fromBar: bar, sync: 'now' });
  notify('seek', `User started playback from bar ${bar}/${song.bars}`, { bar });
  scheduleState(true);
});
function hideHead() { els.head.classList.remove('show'); }
function highlightAi(label) {
  document.querySelectorAll('.ai-new').forEach((e) => e.classList.remove('ai-new'));
  els.tl.classList.add('ai-new');
  if (song.chords[0] && !song.chords[0].rest) flashKeys(song.chords[0].midis, pcColor(song.chords[0].midis[0]), 700);
  if (label) showToast(label);
  clearTimeout(highlightAi.t);
  highlightAi.t = setTimeout(() => els.tl.classList.remove('ai-new'), 2800);
}
let toastTimer = null;
function showToast(text) {
  els.toastText.textContent = text; els.toast.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2600);
}

// ---- live user keys (hold = sustain)
const liveNotes = new Map();   // pointerId -> {midi, h}
function userNoteOn(midi, pid) {
  ensureAudio();
  userNoteOff(pid);
  const entry = { midi, h: null, released: false };
  const start = () => {
    entry.h = playNote(ctx.currentTime + 0.002, midi, 30, 0.8, liveBus, 'chord', true);
    if (entry.released && entry.h) entry.h.release(ctx.currentTime);
  };
  if (audioRunning()) start();
  else if (ctx) { try { ctx.resume().then(() => { if (audioRunning()) start(); }).catch(() => {}); } catch (e) { /* ignore */ } }
  liveNotes.set(pid, entry);
  keyOn(midi, pcColor(midi));
  const names = [...liveNotes.values()].map((x) => x.midi);
  const all = names.concat(Object.keys(held).filter((m) => held[m] > 0 && !names.includes(+m)).map(Number));
  const det = all.length >= 2 ? detectChord(all) : null;
  els.chordName.textContent = det || midiName(midi); els.chordName.classList.remove('idle'); els.chordName.classList.add('active'); els.chordName.style.setProperty('--chord-glow', pcColor(midi));
  els.chordNotes.textContent = all.sort((a, b) => a - b).map((m) => midiName(m)).join('  ');
  batchKey(midi);
}
function userNoteOff(pid) {
  const n = liveNotes.get(pid); if (!n) return;
  liveNotes.delete(pid);
  n.released = true;
  if (n.h && ctx) n.h.release(ctx.currentTime);
  keyOff(n.midi);
  if (!liveNotes.size && !tr.playing) setTimeout(() => { if (!liveNotes.size && !tr.playing) clearStage(); }, 700);
}
els.kb.addEventListener('pointerdown', (e) => {
  const k = e.target.closest('.key'); if (!k) return;
  e.preventDefault();
  try { els.kb.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  userNoteOn(+k.dataset.midi, e.pointerId);
});
els.kb.addEventListener('pointermove', (e) => {
  if (!liveNotes.has(e.pointerId)) return;
  const t = document.elementFromPoint(e.clientX, e.clientY);
  const k = t && t.closest ? t.closest('.key') : null;
  if (k && +k.dataset.midi !== liveNotes.get(e.pointerId).midi) userNoteOn(+k.dataset.midi, e.pointerId);
});
['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => els.kb.addEventListener(ev, (e) => userNoteOff(e.pointerId)));
function userAuditionChord(c) {
  if (c.rest || !c.midis.length) return;
  ensureAudio();
  const dur = Math.min(2.5, c.dur * beatSec());
  if (audioRunning()) c.midis.forEach((m) => playNote(ctx.currentTime + 0.003, m, dur, 0.8, liveBus, 'chord', false));
  showChordNow(c); flashKeys(c.midis, pcColor(c.midis[0]), dur * 1000);
  batchKey(null, c.name);
}

// meter, waveform, playhead
let meterLevel = 0, lastSegs = -1;
const mbuf = new Float32Array(1024), wbuf = new Uint8Array(1024);
const wctx = els.wave.getContext('2d');
let flatDrawn = false;
function frame() {
  requestAnimationFrame(frame);
  let peak = 0;
  if (analyser && audioRunning()) { analyser.getFloatTimeDomainData(mbuf); for (let i = 0; i < mbuf.length; i += 2) { const a = Math.abs(mbuf[i]); if (a > peak) peak = a; } }
  meterLevel = Math.max(peak, meterLevel * 0.9);
  const segs = Math.min(8, Math.round(Math.sqrt(meterLevel) * 9));
  if (segs !== lastSegs) { lastSegs = segs; meterSegs.forEach((s, i) => { s.className = i < segs ? 'on' + (i >= 7 ? ' hot' : i >= 5 ? ' warn' : '') : ''; }); }
  // waveform behind the chord name
  const dpr = window.devicePixelRatio || 1, cw = Math.floor(els.wave.clientWidth * dpr), ch = Math.floor(els.wave.clientHeight * dpr);
  if (els.wave.width !== cw || els.wave.height !== ch) { els.wave.width = cw; els.wave.height = ch; flatDrawn = false; }
  if (peak > 0.002 || !flatDrawn) {
    wctx.clearRect(0, 0, cw, ch);
    wctx.strokeStyle = document.body.classList.contains('dark') ? 'rgba(96,165,250,.55)' : 'rgba(37,99,235,.35)'; wctx.lineWidth = 1.5 * dpr; wctx.beginPath();
    if (analyser && peak > 0.002) { analyser.getByteTimeDomainData(wbuf); for (let i = 0; i < wbuf.length; i++) { const x = i / (wbuf.length - 1) * cw, y = wbuf[i] / 255 * ch; if (i) wctx.lineTo(x, y); else wctx.moveTo(x, y); } }
    else { wctx.moveTo(0, ch / 2); wctx.lineTo(cw, ch / 2); }
    wctx.stroke(); flatDrawn = peak <= 0.002;
  }
  // playhead
  const b = songBeatNow();
  if (b === null || !hasSong()) return;
  els.head.style.left = (b / totalBeats() * 100) + '%'; els.head.classList.add('show');
}

// ---------------------------------------------------------------- 7. notifications + state
function notify(action, summary, data) { try { mup.notifyInteraction(action, summary, data); } catch (e) { /* host not connected */ } }
const kb = { notes: [], chords: [], timer: null, first: 0 };
function batchKey(midi, chordName) {
  if (midi !== null) kb.notes.push(midi);
  if (chordName) kb.chords.push(chordName);
  if (!kb.first) kb.first = Date.now();
  clearTimeout(kb.timer);
  kb.timer = setTimeout(flushKeys, Date.now() - kb.first > 3000 ? 0 : 1200);
}
function flushKeys() {
  const notes = kb.notes, chords = kb.chords; kb.notes = []; kb.chords = []; kb.first = 0; clearTimeout(kb.timer);
  if (!notes.length && !chords.length) return;
  const names = notes.slice(0, 24).map((m) => midiName(m));
  const det = notes.length >= 3 ? detectChord([...new Set(notes)]) : null;
  const parts = [];
  if (names.length) parts.push(`played keys ${names.join(' ')}${notes.length > 24 ? ' ...' : ''}${det ? ` (together they spell ${det})` : ''}`);
  if (chords.length) parts.push(`tapped chord block${chords.length > 1 ? 's' : ''} ${chords.join(', ')}`);
  notify('keys', `User ${parts.join('; ')} on the ${VOICE_LABEL[voice]} (live, not recorded in the song)`, { notes: names, chord: det || undefined, voice });
}
let voiceNotifyTimer = null;
function stateSummary() {
  const v = melodyVoice && melodyVoice !== voice ? `${voice} (melody: ${melodyVoice})` : voice;
  const pl = tr.playing ? ` Playing${tr.cur && tr.cur.bar ? ` bar ${tr.cur.bar}/${song.bars}` : ''}${song.loop ? ', looping' : ''}.` : ' Stopped.';
  return `Chord Pad: ${v}, ${bpm} BPM, swing ${swing}. Song: ${songLine()}.${pl}`;
}
function serialise() {
  return {
    voice, melodyVoice, bpm, swing, reverb: reverbAmt, attack: userAttack, release: userRelease, bars: song.bars, beatsPerBar: song.beatsPerBar, loop: song.loop, bass: song.bass,
    chords: song.chords.map((c) => ({ n: c.name, m: c.midis, b: c.beat, d: c.dur, a: c.arp || null, r: c.rest ? 1 : 0 })),
    melody: song.melody.map((n) => [n.midi, n.beat, n.dur, n.vel]), playing: tr.playing
  };
}
function restore(d) {
  if (!d || typeof d !== 'object') return;
  if (resolveVoice(d.voice)) voice = resolveVoice(d.voice);
  melodyVoice = d.melodyVoice && resolveVoice(d.melodyVoice) || null;
  if (typeof d.bpm === 'number') bpm = d.bpm;
  if (typeof d.swing === 'number') swing = d.swing;
  if (typeof d.reverb === 'number') reverbAmt = d.reverb;
  userAttack = typeof d.attack === 'number' ? d.attack : null; userRelease = typeof d.release === 'number' ? d.release : null;
  if (Array.isArray(d.chords) && Array.isArray(d.melody) && d.bars > 0) {
    song = { bars: d.bars, beatsPerBar: d.beatsPerBar || 4, loop: !!d.loop, bass: !!d.bass,
      chords: d.chords.map((c) => ({ name: c.n, midis: c.m, beat: c.b, dur: c.d, arp: c.a || null, rest: !!c.r })),
      melody: d.melody.map((n) => ({ midi: n[0], beat: n[1], dur: n[2], vel: n[3] })) };
  }
}
let stateTimer = null, lastStateAt = 0;
function scheduleState(now) {
  clearTimeout(stateTimer);
  const wait = now ? 0 : Math.max(350, 600 - (Date.now() - lastStateAt));
  stateTimer = setTimeout(() => { lastStateAt = Date.now(); try { mup.updateState(stateSummary(), serialise()); } catch (e) { /* ignore */ } }, wait);
}
setInterval(() => { if (tr.playing && Date.now() - lastStateAt > 3000) scheduleState(true); }, 1000);

// ---- toolbar wiring (user actions)
function applyVoiceUI() { els.voice.value = voice; }
function userStart() {
  if (!hasSong()) { showToast('No song yet. Play the keys, or ask the AI to write one.'); return; }
  startTransport({ sync: 'now' });
  notify('play', `User started playback (${song.bars} bars at ${bpm} BPM, ${VOICE_LABEL[voice]}${song.loop ? ', looping' : ''})`, { bpm, bars: song.bars, voice });
  scheduleState(true);
}
function userStop() {
  const bar = currentBar();
  if (stopTransport('user')) notify('stop', `User stopped playback at bar ${bar}/${song.bars}`, { bar });
}
els.play.addEventListener('click', () => { ensureAudio(); if (tr.playing) userStop(); else userStart(); });
els.voice.addEventListener('change', () => {
  const v = resolveVoice(els.voice.value); if (!v) return;
  voice = v; userAttack = null; userRelease = null;
  clearTimeout(voiceNotifyTimer);
  voiceNotifyTimer = setTimeout(() => { notify('voice-change', `User changed the instrument to ${VOICE_LABEL[voice]}`, { voice }); scheduleState(); }, 300);
  scheduleState();
});
let tempoTimer = null;
function commitTempoNotify() { clearTimeout(tempoTimer); tempoTimer = setTimeout(() => { notify('tempo', `User set tempo to ${bpm} BPM`, { bpm }); scheduleState(); }, 700); }
function changeTempo(fn) {
  const b = tr.playing && !tr.finishing ? songBeatNow() : null;
  fn();
  if (b !== null && tr.playing) startTransport({ fromBeat: b, sync: 'now', silent: true });
}
function setBpmUI(v) {
  const n = Math.max(30, Math.min(300, Math.round(toNum(v))));
  if (!isFinite(n)) { els.bpmInput.value = String(bpm); return; }
  changeTempo(() => { bpm = n; els.bpmInput.value = String(bpm); }); commitTempoNotify();
}
els.bpmInput.addEventListener('change', () => setBpmUI(els.bpmInput.value));
els.bpmInput.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') els.bpmInput.blur(); });
$('bpmDown').addEventListener('click', () => setBpmUI(bpm - 1));
$('bpmUp').addEventListener('click', () => setBpmUI(bpm + 1));
els.vol.addEventListener('input', () => { masterVolume = +els.vol.value / 100; if (master) master.gain.value = masterVolume; });
els.loop.addEventListener('click', () => { song.loop = !song.loop; els.loop.setAttribute('aria-pressed', String(song.loop)); notify('loop', `User turned looping ${song.loop ? 'on' : 'off'}`, { loop: song.loop }); scheduleState(); });
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && (e.target === document.body || e.target === document.documentElement)) { e.preventDefault(); els.play.click(); }
});
function renderAll() {
  buildKeyboard(); renderTimeline();
  els.bpmInput.value = String(bpm); applyVoiceUI();
  els.loop.setAttribute('aria-pressed', String(!!song.loop));
  updatePosText();
}

// ---------------------------------------------------------------- 8. MUP functions
const ok = (text, data) => ({ content: [{ type: 'text', text }].concat(data ? [{ type: 'data', data }] : []), isError: false });
const fail = (text) => ({ content: [{ type: 'text', text: 'Error: ' + text }], isError: true });
function reg(name, example, handler) {
  mup.registerFunction(name, async (rawArgs, source) => {
    const ai = source !== 'user';
    const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};
    try { return await handler(args, ai); }
    catch (e) {
      if (e instanceof UserError) return fail(e.message + (example ? ` Example: ${example}` : ''));
      console.warn('chord-pad: unexpected failure in ' + name, e);
      return fail(`${name} could not be completed because of an unexpected problem; nothing was changed. Check the arguments against the schema. Example: ${example}`);
    }
  });
}
const audioNote = () => (audioRunning() ? '' : ' Note: the browser has not unlocked audio yet (the user must click the panel once); the timeline and visuals still run.');
const warnTail = (w) => (w.length ? ` Adjusted: ${w.join('; ')}.` : '');
const barMs = () => Math.round(beatSec() * song.beatsPerBar * 1000);
function tempoArgs(a) {
  const nb = a.bpm !== undefined && a.bpm !== null ? parseBpm(a.bpm) : null;
  const ns = a.swing !== undefined && a.swing !== null ? parseSwing(a.swing) : null;
  return () => { if (nb !== null) bpm = nb; if (ns !== null) swing = ns; els.bpmInput.value = String(bpm); };
}
function voiceArgs(a) {
  let v = null, mv;
  if (a.voice !== undefined && a.voice !== null) { v = resolveVoice(a.voice); if (!v) bad(`unknown voice ${JSON.stringify(a.voice)}. Use one of: ${VOICE_NAMES.join(', ')} (aliases like rhodes, grand piano, synth pad, string also work).`); }
  if (a.melodyVoice !== undefined && a.melodyVoice !== null) {
    if (/^(same|none|default)$/i.test(String(a.melodyVoice))) mv = null;
    else { mv = resolveVoice(a.melodyVoice); if (!mv) bad(`unknown melodyVoice ${JSON.stringify(a.melodyVoice)}. Use one of: ${VOICE_NAMES.join(', ')}, or "same".`); }
  }
  return () => { if (v) { voice = v; userAttack = null; userRelease = null; } if (mv !== undefined) melodyVoice = mv; applyVoiceUI(); };
}
const EX_SONG = '{"bpm":84,"voice":"epiano","bars":8,"chords":"Am7 | Dm7 | G7 | Cmaj7","melody":"E5:2 D5 C5 | B4:3 - | C5 E5 G5:2 | E5:4","play":true}';

reg('setVoice', '{"voice":"epiano","reverb":0.35}', (a, ai) => {
  const apply = voiceArgs(a);
  if (a.voice === undefined || a.voice === null) bad('setVoice needs "voice": ' + VOICE_NAMES.join(', ') + '.');
  let rv = null, at = null, rl = null;
  if (a.reverb !== undefined && a.reverb !== null) { rv = toNum(a.reverb); if (!isFinite(rv) || rv < 0 || rv > 1) bad(`reverb must be a number from 0 to 1 (got ${JSON.stringify(a.reverb)}).`); }
  if (a.attack !== undefined && a.attack !== null) { at = toNum(a.attack); if (!isFinite(at) || at < 0 || at > 2) bad(`attack must be seconds from 0 to 2 (got ${JSON.stringify(a.attack)}).`); }
  if (a.release !== undefined && a.release !== null) { rl = toNum(a.release); if (!isFinite(rl) || rl < 0.01 || rl > 5) bad(`release must be seconds from 0.01 to 5 (got ${JSON.stringify(a.release)}).`); }
  ensureAudio();
  apply();
  if (rv !== null) { reverbAmt = rv; if (wet) wet.gain.value = rv; }
  if (at !== null) userAttack = at;
  if (rl !== null) userRelease = rl;
  scheduleState(true);
  const p = voiceParams(voice);
  return ok(`Instrument: ${voice}${melodyVoice ? ' (melody: ' + melodyVoice + ')' : ''}, reverb ${reverbAmt}, attack ${p.atk}s, release ${p.rel}s.${tr.playing ? ' Applies to notes that start from now on.' : ''}`, { voice, melodyVoice, reverb: reverbAmt, attack: p.atk, release: p.rel });
});

reg('setBPM', '{"bpm":90,"swing":0}', (a, ai) => {
  const apply = tempoArgs(a);
  changeTempo(apply); scheduleState();
  return ok(`Tempo set: ${bpm} BPM, swing ${swing}, one bar (${song.beatsPerBar} beats) = ${barMs()} ms.${tr.playing ? ' Playing; the new tempo is applied from now.' : ''} Use the same bpm in Sound Pad to play in time.`, { bpm, swing, barMs: barMs() });
});

function playResult(r, sync, verb) {
  const inMs = Math.round((r.t0 - wall()) * 1000);
  return `${verb} Sound starts in ${inMs} ms${sync === 'bar' ? ' on the next bar line of the shared clock' : ''}; downbeat at wall-clock ${Math.round(r.t0 * 1000)} ms, bar = ${barMs()} ms, song length ${Math.round(song.bars * barMs())} ms${song.loop ? ' (looping)' : ''}.${audioNote()}`;
}
function writeSong(a, ai, defBeats, replaceOnly) {
  const warns = [];
  const doTempo = tempoArgs(a), doVoice = voiceArgs(a);
  if (a.chords === undefined && a.melody === undefined) bad('give `chords` and/or `melody`.');
  const bpb = a.beatsPerBar !== undefined && a.beatsPerBar !== null ? parseBeatsPerBar(a.beatsPerBar) : 4;
  const octave = a.octave !== undefined && a.octave !== null ? parseOctave(a.octave) : null;
  const mOct = a.melodyOctave !== undefined && a.melodyOctave !== null ? parseOctave(a.melodyOctave, 'melodyOctave') : 4;
  const arp = parseArp(a.arpeggiate);
  const key = a.key;
  const bpc = a.beatsPerChord !== undefined && a.beatsPerChord !== null ? parseBeats(a.beatsPerChord, 'beatsPerChord') : defBeats;
  let chords = [], chordBeats = 0, mel = { notes: [], beats: 0 };
  if (a.chords !== undefined && a.chords !== null) { chords = parseProgression(a.chords, { warns, octave, key, beatsPerBar: bpb, defBeats: bpc, arp }); chordBeats = chords.reduce((n, c) => n + c.dur, 0); }
  if (a.melody !== undefined && a.melody !== null) mel = parseMelody(a.melody, mOct, warns);
  let bars;
  const explicit = a.bars !== undefined && a.bars !== null;
  if (explicit) { const n = toNum(a.bars); if (!isFinite(n) || n < 1 || n > 64 || Math.round(n) !== n) bad(`bars must be a whole number from 1 to 64 (got ${JSON.stringify(a.bars)}).`); bars = n; }
  else bars = Math.max(1, Math.ceil(Math.max(chordBeats, mel.beats) / bpb - 1e-6));
  const total = bars * bpb;
  let chordLane, melLane;
  if (explicit) {
    chordLane = tileChords(chords, bpb, bars, warns);
    melLane = tileMelody(mel.notes, Math.ceil(mel.beats / bpb - 1e-6) * bpb, total, warns, bpb);
  } else {
    chordLane = tileChords(chords, bpb, bars, warns);
    if (chordBeats > 0 && chordBeats < total - 1e-6) warns.push(`the chords (${plural(Math.round(chordBeats / bpb * 100) / 100, 'bar')}) were repeated to fill the ${plural(bars, 'bar')} of the song`);
    melLane = mel.notes.slice();
  }
  if (a.sync !== undefined && a.sync !== null && a.sync !== 'now' && a.sync !== 'bar') bad(`sync must be "now" or "bar" (got ${JSON.stringify(a.sync)}).`);
  if (!chordLane.some((c) => !c.rest && c.midis.length) && !melLane.length) bad('there is nothing to play: the chords are all rests and the melody has no notes. Give at least one chord or note.');
  const bass = a.bass === true;
  // commit
  const wasPlaying = tr.playing;
  if (wasPlaying) killTransport(true);
  doTempo(); doVoice();
  song = { bars, beatsPerBar: bpb, chords: chordLane, melody: melLane, bass, loop: a.loop !== undefined && a.loop !== null ? !!a.loop : false };
  renderAll();
  if (ai) highlightAi(`AI wrote ${bars} bars · ${chordLane.filter((c) => !c.rest).length} chords · ${melLane.length} notes`);
  scheduleState(true);
  return { warns, wasPlaying };
}

reg('setSong', EX_SONG, (a, ai) => {
  const { warns, wasPlaying } = writeSong(a, ai, null, true);
  const sync = a.sync === 'bar' ? 'bar' : 'now';
  let text = `Song written: ${plural(song.bars, 'bar')} of ${song.beatsPerBar} beats at ${bpm} BPM, ${voice}${melodyVoice ? ' + melody ' + melodyVoice : ''}. Chords: ${song.chords.length ? chordLine() : 'none'}. Melody: ${song.melody.length ? plural(song.melody.length, 'note') + ' (' + melodyText() + ')' : 'none'}.${warnTail(warns)}`;
  if (a.play === true || (a.play === undefined && wasPlaying)) {
    const r = startTransport({ sync });
    text += ' Playing: ' + playResult(r, sync, '').trim();
  } else {
    if (wasPlaying) { setPlayUI(false); emit('playback-end', { bars: song.bars, reason: 'replaced' }); }
    text += ' Not playing yet; call startPlayback to hear it.';
  }
  return ok(text, { bars: song.bars, bpm, voice, melodyVoice, chords: song.chords.map((c) => c.name), melodyNotes: song.melody.length, playing: tr.playing });
});

reg('playProgression', '{"chords":[{"chord":"Am7","duration":4},{"chord":"Dm7","duration":4}],"bpm":90,"loop":true}', (a, ai) => {
  if (a.chords === undefined || a.chords === null) bad('playProgression needs `chords`: a bar chart string like "Am | F | C | G" or a list of chord names / {chord, duration}.');
  const { warns } = writeSong({ chords: a.chords, bpm: a.bpm, loop: a.loop === true, beatsPerChord: a.beatsPerChord, key: a.key, melody: undefined }, ai, 2, true);
  const r = startTransport({ sync: 'now' });
  return ok(`Playing ${plural(song.chords.filter((c) => !c.rest).length, 'chord')} (${plural(song.bars, 'bar')}) at ${bpm} BPM${song.loop ? ' (looping)' : ''}: ${chordLine()}. ` + playResult(r, 'now', '').trim() + warnTail(warns), { bars: song.bars, bpm, loop: song.loop, durationMs: Math.round(totalBeats() * beatSec() * 1000) });
});

reg('playMelody', '{"notes":"E4 G4 B4:2 - | A4 G4 E4:4","bpm":100}', (a, ai) => {
  if (a.notes === undefined || a.notes === null) bad('playMelody needs `notes`: a string like "C4 D4 E4:2 G4" or a list of notes.');
  if (a.octave !== undefined && a.octave !== null) parseOctave(a.octave, 'octave');
  const { warns } = writeSong({ melody: a.notes, bpm: a.bpm, melodyOctave: a.octave, chords: undefined }, ai, null, true);
  const r = startTransport({ sync: 'now' });
  return ok(`Playing a melody of ${plural(song.melody.length, 'note')} (${plural(song.bars, 'bar')}) at ${bpm} BPM: ${melodyText()}. ` + playResult(r, 'now', '').trim() + warnTail(warns), { bars: song.bars, bpm, notes: song.melody.length, durationMs: Math.round(totalBeats() * beatSec() * 1000) });
});

reg('playChord', '{"chord":"Am7","duration":4,"arpeggiate":"up"}', (a, ai) => {
  if (a.chord === undefined || a.chord === null) bad('playChord needs `chord`, a name such as "Am7" or a list of notes such as ["C4","E4","G4"].');
  const warns = [];
  const octave = a.octave !== undefined && a.octave !== null ? parseOctave(a.octave) : null;
  const dur = a.duration !== undefined && a.duration !== null ? parseBeats(a.duration, 'duration') : 2;
  const vel = a.velocity !== undefined && a.velocity !== null ? parseVel(a.velocity) : 0.7;
  const arp = parseArp(a.arpeggiate);
  const c = parseChord(a.chord, { warns, octave, key: a.key });
  if (c.rest) bad('a rest cannot be played; give a chord name.');
  ensureAudio();
  const sec = dur * beatSec(), t = (ctx ? ctx.currentTime : 0) + 0.01;
  const plan = [];
  if (!arp) c.midis.forEach((m) => plan.push([0, m, sec]));
  else { const n = c.midis.length, step = dur >= 2 ? 0.5 * beatSec() : Math.max(0.05, sec / n); let seq = c.midis.slice(); if (arp === 'down') seq.reverse(); else if (arp === 'updown' && n > 2) seq = seq.concat(c.midis.slice(1, -1).reverse()); for (let k = 0, b = 0; b < sec - 1e-6 && k < 128; k++, b += step) plan.push([b, seq[k % seq.length], Math.min(step * 1.7, sec - b)]); }
  const lv = vel;
  if (audioRunning()) plan.forEach(([dt, m, d]) => { try { playNote(t + dt, m, d, lv, liveBus, 'chord', false); } catch (e) { /* ignore */ } });
  showChordNow(c);
  plan.forEach(([dt, m, d]) => { setTimeout(() => keyOn(m, pcColor(c.midis[0])), dt * 1000); setTimeout(() => keyOff(m), (dt + d) * 1000); });
  setTimeout(() => { if (!tr.playing && !liveNotes.size) clearStage(); }, sec * 1000 + 600);
  emit('chord-start', { chord: c.name, notes: c.midis.map((m) => midiName(m)), source: 'playChord' });
  return ok(`Played ${c.name} (${c.midis.map((m) => midiName(m)).join(' ')}) for ${dur} beats = ${Math.round(sec * 1000)} ms at velocity ${Math.round(vel * 100) / 100}${arp ? ', arpeggiated ' + arp : ''} on ${voice}.${warnTail(warns)}${audioNote()}`, { chord: c.name, notes: c.midis.map((m) => midiName(m)), durationMs: Math.round(sec * 1000) });
});

reg('startPlayback', '{"sync":"bar"}', (a) => {
  if (!hasSong()) bad('there is no song to play yet. Write one first with setSong, e.g. ' + EX_SONG);
  const sync = a.sync === 'bar' ? 'bar' : a.sync === undefined || a.sync === null || a.sync === 'now' ? 'now' : bad(`sync must be "now" or "bar" (got ${JSON.stringify(a.sync)}).`);
  let fromBar = 1;
  if (a.fromBar !== undefined && a.fromBar !== null) { const n = toNum(a.fromBar); if (!isFinite(n) || Math.round(n) !== n || n < 1) bad(`fromBar must be a whole number from 1 to ${song.bars} (got ${JSON.stringify(a.fromBar)}).`); fromBar = n; }
  const r = startTransport({ fromBar, sync, loop: a.loop });
  return ok(`Playing ${plural(song.bars, 'bar')} at ${bpm} BPM (${voice}). ` + playResult(r, sync, '').trim(), { playing: true, bars: song.bars, bpm, downbeatEpochMs: Math.round(r.t0 * 1000), startsInMs: Math.round((r.t0 - wall()) * 1000), barMs: barMs(), loop: song.loop, audioReady: audioRunning() });
});

reg('stop', '{}', () => {
  const was = stopTransport('stopped');
  clearLive(); clearStage();
  return ok(was ? `Stopped and rewound. The song (${songLine()}) is still loaded; startPlayback plays it again.` : `Nothing was playing. ${hasSong() ? 'The song (' + songLine() + ') is loaded.' : 'No song is loaded.'}`, { playing: false });
});

reg('getState', '{}', () => {
  const bar = tr.playing && tr.cur && tr.cur.bar ? tr.cur.bar : null;
  const chords = song.chords.map((c) => ({ chord: c.rest ? null : c.name, bar: barOf(c.beat), beat: Math.round(((c.beat % song.beatsPerBar) + 1) * 100) / 100, beats: Math.round(c.dur * 100) / 100, ...(c.arp ? { arpeggiate: c.arp } : {}) }));
  const text = `Chord Pad: instrument ${voice}${melodyVoice ? ', melody ' + melodyVoice : ''}, ${bpm} BPM, swing ${swing}, reverb ${reverbAmt}, ${song.beatsPerBar} beats per bar, one bar = ${barMs()} ms. ${hasSong() ? `Song ${plural(song.bars, 'bar')}${song.loop ? ' (loops)' : ''}.` : 'The song is empty.'} ${tr.playing ? `PLAYING${bar ? ` at bar ${bar}/${song.bars}` : ''}.` : 'Stopped.'} Audio ${audioRunning() ? 'enabled' : 'not unlocked yet (needs a user click)'}.${song.chords.length ? `\nChords (bar chart, | = bar line, name:beats when not sharing the bar evenly): ${chordLine()}` : ''}${song.melody.length ? `\nMelody (${plural(song.melody.length, 'note')}; | = bar line, - = rest, :n = beats): ${melodyText()}` : ''}`;
  return ok(text, { voice, melodyVoice, bpm, swing, reverb: reverbAmt, loop: song.loop, playing: tr.playing, bar, bars: song.bars, beatsPerBar: song.beatsPerBar, audioReady: audioRunning(), chords, melody: melodyText() });
});

reg('clearSong', '{}', () => {
  const had = hasSong();
  if (tr.playing) stopTransport('cleared');
  song = { bars: 0, beatsPerBar: 4, chords: [], melody: [], bass: false, loop: false };
  renderAll(); scheduleState(true);
  return ok(had ? 'Song erased. Instrument and tempo are kept. Write a new one with setSong.' : 'The song was already empty.');
});

// ---------------------------------------------------------------- 9. lifecycle
renderAll();
clearStage();
requestAnimationFrame(frame);
window.addEventListener('resize', () => { /* layout is percentage based */ });
mup.onReady((params) => {
  if (params && params.theme === 'dark') document.body.classList.add('dark');
  ensureAudio(); // create (and, where the browser allows, start) the audio clock early so the first notes are on time
  const saved = params && params.savedState;
  if (saved && typeof saved === 'object') { try { restore(saved); renderAll(); } catch (e) { /* ignore a bad saved state */ } }
  mup.updateState(stateSummary(), serialise());
});
mup.onThemeChange((theme) => { document.body.classList.toggle('dark', theme === 'dark'); });
