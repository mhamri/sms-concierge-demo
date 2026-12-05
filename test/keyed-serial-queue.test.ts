import { describe, expect, it } from "vitest";
import { KeyedSerialQueue } from "../src/queue/keyed-serial-queue.ts";
import { deferred } from "./support/fixtures.ts";

describe("KeyedSerialQueue", () => {
  it("runs tasks for one key strictly in submission order, even when earlier tasks are slower", async () => {
    const queue = new KeyedSerialQueue();
    const events: string[] = [];
    const delays = [30, 5, 15, 0];

    await Promise.all(
      delays.map((delay, index) =>
        queue.run("+15550100001", async () => {
          events.push(`start ${index}`);
          await new Promise((resolve) => setTimeout(resolve, delay));
          events.push(`end ${index}`);
        }),
      ),
    );

    expect(events).toEqual(["start 0", "end 0", "start 1", "end 1", "start 2", "end 2", "start 3", "end 3"]);
  });

  it("runs different keys concurrently", async () => {
    const queue = new KeyedSerialQueue();
    const blockA = deferred();
    const started: string[] = [];

    const a = queue.run("A", async () => {
      started.push("A");
      await blockA.promise;
    });
    const b = queue.run("B", async () => {
      started.push("B");
    });

    await b;
    expect(started).toEqual(["A", "B"]);
    blockA.resolve();
    await a;
  });

  it("keeps going after a task fails and passes the failure to that task's caller only", async () => {
    const queue = new KeyedSerialQueue();
    const failing = queue.run("A", async () => {
      throw new Error("boom");
    });
    const next = queue.run("A", async () => "next ran");

    await expect(failing).rejects.toThrow("boom");
    await expect(next).resolves.toBe("next ran");
  });

  it("forgets idle keys and drains in-flight work", async () => {
    const queue = new KeyedSerialQueue();
    const gate = deferred();
    let finished = false;
    void queue.run("A", async () => {
      await gate.promise;
      finished = true;
    });
    expect(queue.activeKeys).toBe(1);

    const drained = queue.drain();
    gate.resolve();
    await drained;

    expect(finished).toBe(true);
    expect(queue.activeKeys).toBe(0);
  });
});
