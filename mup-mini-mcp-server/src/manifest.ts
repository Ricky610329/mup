import * as path from "node:path";
import { validateManifest } from "./validation.js";
import type { MupManifest } from "./types.js";

/**
 * Parse a MUP manifest from HTML.
 * Looks for <script type="application/mup-manifest">{ JSON }</script>.
 * Throws if missing or invalid JSON.
 */
export function parseManifest(html: string, filePath: string): MupManifest {
  const match = html.match(
    /<script\b[^>]*\btype=["']application\/mup-manifest["'][^>]*>([\s\S]*?)<\/script>/i,
  );
  if (!match) {
    throw new Error(`No MUP manifest found in ${filePath}`);
  }
  const raw = JSON.parse(match[1].trim()) as Record<string, unknown>;
    validateManifest(raw);
  const name = raw.name as string;
  return {
    protocol: (raw.protocol as string) ?? "mup/2026-03-17",
    id:
      (raw.id as string) ??
      "mup-" +
        (path.basename(filePath) === "index.html"
          ? path.basename(path.dirname(filePath))
          : path.basename(filePath, ".html")),
    name,
    version: (raw.version as string) ?? "1.0.0",
    description: (raw.description as string) ?? name,
    functions: ((raw.functions as Array<Record<string, unknown>>) ?? []).map(
      (fn) => ({
        name: fn.name as string,
        description: (fn.description as string) || (fn.name as string),
        inputSchema: (fn.inputSchema as Record<string, unknown>) || {
          type: "object",
          properties: {},
        },
      }),
    ),
  };
}
