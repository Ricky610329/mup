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
  // The chord root sits in octave 4 unless `octave` says otherwise (C4 = MIDI 60), exactly as in the original panel:
  // the root is not wrapped, so every chord is built upward from its root in that octave.
  const rootSemi = NOTE_BASE[m[1].toLowerCase()] + accOf(m[2]);
  const pc = (rootSemi + 12) % 12;
  const iv = qualityIntervals(m[3], warns, spec);
  const root = ((o.octave != null ? o.octave : 4) + 1) * 12 + rootSemi;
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
// Arpeggiate, as in the original panel: 'down' plays the chord from the top note down; any other true value
// ('up', true, 'updown', ...) plays it from the bottom note up; false / null / "none" play the notes together.
function parseArp(v) {
  if (v === undefined || v === null || v === false || v === 0) return null;
  if (v === true) return 'up';
  const s = String(v).trim().toLowerCase();
  if (s === '' || s === 'false' || s === 'none' || s === 'off' || s === 'no') return null;
  return s === 'down' ? 'down' : 'up';
}

// ---------------------------------------------------------------- 2. audio engine
// Signal path:
//   voice -> note gain (velocity x instrument trim x chord-size factor) -> bus -> inBus --+--> dry (1.0) ------------+
//                                              +--> wet (reverb, 0.3) -> convolver ---------------------------------+
//   -> mix (headroom, -6.9 dB) -> limiter (safety only: -4 dBFS, ratio 20, 2 ms attack) -> master (volume slider) -> out
//   The analyser for the level meter is a side branch on inBus. The limiter is the same as Sound Pad's, so both
//   panels have the same look-ahead delay and stay aligned.
let ctx = null, master = null, analyser = null, dry = null, wet = null, conv = null, inBus = null, liveBus = null, mixBus = null, limiter = null;
const MIX_GAIN = 0.45;
let masterVolume = 1.0, reverbAmt = 0.3;
let clockOffset = null;
const wall = () => (performance.timeOrigin + performance.now()) / 1000;
// Reverb impulse response: 2 seconds of white noise with a decay of power 3 (the original's).
function createImpulseResponse(c, duration, decay) {
  const len = c.sampleRate * duration;
  const buf = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
  }
  return buf;
}
function ensureAudio() {
  try {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC({ latencyHint: 'interactive' });
      conv = ctx.createConvolver();
      conv.buffer = createImpulseResponse(ctx, 2, 3);
      dry = ctx.createGain(); wet = ctx.createGain();
      dry.gain.value = 1; wet.gain.value = reverbAmt;
      master = ctx.createGain(); master.gain.value = masterVolume; master.connect(ctx.destination);
      limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -4; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.002; limiter.release.value = 0.15;
      // After the limiter each panel is turned down a further 3.5 dB. One panel alone then peaks near -4 dBFS,
      // and the two panels playing together (their outputs simply add) stay under full scale.
      const outTrim = ctx.createGain(); outTrim.gain.value = 0.668;
      limiter.connect(outTrim); outTrim.connect(master);
      mixBus = ctx.createGain(); mixBus.gain.value = MIX_GAIN; mixBus.connect(limiter);
      dry.connect(mixBus);
      wet.connect(conv).connect(mixBus);
      inBus = ctx.createGain(); inBus.gain.value = 1;
      inBus.connect(dry); inBus.connect(wet);
      analyser = ctx.createAnalyser(); analyser.fftSize = 1024; inBus.connect(analyser);
      liveBus = ctx.createGain(); liveBus.gain.value = 1; liveBus.connect(inBus);
      ctx.onstatechange = refreshAudioState;
    }
    if (ctx.state === 'suspended') { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); }
  } catch (e) { return ctx; }
  refreshAudioState();
  return ctx;
}
const audioRunning = () => !!ctx && ctx.state === 'running';
function refreshAudioState() { document.body.classList.toggle('need-gesture', !!ctx && ctx.state !== 'running' && !!tr && tr.playing); }
// Wall clock -> audio clock (same code in Sound Pad). AudioContext.getOutputTimestamp() tells which context time is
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
  if (!r) { clockOffset = null; return; }
  if (clockOffset === null || Math.abs(r.o - clockOffset) > 0.03) clockOffset = r.o;
  else clockOffset += (r.o - clockOffset) * (r.exact ? 0.3 : 0.03);
}
['pointerdown', 'keydown', 'touchstart'].forEach((ev) => document.addEventListener(ev, () => { if (ctx || tr.playing) ensureAudio(); }, { capture: true, passive: true }));
// The original stopAll() silenced everything that was sounding, notes from playChord and key taps included, and ran at
// the start of playProgression / playMelody. Notes that did not come from the song go through liveBus, so a stop swaps
// it for a fresh one and fades the old one out (about 15 ms, like the song bus).
function silenceLive() {
  if (!ctx || !liveBus) return;
  const old = liveBus, t = ctx.currentTime;
  try { old.gain.cancelScheduledValues(t); old.gain.setTargetAtTime(0, t, 0.015); } catch (e) { /* ignore */ }
  liveBus = ctx.createGain(); liveBus.gain.value = 1; liveBus.connect(inBus);
  setTimeout(() => { try { old.disconnect(); } catch (e) { /* ignore */ } }, 600);
}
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
// Attack / release each voice gets when it is picked from the instrument menu (the original's table).
const VOICE_DEFAULTS = {
  piano:   { attack: 0.01, release: 0.3 },
  epiano:  { attack: 0.01, release: 0.3 },
  pad:     { attack: 0.3,  release: 1.0 },
  organ:   { attack: 0.01, release: 0.02 },
  strings: { attack: 0.15, release: 0.6 }
};
const VOICE_ALIASES = { 'e.piano': 'epiano', 'e-piano': 'epiano', 'e piano': 'epiano', 'electric piano': 'epiano', 'electricpiano': 'epiano', 'rhodes': 'epiano', 'wurlitzer': 'epiano', 'keys': 'epiano', 'grand piano': 'piano', 'grandpiano': 'piano', 'acoustic piano': 'piano', 'synth pad': 'pad', 'synthpad': 'pad', 'warm pad': 'pad', 'synth': 'pad', 'string': 'strings', 'string ensemble': 'strings', 'violin': 'strings', 'violins': 'strings', 'orchestra': 'strings', 'hammond': 'organ', 'church organ': 'organ' };
function resolveVoice(v) {
  if (typeof v !== 'string') return null;
  const k = v.trim().toLowerCase();
  if (VOICE_NAMES.includes(k)) return k;
  return VOICE_ALIASES[k] || null;
}
let voice = 'piano', melodyVoice = null;          // melodyVoice null = same as voice
// Envelope settings, shared by all voices. They start at 0.01 / 0.3 and stay as set: the instrument menu resets
// them to the table above, setVoice only changes them when given attack / release (as in the original).
let voiceAttack = 0.01, voiceRelease = 0.3;

