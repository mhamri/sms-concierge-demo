export interface Logger {
  info(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
}

export const jsonLogger: Logger = {
  info: (event, fields) => console.log(JSON.stringify({ level: "info", event, ...fields })),
  error: (event, fields) => console.error(JSON.stringify({ level: "error", event, ...fields })),
};

export const silentLogger: Logger = {
  info: () => {},
  error: () => {},
};

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
