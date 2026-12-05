import { afterEach, describe, expect, it } from "vitest";
import { NOT_A_MEMBER_REPLY } from "../src/concierge.ts";
import { EMPTY_TWIML, TWILIO_WEBHOOK_PATH } from "../src/webhook/twilio-webhook.ts";
import { ScriptedLlm, alex, text, toolUse } from "./support/fixtures.ts";
import { type RunningApp, inboundSms, signedSmsRequest, startTestApp } from "./support/test-app.ts";

describe("Twilio SMS webhook, end to end with a scripted LLM", () => {
  let running: RunningApp | undefined;

  afterEach(async () => {
    await running?.stop();
    running = undefined;
  });

  function bookingScript(): ScriptedLlm {
    return new ScriptedLlm([
      {
        stop_reason: "tool_use",
        content: [toolUse("call_1", "make_reservation", { date: "2026-12-11", time: "20:00", party_size: 4 })],
      },
      { stop_reason: "end_turn", content: [text("Booked: table for 4 on Friday Dec 11 at 20:00, reservation #1.")] },
    ]);
  }

  it("acknowledges with empty TwiML, runs the agent and texts the reply through the REST sender", async () => {
    const llm = bookingScript();
    running = await startTestApp({ overrides: { llm } });

    const response = await fetch(
      `${running.baseUrl}${TWILIO_WEBHOOK_PATH}`,
      signedSmsRequest(inboundSms("SM0001", alex.phone, "table for 4 Friday 8pm")),
    );
    await running.app.pipeline.drain();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/xml");
    expect(await response.text()).toBe(EMPTY_TWIML);
    expect(running.sender.sent).toEqual([
      { to: alex.phone, body: "Booked: table for 4 on Friday Dec 11 at 20:00, reservation #1." },
    ]);
    const reservations = running.app.db.prepare("SELECT party_size, status FROM reservations").all();
    expect(reservations).toEqual([{ party_size: 4, status: "confirmed" }]);
  });

  it("does not run a Twilio retry of the same MessageSid twice", async () => {
    const llm = bookingScript();
    running = await startTestApp({ overrides: { llm } });
    const request = () =>
      fetch(`${running?.baseUrl}${TWILIO_WEBHOOK_PATH}`, signedSmsRequest(inboundSms("SM0002", alex.phone, "table for 4 Friday 8pm")));

    const statuses = await Promise.all([request(), request()]);
    await running.app.pipeline.drain();
    const lateRetry = await request();
    await running.app.pipeline.drain();

    expect([...statuses, lateRetry].map((response) => response.status)).toEqual([200, 200, 200]);
    expect(llm.requests).toHaveLength(2);
    expect(running.sender.sent).toHaveLength(1);
    expect(running.app.db.prepare("SELECT COUNT(*) AS count FROM reservations").get()).toEqual({ count: 1 });
  });

  it("rejects a request with a bad signature and processes nothing", async () => {
    const llm = new ScriptedLlm([]);
    running = await startTestApp({ overrides: { llm } });

    const forged = await fetch(
      `${running.baseUrl}${TWILIO_WEBHOOK_PATH}`,
      signedSmsRequest(inboundSms("SM0003", alex.phone, "cancel everything"), "wrong-token"),
    );
    const unsigned = await fetch(`${running.baseUrl}${TWILIO_WEBHOOK_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(inboundSms("SM0004", alex.phone, "hi")).toString(),
    });
    await running.app.pipeline.drain();

    expect(forged.status).toBe(403);
    expect(unsigned.status).toBe(403);
    expect(llm.requests).toHaveLength(0);
    expect(running.app.db.prepare("SELECT COUNT(*) AS count FROM inbound_messages").get()).toEqual({ count: 0 });
  });

  it("rejects a signed request without MessageSid and an oversized body", async () => {
    running = await startTestApp();

    const missingSid = await fetch(
      `${running.baseUrl}${TWILIO_WEBHOOK_PATH}`,
      signedSmsRequest({ From: alex.phone, Body: "hi" }),
    );
    const oversized = await fetch(`${running.baseUrl}${TWILIO_WEBHOOK_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: `Body=${"x".repeat(70 * 1024)}`,
    });

    expect(missingSid.status).toBe(400);
    expect(oversized.status).toBe(413);
  });

  it("answers a number that is not on the member list without calling the model", async () => {
    const llm = new ScriptedLlm([]);
    running = await startTestApp({ overrides: { llm } });

    await fetch(`${running.baseUrl}${TWILIO_WEBHOOK_PATH}`, signedSmsRequest(inboundSms("SM0005", "+15550199999", "table for 2")));
    await running.app.pipeline.drain();

    expect(llm.requests).toHaveLength(0);
    expect(running.sender.sent).toEqual([{ to: "+15550199999", body: NOT_A_MEMBER_REPLY }]);
  });

  it("retries a rate-limited send and still delivers once", async () => {
    running = await startTestApp();
    const rateLimited = Object.assign(new Error("Too Many Requests"), { status: 429 });
    const original = running.sender.send.bind(running.sender);
    let attempts = 0;
    running.sender.send = async (to, body) => {
      attempts++;
      if (attempts === 1) throw rateLimited;
      await original(to, body);
    };

    await fetch(`${running.baseUrl}${TWILIO_WEBHOOK_PATH}`, signedSmsRequest(inboundSms("SM0006", alex.phone, "my bookings")));
    await running.app.pipeline.drain();

    expect(attempts).toBe(2);
    expect(running.sender.sent).toEqual([{ to: alex.phone, body: "Winter gala." }]);
  });

  it("returns 503 when Twilio is not configured", async () => {
    running = await startTestApp({ config: { twilio: undefined } });

    const response = await fetch(`${running.baseUrl}${TWILIO_WEBHOOK_PATH}`, signedSmsRequest(inboundSms("SM0007", alex.phone, "hi")));

    expect(response.status).toBe(503);
  });
});
