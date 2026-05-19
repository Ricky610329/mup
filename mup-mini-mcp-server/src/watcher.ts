import * as fs from "node:fs";
import * as path from "node:path";

const WATCHED_EXTS = new Set([".html", ".htm", ".js", ".css"]);

/**
 * Watch a single file or directory for relevant changes.
 *
 * - If `target` is a file: any change to that file fires the callback.
 * - If `target` is a directory: changes to .html/.htm/.js/.css files inside
 *   (recursively) fire the callback.
 *
 * Returns a function that stops the watcher.
 */
export function watchTarget(target: string, onChange: () => void): () => void {
  const stat = fs.statSync(target);

  if (stat.isFile()) {
    const watcher = fs.watch(target, () => {
      onChange();
    });
    return () => watcher.close();
  }

  // Directory: watch recursively
  const watcher = fs.watch(target, { recursive: true }, (_event, filename) => {
    if (!filename) return;
    const ext = path.extname(filename).toLowerCase();
    if (!WATCHED_EXTS.has(ext)) return;
    onChange();
  });
  return () => watcher.close();
}
