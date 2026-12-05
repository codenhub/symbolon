import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createHttpsServer, type Server } from "node:https";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { certificate } from "./certificate";

// Built by the `webServer` command in playwright.config.ts, which runs before any test.
const NODE_MAIN = fileURLToPath(new URL("../../../apps/node/dist/main.js", import.meta.url));
const WORKER_CONFIG = fileURLToPath(new URL("../../../apps/workers/wrangler.jsonc", import.meta.url));
const WRANGLER = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));

/** The builds a journey runs against: the Node.js server, and the Worker under `wrangler dev`. */
export const RUNTIMES = ["node", "worker"] as const;
export type Runtime = (typeof RUNTIMES)[number];

/** A Symbolon of its own for one test: a fresh database, so no test sees another's accounts. */
export interface Instance {
  readonly runtime: Runtime;
  /** The issuer, such as `https://localhost:41234`. */
  readonly origin: string;
  /** The setup token the server printed. */
  readonly setupToken: string;
}

async function freePort(): Promise<number> {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  server.close();
  if (address === null || typeof address === "string") {
    throw new Error("No free port");
  }
  return address.port;
}

/**
 * Resolves with the setup token once the process prints it for this origin; rejects if the process exits first.
 * The line must name the origin: a `wrangler dev` session also prints what other sessions running at the same
 * time log, so it can show another test's token first. Seen with wrangler 4.169 on 2026-12-04.
 */
function setupTokenFrom(child: ChildProcess, origin: string): Promise<string> {
  const line = new RegExp(`Open ${origin.replaceAll(".", "\\.")}/setup .* setup token: (\\S+)\\r?\\n`);
  return new Promise<string>((resolve, reject) => {
    let output = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      output += chunk;
      // Up to the end of the line: wrangler can pass a line on in more than one chunk.
      const match = line.exec(output);
      if (match?.[1] !== undefined) {
        resolve(match[1]);
      }
    });
    // stderr carries the structured log; it is kept only to explain a failed start.
    let errors = "";
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      errors += chunk;
    });
    child.once("exit", (code) =>
      reject(new Error(`Symbolon exited with ${String(code)} before it started:\n${errors}`)),
    );
  });
}

function stopper(child: ChildProcess): () => Promise<void> {
  return async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
  };
}

/**
 * The TLS-terminating reverse proxy an operator puts in front of the Node.js server, which serves plain HTTP.
 * It appends the client's address to `X-Forwarded-For`, so the server runs with SYMBOLON_TRUSTED_PROXIES=1.
 */
async function startProxy(port: number, backend: number): Promise<Server[]> {
  const { key, cert } = certificate();
  const forward = (incoming: IncomingMessage, outgoing: ServerResponse): void => {
    const forwarded = [incoming.headers["x-forwarded-for"], incoming.socket.remoteAddress].filter(Boolean).join(", ");
    const upstream = httpRequest(
      {
        host: "127.0.0.1",
        port: backend,
        method: incoming.method,
        path: incoming.url,
        headers: { ...incoming.headers, "x-forwarded-for": forwarded },
      },
      (response) => {
        outgoing.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(outgoing);
      },
    );
    upstream.on("error", () => outgoing.destroy());
    incoming.pipe(upstream);
  };
  // On both loopback addresses: browsers and Node.js's fetch can each pick either one for `localhost`, and
  // listening on `localhost` binds only the first. Seen in CI's Playwright container (noble) on 2026-12-05,
  // where the app's discovery request was refused at 127.0.0.1 while the browsers reached the proxy.
  const proxies: Server[] = [];
  for (const host of ["127.0.0.1", "::1"]) {
    const proxy = createHttpsServer({ key, cert }, forward);
    proxy.listen(port, host);
    try {
      // oxlint-disable-next-line no-await-in-loop -- each listener must be up, or skipped, before the next.
      await once(proxy, "listening");
      proxies.push(proxy);
    } catch (error) {
      // A host without IPv6 has no ::1 to listen on.
      if (host !== "::1") {
        throw error;
      }
    }
  }
  return proxies;
}

async function startNode(): Promise<{ instance: Instance; stop: () => Promise<void> }> {
  const [port, backend] = [await freePort(), await freePort()];
  const origin = `https://localhost:${port}`;
  const child = spawn(process.execPath, [NODE_MAIN], {
    env: {
      ...process.env,
      SYMBOLON_ISSUER: origin,
      // Made per run, so it is never written down anywhere.
      SYMBOLON_SECRET: randomBytes(32).toString("base64"),
      // Only for the mail server without TLS that the password reset journey sends to.
      SYMBOLON_DEV_MODE: "true",
      SYMBOLON_DATABASE: ":memory:",
      SYMBOLON_PORT: String(backend),
      SYMBOLON_TRUSTED_PROXIES: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const stopServer = stopper(child);
  try {
    const setupToken = await setupTokenFrom(child, origin);
    const proxies = await startProxy(port, backend);
    const stop = async (): Promise<void> => {
      for (const proxy of proxies) {
        proxy.closeAllConnections();
        proxy.close();
      }
      await stopServer();
    };
    return { instance: { runtime: "node", origin, setupToken }, stop };
  } catch (error) {
    await stopServer();
    throw error;
  }
}

async function startWorker(): Promise<{ instance: Instance; stop: () => Promise<void> }> {
  const port = await freePort();
  const origin = `https://localhost:${port}`;
  const { keyPath, certPath } = certificate();
  // A fresh D1 database per instance, and the secret in a file rather than on the command line.
  const dir = mkdtempSync(join(tmpdir(), "symbolon-e2e-worker-"));
  writeFileSync(
    join(dir, ".dev.vars"),
    `SYMBOLON_ISSUER=${origin}\nSYMBOLON_SECRET=${randomBytes(32).toString("base64")}\n`,
  );
  const child = spawn(
    process.execPath,
    [
      WRANGLER,
      "dev",
      "--config",
      WORKER_CONFIG,
      "--env-file",
      join(dir, ".dev.vars"),
      "--persist-to",
      join(dir, "state"),
      "--ip",
      "localhost",
      "--port",
      String(port),
      "--local-protocol",
      "https",
      "--https-key-path",
      keyPath,
      "--https-cert-path",
      certPath,
      "--show-interactive-dev-session=false",
    ],
    {
      env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_LOG: "log" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const stopWorker = stopper(child);
  const stop = async (): Promise<void> => {
    await stopWorker();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  };
  try {
    const token = setupTokenFrom(child, origin);
    // The Worker makes its setup token when the setup page is first opened, and prints it then.
    await waitFor(async () => (await fetch(`${origin}/setup`)).ok, child);
    return { instance: { runtime: "worker", origin, setupToken: await token }, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** Calls `ready` until it answers true, while the process runs. Wrangler takes a few seconds to bundle. */
async function waitFor(ready: () => Promise<boolean>, child: ChildProcess): Promise<void> {
  for (;;) {
    if (child.exitCode !== null) {
      throw new Error("wrangler dev exited before it was ready");
    }
    // oxlint-disable-next-line no-await-in-loop -- polls until the server answers.
    if (await ready().catch(() => false)) {
      return;
    }
    // oxlint-disable-next-line no-await-in-loop -- as above; a connection refused returns at once.
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/**
 * Starts an instance on the runtime and waits until it has printed its setup token.
 *
 * @returns The instance, and a function that stops it.
 */
export async function startInstance(runtime: Runtime): Promise<{ instance: Instance; stop: () => Promise<void> }> {
  return runtime === "node" ? startNode() : startWorker();
}
