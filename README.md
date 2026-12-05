# SMS concierge for a members club

A text-message assistant for a private members club, written in TypeScript for Node 26. Members text
requests like "table for 4 Friday 8pm", "RSVP yes to the wine tasting" or "add Sam Lee to my guest
list for the gala", and the assistant carries them out through tools that write to SQLite.

The project is small on purpose. It shows the parts of an SMS bot that break in production:
verifying Twilio webhooks, handling Twilio retries without doing the work twice, answering each
member in the order they wrote, and sending replies without tripping provider rate limits.

## What it does

- `POST /twilio/sms` is the Twilio inbound webhook. It checks `X-Twilio-Signature`, stores the
  message, answers Twilio at once with empty TwiML, and sends the real reply later through the
  Twilio REST API.
- An LLM agent built on the Anthropic TypeScript SDK (`@anthropic-ai/sdk`) reads the message and
  calls six tools: `make_reservation`, `cancel_reservation`, `add_guest`, `rsvp_event`,
  `list_events` and `my_bookings`. The default model is `claude-sonnet-5-5`; `ANTHROPIC_MODEL`
  changes it.
- `GET /` serves a web chat page. It sends messages through the same pipeline as the webhook, so
  you can try the bot in a browser without Twilio.
- Without `ANTHROPIC_API_KEY`, a rule-based planner maps common phrasings to the same tools. The
  demo and the tests run with no keys at all.
- The database is seeded with three members and three events on first start.

## Run it locally

