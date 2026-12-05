import { ConfigError, createLogger, loadConfig } from "@symbolon/core";
import {
  createHandler,
  ensureSetupToken,
  purgeExpired,
  PURGE_INTERVAL_SECONDS,
  setupTokenNotice,
} from "@symbolon/server";

import { loadNodeConfig } from "./node-config";
import { openStore } from "./open-store";
import { startPurging } from "./purge-timer";
import { serve } from "./serve";
import { sendSmtp } from "./smtp";

// `node main.js migrate` applies pending migrations and exits, for operators who set SYMBOLON_AUTO_MIGRATE=false
// to migrate as a separate step, such as before starting several instances of a new version.
async function migrate(): Promise<void> {
  const store = openStore(loadNodeConfig(process.env).database);
  try {
    await store.migrate();
  } finally {
    await store.close();
  }
  console.log("Symbolon's database is up to date.");
}

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const nodeConfig = loadNodeConfig(process.env);
  const store = openStore(nodeConfig.database);
  if (nodeConfig.autoMigrate) {
    await store.migrate();
  }

  const logger = createLogger((line) => console.error(line));
  // The setup token is printed, never logged as a structured event: the console is the one channel that reaches
  // the operator of a fresh instance, and nobody else (docs/specs/invariants.md, invariant 2).
  const announce = (message: string): void => console.log(message);
  const handler = createHandler({ config, store, logger, announce, smtp: sendSmtp });
  const { server, port } = await serve(handler, {
    origin: new URL(config.issuer).origin,
    port: nodeConfig.port,
    host: nodeConfig.host,
    trustedProxies: nodeConfig.trustedProxies,
  });
  console.log(`Symbolon is listening on port ${port} for ${config.issuer}${config.isDevMode ? " (dev mode)" : ""}`);
  const setupToken = await ensureSetupToken(store, Math.floor(Date.now() / 1000));
  if (setupToken !== undefined) {
    announce(setupTokenNotice(config.issuer, setupToken));
  }

  // Every instance purges; a purge is safe to run from several at once.
  const stopPurging = startPurging({
    purge: async (now) => purgeExpired(store, now),
    logger,
    every: PURGE_INTERVAL_SECONDS,
  });

  const shutdown = (): void => {
    stopPurging();
    server.close(() => {
      void store.close();
    });
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

// `node main.js` serves, `node main.js migrate` migrates, and anything else is refused, so a mistyped
// `migrat` does not start a server, and on a new release migrate the database, when the operator meant to wait.
const command = process.argv[2];
if (command !== undefined && command !== "migrate") {
  console.error("Unknown command. Run `node main.js` to start the server, or `node main.js migrate` to migrate.");
  process.exit(1);
}

try {
  await (command === "migrate" ? migrate() : main());
} catch (error) {
  // A ConfigError names variables, never values, so it is safe to print whole. Anything else is printed as
  // its name and message only, without its properties, which for a driver error can include the connection
  // options and their password.
  console.error(error instanceof ConfigError ? error.message : `Symbolon failed to start: ${String(error)}`);
  process.exit(1);
}
