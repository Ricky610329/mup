// Speech for the Voice panel, offered by the agent host through the bridge's system-action channel:
//   speechCapabilities  ->  which engines/voices exist and the limits
//   transcribeAudio     ->  base64 audio clip in, text out
//   synthesizeSpeech    ->  text in, base64 audio out
// All OpenAI calls happen here, in the host process. The API key never reaches the browser.

import OpenAI, { toFile } from "openai";
import type { SystemActionResult } from "../bridge.js";
import { fixWavHeader, parseWav, sniffAudio } from "./wav.js";

export const DEFAULT_TRANSCRIBE_MODEL = "gpt-transcribe";
export const DEFAULT_TTS_MODEL = "gpt-4o-mini-tts";
export const DEFAULT_TTS_VOICE = "marin";
export const DEFAULT_VOICE_LANGUAGE = "zh-tw";

export const TTS_VOICES = ["alloy", "ash", "ballad", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer", "verse", "marin", "cedar"] as const;
export const TTS_FORMATS = ["wav", "mp3", "opus", "aac", "flac"] as const;
const TTS_MIME: Record<string, string> = { wav: "audio/wav", mp3: "audio/mpeg", opus: "audio/ogg", aac: "audio/aac", flac: "audio/flac" };

/** Limits. maxAudioBytes stays well under the 10 MB WebSocket frame limit once base64 (x1.33) is added. */
export const VOICE_LIMITS = {
  maxAudioBytes: 6 * 1024 * 1024,
  minAudioBytes: 1000,
  minAudioMs: 250,
  maxAudioMs: 120_000,
  maxTtsChars: 1200,
  maxPromptChars: 400,
  maxKeywords: 20,
  maxInstructionsChars: 400,
  minSpeed: 0.25,
  maxSpeed: 4,
  maxConcurrent: 4,
  /** Per OpenAI request. */
  timeoutMs: 20_000,
} as const;

// ---- Configuration ----

export interface VoiceConfig {
  apiKey: string;
  transcribeModel: string;
  ttsModel: string;
  ttsVoice: string;
  /** Default spoken language, lower-case BCP-47 (e.g. zh-tw). */
  language: string;
}

/** null when OPENAI_API_KEY is absent: the host then registers nothing and the panel uses the browser's speech. */
export function voiceConfigFromEnv(env: NodeJS.ProcessEnv): VoiceConfig | null {
  const apiKey = env.OPENAI_API_KEY?.trim();
  if (!apiKey) return null;
  return {
    apiKey,
    transcribeModel: env.OPENAI_TRANSCRIBE_MODEL?.trim() || DEFAULT_TRANSCRIBE_MODEL,
    ttsModel: env.OPENAI_TTS_MODEL?.trim() || DEFAULT_TTS_MODEL,
    ttsVoice: env.OPENAI_TTS_VOICE?.trim().toLowerCase() || DEFAULT_TTS_VOICE,
    language: normalizeLanguageTag(env.MUP_VOICE_LANGUAGE) ?? DEFAULT_VOICE_LANGUAGE,
  };
}

/** "zh-TW" / "zh_tw" / " ZH-tw " -> "zh-tw". null if it does not look like a language tag. */
export function normalizeLanguageTag(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const tag = input.trim().toLowerCase().replace(/_/g, "-");
  return /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,2}$/.test(tag) ? tag : null;
}

// ---- Errors ----

const SECRET_PATTERN = /sk-[A-Za-z0-9_-]{6,}/g;

/** Remove anything that looks like an API key (the configured one and `sk-...` patterns), and cap the length. */
export function scrub(text: string, secrets: string[] = [], max = 200): string {
  let out = text;
  for (const s of secrets) if (s) out = out.split(s).join("[redacted]");
  out = out.replace(SECRET_PATTERN, "[redacted]").replace(/\s+/g, " ").trim();
  return out.length > max ? out.slice(0, max) + "…" : out;
}

