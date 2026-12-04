import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

// Built by the `webServer` command in playwright.config.ts, which runs before any test.
const MAIN = fileURLToPath(new URL("../../../apps/node/dist/main.js", import.meta.url));

/** A Symbolon of its own for one test: a fresh in-memory database, so no test sees another's accounts. */
export interface Instance {
  /** The issuer, such as `http://localhost:41234`. */
  readonly origin: string;
  /** The setup token the server printed when it started. */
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
 * Starts the built Node.js server and waits until it prints its setup token.
 *
 * @returns The instance, and a function that stops it.
 */
export async function startInstance(): Promise<{ instance: Instance; stop: () => Promise<void> }> {
  const port = await freePort();
  const origin = `http://localhost:${port}`;
  const child: ChildProcess = spawn(process.execPath, [MAIN], {
    env: {
      ...process.env,
      SYMBOLON_ISSUER: origin,
      // Made per run, so it is never written down anywhere.
      SYMBOLON_SECRET: randomBytes(32).toString("base64"),
      SYMBOLON_DEV_MODE: "true",
      SYMBOLON_DATABASE: ":memory:",
      SYMBOLON_PORT: String(port),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const stop = async (): Promise<void> => {
    if (child.exitCode === null) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
  };
  try {
    const setupToken = await new Promise<string>((resolve, reject) => {
      let output = "";
      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        output += chunk;
        const match = /setup token: (\S+)/.exec(output);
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
    return { instance: { origin, setupToken }, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
