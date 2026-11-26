import * as fs from "node:fs";
import * as path from "node:path";
import { validateManifest } from "./validation.js";
import { CONFIG } from "./config.js";
import { bundleHtml } from "./bundler.js";
import type {
  MupManifest, LoadedMup, CatalogEntry, NotificationLevel,
} from "./types.js";

export class MupManager {
  private mups = new Map<string, LoadedMup>();
  private catalog = new Map<string, CatalogEntry>();
  /** Per-MUP notification level overrides set by LLM (session-only) */
  private notificationOverrides = new Map<string, NotificationLevel>();
  /** Resolvers for long-polling waiters (checkInteractions with wait=true) */
  private waitResolvers: Array<() => void> = [];

  /** Get the effective notification level for a MUP */
  getNotificationLevel(mupId: string): NotificationLevel {
    const override = this.notificationOverrides.get(mupId);
    if (override) return override;
    const mup = this.mups.get(mupId) ?? this.catalog.get(mupId.replace(/_\d+$/, ""));
    const manifest = mup && "manifest" in mup ? (mup as LoadedMup).manifest : (mup as CatalogEntry | undefined)?.manifest;
    return manifest?.notifications?.level ?? "notify";
  }

  /** Set notification level override. Returns error string if not overridable. */
  setNotificationLevel(mupId: string, level: NotificationLevel): string | null {
    const mup = this.mups.get(mupId);
    if (!mup) return `MUP "${mupId}" not found.`;
    const notifications = mup.manifest.notifications;
    if (notifications && notifications.overridable === false) {
      return `MUP "${mup.manifest.name}" notification level is fixed at "${notifications.level}" and cannot be changed.`;
    }
    this.notificationOverrides.set(mupId, level);
    return null;
  }

  /** Read and resolve a MUP's HTML. Directory MUPs are bundled; single-file MUPs are read as-is. */
  resolveHtml(filePath: string): string {
    if (path.basename(filePath) === "index.html") {
      return bundleHtml(filePath);
    }
    return fs.readFileSync(filePath, "utf-8");
  }

  scanFile(filePath: string): MupManifest {
    const html = this.resolveHtml(filePath);
    const manifest = this.parseManifest(html, filePath);
    this.catalog.set(manifest.id, { manifest, html, filePath, active: false });
    return manifest;
  }

  getCatalog(): CatalogEntry[] {
    return Array.from(this.catalog.values());
  }

  clearCatalog(): void {
    this.catalog.clear();
  }

  /** Find catalog entry by file path (for deletion handling) */
  findByFilePath(filePath: string): CatalogEntry | undefined {
    for (const entry of this.catalog.values()) {
      if (entry.filePath === filePath) return entry;
    }
    return undefined;
  }

  /** Remove a single entry from the catalog */
  removeCatalogEntry(mupId: string): boolean {
    this.notificationOverrides.delete(mupId);
    return this.catalog.delete(mupId);
  }

  activate(mupId: string): LoadedMup | null {
    if (this.systemMups.has(mupId)) return this.mups.get(mupId) ?? null;
    const entry = this.catalog.get(mupId);
    if (!entry) return null;
    entry.active = true;
    const loaded: LoadedMup = {
      manifest: structuredClone(entry.manifest),
      html: entry.html,
      filePath: entry.filePath,
      stateSummary: "",
      pendingEvents: [],
    };
    this.mups.set(mupId, loaded);
    return loaded;
  }

  /** Create a new instance of a multi-instance MUP */
  activateInstance(baseMupId: string): LoadedMup | null {
    const entry = this.catalog.get(baseMupId);
    if (!entry || !entry.manifest.multiInstance) return null;

    // Find next available instance number
    let n = 2;
    while (this.mups.has(`${baseMupId}_${n}`)) n++;
    const instanceId = `${baseMupId}_${n}`;

    // Create instance with cloned manifest + unique ID
    const manifest = { ...entry.manifest, id: instanceId, name: `${entry.manifest.name} #${n}` };
    const loaded: LoadedMup = {
      manifest,
      html: entry.html,
      filePath: entry.filePath,
      stateSummary: "",
      pendingEvents: [],
    };
    entry.active = true;
    this.mups.set(instanceId, loaded);
    return loaded;
  }

