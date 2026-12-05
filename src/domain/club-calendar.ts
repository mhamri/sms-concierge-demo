import { type Clock, type ClubLocalTime, toClubLocalTime } from "../clock.ts";

export class ClubCalendar {
  readonly #clock: Clock;
  readonly timeZone: string;

  constructor(clock: Clock, timeZone: string) {
    this.#clock = clock;
    this.timeZone = timeZone;
  }

  now(): ClubLocalTime {
    return toClubLocalTime(this.#clock(), this.timeZone);
  }

  nowStamp(): string {
    const local = this.now();
    return `${local.date}T${local.time}`;
  }

  instant(): Date {
    return this.#clock();
  }
}