/** One clean sentence for any failure: fixed wording per status, no key material, no stack trace. */
export function cleanApiError(err: unknown, what: "Transcription" | "Speech synthesis", model: string, secrets: string[] = []): string {
  const e = err as { status?: unknown; name?: unknown; message?: unknown; error?: { message?: unknown } } | null;
  const status = typeof e?.status === "number" ? e.status : undefined;
  const name = String(e?.name ?? "");
  const head = `${what} failed: `;
  if (name === "APIConnectionTimeoutError" || (/timed? ?out/i.test(String(e?.message ?? "")) && status === undefined)) return head + `OpenAI did not answer within ${VOICE_LIMITS.timeoutMs / 1000} s.`;
  if (name === "APIUserAbortError") return head + "the request was cancelled.";
  if (status === undefined) return head + (name === "APIConnectionError" ? "could not reach OpenAI. Check the network connection." : "unexpected error.");
  if (status === 401) return head + "OpenAI rejected the API key (401). Check OPENAI_API_KEY.";
  if (status === 403) return head + `OpenAI denied access (403); this key may not be allowed to use ${scrub(model, secrets, 60)}.`;
  if (status === 404) return head + `OpenAI does not know the model "${scrub(model, secrets, 60)}" (404). Check OPENAI_TRANSCRIBE_MODEL / OPENAI_TTS_MODEL.`;
  if (status === 413) return head + "OpenAI says the audio is too large (413).";
  if (status === 429) return head + "OpenAI rate limit or quota reached (429). Try again in a moment.";
  if (status >= 500) return head + `OpenAI service error (${status}). Try again.`;
  const api = typeof e?.error?.message === "string" ? e.error.message : typeof e?.message === "string" ? e.message : "";
  return head + `OpenAI rejected the request (${status})${api ? `: ${scrub(api, secrets)}` : "."}`;
}

// ---- Service ----

/** The slice of the OpenAI client we use (so tests can stub it). */
export interface SpeechClientLike {
  audio: {
    transcriptions: { create(body: any, options?: any): Promise<{ text?: string; languages?: Array<{ code?: string }> }> };
    speech: { create(body: any, options?: any): Promise<{ arrayBuffer(): Promise<ArrayBuffer> }> };
  };
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function fail(message: string): SystemActionResult { return { error: message }; }
function ok(payload: unknown): SystemActionResult { return { content: JSON.stringify(payload) }; }

/** Without a hint the model may write Chinese in simplified characters; a short Traditional Chinese prompt steers it. */
function defaultPrompt(language: string): string | undefined {
  return language === "zh-tw" || language.startsWith("zh-hant") ? "以下是台灣繁體中文的口語對話。" : undefined;
}

function defaultInstructions(language: string): string {
  const base = "Speak naturally and warmly, at a relaxed conversational pace, like a helpful assistant.";
  return language.startsWith("zh") ? `${base} Use natural Taiwanese Mandarin pronunciation and intonation.` : base;
}

export class SpeechService {
  private inflight = 0;
  private cache = new Map<string, { at: number; promise: Promise<SystemActionResult> }>();
  private static CACHE_MAX = 8;
  private static CACHE_TTL_MS = 60_000;

  constructor(
    private client: SpeechClientLike,
    readonly config: VoiceConfig,
    private log: (line: string) => void = () => {},
  ) {}

  private get secrets(): string[] { return [this.config.apiKey]; }

  /** gpt-transcribe takes `languages`; older models take the singular `language`. Never both. */
  private get usesLanguagesParam(): boolean { return this.config.transcribeModel.startsWith("gpt-transcribe"); }

  private get supportsInstructions(): boolean { return !/^tts-1/.test(this.config.ttsModel); }

  capabilities(): SystemActionResult {
    return ok({
      engine: "openai",
      language: this.config.language,
      stt: {
        model: this.config.transcribeModel,
        maxAudioBytes: VOICE_LIMITS.maxAudioBytes,
        minAudioMs: VOICE_LIMITS.minAudioMs,
        maxAudioMs: VOICE_LIMITS.maxAudioMs,
        formats: ["wav", "webm", "ogg", "mp3", "m4a", "flac"],
      },
      tts: {
        model: this.config.ttsModel,
        voice: this.config.ttsVoice,
        voices: [...TTS_VOICES],
        formats: [...TTS_FORMATS],
        defaultFormat: "wav",
        maxChars: VOICE_LIMITS.maxTtsChars,
        instructions: this.supportsInstructions,
        speed: [VOICE_LIMITS.minSpeed, VOICE_LIMITS.maxSpeed],
      },
    });
  }

