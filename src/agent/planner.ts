import type { Member } from "../domain/members.ts";

export interface PlannerTurn {
  member: Member;
  text: string;
}

export interface Planner {
  readonly name: string;
  reply(turn: PlannerTurn): Promise<string>;
}
