import { type ClubLocalTime, addDays, isValidIsoDate, weekdayIndex, weekdayOf } from "../clock.ts";

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

const WEEKDAY_ALIASES: Record<string, string> = {
  sun: "sunday",
  mon: "monday",
  tue: "tuesday",
  tues: "tuesday",
  wed: "wednesday",
  thu: "thursday",
  thur: "thursday",
  thurs: "thursday",
  fri: "friday",
  sat: "saturday",
};

export interface ParsedReservation {
  date?: string;
  time?: string;
  partySize?: number;
}

export function parseReservation(text: string, now: ClubLocalTime): ParsedReservation {
  const lower = text.toLowerCase();
  const time = parseTime(lower);
  const date = parseDate(lower, now, time);
  const partySize = parsePartySize(lower);
  return {
    ...(date === undefined ? {} : { date }),
    ...(time === undefined ? {} : { time }),
    ...(partySize === undefined ? {} : { partySize }),
  };
}

export function parseTime(lower: string): string | undefined {
  const twelveHour = /\b(\d{1,2})(?::([0-5]\d))?\s*(am|pm)\b/.exec(lower);
  if (twelveHour) {
    const hour = Number(twelveHour[1]);
    if (hour < 1 || hour > 12) return undefined;
    const minutes = twelveHour[2] ?? "00";
    const hour24 = (hour % 12) + (twelveHour[3] === "pm" ? 12 : 0);
    return `${String(hour24).padStart(2, "0")}:${minutes}`;
  }
  const twentyFourHour = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(lower);
  if (twentyFourHour) return `${String(Number(twentyFourHour[1])).padStart(2, "0")}:${twentyFourHour[2]}`;
  return undefined;
}

export function parseDate(lower: string, now: ClubLocalTime, time?: string): string | undefined {
  const iso = /\b(\d{4}-\d{2}-\d{2})\b/.exec(lower)?.[1];
  if (iso) return isValidIsoDate(iso) ? iso : undefined;
  if (/\b(today|tonight)\b/.test(lower)) return now.date;
  if (/\btomorrow\b/.test(lower)) return addDays(now.date, 1);
  const weekday = /\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)\b/.exec(lower)?.[1];
  if (!weekday) return undefined;
  const target = weekdayIndex(WEEKDAY_ALIASES[weekday] ?? weekday);
  const today = weekdayIndex(weekdayOf(now.date));
  let daysAhead = (target - today + 7) % 7;
  if (daysAhead === 0 && time !== undefined && time <= now.time) daysAhead = 7;
  if (/\bnext\s+\w+day\b/.test(lower) && daysAhead === 0) daysAhead = 7;
  return addDays(now.date, daysAhead);
}

export function parsePartySize(lower: string): number | undefined {
  const words = Object.keys(NUMBER_WORDS).join("|");
  const patterns = [
    new RegExp(`\\b(?:for|party of|table of|of)\\s+(\\d{1,2}|${words})\\b(?!\\s*(?::|am\\b|pm\\b))`),
    new RegExp(`\\b(\\d{1,2}|${words})\\s+(?:people|persons|guests|of us|pax)\\b`),
  ];
  for (const pattern of patterns) {
    const value = pattern.exec(lower)?.[1];
    if (value !== undefined) return NUMBER_WORDS[value] ?? Number(value);
  }
  if (/\b(just me|for one|table for myself)\b/.test(lower)) return 1;
  return undefined;
}