  /** args: { audio: base64, mimeType?, language?: "zh-TW", prompt?: string, keywords?: string[] } */
  async transcribe(args: Record<string, unknown>): Promise<SystemActionResult> {
    const example = `Example: {"audio":"<base64 of a WAV clip>","language":"zh-TW"}.`;
    let b64 = str(args.audio);
    if (!b64) return fail(`Missing "audio" (base64 of an audio clip). ${example}`);
    b64 = b64.replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) return fail(`"audio" is not valid base64. ${example}`);
    if (Math.floor((b64.length * 3) / 4) > VOICE_LIMITS.maxAudioBytes) {
      return fail(`Audio too large (about ${(b64.length * 0.75 / 1048576).toFixed(1)} MB, max ${VOICE_LIMITS.maxAudioBytes / 1048576} MB). Record a shorter clip.`);
    }
    const bytes = Buffer.from(b64, "base64");
    if (bytes.length < VOICE_LIMITS.minAudioBytes) return fail(`Clip too short (${bytes.length} bytes). Record at least a quarter of a second of speech.`);
    const kind = sniffAudio(bytes);
    if (!kind) return fail("Unrecognised audio format. Send WAV, WebM, Ogg, MP3, M4A or FLAC.");
    let durationMs: number | undefined;
    if (kind.ext === "wav") {
      const wav = parseWav(bytes);
      if (!wav) return fail("The WAV data is damaged (no readable header).");
      durationMs = wav.durationMs;
      if (durationMs < VOICE_LIMITS.minAudioMs) return fail(`Clip too short (${durationMs} ms, minimum ${VOICE_LIMITS.minAudioMs} ms).`);
      if (durationMs > VOICE_LIMITS.maxAudioMs) return fail(`Clip too long (${Math.round(durationMs / 1000)} s, maximum ${VOICE_LIMITS.maxAudioMs / 1000} s).`);
    }

    let language = this.config.language;
    if (args.language !== undefined && args.language !== null && args.language !== "") {
      const tag = normalizeLanguageTag(args.language);
      if (!tag) return fail(`Invalid "language": ${scrub(String(args.language), [], 40)}. Use a BCP-47 tag such as "zh-TW" or "en-US".`);
      language = tag;
    }
    const body: Record<string, unknown> = {
      file: await toFile(bytes, `clip.${kind.ext}`, { type: kind.mime }),
      model: this.config.transcribeModel,
    };
    if (this.usesLanguagesParam) body.languages = [language];
    else body.language = language.split("-")[0];
    const prompt = str(args.prompt) ?? defaultPrompt(language);
    if (prompt) body.prompt = prompt.slice(0, VOICE_LIMITS.maxPromptChars);
    if (this.usesLanguagesParam && Array.isArray(args.keywords)) {
      const keywords = args.keywords.map(str).filter((k): k is string => !!k).slice(0, VOICE_LIMITS.maxKeywords);
      if (keywords.length) body.keywords = keywords;
    }

    return this.guarded(async () => {
      const t0 = Date.now();
      try {
        const res = await this.client.audio.transcriptions.create(body, { timeout: VOICE_LIMITS.timeoutMs, maxRetries: 0 });
        const ms = Date.now() - t0;
        const text = typeof res?.text === "string" ? res.text.trim() : "";
        this.log(`voice: transcribe ${Math.round(bytes.length / 1024)} KB${durationMs !== undefined ? ` (${(durationMs / 1000).toFixed(1)} s)` : ""} -> ${text.length} chars in ${ms} ms`);
        const detected = res?.languages?.[0]?.code;
        return ok({ text, language: detected || language, model: this.config.transcribeModel, durationMs, ms });
      } catch (err) {
        const message = cleanApiError(err, "Transcription", this.config.transcribeModel, this.secrets);
        this.log(`voice: transcribe failed after ${Date.now() - t0} ms: ${message}`);
        return fail(message);
      }
    });
  }

