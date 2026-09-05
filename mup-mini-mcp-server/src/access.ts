import * as fs from "node:fs";
import * as path from "node:path";
import type { IncomingMessage } from "node:http";

/** Resolve symlinks, including existing parents of a file not yet created. */
export function canonicalPath(target: string): string {
  const absolute = path.resolve(target);
  try { return fs.realpathSync(absolute); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    // A dangling symlink must not become an allowed future write target.
    if (fs.lstatSync(absolute, { throwIfNoEntry: false })?.isSymbolicLink()) throw error;
    const parent = path.dirname(absolute);
    if (parent === absolute) throw error;
    return path.join(canonicalPath(parent), path.basename(absolute));
  }
}

export function isWithinPath(root: string, target: string): boolean {
  try {
    const relative = path.relative(canonicalPath(root), canonicalPath(target));
    return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep));
  } catch { return false; }
}

/** Reject DNS rebinding and browser requests from unrelated origins. */
export function isLocalRequest(req: IncomingMessage, port: number): boolean {
  const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
  if (!hosts.has(req.headers.host || "")) return false;
  const origin = req.headers.origin;
  return origin === undefined || origin === `http://${req.headers.host}`;
}
