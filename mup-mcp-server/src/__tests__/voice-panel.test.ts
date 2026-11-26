import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vm from "node:vm";
import { fileURLToPath } from "node:url";
import { validateManifest } from "../validation.js";

const html = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "mups", "voice.html"), "utf-8");

const manifest = JSON.parse(html.match(/<script type="application\/mup-manifest">([\s\S]*?)<\/script>/)![1]);
const logicSource = html.match(/<script id="voice-logic">([\s\S]*?)<\/script>/)![1];
const sandbox: Record<string, unknown> = { btoa, atob, Int16Array, Float32Array, Uint8Array, DataView, Math };
vm.createContext(sandbox);
const L: any = vm.runInContext(`${logicSource}; VoiceLogic`, sandbox);

const RATE = 16000;
/** n ms of a sine wave at the given amplitude (0..1), as 16-bit samples, in frames of `frameMs`. */
function tone(ms: number, amp: number, frameMs = 64): Int16Array[] {
  const frames: Int16Array[] = [];
  const per = (RATE * frameMs) / 1000;
  let t = 0;
  for (let f = 0; f < ms / frameMs; f++) {
    const a = new Int16Array(per);
    for (let i = 0; i < per; i++) a[i] = Math.round(Math.sin((2 * Math.PI * 220 * t++) / RATE) * amp * 32767);
    frames.push(a);
  }
  return frames;
}
const silence = (ms: number) => tone(ms, 0.002);
const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x));
function feed(seg: any, frames: Int16Array[]) { return frames.flatMap((f) => seg.push(f)); }

