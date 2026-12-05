import type { AddressInfo } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { ClaudePlanner } from "./agent/claude-planner.ts";
import { ConversationStore } from "./agent/conversation-store.ts";
import { AnthropicLlmClient, type LlmClient } from "./agent/llm-client.ts";
import type { Planner } from "./agent/planner.ts";
import { RuleBasedPlanner } from "./agent/rule-based-planner.ts";
import { type Clock, systemClock } from "./clock.ts";
import { Concierge } from "./concierge.ts";
import { type AppConfig, DEFAULT_MAX_TOKENS, DEFAULT_MODEL } from "./config.ts";
import { openDatabase } from "./db/database.ts";
import { ClubCalendar } from "./domain/club-calendar.ts";
import { defaultDiningPolicy } from "./domain/club-policy.ts";
import { DiningService } from "./domain/dining.ts";
import { EventService } from "./domain/events.ts";
import { MemberDirectory } from "./domain/members.ts";
import { seedIfEmpty } from "./domain/seed.ts";
import { createHttpServer, type Routes } from "./http/server.ts";
import { sendText } from "./http/http-io.ts";
import { type Delivery, InboundPipeline, type RecoveryReport } from "./inbound/inbound-pipeline.ts";
import { type Channel, InboundStore } from "./inbound/inbound-store.ts";
import { type Logger, describeError, jsonLogger } from "./logger.ts";
import { RateLimitedSmsSender, type SmsSender } from "./outbound/sms-sender.ts";
import { type MonotonicNow, type Sleep, performanceNow, realSleep } from "./outbound/timing.ts";
import { TokenBucket } from "./outbound/token-bucket.ts";
import { TwilioSmsSender } from "./outbound/twilio-sms-sender.ts";
import { KeyedSerialQueue } from "./queue/keyed-serial-queue.ts";
import { createSimulatorRoutes } from "./simulator/simulator-routes.ts";
import { ClubTools } from "./tools/club-tools.ts";
import { TWILIO_WEBHOOK_PATH, createTwilioWebhookHandler } from "./webhook/twilio-webhook.ts";

export interface AppOverrides {
  clock?: Clock;
  logger?: Logger;
  llm?: LlmClient;
  smsSender?: SmsSender;
  sleep?: Sleep;
  monotonicNow?: MonotonicNow;
  random?: () => number;
}

export interface App {
  db: DatabaseSync;
  pipeline: InboundPipeline;
  plannerName: string;
  start(): Promise<{ port: number; recovery: RecoveryReport }>;
  close(): Promise<void>;
}

const PUBLIC_DIRECTORY = new URL("../public/", import.meta.url);

export function createApp(config: AppConfig, overrides: AppOverrides = {}): App {
  const clock = overrides.clock ?? systemClock;
  const logger = overrides.logger ?? jsonLogger;
  const db = openDatabase(config.databasePath);
  const calendar = new ClubCalendar(clock, config.clubTimeZone);
  seedIfEmpty(db, calendar);

  const members = new MemberDirectory(db);
  const events = new EventService(db, calendar);
  const tools = new ClubTools(new DiningService(db, calendar, defaultDiningPolicy), events);
  const planner = createPlanner(config, overrides, { db, clock, calendar, tools, events });

  const pipeline = new InboundPipeline({
    store: new InboundStore(db, clock),
    queue: new KeyedSerialQueue(),
    responder: new Concierge(members, planner),
    deliveries: createDeliveries(config, overrides, logger),
    logger,
  });

  const simulator = config.simulatorEnabled
    ? createSimulatorRoutes({ pipeline, members, plannerName: planner.name, publicDirectory: PUBLIC_DIRECTORY })
    : undefined;

  const routes: Routes = {
    get: {
      "/healthz": (_request, response) => sendText(response, 200, "text/plain; charset=utf-8", "ok"),
      ...(simulator ? { "/api/members": (_request, response) => simulator.members(response) } : {}),
    },
    post: {
      [TWILIO_WEBHOOK_PATH]: config.twilio
        ? createTwilioWebhookHandler({
            secrets: { authToken: config.twilio.authToken, sharedKeySecret: config.twilio.sharedKeySecret },
            publicBaseUrl: config.twilio.publicBaseUrl,
            pipeline,
          })
        : (_request, response) => sendText(response, 503, "text/plain; charset=utf-8", "SMS channel is not configured"),
      ...(simulator ? { "/api/chat": (request, response) => simulator.chat(request, response) } : {}),
    },
    ...(simulator ? { fallbackGet: (pathname, response) => simulator.serveStatic(pathname, response) } : {}),
  };
  const server = createHttpServer(routes, logger);

  return {
    db,
    pipeline,
    plannerName: planner.name,
    async start() {
      const recovery = pipeline.recover();
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(config.port, config.host, () => {
          server.off("error", reject);
          resolve();
        });
      });
      const { port } = server.address() as AddressInfo;
      logger.info("server.started", { host: config.host, port, planner: planner.name, sms: config.twilio !== undefined });
      return { port, recovery };
    },
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pipeline.drain();
      db.close();
    },
  };
}

function createPlanner(
  config: AppConfig,
  overrides: AppOverrides,
  deps: { db: DatabaseSync; clock: Clock; calendar: ClubCalendar; tools: ClubTools; events: EventService },
): Planner {
  const llm = overrides.llm ?? (config.anthropic ? new AnthropicLlmClient(config.anthropic.apiKey) : undefined);
  if (!llm) return new RuleBasedPlanner(deps.tools, deps.events, deps.calendar);
  return new ClaudePlanner(llm, deps.tools, new ConversationStore(deps.db, deps.clock), deps.calendar, {
    model: config.anthropic?.model ?? DEFAULT_MODEL,
    maxTokens: config.anthropic?.maxTokens ?? DEFAULT_MAX_TOKENS,
  });
}

function createDeliveries(config: AppConfig, overrides: AppOverrides, logger: Logger): Record<Channel, Delivery> {
  const rawSender =
    overrides.smsSender ??
    (config.twilio ? new TwilioSmsSender(config.twilio.accountSid, config.twilio.authToken, config.twilio.sender) : undefined);
  const sleep = overrides.sleep ?? realSleep;
  const smsSender = rawSender
    ? new RateLimitedSmsSender(
        rawSender,
        new TokenBucket({
          capacity: config.outbound.burst,
          refillPerSecond: config.outbound.messagesPerSecond,
          now: overrides.monotonicNow ?? performanceNow,
          sleep,
        }),
        {
          maxAttempts: config.outbound.maxAttempts,
          baseDelayMs: config.outbound.baseDelayMs,
          maxDelayMs: config.outbound.maxDelayMs,
          sleep,
          ...(overrides.random ? { random: overrides.random } : {}),
          onRetry: (attempt, delayMs, error) =>
            logger.info("outbound.retry", { attempt, delayMs, error: describeError(error) }),
        },
      )
    : undefined;

  return {
    sms: {
      deliver: async (message, reply) => {
        if (!smsSender) throw new Error("SMS sending is not configured");
        await smsSender.send(message.from, reply);
      },
    },
    web: { deliver: async () => {} },
  };
}
