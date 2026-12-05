import twilio from "twilio";
import { type App, type AppOverrides, createApp } from "../../src/app.ts";
import type { AppConfig } from "../../src/config.ts";
import { silentLogger } from "../../src/logger.ts";
import { TWILIO_WEBHOOK_PATH } from "../../src/webhook/twilio-webhook.ts";
import { RecordingSmsSender, TEST_AUTH_TOKEN, TEST_PUBLIC_BASE_URL, createTestClock, testConfig } from "./fixtures.ts";

export interface RunningApp {
  app: App;
  baseUrl: string;
  sender: RecordingSmsSender;
  stop(): Promise<void>;
}

export async function startTestApp(
  options: { config?: Partial<AppConfig>; overrides?: AppOverrides } = {},
): Promise<RunningApp> {
  const sender = new RecordingSmsSender();
  const app = createApp(testConfig(options.config), {
    clock: createTestClock().clock,
    logger: silentLogger,
    smsSender: sender,
    ...options.overrides,
  });
  const { port } = await app.start();
  return { app, baseUrl: `http://127.0.0.1:${port}`, sender, stop: () => app.close() };
}

export function signedSmsRequest(params: Record<string, string>, authToken = TEST_AUTH_TOKEN): RequestInit {
  const signature = twilio.getExpectedTwilioSignature(authToken, `${TEST_PUBLIC_BASE_URL}${TWILIO_WEBHOOK_PATH}`, params);
  return {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature },
    body: new URLSearchParams(params).toString(),
  };
}

export function inboundSms(messageSid: string, from: string, body: string): Record<string, string> {
  return { MessageSid: messageSid, AccountSid: "ACtest", From: from, To: "+15550100999", Body: body, NumMedia: "0" };
}