// The five voices are the original panel's playNoteWithVoice, ported node for node. They add the voice name as an
// argument (the original read one global), and the caller passes the AudioContext time `when` it wants.
function playNoteWithVoice(freq, when, duration, velocity, output, currentVoice) {
  const c = ctx;
  // attack >= 3 ms and release >= 30 ms so no note starts or ends with a step; a note shorter than its attack stage
  // is held until that stage ends, so its envelope never jumps from a half-finished ramp to the sustain level.
  const atk = Math.max(0.003, voiceAttack);
  const rel = Math.max(0.03, voiceRelease);
  const stage = { piano: 0.08, epiano: atk, pad: Math.max(atk, 0.3), organ: atk, strings: Math.max(atk, 0.15) }[currentVoice] || atk;
  const endTime = when + Math.max(duration, stage + 0.005);
  const releaseEnd = endTime + rel;
  const nodes = [];

  switch (currentVoice) {
    case 'piano': {
      // 2 detuned sine oscillators, percussive envelope
      for (const detune of [-3, 3]) {
        const osc = c.createOscillator();
        const g = c.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        osc.detune.value = detune;
        g.gain.setValueAtTime(0, when);
        g.gain.linearRampToValueAtTime(velocity * 0.5, when + Math.min(atk, 0.005));
        g.gain.exponentialRampToValueAtTime(velocity * 0.2, when + 0.08);
        g.gain.setValueAtTime(velocity * 0.2, endTime);
        g.gain.exponentialRampToValueAtTime(0.001, releaseEnd);
        osc.connect(g).connect(output);
        osc.start(when);
        osc.stop(releaseEnd + 0.01);
        nodes.push(osc);
      }
      break;
    }
    case 'epiano': {
      // sine + triangle with slight FM, warm tone
      const mod = c.createOscillator();
      const modGain = c.createGain();
      mod.type = 'sine';
      mod.frequency.value = freq * 2;
      modGain.gain.value = freq * 0.5;
      mod.connect(modGain);

      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      modGain.connect(osc.frequency);
      g.gain.setValueAtTime(0, when);
      g.gain.linearRampToValueAtTime(velocity * 0.45, when + atk);
      g.gain.setValueAtTime(velocity * 0.35, endTime);
      g.gain.exponentialRampToValueAtTime(0.001, releaseEnd);
      osc.connect(g).connect(output);
      osc.start(when); osc.stop(releaseEnd + 0.01);
      mod.start(when); mod.stop(releaseEnd + 0.01);
      nodes.push(osc, mod);

      const osc2 = c.createOscillator();
      const g2 = c.createGain();
      osc2.type = 'triangle';
      osc2.frequency.value = freq;
      g2.gain.setValueAtTime(0, when);
      g2.gain.linearRampToValueAtTime(velocity * 0.2, when + atk);
      g2.gain.setValueAtTime(velocity * 0.15, endTime);
      g2.gain.exponentialRampToValueAtTime(0.001, releaseEnd);
      osc2.connect(g2).connect(output);
      osc2.start(when); osc2.stop(releaseEnd + 0.01);
      nodes.push(osc2);
      break;
    }
    case 'pad': {
      // 3 detuned sawtooth through lowpass, slow attack, long release
      const padRel = Math.max(rel, 1.0);
      const padAtk = Math.max(atk, 0.3);
      const padEnd = endTime + padRel;
      const filter = c.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 1200;
      filter.Q.value = 1;
      filter.connect(output);
      for (const detune of [-7, 0, 7]) {
        const osc = c.createOscillator();
        const g = c.createGain();
        osc.type = 'sawtooth';
        osc.frequency.value = freq;
        osc.detune.value = detune;
        g.gain.setValueAtTime(0, when);
        g.gain.linearRampToValueAtTime(velocity * 0.25, when + padAtk);
        g.gain.setValueAtTime(velocity * 0.25, endTime);
        g.gain.exponentialRampToValueAtTime(0.001, padEnd);
        osc.connect(g).connect(filter);
        osc.start(when); osc.stop(padEnd + 0.01);
        nodes.push(osc);
      }
      break;
    }
    case 'organ': {
      // multiple harmonics (1x, 2x, 3x) with equal gain, no decay
      for (const harmonic of [1, 2, 3]) {
        const osc = c.createOscillator();
        const g = c.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq * harmonic;
        const vol = velocity * 0.3 / harmonic;
        g.gain.setValueAtTime(0, when);
        g.gain.linearRampToValueAtTime(vol, when + atk);
        g.gain.setValueAtTime(vol, endTime);
        g.gain.linearRampToValueAtTime(0, endTime + Math.max(0.02, Math.min(rel, 0.06)));
        osc.connect(g).connect(output);
        osc.start(when); osc.stop(endTime + 0.07);
        nodes.push(osc);
      }
      break;
    }
    case 'strings': {
      // 2 detuned sawtooth through lowpass, slow attack, slow release
      const strAtk = Math.max(atk, 0.15);
      const strRel = Math.max(rel, 0.6);
      const strEnd = endTime + strRel;
      const filter = c.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 2000;
      filter.Q.value = 0.5;
      filter.connect(output);
      for (const detune of [-5, 5]) {
        const osc = c.createOscillator();
        const g = c.createGain();
        osc.type = 'sawtooth';
        osc.frequency.value = freq;
        osc.detune.value = detune;
        g.gain.setValueAtTime(0, when);
        g.gain.linearRampToValueAtTime(velocity * 0.35, when + strAtk);
        g.gain.setValueAtTime(velocity * 0.3, endTime);
        g.gain.exponentialRampToValueAtTime(0.001, strEnd);
        osc.connect(g).connect(filter);
        osc.start(when); osc.stop(strEnd + 0.01);
        nodes.push(osc);
      }
      break;
    }
  }
  return nodes;
}
// Start time for a note: its exact audio-clock time. A note due now starts 15 ms ahead: currentTime moves in ~10 ms
// blocks, and an envelope that starts in the already-rendered past would jump instead of ramping up from zero.
function startAt(t) { return Math.max(t, ctx.currentTime + 0.015); }
// Instrument trims (dB) so that a Cmaj7 at velocity 0.7 has the same momentary loudness (BS.1770) on every instrument.
const VOICE_TRIM_DB = { piano: -1.4, epiano: -5.5, pad: -1.2, organ: -1.6, strings: -2.1 };
// One note through the voice, behind a gain node holding velocity x trim x 1/sqrt(n), where n is the number of notes
// of the chord it belongs to: a chord is as loud as one note of the same instrument instead of n times louder.
// `n` is given by the sequencer and playChord; notes started without it at the same time on the same bus (a chord
// block tapped in the timeline) are grouped and scaled together.
let noteGroup = { when: -1, bus: null, which: null, gains: [], vel: 0 };
function playNote(t, midi, durSec, vel, bus, which, voiceVel, n) {
  if (!audioRunning()) return null;
  const name = which === 'melody' && melodyVoice ? melodyVoice : voice;
  const when = startAt(t);
  const out = ctx.createGain();
  const base = vel * Math.pow(10, (VOICE_TRIM_DB[name] || 0) / 20);
  if (n) out.gain.value = base / Math.sqrt(Math.max(1, n));
  else {
    const g = noteGroup;
    if (g.bus === bus && g.which === which && Math.abs(g.when - when) < 0.002 && Math.abs(g.vel - base) < 1e-9) g.gains.push(out);
    else noteGroup = { when, bus, which, gains: [out], vel: base };
    const k = noteGroup.gains.length;
    noteGroup.gains.forEach((x) => { x.gain.value = base / Math.sqrt(k); });
  }
  out.connect(bus);
  return playNoteWithVoice(midiFreq(midi), when, durSec, 1, out, name);
}

