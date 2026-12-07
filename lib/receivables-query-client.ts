/** Per-workspace request queue. No records are shared across users or persisted in browser storage. */
export type ReceivablesRequestSlot = "context" | "summary" | "matrix" | "titles" | "facets" | "selection" | "history" | "detail";

type Request<T> = {
  slot: ReceivablesRequestSlot;
  key: string;
  load: (signal: AbortSignal) => Promise<T>;
  onData: (data: T) => void;
  onError: (error: unknown) => void;
  force?: boolean;
};
type Job = Request<unknown> & { epoch: number; controller: AbortController };
type CacheEntry = { data: unknown; expires: number; bytes: number };
const priority: Record<ReceivablesRequestSlot, number> = { context: 0, summary: 1, matrix: 2, titles: 3, detail: 3, selection: 4, facets: 5, history: 6 };

/**
 * At most two requests run together. Superseded, not-yet-started requests are
 * discarded; an already running query settles before its replacement starts.
 * Aborting browser fetches on every key stroke would leave the database query
 * running anyway and multiply work on the server.
 */
export class ReceivablesQueryClient {
  private readonly desired = new Map<ReceivablesRequestSlot, Job>();
  private readonly pending = new Map<ReceivablesRequestSlot, Job>();
  private readonly active = new Set<Job>();
  private readonly cache = new Map<string, CacheEntry>();
  private readonly now: () => number;
  private readonly concurrency: number;
  private readonly ttl: number;
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private cacheBytes = 0;
  private epoch = 0;
  private disposed = false;
  private scheduled = false;

  constructor(options: { concurrency?: number; ttl?: number; maxEntries?: number; maxBytes?: number; now?: () => number } = {}) {
    this.concurrency = Math.max(1, Math.min(2, options.concurrency ?? 2));
    this.ttl = options.ttl ?? 60_000;
    this.maxEntries = options.maxEntries ?? 24;
    this.maxBytes = options.maxBytes ?? 3 * 1024 * 1024;
    this.now = options.now ?? Date.now;
  }

  request<T>(request: Request<T>): void {
    if (this.disposed) return;
    const job: Job = {
      ...request, epoch: this.epoch, controller: new AbortController(),
      onData: value => request.onData(value as T),
    };
    this.desired.set(job.slot, job);
    this.pending.delete(job.slot);
    const cached = !job.force && this.getCached(job.key);
    if (cached) { job.onData(cached.data as T); return; }
    if (job.force) this.deleteCached(job.key);
    if ([...this.active].some(current => current.slot === job.slot && current.key === job.key && current.epoch === job.epoch)) return;
    this.pending.set(job.slot, job);
    this.schedule();
  }

  cancel(slot: ReceivablesRequestSlot): void {
    this.desired.delete(slot);
    this.pending.delete(slot);
  }

  /** Refresh/import invalidates both cache and the authority of old responses. */
  invalidate(): void {
    this.epoch++;
    this.desired.clear(); this.pending.clear(); this.cache.clear(); this.cacheBytes = 0;
  }

  dispose(): void {
    this.disposed = true;
    this.invalidate();
    for (const job of this.active) job.controller.abort();
  }

  private schedule(): void {
    if (this.scheduled || this.disposed) return;
    this.scheduled = true;
    queueMicrotask(() => { this.scheduled = false; this.pump(); });
  }

  private pump(): void {
    if (this.disposed) return;
    while (this.active.size < this.concurrency && this.pending.size) {
      const job = [...this.pending.values()]
        .filter(candidate => ![...this.active].some(current => current.slot === candidate.slot))
        .sort((a, b) => priority[a.slot] - priority[b.slot])[0];
      if (!job) return;
      this.pending.delete(job.slot);
      if (job.epoch !== this.epoch || this.desired.get(job.slot) !== job) continue;
      this.active.add(job);
      void this.run(job);
    }
  }

  private async run(job: Job): Promise<void> {
    try {
      const data = await job.load(job.controller.signal);
      if (this.disposed || job.epoch !== this.epoch) return;
      this.putCached(job.key, data);
      const current = this.desired.get(job.slot);
      if (current?.key === job.key && current.epoch === job.epoch) current.onData(data);
    } catch (error) {
      const current = this.desired.get(job.slot);
      if (!this.disposed && job.epoch === this.epoch && current?.key === job.key && current.epoch === job.epoch) current.onError(error);
    } finally {
      this.active.delete(job);
      this.schedule();
    }
  }

  private getCached(key: string): CacheEntry | undefined {
    const entry = this.cache.get(key);
    if (!entry) return undefined;
    if (entry.expires <= this.now()) { this.deleteCached(key); return undefined; }
    this.cache.delete(key); this.cache.set(key, entry);
    return entry;
  }

  private deleteCached(key: string): void {
    const entry = this.cache.get(key);
    if (entry) { this.cacheBytes -= entry.bytes; this.cache.delete(key); }
  }

  private putCached(key: string, data: unknown): void {
    let bytes: number;
    try { const serialized = JSON.stringify(data); if (!serialized) return; bytes = serialized.length * 2; }
    catch { return; }
    if (bytes > this.maxBytes || this.maxEntries < 1) return;
    this.deleteCached(key);
    this.cache.set(key, { data, bytes, expires: this.now() + this.ttl }); this.cacheBytes += bytes;
    while (this.cache.size > this.maxEntries || this.cacheBytes > this.maxBytes) this.deleteCached(this.cache.keys().next().value!);
  }
}
