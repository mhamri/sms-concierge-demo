export interface DiningPolicy {
  slotTimes: readonly string[];
  seatsPerSlot: number;
  maxPartySize: number;
  bookingWindowDays: number;
}

function halfHourSlots(firstHour: number, lastSlot: string): string[] {
  const slots: string[] = [];
  for (let hour = firstHour; ; hour++) {
    for (const minute of ["00", "30"]) {
      const slot = `${String(hour).padStart(2, "0")}:${minute}`;
      slots.push(slot);
      if (slot === lastSlot) return slots;
    }
  }
}

export const defaultDiningPolicy: DiningPolicy = {
  slotTimes: halfHourSlots(17, "21:30"),
  seatsPerSlot: 24,
  maxPartySize: 10,
  bookingWindowDays: 60,
};
