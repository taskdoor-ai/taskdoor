import type { TaskFileNode } from "@/shared/model/task-model";
import { readDiscussionBlob } from "@/features/tasks/files/lib/discussion-uploads";
import { getPreviewKind } from "@/features/tasks/files/lib/task-file-tree";

type DurationJob = (signal: AbortSignal) => Promise<number | null>;
type Entry = {
  controller: AbortController;
  promise: Promise<number | null>;
  refs: number;
  settled: boolean;
  value?: number | null;
};

const cancelled = () => new DOMException("Aborted", "AbortError");

/** Compact mm:ss (or h:mm:ss) label for audio/video card thumbnails. */
export function formatTaskMediaDuration(seconds?: number | null): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return "";
  const total = Math.max(1, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

function validDuration(duration?: number | null): number | null {
  return typeof duration === "number" && Number.isFinite(duration) && duration > 0 ? duration : null;
}

/** Share metadata probes across identical audio/video versions without playing media. */
export class TaskMediaDurationCache {
  private entries = new Map<string, Entry>();
  private values = new Map<string, number | null>();
  private listeners = new Map<string, Set<() => void>>();
  private queue: Array<() => void> = [];
  private running = 0;

  constructor(private maxEntries = 128, private concurrency = 2) {}

  peek(key: string): number | null | undefined {
    return this.values.get(key);
  }

  remember(key: string, duration: number | null): void {
    const normalized = validDuration(duration);
    if (normalized === null) return;
    const previous = this.values.get(key);
    this.values.delete(key);
    this.values.set(key, normalized);
    this.trimValues();
    if (previous !== normalized) this.notify(key);
  }

  subscribe(key: string, listener: () => void): () => void {
    let group = this.listeners.get(key);
    if (!group) {
      group = new Set();
      this.listeners.set(key, group);
    }
    group.add(listener);
    return () => {
      group?.delete(listener);
      if (group && !group.size) this.listeners.delete(key);
    };
  }

  acquire(key: string, load: DurationJob): { promise: Promise<number | null>; release: () => void } {
    if (this.values.has(key)) {
      const cached = this.values.get(key) ?? null;
      return { promise: Promise.resolve(cached), release: () => {} };
    }
    let entry = this.entries.get(key);
    if (!entry) {
      const controller = new AbortController();
      entry = { controller, promise: Promise.resolve(null), refs: 0, settled: false };
      const current = entry;
      entry.promise = new Promise<number | null>((resolve, reject) => {
        this.queue.push(() => {
          this.running++;
          Promise.resolve().then(() => {
            if (controller.signal.aborted) throw cancelled();
            return load(controller.signal);
          }).then(resolve, reject).finally(() => { this.running--; this.drain(); });
        });
      }).then(raw => {
        const value = validDuration(raw);
        current.settled = true;
        current.value = value;
        if (this.entries.get(key) === current) this.entries.delete(key);
        if (value !== null) {
          this.values.delete(key);
          this.values.set(key, value);
          this.trimValues();
          this.notify(key);
        }
        return value;
      }, error => {
        current.settled = true;
        if (this.entries.get(key) === current) this.entries.delete(key);
        throw error;
      });
      this.entries.set(key, entry);
    }
    entry.refs++;
    this.drain();
    let released = false;
    return {
      promise: entry.promise,
      release: () => {
        if (released) return;
        released = true;
        entry.refs--;
        if (!entry.refs && !entry.settled) {
          entry.controller.abort();
          if (this.entries.get(key) === entry) this.entries.delete(key);
        }
      },
    };
  }

  private notify(key: string): void {
    this.listeners.get(key)?.forEach(listener => listener());
  }

  private drain(): void {
    while (this.running < this.concurrency && this.queue.length) this.queue.shift()!();
  }

  private trimValues(): void {
    while (this.values.size > this.maxEntries) {
      const oldest = this.values.keys().next().value;
      if (oldest === undefined) break;
      this.values.delete(oldest);
    }
  }
}

export const taskMediaDurationCache = new TaskMediaDurationCache();

function readElementDuration(kind: "audio" | "video", blob: Blob, signal: AbortSignal): Promise<number | null> {
  if (typeof document === "undefined" || typeof URL.createObjectURL !== "function") return Promise.resolve(null);
  const media = document.createElement(kind);
  const url = URL.createObjectURL(blob);
  media.preload = "metadata";
  if ("muted" in media) media.muted = true;
  if ("playsInline" in media) media.playsInline = true;

  return new Promise<number | null>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      media.removeEventListener("loadedmetadata", onReady);
      media.removeEventListener("durationchange", onReady);
      media.removeEventListener("error", onError);
      signal.removeEventListener("abort", onAbort);
      try { media.pause(); } catch { /* ignore */ }
      media.removeAttribute("src");
      try { media.load(); } catch { /* ignore */ }
      URL.revokeObjectURL(url);
    };
    const finish = (value: number | null, error?: Error) => {
      cleanup();
      if (error) reject(error); else resolve(value);
    };
    const onReady = () => {
      const duration = validDuration(media.duration);
      if (duration !== null) finish(duration);
    };
    const onError = () => finish(null);
    const onAbort = () => finish(null, cancelled());
    const timeout = setTimeout(() => finish(validDuration(media.duration)), 6000);
    media.addEventListener("loadedmetadata", onReady);
    media.addEventListener("durationchange", onReady);
    media.addEventListener("error", onError, { once: true });
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) { onAbort(); return; }
    media.src = url;
    try { media.load(); } catch { onError(); }
  });
}

/** Probe duration from media metadata only, never decoding frames or starting playback. */
export async function probeTaskMediaDuration(file: TaskFileNode, signal: AbortSignal, originalBlob?: Blob): Promise<number | null> {
  const inline = validDuration(file.durationSeconds);
  if (inline !== null) return inline;
  const kind = getPreviewKind(file.name, file.mimeType);
  if (kind !== "audio" && kind !== "video") return null;
  const blob = originalBlob ?? (file.blobId ? await readDiscussionBlob(file.blobId) : null);
  if (signal.aborted) throw cancelled();
  if (!blob) return null;
  return readElementDuration(kind, blob, signal);
}
