import twilio from "twilio";
import { describe, expect, it } from "vitest";
import { isValidTwilioSignature } from "../src/webhook/twilio-signature.ts";

const url = "https://concierge.example.test/twilio/sms";
const params = { MessageSid: "SM123", From: "+15550100001", To: "+15550100999", Body: "table for 4 Friday 8pm" };
const secrets = { authToken: "auth-token", sharedKeySecret: "shared-key-secret" };

describe("isValidTwilioSignature", () => {
  it("accepts a request signed with the account auth token", () => {
    const signature = twilio.getExpectedTwilioSignature(secrets.authToken, url, params);

    expect(isValidTwilioSignature(secrets, { signature, signatureSettings: undefined, url, params })).toBe(true);
  });

  it("rejects a missing header, a wrong token, a changed body and a different URL", () => {
    const signature = twilio.getExpectedTwilioSignature(secrets.authToken, url, params);
    const forged = twilio.getExpectedTwilioSignature("someone-else", url, params);

    expect(isValidTwilioSignature(secrets, { signature: undefined, signatureSettings: undefined, url, params })).toBe(false);
    expect(isValidTwilioSignature(secrets, { signature: forged, signatureSettings: undefined, url, params })).toBe(false);
    expect(
      isValidTwilioSignature(secrets, {
        signature,
        signatureSettings: undefined,
        url,
        params: { ...params, Body: "cancel everything" },
      }),
    ).toBe(false);
    expect(
      isValidTwilioSignature(secrets, { signature, signatureSettings: undefined, url: "http://localhost:3000/twilio/sms", params }),
    ).toBe(false);
  });

  it("accepts an HMAC-SHA256 request signed with the shared key named in the settings header", () => {
    const signatureSettings = "key=webhooks_sharedkey_test,algorithm=HMAC_SHA256";
    const signature = twilio.getExpectedTwilioSignature(secrets.sharedKeySecret, url, params, "HMAC_SHA256");

    expect(isValidTwilioSignature(secrets, { signature, signatureSettings, url, params })).toBe(true);
    expect(isValidTwilioSignature({ ...secrets, sharedKeySecret: undefined }, { signature, signatureSettings, url, params })).toBe(
      false,
    );
  });
});
