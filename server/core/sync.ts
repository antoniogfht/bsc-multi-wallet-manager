/** Synchronisation primitives: keyed lock, semaphore, rate limits. */

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Repeats `fn` without keeping the process alive. In a browser a timer is a plain number without `unref`. */
export function repeat(fn: () => void, ms: number): NodeJS.Timeout {
  const timer = setInterval(fn, ms);
  (timer as Partial<NodeJS.Timeout>).unref?.();
  return timer;
}

/** Runs tasks with the same key (for example the same wallet address) one after another to avoid nonce conflicts. */
export class KeyedMutex {
  readonly #tails = new Map<string, Promise<void>>();

  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.#tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const tail = previous.then(() => gate);
    this.#tails.set(key, tail);
    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (this.#tails.get(key) === tail) this.#tails.delete(key);
    }
  }
}

/** Runs `fn` over a list with a maximum number of parallel tasks. `fn` must handle its own errors. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i] as T, i);
    }
  });
  await Promise.all(workers);
  return results;
}

export interface QuotaWindow {
  limit: number;
  ms: number;
}

/** Several limits on top of each other, such as 20 calls/minute and 100 calls/hour. Only computes, never waits. */
export class WindowQuota {
  readonly #windows: readonly QuotaWindow[];
  #used: number[] = [];
  #blockedUntil = 0;

  constructor(windows: readonly QuotaWindow[]) {
    this.#windows = windows;
  }

  /** Milliseconds to wait before the next call. 0 = call now. */
  waitMs(now = performance.now()): number {
    let wait = Math.max(0, this.#blockedUntil - now);
    for (const { limit, ms } of this.#windows) {
      const recent = this.#used.filter((t) => now - t < ms);
      const blocking = recent[recent.length - limit];
      if (blocking !== undefined) wait = Math.max(wait, blocking + ms - now);
    }
    return Math.ceil(wait);
  }

  /** The provider says this minute's quota is used up: treat the one-minute window as full. */
  block(ms: number, now = performance.now()): void {
    this.#blockedUntil = Math.max(this.#blockedUntil, now + ms);
  }

  take(now = performance.now()): void {
    const longest = Math.max(0, ...this.#windows.map((w) => w.ms));
    this.#used = [...this.#used.filter((t) => now - t < longest), now];
  }
}

/** Token bucket: at most `rps` requests per second, the rest wait in line. */
export class RateLimiter {
  #nextSlot = 0;
  #rps: number;

  constructor(rps: number) {
    this.#rps = Math.max(1, rps);
  }

  setRate(rps: number): void {
    this.#rps = Math.max(1, rps);
  }

  async take(): Promise<void> {
    // Monotonic clock: not affected when Windows adjusts the system time.
    const now = performance.now();
    const interval = 1000 / this.#rps;
    const slot = Math.max(now, this.#nextSlot);
    this.#nextSlot = slot + interval;
    if (slot > now) await sleep(slot - now);
  }
}
