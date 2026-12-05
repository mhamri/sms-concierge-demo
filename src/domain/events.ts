import type { DatabaseSync } from "node:sqlite";
import { inTransaction } from "../db/database.ts";
import { type Row, numberField, textField } from "../db/rows.ts";
import type { ClubCalendar } from "./club-calendar.ts";
import { DomainError } from "./domain-error.ts";

export interface ClubEvent {
  id: number;
  name: string;
  startsAt: string;
  capacity: number;
  guestLimit: number;
  attendees: number;
  placesLeft: number;
}

export interface RsvpResult {
  event: ClubEvent;
  attending: boolean;
  changed: boolean;
  removedGuests: string[];
}

export interface GuestListResult {
  event: ClubEvent;
  guests: string[];
}

export interface MemberEventPlan {
  event: ClubEvent;
  guests: string[];
}

export type EventSearchResult =
  | { kind: "match"; event: ClubEvent }
  | { kind: "ambiguous"; candidates: ClubEvent[] }
  | { kind: "none" };

const MIN_GUEST_NAME_LENGTH = 2;
const MAX_GUEST_NAME_LENGTH = 80;
const SEARCH_STOP_WORDS = new Set(["the", "a", "an", "to", "for", "my", "event", "party", "night", "on", "at", "of"]);

export class EventService {
  readonly #db: DatabaseSync;
  readonly #calendar: ClubCalendar;

  constructor(db: DatabaseSync, calendar: ClubCalendar) {
    this.#db = db;
    this.#calendar = calendar;
  }

  listUpcoming(): ClubEvent[] {
    return this.#db
      .prepare("SELECT * FROM events WHERE starts_at > ? ORDER BY starts_at")
      .all(this.#calendar.nowStamp())
      .map((row) => this.#toEvent(row));
  }

  search(query: string): EventSearchResult {
    const queryWords = searchWords(query);
    if (queryWords.length === 0) return { kind: "none" };
    const scored = this.listUpcoming()
      .map((event) => {
        const nameWords = new Set(searchWords(event.name));
        return { event, score: queryWords.filter((word) => nameWords.has(word)).length };
      })
      .filter(({ score }) => score > 0);
    const best = Math.max(0, ...scored.map(({ score }) => score));
    const top = scored.filter(({ score }) => score === best).map(({ event }) => event);
    if (top.length === 0) return { kind: "none" };
    if (top.length > 1) return { kind: "ambiguous", candidates: top };
    const [event] = top;
    return event ? { kind: "match", event } : { kind: "none" };
  }

  rsvp(memberId: number, eventId: number, attending: boolean): RsvpResult {
    return inTransaction(this.#db, () => {
      const event = this.#requireUpcoming(eventId);
      const wasAttending = this.#isAttending(eventId, memberId);
      if (attending === wasAttending) {
        return { event, attending, changed: false, removedGuests: [] };
      }
      if (attending && event.placesLeft < 1) {
        throw new DomainError("EVENT_FULL", `${event.name} is full.`);
      }
      const removedGuests = attending ? [] : this.#guestNames(eventId, memberId);
      if (!attending) {
        this.#db.prepare("DELETE FROM event_guests WHERE event_id = ? AND member_id = ?").run(eventId, memberId);
      }
      this.#db
        .prepare(
          `INSERT INTO event_rsvps (event_id, member_id, attending, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (event_id, member_id) DO UPDATE SET attending = excluded.attending, updated_at = excluded.updated_at`,
        )
        .run(eventId, memberId, attending ? 1 : 0, this.#calendar.instant().toISOString());
      return { event: this.#requireEvent(eventId), attending, changed: true, removedGuests };
    });
  }

  addGuest(memberId: number, eventId: number, rawGuestName: string): GuestListResult {
    const guestName = rawGuestName.trim().replace(/\s+/g, " ");
    if (guestName.length < MIN_GUEST_NAME_LENGTH || guestName.length > MAX_GUEST_NAME_LENGTH) {
      throw new DomainError("INVALID_INPUT", "Please give the guest's full name.");
    }
    return inTransaction(this.#db, () => {
      const event = this.#requireUpcoming(eventId);
      if (!this.#isAttending(eventId, memberId)) {
        throw new DomainError("NOT_ATTENDING", `RSVP yes to ${event.name} before adding guests.`);
      }
      const guests = this.#guestNames(eventId, memberId);
      if (guests.some((name) => name.toLowerCase() === guestName.toLowerCase())) {
        throw new DomainError("DUPLICATE_GUEST", `${guestName} is already on your list for ${event.name}.`);
      }
      if (guests.length >= event.guestLimit) {
        throw new DomainError("GUEST_LIMIT", `${event.name} allows ${event.guestLimit} guest(s) per member.`, {
          guests,
        });
      }
      if (event.placesLeft < 1) {
        throw new DomainError("EVENT_FULL", `${event.name} is full.`);
      }
      this.#db
        .prepare("INSERT INTO event_guests (event_id, member_id, guest_name) VALUES (?, ?, ?)")
        .run(eventId, memberId, guestName);
      return { event: this.#requireEvent(eventId), guests: [...guests, guestName] };
    });
  }

  memberPlans(memberId: number): MemberEventPlan[] {
    return this.#db
      .prepare(
        `SELECT e.* FROM events e JOIN event_rsvps r ON r.event_id = e.id
         WHERE r.member_id = ? AND r.attending = 1 AND e.starts_at > ? ORDER BY e.starts_at`,
      )
      .all(memberId, this.#calendar.nowStamp())
      .map((row) => {
        const event = this.#toEvent(row);
        return { event, guests: this.#guestNames(event.id, memberId) };
      });
  }

  #requireEvent(eventId: number): ClubEvent {
    const row = this.#db.prepare("SELECT * FROM events WHERE id = ?").get(eventId);
    if (!row) throw new DomainError("NOT_FOUND", `There is no event #${eventId}.`);
    return this.#toEvent(row);
  }

  #requireUpcoming(eventId: number): ClubEvent {
    const event = this.#requireEvent(eventId);
    if (event.startsAt <= this.#calendar.nowStamp()) {
      throw new DomainError("EVENT_PASSED", `${event.name} has already started.`);
    }
    return event;
  }

  #isAttending(eventId: number, memberId: number): boolean {
    const row = this.#db
      .prepare("SELECT attending FROM event_rsvps WHERE event_id = ? AND member_id = ?")
      .get(eventId, memberId);
    return row !== undefined && numberField(row, "attending") === 1;
  }

  #guestNames(eventId: number, memberId: number): string[] {
    return this.#db
      .prepare("SELECT guest_name FROM event_guests WHERE event_id = ? AND member_id = ? ORDER BY id")
      .all(eventId, memberId)
      .map((row) => textField(row, "guest_name"));
  }

  #toEvent(row: Row): ClubEvent {
    const id = numberField(row, "id");
    const capacity = numberField(row, "capacity");
    const counts = this.#db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM event_rsvps WHERE event_id = ? AND attending = 1) AS members,
           (SELECT COUNT(*) FROM event_guests WHERE event_id = ?) AS guests`,
      )
      .get(id, id);
    const attendees = counts ? numberField(counts, "members") + numberField(counts, "guests") : 0;
    return {
      id,
      name: textField(row, "name"),
      startsAt: textField(row, "starts_at"),
      capacity,
      guestLimit: numberField(row, "guest_limit"),
      attendees,
      placesLeft: Math.max(0, capacity - attendees),
    };
  }
}

function searchWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1 && !SEARCH_STOP_WORDS.has(word));
}
