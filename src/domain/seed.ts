import type { DatabaseSync } from "node:sqlite";
import { addDays } from "../clock.ts";
import { inTransaction } from "../db/database.ts";
import { numberField } from "../db/rows.ts";
import type { ClubCalendar } from "./club-calendar.ts";

export const seedMembers = [
  { id: 1, name: "Alex Morgan", phone: "+15550100001" },
  { id: 2, name: "Priya Shah", phone: "+15550100002" },
  { id: 3, name: "Jordan Reyes", phone: "+15550100003" },
] as const;

const seedEvents = [
  { id: 1, name: "Wine tasting: Burgundy", daysAhead: 3, time: "19:00", capacity: 30, guestLimit: 1 },
  { id: 2, name: "Winter gala", daysAhead: 10, time: "19:30", capacity: 120, guestLimit: 3 },
  { id: 3, name: "Jazz night", daysAhead: 17, time: "20:00", capacity: 50, guestLimit: 2 },
] as const;

export function seedIfEmpty(db: DatabaseSync, calendar: ClubCalendar): boolean {
  const row = db.prepare("SELECT COUNT(*) AS count FROM members").get();
  if (row && numberField(row, "count") > 0) return false;
  const today = calendar.now().date;
  const updatedAt = calendar.instant().toISOString();
  inTransaction(db, () => {
    const insertMember = db.prepare("INSERT INTO members (id, name, phone) VALUES (?, ?, ?)");
    for (const member of seedMembers) insertMember.run(member.id, member.name, member.phone);
    const insertEvent = db.prepare(
      "INSERT INTO events (id, name, starts_at, capacity, guest_limit) VALUES (?, ?, ?, ?, ?)",
    );
    for (const event of seedEvents) {
      insertEvent.run(event.id, event.name, `${addDays(today, event.daysAhead)}T${event.time}`, event.capacity, event.guestLimit);
    }
    db.prepare("INSERT INTO event_rsvps (event_id, member_id, attending, updated_at) VALUES (2, 1, 1, ?)").run(updatedAt);
  });
  return true;
}
