import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  SpeechService, VOICE_LIMITS, cleanApiError, isVoicePanel, normalizeLanguageTag, registerVoiceActions, scrub, voiceConfigFromEnv,
  type SpeechClientLike, type VoiceConfig,
} from "../agent/voice.js";
import { fixWavHeader, parseWav, sniffAudio } from "../agent/wav.js";
import { runChunks, speechWeight, splitForSpeech } from "../agent/speech.js";

const FAKE_KEY = "sk-test-0123456789abcdef";

function wav(ms: number, opts: { rate?: number; placeholder?: boolean } = {}): Buffer {
  const rate = opts.rate ?? 16000;
  const samples = Math.round((rate * ms) / 1000);
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write("RIFF", 0, "latin1"); buf.writeUInt32LE(opts.placeholder ? 0xffffffff : buf.length - 8, 4); buf.write("WAVE", 8, "latin1");
  buf.write("fmt ", 12, "latin1"); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "latin1"); buf.writeUInt32LE(opts.placeholder ? 0xffffffff : samples * 2, 40);
  return buf;
}

const config = (over: Partial<VoiceConfig> = {}): VoiceConfig => ({
  apiKey: FAKE_KEY, transcribeModel: "gpt-transcribe", ttsModel: "gpt-4o-mini-tts", ttsVoice: "marin", language: "zh-tw", ...over,
});

interface Calls { transcribe: any[]; speech: any[] }
function stubClient(over: { transcribe?: (body: any) => Promise<any>; speech?: (body: any) => Promise<any> } = {}): { client: SpeechClientLike; calls: Calls } {
  const calls: Calls = { transcribe: [], speech: [] };
  const client: SpeechClientLike = {
    audio: {
      transcriptions: { create: async (body) => { calls.transcribe.push(body); return over.transcribe ? over.transcribe(body) : { text: " 你好世界 ", languages: [{ code: "zh" }] }; } },
      speech: { create: async (body) => { calls.speech.push(body); return over.speech ? over.speech(body) : { arrayBuffer: async () => wav(500, { rate: 24000 }).buffer.slice(0) }; } },
    },
  };
  return { client, calls };
}
const parse = (r: { content?: string; error?: string }) => { assert.equal(r.error, undefined, r.error); return JSON.parse(r.content!); };

describe("voiceConfigFromEnv", () => {
  it("is disabled without a key and applies the defaults with one", () => {
    assert.equal(voiceConfigFromEnv({}), null);
    assert.equal(voiceConfigFromEnv({ OPENAI_API_KEY: "   " }), null);
    assert.deepEqual(voiceConfigFromEnv({ OPENAI_API_KEY: FAKE_KEY }), config());
  });
  it("reads the overrides, treats empty values as unset, and normalises language and voice", () => {
    const c = voiceConfigFromEnv({ OPENAI_API_KEY: FAKE_KEY, OPENAI_TRANSCRIBE_MODEL: "whisper-1", OPENAI_TTS_MODEL: "tts-1", OPENAI_TTS_VOICE: " CEDAR ", MUP_VOICE_LANGUAGE: "en_US" });
    assert.equal(c?.transcribeModel, "whisper-1"); assert.equal(c?.ttsModel, "tts-1"); assert.equal(c?.ttsVoice, "cedar"); assert.equal(c?.language, "en-us");
    const empty = voiceConfigFromEnv({ OPENAI_API_KEY: FAKE_KEY, OPENAI_TRANSCRIBE_MODEL: "", OPENAI_TTS_MODEL: "", OPENAI_TTS_VOICE: "", MUP_VOICE_LANGUAGE: "" });
    assert.deepEqual(empty, config());
    assert.equal(voiceConfigFromEnv({ OPENAI_API_KEY: FAKE_KEY, MUP_VOICE_LANGUAGE: "not a tag!" })?.language, "zh-tw");
  });
  it("normalizeLanguageTag", () => {
    assert.equal(normalizeLanguageTag("zh-TW"), "zh-tw");
    assert.equal(normalizeLanguageTag(" EN "), "en");
    assert.equal(normalizeLanguageTag("zh-Hant-TW"), "zh-hant-tw");
    assert.equal(normalizeLanguageTag("english"), null);
    assert.equal(normalizeLanguageTag(5), null);
  });
});

