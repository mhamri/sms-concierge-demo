import { beforeEach, describe, expect, it } from "vitest";
import { DomainError } from "../src/domain/domain-error.ts";
import {
  type ClubServices,
  JAZZ_NIGHT_ID,
  WINE_TASTING_ID,
  WINTER_GALA_ID,
  alex,
  createClubServices,
  jordan,
  priya,
} from "./support/fixtures.ts";

function expectCode(work: () => unknown, code: string): void {
  expect(work).toThrowError(DomainError);
  try {
    work();
  } catch (error) {
    expect((error as DomainError).code).toBe(code);
  }
}

describe("EventService", () => {
  let club: ClubServices;

  beforeEach(() => {
    club = createClubServices();
  });

  it("lists upcoming events with places left, counting members and guests", () => {
    club.events.addGuest(alex.id, WINTER_GALA_ID, "Sam Lee");

    const events = club.events.listUpcoming();

    expect(events.map((event) => event.name)).toEqual(["Wine tasting: Burgundy", "Winter gala", "Jazz night"]);
    expect(events[1]).toMatchObject({ attendees: 2, placesLeft: 118, guestLimit: 3, startsAt: "2026-12-17T19:30" });
  });

  it("hides events that have started", () => {
    club.testClock.set("2026-12-11T01:00:00.000Z");

    expect(club.events.listUpcoming().map((event) => event.id)).toEqual([WINTER_GALA_ID, JAZZ_NIGHT_ID]);
    expectCode(() => club.events.rsvp(alex.id, WINE_TASTING_ID, true), "EVENT_PASSED");
  });

  it("finds events by loose name", () => {
    expect(club.events.search("the gala")).toMatchObject({ kind: "match", event: { id: WINTER_GALA_ID } });
    expect(club.events.search("Wine Tasting")).toMatchObject({ kind: "match", event: { id: WINE_TASTING_ID } });
    expect(club.events.search("opera")).toEqual({ kind: "none" });
  });

  it("records an RSVP once and reports a repeat as unchanged", () => {
    const first = club.events.rsvp(priya.id, WINE_TASTING_ID, true);
    const repeat = club.events.rsvp(priya.id, WINE_TASTING_ID, true);

    expect(first).toMatchObject({ attending: true, changed: true });
    expect(repeat).toMatchObject({ attending: true, changed: false });
    expect(club.events.memberPlans(priya.id).map((plan) => plan.event.id)).toEqual([WINE_TASTING_ID]);
  });

  it("removes the member's guests when they RSVP no", () => {
    club.events.addGuest(alex.id, WINTER_GALA_ID, "Sam Lee");
    club.events.addGuest(alex.id, WINTER_GALA_ID, "Ana Ruiz");

    const result = club.events.rsvp(alex.id, WINTER_GALA_ID, false);

    expect(result.removedGuests).toEqual(["Sam Lee", "Ana Ruiz"]);
    expect(result.event.attendees).toBe(0);
    expect(club.events.memberPlans(alex.id)).toEqual([]);
  });

  it("rejects an RSVP when the event is full", () => {
    club.db.prepare("UPDATE events SET capacity = 2 WHERE id = ?").run(WINE_TASTING_ID);
    club.events.rsvp(alex.id, WINE_TASTING_ID, true);
    club.events.addGuest(alex.id, WINE_TASTING_ID, "Sam Lee");

    expectCode(() => club.events.rsvp(priya.id, WINE_TASTING_ID, true), "EVENT_FULL");
  });

  it("only lets attending members add guests", () => {
    expectCode(() => club.events.addGuest(priya.id, WINTER_GALA_ID, "Sam Lee"), "NOT_ATTENDING");
  });

  it("enforces the per-member guest limit and rejects duplicate names", () => {
    club.events.rsvp(jordan.id, WINE_TASTING_ID, true);
    const added = club.events.addGuest(jordan.id, WINE_TASTING_ID, "  Sam   Lee ");

    expect(added.guests).toEqual(["Sam Lee"]);
    expectCode(() => club.events.addGuest(jordan.id, WINE_TASTING_ID, "sam lee"), "DUPLICATE_GUEST");
    expectCode(() => club.events.addGuest(jordan.id, WINE_TASTING_ID, "Ana Ruiz"), "GUEST_LIMIT");
  });

  it("rejects a guest when the event has no places left", () => {
    club.db.prepare("UPDATE events SET capacity = 1 WHERE id = ?").run(WINTER_GALA_ID);

    expectCode(() => club.events.addGuest(alex.id, WINTER_GALA_ID, "Sam Lee"), "EVENT_FULL");
  });

  it("rejects blank guest names and unknown events", () => {
    expectCode(() => club.events.addGuest(alex.id, WINTER_GALA_ID, " x "), "INVALID_INPUT");
    expectCode(() => club.events.addGuest(alex.id, 99, "Sam Lee"), "NOT_FOUND");
    expectCode(() => club.events.rsvp(alex.id, 99, true), "NOT_FOUND");
  });
});