  /** Create an instance of a multi-instance MUP with a specific instance ID (for workspace restore) */
  activateInstanceWithId(baseMupId: string, instanceId: string): LoadedMup | null {
    const entry = this.catalog.get(baseMupId);
    if (!entry || !entry.manifest.multiInstance) return null;
    if (this.mups.has(instanceId)) return null;

    const match = instanceId.match(/_(\d+)$/);
    const n = match ? parseInt(match[1], 10) : 2;

    const manifest = { ...entry.manifest, id: instanceId, name: `${entry.manifest.name} #${n}` };
    const loaded: LoadedMup = {
      manifest,
      html: entry.html,
      filePath: entry.filePath,
      stateSummary: "",
      pendingEvents: [],
    };
    entry.active = true;
    this.mups.set(instanceId, loaded);
    return loaded;
  }

  deactivate(mupId: string): void {
    if (this.systemMups.has(mupId)) return; // system MUPs can't be deactivated
    this.mups.delete(mupId);
    // Only mark catalog entry inactive if no instances remain
    const baseId = mupId.replace(/_\d+$/, "");
    const hasInstances = Array.from(this.mups.keys()).some(
      (k) => k === baseId || k.startsWith(baseId + "_")
    );
    if (!hasInstances) {
      const entry = this.catalog.get(baseId);
      if (entry) entry.active = false;
    }
  }

  isActive(mupId: string): boolean {
    return this.mups.has(mupId);
  }

  /** Check if a MUP supports multiple instances */
  isMultiInstance(mupId: string): boolean {
    const baseId = mupId.replace(/_\d+$/, "");
    const entry = this.catalog.get(baseId);
    return entry?.manifest.multiInstance ?? false;
  }

  /** Register a MUP from HTML string into catalog without activating */
  scanFromHtml(html: string, filePath: string): MupManifest {
    const manifest = this.parseManifest(html, filePath);
    if (!this.catalog.has(manifest.id)) {
      this.catalog.set(manifest.id, { manifest, html, filePath, active: false });
    }
    return manifest;
  }

  loadFromHtml(html: string, filePath: string): MupManifest {
    const manifest = this.parseManifest(html, filePath);
    if (this.systemMups.has(manifest.id)) throw new Error(`Cannot replace system MUP: ${manifest.id}`);
    const existing = this.catalog.get(manifest.id);
    if (existing) {
      Object.assign(existing, { manifest, html, filePath, active: true });
    } else {
      this.catalog.set(manifest.id, { manifest, html, filePath, active: true });
    }
    this.mups.set(manifest.id, {
      manifest, html, filePath,
      stateSummary: "", pendingEvents: [],
    });
    return manifest;
  }