// ---------------------------------------------------------------- 4. song model
// swing is stored and reported, but, as in the original panel, it does not change the timing of the notes.
let bpm = 120, swing = 0;
// song: lanes in beats. chords [{name, midis, beat, dur, arp, rest}], melody [{midi, beat, dur, vel}].
// len = length in beats (what plays before the end or the loop; playProgression / playMelody play exactly what they
// were given, so len need not be a whole number of bars). tempo = a one-off tempo from playProgression / playMelody
// (null = use the panel tempo).
let song = { bars: 0, beatsPerBar: 4, len: 0, tempo: null, chords: [], melody: [], bass: false, loop: false };
const hasSong = () => song.bars > 0 && (song.chords.length > 0 || song.melody.length > 0);
const totalBeats = () => song.len > 0 ? song.len : song.bars * song.beatsPerBar;
const effBpm = () => song.tempo || bpm;
const beatSec = () => 60 / effBpm();
// Levels, as in the original panel: chords and melody notes sound at 0.7 (a key tap at 0.7 inside the voice).
const NOTE_VEL = 0.7;
function parseBpm(v) {
  let n = v;
  if (typeof v === 'string') n = parseFloat(v.replace(/bpm/i, '').replace(',', '.').trim());
  if (typeof n !== 'number' || !isFinite(n) || n <= 0) bad(`bpm must be a positive number, e.g. 90 or "90bpm" (got ${JSON.stringify(v)}).`);
  if (n > 1000) bad(`bpm ${n} is out of range (the tempo box accepts 30-300).`);
  return Math.round(n * 10) / 10;
}
// As in the original panel: a number is clamped to 0..1; a string such as "40%" is also accepted.
function parseSwing(v) {
  let n = v;
  if (typeof v === 'string') { const pct = v.includes('%'); n = parseFloat(v.replace('%', '')); if (pct && isFinite(n)) n /= 100; }
  if (typeof n !== 'number' || !isFinite(n)) bad(`swing must be a number from 0 (straight) to 1 (got ${JSON.stringify(v)}).`);
  return Math.round(Math.max(0, Math.min(1, n)) * 100) / 100;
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
// A velocity is used as given (0.7 is the normal level), as in the original panel.
function parseVel(v) {
  const n = toNum(v);
  if (!isFinite(n) || n < 0 || n > 4) bad(`velocity must be a number from 0 to 1 (got ${JSON.stringify(v)}); 0.7 is a normal level.`);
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
  const add = (midi, start, dur, vel) => { notes.push({ midi, beat: start, dur, vel: vel == null ? NOTE_VEL : vel }); };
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

// Notes of one chord as [start offset s, midi, length s]: the original scheduleChord. All notes together for the whole
// chord, or (arpeggiate) one after another from the bottom ('up') or the top ('down'), min(0.08 s, length / notes / 2)
// apart, each held until the end of the chord.
function chordNotePlan(midis, durSec, arp) {
  const seq = arp === 'down' ? midis.slice().reverse() : midis.slice();
  if (!arp) return seq.map((m) => [0, m, durSec]);
  const delay = Math.min(0.08, durSec / seq.length / 2), out = [];
  seq.forEach((m, i) => { const d = durSec - i * delay; if (d > 0) out.push([i * delay, m, d]); });
  return out;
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
    if (song.bass) plan.push({ beat: c.beat, ord: 2, kind: 'note', midi: Math.max(24, c.midis[0] - 24 - (c.midis[0] - 24 > 52 ? 12 : 0)), dur: c.dur, vel: NOTE_VEL, which: 'chord', ci: i, bass: true });
    // As in the original scheduleChord: a chord sounds all its notes together for the whole chord length; an
    // arpeggiated chord strums them one after another (up, or from the top for "down"), each held to the chord end.
    const seq = c.arp === 'down' ? c.midis.slice().reverse() : c.midis.slice();
    seq.forEach((m, k) => plan.push({ beat: c.beat, ord: 2, kind: 'note', midi: m, dur: c.dur, vel: NOTE_VEL, which: 'chord', ci: i, n: seq.length, arp: c.arp ? { k, n: seq.length } : null }));
  });
  // Melody notes are gated to 90% of their length, as in the original playMelody.
  song.melody.forEach((n) => plan.push({ beat: n.beat, ord: 3, kind: 'note', midi: n.midi, dur: n.dur * 0.9, vel: n.vel, which: 'melody' }));
  plan.sort((a, b) => a.beat - b.beat || a.ord - b.ord);
  plan.push({ beat: total, ord: 9, kind: 'end' });
  return plan;
}
// Swing is stored but, as in the original panel, never applied to the timing.
function swungBeat(beat) { return beat; }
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
  tr = { playing: true, finishing: false, bus: makeBus(), timer: null, plan, ptr, pass: 0, t0, fromBeat, cues: [], cur: { beat: fromBeat, bar: Math.floor((fromBeat + 1e-6) / bpb) + 1 }, loops: 0, startEmitted: !!o.silent, silentStart: !!o.silent, aoff: null };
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
  let dur = ev.dur * beatSec(), off = 0;
  if (ev.arp) {
    // original arpeggio timing: notes start min(0.08 s, chord length / notes / 2) apart and all end with the chord
    const step = Math.min(0.08, dur / ev.arp.n / 2);
    off = ev.arp.k * step; dur -= off;
    if (dur <= 0) return;
  }
  const bus = tr.bus;
  if (audioRunning() && clockOffset !== null && bus) {
    if (tr.aoff === null) tr.aoff = clockOffset; // one wall->audio offset per start: later clock readings never nudge notes
    try { playNote(t + off + tr.aoff, ev.midi, dur, ev.vel, bus, ev.which, false, ev.n || 1); } catch (e) { /* never stall the sequencer */ }
  }
  tr.cues.push({ t: t + off, kind: 'on', midi: ev.midi, which: ev.which, ci: ev.ci, bass: ev.bass });
  tr.cues.push({ t: t + off + Math.min(dur, 8), kind: 'off', midi: ev.midi, which: ev.which, bass: ev.bass });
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
  play: $('playBtn'), playLabel: $('playLabel'), bpmInput: $('bpmInput'), voice: $('voiceSelect'), loop: $('loopBtn'), vol: $('volSlider'), meter: $('meter'),
  menuLoop: $('menuLoop'), stage: $('stage'), chordName: $('chordName'), chordNotes: $('chordNotes'), tl: $('timeline'), ruler: $('tlRuler'), body: $('tlBody'),
  chords: $('tlChords'), roll: $('tlRoll'), head: $('tlHead'), kb: $('keyboard'),
  statusLine: $('statusLine'), statusText: $('statusText'), tempoBox: $('tempoBox'), volVal: $('volVal'), more: $('moreBtn'), menu: $('menu'), menuVol: $('menuVol')
};
let callerLlm = false;   // true while a model call is being handled: only then does the panel draw the AI's mark
let statusNote = null, statusMark = false, statusKey = '';
// The few icons the panel draws itself (inner markup from docs/icons/icons.json, Lucide).
const ICONS = {
  play: '<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>',
  'keyboard-music': '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="M6 8h4"/><path d="M14 8h.01"/><path d="M18 8h.01"/><path d="M2 12h20"/><path d="M6 12v4"/><path d="M10 12v4"/><path d="M14 12v4"/><path d="M18 12v4"/>'
};
const iconSvg = (name, cls) => `<svg class="ic${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
const VOICE_ZH = { piano: '鋼琴', epiano: '電鋼琴', pad: '合成墊音', organ: '管風琴', strings: '弦樂' };
// A status part is a string, a number ({n}), an icon ({ic}), a position ({pos}), a quiet separator ({dim}) or a name ({name}).
const sn = (n) => ({ n });
// bar and beat of the playhead (the song is 4/4 unless it says otherwise)
function posNow() {
  const b = tr.playing ? songBeatNow() : null;
  if (b === null || !hasSong()) return null;
  const bpb = song.beatsPerBar || 4;
  return { bar: Math.min(song.bars, Math.floor((b + 1e-6) / bpb) + 1), beat: Math.floor((b + 1e-6) % bpb) + 1 };
}
function baseStatus() {
  if (!hasSong()) return ['尚無和弦'];
  const v = [{ dim: '·' }, { ic: 'keyboard-music' }, { name: VOICE_ZH[voice] || voice }];
  const p = posNow();
  if (p) return [{ ic: 'play' }, { pos: p.bar + '.' + p.beat }, { dim: '/' }, sn(song.bars), '小節'].concat(v);
  return [sn(song.bars), '小節'].concat(v);
}
function statusTip() {
  if (statusNote !== null || !hasSong()) return '';
  const p = posNow();
  return (p ? `第 ${p.bar} 小節第 ${p.beat} 拍，共 ${song.bars} 小節，` : `共 ${song.bars} 小節，`) + (VOICE_ZH[voice] || voice);
}
function renderStatus() {
  const parts = statusNote !== null ? (Array.isArray(statusNote) ? statusNote : [statusNote]) : baseStatus();
  const key = (statusNote !== null ? 'n' : 'b') + JSON.stringify(parts);
  if (key === statusKey) return;
  statusKey = key;
  els.statusLine.classList.toggle('note', statusNote !== null && statusMark);
  const box = els.statusText; box.textContent = '';
  box.title = statusTip();
  const span = (cls, text) => { const e = document.createElement('span'); e.className = cls; e.textContent = text; box.appendChild(e); };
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
  statusNote = text; statusMark = !!mark; statusKey = '';
  clearTimeout(setStatus.t);
  setStatus.t = setTimeout(() => { statusNote = null; renderStatus(); }, 4000);
  renderStatus();
}
function restartMark(list) {
  list.forEach((e) => e.classList.remove('ai-new'));
  void els.tl.offsetWidth;
  list.forEach((e) => e.classList.add('ai-new'));
}
function readoutSync() {
  els.volVal.textContent = Math.round(+els.vol.value) + '%'; els.menuVol.value = els.vol.value;
  els.menuLoop.setAttribute('aria-checked', String(!!song.loop));
  for (const r of [els.vol, els.menuVol]) r.style.setProperty('--p', (+r.value / (+r.max || 100) * 100) + '%');   // the filled part of a slider
}
const meterSegs = [...els.meter.children];
let keyEls = {}, kbLo = 48, kbHi = 83;
const held = {};
let chordBlocks = [], noteRects = [];

function setPlayUI(playing) {
  els.play.classList.toggle('playing', playing);
  els.play.setAttribute('aria-label', playing ? '停止' : '播放');
  els.play.title = playing ? '停止' : '播放';
  els.playLabel.textContent = playing ? '停止' : '播放';
  updatePosText();
}
function updatePosText() { renderStatus(); }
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
  if (held[m] > 0) { k.classList.add('active'); k.style.setProperty('--note-glow', keyColor[m] || '#8B94A1'); }
  else { k.classList.remove('active'); k.style.removeProperty('--note-glow'); }
}
function keyOn(m, color) { held[m] = (held[m] || 0) + 1; keyColor[m] = color; paintKey(m); }
function keyOff(m) { if (held[m] > 0) held[m]--; paintKey(m); }
function clearLive() { for (const m of Object.keys(held)) { held[m] = 0; paintKey(+m); } noteRects.forEach((r) => r.el.classList.remove('now')); }
function flashKeys(midis, color, ms) { midis.forEach((m) => { keyOn(m, color); setTimeout(() => keyOff(m), ms); }); }

// ---- stage (current chord)
function showChordNow(ch) {
  if (!ch || ch.rest) { clearStage(); return; }
  els.chordName.textContent = ch.name || '和弦';
  els.chordName.classList.remove('idle'); els.chordName.classList.add('active');
  els.chordNotes.textContent = ch.midis.map((m) => midiName(m)).join('  ');
}
function clearStage() {
  els.chordName.textContent = '—';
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
    t.style.left = (b * bpb / total * 100) + '%'; t.style.width = (Math.min(bpb, total - b * bpb) / total * 100) + '%'; t.textContent = b % every === 0 ? String(b + 1) : '';
    t.dataset.bar = b + 1;
    els.ruler.appendChild(t);
    if (b > 0) { const l = document.createElement('div'); l.className = 'tl-bar-line'; l.style.left = (b * bpb / total * 100) + '%'; els.roll.appendChild(l); }
  }
  song.chords.forEach((c, i) => {
    const d = document.createElement('div');
    d.className = 'chord-block' + (c.rest ? ' rest' : '');
    d.style.left = (c.beat / total * 100) + '%'; d.style.width = (c.dur / total * 100) + '%';
    d.style.setProperty('--cc', c.rest || !c.midis.length ? '#94a3b8' : pcColor(c.midis[0])); d.style.setProperty('--d', Math.min(i * 90, 1200));
    d.textContent = c.rest ? '' : c.name; d.title = `${c.rest ? '休止' : c.name}，第 ${barOf(c.beat)} 小節，${Math.round(c.dur * 100) / 100} 拍`;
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
// The AI's mark. Only a model call draws it (callerLlm is set by reg()); the person's own edits get none.
function highlightAi(label) {
  if (!callerLlm) return;
  chordBlocks.forEach((b, i) => { b.style.animationDelay = Math.min(i * 90, 1200) + 'ms'; });
  restartMark([...chordBlocks, ...noteRects.map((r) => r.el)]);
  if (label) setStatus(label, true);
  clearTimeout(highlightAi.t);
  highlightAi.t = setTimeout(() => document.querySelectorAll('.ai-new').forEach((e) => e.classList.remove('ai-new')), 3000);
}
// the model changed the tempo or the instrument: mark the control and say so in the status line
function markSettings(el, label) {
  readoutSync();
  if (!callerLlm) return;
  restartMark([el]);
  setStatus(label, true);
  clearTimeout(highlightAi.t);
  highlightAi.t = setTimeout(() => document.querySelectorAll('.ai-new').forEach((e) => e.classList.remove('ai-new')), 3000);
}

// ---- live user keys. As in the original panel a key press plays a fixed 0.3 s note at 0.7 (there is no sustain pedal
// effect: holding the key does not lengthen the note); the key stays lit while the pointer is down.
const liveNotes = new Map();   // pointerId -> {midi}
function userNoteOn(midi, pid) {
  ensureAudio();
  userNoteOff(pid);
  const start = () => { try { playNote(ctx.currentTime, midi, 0.3, 0.7, liveBus, 'chord', true); } catch (e) { /* ignore */ } };
  if (audioRunning()) start();
  else if (ctx) { try { ctx.resume().then(() => { if (audioRunning()) start(); }).catch(() => {}); } catch (e) { /* ignore */ } }
  liveNotes.set(pid, { midi });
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
  if (audioRunning()) c.midis.forEach((m) => playNote(ctx.currentTime, m, dur, NOTE_VEL, liveBus, 'chord', false));
  showChordNow(c); flashKeys(c.midis, pcColor(c.midis[0]), dur * 1000);
  batchKey(null, c.name);
}

// meter, waveform, playhead
let meterLevel = 0, lastSegs = -1;
const mbuf = new Float32Array(1024), wbuf = new Uint8Array(1024);
function frame() {
  requestAnimationFrame(frame);
  let peak = 0;
  if (analyser && audioRunning()) { analyser.getFloatTimeDomainData(mbuf); for (let i = 0; i < mbuf.length; i += 2) { const a = Math.abs(mbuf[i]); if (a > peak) peak = a; } }
  meterLevel = Math.max(peak, meterLevel * 0.9);
  const segs = Math.min(8, Math.round(Math.sqrt(meterLevel) * 9));
  if (segs !== lastSegs) { lastSegs = segs; meterSegs.forEach((s, i) => { s.className = i < segs ? 'on' + (i >= 7 ? ' hot' : i >= 5 ? ' warn' : '') : ''; }); }
  // playhead
  const b = songBeatNow();
  if (b === null || !hasSong()) return;
  els.head.style.left = (b / totalBeats() * 100) + '%'; els.head.classList.add('show');
  const bt = Math.floor(b + 1e-6);
  if (bt !== frame.lastBeat) { frame.lastBeat = bt; renderStatus(); }   // the beat in the status line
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
  return `Chord Pad: ${v}, ${effBpm()} BPM, swing ${swing}. Song: ${songLine()}.${pl}`;
}
function serialise() {
  return {
    voice, melodyVoice, bpm, swing, reverb: reverbAmt, attack: voiceAttack, release: voiceRelease, bars: song.bars, beatsPerBar: song.beatsPerBar, len: song.len, tempo: song.tempo, loop: song.loop, bass: song.bass,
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
  if (typeof d.attack === 'number') voiceAttack = d.attack;
  if (typeof d.release === 'number') voiceRelease = d.release;
  if (Array.isArray(d.chords) && Array.isArray(d.melody) && d.bars > 0) {
    song = { bars: d.bars, beatsPerBar: d.beatsPerBar || 4, len: d.len || 0, tempo: d.tempo || null, loop: !!d.loop, bass: !!d.bass,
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
  if (!hasSong()) { setStatus(['沒有和弦可播放'], false); return; }
  startTransport({ sync: 'now' });
  notify('play', `User started playback (${song.bars} bars at ${effBpm()} BPM, ${VOICE_LABEL[voice]}${song.loop ? ', looping' : ''})`, { bpm, bars: song.bars, voice });
  scheduleState(true);
}
function userStop() {
  silenceLive();
  const bar = currentBar();
  if (stopTransport('user')) notify('stop', `User stopped playback at bar ${bar}/${song.bars}`, { bar });
}
els.play.addEventListener('click', () => { ensureAudio(); if (tr.playing) userStop(); else userStart(); });
els.voice.addEventListener('change', () => {
  const v = resolveVoice(els.voice.value); if (!v) return;
  voice = v; voiceAttack = VOICE_DEFAULTS[v].attack; voiceRelease = VOICE_DEFAULTS[v].release;
  clearTimeout(voiceNotifyTimer);
  voiceNotifyTimer = setTimeout(() => { notify('voice-change', `User changed the instrument to ${VOICE_LABEL[voice]}`, { voice }); scheduleState(); }, 300);
  scheduleState();
});
let tempoTimer = null;
function commitTempoNotify() { clearTimeout(tempoTimer); tempoTimer = setTimeout(() => { notify('tempo', `User set tempo to ${effBpm()} BPM`, { bpm }); scheduleState(); }, 700); }
function changeTempo(fn) {
  const b = tr.playing && !tr.finishing ? songBeatNow() : null;
  fn();
  if (b !== null && tr.playing) startTransport({ fromBeat: b, sync: 'now', silent: true });
}
function setBpmUI(v) {
  const n = Math.max(30, Math.min(300, Math.round(toNum(v))));
  if (!isFinite(n)) { els.bpmInput.value = String(bpm); return; }
  changeTempo(() => { bpm = n; song.tempo = null; els.bpmInput.value = String(bpm); }); commitTempoNotify();
}
els.bpmInput.addEventListener('change', () => setBpmUI(els.bpmInput.value));
els.bpmInput.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') els.bpmInput.blur(); });
$('bpmDown').addEventListener('click', () => setBpmUI(bpm - 1));
$('bpmUp').addEventListener('click', () => setBpmUI(bpm + 1));
els.vol.addEventListener('input', () => { masterVolume = +els.vol.value / 100; if (master) master.gain.value = masterVolume; readoutSync(); });
els.menuVol.addEventListener('input', () => { els.vol.value = els.menuVol.value; els.vol.dispatchEvent(new Event('input')); });
els.more.addEventListener('click', (e) => {
  e.stopPropagation();
  if (els.menu.classList.contains('open')) { els.menu.classList.remove('open'); els.more.setAttribute('aria-expanded', 'false'); return; }
  readoutSync(); els.menu.classList.add('open'); els.more.setAttribute('aria-expanded', 'true');
  const b = els.more.getBoundingClientRect(), mw = els.menu.offsetWidth;
  els.menu.style.left = Math.max(4, Math.min(b.right - mw, window.innerWidth - mw - 4)) + 'px'; els.menu.style.top = (b.bottom + 4) + 'px';
});
els.menuLoop.addEventListener('click', () => { els.loop.click(); readoutSync(); });
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.menu') && !e.target.closest('#moreBtn')) { els.menu.classList.remove('open'); els.more.setAttribute('aria-expanded', 'false'); } });
els.loop.addEventListener('click', () => { song.loop = !song.loop; els.loop.setAttribute('aria-pressed', String(song.loop)); notify('loop', `User turned looping ${song.loop ? 'on' : 'off'}`, { loop: song.loop }); scheduleState(); });
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && (e.target === document.body || e.target === document.documentElement)) { e.preventDefault(); els.play.click(); }
});
function renderAll() {
  readoutSync(); buildKeyboard(); renderTimeline();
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
    callerLlm = source === 'llm';   // display only: the AI's mark is drawn for model calls
    const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};
    try { return await handler(args, ai); }
    catch (e) {
      if (e instanceof UserError) return fail(e.message + (example ? ` Example: ${example}` : ''));
      console.warn('chord-pad: unexpected failure in ' + name, e);
      return fail(`${name} could not be completed because of an unexpected problem; nothing was changed. Check the arguments against the schema. Example: ${example}`);
    }
    finally { callerLlm = false; }
  });
}
const audioNote = () => (audioRunning() ? '' : ' Note: the browser has not unlocked audio yet (the user must click the panel once); the timeline and visuals still run.');
const warnTail = (w) => (w.length ? ` Adjusted: ${w.join('; ')}.` : '');
const barMs = () => Math.round(beatSec() * song.beatsPerBar * 1000);
function tempoArgs(a) {
  const nb = a.bpm !== undefined && a.bpm !== null ? parseBpm(a.bpm) : null;
  const ns = a.swing !== undefined && a.swing !== null ? parseSwing(a.swing) : null;
  return () => { if (nb !== null) { bpm = nb; song.tempo = null; } if (ns !== null) swing = ns; els.bpmInput.value = String(bpm); };
}
// resetEnv: picking an instrument the way the menu does also loads that instrument's attack / release (setSong);
// setVoice leaves attack / release alone unless it is given them, as in the original.
function voiceArgs(a, resetEnv) {
  let v = null, mv;
  if (a.voice !== undefined && a.voice !== null) { v = resolveVoice(a.voice); if (!v) bad(`unknown voice ${JSON.stringify(a.voice)}. Use one of: ${VOICE_NAMES.join(', ')} (aliases like rhodes, grand piano, synth pad, string also work).`); }
  if (a.melodyVoice !== undefined && a.melodyVoice !== null) {
    if (/^(same|none|default)$/i.test(String(a.melodyVoice))) mv = null;
    else { mv = resolveVoice(a.melodyVoice); if (!mv) bad(`unknown melodyVoice ${JSON.stringify(a.melodyVoice)}. Use one of: ${VOICE_NAMES.join(', ')}, or "same".`); }
  }
  return () => { if (v) { voice = v; if (resetEnv) { voiceAttack = VOICE_DEFAULTS[v].attack; voiceRelease = VOICE_DEFAULTS[v].release; } } if (mv !== undefined) melodyVoice = mv; applyVoiceUI(); };
}
const EX_SONG = '{"bpm":84,"voice":"epiano","bars":8,"chords":"Am7 | Dm7 | G7 | Cmaj7","melody":"E5:2 D5 C5 | B4:3 - | C5 E5 G5:2 | E5:4","play":true}';

reg('setVoice', '{"voice":"epiano","reverb":0.35}', (a, ai) => {
  const apply = voiceArgs(a, false);
  const has = (k) => a[k] !== undefined && a[k] !== null;
  if (!has('voice') && !has('melodyVoice') && !has('reverb') && !has('attack') && !has('release')) bad('setVoice needs "voice": ' + VOICE_NAMES.join(', ') + ' (and/or reverb, attack, release).');
  let rv = null, at = null, rl = null;
  if (has('reverb')) { rv = toNum(a.reverb); if (!isFinite(rv)) bad(`reverb must be a number from 0 to 1 (got ${JSON.stringify(a.reverb)}).`); rv = Math.max(0, Math.min(1, rv)); }
  if (has('attack')) { at = toNum(a.attack); if (!isFinite(at)) bad(`attack must be a number of seconds (got ${JSON.stringify(a.attack)}).`); at = Math.max(0, at); }
  if (has('release')) { rl = toNum(a.release); if (!isFinite(rl)) bad(`release must be a number of seconds (got ${JSON.stringify(a.release)}).`); rl = Math.max(0, rl); }
  ensureAudio();
  apply();
  if (rv !== null) { reverbAmt = rv; if (wet) wet.gain.value = rv; }
  if (at !== null) voiceAttack = at;
  if (rl !== null) voiceRelease = rl;
  scheduleState(true);
  markSettings(els.voice, [{ ic: 'keyboard-music' }, VOICE_ZH[voice] || voice]);
  return ok(`Instrument: ${voice}${melodyVoice ? ' (melody: ' + melodyVoice + ')' : ''}, reverb ${reverbAmt}, attack ${voiceAttack}s, release ${voiceRelease}s.${tr.playing ? ' Applies to notes that start from now on.' : ''}`, { voice, melodyVoice, reverb: reverbAmt, attack: voiceAttack, release: voiceRelease });
});

reg('setBPM', '{"bpm":90,"swing":0}', (a, ai) => {
  const apply = tempoArgs(a);
  changeTempo(apply); scheduleState();
  markSettings(els.tempoBox, ['速度 ', sn(effBpm()), ' BPM']);
  return ok(`Tempo set: ${effBpm()} BPM, swing ${swing}, one bar (${song.beatsPerBar} beats) = ${barMs()} ms.${tr.playing ? ' Playing; the new tempo is applied from now.' : ''} Use the same bpm in Sound Pad to play in time.`, { bpm, swing, barMs: barMs() });
});

function playResult(r, sync, verb) {
  const inMs = Math.round((r.t0 - wall()) * 1000);
  return `${verb} Sound starts in ${inMs} ms${sync === 'bar' ? ' on the next bar line of the shared clock' : ''}; downbeat at wall-clock ${Math.round(r.t0 * 1000)} ms, bar = ${barMs()} ms, song length ${Math.round(song.bars * barMs())} ms${song.loop ? ' (looping)' : ''}.${audioNote()}`;
}
// legacy = playProgression / playMelody: they play exactly what they are given (no repeating to fill bars), at a
// one-off tempo that does not change the panel tempo, as in the original panel.
function writeSong(a, ai, defBeats, legacy) {
  const warns = [];
  const doTempo = tempoArgs(legacy ? { ...a, bpm: undefined } : a), doVoice = voiceArgs(a, true);
  const oneOff = legacy && a.bpm !== undefined && a.bpm !== null ? parseBpm(a.bpm) : null;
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
  let bars, len;
  const explicit = a.bars !== undefined && a.bars !== null;
  if (explicit) { const n = toNum(a.bars); if (!isFinite(n) || n < 1 || n > 64 || Math.round(n) !== n) bad(`bars must be a whole number from 1 to 64 (got ${JSON.stringify(a.bars)}).`); bars = n; len = bars * bpb; }
  else { len = Math.max(chordBeats, mel.beats); bars = Math.max(1, Math.ceil(len / bpb - 1e-6)); if (!legacy) len = bars * bpb; }
  const total = bars * bpb;
  let chordLane, melLane;
  if (legacy) {
    // play the list as given, one chord after the other, and the melody as written
    let beat = 0;
    chordLane = chords.map((c) => { const o = { ...c, beat }; beat += c.dur; return o; });
    melLane = mel.notes.slice();
  } else if (explicit) {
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
  silenceLive();
  if (wasPlaying) killTransport(true);
  doTempo(); doVoice();
  song = { bars, beatsPerBar: bpb, len, tempo: oneOff, chords: chordLane, melody: melLane, bass, loop: a.loop !== undefined && a.loop !== null ? !!a.loop : false };
  renderAll();
  if (ai) highlightAi(['寫入 ', sn(bars), ' 小節 · ', sn(chordLane.filter((c) => !c.rest).length), ' 和弦 · ', sn(melLane.length), ' 音符']);
  scheduleState(true);
  return { warns, wasPlaying };
}

reg('setSong', EX_SONG, (a, ai) => {
  const { warns, wasPlaying } = writeSong(a, ai, null, false);
  const sync = a.sync === 'bar' ? 'bar' : 'now';
  let text = `Song written: ${plural(song.bars, 'bar')} of ${song.beatsPerBar} beats at ${effBpm()} BPM, ${voice}${melodyVoice ? ' + melody ' + melodyVoice : ''}. Chords: ${song.chords.length ? chordLine() : 'none'}. Melody: ${song.melody.length ? plural(song.melody.length, 'note') + ' (' + melodyText() + ')' : 'none'}.${warnTail(warns)}`;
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
  return ok(`Playing ${plural(song.chords.filter((c) => !c.rest).length, 'chord')} (${Math.round(totalBeats() * 100) / 100} beats) at ${effBpm()} BPM${song.loop ? ' (looping)' : ''}: ${chordLine()}. ` + playResult(r, 'now', '').trim() + warnTail(warns), { bars: song.bars, bpm: effBpm(), loop: song.loop, durationMs: Math.round(totalBeats() * beatSec() * 1000) });
});

reg('playMelody', '{"notes":"E4 G4 B4:2 - | A4 G4 E4:4","bpm":100}', (a, ai) => {
  if (a.notes === undefined || a.notes === null) bad('playMelody needs `notes`: a string like "C4 D4 E4:2 G4" or a list of notes.');
  if (a.octave !== undefined && a.octave !== null) parseOctave(a.octave, 'octave');
  const { warns } = writeSong({ melody: a.notes, bpm: a.bpm, melodyOctave: a.octave, chords: undefined }, ai, null, true);
  const r = startTransport({ sync: 'now' });
  return ok(`Playing a melody of ${plural(song.melody.length, 'note')} (${Math.round(totalBeats() * 100) / 100} beats) at ${effBpm()} BPM: ${melodyText()}. ` + playResult(r, 'now', '').trim() + warnTail(warns), { bars: song.bars, bpm: effBpm(), notes: song.melody.length, durationMs: Math.round(totalBeats() * beatSec() * 1000) });
});

// playChord: the duration is in beats at the panel tempo. The chord is played once, right now, on top of anything
// already playing.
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
  const sec = dur * 60 / bpm;
  const plan = chordNotePlan(c.midis, sec, arp);
  if (audioRunning()) {
    const t = ctx.currentTime;
    const out = ctx.createGain(); out.gain.value = vel; out.connect(liveBus);
    plan.forEach(([dt, m, d]) => { try { playNote(t + dt, m, d, 1, out, 'chord', true, plan.length); } catch (e) { /* ignore */ } });
  }
  showChordNow(c);
  plan.forEach(([dt, m, d]) => { setTimeout(() => keyOn(m, pcColor(c.midis[0])), dt * 1000); setTimeout(() => keyOff(m), (dt + d) * 1000); });
  setTimeout(() => { if (!tr.playing && !liveNotes.size) clearStage(); }, sec * 1000 + voiceRelease * 1000 + 100);
  emit('chord-start', { chord: c.name, notes: c.midis.map((m) => midiName(m)), source: 'playChord' });
  return ok(`Played ${c.name} (${c.midis.map((m) => midiName(m)).join(' ')}) for ${dur} beats = ${Math.round(sec * 1000)} ms (at ${bpm} BPM) at velocity ${Math.round(vel * 100) / 100}${arp ? ', arpeggiated ' + arp : ''} on ${voice}.${warnTail(warns)}${audioNote()}`, { chord: c.name, notes: c.midis.map((m) => midiName(m)), durationMs: Math.round(sec * 1000) });
});

reg('startPlayback', '{"sync":"bar"}', (a) => {
  if (!hasSong()) bad('there is no song to play yet. Write one first with setSong, e.g. ' + EX_SONG);
  const sync = a.sync === 'bar' ? 'bar' : a.sync === undefined || a.sync === null || a.sync === 'now' ? 'now' : bad(`sync must be "now" or "bar" (got ${JSON.stringify(a.sync)}).`);
  let fromBar = 1;
  if (a.fromBar !== undefined && a.fromBar !== null) { const n = toNum(a.fromBar); if (!isFinite(n) || Math.round(n) !== n || n < 1) bad(`fromBar must be a whole number from 1 to ${song.bars} (got ${JSON.stringify(a.fromBar)}).`); fromBar = n; }
  const r = startTransport({ fromBar, sync, loop: a.loop });
  return ok(`Playing ${plural(song.bars, 'bar')} at ${effBpm()} BPM (${voice}). ` + playResult(r, sync, '').trim(), { playing: true, bars: song.bars, bpm, downbeatEpochMs: Math.round(r.t0 * 1000), startsInMs: Math.round((r.t0 - wall()) * 1000), barMs: barMs(), loop: song.loop, audioReady: audioRunning() });
});

reg('stop', '{}', () => {
  silenceLive();
  const was = stopTransport('stopped');
  clearLive(); clearStage();
  return ok(was ? `Stopped and rewound. The song (${songLine()}) is still loaded; startPlayback plays it again.` : `Nothing was playing. ${hasSong() ? 'The song (' + songLine() + ') is loaded.' : 'No song is loaded.'}`, { playing: false });
});

reg('getState', '{}', () => {
  const bar = tr.playing && tr.cur && tr.cur.bar ? tr.cur.bar : null;
  const chords = song.chords.map((c) => ({ chord: c.rest ? null : c.name, bar: barOf(c.beat), beat: Math.round(((c.beat % song.beatsPerBar) + 1) * 100) / 100, beats: Math.round(c.dur * 100) / 100, ...(c.arp ? { arpeggiate: c.arp } : {}) }));
  const text = `Chord Pad: instrument ${voice}${melodyVoice ? ', melody ' + melodyVoice : ''}, ${effBpm()} BPM, swing ${swing}, reverb ${reverbAmt}, ${song.beatsPerBar} beats per bar, one bar = ${barMs()} ms. ${hasSong() ? `Song ${plural(song.bars, 'bar')}${song.loop ? ' (loops)' : ''}.` : 'The song is empty.'} ${tr.playing ? `PLAYING${bar ? ` at bar ${bar}/${song.bars}` : ''}.` : 'Stopped.'} Audio ${audioRunning() ? 'enabled' : 'not unlocked yet (needs a user click)'}.${song.chords.length ? `\nChords (bar chart, | = bar line, name:beats when not sharing the bar evenly): ${chordLine()}` : ''}${song.melody.length ? `\nMelody (${plural(song.melody.length, 'note')}; | = bar line, - = rest, :n = beats): ${melodyText()}` : ''}`;
  return ok(text, { voice, melodyVoice, bpm, swing, reverb: reverbAmt, loop: song.loop, playing: tr.playing, bar, bars: song.bars, beatsPerBar: song.beatsPerBar, audioReady: audioRunning(), chords, melody: melodyText() });
});

reg('clearSong', '{}', () => {
  const had = hasSong();
  if (tr.playing) stopTransport('cleared');
  song = { bars: 0, beatsPerBar: 4, len: 0, tempo: null, chords: [], melody: [], bass: false, loop: false };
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
