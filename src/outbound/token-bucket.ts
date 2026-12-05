import type { MonotonicNow, Sleep } from "./timing.ts";

export interface TokenBucketOptions {
  capacity: number;
  refillPerSecond: number;
  now: MonotonicNow;
  sleep: Sleep;
}

export class TokenBucket {
  readonly #capacity: number;
  readonly #refillPerMs: number;
  readonly #now: MonotonicNow;
  readonly #sleep: Sleep;
  #tokens: number;
  #lastRefill: number;
  #queue: Promise<void> = Promise.resolve();

  constructor(options: TokenBucketOptions) {
    if (options.capacity < 1) throw new Error("capacity must be at least 1");
    if (options.refillPerSecond <= 0) throw new Error("refillPerSecond must be positive");
    this.#capacity = options.capacity;
    this.#refillPerMs = options.refillPerSecond / 1000;
    this.#now = options.now;
    this.#sleep = options.sleep;
    this.#tokens = options.capacity;
    this.#lastRefill = options.now();
  }

  acquire(): Promise<void> {
    const turn = this.#queue.then(() => this.#take());
    this.#queue = turn.catch(() => undefined);
    return turn;
  }

  async #take(): Promise<void> {
    this.#refill();
    if (this.#tokens < 1) {
      await this.#sleep(Math.ceil((1 - this.#tokens) / this.#refillPerMs));
      this.#refill();
    }
    this.#tokens -= 1;
  }

  #refill(): void {
    const now = this.#now();
    this.#tokens = Math.min(this.#capacity, this.#tokens + (now - this.#lastRefill) * this.#refillPerMs);
    this.#lastRefill = now;
  }
}
