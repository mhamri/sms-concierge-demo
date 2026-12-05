import type Anthropic from "@anthropic-ai/sdk";
import type { DatabaseSync } from "node:sqlite";
import type { Clock } from "../clock.ts";
import { inTransaction } from "../db/database.ts";
import { numberField, textField } from "../db/rows.ts";

type MessageParam = Anthropic.Beta.BetaMessageParam;

export interface ConversationSession {
  id: number;
  messages: MessageParam[];
}

export interface SessionPolicy {
  idleMinutes: number;
  maxMessages: number;
}

export const defaultSessionPolicy: SessionPolicy = { idleMinutes: 360, maxMessages: 60 };

export class ConversationStore {
  readonly #db: DatabaseSync;
  readonly #clock: Clock;
  readonly #policy: SessionPolicy;

  constructor(db: DatabaseSync, clock: Clock, policy: SessionPolicy = defaultSessionPolicy) {
    this.#db = db;
    this.#clock = clock;
    this.#policy = policy;
  }

  openSession(memberId: number): ConversationSession {
    const latest = this.#db
      .prepare("SELECT id, last_active_at FROM conversation_sessions WHERE member_id = ? ORDER BY id DESC LIMIT 1")
      .get(memberId);
    if (latest) {
      const idleMs = this.#clock().getTime() - Date.parse(textField(latest, "last_active_at"));
      const messages = this.#messages(numberField(latest, "id"));
      if (idleMs < this.#policy.idleMinutes * 60_000 && messages.length < this.#policy.maxMessages) {
        return { id: numberField(latest, "id"), messages };
      }
    }
    const now = this.#clock().toISOString();
    const created = this.#db
      .prepare("INSERT INTO conversation_sessions (member_id, started_at, last_active_at) VALUES (?, ?, ?) RETURNING id")
      .get(memberId, now, now);
    if (!created) throw new Error("Insert returned no row");
    return { id: numberField(created, "id"), messages: [] };
  }

  append(sessionId: number, messages: MessageParam[]): void {
    inTransaction(this.#db, () => {
      const insert = this.#db.prepare(
        "INSERT INTO conversation_messages (session_id, role, message_json) VALUES (?, ?, ?)",
      );
      for (const message of messages) insert.run(sessionId, message.role, JSON.stringify(message));
      this.#db
        .prepare("UPDATE conversation_sessions SET last_active_at = ? WHERE id = ?")
        .run(this.#clock().toISOString(), sessionId);
    });
  }

  #messages(sessionId: number): MessageParam[] {
    return this.#db
      .prepare("SELECT role, message_json FROM conversation_messages WHERE session_id = ? ORDER BY id")
      .all(sessionId)
      .map((row) => {
        const message = JSON.parse(textField(row, "message_json")) as MessageParam;
        if (message.role !== textField(row, "role")) throw new Error("Stored message role does not match its column");
        return message;
      });
  }
}
