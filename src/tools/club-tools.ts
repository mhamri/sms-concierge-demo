import type { DiningService, Reservation } from "../domain/dining.ts";
import { DomainError } from "../domain/domain-error.ts";
import type { ClubEvent, EventService, GuestListResult, MemberEventPlan, RsvpResult } from "../domain/events.ts";
import type { Member } from "../domain/members.ts";

export const TOOL_NAMES = [
  "make_reservation",
  "cancel_reservation",
  "add_guest",
  "rsvp_event",
  "list_events",
  "my_bookings",
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

export interface ToolError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export type ToolOutcome<T> = { ok: true; result: T } | { ok: false; error: ToolError };

export interface MyBookings {
  reservations: Reservation[];
  events: MemberEventPlan[];
}

type ToolInput = Record<string, unknown>;

export class ClubTools {
  readonly #dining: DiningService;
  readonly #events: EventService;

  constructor(dining: DiningService, events: EventService) {
    this.#dining = dining;
    this.#events = events;
  }

  makeReservation(member: Member, args: { date: string; time: string; partySize: number }): ToolOutcome<Reservation> {
    return guard(() => this.#dining.makeReservation(member.id, args));
  }

  cancelReservation(member: Member, args: { reservationId: number }): ToolOutcome<Reservation> {
    return guard(() => this.#dining.cancelReservation(member.id, args.reservationId));
  }

  addGuest(member: Member, args: { eventId: number; guestName: string }): ToolOutcome<GuestListResult> {
    return guard(() => this.#events.addGuest(member.id, args.eventId, args.guestName));
  }

  rsvpEvent(member: Member, args: { eventId: number; attending: boolean }): ToolOutcome<RsvpResult> {
    return guard(() => this.#events.rsvp(member.id, args.eventId, args.attending));
  }

  listEvents(): ToolOutcome<ClubEvent[]> {
    return guard(() => this.#events.listUpcoming());
  }

  myBookings(member: Member): ToolOutcome<MyBookings> {
    return guard(() => ({
      reservations: this.#dining.upcomingReservations(member.id),
      events: this.#events.memberPlans(member.id),
    }));
  }

  execute(member: Member, name: string, input: unknown): ToolOutcome<unknown> {
    if (!isToolName(name)) return invalid(`Unknown tool ${name}.`);
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      return invalid("Tool input must be an object.");
    }
    try {
      return this.#dispatch(member, name, input as ToolInput);
    } catch (error) {
      if (error instanceof InvalidToolInput) return invalid(error.message);
      throw error;
    }
  }

  #dispatch(member: Member, name: ToolName, input: ToolInput): ToolOutcome<unknown> {
    switch (name) {
      case "make_reservation":
        return this.makeReservation(member, {
          date: requireString(input, "date"),
          time: requireString(input, "time"),
          partySize: requireInteger(input, "party_size"),
        });
      case "cancel_reservation":
        return this.cancelReservation(member, { reservationId: requireInteger(input, "reservation_id") });
      case "add_guest":
        return this.addGuest(member, {
          eventId: requireInteger(input, "event_id"),
          guestName: requireString(input, "guest_name"),
        });
      case "rsvp_event":
        return this.rsvpEvent(member, { eventId: requireInteger(input, "event_id"), attending: requireAttending(input) });
      case "list_events":
        return this.listEvents();
      case "my_bookings":
        return this.myBookings(member);
    }
  }
}

class InvalidToolInput extends Error {}

function guard<T>(work: () => T): ToolOutcome<T> {
  try {
    return { ok: true, result: work() };
  } catch (error) {
    if (error instanceof DomainError) {
      return { ok: false, error: { code: error.code, message: error.message, details: error.details } };
    }
    throw error;
  }
}

function isToolName(name: string): name is ToolName {
  return (TOOL_NAMES as readonly string[]).includes(name);
}

function invalid(message: string): ToolOutcome<never> {
  return { ok: false, error: { code: "INVALID_INPUT", message } };
}

function requireString(input: ToolInput, field: string): string {
  const value = input[field];
  if (typeof value !== "string" || value.trim() === "") throw new InvalidToolInput(`${field} must be a non-empty string.`);
  return value.trim();
}

function requireInteger(input: ToolInput, field: string): number {
  const value = input[field];
  if (typeof value !== "number" || !Number.isInteger(value)) throw new InvalidToolInput(`${field} must be an integer.`);
  return value;
}

function requireAttending(input: ToolInput): boolean {
  const value = input["response"];
  if (value === "yes") return true;
  if (value === "no") return false;
  throw new InvalidToolInput('response must be "yes" or "no".');
}
