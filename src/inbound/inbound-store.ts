import type { DatabaseSync } from "node:sqlite";
import type { Clock } from "../clock.ts";
import { type Row, numberField, optionalTextField, textField } from "../db/rows.ts";

export type Channel = "sms" | "web";

export interface InboundMessage {
  id: string;
  channel: Channel;
  from: string;
  body: string;
}

export type InboundStatus = "received" | "processing" | "answered" | "delivered" | "failed";

export interface InboundRecord extends InboundMessage {
  seq: number;
  status: InboundStatus;
  reply: string | null;
  error: string | null;
}

export type ClaimResult = { claimed: true } | { claimed: false; existing: InboundRecord };

const STATUSES: readonly InboundStatus[] = ["received", "processing", "answered", "delivered", "failed"];

export class InboundStore {
  readonly #db: DatabaseSync;
  readonly #clock: Clock;

  constructor(db: DatabaseSync, clock: Clock) {
    this.#db = db;
    this.#clock = clock;
  }

  claim(message: InboundMessage): ClaimResult {
    const now = this.#clock().toISOString();
    const inserted = this.#db
      .prepare(
        `INSERT INTO inbound_messages (message_id, channel, from_number, body, status, received_at, updated_at)
         VALUES (?, ?, ?, ?, 'received', ?, ?)
         ON CONFLICT (message_id) DO NOTHING RETURNING seq`,
      )
      .get(message.id, message.channel, message.from, message.body, now, now);
    if (inserted) return { claimed: true };
    const existing = this.find(message.id);
    if (!existing) throw new Error(`Message ${message.id} conflicted but was not found`);
    return { claimed: false, existing };
  }

  find(messageId: string): InboundRecord | undefined {
    const row = this.#db.prepare("SELECT * FROM inbound_messages WHERE message_id = ?").get(messageId);
    return row ? toRecord(row) : undefined;
  }

  unfinished(): InboundRecord[] {
    return this.#db
      .prepare("SELECT * FROM inbound_messages WHERE status IN ('received', 'processing', 'answered') ORDER BY seq")
      .all()
      .map(toRecord);
  }

  markProcessing(messageId: string): void {
    this.#update(messageId, "processing", {});
  }

  markAnswered(messageId: string, reply: string): void {
    this.#update(messageId, "answered", { reply });
  }

  markDelivered(messageId: string): void {
    this.#update(messageId, "delivered", {});
  }

  markFailed(messageId: string, error: string): void {
    this.#update(messageId, "failed", { error });
  }

  #update(messageId: string, status: InboundStatus, fields: { reply?: string; error?: string }): void {
    this.#db
      .prepare(
        "UPDATE inbound_messages SET status = ?, reply = COALESCE(?, reply), error = COALESCE(?, error), updated_at = ? WHERE message_id = ?",
      )
      .run(status, fields.reply ?? null, fields.error ?? null, this.#clock().toISOString(), messageId);
  }
}

function toRecord(row: Row): InboundRecord {
  const status = textField(row, "status");
  const channel = textField(row, "channel");
  if (!isStatus(status)) throw new Error(`Unknown inbound status ${status}`);
  if (channel !== "sms" && channel !== "web") throw new Error(`Unknown channel ${channel}`);
  return {
    seq: numberField(row, "seq"),
    id: textField(row, "message_id"),
    channel,
    from: textField(row, "from_number"),
    body: textField(row, "body"),
    status,
    reply: optionalTextField(row, "reply"),
    error: optionalTextField(row, "error"),
  };
}

function isStatus(value: string): value is InboundStatus {
  return (STATUSES as readonly string[]).includes(value);
}
