import { describe, expect, it } from "vitest";
import { backoffDelay, retryWithBackoff } from "../src/outbound/retry.ts";
import { RateLimitedSmsSender, isRetryableSendError } from "../src/outbound/sms-sender.ts";
import { TokenBucket } from "../src/outbound/token-bucket.ts";
import { FakeTime } from "./support/fake-time.ts";
import { RecordingSmsSender } from "./support/fixtures.ts";

const rateLimited = Object.assign(new Error("Too Many Requests"), { status: 429 });
const serverError = Object.assign(new Error("Service Unavailable"), { status: 503 });
const badNumber = Object.assign(new Error("The 'To' number is not a valid phone number."), { status: 400, code: 21211 });
const connectionReset = Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });

describe("backoffDelay", () => {
  it("uses full jitter under an exponential ceiling capped at maxDelayMs", () => {
    const options = { baseDelayMs: 500, maxDelayMs: 4000, random: () => 0.5 };

    expect([1, 2, 3, 4, 5, 6].map((attempt) => backoffDelay(attempt, options))).toEqual([250, 500, 1000, 2000, 2000, 2000]);
    expect(backoffDelay(3, { ...options, random: () => 0 })).toBe(0);
    expect(backoffDelay(3, { ...options, random: () => 0.999 })).toBe(1998);
  });
});

describe("retryWithBackoff", () => {
  it("retries retryable failures with jittered delays, then returns the result", async () => {
    const time = new FakeTime();
    const failures = [rateLimited, serverError];
    const attempts: number[] = [];

    const result = await retryWithBackoff(
      async (attempt) => {
        attempts.push(attempt);
        const failure = failures.shift();
        if (failure) throw failure;
        return "sent";
      },
      { maxAttempts: 5, baseDelayMs: 100, maxDelayMs: 10_000, isRetryable: isRetryableSendError, sleep: time.sleep, random: () => 0.5 },
    );

    expect(result).toBe("sent");
    expect(attempts).toEqual([1, 2, 3]);
    expect(time.sleeps).toEqual([50, 100]);
  });

  it("does not retry a permanent failure", async () => {
    const time = new FakeTime();
    let calls = 0;

    await expect(
      retryWithBackoff(
        async () => {
          calls++;
          throw badNumber;
        },
        { maxAttempts: 5, baseDelayMs: 100, maxDelayMs: 1000, isRetryable: isRetryableSendError, sleep: time.sleep },
      ),
    ).rejects.toBe(badNumber);
    expect(calls).toBe(1);
    expect(time.sleeps).toEqual([]);
  });

  it("gives up after maxAttempts and throws the last error", async () => {
    const time = new FakeTime();
    let calls = 0;

    await expect(
      retryWithBackoff(
        async () => {
          calls++;
          throw connectionReset;
        },
        { maxAttempts: 3, baseDelayMs: 100, maxDelayMs: 1000, isRetryable: isRetryableSendError, sleep: time.sleep, random: () => 1 },
      ),
    ).rejects.toBe(connectionReset);
    expect(calls).toBe(3);
    expect(time.sleeps).toEqual([100, 200]);
  });
});

describe("isRetryableSendError", () => {
  it.each([
    [rateLimited, true],
    [serverError, true],
    [connectionReset, true],
    [badNumber, false],
    [new Error("plain"), false],
    ["string error", false],
  ])("%o -> %s", (error, expected) => {
    expect(isRetryableSendError(error)).toBe(expected);
  });
});

describe("RateLimitedSmsSender", () => {
  it("spaces a burst after downtime to the configured rate and charges retries against the same budget", async () => {
    const time = new FakeTime();
    const provider = new RecordingSmsSender([rateLimited]);
    const sender = new RateLimitedSmsSender(
      provider,
      new TokenBucket({ capacity: 1, refillPerSecond: 2, now: time.now, sleep: time.sleep }),
      { maxAttempts: 3, baseDelayMs: 1000, maxDelayMs: 1000, sleep: time.sleep, random: () => 0 },
    );

    await Promise.all(["+15550100001", "+15550100002", "+15550100003"].map((to) => sender.send(to, "hello")));

    expect(provider.sent.map((message) => message.to).sort()).toEqual(["+15550100001", "+15550100002", "+15550100003"]);
    expect(time.elapsed).toBe(1500);
  });
});