describe("registerVoiceActions", () => {
  function host() {
    const registered = new Map<string, { handler: Function; options: any }>();
    return { registered, host: { registerSystemAction: (a: string, handler: Function, options?: any) => { registered.set(a, { handler, options }); } } };
  }
  it("registers nothing and logs one line when the key is missing", () => {
    const { registered, host: h } = host(); const lines: string[] = [];
    assert.equal(registerVoiceActions(h, {}, (l) => lines.push(l)), null);
    assert.equal(registered.size, 0);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /browser/);
  });
  it("registers the three actions for the Voice panel only, and never logs the key", () => {
    const { registered, host: h } = host(); const lines: string[] = [];
    const { client } = stubClient();
    assert.ok(registerVoiceActions(h, { OPENAI_API_KEY: FAKE_KEY }, (l) => lines.push(l), () => client));
    assert.deepEqual([...registered.keys()].sort(), ["speechCapabilities", "synthesizeSpeech", "transcribeAudio"]);
    for (const { options } of registered.values()) { assert.ok(options.allow("mup-voice")); assert.ok(!options.allow("mup-notes")); }
    assert.ok(isVoicePanel("mup-voice_2")); assert.ok(!isVoicePanel("mup-voice-evil"));
    assert.ok(lines.every((l) => !l.includes(FAKE_KEY)));
    assert.match(lines.join("\n"), /gpt-transcribe/);
  });
});

describe("SpeechService.capabilities", () => {
  it("lists engines, voices, formats and limits", () => {
    const caps = parse(new SpeechService(stubClient().client, config()).capabilities());
    assert.equal(caps.engine, "openai");
    assert.equal(caps.stt.model, "gpt-transcribe"); assert.equal(caps.tts.voice, "marin");
    assert.ok(caps.tts.voices.includes("cedar")); assert.equal(caps.tts.maxChars, VOICE_LIMITS.maxTtsChars);
    assert.equal(caps.tts.instructions, true);
    assert.equal(parse(new SpeechService(stubClient().client, config({ ttsModel: "tts-1" })).capabilities()).tts.instructions, false);
  });
});

