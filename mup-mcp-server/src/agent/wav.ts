// Small helpers for audio bytes that pass through the host: sniff the container and read or repair WAV headers.
// Pure functions on Buffers; no I/O.

export interface AudioKind { ext: string; mime: string }

/** Identify the container from its first bytes (the claimed MIME type is not trusted). */
export function sniffAudio(buf: Buffer): AudioKind | null {
  if (buf.length < 12) return null;
  const tag = (o: number, s: string) => buf.toString("latin1", o, o + s.length) === s;
  if (tag(0, "RIFF") && tag(8, "WAVE")) return { ext: "wav", mime: "audio/wav" };
  if (tag(0, "OggS")) return { ext: "ogg", mime: "audio/ogg" };
  if (tag(0, "fLaC")) return { ext: "flac", mime: "audio/flac" };
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return { ext: "webm", mime: "audio/webm" };
  if (tag(4, "ftyp")) return { ext: "m4a", mime: "audio/mp4" };
  if (tag(0, "ID3") || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return { ext: "mp3", mime: "audio/mpeg" };
  return null;
}

export interface WavInfo {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  dataOffset: number;
  /** Bytes of audio actually present (a streamed WAV may declare a placeholder size). */
  dataBytes: number;
  /** True when the declared RIFF/data sizes disagree with the real length. */
  headerInconsistent: boolean;
  durationMs: number;
}

export function parseWav(buf: Buffer): WavInfo | null {
  if (buf.length < 44 || buf.toString("latin1", 0, 4) !== "RIFF" || buf.toString("latin1", 8, 12) !== "WAVE") return null;
  let sampleRate = 0, channels = 0, bits = 0;
  let pos = 12;
  while (pos + 8 <= buf.length) {
    const id = buf.toString("latin1", pos, pos + 4);
    const declared = buf.readUInt32LE(pos + 4);
    const body = pos + 8;
    if (id === "fmt " && body + 16 <= buf.length) {
      channels = buf.readUInt16LE(body + 2);
      sampleRate = buf.readUInt32LE(body + 4);
      bits = buf.readUInt16LE(body + 14);
    } else if (id === "data") {
      if (!sampleRate || !channels || !bits) return null;
      const remaining = buf.length - body;
      const valid = declared > 0 && declared <= remaining;
      const dataBytes = valid ? declared : remaining;
      const riffDeclared = buf.readUInt32LE(4);
      const byteRate = sampleRate * channels * (bits / 8);
      return {
        sampleRate, channels, bitsPerSample: bits, dataOffset: body, dataBytes,
        headerInconsistent: !valid || riffDeclared !== buf.length - 8,
        durationMs: byteRate > 0 ? Math.round((dataBytes / byteRate) * 1000) : 0,
      };
    }
    pos = body + declared + (declared % 2);
    if (declared === 0xffffffff) break;
  }
  return null;
}

/** Return a copy whose RIFF and data sizes match the bytes (OpenAI streams WAV, so its header may carry placeholders). */
export function fixWavHeader(buf: Buffer): Buffer {
  const info = parseWav(buf);
  if (!info || !info.headerInconsistent) return buf;
  const out = Buffer.from(buf);
  out.writeUInt32LE(out.length - 8, 4);
  out.writeUInt32LE(info.dataBytes, info.dataOffset - 4);
  return out;
}
