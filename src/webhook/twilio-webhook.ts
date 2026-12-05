import type { IncomingMessage, ServerResponse } from "node:http";
import { headerValue, readBody, sendText } from "../http/http-io.ts";
import type { InboundPipeline } from "../inbound/inbound-pipeline.ts";
import { type TwilioSigningSecrets, isValidTwilioSignature } from "./twilio-signature.ts";

export const TWILIO_WEBHOOK_PATH = "/twilio/sms";
export const EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';

const MAX_WEBHOOK_BYTES = 64 * 1024;
const TWIML_CONTENT_TYPE = "text/xml; charset=utf-8";

export interface TwilioWebhookOptions {
  secrets: TwilioSigningSecrets;
  publicBaseUrl: string;
  pipeline: InboundPipeline;
}

export function createTwilioWebhookHandler(options: TwilioWebhookOptions) {
  const baseUrl = options.publicBaseUrl.replace(/\/+$/, "");

  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const rawBody = await readBody(request, MAX_WEBHOOK_BYTES);
    const params = Object.fromEntries(new URLSearchParams(rawBody));
    const signed = isValidTwilioSignature(options.secrets, {
      signature: headerValue(request, "X-Twilio-Signature"),
      signatureSettings: headerValue(request, "X-Twilio-Webhooks-Signature-Settings"),
      url: `${baseUrl}${request.url ?? ""}`,
      params,
    });
    if (!signed) {
      sendText(response, 403, "text/plain; charset=utf-8", "Invalid Twilio signature");
      return;
    }

    const messageSid = params["MessageSid"];
    const from = params["From"];
    if (!messageSid || !from) {
      sendText(response, 400, "text/plain; charset=utf-8", "MessageSid and From are required");
      return;
    }

    options.pipeline.receive({ id: messageSid, channel: "sms", from, body: params["Body"] ?? "" });
    sendText(response, 200, TWIML_CONTENT_TYPE, EMPTY_TWIML);
  };
}
