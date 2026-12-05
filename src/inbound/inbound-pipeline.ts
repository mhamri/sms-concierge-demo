import type { Responder } from "../concierge.ts";
import { type Logger, describeError } from "../logger.ts";
import type { KeyedSerialQueue } from "../queue/keyed-serial-queue.ts";
import type { Channel, InboundMessage, InboundRecord, InboundStore } from "./inbound-store.ts";

export interface Delivery {
  deliver(message: InboundMessage, reply: string): Promise<void>;
}

export type Outcome = { status: "delivered"; reply: string } | { status: "failed"; reply: string; error: string };

export type ReceiveResult =
  | { duplicate: false; completion: Promise<Outcome> }
  | { duplicate: true; existing: InboundRecord };

export interface RecoveryReport {
  resumed: number;
  redelivered: number;
  interrupted: number;
  abandoned: number;
}

export const APOLOGY_REPLY =
  "Sorry, something went wrong on our side. Please try again in a few minutes or call the front desk.";

export function interruptedReply(body: string): string {
  const preview = body.length > 60 ? `${body.slice(0, 57)}...` : body;
  return `Sorry, I lost track of your message "${preview}". Please check "my bookings" and send it again if needed.`;
}

export interface InboundPipelineDependencies {
  store: InboundStore;
  queue: KeyedSerialQueue;
  responder: Responder;
  deliveries: Record<Channel, Delivery>;
  logger: Logger;
}

export class InboundPipeline {
  readonly #deps: InboundPipelineDependencies;

  constructor(deps: InboundPipelineDependencies) {
    this.#deps = deps;
  }

  receive(message: InboundMessage): ReceiveResult {
    const claim = this.#deps.store.claim(message);
    if (!claim.claimed) {
      this.#deps.logger.info("inbound.duplicate", { messageId: message.id, status: claim.existing.status });
      return { duplicate: true, existing: claim.existing };
    }
    this.#deps.logger.info("inbound.accepted", { messageId: message.id, channel: message.channel });
    return { duplicate: false, completion: this.#enqueue(message, () => this.#process(message)) };
  }

  recover(): RecoveryReport {
    const report: RecoveryReport = { resumed: 0, redelivered: 0, interrupted: 0, abandoned: 0 };
    for (const record of this.#deps.store.unfinished()) {
      if (record.channel === "web") {
        this.#deps.store.markFailed(record.id, "abandoned: server restarted while the web client waited");
        report.abandoned++;
        continue;
      }
      if (record.status === "received") {
        void this.#enqueue(record, () => this.#process(record));
        report.resumed++;
      } else if (record.status === "answered" && record.reply !== null) {
        const reply = record.reply;
        void this.#enqueue(record, () => this.#deliver(record, reply));
        report.redelivered++;
      } else {
        this.#deps.store.markFailed(record.id, "interrupted: server stopped while processing; not re-run");
        void this.#enqueue(record, () => this.#notify(record, interruptedReply(record.body)));
        report.interrupted++;
      }
    }
    this.#deps.logger.info("inbound.recovered", { ...report });
    return report;
  }

  drain(): Promise<void> {
    return this.#deps.queue.drain();
  }

  #enqueue(message: InboundMessage, work: () => Promise<Outcome>): Promise<Outcome> {
    return this.#deps.queue.run(message.from, work).catch((error: unknown) => {
      const failure = describeError(error);
      this.#deps.logger.error("inbound.unexpected_failure", { messageId: message.id, error: failure });
      return { status: "failed", reply: APOLOGY_REPLY, error: failure };
    });
  }

  async #process(message: InboundMessage): Promise<Outcome> {
    this.#deps.store.markProcessing(message.id);
    let reply: string;
    let processingError: string | undefined;
    try {
      reply = await this.#deps.responder.respond(message.from, message.body);
    } catch (error) {
      processingError = describeError(error);
      this.#deps.logger.error("inbound.processing_failed", { messageId: message.id, error: processingError });
      reply = APOLOGY_REPLY;
    }
    this.#deps.store.markAnswered(message.id, reply);
    const outcome = await this.#deliver(message, reply);
    if (outcome.status === "delivered" && processingError !== undefined) {
      this.#deps.store.markFailed(message.id, processingError);
      return { status: "failed", reply, error: processingError };
    }
    return outcome;
  }

  async #deliver(message: InboundMessage, reply: string): Promise<Outcome> {
    try {
      await this.#deps.deliveries[message.channel].deliver(message, reply);
    } catch (error) {
      const failure = `delivery failed: ${describeError(error)}`;
      this.#deps.store.markFailed(message.id, failure);
      this.#deps.logger.error("outbound.delivery_failed", { messageId: message.id, error: failure });
      return { status: "failed", reply, error: failure };
    }
    this.#deps.store.markDelivered(message.id);
    this.#deps.logger.info("outbound.delivered", { messageId: message.id, channel: message.channel });
    return { status: "delivered", reply };
  }

  async #notify(message: InboundMessage, text: string): Promise<Outcome> {
    try {
      await this.#deps.deliveries[message.channel].deliver(message, text);
      return { status: "delivered", reply: text };
    } catch (error) {
      const failure = `notice delivery failed: ${describeError(error)}`;
      this.#deps.logger.error("outbound.delivery_failed", { messageId: message.id, error: failure });
      return { status: "failed", reply: text, error: failure };
    }
  }
}
