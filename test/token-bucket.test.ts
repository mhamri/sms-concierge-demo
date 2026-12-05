import { describe, expect, it } from "vitest";
import { TokenBucket } from "../src/outbound/token-bucket.ts";
import { FakeTime } from "./support/fake-time.ts";

describe("TokenBucket", () => {
  it("lets a burst through, then spaces the rest at the refill rate", async () => {
    const time = new FakeTime();
    const bucket = new TokenBucket({ capacity: 2, refillPerSecond: 1, now: time.now, sleep: time.sleep });
    const grantedAt: number[] = [];

    await Promise.all(
      Array.from({ length: 5 }, () => bucket.acquire().then(() => grantedAt.push(time.elapsed))),
    );

    expect(grantedAt).toEqual([0, 0, 1000, 2000, 3000]);
  });

  it("refills while idle, up to capacity only", async () => {
    const time = new FakeTime();
    const bucket = new TokenBucket({ capacity: 3, refillPerSecond: 10, now: time.now, sleep: time.sleep });
    for (let i = 0; i < 3; i++) await bucket.acquire();

    await time.sleep(60_000);
    time.sleeps.length = 0;
    for (let i = 0; i < 4; i++) await bucket.acquire();

    expect(time.sleeps).toEqual([100]);
  });

  it("rejects settings that would never grant a token", () => {
    const time = new FakeTime();
    expect(() => new TokenBucket({ capacity: 0, refillPerSecond: 1, now: time.now, sleep: time.sleep })).toThrow();
    expect(() => new TokenBucket({ capacity: 1, refillPerSecond: 0, now: time.now, sleep: time.sleep })).toThrow();
  });
});
