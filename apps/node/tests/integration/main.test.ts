import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import * as esbuild from "esbuild";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

// The server's entry point, run as an operator runs it: bundled as `pnpm build` bundles it, in its own process.
const ENTRY = fileURLToPath(new URL("../../src/main.ts", import.meta.url));
const ISSUER = "https://id.example.com";

let dir: string;
let mainJs: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "symbolon-main-"));
  mainJs = join(dir, "main.js");
  await esbuild.build({
    entryPoints: [ENTRY],
    outfile: mainJs,
    bundle: true,
    platform: "node",
    format: "esm",
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    logLevel: "silent",
  });
}, 60_000);

const children = new Set<ChildProcess>();

// A server a failed test left running holds its database open, which Windows will not delete.
afterEach(async () => {
  await Promise.all(
    [...children].map(async (child) => {
      if (child.exitCode === null && child.signalCode === null) {
        const exit = new Promise((resolve) => child.once("exit", resolve));
        child.kill();
        await exit;
      }
    }),
  );
  children.clear();
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

interface Exit {
  readonly code: number | null;
  readonly output: string;
}

/** A port nothing listens on now. SYMBOLON_PORT takes 1 to 65535, so 0 cannot ask the system for one. */
async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function start(args: readonly string[], env: Readonly<Record<string, string>>): Promise<ChildProcess> {
  const child = spawn(process.execPath, [mainJs, ...args], {
    // Only what the test sets, so a developer's own SYMBOLON_* variables do not change the outcome.
    env: {
      PATH: process.env.PATH ?? "",
      SYMBOLON_ISSUER: ISSUER,
      SYMBOLON_SECRET: crypto.randomUUID().repeat(2),
      SYMBOLON_PORT: String(await freePort()),
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.add(child);
  return child;
}

function exited(child: ChildProcess): Promise<Exit> {
  let output = "";
  child.stdout?.on("data", (chunk: Buffer) => (output += chunk.toString()));
  child.stderr?.on("data", (chunk: Buffer) => (output += chunk.toString()));
  return new Promise((resolve) => child.once("exit", (code) => resolve({ code, output })));
}

async function run(args: readonly string[], env: Readonly<Record<string, string>> = {}): Promise<Exit> {
  return exited(await start(args, env));
}

/** Resolves once the server says it is listening, with the port it chose. */
function listening(child: ChildProcess): Promise<number> {
  return new Promise((resolve, reject) => {
    let output = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      const port = /listening on port (\d+)/.exec(output)?.[1];
      if (port !== undefined) {
        resolve(Number(port));
      }
    });
    child.once("exit", (code) => reject(new Error(`The server exited with ${code} before listening`)));
  });
}

function databasePath(name: string): string {
  return join(dir, `${name}.db`);
}

function appliedMigrations(path: string): string[] {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    const table = database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'symbolon_migrations'")
      .get();
    if (table === undefined) {
      return [];
    }
    return database
      .prepare("SELECT id FROM symbolon_migrations ORDER BY id")
      .all()
      .map((row) => String(row.id));
  } finally {
    database.close();
  }
}

describe("node main.js", () => {
  it("shouldRefuseAnUnknownCommandWithoutStarting", async () => {
    const database = databasePath("unknown");

    const { code, output } = await run(["migrat"], { SYMBOLON_DATABASE: database });

    expect(code).toBe(1);
    expect(output).toMatch(/Unknown command/);
    expect(output).not.toMatch(/listening/);
    expect(existsSync(database)).toBe(false);
  });

  it("shouldApplyEveryMigrationAndExitWithMigrate", async () => {
    const database = databasePath("migrate");

    const { code, output } = await run(["migrate"], { SYMBOLON_DATABASE: database });

    expect(code).toBe(0);
    expect(output).toMatch(/up to date/);
    expect(appliedMigrations(database).length).toBeGreaterThan(0);
  });

  it("shouldNotMigrateOnStartWhenAutoMigrateIsFalse", async () => {
    const database = databasePath("no-auto");

    const server = await start([], { SYMBOLON_DATABASE: database, SYMBOLON_AUTO_MIGRATE: "false" });
    const result = exited(server);
    await listening(server);
    server.kill();
    await result;

    expect(appliedMigrations(database)).toEqual([]);
  });

  it.skipIf(process.platform === "win32")(
    "shouldStopServingAndExitOnSigterm",
    async () => {
      const server = await start([], { SYMBOLON_DATABASE: databasePath("shutdown") });
      const result = exited(server);
      const port = await listening(server);
      expect((await fetch(`http://127.0.0.1:${port}/healthz`)).status).toBe(200);

      server.kill("SIGTERM");

      expect((await result).code).toBe(0);
      await expect(fetch(`http://127.0.0.1:${port}/healthz`)).rejects.toThrow(/fetch failed/);
    },
    15_000,
  );
});
