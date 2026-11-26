import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Minimal .env parser: KEY=VALUE lines, optional `export `, `#` comments (whole-line, or after whitespace
 * for unquoted values), "double" quotes (with \n \r \t \\ \" escapes) and 'single' quotes (literal).
 * Multi-line values are not supported.
 */
export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    const [, key, rest] = m;
    let value: string;
    if (rest.startsWith('"')) {
      let i = 1; let v = "";
      while (i < rest.length && rest[i] !== '"') {
        if (rest[i] === "\\" && i + 1 < rest.length) {
          const n = rest[++i];
          v += n === "n" ? "\n" : n === "r" ? "\r" : n === "t" ? "\t" : n;
        } else v += rest[i];
        i++;
      }
      value = v;
    } else if (rest.startsWith("'")) {
      const end = rest.indexOf("'", 1);
      value = end === -1 ? rest.slice(1) : rest.slice(1, end);
    } else {
      value = rest.replace(/\s+#.*$/, "").trim();
    }
    out[key] = value;
  }
  return out;
}

export interface EnvLoadResult {
  /** Files that existed and were read. */
  files: string[];
  /** Names (never values) of the variables that were set from files. */
  applied: string[];
}

/**
 * Load .env files in order. A variable that is already present in `env` (from the real environment or
 * from an earlier file) is never overridden. Values are never logged.
 */
export function loadEnvFiles(files: string[], env: NodeJS.ProcessEnv = process.env): EnvLoadResult {
  const result: EnvLoadResult = { files: [], applied: [] };
  for (const file of files) {
    let text: string;
    try {
      if (!fs.statSync(file).isFile()) continue;
      text = fs.readFileSync(file, "utf-8");
    } catch { continue; }
    result.files.push(file);
    for (const [key, value] of Object.entries(parseEnv(text))) {
      if (env[key] !== undefined) continue;
      env[key] = value;
      result.applied.push(key);
    }
  }
  return result;
}

/** Repo root when running from a checkout: <root>/mup-mcp-server/dist/agent/env.js -> <root>. */
export function repoRootFromModule(moduleUrl: string = import.meta.url): string {
  return path.resolve(path.dirname(fileURLToPath(moduleUrl)), "..", "..", "..");
}

/** Lookup order: current working directory, then the repo root. */
export function defaultEnvFiles(cwd: string = process.cwd(), repoRoot: string = repoRootFromModule()): string[] {
  const list = [path.join(cwd, ".env"), path.join(repoRoot, ".env")];
  return list.filter((f, i) => list.indexOf(f) === i);
}
