# Club rules

These are the rules that the concierge enforces. Both planners (Claude and the rule-based fallback) go through the same tools in `src/tools/club-tools.ts`, and the tools call the domain services, so a rule here holds no matter which planner handled the message.

## Members

- Only numbers in the `members` table get service. Any other number gets one fixed reply that points to the front desk, and the planner never runs (`src/concierge.ts`).
- The member is identified by the sending phone number. The planner never asks for a name or a member number.

## Dining reservations

Source: `src/domain/dining.ts`, limits in `src/domain/club-policy.ts`.

- Tables are seated every half hour from 17:00 to 21:30, club time. Any other time is rejected with `NOT_A_SLOT`.
- Each slot has 24 seats. A booking is accepted only if the seats already booked in that slot plus the new party fit. Otherwise the error is `SLOT_FULL`, and it lists up to three other times on the same day that have room for the same party, nearest first.
- Party size is a whole number from 1 to 10. Larger groups are sent to the front desk for a private room.
- A booking must start after the current club time, and no more than 60 days ahead.
- A member cannot hold two confirmed bookings for the same date and time.
- A member can cancel only their own booking, only once, and only before it starts. Cancelling frees the seats at once.

## Events

Source: `src/domain/events.ts`.

- An event's capacity counts attending members plus their guests.
- RSVP yes needs a free place. Repeating an RSVP is accepted and changes nothing.
- RSVP no also removes every guest that the member added to that event.
- Only a member who has RSVPed yes can add guests.
- Each event sets its own guest limit per member. Guest names must be 2 to 80 characters. The same name cannot be added twice by one member to one event; the check ignores case.
- Adding a guest needs a free place, because a guest takes a place.
- Nothing can change once an event has started.

## Time

- All dates and times that members see or send are club-local, in the time zone set by `CLUB_TIMEZONE` (default `America/New_York`).
- Each message sent to Claude starts with a line that gives the member's name and the current club time, so the model can resolve "Friday" or "tonight". The rule-based planner resolves the same words in `src/agent/phrase-parsing.ts`: a weekday means the next such day, and today's weekday means next week once the requested time has passed.

## Conversation history

- Claude sees the history of the member's current session. A session ends after 6 idle hours or 60 stored messages, and the next message starts a new one (`src/agent/conversation-store.ts`).
- A turn is stored only when the model finishes it normally. A refused or cut-off turn is not stored, so the stored history only grows by appending and earlier messages never change.
