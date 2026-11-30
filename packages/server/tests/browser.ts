import type { PasswordHasher, Store } from "@symbolon/core";
import { createSqliteStore } from "@symbolon/store-sqlite";

import { createHandler, type Handler } from "../src/create-handler";

export const ISSUER = "https://id.example.com";
export const START = 1_800_000_000;

/**
 * A hasher that tells hashes apart without the cost of a real one, and counts the checks, so a test can see
 * that a missing account is checked like a real one. Test values only.
 */
export function countingHasher(): PasswordHasher & { checked: string[] } {
  const checked: string[] = [];
  return {
    checked,
    async hash(password) {
      return `$test$v2$${password}`;
    },
    async verify(password, encoded) {
      checked.push(encoded);
      const [, , version, stored] = encoded.split("$");
      return { isMatch: stored === password, needsRehash: version !== "v2" };
    },
  };
}

/** An instance on an in-memory store, with a clock the test moves. */
export interface Instance {
  readonly store: Store;
  readonly handler: Handler;
  readonly clock: { now: number };
  readonly hasher: ReturnType<typeof countingHasher>;
  readonly announced: string[];
}

export async function instance(): Promise<Instance> {
  const store = createSqliteStore({ path: ":memory:" });
  await store.migrate();
  const clock = { now: START };
  const hasher = countingHasher();
  const announced: string[] = [];
  const handler = createHandler({
    config: { issuer: ISSUER, secret: "s".repeat(44), isDevMode: false },
    store,
    logger: { error: () => {} },
    announce: (message) => announced.push(message),
    hasher,
    now: () => clock.now,
  });
  return { store, handler, clock, hasher, announced };
}

/** A browser: keeps the cookies an instance sets, and sends them back as a browser would. */
export class Browser {
  readonly cookies = new Map<string, string>();
  readonly #handler: Handler;

  constructor(handler: Handler) {
    this.#handler = handler;
  }

  async get(path: string, headers: Record<string, string> = {}): Promise<Response> {
    return this.#send(new Request(`${ISSUER}${path}`, { headers: this.#headers(headers) }));
  }

  async post(path: string, fields: Record<string, string>, headers: Record<string, string> = {}): Promise<Response> {
    return this.#send(
      new Request(`${ISSUER}${path}`, {
        method: "POST",
        headers: this.#headers({ "Content-Type": "application/x-www-form-urlencoded", ...headers }),
        body: new URLSearchParams(fields).toString(),
      }),
    );
  }

  /** Gets a page and posts its form back with the token the page carried, as a person filling it in would. */
  async submit(path: string, fields: Record<string, string>, action = path): Promise<Response> {
    const page = await this.get(path);
    return this.post(action, { csrf: csrfOf(await page.text()), ...fields });
  }

  #headers(extra: Record<string, string>): Headers {
    const headers = new Headers({ "Sec-Fetch-Site": "same-origin", ...extra });
    if (this.cookies.size > 0) {
      headers.set("Cookie", [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "));
    }
    return headers;
  }

  async #send(request: Request): Promise<Response> {
    const response = await this.#handler(request);
    for (const header of response.headers.getSetCookie()) {
      const [pair = ""] = header.split(";");
      const [name = "", value = ""] = pair.split("=");
      if (/Max-Age=0\b/.test(header)) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
    return response;
  }
}

/** The CSRF token in a page's forms. */
export function csrfOf(page: string): string {
  const match = /name="csrf" value="([^"]+)"/.exec(page);
  if (match?.[1] === undefined) {
    throw new Error("The page has no CSRF token.");
  }
  return match[1];
}
