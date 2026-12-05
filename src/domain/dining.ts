import type { DatabaseSync } from "node:sqlite";
import { addDays, isValidIsoDate, isValidTime } from "../clock.ts";
import { inTransaction } from "../db/database.ts";
import { type Row, numberField, textField } from "../db/rows.ts";
import type { ClubCalendar } from "./club-calendar.ts";
import type { DiningPolicy } from "./club-policy.ts";
import { DomainError } from "./domain-error.ts";

export interface Reservation {
  id: number;
  memberId: number;
  date: string;
  time: string;
  partySize: number;
  status: "confirmed" | "cancelled";
}

export interface ReservationRequest {
  date: string;
  time: string;
  partySize: number;
}

export class DiningService {
  readonly #db: DatabaseSync;
  readonly #calendar: ClubCalendar;
  readonly #policy: DiningPolicy;

  constructor(db: DatabaseSync, calendar: ClubCalendar, policy: DiningPolicy) {
    this.#db = db;
    this.#calendar = calendar;
    this.#policy = policy;
  }

  makeReservation(memberId: number, request: ReservationRequest): Reservation {
    this.#assertBookable(request);
    return inTransaction(this.#db, () => {
      const existing = this.#db
        .prepare("SELECT id FROM reservations WHERE member_id = ? AND date = ? AND time = ? AND status = 'confirmed'")
        .get(memberId, request.date, request.time);
      if (existing) {
        throw new DomainError("DUPLICATE_BOOKING", "You already have a table booked at that time.", {
          reservationId: numberField(existing, "id"),
        });
      }
      if (this.seatsLeft(request.date, request.time) < request.partySize) {
        throw new DomainError("SLOT_FULL", `The dining room is full at ${request.time} on ${request.date}.`, {
          alternatives: this.#alternativeSlots(request),
        });
      }
      const inserted = this.#db
        .prepare(
          "INSERT INTO reservations (member_id, date, time, party_size, status, created_at) VALUES (?, ?, ?, ?, 'confirmed', ?) RETURNING *",
        )
        .get(memberId, request.date, request.time, request.partySize, this.#calendar.instant().toISOString());
      if (!inserted) throw new Error("Insert returned no row");
      return toReservation(inserted);
    });
  }

  cancelReservation(memberId: number, reservationId: number): Reservation {
    return inTransaction(this.#db, () => {
      const row = this.#db
        .prepare("SELECT * FROM reservations WHERE id = ? AND member_id = ?")
        .get(reservationId, memberId);
      if (!row) throw new DomainError("NOT_FOUND", `No reservation #${reservationId} on your account.`);
      const reservation = toReservation(row);
      if (reservation.status === "cancelled") {
        throw new DomainError("ALREADY_CANCELLED", `Reservation #${reservationId} is already cancelled.`);
      }
      if (`${reservation.date}T${reservation.time}` <= this.#calendar.nowStamp()) {
        throw new DomainError("IN_THE_PAST", `Reservation #${reservationId} has already started.`);
      }
      this.#db.prepare("UPDATE reservations SET status = 'cancelled' WHERE id = ?").run(reservationId);
      return { ...reservation, status: "cancelled" };
    });
  }

  upcomingReservations(memberId: number): Reservation[] {
    const now = this.#calendar.now();
    return this.#db
      .prepare(
        "SELECT * FROM reservations WHERE member_id = ? AND status = 'confirmed' AND (date > ? OR (date = ? AND time > ?)) ORDER BY date, time",
      )
      .all(memberId, now.date, now.date, now.time)
      .map(toReservation);
  }

  seatsLeft(date: string, time: string): number {
    const row = this.#db
      .prepare(
        "SELECT COALESCE(SUM(party_size), 0) AS booked FROM reservations WHERE date = ? AND time = ? AND status = 'confirmed'",
      )
      .get(date, time);
    return this.#policy.seatsPerSlot - (row ? numberField(row, "booked") : 0);
  }

  #assertBookable(request: ReservationRequest): void {
    if (!isValidIsoDate(request.date) || !isValidTime(request.time)) {
      throw new DomainError("INVALID_INPUT", "Date must be YYYY-MM-DD and time HH:MM.");
    }
    if (!Number.isInteger(request.partySize) || request.partySize < 1 || request.partySize > this.#policy.maxPartySize) {
      throw new DomainError(
        "PARTY_SIZE",
        `Party size must be between 1 and ${this.#policy.maxPartySize}. For larger groups, ask about a private room.`,
      );
    }
    if (!this.#policy.slotTimes.includes(request.time)) {
      throw new DomainError("NOT_A_SLOT", `We seat every half hour from ${this.#firstSlot()} to ${this.#lastSlot()}.`, {
        slots: this.#policy.slotTimes,
      });
    }
    const now = this.#calendar.now();
    if (`${request.date}T${request.time}` <= `${now.date}T${now.time}`) {
      throw new DomainError("IN_THE_PAST", "That time has already passed.");
    }
    if (request.date > addDays(now.date, this.#policy.bookingWindowDays)) {
      throw new DomainError("TOO_FAR_AHEAD", `Bookings open ${this.#policy.bookingWindowDays} days ahead.`);
    }
  }

  #alternativeSlots(request: ReservationRequest): string[] {
    const nowStamp = this.#calendar.nowStamp();
    const requestedIndex = this.#policy.slotTimes.indexOf(request.time);
    return this.#policy.slotTimes
      .map((time, index) => ({ time, distance: Math.abs(index - requestedIndex) }))
      .filter(({ time }) => time !== request.time && `${request.date}T${time}` > nowStamp)
      .filter(({ time }) => this.seatsLeft(request.date, time) >= request.partySize)
      .sort((a, b) => a.distance - b.distance || a.time.localeCompare(b.time))
      .slice(0, 3)
      .map(({ time }) => time)
      .sort();
  }

  #firstSlot(): string {
    return this.#policy.slotTimes[0] ?? "";
  }

  #lastSlot(): string {
    return this.#policy.slotTimes.at(-1) ?? "";
  }
}

function toReservation(row: Row): Reservation {
  const status = textField(row, "status");
  if (status !== "confirmed" && status !== "cancelled") throw new Error(`Unknown reservation status ${status}`);
  return {
    id: numberField(row, "id"),
    memberId: numberField(row, "member_id"),
    date: textField(row, "date"),
    time: textField(row, "time"),
    partySize: numberField(row, "party_size"),
    status,
  };
}
