import type Anthropic from "@anthropic-ai/sdk";
import { formatClubTime } from "../clock.ts";
import type { ClubCalendar } from "../domain/club-calendar.ts";
import type { ClubTools } from "../tools/club-tools.ts";
import { toolDefinitions } from "../tools/tool-definitions.ts";
import type { ConversationStore } from "./conversation-store.ts";
import type { LlmClient } from "./llm-client.ts";
import type { Planner, PlannerTurn } from "./planner.ts";

type MessageParam = Anthropic.Beta.BetaMessageParam;
type ToolResult = Anthropic.Beta.BetaToolResultBlockParam;

export const SYSTEM_PROMPT = `You are the text-message concierge of a private members club. Members text you to book dining tables, cancel bookings, RSVP to club events and add guests to their guest lists.

Each member message starts with a line in square brackets that gives the member's name and the current club date and time. Use that line to resolve relative dates such as "Friday" or "tonight". Never ask the member for their name or number.

Use the tools for every booking, cancellation, RSVP and guest change. Never claim a change happened unless a tool result confirms it. When a tool returns an error, tell the member what went wrong in plain words and offer the alternatives the result lists. If a request is missing something you need, such as the party size, ask one short question.

Replies go out as SMS: plain text, no markdown, at most three short sentences. Confirm bookings with the reservation number, date, time and party size.`;

export const MAX_TOOL_ROUNDS = 6;

export const REFUSAL_REPLY = "Sorry, I can't help with that by text. Please call the front desk.";
export const INCOMPLETE_REPLY = "Sorry, I couldn't finish that request. Please try again or call the front desk.";

export interface ClaudePlannerOptions {
  model: string;
  maxTokens: number;
}

export class ClaudePlanner implements Planner {
  readonly name = "claude";
  readonly #llm: LlmClient;
  readonly #tools: ClubTools;
  readonly #conversations: ConversationStore;
  readonly #calendar: ClubCalendar;
  readonly #options: ClaudePlannerOptions;

  constructor(
    llm: LlmClient,
    tools: ClubTools,
    conversations: ConversationStore,
    calendar: ClubCalendar,
    options: ClaudePlannerOptions,
  ) {
    this.#llm = llm;
    this.#tools = tools;
    this.#conversations = conversations;
    this.#calendar = calendar;
    this.#options = options;
  }

  async reply(turn: PlannerTurn): Promise<string> {
    const session = this.#conversations.openSession(turn.member.id);
    const contextLine = `[Member: ${turn.member.name}. Club time: ${formatClubTime(this.#calendar.now())}.]`;
    const turnMessages: MessageParam[] = [{ role: "user", content: `${contextLine}\n${turn.text}` }];

    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const response = await this.#llm.createMessage({
        model: this.#options.model,
        max_tokens: this.#options.maxTokens,
        system: SYSTEM_PROMPT,
        tools: toolDefinitions,
        messages: [...session.messages, ...turnMessages],
        output_config: { effort: "low" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
      turnMessages.push({ role: "assistant", content: response.content });

      switch (response.stop_reason) {
        case "tool_use":
          turnMessages.push({ role: "user", content: this.#runTools(turn, response.content) });
          continue;
        case "pause_turn":
          continue;
        case "end_turn":
        case "stop_sequence": {
          this.#conversations.append(session.id, turnMessages);
          return replyText(response.content) || INCOMPLETE_REPLY;
        }
        case "refusal":
          return REFUSAL_REPLY;
        default:
          return INCOMPLETE_REPLY;
      }
    }
    return INCOMPLETE_REPLY;
  }

  #runTools(turn: PlannerTurn, content: Anthropic.Beta.BetaContentBlock[]): ToolResult[] {
    return content
      .filter((block): block is Anthropic.Beta.BetaToolUseBlock => block.type === "tool_use")
      .map((block) => {
        const outcome = this.#tools.execute(turn.member, block.name, block.input);
        return {
          type: "tool_result",
          tool_use_id: block.id,
          content: JSON.stringify(outcome.ok ? outcome.result : outcome.error),
          is_error: !outcome.ok,
        };
      });
  }
}

function replyText(content: Anthropic.Beta.BetaContentBlock[]): string {
  return content
    .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === "text")
    .map((block) => block.text.trim())
    .filter(Boolean)
    .join("\n");
}