  /** args: { text, voice?, instructions? (alias: tone), speed?, format?, language? } */
  async synthesize(args: Record<string, unknown>): Promise<SystemActionResult> {
    const example = `Example: {"text":"你好","voice":"marin","instructions":"calm and warm"}.`;
    const text = str(args.text);
    if (!text) return fail(`Missing "text" (the words to speak). ${example}`);
    if (text.length > VOICE_LIMITS.maxTtsChars) return fail(`Text too long (${text.length} characters, max ${VOICE_LIMITS.maxTtsChars}). Split it into shorter pieces.`);

    const voice = (str(args.voice) ?? this.config.ttsVoice).toLowerCase();
    const customVoice = /^voice_[A-Za-z0-9]+$/.test(voice);
    if (!customVoice && voice !== this.config.ttsVoice && !(TTS_VOICES as readonly string[]).includes(voice)) {
      return fail(`Unknown voice "${scrub(voice, [], 30)}". Choose one of: ${TTS_VOICES.join(", ")}.`);
    }
    const format = (str(args.format) ?? "wav").toLowerCase();
    if (!(TTS_FORMATS as readonly string[]).includes(format)) return fail(`Unsupported format "${scrub(format, [], 20)}". Choose one of: ${TTS_FORMATS.join(", ")}.`);

    let speed: number | undefined;
    if (args.speed !== undefined && args.speed !== null && args.speed !== "") {
      speed = Number(args.speed);
      if (!Number.isFinite(speed) || speed < VOICE_LIMITS.minSpeed || speed > VOICE_LIMITS.maxSpeed) {
        return fail(`"speed" must be a number from ${VOICE_LIMITS.minSpeed} to ${VOICE_LIMITS.maxSpeed} (1 = normal). Example: {"text":"hi","speed":1.1}.`);
      }
    }
    const language = normalizeLanguageTag(args.language) ?? this.config.language;
    const tone = str(args.instructions) ?? str(args.tone);
    const instructions = (tone ?? defaultInstructions(language)).slice(0, VOICE_LIMITS.maxInstructionsChars);

    const body: Record<string, unknown> = {
      model: this.config.ttsModel,
      voice: customVoice ? { id: voice } : voice,
      input: text,
      response_format: format,
    };
    if (this.supportsInstructions) body.instructions = instructions;
    if (speed !== undefined) body.speed = speed;

    const key = JSON.stringify([body.model, voice, text, body.instructions ?? "", speed ?? 1, format]);
    const now = Date.now();
    for (const [k, v] of this.cache) if (now - v.at > SpeechService.CACHE_TTL_MS) this.cache.delete(k);
    const hit = this.cache.get(key);
    if (hit) { this.log(`voice: synthesize ${text.length} chars (cached)`); return hit.promise; }

    const promise = this.guarded(async () => {
      const t0 = Date.now();
      try {
        const res = await this.client.audio.speech.create(body, { timeout: VOICE_LIMITS.timeoutMs, maxRetries: 0 });
        let audio: Buffer = Buffer.from(await res.arrayBuffer());
        if (format === "wav") audio = fixWavHeader(audio);
        const durationMs = format === "wav" ? parseWav(audio)?.durationMs : undefined;
        const ms = Date.now() - t0;
        this.log(`voice: synthesize ${text.length} chars -> ${Math.round(audio.length / 1024)} KB${durationMs !== undefined ? ` (${(durationMs / 1000).toFixed(1)} s)` : ""} in ${ms} ms`);
        if (audio.length === 0) return fail("Speech synthesis failed: OpenAI returned no audio.");
        return ok({ audio: audio.toString("base64"), mimeType: TTS_MIME[format], format, voice, model: this.config.ttsModel, chars: text.length, durationMs, ms });
      } catch (err) {
        const message = cleanApiError(err, "Speech synthesis", this.config.ttsModel, this.secrets);
        this.log(`voice: synthesize failed after ${Date.now() - t0} ms: ${message}`);
        return fail(message);
      }
    });
    this.cache.set(key, { at: now, promise });
    while (this.cache.size > SpeechService.CACHE_MAX) this.cache.delete(this.cache.keys().next().value as string);
    // Never cache a failure: the next attempt should go to the API again.
    void promise.then((r) => { if (r.error) this.cache.delete(key); });
    return promise;
  }

  private async guarded(run: () => Promise<SystemActionResult>): Promise<SystemActionResult> {
    if (this.inflight >= VOICE_LIMITS.maxConcurrent) return fail("Too many speech requests in progress. Try again in a moment.");
    this.inflight++;
    try { return await run(); } finally { this.inflight--; }
  }
}

// ---- Registration ----

/** Panels allowed to use the speech actions: the Voice panel and its extra instances (mup-voice_2, ...). */
export const isVoicePanel = (mupId: string): boolean => mupId === "mup-voice" || /^mup-voice_\d+$/.test(mupId);

interface ActionHost {
  registerSystemAction(action: string, handler: (args: Record<string, unknown>) => SystemActionResult | Promise<SystemActionResult>, options?: { allow?: (mupId: string) => boolean }): void;
}

/**
 * Register the speech actions on the bridge when OPENAI_API_KEY is set. Without it nothing is registered
 * (one log line says so), and the Voice panel falls back to the browser's built-in speech.
 */
export function registerVoiceActions(
  host: ActionHost,
  env: NodeJS.ProcessEnv,
  log: (line: string) => void,
  makeClient: (config: VoiceConfig) => SpeechClientLike = (c) => new OpenAI({ apiKey: c.apiKey, timeout: VOICE_LIMITS.timeoutMs, maxRetries: 0 }) as unknown as SpeechClientLike,
): SpeechService | null {
  const config = voiceConfigFromEnv(env);
  if (!config) {
    log("Voice: OPENAI_API_KEY is not set, so the Voice panel falls back to the browser's built-in speech.");
    return null;
  }
  const service = new SpeechService(makeClient(config), config, log);
  const allow = { allow: isVoicePanel };
  host.registerSystemAction("speechCapabilities", () => service.capabilities(), allow);
  host.registerSystemAction("transcribeAudio", (args) => service.transcribe(args), allow);
  host.registerSystemAction("synthesizeSpeech", (args) => service.synthesize(args), allow);
  log(`Voice: OpenAI speech enabled (transcribe ${config.transcribeModel}, speech ${config.ttsModel}, voice ${config.ttsVoice}, language ${config.language}).`);
  return service;
}
