import { createLogger, loadConfig } from "@symbolon/core";
import type { Store } from "@symbolon/core";
import { createHandler, purgeExpired, type Handler } from "@symbolon/server";
import { createD1Store, type D1DatabaseLike } from "@symbolon/store-d1";

/** The Worker's bindings: wrangler.jsonc declares `DB` and the variables; `SYMBOLON_SECRET` is a secret. */
export interface Env {
  /** The D1 database. */
  readonly DB: D1DatabaseLike;
  /** Every variable and secret, read by `loadConfig`. */
  readonly [name: string]: unknown;
}

/** The part of the Worker's `ExecutionContext` it uses. */
interface WaitUntil {
  waitUntil(promise: Promise<unknown>): void;
}

// One handler per isolate. Migrating on the first request is cheap once the schema is current: one read of
// the migrations table.
let ready: Promise<Instance> | undefined;

interface Instance {
  readonly handler: Handler;
  readonly store: Store;
}

// Workers Logs collects what the Worker writes to the console.
const logger = createLogger((line) => console.error(line));

async function init(env: Env): Promise<Instance> {
  const config = loadConfig(env);
  const store = createD1Store(env.DB);
  await store.migrate();
  // Workers Logs is the operator's console: the setup token goes there, as a plain line (invariant 2).
  return { handler: createHandler({ config, store, logger, announce: (message) => console.log(message) }), store };
}

async function instance(env: Env): Promise<Instance> {
  ready ??= init(env);
  try {
    return await ready;
  } catch (error) {
    // Try again next time, after the operator fixes the configuration or the database.
    ready = undefined;
    throw error;
  }
}

export default {
  async fetch(request: Request, env: Env, context: WaitUntil): Promise<Response> {
    let handler: Handler;
    try {
      ({ handler } = await instance(env));
    } catch (error) {
      // A ConfigError names variables, never values (invariant 2).
      logger.error("startup_failed", { error });
      return new Response(null, { status: 500 });
    }
    // Cloudflare sets it from the connection; a client cannot.
    return handler(request, {
      ip: request.headers.get("CF-Connecting-IP") ?? undefined,
      // Mail goes out after the response; this keeps the Worker running until it has.
      waitUntil: (work) => context.waitUntil(work),
    });
  },

  // The cron trigger in wrangler.jsonc runs it every hour.
  async scheduled(controller: { readonly scheduledTime: number }, env: Env): Promise<void> {
    let store: Store;
    try {
      ({ store } = await instance(env));
    } catch (error) {
      // The same event as a request that finds the instance unable to start, so one alert covers both.
      logger.error("startup_failed", { error });
      throw error;
    }
    try {
      await purgeExpired(store, Math.floor(controller.scheduledTime / 1000));
    } catch (error) {
      logger.error("purge_failed", { error });
      throw error;
    }
  },
};
