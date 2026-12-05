import twilio from "twilio";
import type { SmsSender } from "./sms-sender.ts";

export type TwilioSenderIdentity = { from: string } | { messagingServiceSid: string };

export class TwilioSmsSender implements SmsSender {
  readonly #client: twilio.Twilio;
  readonly #identity: TwilioSenderIdentity;

  constructor(accountSid: string, authToken: string, identity: TwilioSenderIdentity) {
    this.#client = twilio(accountSid, authToken, { autoRetry: false });
    this.#identity = identity;
  }

  async send(to: string, body: string): Promise<void> {
    await this.#client.messages.create({ to, body, ...this.#identity });
  }
}
