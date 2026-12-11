type Entry<T> = {
  readonly request: Promise<T>;
  readonly controller: AbortController;
  consumers: number;
  expiresAt?: number;
};

/** Share identical public reads without giving the first caller ownership of the request. */
export class PublicReadCache<T> {
  private readonly entries = new Map<string, Entry<T>>();

  constructor(private readonly ttlMs = 0, private readonly keep = (_value: T) => true,
    private readonly limit = 128) {}

  async get(key: string, load: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
    const now = Date.now();
    let entry = this.entries.get(key);
    if (entry === undefined || (entry.expiresAt ?? Infinity) <= now) {
      const controller = new AbortController();
      const request = Promise.resolve().then(() => load(controller.signal));
      const created: Entry<T> = { controller, request, consumers: 0 };
      entry = created;
      if (this.entries.size >= this.limit) {
        for (const [id, cached] of this.entries) {
          if (cached.expiresAt !== undefined) this.entries.delete(id);
          if (this.entries.size < this.limit) break;
        }
      }
      if (this.entries.size < this.limit || this.entries.has(key)) this.entries.set(key, created);
      const remove = () => { if (this.entries.get(key) === created) this.entries.delete(key); };
      void request.then((value) => {
        created.expiresAt = Date.now() + this.ttlMs;
        if (this.ttlMs === 0 || !this.keep(value)) remove();
      }, remove);
    }
    entry.consumers++;
    let abort: (() => void) | undefined;
    try {
      if (signal === undefined) return await entry.request;
      const cancelled = new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
      });
      return await Promise.race([entry.request, cancelled]);
    } finally {
      if (abort !== undefined) signal?.removeEventListener('abort', abort);
      entry.consumers--;
      if (signal?.aborted && entry.consumers === 0 && entry.expiresAt === undefined) {
        if (this.entries.get(key) === entry) this.entries.delete(key);
        entry.controller.abort();
      }
    }
  }
}