  parseManifest(html: string, filePath: string): MupManifest {
    const match = html.match(
      /<script\b[^>]*\btype=["']application\/mup-manifest["'][^>]*>([\s\S]*?)<\/script>/i
    );
    if (!match) {
      throw new Error(`No MUP manifest found in ${filePath}`);
    }
    const raw = JSON.parse(match[1].trim());
    validateManifest(raw);
    return {
      protocol: raw.protocol ?? "mup/2026-03-17",
      id: raw.id ?? "mup-" + (
        path.basename(filePath) === "index.html"
          ? path.basename(path.dirname(filePath))
          : path.basename(filePath, ".html")
      ),
      name: raw.name,
      version: raw.version ?? "1.0.0",
      description: raw.description ?? raw.name,
      grid: raw.grid,
      functions: (raw.functions ?? []).map((fn: Record<string, unknown>) => ({
        name: fn.name as string,
        description: (fn.description as string) || (fn.name as string),
        inputSchema: (fn.inputSchema as Record<string, unknown>) || {
          type: "object",
          properties: {},
        },
      })),
      permissions: raw.permissions,
      multiInstance: raw.multiInstance ?? false,
      darkMode: raw.darkMode ?? false,
      notifications: raw.notifications ? {
        level: raw.notifications.level ?? "notify",
        overridable: raw.notifications.overridable ?? true,
        // Actions that should reach the model at once, whatever the panel's level (see the spec's notifications section).
        ...(Array.isArray(raw.notifications.immediate)
          ? { immediate: (raw.notifications.immediate as unknown[]).filter((a): a is string => typeof a === "string" && a.length > 0) }
          : {}),
      } : undefined,
    };
  }

  /** IDs of system MUPs (always active, can't be overwritten by catalog) */
  private systemMups = new Set<string>();

  /** Register a built-in system MUP (always active, no HTML file needed) */
  registerSystemMup(manifest: MupManifest): void {
    this.systemMups.add(manifest.id);
    this.mups.set(manifest.id, {
      manifest,
      html: "",
      filePath: "__system__",
      stateSummary: "",
      pendingEvents: [],
    });
  }

  isSystemMup(mupId: string): boolean {
    return this.systemMups.has(mupId);
  }

  getAll(): LoadedMup[] {
    return Array.from(this.mups.values());
  }

  get(mupId: string): LoadedMup | undefined {
    return this.mups.get(mupId);
  }

  updateState(mupId: string, summary: string): void {
    const mup = this.mups.get(mupId);
    if (mup) {
      mup.stateSummary = summary;
    }
  }

  addEvent(mupId: string, action: string, summary: string, data?: unknown): void {
    const mup = this.mups.get(mupId);
    if (mup) {
      if (mup.pendingEvents.length >= CONFIG.maxPendingEvents) {
        mup.pendingEvents.shift();
        if (!mup._overflowWarned) {
          mup._overflowWarned = true;
          console.error(`[mup-mcp] Event queue overflow for ${mupId}: oldest events discarded (max ${CONFIG.maxPendingEvents})`);
        }
      }
      mup.pendingEvents.push({ action, summary, data, timestamp: Date.now() });
      // Wake any long-polling waiters
      if (this.waitResolvers.length > 0) {
        const resolvers = this.waitResolvers;
        this.waitResolvers = [];
        for (const resolve of resolvers) resolve();
      }
    }
  }

  drainEvents(since?: number): Array<{
    mupId: string;
    mupName: string;
    action: string;
    summary: string;
    data?: unknown;
    timestamp: number;
  }> {
    const events: Array<{
      mupId: string;
      mupName: string;
      action: string;
      summary: string;
      data?: unknown;
      timestamp: number;
    }> = [];
    for (const [mupId, mup] of this.mups) {
      for (const event of mup.pendingEvents) {
        if (!since || event.timestamp > since) {
          events.push({ mupId, mupName: mup.manifest.name, ...event });
        }
      }
      // Only drain events that were returned; keep unmatched events
      if (since) {
        mup.pendingEvents = mup.pendingEvents.filter(e => e.timestamp <= since);
      } else {
        mup.pendingEvents = [];
      }
      mup._overflowWarned = false;
    }
    return events;
  }

  /** Check if any MUP has pending events without draining them */
  hasEvents(since?: number): boolean {
    for (const [, mup] of this.mups) {
      if (since !== undefined) {
        if (mup.pendingEvents.some(e => e.timestamp > since)) return true;
      } else {
        if (mup.pendingEvents.length > 0) return true;
      }
    }
    return false;
  }

  /** Wait for an event to arrive, or resolve on timeout */
  waitForEvent(timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waitResolvers = this.waitResolvers.filter(r => r !== wrappedResolve);
        resolve();
      }, timeoutMs);
      const wrappedResolve = () => { clearTimeout(timer); resolve(); };
      this.waitResolvers.push(wrappedResolve);
    });
  }

  /** Cancel all pending waiters (e.g. on browser disconnect) */
  cancelWaiters(): void {
    const resolvers = this.waitResolvers;
    this.waitResolvers = [];
    for (const resolve of resolvers) resolve();
  }

}
