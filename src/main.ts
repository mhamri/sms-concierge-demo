import { createApp } from "./app.ts";
import { ConfigError, loadConfig } from "./config.ts";
import { describeError, jsonLogger } from "./logger.ts";

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const app = createApp(config);
  const { port } = await app.start();
  if (config.simulatorEnabled) console.log(`Web chat simulator: http://${config.host}:${port}/`);

  const shutdown = (signal: string) => {
    jsonLogger.info("server.stopping", { signal });
    app.close().then(
      () => process.exit(0),
      (error: unknown) => {
        jsonLogger.error("server.stop_failed", { error: describeError(error) });
        process.exit(1);
      },
    );
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((error: unknown) => {
  if (error instanceof ConfigError) console.error(error.message);
  else jsonLogger.error("server.start_failed", { error: describeError(error) });
  process.exit(1);
});
