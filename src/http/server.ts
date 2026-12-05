import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import { type Logger, describeError } from "../logger.ts";
import { HttpError, sendJson, sendText } from "./http-io.ts";

export type RouteHandler = (request: IncomingMessage, response: ServerResponse) => void | Promise<void>;

export interface Routes {
  post: Record<string, RouteHandler>;
  get: Record<string, RouteHandler>;
  fallbackGet?: (pathname: string, response: ServerResponse) => boolean;
}

export function createHttpServer(routes: Routes, logger: Logger): Server {
  return createServer((request, response) => {
    void handle(routes, request, response).catch((error: unknown) => {
      if (error instanceof HttpError) {
        sendJson(response, error.status, { error: error.message });
        return;
      }
      logger.error("http.unhandled", { path: request.url, error: describeError(error) });
      if (!response.headersSent) sendJson(response, 500, { error: "Internal server error" });
      else response.end();
    });
  });
}

async function handle(routes: Routes, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
  const table = request.method === "POST" ? routes.post : request.method === "GET" ? routes.get : undefined;
  const handler = table?.[pathname];
  if (handler) {
    await handler(request, response);
    return;
  }
  if (request.method === "GET" && routes.fallbackGet?.(pathname, response)) return;
  sendText(response, 404, "text/plain; charset=utf-8", "Not found");
}
