// notifications.immediate: the manifest's list of interaction actions that reach the model at once.
//
// MupManager.parseManifest rebuilds `notifications` as { level, overridable } and drops every other field, so the list is
// read from the panel's own manifest text here. When the manager starts passing the field through, the parsed value is used.

import type { MupManager } from "../manager.js";

const MANIFEST_RE = /<script\b[^>]*\btype=["']application\/mup-manifest["'][^>]*>([\s\S]*?)<\/script>/i;

/** The valid entries (non-empty strings, deduplicated) of a notifications.immediate value; anything else yields []. */
export function cleanImmediateList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map((v) => v.trim()))];
}

/** notifications.immediate read straight from a panel's HTML (the manifest script); [] when absent or unreadable. */
export function immediateActionsFromHtml(html: string): string[] {
  const m = MANIFEST_RE.exec(html);
  if (!m) return [];
  try {
    const raw = JSON.parse(m[1].trim()) as { notifications?: { immediate?: unknown } } | null;
    return cleanImmediateList(raw?.notifications?.immediate);
  } catch {
    return [];
  }
}

type LookupManager = Pick<MupManager, "get">;

/** Per-panel lookup of the immediate action list, cached until the panel's HTML changes (create_panel replaces panels in place). */
export class ImmediateActions {
  private cache = new Map<string, { html: string; actions: string[] }>();

  constructor(private manager: LookupManager) {}

  of(mupId: string): string[] {
    const mup = this.manager.get(mupId);
    if (!mup) return [];
    const parsed = cleanImmediateList(mup.manifest.notifications?.immediate);
    if (parsed.length > 0) return parsed;
    if (!mup.html) return [];
    const hit = this.cache.get(mupId);
    if (hit && hit.html === mup.html) return hit.actions;
    const actions = immediateActionsFromHtml(mup.html);
    this.cache.set(mupId, { html: mup.html, actions });
    return actions;
  }

  has(mupId: string, action: string): boolean {
    return this.of(mupId).includes(action);
  }
}
