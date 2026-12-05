import { describe, expect, it } from "vitest";
import { parseDate, parsePartySize, parseReservation, parseTime } from "../src/agent/phrase-parsing.ts";

const mondayMorning = { date: "2026-12-07", time: "10:00", weekday: "Monday" };

describe("phrase parsing", () => {
  it("parses a full reservation request", () => {
    expect(parseReservation("table for 4 Friday 8pm", mondayMorning)).toEqual({ date: "2026-12-11", time: "20:00", partySize: 4 });
    expect(parseReservation("Dinner for two tomorrow at 7:30 pm", mondayMorning)).toEqual({
      date: "2026-12-08",
      time: "19:30",
      partySize: 2,
    });
    expect(parseReservation("book 6 people 2026-12-20 19:00", mondayMorning)).toEqual({
      date: "2026-12-20",
      time: "19:00",
      partySize: 6,
    });
  });

  it.each([
    ["8pm", "20:00"],
    ["8:30pm", "20:30"],
    ["12pm", "12:00"],
    ["12am", "00:00"],
    ["at 19:30", "19:30"],
    ["13pm", undefined],
    ["no time here", undefined],
  ])("time %s -> %s", (input, expected) => {
    expect(parseTime(input)).toBe(expected);
  });

  it("resolves weekdays to the next occurrence, rolling a passed time today to next week", () => {
    expect(parseDate("monday", mondayMorning, "20:00")).toBe("2026-12-07");
    expect(parseDate("monday", mondayMorning, "09:00")).toBe("2026-12-14");
    expect(parseDate("next monday", mondayMorning, "20:00")).toBe("2026-12-14");
    expect(parseDate("sat", mondayMorning)).toBe("2026-12-12");
    expect(parseDate("tonight", mondayMorning)).toBe("2026-12-07");
    expect(parseDate("2026-02-30", mondayMorning)).toBeUndefined();
  });

  it("reads party sizes but not times", () => {
    expect(parsePartySize("table for 4 friday")).toBe(4);
    expect(parsePartySize("party of six")).toBe(6);
    expect(parsePartySize("3 people")).toBe(3);
    expect(parsePartySize("just me")).toBe(1);
    expect(parsePartySize("table for 8pm friday")).toBeUndefined();
    expect(parsePartySize("table for 8 pm friday")).toBeUndefined();
  });
});
