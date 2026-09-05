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
  target = path.resolve(target);
  const stat = fs.statSync(target);

  if (stat.isFile()) {
    // Editors often save by renaming a temporary file over the original.
    // Watching the parent keeps tracking the path after its inode changes.
    const watcher = fs.watch(path.dirname(target), (_event, filename) => {
      if (!filename || filename.toString() === path.basename(target)) onChange();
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
