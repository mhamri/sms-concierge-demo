import { describe, expect, it } from "vitest";
import type { Responder } from "../src/concierge.ts";
import { openDatabase } from "../src/db/database.ts";
import {
  APOLOGY_REPLY,
  type Delivery,
  InboundPipeline,
  interruptedReply,
} from "../src/inbound/inbound-pipeline.ts";
import { type InboundMessage, InboundStore } from "../src/inbound/inbound-store.ts";
import { silentLogger } from "../src/logger.ts";
import { KeyedSerialQueue } from "../src/queue/keyed-serial-queue.ts";
import { createTestClock, deferred } from "./support/fixtures.ts";

const ALEX = "+15550100001";
const PRIYA = "+15550100002";

class RecordingDelivery implements Delivery {
  readonly delivered: { to: string; reply: string }[] = [];
  failNext = 0;

  async deliver(message: InboundMessage, reply: string): Promise<void> {
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error("provider down");
    }
    this.delivered.push({ to: message.from, reply });
  }
}

function setup(responder: Responder) {
  const db = openDatabase(":memory:");
  const store = new InboundStore(db, createTestClock().clock);
  const sms = new RecordingDelivery();
  const web = new RecordingDelivery();
  const build = () =>
    new InboundPipeline({ store, queue: new KeyedSerialQueue(), responder, deliveries: { sms, web }, logger: silentLogger });
  return { db, store, sms, web, pipeline: build(), restart: build };
}

const sms = (id: string, from: string, body: string): InboundMessage => ({ id, channel: "sms", from, body });

describe("InboundPipeline", () => {
  it("processes a duplicate MessageSid once and reports the stored state for the retry", async () => {
    let calls = 0;
    const { pipeline, sms: delivery } = setup({
      respond: async (_from, body) => {
        calls++;
        return `echo ${body}`;
      },
    });

    const first = pipeline.receive(sms("SM1", ALEX, "table for 2"));
    const concurrentRetry = pipeline.receive(sms("SM1", ALEX, "table for 2"));
    if (first.duplicate) throw new Error("first delivery must not be a duplicate");
    await first.completion;
    const lateRetry = pipeline.receive(sms("SM1", ALEX, "table for 2"));

    expect(calls).toBe(1);
    expect(delivery.delivered).toEqual([{ to: ALEX, reply: "echo table for 2" }]);
    expect(concurrentRetry).toMatchObject({ duplicate: true, existing: { status: "received" } });
    expect(lateRetry).toMatchObject({ duplicate: true, existing: { status: "delivered", reply: "echo table for 2" } });
  });

  it("processes one number's messages in arrival order while other numbers run concurrently", async () => {
    const log: string[] = [];
    const gates = new Map([
      ["A1", deferred()],
      ["A2", deferred()],
      ["B1", deferred()],
    ]);
    const { pipeline, sms: delivery } = setup({
      respond: async (from, body) => {
        log.push(`start ${body}`);
        await gates.get(body)?.promise;
        log.push(`end ${body}`);
        return `${from} ${body}`;
      },
    });

    const results = [
      pipeline.receive(sms("SM-A1", ALEX, "A1")),
      pipeline.receive(sms("SM-B1", PRIYA, "B1")),
      pipeline.receive(sms("SM-A2", ALEX, "A2")),
      pipeline.receive(sms("SM-A3", ALEX, "A3")),
    ];
    await new Promise((resolve) => setImmediate(resolve));
    expect(log).toEqual(["start A1", "start B1"]);

    gates.get("B1")?.resolve();
    gates.get("A2")?.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    expect(log).toEqual(["start A1", "start B1", "end B1"]);

    gates.get("A1")?.resolve();
    await Promise.all(results.map((result) => (result.duplicate ? undefined : result.completion)));

    expect(log).toEqual(["start A1", "start B1", "end B1", "end A1", "start A2", "end A2", "start A3", "end A3"]);
    expect(delivery.delivered.filter((d) => d.to === ALEX).map((d) => d.reply)).toEqual([
      `${ALEX} A1`,
      `${ALEX} A2`,
      `${ALEX} A3`,
    ]);
  });

  it("sends an apology and records the failure when the responder throws", async () => {
    const { pipeline, store, sms: delivery } = setup({
      respond: async () => {
        throw new Error("model unavailable");
      },
    });

    const result = pipeline.receive(sms("SM1", ALEX, "hi"));
    if (result.duplicate) throw new Error("unexpected duplicate");

    expect(await result.completion).toEqual({ status: "failed", reply: APOLOGY_REPLY, error: "model unavailable" });
    expect(delivery.delivered).toEqual([{ to: ALEX, reply: APOLOGY_REPLY }]);
    expect(store.find("SM1")).toMatchObject({ status: "failed", error: "model unavailable" });
  });

  it("records a delivery failure and keeps the reply for inspection", async () => {
    const { pipeline, store, sms: delivery } = setup({ respond: async () => "Booked." });
    delivery.failNext = 1;

    const result = pipeline.receive(sms("SM1", ALEX, "hi"));
    if (result.duplicate) throw new Error("unexpected duplicate");

    expect(await result.completion).toMatchObject({ status: "failed", error: "delivery failed: provider down" });
    expect(store.find("SM1")).toMatchObject({ status: "failed", reply: "Booked." });
  });

  it("recovers after a restart without repeating side effects", async () => {
    let calls = 0;
    const { store, sms: delivery, restart } = setup({
      respond: async (_from, body) => {
        calls++;
        return `done ${body}`;
      },
    });
    store.claim(sms("SM-received", ALEX, "never started"));
    store.claim(sms("SM-processing", ALEX, "table for 2 friday 8pm"));
    store.markProcessing("SM-processing");
    store.claim(sms("SM-answered", PRIYA, "my bookings"));
    store.markProcessing("SM-answered");
    store.markAnswered("SM-answered", "You have nothing booked yet.");
    store.claim({ id: "web_abc12345", channel: "web", from: ALEX, body: "hello" });

    const pipeline = restart();
    const report = pipeline.recover();
    await pipeline.drain();

    expect(report).toEqual({ resumed: 1, redelivered: 1, interrupted: 1, abandoned: 1 });
    expect(calls).toBe(1);
    expect(delivery.delivered).toEqual(
      expect.arrayContaining([
        { to: ALEX, reply: "done never started" },
        { to: ALEX, reply: interruptedReply("table for 2 friday 8pm") },
        { to: PRIYA, reply: "You have nothing booked yet." },
      ]),
    );
    expect(store.find("SM-processing")).toMatchObject({ status: "failed" });
    expect(store.find("SM-received")).toMatchObject({ status: "delivered" });
    expect(store.find("SM-answered")).toMatchObject({ status: "delivered" });
    expect(store.find("web_abc12345")).toMatchObject({ status: "failed" });
    expect(store.unfinished()).toEqual([]);
  });
});
