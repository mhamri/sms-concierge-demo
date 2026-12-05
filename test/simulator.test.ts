import { afterEach, describe, expect, it } from "vitest";
import { parseChatRequest } from "../src/simulator/simulator-routes.ts";
import { HttpError } from "../src/http/http-io.ts";
import { alex } from "./support/fixtures.ts";
import { type RunningApp, startTestApp } from "./support/test-app.ts";

function chat(baseUrl: string, payload: unknown): Promise<Response> {
  return fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

describe("web chat simulator", () => {
  let running: RunningApp | undefined;

  afterEach(async () => {
    await running?.stop();
    running = undefined;
  });

  it("serves the page and its assets", async () => {
    running = await startTestApp();

    const page = await fetch(`${running.baseUrl}/`);
    const script = await fetch(`${running.baseUrl}/simulator.js`);

    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Club concierge");
    expect(script.headers.get("content-type")).toContain("text/javascript");
    expect((await fetch(`${running.baseUrl}/missing`)).status).toBe(404);
  });

  it("lists members and the active planner", async () => {
    running = await startTestApp();

    const body = await (await fetch(`${running.baseUrl}/api/members`)).json();

    expect(body).toEqual({
      planner: "rules",
      members: [
        { name: "Alex Morgan", phone: "+15550100001" },
        { name: "Priya Shah", phone: "+15550100002" },
        { name: "Jordan Reyes", phone: "+15550100003" },
      ],
    });
  });

  it("books a table through the fallback planner and dedupes a resent message id", async () => {
    running = await startTestApp();
    const payload = { from: alex.phone, text: "table for 4 Friday 8pm", messageId: "client-0001" };

    const first = await chat(running.baseUrl, payload);
    const resent = await chat(running.baseUrl, payload);

    expect(await first.json()).toEqual({
      messageId: "web_client-0001",
      duplicate: false,
      status: "delivered",
      reply: 'Booked: table for 4 on Friday 2026-12-11 at 20:00. Reservation #1. Reply "cancel #1" to cancel.',
    });
    expect(await resent.json()).toMatchObject({ duplicate: true, status: "delivered" });
    expect(running.app.db.prepare("SELECT COUNT(*) AS count FROM reservations").get()).toEqual({ count: 1 });
    expect(running.sender.sent).toEqual([]);
  });

  it("rejects malformed chat requests with 400", async () => {
    running = await startTestApp();

    const responses = await Promise.all([
      chat(running.baseUrl, { from: "555", text: "hi" }),
      chat(running.baseUrl, { from: alex.phone, text: "" }),
      chat(running.baseUrl, { from: alex.phone, text: "hi", messageId: "bad id!" }),
      fetch(`${running.baseUrl}/api/chat`, { method: "POST", body: "{not json" }),
    ]);

    expect(responses.map((response) => response.status)).toEqual([400, 400, 400, 400]);
    expect(await responses[0]?.json()).toEqual({ error: "from must be an E.164 phone number" });
  });

  it("is not served when disabled", async () => {
    running = await startTestApp({ config: { simulatorEnabled: false } });

    expect((await fetch(`${running.baseUrl}/`)).status).toBe(404);
    expect((await chat(running.baseUrl, { from: alex.phone, text: "hi" })).status).toBe(404);
  });
});

describe("parseChatRequest", () => {
  it("generates a prefixed message id when the client sends none", () => {
    expect(parseChatRequest(JSON.stringify({ from: alex.phone, text: "hi" })).messageId).toMatch(/^web_[0-9a-f-]{36}$/);
  });

  it("rejects text over 1000 characters", () => {
    expect(() => parseChatRequest(JSON.stringify({ from: alex.phone, text: "x".repeat(1001) }))).toThrow(HttpError);
  });
});