describe("SpeechService.transcribe", () => {
  it("sends the clip with a matching filename and type, uses `languages` (not `language`) for gpt-transcribe", async () => {
    const { client, calls } = stubClient();
    const out = parse(await new SpeechService(client, config()).transcribe({ audio: wav(1000).toString("base64"), language: "zh-TW", keywords: ["MUP", " "], prompt: "Panels." }));
    assert.equal(out.text, "你好世界");
    assert.equal(out.durationMs, 1000);
    const body = calls.transcribe[0];
    assert.equal(body.model, "gpt-transcribe");
    assert.deepEqual(body.languages, ["zh-tw"]);
    assert.equal("language" in body, false);
    assert.deepEqual(body.keywords, ["MUP"]);
    assert.equal(body.prompt, "Panels.");
    assert.equal(body.file.name, "clip.wav"); assert.equal(body.file.type, "audio/wav");
  });
  it("uses the singular `language` (primary subtag) for older models and drops keywords", async () => {
    const { client, calls } = stubClient();
    parse(await new SpeechService(client, config({ transcribeModel: "whisper-1" })).transcribe({ audio: wav(1000).toString("base64"), language: "en-US", keywords: ["x"] }));
    const body = calls.transcribe[0];
    assert.equal(body.language, "en"); assert.equal("languages" in body, false); assert.equal("keywords" in body, false);
  });
  it("steers Chinese towards Traditional characters by default, and only then", async () => {
    const a = stubClient();
    parse(await new SpeechService(a.client, config()).transcribe({ audio: wav(1000).toString("base64") }));
    assert.match(a.calls.transcribe[0].prompt, /繁體中文/);
    const b = stubClient();
    parse(await new SpeechService(b.client, config()).transcribe({ audio: wav(1000).toString("base64"), language: "en-US" }));
    assert.equal("prompt" in b.calls.transcribe[0], false);
    const c = stubClient();
    parse(await new SpeechService(c.client, config()).transcribe({ audio: wav(1000).toString("base64"), prompt: "Own prompt" }));
    assert.equal(c.calls.transcribe[0].prompt, "Own prompt");
  });
  it("falls back to the configured language and returns empty text for silence", async () => {
    const { client, calls } = stubClient({ transcribe: async () => ({ text: "  " }) });
    const out = parse(await new SpeechService(client, config()).transcribe({ audio: wav(600).toString("base64") }));
    assert.equal(out.text, ""); assert.deepEqual(calls.transcribe[0].languages, ["zh-tw"]);
  });
  it("accepts a data URL and sniffs the real container over the claimed one", async () => {
    const { client, calls } = stubClient();
    parse(await new SpeechService(client, config()).transcribe({ audio: "data:audio/webm;base64," + wav(500).toString("base64"), mimeType: "audio/webm" }));
    assert.equal(calls.transcribe[0].file.name, "clip.wav");
  });
  it("rejects bad input with a message that states the shape, without calling the API", async () => {
    const { client, calls } = stubClient();
    const svc = new SpeechService(client, config());
    assert.match((await svc.transcribe({})).error!, /Missing "audio".*Example/);
    assert.match((await svc.transcribe({ audio: "not base64!!" })).error!, /not valid base64/);
    assert.match((await svc.transcribe({ audio: Buffer.alloc(10).toString("base64") })).error!, /too short/);
    assert.match((await svc.transcribe({ audio: Buffer.alloc(5000, 7).toString("base64") })).error!, /Unrecognised audio format/);
    assert.match((await svc.transcribe({ audio: wav(100).toString("base64") })).error!, /Clip too short \(100 ms/);
    assert.match((await svc.transcribe({ audio: wav(1000).toString("base64"), language: "klingon!" })).error!, /Invalid "language"/);
    assert.equal(calls.transcribe.length, 0);
  });
  it("enforces the size and duration ceilings", async () => {
    const { client, calls } = stubClient();
    const svc = new SpeechService(client, config());
    const huge = "A".repeat(Math.ceil(((VOICE_LIMITS.maxAudioBytes + 4096) * 4) / 3));
    assert.match((await svc.transcribe({ audio: huge })).error!, /too large/);
    assert.match((await svc.transcribe({ audio: wav(VOICE_LIMITS.maxAudioMs + 2000, { rate: 8000 }).toString("base64") })).error!, /too long/);
    assert.equal(calls.transcribe.length, 0);
  });
  it("turns API failures into clean messages with no key material or stack", async () => {
    const leaky = Object.assign(new Error(`401 Incorrect API key provided: ${FAKE_KEY}. You can find your API key at https://platform.openai.com`), { status: 401, stack: "STACK TRACE HERE" });
    const svc = new SpeechService(stubClient({ transcribe: async () => { throw leaky; } }).client, config());
    const r = await svc.transcribe({ audio: wav(1000).toString("base64") });
    assert.match(r.error!, /^Transcription failed: OpenAI rejected the API key \(401\)/);
    assert.ok(!r.error!.includes(FAKE_KEY)); assert.ok(!r.error!.includes("STACK"));
  });
  it("logs one line per call", async () => {
    const lines: string[] = [];
    await new SpeechService(stubClient().client, config(), (l) => lines.push(l)).transcribe({ audio: wav(1000).toString("base64") });
    assert.equal(lines.length, 1); assert.match(lines[0], /transcribe .* in \d+ ms/);
  });
});

describe("SpeechService.synthesize", () => {
  it("sends model, voice, tone and a WAV format, and returns playable audio", async () => {
    const { client, calls } = stubClient();
    const out = parse(await new SpeechService(client, config()).synthesize({ text: " 你好 ", voice: "Cedar", tone: "calm", speed: "1.1" }));
    const body = calls.speech[0];
    assert.deepEqual(body, { model: "gpt-4o-mini-tts", voice: "cedar", input: "你好", response_format: "wav", instructions: "calm", speed: 1.1 });
    assert.equal(out.mimeType, "audio/wav"); assert.equal(out.format, "wav"); assert.equal(out.durationMs, 500);
    assert.equal(sniffAudio(Buffer.from(out.audio, "base64"))?.ext, "wav");
  });
  it("defaults: configured voice, a Taiwanese Mandarin tone for zh, no instructions for tts-1", async () => {
    const a = stubClient();
    parse(await new SpeechService(a.client, config()).synthesize({ text: "hi" }));
    assert.equal(a.calls.speech[0].voice, "marin"); assert.match(a.calls.speech[0].instructions, /Taiwanese Mandarin/);
    const b = stubClient();
    parse(await new SpeechService(b.client, config({ ttsModel: "tts-1", language: "en-us" })).synthesize({ text: "hi", language: "en-US" }));
    assert.equal("instructions" in b.calls.speech[0], false);
    const c = stubClient();
    parse(await new SpeechService(c.client, config()).synthesize({ text: "hi", language: "en-US" }));
    assert.doesNotMatch(c.calls.speech[0].instructions, /Taiwanese/);
  });
  it("repairs a streamed WAV header with placeholder sizes", async () => {
    const streamed = wav(400, { rate: 24000, placeholder: true });
    const { client } = stubClient({ speech: async () => ({ arrayBuffer: async () => streamed.buffer.slice(streamed.byteOffset, streamed.byteOffset + streamed.length) }) });
    const out = parse(await new SpeechService(client, config()).synthesize({ text: "x" }));
    assert.equal(out.durationMs, 400);
    const fixed = Buffer.from(out.audio, "base64");
    assert.equal(fixed.readUInt32LE(4), fixed.length - 8); assert.equal(fixed.readUInt32LE(40), fixed.length - 44);
  });
  it("rejects bad input with the expected shape and never calls the API", async () => {
    const { client, calls } = stubClient();
    const svc = new SpeechService(client, config());
    assert.match((await svc.synthesize({})).error!, /Missing "text".*Example/);
    assert.match((await svc.synthesize({ text: "x".repeat(VOICE_LIMITS.maxTtsChars + 1) })).error!, /too long/);
    assert.match((await svc.synthesize({ text: "x", voice: "robot" })).error!, /Choose one of: alloy/);
    assert.match((await svc.synthesize({ text: "x", format: "ogg" })).error!, /Choose one of: wav/);
    assert.match((await svc.synthesize({ text: "x", speed: 9 })).error!, /from 0\.25 to 4/);
    assert.equal(calls.speech.length, 0);
  });
  it("answers an identical request from a short cache but retries after a failure", async () => {
    let fail = true; let n = 0;
    const { client } = stubClient({ speech: async () => { n++; if (fail) { fail = false; throw Object.assign(new Error("boom"), { status: 500 }); } return { arrayBuffer: async () => wav(300, { rate: 24000 }).buffer.slice(0) }; } });
    const svc = new SpeechService(client, config());
    assert.match((await svc.synthesize({ text: "same" })).error!, /service error \(500\)/);
    parse(await svc.synthesize({ text: "same" }));
    parse(await svc.synthesize({ text: "same" }));
    assert.equal(n, 2);
  });
  it("limits concurrent requests", async () => {
    let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
    const { client } = stubClient({ speech: async () => { await gate; return { arrayBuffer: async () => wav(300, { rate: 24000 }).buffer.slice(0) }; } });
    const svc = new SpeechService(client, config());
    const running = Array.from({ length: VOICE_LIMITS.maxConcurrent }, (_, i) => svc.synthesize({ text: `t${i}` }));
    assert.match((await svc.synthesize({ text: "one too many" })).error!, /Too many/);
    release(); for (const r of await Promise.all(running)) parse(r);
  });
});

describe("cleanApiError", () => {
  const e = (status: number | undefined, extra: object = {}) => Object.assign(new Error("raw " + FAKE_KEY), { status, ...extra });
  it("uses fixed wording per status and scrubs secrets", () => {
    assert.match(cleanApiError(e(429), "Speech synthesis", "m"), /rate limit or quota reached \(429\)/);
    assert.match(cleanApiError(e(404), "Transcription", "gpt-x"), /does not know the model "gpt-x"/);
    assert.match(cleanApiError(e(403), "Transcription", "gpt-x"), /denied access/);
    assert.match(cleanApiError(e(503), "Transcription", "m"), /service error \(503\)/);
    assert.match(cleanApiError(e(400, { error: { message: `bad ${FAKE_KEY} language` } }), "Transcription", "m", [FAKE_KEY]), /rejected the request \(400\): bad \[redacted\] language/);
    assert.match(cleanApiError(e(undefined, { name: "APIConnectionError" }), "Transcription", "m"), /could not reach OpenAI/);
    assert.match(cleanApiError(e(undefined, { name: "APIConnectionTimeoutError" }), "Transcription", "m"), /did not answer within 20 s/);
    for (const s of [401, 403, 404, 429, 400, 500, undefined]) assert.ok(!cleanApiError(e(s as number), "Transcription", "m", [FAKE_KEY]).includes(FAKE_KEY));
    assert.equal(scrub(`a sk-abcdefghijk b`), "a [redacted] b");
  });
});

describe("wav helpers", () => {
  it("parse, sniff and fix", () => {
    const w = wav(1000, { rate: 16000, placeholder: true });
    assert.equal(parseWav(w)?.durationMs, 1000); assert.equal(parseWav(w)?.headerInconsistent, true);
    assert.equal(parseWav(fixWavHeader(w))?.headerInconsistent, false);
    assert.equal(fixWavHeader(wav(300)).length, wav(300).length);
    assert.equal(sniffAudio(Buffer.from("OggS" + "x".repeat(20)))?.ext, "ogg");
    assert.equal(sniffAudio(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, ...Array(20).fill(0)]))?.ext, "webm");
    assert.equal(sniffAudio(Buffer.from("tiny")), null);
    assert.equal(parseWav(Buffer.alloc(50)), null);
  });
});

