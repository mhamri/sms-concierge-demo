import type { TwilioSenderIdentity } from "./outbound/twilio-sms-sender.ts";

export const DEFAULT_MODEL = "claude-sonnet-5-5";
export const DEFAULT_MAX_TOKENS = 8000;

export interface TwilioConfig {
  accountSid: string;
  authToken: string;
  sharedKeySecret: string | undefined;
  sender: TwilioSenderIdentity;
  publicBaseUrl: string;
}

export interface AnthropicConfig {
  apiKey: string;
  model: string;
  maxTokens: number;
}

export interface OutboundConfig {
  messagesPerSecond: number;
  burst: number;
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export interface AppConfig {
  host: string;
  port: number;
  databasePath: string;
  clubTimeZone: string;
  simulatorEnabled: boolean;
  twilio: TwilioConfig | undefined;
  anthropic: AnthropicConfig | undefined;
  outbound: OutboundConfig;
}

export class ConfigError extends Error {}

export function loadConfig(env: Record<string, string | undefined>): AppConfig {
  const problems: string[] = [];
  const read = (name: string) => {
    const value = env[name]?.trim();
    return value === undefined || value === "" ? undefined : value;
  };
  const positiveNumber = (name: string, fallback: number) => {
    const raw = read(name);
    if (raw === undefined) return fallback;
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) problems.push(`${name} must be a positive number`);
    return value;
  };

  const clubTimeZone = read("CLUB_TIMEZONE") ?? "America/New_York";
  if (!isValidTimeZone(clubTimeZone)) problems.push(`CLUB_TIMEZONE ${clubTimeZone} is not a known IANA time zone`);

  const config: AppConfig = {
    host: read("HOST") ?? "127.0.0.1",
    port: positiveNumber("PORT", 3000),
    databasePath: read("DATABASE_PATH") ?? "./data/concierge.sqlite",
    clubTimeZone,
    simulatorEnabled: (read("SIMULATOR_ENABLED") ?? "true") !== "false",
    twilio: readTwilio(read, problems),
    anthropic: readAnthropic(read, positiveNumber),
    outbound: {
      messagesPerSecond: positiveNumber("OUTBOUND_MESSAGES_PER_SECOND", 1),
      burst: positiveNumber("OUTBOUND_BURST", 3),
      maxAttempts: positiveNumber("OUTBOUND_MAX_ATTEMPTS", 5),
      baseDelayMs: 500,
      maxDelayMs: 30_000,
    },
  };
  if (problems.length > 0) throw new ConfigError(`Invalid configuration:\n- ${problems.join("\n- ")}`);
  return config;
}

function readTwilio(read: (name: string) => string | undefined, problems: string[]): TwilioConfig | undefined {
  const authToken = read("TWILIO_AUTH_TOKEN");
  if (authToken === undefined) return undefined;
  const accountSid = read("TWILIO_ACCOUNT_SID");
  const publicBaseUrl = read("PUBLIC_BASE_URL");
  const from = read("TWILIO_FROM_NUMBER");
  const messagingServiceSid = read("TWILIO_MESSAGING_SERVICE_SID");
  if (accountSid === undefined) problems.push("TWILIO_ACCOUNT_SID is required when TWILIO_AUTH_TOKEN is set");
  if (publicBaseUrl === undefined) problems.push("PUBLIC_BASE_URL is required when TWILIO_AUTH_TOKEN is set");
  if (publicBaseUrl !== undefined && !URL.canParse(publicBaseUrl)) problems.push("PUBLIC_BASE_URL must be an absolute URL");
  if (from === undefined && messagingServiceSid === undefined) {
    problems.push("Set TWILIO_FROM_NUMBER or TWILIO_MESSAGING_SERVICE_SID when TWILIO_AUTH_TOKEN is set");
  }
  if (accountSid === undefined || publicBaseUrl === undefined) return undefined;
  const sender: TwilioSenderIdentity | undefined =
    messagingServiceSid !== undefined ? { messagingServiceSid } : from !== undefined ? { from } : undefined;
  if (sender === undefined) return undefined;
  return { accountSid, authToken, sharedKeySecret: read("TWILIO_WEBHOOK_SHARED_KEY_SECRET"), sender, publicBaseUrl };
}

function readAnthropic(
  read: (name: string) => string | undefined,
  positiveNumber: (name: string, fallback: number) => number,
): AnthropicConfig | undefined {
  const apiKey = read("ANTHROPIC_API_KEY");
  if (apiKey === undefined) return undefined;
  return { apiKey, model: read("ANTHROPIC_MODEL") ?? DEFAULT_MODEL, maxTokens: positiveNumber("ANTHROPIC_MAX_TOKENS", DEFAULT_MAX_TOKENS) };
}

function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}
