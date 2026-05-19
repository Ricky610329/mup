import type { MupManifest } from "./types.js";

export interface ChannelNotification {
  content: string;
  meta: Record<string, string>;
}

export type NotificationSender = (n: ChannelNotification) => Promise<void>;

const DEBOUNCE_MS = 500;

/**
 * Debounced channel notifier.
 * Per-MUP debounce: rapid interactions within DEBOUNCE_MS collapse into one
 * notification carrying the latest summary.
 *
 * Reply hint rule (lives here, not config): if the MUP's manifest declares a
 * function named "sendMessage", set reply_function=sendMessage. Otherwise if
 * it declares "speak", set reply_function=speak. Otherwise omit reply hints.
 */
export class ChannelNotifier {
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private pending = new Map<
    string,
    { manifest: MupManifest; action: string; summary: string }
  >();
  private send: NotificationSender;

  constructor(send: NotificationSender) {
    this.send = send;
  }

  notifyInteraction(manifest: MupManifest, action: string, summary: string): void {
    const id = manifest.id;
    this.pending.set(id, { manifest, action, summary });

    const existing = this.timers.get(id);
    if (existing) clearTimeout(existing);

    this.timers.set(
      id,
      setTimeout(() => {
        this.timers.delete(id);
        const entry = this.pending.get(id);
        if (!entry) return;
        this.pending.delete(id);

        const meta: Record<string, string> = {
          mup_id: entry.manifest.id,
          mup_name: entry.manifest.name,
          action: entry.action,
        };

        const fnNames = new Set(entry.manifest.functions.map((f) => f.name));
        if (fnNames.has("sendMessage")) {
          meta.reply_mup_id = entry.manifest.id;
          meta.reply_function = "sendMessage";
        } else if (fnNames.has("speak")) {
          meta.reply_mup_id = entry.manifest.id;
          meta.reply_function = "speak";
        }

        this.send({ content: entry.summary, meta }).catch((err) => {
          console.error(
            `[mup-mini] Channel notification failed: ${(err as Error).message}`,
          );
        });
      }, DEBOUNCE_MS),
    );
  }

  /** Clear pending timers (used on shutdown). */
  clear(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.pending.clear();
  }
}
