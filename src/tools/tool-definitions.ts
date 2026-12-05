import type Anthropic from "@anthropic-ai/sdk";
import type { ToolName } from "./club-tools.ts";

type ToolDefinition = Anthropic.Beta.BetaTool & { name: ToolName };

function objectSchema(
  properties: Record<string, unknown>,
  required: string[],
): Anthropic.Beta.BetaTool.InputSchema {
  return { type: "object", properties, required, additionalProperties: false };
}

export const toolDefinitions: ToolDefinition[] = [
  {
    name: "make_reservation",
    description:
      "Book a dining room table for the member. Slots are every half hour from 17:00 to 21:30 club time. Use the club date and time given with each message to resolve words like 'Friday' or 'tonight'.",
    strict: true,
    input_schema: objectSchema(
      {
        date: { type: "string", description: "Club-local date, YYYY-MM-DD." },
        time: { type: "string", description: "Club-local time, HH:MM in 24-hour format." },
        party_size: { type: "integer", description: "Number of people including the member." },
      },
      ["date", "time", "party_size"],
    ),
  },
  {
    name: "cancel_reservation",
    description: "Cancel one of the member's upcoming dining reservations by id. Call my_bookings first if the id is not known.",
    strict: true,
    input_schema: objectSchema({ reservation_id: { type: "integer" } }, ["reservation_id"]),
  },
  {
    name: "add_guest",
    description:
      "Add a named guest to the member's guest list for an event. The member must have RSVPed yes. Call list_events first to find the event id.",
    strict: true,
    input_schema: objectSchema(
      {
        event_id: { type: "integer" },
        guest_name: { type: "string", description: "The guest's full name." },
      },
      ["event_id", "guest_name"],
    ),
  },
  {
    name: "rsvp_event",
    description:
      "Record the member's RSVP for an event. Answering no also removes the member's guests for that event. Call list_events first to find the event id.",
    strict: true,
    input_schema: objectSchema(
      {
        event_id: { type: "integer" },
        response: { type: "string", enum: ["yes", "no"] },
      },
      ["event_id", "response"],
    ),
  },
  {
    name: "list_events",
    description: "List upcoming club events with their ids, start times, guest limits and places left.",
    strict: true,
    input_schema: objectSchema({}, []),
  },
  {
    name: "my_bookings",
    description: "List the member's upcoming dining reservations and the events they are attending, with their guests.",
    strict: true,
    input_schema: objectSchema({}, []),
  },
];
