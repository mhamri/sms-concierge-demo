import type Anthropic from "@anthropic-ai/sdk";
import type { DatabaseSync } from "node:sqlite";
import type { LlmClient, LlmRequest, LlmResponse } from "../../src/agent/llm-client.ts";
import type { Clock } from "../../src/clock.ts";
import type { AppConfig } from "../../src/config.ts";
import { openDatabase } from "../../src/db/database.ts";
import { ClubCalendar } from "../../src/domain/club-calendar.ts";
import { defaultDiningPolicy } from "../../src/domain/club-policy.ts";
import { DiningService } from "../../src/domain/dining.ts";
import { EventService } from "../../src/domain/events.ts";
import { type Member, MemberDirectory } from "../../src/domain/members.ts";
import { seedIfEmpty, seedMembers } from "../../src/domain/seed.ts";
import type { SmsSender } from "../../src/outbound/sms-sender.ts";
import { ClubTools } from "../../src/tools/club-tools.ts";

export const CLUB_TIME_ZONE = "America/New_York";
export const MONDAY_10AM_NEW_YORK = "2026-12-07T15:00:00.000Z";
export const TEST_AUTH_TOKEN = "test-auth-token";
export const TEST_PUBLIC_BASE_URL = "https://concierge.example.test";

export const alex: Member = { ...seedMembers[0] };
export const priya: Member = { ...seedMembers[1] };
export const jordan: Member = { ...seedMembers[2] };

export const WINE_TASTING_ID = 1;
export const WINTER_GALA_ID = 2;
export const JAZZ_NIGHT_ID = 3;

export interface TestClock {
  clock: Clock;
  set(iso: string): void;
  advanceMinutes(minutes: number): void;
}

export function createTestClock(iso = MONDAY_10AM_NEW_YORK): TestClock {
  let now = new Date(iso);
  return {
    clock: () => new Date(now),
    set: (value) => {
      now = new Date(value);
    },
    advanceMinutes: (minutes) => {
      now = new Date(now.getTime() + minutes * 60_000);
    },
  };
}

export interface ClubServices {
  db: DatabaseSync;
  testClock: TestClock;
  calendar: ClubCalendar;
  dining: DiningService;
  events: EventService;
  members: MemberDirectory;
  tools: ClubTools;
}

export function createClubServices(testClock = createTestClock()): ClubServices {
  const db = openDatabase(":memory:");
  const calendar = new ClubCalendar(testClock.clock, CLUB_TIME_ZONE);
  seedIfEmpty(db, calendar);
  const dining = new DiningService(db, calendar, defaultDiningPolicy);
  const events = new EventService(db, calendar);
  return { db, testClock, calendar, dining, events, members: new MemberDirectory(db), tools: new ClubTools(dining, events) };
}

export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    host: "127.0.0.1",
    port: 0,
    databasePath: ":memory:",
    clubTimeZone: CLUB_TIME_ZONE,
    simulatorEnabled: true,
    twilio: {
      accountSid: "ACtest",
      authToken: TEST_AUTH_TOKEN,
      sharedKeySecret: undefined,
      sender: { from: "+15550100999" },
      publicBaseUrl: TEST_PUBLIC_BASE_URL,
    },
    anthropic: undefined,
    outbound: { messagesPerSecond: 1000, burst: 100, maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 1 },
    ...overrides,
  };
}

export function text(value: string): Anthropic.Beta.BetaTextBlock {
  return { type: "text", text: value, citations: null };
}

export function toolUse(id: string, name: string, input: Record<string, unknown>): Anthropic.Beta.BetaToolUseBlock {
  return { type: "tool_use", id, name, input };
}

export type ScriptStep = LlmResponse | ((request: LlmRequest) => LlmResponse);

export class ScriptedLlm implements LlmClient {
  readonly requests: LlmRequest[] = [];
  readonly #steps: ScriptStep[];

  constructor(steps: ScriptStep[]) {
    this.#steps = [...steps];
  }

  async createMessage(request: LlmRequest): Promise<LlmResponse> {
    this.requests.push(structuredClone(request));
    const step = this.#steps.shift();
    if (!step) throw new Error("ScriptedLlm ran out of scripted responses");
    return typeof step === "function" ? step(request) : step;
  }

  get remaining(): number {
    return this.#steps.length;
  }
}

export class RecordingSmsSender implements SmsSender {
  readonly sent: { to: string; body: string }[] = [];
  readonly #failures: unknown[];

  constructor(failures: unknown[] = []) {
    this.#failures = [...failures];
  }

  async send(to: string, body: string): Promise<void> {
    const failure = this.#failures.shift();
    if (failure !== undefined) throw failure;
    this.sent.push({ to, body });
  }
}

export function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
