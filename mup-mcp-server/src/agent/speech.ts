/**
 * Split text into short chunks for TTS (a function call times out after 30 s, so each speak call must stay short).
 * Splits after sentence terminators and newlines, packs sentences up to `maxLen`, and hard-splits overlong ones.
 */
export function splitForSpeech(text: string, maxLen = 120): string[] {
  const sentences = text
    .replace(/[*_`#>]+/g, "")
    .split(/(?<=[.!?。！？;；])\s*|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  let current = "";
  const flush = () => { if (current) { chunks.push(current); current = ""; } };
  for (const s of sentences) {
    if (s.length > maxLen) {
      flush();
      for (let i = 0; i < s.length; i += maxLen) chunks.push(s.slice(i, i + maxLen));
    } else if (current && current.length + 1 + s.length > maxLen) {
      flush();
      current = s;
    } else {
      current = current ? `${current} ${s}` : s;
    }
  }
  flush();
  return chunks;
}
