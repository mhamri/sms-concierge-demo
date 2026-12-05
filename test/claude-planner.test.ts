import type Anthropic from "@anthropic-ai/sdk";
import { beforeEach, describe, expect, it } from "vitest";
import {
  ClaudePlanner,
  INCOMPLETE_REPLY,
  MAX_TOOL_ROUNDS,
  REFUSAL_REPLY,
  SYSTEM_PROMPT,
} from "../src/agent/claude-planner.ts";
import { ConversationStore } from "../src/agent/conversation-store.ts";
import type { LlmRequest } from "../src/agent/llm-client.ts";
import { type ClubServices, ScriptedLlm, alex, createClubServices, text, toolUse } from "./support/fixtures.ts";

function toolResults(request: LlmRequest): Anthropic.Beta.BetaToolResultBlockParam[] {
  const content = request.messages.at(-1)?.content;
  if (!Array.isArray(content)) return [];
  return content.flatMap((block) => (block.type === "tool_result" ? [block] : []));
}

describe("ClaudePlanner", () => {
  let club: ClubServices;
  const plannerWith = (llm: ScriptedLlm) =>
    new ClaudePlanner(llm, club.tools, new ConversationStore(club.db, club.testClock.clock), club.calendar, {
      model: "claude-sonnet-5-5",
      maxTokens: 8000,
    });

  beforeEach(() => {
    club = createClubServices();
  });

  it("runs the tool loop: calls make_reservation, sends the result back and returns the final text", async () => {
    const llm = new ScriptedLlm([
      {
        stop_reason: "tool_use",
        content: [toolUse("call_1", "make_reservation", { date: "2026-12-11", time: "20:00", party_size: 4 })],
      },
      (request) => {
        const [result] = toolResults(request);
        expect(result).toMatchObject({ tool_use_id: "call_1", is_error: false });
        expect(JSON.parse(String(result?.content))).toMatchObject({ id: 1, partySize: 4, status: "confirmed" });
        return { stop_reason: "end_turn", content: [text("Booked: table for 4, Friday Dec 11 at 20:00. Reservation #1.")] };
      },
    ]);

    const reply = await plannerWith(llm).reply({ member: alex, text: "table for 4 Friday 8pm" });

    expect(reply).toBe("Booked: table for 4, Friday Dec 11 at 20:00. Reservation #1.");
    expect(club.dining.upcomingReservations(alex.id)).toHaveLength(1);
    const [first] = llm.requests;
    expect(first).toMatchObject({
      model: "claude-sonnet-5-5",
      system: SYSTEM_PROMPT,
      output_config: { effort: "low" },
      fallbacks: "default",
      betas: ["server-side-fallback-2026-07-01"],
    });
    expect(first?.tool_choice).toBeUndefined();
    expect(first?.tools?.map((tool) => ("name" in tool ? tool.name : ""))).toContain("make_reservation");
    expect(first?.messages).toEqual([
      { role: "user", content: "[Member: Alex Morgan. Club time: Monday 2026-12-07 10:00.]\ntable for 4 Friday 8pm" },
    ]);
  });

  it("returns domain errors to the model as is_error tool results", async () => {
    const llm = new ScriptedLlm([
      { stop_reason: "tool_use", content: [toolUse("call_1", "add_guest", { event_id: 1, guest_name: "Sam Lee" })] },
      (request) => {
        const [result] = toolResults(request);
        expect(result?.is_error).toBe(true);
        expect(JSON.parse(String(result?.content))).toMatchObject({ code: "NOT_ATTENDING" });
        return { stop_reason: "end_turn", content: [text("You need to RSVP to the wine tasting first.")] };
      },
    ]);

    expect(await plannerWith(llm).reply({ member: alex, text: "add Sam Lee to the wine tasting" })).toBe(
      "You need to RSVP to the wine tasting first.",
    );
  });

  it("answers every tool call of a parallel batch in one user message", async () => {
    const llm = new ScriptedLlm([
      {
        stop_reason: "tool_use",
        content: [text("Checking."), toolUse("a", "list_events", {}), toolUse("b", "my_bookings", {})],
      },
      (request) => {
        expect(toolResults(request).map((result) => result.tool_use_id)).toEqual(["a", "b"]);
        return { stop_reason: "end_turn", content: [text("Here is what's on.")] };
      },
    ]);

    expect(await plannerWith(llm).reply({ member: alex, text: "what's on and what do I have?" })).toBe("Here is what's on.");
  });

  it("keeps an append-only history per member and starts a new session after six idle hours", async () => {
    const llm = new ScriptedLlm([
      { stop_reason: "tool_use", content: [toolUse("call_1", "list_events", {})] },
      { stop_reason: "end_turn", content: [text("Three events coming up.")] },
      (request) => {
        expect(request.messages).toHaveLength(5);
        expect(request.messages.map((message) => message.role)).toEqual(["user", "assistant", "user", "assistant", "user"]);
        return { stop_reason: "end_turn", content: [text("Sure.")] };
      },
      (request) => {
        expect(request.messages).toHaveLength(1);
        return { stop_reason: "end_turn", content: [text("Fresh start.")] };
      },
    ]);
    const planner = plannerWith(llm);

    await planner.reply({ member: alex, text: "what's on?" });
    club.testClock.advanceMinutes(30);
    await planner.reply({ member: alex, text: "thanks" });
    club.testClock.advanceMinutes(6 * 60 + 1);
    expect(await planner.reply({ member: alex, text: "hi again" })).toBe("Fresh start.");
    expect(llm.remaining).toBe(0);
  });

  it("does not store a refused turn and replies with a safe message", async () => {
    const llm = new ScriptedLlm([
      { stop_reason: "refusal", content: [] },
      (request) => {
        expect(request.messages).toHaveLength(1);
        return { stop_reason: "end_turn", content: [text("Hello.")] };
      },
    ]);
    const planner = plannerWith(llm);

    expect(await planner.reply({ member: alex, text: "something odd" })).toBe(REFUSAL_REPLY);
    expect(await planner.reply({ member: alex, text: "hello" })).toBe("Hello.");
  });

  it("continues after pause_turn and reads text by block type, skipping thinking blocks", async () => {
    const llm = new ScriptedLlm([
      { stop_reason: "pause_turn", content: [] },
      {
        stop_reason: "end_turn",
        content: [{ type: "thinking", thinking: "", signature: "sig" }, text("Done.")],
      },
    ]);

    expect(await plannerWith(llm).reply({ member: alex, text: "hi" })).toBe("Done.");
  });

  it("stops a runaway tool loop", async () => {
    const steps = Array.from({ length: MAX_TOOL_ROUNDS + 1 }, (_, index) => ({
      stop_reason: "tool_use" as const,
      content: [toolUse(`call_${index}`, "list_events", {})],
    }));
    const llm = new ScriptedLlm(steps);

    expect(await plannerWith(llm).reply({ member: alex, text: "loop" })).toBe(INCOMPLETE_REPLY);
    expect(llm.requests).toHaveLength(MAX_TOOL_ROUNDS + 1);
  });

  it("treats a max_tokens stop as incomplete", async () => {
    const llm = new ScriptedLlm([{ stop_reason: "max_tokens", content: [text("Booked: tab")] }]);

    expect(await plannerWith(llm).reply({ member: alex, text: "table" })).toBe(INCOMPLETE_REPLY);
  });
});
