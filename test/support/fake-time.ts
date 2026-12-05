import type { MonotonicNow, Sleep } from "../../src/outbound/timing.ts";

export class FakeTime {
  #now = 0;
  readonly sleeps: number[] = [];

  readonly now: MonotonicNow = () => this.#now;

  readonly sleep: Sleep = async (ms) => {
    this.sleeps.push(ms);
    this.#now += ms;
  };

  get elapsed(): number {
    return this.#now;
  }
}