describe("speech chunking for the voice reply", () => {
  it("weights Chinese characters so a chunk stays short in spoken time", () => {
    assert.equal(speechWeight("abc"), 3); assert.equal(speechWeight("你好。"), 9);
    const chunks = splitForSpeech("這是一段很長的中文回答，包含許多句子。".repeat(8));
    assert.ok(chunks.length >= 4);
    for (const c of chunks) assert.ok(speechWeight(c) <= 120, c);
    for (const c of splitForSpeech("a ".repeat(200))) assert.ok(c.length <= 120);
  });
  it("breaks an overlong sentence at commas before hard-splitting", () => {
    const chunks = splitForSpeech("one two three four, five six seven eight, nine ten eleven twelve", 22);
    assert.deepEqual(chunks, ["one two three four,", "five six seven eight,", "nine ten eleven twelve"]);
  });
  it("runChunks keeps the next call in flight, preserves order and stops on request", async () => {
    const started: string[] = []; const release = new Map<string, () => void>();
    const call = (c: string) => new Promise<string>((res) => { started.push(c); release.set(c, () => res(c.toUpperCase())); });
    const run = runChunks(["a", "b", "c", "d"], call, { ahead: 1, stop: (r) => r === "B" });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(started, ["a", "b"]);
    release.get("a")!(); await new Promise((r) => setImmediate(r));
    assert.deepEqual(started, ["a", "b", "c"]);
    release.get("b")!(); release.get("c")!();
    const { results, stopped } = await run;
    assert.deepEqual(results, ["A", "B"]); assert.equal(stopped, true);
    assert.deepEqual(started, ["a", "b", "c"]);
  });
});
