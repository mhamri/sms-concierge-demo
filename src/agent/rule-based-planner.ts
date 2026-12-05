import { weekdayOf } from "../clock.ts";
import type { ClubCalendar } from "../domain/club-calendar.ts";
import type { ClubEvent, EventService } from "../domain/events.ts";
import type { Member } from "../domain/members.ts";
import type { ClubTools, ToolError } from "../tools/club-tools.ts";
import { parseReservation } from "./phrase-parsing.ts";
import type { Planner, PlannerTurn } from "./planner.ts";

export const HELP_REPLY =
  'I can book tables, cancel bookings, RSVP to events and manage guest lists. Try: "table for 4 Friday 8pm", "what\'s on", "RSVP yes to the wine tasting", "add Sam Lee to my guest list for the gala" or "my bookings".';

type EventLookup = { kind: "found"; event: ClubEvent } | { kind: "reply"; text: string };

export class RuleBasedPlanner implements Planner {
  readonly name = "rules";
  readonly #tools: ClubTools;
  readonly #events: EventService;
  readonly #calendar: ClubCalendar;

  constructor(tools: ClubTools, events: EventService, calendar: ClubCalendar) {
    this.#tools = tools;
    this.#events = events;
    this.#calendar = calendar;
  }

  async reply({ member, text }: PlannerTurn): Promise<string> {
    const message = text.trim();
    const lower = message.toLowerCase();

    if (/\bcancel\b/.test(lower)) return this.#cancel(member, lower);

    const guest = /\badd\s+(.+?)\s+to\s+(?:my\s+)?guest\s*list\s+(?:for|at|to)\s+(.+)$/i.exec(message);
    if (guest?.[1] && guest[2]) return this.#addGuest(member, guest[1], guest[2]);

    const rsvp = parseRsvp(message);
    if (rsvp) return this.#rsvp(member, rsvp.attending, rsvp.eventQuery);

    if (/\bmy\s+(bookings|reservations|plans|schedule)\b|\bwhat do i have\b/.test(lower)) return this.#myBookings(member);
    if (/\b(table|reservation|reserve|book|dinner)\b/.test(lower)) return this.#reserve(member, message);
    if (/\b(events?|what'?s on|whats on|happening)\b/.test(lower)) return this.#listEvents();
    return HELP_REPLY;
  }

  #reserve(member: Member, message: string): string {
    const parsed = parseReservation(message, this.#calendar.now());
    const missing = [
      parsed.partySize === undefined ? "how many people" : undefined,
      parsed.date === undefined ? "which day" : undefined,
      parsed.time === undefined ? "what time" : undefined,
    ].filter((item): item is string => item !== undefined);
    if (parsed.partySize === undefined || parsed.date === undefined || parsed.time === undefined) {
      return `Happy to book a table. Tell me ${joinWords(missing)}, for example "table for 4 Friday 8pm".`;
    }
    const outcome = this.#tools.makeReservation(member, {
      date: parsed.date,
      time: parsed.time,
      partySize: parsed.partySize,
    });
    if (!outcome.ok) return describeError(outcome.error);
    const reservation = outcome.result;
    return `Booked: table for ${reservation.partySize} on ${describeSlot(reservation)}. Reservation #${reservation.id}. Reply "cancel #${reservation.id}" to cancel.`;
  }

  #cancel(member: Member, lower: string): string {
    const explicitId = /#\s*(\d+)|\b(?:reservation|booking|table)\s+(?:number\s+|no\.?\s*)?(\d+)\b/.exec(lower);
    const id = explicitId ? Number(explicitId[1] ?? explicitId[2]) : undefined;
    if (id !== undefined) return this.#cancelById(member, id);

