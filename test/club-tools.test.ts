import { beforeEach, describe, expect, it } from "vitest";
import { TOOL_NAMES } from "../src/tools/club-tools.ts";
import { toolDefinitions } from "../src/tools/tool-definitions.ts";
import { type ClubServices, WINE_TASTING_ID, WINTER_GALA_ID, alex, createClubServices, priya } from "./support/fixtures.ts";

describe("ClubTools.execute", () => {
  let club: ClubServices;

  beforeEach(() => {
    club = createClubServices();
  });

  it("defines exactly one strict schema per tool", () => {
    expect(toolDefinitions.map((tool) => tool.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const tool of toolDefinitions) {
      expect(tool.strict).toBe(true);
      expect(tool.input_schema.additionalProperties).toBe(false);
    }
  });

  it("make_reservation books and returns the reservation", () => {
    const outcome = club.tools.execute(alex, "make_reservation", { date: "2026-12-11", time: "20:00", party_size: 4 });

    expect(outcome).toMatchObject({ ok: true, result: { date: "2026-12-11", time: "20:00", partySize: 4 } });
  });

  it("make_reservation returns domain errors as data", () => {
    const outcome = club.tools.execute(alex, "make_reservation", { date: "2026-12-11", time: "20:10", party_size: 4 });

    expect(outcome).toMatchObject({ ok: false, error: { code: "NOT_A_SLOT" } });
  });

  it("cancel_reservation cancels only the caller's booking", () => {
    const booked = club.tools.makeReservation(alex, { date: "2026-12-11", time: "20:00", partySize: 2 });
    if (!booked.ok) throw new Error("setup failed");

    expect(club.tools.execute(priya, "cancel_reservation", { reservation_id: booked.result.id })).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
    expect(club.tools.execute(alex, "cancel_reservation", { reservation_id: booked.result.id })).toMatchObject({
      ok: true,
      result: { status: "cancelled" },
    });
  });

  it("rsvp_event and add_guest follow the event rules", () => {
    expect(club.tools.execute(priya, "add_guest", { event_id: WINE_TASTING_ID, guest_name: "Sam Lee" })).toMatchObject({
      ok: false,
      error: { code: "NOT_ATTENDING" },
    });
    expect(club.tools.execute(priya, "rsvp_event", { event_id: WINE_TASTING_ID, response: "yes" })).toMatchObject({
      ok: true,
      result: { attending: true, changed: true },
    });
    expect(club.tools.execute(priya, "add_guest", { event_id: WINE_TASTING_ID, guest_name: "Sam Lee" })).toMatchObject({
      ok: true,
      result: { guests: ["Sam Lee"] },
    });
  });

  it("list_events and my_bookings read the member's view", () => {
    expect(club.tools.execute(alex, "list_events", {})).toMatchObject({ ok: true, result: [{}, {}, {}] });
    expect(club.tools.execute(alex, "my_bookings", {})).toMatchObject({
      ok: true,
      result: { reservations: [], events: [{ event: { id: WINTER_GALA_ID }, guests: [] }] },
    });
  });

  it.each([
    ["unknown_tool", {}, "Unknown tool unknown_tool."],
    ["make_reservation", null, "Tool input must be an object."],
    ["make_reservation", [], "Tool input must be an object."],
    ["make_reservation", { date: "2026-12-11", time: "20:00", party_size: "4" }, "party_size must be an integer."],
    ["make_reservation", { date: "", time: "20:00", party_size: 4 }, "date must be a non-empty string."],
    ["cancel_reservation", { reservation_id: 1.5 }, "reservation_id must be an integer."],
    ["rsvp_event", { event_id: 1, response: "maybe" }, 'response must be "yes" or "no".'],
    ["add_guest", { event_id: 1 }, "guest_name must be a non-empty string."],
  ])("rejects bad input for %s", (name, input, message) => {
    expect(club.tools.execute(alex, name, input)).toEqual({ ok: false, error: { code: "INVALID_INPUT", message } });
  });
});
