import type { Planner } from "./agent/planner.ts";
import { HELP_REPLY } from "./agent/rule-based-planner.ts";
import type { MemberDirectory } from "./domain/members.ts";

export const NOT_A_MEMBER_REPLY =
  "This number is not on the member list. Please text from the number on your membership, or call the front desk.";

export const MAX_SMS_REPLY_LENGTH = 1600;

export interface Responder {
  respond(from: string, body: string): Promise<string>;
}

export class Concierge implements Responder {
  readonly #members: MemberDirectory;
  readonly #planner: Planner;

  constructor(members: MemberDirectory, planner: Planner) {
    this.#members = members;
    this.#planner = planner;
  }

  async respond(from: string, body: string): Promise<string> {
    const member = this.#members.findByPhone(from);
    if (!member) return NOT_A_MEMBER_REPLY;
    const text = body.trim();
    if (text === "") return HELP_REPLY;
    const reply = await this.#planner.reply({ member, text });
    return reply.length > MAX_SMS_REPLY_LENGTH ? `${reply.slice(0, MAX_SMS_REPLY_LENGTH - 3)}...` : reply;
  }
}