    const bookings = this.#tools.myBookings(member);
    if (!bookings.ok) return describeError(bookings.error);
    const reservations = bookings.result.reservations;
    const [only] = reservations;
    if (!only) return "You have no upcoming table reservations to cancel.";
    if (reservations.length > 1) {
      const list = reservations.map((r) => `#${r.id} ${describeSlot(r)}`).join("; ");
      return `Which one? ${list}. Reply "cancel #<number>".`;
    }
    return this.#cancelById(member, only.id);
  }

  #cancelById(member: Member, reservationId: number): string {
    const outcome = this.#tools.cancelReservation(member, { reservationId });
    if (!outcome.ok) return describeError(outcome.error);
    return `Cancelled reservation #${outcome.result.id} for ${describeSlot(outcome.result)}.`;
  }

  #addGuest(member: Member, guestName: string, eventQuery: string): string {
    const lookup = this.#findEvent(eventQuery);
    if (lookup.kind === "reply") return lookup.text;
    const outcome = this.#tools.addGuest(member, { eventId: lookup.event.id, guestName });
    if (!outcome.ok) return describeError(outcome.error);
    const { event, guests } = outcome.result;
    return `Added ${guests.at(-1)} to your guest list for ${event.name}. Your guests: ${guests.join(", ")} (${guests.length} of ${event.guestLimit}).`;
  }

  #rsvp(member: Member, attending: boolean, eventQuery: string): string {
    const lookup = this.#findEvent(eventQuery);
    if (lookup.kind === "reply") return lookup.text;
    const outcome = this.#tools.rsvpEvent(member, { eventId: lookup.event.id, attending });
    if (!outcome.ok) return describeError(outcome.error);
    const { event, changed, removedGuests } = outcome.result;
    if (attending) {
      return changed
        ? `You're on the list for ${event.name}, ${describeStart(event)}.`
        : `You're already on the list for ${event.name}.`;
    }
    const guestNote = removedGuests.length > 0 ? ` Your guests ${removedGuests.join(", ")} were removed too.` : "";
    return changed
      ? `Noted, you won't attend ${event.name}.${guestNote}`
      : `You're not on the list for ${event.name}, so nothing changed.`;
  }

  #listEvents(): string {
    const outcome = this.#tools.listEvents();
    if (!outcome.ok) return describeError(outcome.error);
    if (outcome.result.length === 0) return "There are no upcoming events right now.";
    const list = outcome.result
      .map((event) => `${event.name}, ${describeStart(event)} (${event.placesLeft} places left)`)
      .join("; ");
    return `Upcoming: ${list}. Reply "RSVP yes to <event>" to join.`;
  }

  #myBookings(member: Member): string {
    const outcome = this.#tools.myBookings(member);
    if (!outcome.ok) return describeError(outcome.error);
    const { reservations, events } = outcome.result;
    if (reservations.length === 0 && events.length === 0) return "You have nothing booked yet.";
    const tables = reservations.map((r) => `Table #${r.id} for ${r.partySize}, ${describeSlot(r)}`);
    const plans = events.map(({ event, guests }) =>
      guests.length > 0 ? `${event.name} with ${guests.join(", ")}` : event.name,
    );
    return [...tables, ...plans].join("; ") + ".";
  }

  #findEvent(query: string): EventLookup {
    const result = this.#events.search(query);
    if (result.kind === "match") return { kind: "found", event: result.event };
    if (result.kind === "ambiguous") {
      return { kind: "reply", text: `Which event do you mean: ${result.candidates.map((e) => e.name).join(" or ")}?` };
    }
    return { kind: "reply", text: `I couldn't find an upcoming event called "${query.trim()}". Text "what's on" for the list.` };
  }
}

function parseRsvp(message: string): { attending: boolean; eventQuery: string } | undefined {
  const explicit = /\brsvp\s+(yes|no)\b\s*(?:to|for)?\s*(.+)$/i.exec(message);
  if (explicit?.[1] && explicit[2]) return { attending: explicit[1].toLowerCase() === "yes", eventQuery: explicit[2] };
  const yes = /\b(?:count me in|i'?ll be at|i will attend|sign me up)\s*(?:for|at|to)?\s+(.+)$/i.exec(message);
  if (yes?.[1]) return { attending: true, eventQuery: yes[1] };
  const no = /\b(?:can'?t|cannot|won'?t)\s+(?:make|attend|come to)\s+(.+)$/i.exec(message);
  if (no?.[1]) return { attending: false, eventQuery: no[1] };
  return undefined;
}

function describeError(error: ToolError): string {
  const alternatives = error.details?.["alternatives"];
  if (Array.isArray(alternatives) && alternatives.length > 0) {
    return `${error.message} Open times that day: ${alternatives.join(", ")}.`;
  }
  return error.message;
}

function describeSlot(reservation: { date: string; time: string }): string {
  return `${weekdayOf(reservation.date)} ${reservation.date} at ${reservation.time}`;
}

function describeStart(event: ClubEvent): string {
  const [date = "", time = ""] = event.startsAt.split("T");
  return `${weekdayOf(date)} ${date} at ${time}`;
}

function joinWords(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}
