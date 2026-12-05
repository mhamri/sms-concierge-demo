import { beforeEach, describe, expect, it } from "vitest";
import { HELP_REPLY, RuleBasedPlanner } from "../src/agent/rule-based-planner.ts";
import { type ClubServices, WINTER_GALA_ID, alex, createClubServices, jordan, priya } from "./support/fixtures.ts";

describe("RuleBasedPlanner", () => {
  let club: ClubServices;
  let planner: RuleBasedPlanner;
  const say = (text: string, member = alex) => planner.reply({ member, text });

  beforeEach(() => {
    club = createClubServices();
    planner = new RuleBasedPlanner(club.tools, club.events, club.calendar);
  });

  it("books a table from a plain request", async () => {
    expect(await say("table for 4 Friday 8pm")).toBe(
      'Booked: table for 4 on Friday 2026-12-11 at 20:00. Reservation #1. Reply "cancel #1" to cancel.',
    );
    expect(club.dining.upcomingReservations(alex.id)).toHaveLength(1);
  });

  it("asks for what is missing instead of guessing", async () => {
    expect(await say("can I get a table friday?")).toBe(
      'Happy to book a table. Tell me how many people and what time, for example "table for 4 Friday 8pm".',
    );
    expect(club.dining.upcomingReservations(alex.id)).toEqual([]);
  });

  it("passes domain errors through with the suggested times", async () => {
    club.dining.makeReservation(priya.id, { date: "2026-12-11", time: "20:00", partySize: 10 });
    club.dining.makeReservation(jordan.id, { date: "2026-12-11", time: "20:00", partySize: 10 });

    expect(await say("table for 6 friday 8pm")).toBe(
      "The dining room is full at 20:00 on 2026-12-11. Open times that day: 19:00, 19:30, 20:30.",
    );
  });

  it("cancels the only upcoming reservation, or asks which one", async () => {
    await say("table for 2 friday 8pm");
    expect(await say("cancel my table")).toBe("Cancelled reservation #1 for Friday 2026-12-11 at 20:00.");

    await say("table for 2 friday 7pm");
    await say("table for 2 saturday 7pm");
    expect(await say("please cancel my booking")).toBe(
      'Which one? #2 Friday 2026-12-11 at 19:00; #3 Saturday 2026-12-12 at 19:00. Reply "cancel #<number>".',
    );
    expect(await say("cancel #3")).toBe("Cancelled reservation #3 for Saturday 2026-12-12 at 19:00.");
    expect(await say("cancel #3")).toBe("Reservation #3 is already cancelled.");
    expect(await say("cancel reservation 2", priya)).toBe("No reservation #2 on your account.");
  });

  it("handles RSVPs and guest lists by event name", async () => {
    expect(await say("RSVP yes to the wine tasting", priya)).toBe(
      "You're on the list for Wine tasting: Burgundy, Thursday 2026-12-10 at 19:00.",
    );
    expect(await say("add Sam Lee to my guest list for the wine tasting", priya)).toBe(
      "Added Sam Lee to your guest list for Wine tasting: Burgundy. Your guests: Sam Lee (1 of 1).",
    );
    expect(await say("add Ana Ruiz to my guest list for the wine tasting", priya)).toBe(
      "Wine tasting: Burgundy allows 1 guest(s) per member.",
    );
    expect(await say("rsvp no to the wine tasting", priya)).toBe(
      "Noted, you won't attend Wine tasting: Burgundy. Your guests Sam Lee were removed too.",
    );
  });

  it("adds a guest for the seeded gala RSVP", async () => {
    expect(await say("add Sam Lee to my guest list for the gala")).toBe(
      "Added Sam Lee to your guest list for Winter gala. Your guests: Sam Lee (1 of 3).",
    );
    expect(club.events.memberPlans(alex.id)).toMatchObject([{ event: { id: WINTER_GALA_ID }, guests: ["Sam Lee"] }]);
  });

  it("explains unknown events and the attendance rule", async () => {
    expect(await say("RSVP yes to the opera")).toBe(`I couldn't find an upcoming event called "the opera". Text "what's on" for the list.`);
    expect(await say("add Sam Lee to my guest list for jazz night", priya)).toBe("RSVP yes to Jazz night before adding guests.");
  });

  it("lists events and the member's bookings", async () => {
    expect(await say("what's on?")).toBe(
      'Upcoming: Wine tasting: Burgundy, Thursday 2026-12-10 at 19:00 (30 places left); Winter gala, Thursday 2026-12-17 at 19:30 (119 places left); Jazz night, Thursday 2026-12-24 at 20:00 (50 places left). Reply "RSVP yes to <event>" to join.',
    );
    await say("table for 2 friday 8pm");
    expect(await say("my bookings")).toBe("Table #1 for 2, Friday 2026-12-11 at 20:00; Winter gala.");
    expect(await say("my bookings", priya)).toBe("You have nothing booked yet.");
  });

  it("falls back to help for anything else", async () => {
    expect(await say("hello")).toBe(HELP_REPLY);
  });
});