describe("Voice panel manifest", () => {
  it("is a valid manifest that keeps the original functions and their required parameters", () => {
    validateManifest(manifest);
    const byName = Object.fromEntries(manifest.functions.map((f: any) => [f.name, f]));
    assert.deepEqual(byName.speak.inputSchema.required, ["text"]);
    assert.deepEqual(byName.setActive.inputSchema.required, ["active"]);
    assert.deepEqual(byName.setLanguage.inputSchema.required, ["lang"]);
    assert.equal(byName.getStatus.inputSchema.required, undefined);
    for (const p of ["lang", "id"]) assert.ok(byName.speak.inputSchema.properties[p], p);
    for (const name of ["stopSpeaking", "setMode", "setEngine", "setVoice"]) assert.ok(byName[name], name);
    assert.equal(manifest.darkMode, true);
    assert.deepEqual(manifest.permissions, ["microphone"]);
    assert.equal(manifest.notifications.level, "immediate");
  });
  it("describes every function with an example of its arguments", () => {
    for (const f of manifest.functions) {
      assert.ok(f.description.length > 60, f.name);
      if (Object.keys(f.inputSchema.properties).length) assert.match(f.description, /Example|example/, f.name);
    }
  });
  it("does not use dialogs a sandboxed iframe forbids", () => {
    assert.doesNotMatch(html, /\b(alert|confirm|prompt)\s*\(/);
    assert.doesNotMatch(html, /console\.error/);
  });
  it("registers an implementation for every declared function", () => {
    for (const f of manifest.functions) assert.match(html, new RegExp(`mup\\.registerFunction\\('${f.name}'`), f.name);
  });
});

describe("VoiceLogic.normalizeLang", () => {
  it("accepts tags, short forms and names", () => {
    assert.equal(L.normalizeLang("zh-tw").lang, "zh-TW");
    assert.equal(L.normalizeLang("zh").lang, "zh-TW");
    assert.equal(L.normalizeLang("English").lang, "en-US");
    assert.equal(L.normalizeLang("日本語").lang, "ja-JP");
    assert.equal(L.normalizeLang("pt_br").lang, "pt-BR");
    assert.equal(L.normalizeLang("it-it").lang, "it-IT");
    assert.equal(L.normalizeLang("zh-hant-hk").lang, "zh-Hant-HK");
  });
  it("states the expected shape with an example when it cannot understand", () => {
    for (const bad of ["", "   ", undefined, 5, "not a language!", "x"]) {
      const r = L.normalizeLang(bad as never);
      assert.equal(r.lang, undefined, String(bad));
      assert.match(r.error, /Example: \{"lang":"en-US"\}/);
    }
  });
});

describe("VoiceLogic.parseBool and pick", () => {
  it("reads plausible booleans", () => {
    for (const v of [true, "true", "On", " yes ", 1, "start", "開"]) assert.equal(L.parseBool(v), true, String(v));
    for (const v of [false, "false", "OFF", "no", 0, "stop", "關"]) assert.equal(L.parseBool(v), false, String(v));
    for (const v of ["maybe", undefined, null, 7, {}]) assert.equal(L.parseBool(v as never), undefined);
  });
  it("pick returns the first present alias and tolerates non-objects", () => {
    assert.equal(L.pick({ message: "hi" }, ["text", "message"]), "hi");
    assert.equal(L.pick({ text: null, message: "x" }, ["text", "message"]), "x");
    assert.equal(L.pick(undefined, ["text"]), undefined);
    assert.equal(L.pick("str", ["text"]), undefined);
  });
});

describe("VoiceLogic.splitSpeechText", () => {
  it("keeps short text whole, splits at sentences, and bounds every piece by spoken weight", () => {
    assert.deepEqual(plain(L.splitSpeechText("好的。")), ["好的。"]);
    const long = "這是一個比較長的句子，需要被分成幾段來朗讀。".repeat(12);
    const parts: string[] = L.splitSpeechText(long, 240);
    assert.ok(parts.length > 1);
    for (const p of parts) assert.ok(L.speechWeight(p) <= 240, p);
    assert.equal(parts.join("").replace(/ /g, ""), long);
    const unbroken: string[] = L.splitSpeechText("字".repeat(400), 240);
    assert.ok(unbroken.every((p) => L.speechWeight(p) <= 240));
    assert.deepEqual(plain(L.splitSpeechText("   ")), []);
    for (const p of L.splitSpeechText("a b c. ".repeat(100), 50)) assert.ok(p.length <= 50);
  });
});

describe("VoiceLogic audio helpers", () => {
  it("encodes a mono 16-bit WAV with a correct header, and round-trips base64", () => {
    const pcm = Int16Array.from([0, 1000, -1000, 32767, -32768]);
    const wav: Uint8Array = L.encodeWav(pcm, 16000);
    const v = new DataView(wav.buffer);
    assert.equal(String.fromCharCode(...wav.slice(0, 4)), "RIFF");
    assert.equal(v.getUint32(4, true), wav.length - 8);
    assert.equal(v.getUint32(24, true), 16000);
    assert.equal(v.getUint16(22, true), 1);
    assert.equal(v.getUint32(40, true), pcm.length * 2);
    assert.equal(v.getInt16(44 + 6, true), 32767);
    const back = L.base64ToBytes(L.bytesToBase64(wav));
    assert.deepEqual(Array.from(back), Array.from(wav));
    assert.equal(Buffer.from(L.bytesToBase64(wav), "base64").length, wav.length);
  });
  it("base64 handles buffers larger than one chunk", () => {
    const big = new Uint8Array(100_000).map((_, i) => i % 251);
    assert.deepEqual(Array.from(L.base64ToBytes(L.bytesToBase64(big))), Array.from(big));
  });
  it("Resampler converts 48 kHz to 16 kHz with the right length and level", () => {
    const rs = new L.Resampler(48000, 16000);
    const input = new Float32Array(4800).map((_, i) => 0.5 * Math.sin((2 * Math.PI * 200 * i) / 48000));
    const a = rs.process(input.subarray(0, 1000)); const b = rs.process(input.subarray(1000));
    assert.equal(a.length + b.length, 1600);
    const peak = Math.max(...Array.from<number>(b).map((x) => Math.abs(x)));
    assert.ok(peak > 0.45 * 32767 && peak < 0.55 * 32767, String(peak));
    const odd = new L.Resampler(44100, 16000);
    assert.ok(Math.abs(odd.process(new Float32Array(44100)).length - 16000) <= 1);
  });
  it("envelopeFromWav follows loudness over time and rejects other data", () => {
    const loud = tone(500, 0.5).map((f) => Array.from(f)).flat(); const quiet = tone(500, 0.02).map((f) => Array.from(f)).flat();
    const wav = L.encodeWav(Int16Array.from([...loud, ...quiet]), RATE);
    const env = L.envelopeFromWav(wav, 100);
    assert.ok(env.values.length >= 10 && env.values.length <= 11);
    assert.ok(env.values[1] > 0.3 && env.values[8] < 0.05);
    assert.equal(L.envelopeFromWav(new Uint8Array(100)), null);
  });
  it("levelToPct maps silence to 0 and loud speech near the top", () => {
    assert.equal(L.levelToPct(0), 0);
    assert.ok(L.levelToPct(0.3) > 80);
    assert.ok(L.levelToPct(0.01) > 0 && L.levelToPct(0.01) < 60);
  });
});

describe("VoiceLogic.VadSegmenter (hands-free)", () => {
  const make = (o = {}) => new L.VadSegmenter({ mode: "listen", ...o });

  it("stays quiet on silence and low noise, learning the noise floor", () => {
    const seg = make();
    assert.deepEqual(feed(seg, [...silence(2000), ...tone(2000, 0.006)]), []);
    assert.ok(seg.threshold >= 0.012);
  });

  it("detects an utterance, keeps a pre-roll, ends after the hangover and trims the trailing silence", () => {
    const seg = make();
    const events = feed(seg, [...silence(1000), ...tone(1200, 0.2), ...silence(1500)]);
    assert.deepEqual(events.map((e: any) => e.type), ["start", "end"]);
    const end = events[1];
    assert.equal(end.reason, "silence");
    // pre-roll (>= 400 ms before the first loud frame) + ~1200 ms speech + <= 250 ms tail
    assert.ok(end.totalMs >= 1500 && end.totalMs <= 2100, String(end.totalMs));
    assert.equal(end.samples.length, Math.round((end.totalMs * RATE) / 1000));
    assert.ok(end.voicedMs >= 1100);
  });

  it("does not split an utterance on a short pause (inside the hangover)", () => {
    const seg = make();
    const events = feed(seg, [...silence(500), ...tone(600, 0.2), ...silence(400), ...tone(600, 0.2), ...silence(1500)]);
    assert.deepEqual(events.map((e: any) => e.type), ["start", "end"]);
    assert.ok(events[1].voicedMs >= 1100);
  });

  it("emits two utterances when the pause is longer than the hangover", () => {
    const seg = make();
    const events = feed(seg, [...silence(500), ...tone(600, 0.2), ...silence(1200), ...tone(600, 0.2), ...silence(1200)]);
    assert.deepEqual(events.map((e: any) => e.type), ["start", "end", "start", "end"]);
  });

  it("ignores a click shorter than the start time", () => {
    const seg = make();
    assert.deepEqual(feed(seg, [...silence(500), ...tone(64, 0.5), ...silence(1500)]), []);
  });

  it("discards a clip with too little voiced audio instead of sending it", () => {
    const seg = make();
    const events = feed(seg, [...silence(500), ...tone(192, 0.3), ...silence(1500)]);
    assert.deepEqual(events.map((e: any) => e.type), ["start", "discard"]);
    assert.equal(events[1].reason, "tooShort");
  });

  it("cuts a monologue at the maximum length and keeps listening", () => {
    const seg = make({ maxMs: 3000 });
    const events = feed(seg, [...silence(500), ...tone(7000, 0.2), ...silence(1500)]);
    const ends = events.filter((e: any) => e.type === "end");
    assert.ok(ends.length >= 2);
    assert.equal(ends[0].reason, "maxLength");
    assert.ok(ends[0].totalMs <= 3100);
  });

  it("adapts the threshold to a noisier room", () => {
    const quiet = make(); feed(quiet, silence(1500));
    const noisy = make(); feed(noisy, tone(3000, 0.012));
    assert.ok(noisy.threshold > quiet.threshold);
    assert.deepEqual(feed(noisy, tone(1000, 0.03)).filter((e: any) => e.type === "start"), []);
    assert.equal(feed(noisy, [...tone(1000, 0.3), ...silence(1500)]).filter((e: any) => e.type === "end").length, 1);
  });

  it("mute mode ignores everything but still measures the level", () => {
    const seg = make({ mode: "mute" });
    assert.deepEqual(feed(seg, tone(1000, 0.4)), []);
    assert.ok(seg.level > 0.2);
  });
});

describe("VoiceLogic.VadSegmenter (barge-in and push-to-talk)", () => {
  it("monitor mode fires bargeIn only for sustained loud speech, then records from the pre-roll", () => {
    const seg = new L.VadSegmenter({ mode: "monitor" });
    assert.deepEqual(feed(seg, [...tone(1000, 0.02)]), [], "quiet echo does not interrupt");
    assert.deepEqual(feed(seg, [...tone(192, 0.5), ...silence(500)]), [], "a cough does not interrupt");
    const events = feed(seg, [...silence(300), ...tone(500, 0.4), ...tone(300, 0.4), ...silence(1500)]);
    assert.deepEqual(events.map((e: any) => e.type), ["bargeIn", "end"]);
    assert.ok(events[1].voicedMs > 500);
    assert.equal(seg.mode, "listen");
  });

  it("push-to-talk records between begin() and finish(), with no automatic end", () => {
    const seg = new L.VadSegmenter({ mode: "manual" });
    feed(seg, silence(600));
    seg.begin();
    assert.deepEqual(feed(seg, [...tone(800, 0.2), ...silence(2000), ...tone(400, 0.2)]), []);
    const [end] = seg.finish();
    assert.equal(end.type, "end"); assert.equal(end.reason, "release");
    assert.ok(end.totalMs > 3000);
    assert.deepEqual(plain(seg.finish()), [], "a second release does nothing");
  });

  it("push-to-talk reports no speech for a silent or very short press", () => {
    const seg = new L.VadSegmenter({ mode: "manual" });
    seg.begin(); feed(seg, silence(1500));
    assert.deepEqual(plain(seg.finish()).map((e: any) => [e.type, e.reason]), [["discard", "noSpeech"]]);
    seg.begin(); feed(seg, silence(64));
    assert.deepEqual(plain(seg.finish()).map((e: any) => [e.type, e.reason]), [["discard", "tooShort"]]);
  });

  it("push-to-talk also stops at the maximum length", () => {
    const seg = new L.VadSegmenter({ mode: "manual", maxMs: 2000 });
    seg.begin();
    const events = feed(seg, tone(3000, 0.3));
    assert.equal(events[0].type, "end"); assert.equal(events[0].reason, "maxLength");
  });
});

describe("VoiceLogic misc", () => {
  it("deriveState prioritises speaking > hearing > transcribing > thinking > listening", () => {
    const base = { active: true, mode: "auto", speaking: false, hearing: false, transcribing: 0, thinking: false, error: "" };
    assert.equal(L.deriveState(base), "listening");
    assert.equal(L.deriveState({ ...base, mode: "push" }), "ready");
    assert.equal(L.deriveState({ ...base, thinking: true }), "thinking");
    assert.equal(L.deriveState({ ...base, thinking: true, transcribing: 1 }), "transcribing");
    assert.equal(L.deriveState({ ...base, transcribing: 1, hearing: true }), "hearing");
    assert.equal(L.deriveState({ ...base, hearing: true, speaking: true }), "speaking");
    assert.equal(L.deriveState({ ...base, active: false }), "off");
    assert.equal(L.deriveState({ ...base, active: false, error: "x" }), "error");
  });
  it("describeMicError gives an actionable message per failure", () => {
    assert.match(L.describeMicError({ name: "NotAllowedError" }), /permission denied.*Allow it for this page/);
    assert.match(L.describeMicError({ name: "NotFoundError" }), /No microphone found/);
    assert.match(L.describeMicError({ name: "NotReadableError" }), /busy/);
    assert.match(L.describeMicError(new Error("weird")), /weird/);
  });
  it("isUnsupportedError recognises how an absent host action is reported", () => {
    assert.equal(L.isUnsupportedError(new Error("Unknown system action: speechCapabilities")), true);
    assert.equal(L.isUnsupportedError(new Error("Method not found: system/request")), true);
    assert.equal(L.isUnsupportedError(new Error("Not connected")), false);
  });
});