You need Node 26 and [bun](https://bun.sh).

```sh
bun install && bun run start
```

The server listens on http://127.0.0.1:3000. Data goes to `./data/concierge.sqlite`; delete that
file to start over with fresh seed data.

## Try it in the browser

Open http://127.0.0.1:3000. Pick a member, then type or click one of the examples:

- `table for 4 Friday 8pm`
- `what's on`
- `RSVP yes to the wine tasting`
- `add Sam Lee to my guest list for the gala` (Alex Morgan is already on the gala list)
- `my bookings`
- `cancel my table`

"Resend last message with the same id" sends the previous message again with its id unchanged,
the way Twilio retries a webhook. The server reports it as a duplicate and does not run it again.
"Unknown number" shows the reply that non-members get.

The seed members are fictional, on the reserved `555-01xx` range:

| Member | Phone |
| --- | --- |
| Alex Morgan | `+15550100001` |
| Priya Shah | `+15550100002` |
| Jordan Reyes | `+15550100003` |

## Use Claude instead of the rule-based planner

```sh
cp .env.example .env
```

Set `ANTHROPIC_API_KEY` in `.env` and restart. The page header then says "Claude (tool use)". The
agent loop is in `src/agent/claude-planner.ts`:

- The system prompt and the tool list never change, and the history only grows by appending.
  Each turn's club time and member name go in the user message, not in the system prompt.
- Tool schemas use `strict: true`. Tool input is still validated in `src/tools/club-tools.ts`,
  because model output is input from outside the process.
- A tool error goes back to the model as a `tool_result` with `is_error: true`, so it can explain
  the problem or offer the alternative times the error lists.
- The request opts in to server-side fallbacks (`fallbacks: "default"`) and handles the
  `refusal`, `pause_turn` and `max_tokens` stop reasons. A tool loop stops after 6 rounds.
- The model client is the `LlmClient` interface in `src/agent/llm-client.ts`. Tests pass a
  scripted fake, so no test calls the API.

## Point a Twilio number at it

1. Buy an SMS-capable number in the Twilio Console. To text US numbers from a US long code,
   Twilio requires A2P 10DLC registration first.
2. Expose the local server with a tunnel, for example `ngrok http 3000`, and note the HTTPS URL.
3. Fill in `.env`:

   | Variable | Value |
   | --- | --- |
   | `TWILIO_ACCOUNT_SID` | `AC...` from the Console |
   | `TWILIO_AUTH_TOKEN` | The auth token; it is also the key for webhook signatures |
   | `TWILIO_FROM_NUMBER` | Your Twilio number in E.164, or set `TWILIO_MESSAGING_SERVICE_SID` instead |
   | `PUBLIC_BASE_URL` | The tunnel URL, for example `https://abc123.ngrok.app` |
   | `TWILIO_WEBHOOK_SHARED_KEY_SECRET` | Only if you sign webhooks with a SharedKey (HMAC-SHA256) |

4. In the Console, open the number, then Messaging configuration. Set "A message comes in" to
   `Webhook`, `https://abc123.ngrok.app/twilio/sms`, `HTTP POST`.
5. Add your own phone number as a member, then restart and text the Twilio number:

   ```sh
   sqlite3 data/concierge.sqlite "INSERT INTO members (name, phone) VALUES ('Your Name', '+15551234567');"
   ```

Twilio signs the exact URL it calls, so `PUBLIC_BASE_URL` must match the URL in the Console. If it
does not, every webhook gets 403. When the auth token is not set, `/twilio/sms` returns 503 and
only the web chat works.

## Reliability

**Idempotency.** Twilio retries a webhook when it gets no answer in time, so one message can
arrive twice, sometimes at the same moment. `src/inbound/inbound-store.ts` claims each
`MessageSid` with `INSERT ... ON CONFLICT (message_id) DO NOTHING` on a unique column. Only the
request that inserts the row processes the message. Every other copy gets the same 200 response
and changes nothing. Web chat messages use the same table with a `web_` prefix on the client's
message id.

**Fast acknowledgement.** The webhook answers as soon as the message is stored
(`src/webhook/twilio-webhook.ts`). The agent can take longer than Twilio waits, and a slow answer
would cause the very retries that idempotency then has to absorb.

**Per-member ordering.** "Table for 4 Friday" followed by "make it 6" must be handled in that
order. `src/queue/keyed-serial-queue.ts` keeps one promise chain per phone number: a member's
messages run one at a time in arrival order, and different members run at the same time. The
reply is sent inside the same queue slot, so replies also go out in order. A failed task does not
block the next one.

**Outbound rate limiting and retries.** After downtime, many replies can be ready at once.
`src/outbound/token-bucket.ts` allows a short burst (`OUTBOUND_BURST`) and then spaces sends at
`OUTBOUND_MESSAGES_PER_SECOND`. `src/outbound/retry.ts` retries 429 responses, 5xx responses and
network errors with exponential backoff and full jitter, so clients that failed together do not
retry together. Each retry takes a new token from the bucket, so retries count against the same
rate. A 4xx such as an invalid number is not retried. The Twilio client's own retry is off, so
only one retry policy applies (`src/outbound/sms-sender.ts`).

**Crash recovery.** Each stored message moves through `received`, `processing`, `answered` and
`delivered` (or `failed`). On start, `src/inbound/inbound-pipeline.ts` resumes `received` messages
and resends replies stuck in `answered`. A message that was `processing` when the server stopped
is not run again, because its tool calls may already have written a booking. The member gets a
note to check "my bookings" and resend if needed. A send that fails after all retries is marked
`failed` and keeps its reply for inspection.

## Club rules

The booking and event rules (seats per slot, party size, guest limits, cancellation window and the
rest) are in [docs/business-rules/club-rules.md](docs/business-rules/club-rules.md).

## Tests

```sh
bun run test       # vitest
bun run typecheck  # tsc --noEmit (TypeScript 7)
bun run lint       # eslint with typescript-eslint
```

The tests make no network calls outside the machine. The webhook tests start the real server on a
random local port and sign requests with `twilio.getExpectedTwilioSignature`, so they pass through
the same check as real Twilio traffic.

- `test/twilio-signature.test.ts`: valid auth-token signature, HMAC-SHA256 SharedKey signature,
  and rejection of a missing header, a wrong token, a changed body and a different URL.
- `test/twilio-webhook.test.ts`: end to end with a scripted LLM, from signed webhook to tool call
  to SQLite to the outbound SMS; concurrent and late retries of one `MessageSid`; 403, 400, 413
  and 503 responses; non-members; a 429 on send that is retried once.
- `test/inbound-pipeline.test.ts`: duplicates processed once, per-number ordering while another
  number runs in parallel, responder and delivery failures, and crash recovery.
- `test/keyed-serial-queue.test.ts`, `test/token-bucket.test.ts`, `test/retry.test.ts`: the queue,
  the rate limiter and backoff with fake time.
- `test/dining.test.ts`, `test/events.test.ts`, `test/club-tools.test.ts`: every domain rule and
  error path, and tool input validation.
- `test/claude-planner.test.ts`: the tool loop, parallel tool calls, `is_error` results,
  session history, refusal, `pause_turn`, `max_tokens` and the loop limit.
- `test/rule-based-planner.test.ts`, `test/phrase-parsing.test.ts`: the fallback planner.
- `test/simulator.test.ts`, `test/config.test.ts`: the web chat API and configuration checks.

GitHub Actions runs install, type check, lint and tests on every push and pull request.

## Project layout

```
src/
  main.ts                    process entry, signal handling
  app.ts                     wires config, database, planner, pipeline and routes
  config.ts                  environment variables and their checks
  concierge.ts               member lookup, then the planner
  webhook/                   Twilio signature check and webhook route
  inbound/                   idempotency store and the processing pipeline
  queue/                     per-key serial queue
  outbound/                  token bucket, retry with backoff, Twilio sender
  agent/                     Claude planner, rule-based planner, history store, LLM client
  tools/                     tool schemas and the tool executor
  domain/                    members, dining, events, seed data, club policy
  simulator/                 web chat API and static files
  db/                        SQLite schema (node:sqlite) and row helpers
public/                      web chat page
docs/business-rules/         club rules
test/                        vitest suites and fakes
```

## License

MIT. See [LICENSE](LICENSE).
