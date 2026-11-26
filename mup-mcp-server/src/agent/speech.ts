// CJK and kana take about three times as long to say as the same number of Latin characters.
const WIDE = /[ᄀ-ᇿ⺀-鿿가-힯豈-﫿＀-￯]/;

/** Rough "time to say it" weight: 1 per Latin character, 3 per CJK / kana / hangul character or CJK punctuation. */
export function speechWeight(text: string): number {
  let w = 0;
  for (const ch of text) w += WIDE.test(ch) ? 3 : 1;
  return w;
}

function hardSplit(s: string, maxWeight: number): string[] {
  const out: string[] = [];
  let cur = "";
  let w = 0;
  for (const ch of s) {
    const cw = WIDE.test(ch) ? 3 : 1;
    if (cur && w + cw > maxWeight) { out.push(cur); cur = ""; w = 0; }
    cur += ch; w += cw;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Split text into short chunks for TTS. A function call times out after 30 s and the panel plays each chunk in full,
 * so a chunk must stay short in spoken time, not just in characters: `maxLen` is a weight (see speechWeight), which makes
 * 120 about 120 Latin characters or 40 Chinese characters (roughly 8 seconds either way).
 * Splits after sentence terminators and newlines, packs sentences up to `maxLen`, breaks overlong ones at commas,
 * and hard-splits what is still too long.
 */
export function splitForSpeech(text: string, maxLen = 120): string[] {
  const sentences = text
    .replace(/[*_`#>]+/g, "")
    .split(/(?<=[.!?。！？;；])\s*|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  let current = "";
  let currentWeight = 0;
  const flush = () => { if (current) { chunks.push(current); current = ""; currentWeight = 0; } };
  const add = (piece: string) => {
    const w = speechWeight(piece);
    if (current && currentWeight + 1 + w > maxLen) flush();
    current = current ? `${current} ${piece}` : piece;
    currentWeight += (currentWeight ? 1 : 0) + w;
  };
  for (const s of sentences) {
    if (speechWeight(s) <= maxLen) { add(s); continue; }
    flush();
    // Overlong sentence: break at commas first, then by weight.
    for (const clause of s.split(/(?<=[,，、:：])\s*/).filter(Boolean)) {
      if (speechWeight(clause) <= maxLen) add(clause);
      else { flush(); for (const part of hardSplit(clause, maxLen)) chunks.push(part); }
    }
    flush();
  }
  flush();
  return chunks;
}

/**
 * Run `call` for every chunk, in order, keeping `ahead` extra calls in flight so the next chunk can be prepared
 * while the current one plays. Stops after the first result for which `stop` is true (e.g. the user interrupted).
 * Calls already in flight are always awaited, so none is left dangling.
 */
export async function runChunks<T>(
  chunks: string[],
  call: (chunk: string) => Promise<T>,
  options: { ahead?: number; stop?: (result: T) => boolean } = {},
): Promise<{ results: T[]; stopped: boolean }> {
  const ahead = Math.max(0, options.ahead ?? 1);
  const pending: Array<Promise<T>> = [];
  let next = 0;
  const launch = () => { if (next < chunks.length) pending.push(call(chunks[next++])); };
  for (let i = 0; i <= ahead; i++) launch();
  const results: T[] = [];
  let stopped = false;
  try {
    for (let i = 0; i < chunks.length; i++) {
      const result = await pending[i];
      results.push(result);
      if (options.stop?.(result)) { stopped = true; break; }
      launch();
    }
  } finally {
    await Promise.allSettled(pending);
  }
  return { results, stopped };
}
