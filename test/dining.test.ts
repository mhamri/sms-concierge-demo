import { beforeEach, describe, expect, it } from "vitest";
import { DomainError } from "../src/domain/domain-error.ts";
import { type ClubServices, alex, createClubServices, jordan, priya } from "./support/fixtures.ts";

function expectDomainError(work: () => unknown, code: string): DomainError {
  try {
    work();
  } catch (error) {
    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).code).toBe(code);
    return error as DomainError;
  }
  throw new Error(`Expected DomainError ${code}`);
}

describe("DiningService", () => {
  let club: ClubServices;

  beforeEach(() => {
    club = createClubServices();
  });

  it("books a free slot and lists it as upcoming", () => {
    const reservation = club.dining.makeReservation(alex.id, { date: "2026-12-11", time: "20:00", partySize: 4 });

    expect(reservation).toMatchObject({ memberId: alex.id, date: "2026-12-11", time: "20:00", partySize: 4, status: "confirmed" });
    expect(club.dining.upcomingReservations(alex.id)).toEqual([reservation]);
    expect(club.dining.seatsLeft("2026-12-11", "20:00")).toBe(20);
  });

  it("rejects a slot that would exceed the seats per slot and suggests nearby open times", () => {
    club.dining.makeReservation(alex.id, { date: "2026-12-11", time: "20:00", partySize: 10 });
    club.dining.makeReservation(priya.id, { date: "2026-12-11", time: "20:00", partySize: 10 });
    club.dining.makeReservation(priya.id, { date: "2026-12-11", time: "20:30", partySize: 10 });
    club.dining.makeReservation(alex.id, { date: "2026-12-11", time: "20:30", partySize: 10 });

    const error = expectDomainError(
      () => club.dining.makeReservation(jordan.id, { date: "2026-12-11", time: "20:00", partySize: 6 }),
      "SLOT_FULL",
    );
    expect(error.details["alternatives"]).toEqual(["19:00", "19:30", "21:00"]);
  });

  it("allows filling a slot exactly to capacity", () => {
    club.dining.makeReservation(alex.id, { date: "2026-12-11", time: "19:00", partySize: 10 });
    club.dining.makeReservation(priya.id, { date: "2026-12-11", time: "19:00", partySize: 10 });
    club.dining.makeReservation(jordan.id, { date: "2026-12-11", time: "19:00", partySize: 4 });

    expect(club.dining.seatsLeft("2026-12-11", "19:00")).toBe(0);
  });

  it("rejects a second booking by the same member at the same time", () => {
    club.dining.makeReservation(alex.id, { date: "2026-12-11", time: "20:00", partySize: 2 });

    expectDomainError(
      () => club.dining.makeReservation(alex.id, { date: "2026-12-11", time: "20:00", partySize: 2 }),
      "DUPLICATE_BOOKING",
    );
  });

  it.each([
    [{ date: "2026-12-11", time: "20:15", partySize: 2 }, "NOT_A_SLOT"],
    [{ date: "2026-12-11", time: "16:30", partySize: 2 }, "NOT_A_SLOT"],
    [{ date: "2026-12-11", time: "20:00", partySize: 0 }, "PARTY_SIZE"],
    [{ date: "2026-12-11", time: "20:00", partySize: 11 }, "PARTY_SIZE"],
    [{ date: "2026-12-11", time: "20:00", partySize: 2.5 }, "PARTY_SIZE"],
    [{ date: "2026-12-06", time: "20:00", partySize: 2 }, "IN_THE_PAST"],
    [{ date: "2027-02-06", time: "20:00", partySize: 2 }, "TOO_FAR_AHEAD"],
    [{ date: "2026-02-30", time: "20:00", partySize: 2 }, "INVALID_INPUT"],
    [{ date: "2026-12-11", time: "8pm", partySize: 2 }, "INVALID_INPUT"],
  ])("rejects %o with %s", (request, code) => {
    expectDomainError(() => club.dining.makeReservation(alex.id, request), code);
  });

  it("accepts the last day of the booking window", () => {
    expect(club.dining.makeReservation(alex.id, { date: "2027-02-05", time: "17:00", partySize: 2 }).status).toBe("confirmed");
  });

  it("rejects a slot earlier today that has already passed", () => {
    club.testClock.set("2026-12-07T23:10:00.000Z");

    expectDomainError(() => club.dining.makeReservation(alex.id, { date: "2026-12-07", time: "18:00", partySize: 2 }), "IN_THE_PAST");
    expect(club.dining.makeReservation(alex.id, { date: "2026-12-07", time: "18:30", partySize: 2 }).time).toBe("18:30");
  });

  it("cancels a reservation and frees its seats", () => {
    const reservation = club.dining.makeReservation(alex.id, { date: "2026-12-11", time: "20:00", partySize: 6 });

    const cancelled = club.dining.cancelReservation(alex.id, reservation.id);

    expect(cancelled.status).toBe("cancelled");
    expect(club.dining.seatsLeft("2026-12-11", "20:00")).toBe(24);
    expect(club.dining.upcomingReservations(alex.id)).toEqual([]);
  });

  it("does not let a member cancel another member's reservation", () => {
    const reservation = club.dining.makeReservation(alex.id, { date: "2026-12-11", time: "20:00", partySize: 2 });

    expectDomainError(() => club.dining.cancelReservation(priya.id, reservation.id), "NOT_FOUND");
    expect(club.dining.upcomingReservations(alex.id)).toHaveLength(1);
  });

  it("rejects cancelling twice and cancelling after the start time", () => {
    const first = club.dining.makeReservation(alex.id, { date: "2026-12-08", time: "18:00", partySize: 2 });
    const second = club.dining.makeReservation(alex.id, { date: "2026-12-07", time: "19:00", partySize: 2 });
    club.dining.cancelReservation(alex.id, first.id);

    expectDomainError(() => club.dining.cancelReservation(alex.id, first.id), "ALREADY_CANCELLED");
    club.testClock.set("2026-12-08T00:30:00.000Z");
    expectDomainError(() => club.dining.cancelReservation(alex.id, second.id), "IN_THE_PAST");
  });
});
