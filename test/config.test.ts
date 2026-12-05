import { describe, expect, it } from "vitest";
import { ConfigError, DEFAULT_MODEL, loadConfig } from "../src/config.ts";

describe("loadConfig", () => {
  it("runs with zero keys: rule-based planner, no SMS channel, simulator on", () => {
    const config = loadConfig({});

    expect(config).toMatchObject({ port: 3000, host: "127.0.0.1", simulatorEnabled: true, twilio: undefined, anthropic: undefined });
  });

  it("uses claude-sonnet-5-5 unless ANTHROPIC_MODEL overrides it", () => {
    expect(loadConfig({ ANTHROPIC_API_KEY: "key" }).anthropic?.model).toBe(DEFAULT_MODEL);
    expect(DEFAULT_MODEL).toBe("claude-sonnet-5-5");
    expect(loadConfig({ ANTHROPIC_API_KEY: "key", ANTHROPIC_MODEL: "claude-opus-5-5" }).anthropic?.model).toBe("claude-opus-5-5");
  });

  it("reads a complete Twilio setup", () => {
    const config = loadConfig({
      TWILIO_AUTH_TOKEN: "token",
      TWILIO_ACCOUNT_SID: "ACxxx",
      TWILIO_FROM_NUMBER: "+15550100999",
      PUBLIC_BASE_URL: "https://abc.ngrok.app",
    });

    expect(config.twilio).toMatchObject({ sender: { from: "+15550100999" }, publicBaseUrl: "https://abc.ngrok.app" });
  });

  it("lists every problem in a partial Twilio setup and other bad values", () => {
    expect(() => loadConfig({ TWILIO_AUTH_TOKEN: "token", PORT: "-1", CLUB_TIMEZONE: "Mars/Olympus" })).toThrowError(ConfigError);
    try {
      loadConfig({ TWILIO_AUTH_TOKEN: "token", PORT: "-1", CLUB_TIMEZONE: "Mars/Olympus" });
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain("TWILIO_ACCOUNT_SID is required");
      expect(message).toContain("PUBLIC_BASE_URL is required");
      expect(message).toContain("Set TWILIO_FROM_NUMBER or TWILIO_MESSAGING_SERVICE_SID");
      expect(message).toContain("PORT must be a positive number");
      expect(message).toContain("CLUB_TIMEZONE Mars/Olympus");
    }
  });
});
