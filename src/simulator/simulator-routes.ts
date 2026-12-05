import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { MemberDirectory } from "../domain/members.ts";
import { HttpError, readBody, sendJson, sendText } from "../http/http-io.ts";
import type { InboundPipeline } from "../inbound/inbound-pipeline.ts";

const MAX_CHAT_BYTES = 8 * 1024;
const MAX_TEXT_LENGTH = 1000;
const PHONE_PATTERN = /^\+[1-9]\d{7,14}$/;
const CLIENT_MESSAGE_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

const STATIC_FILES: Record<string, { file: string; contentType: string }> = {
  "/": { file: "index.html", contentType: "text/html; charset=utf-8" },
  "/simulator.js": { file: "simulator.js", contentType: "text/javascript; charset=utf-8" },
  "/simulator.css": { file: "simulator.css", contentType: "text/css; charset=utf-8" },
};

export interface ChatRequest {
  from: string;
  text: string;
  messageId: string;
}

export function parseChatRequest(raw: string): ChatRequest {
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new HttpError(400, "Body must be JSON");
  }
  if (typeof payload !== "object" || payload === null) throw new HttpError(400, "Body must be a JSON object");
  const from = "from" in payload ? payload.from : undefined;
  const text = "text" in payload ? payload.text : undefined;
  const messageId = "messageId" in payload ? payload.messageId : undefined;
  if (typeof from !== "string" || !PHONE_PATTERN.test(from)) throw new HttpError(400, "from must be an E.164 phone number");
  if (typeof text !== "string" || text.trim() === "" || text.length > MAX_TEXT_LENGTH) {
    throw new HttpError(400, `text must be 1 to ${MAX_TEXT_LENGTH} characters`);
  }
  if (messageId !== undefined && (typeof messageId !== "string" || !CLIENT_MESSAGE_ID_PATTERN.test(messageId))) {
    throw new HttpError(400, "messageId must be 8 to 64 letters, digits, - or _");
  }
  return { from, text, messageId: `web_${messageId ?? randomUUID()}` };
}

export interface SimulatorOptions {
  pipeline: InboundPipeline;
  members: MemberDirectory;
  plannerName: string;
  publicDirectory: URL;
}

export function createSimulatorRoutes(options: SimulatorOptions) {
  const files = new Map(
    Object.entries(STATIC_FILES).map(([path, { file, contentType }]) => [
      path,
      { contentType, body: readFileSync(new URL(file, options.publicDirectory), "utf8") },
    ]),
  );

  return {
    serveStatic(pathname: string, response: ServerResponse): boolean {
      const file = files.get(pathname);
      if (!file) return false;
      sendText(response, 200, file.contentType, file.body);
      return true;
    },

    members(response: ServerResponse): void {
      sendJson(response, 200, {
        planner: options.plannerName,
        members: options.members.list().map(({ name, phone }) => ({ name, phone })),
      });
    },

    async chat(request: IncomingMessage, response: ServerResponse): Promise<void> {
      const chat = parseChatRequest(await readBody(request, MAX_CHAT_BYTES));
      const result = options.pipeline.receive({ id: chat.messageId, channel: "web", from: chat.from, body: chat.text });
      if (result.duplicate) {
        sendJson(response, 200, {
          messageId: chat.messageId,
          duplicate: true,
          status: result.existing.status,
          reply: result.existing.reply,
        });
        return;
      }
      const outcome = await result.completion;
      sendJson(response, 200, { messageId: chat.messageId, duplicate: false, status: outcome.status, reply: outcome.reply });
    },
  };
}
