import {
  randomId,
  totpCode,
  totpStep,
  type MailMessage,
  type PasswordHasher,
  type SmtpServer,
  type Store,
  type User,
} from "@symbolon/core";
import { createSqliteStore } from "@symbolon/store-sqlite";

import { createHandler, type Handler } from "../src/create-handler";

export const ISSUER = "https://id.example.com";
export const START = 1_800_000_000;
/** The password of every test user: a test value, never a real one. */
export const PASSWORD = "correct horse battery";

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
  /** The requests the instance sent, such as back-channel logouts, which `respond` answers. */
  readonly sent: Request[];
  respond: (request: Request) => Promise<Response>;
  /** The mail sent through the SMTP server, which `smtp` answers. */
  readonly mail: MailMessage[];
  smtp: (server: SmtpServer, message: MailMessage) => Promise<void>;
  /** What the instance logged, by event name. */
  readonly logged: { event: string; fields: Record<string, unknown> }[];
  /** The handler without {@link Instance.handler}'s wait for the work a request leaves for after its response. */
  readonly respondNow: Handler;
}

export async function instance(): Promise<Instance> {
  const store = createSqliteStore({ path: ":memory:" });
  await store.migrate();
  const clock = { now: START };
  const hasher = countingHasher();
  const announced: string[] = [];
  const sent: Request[] = [];
  const outbound = { respond: async (_request: Request) => new Response(null, { status: 200 }) };
  const mail: MailMessage[] = [];
  const logged: { event: string; fields: Record<string, unknown> }[] = [];
  const mailServer = {
    smtp: async (_server: SmtpServer, message: MailMessage): Promise<void> => {
      mail.push(message);
    },
  };
  const respondNow = createHandler({
    config: { issuer: ISSUER, secret: "s".repeat(44), isDevMode: false },
    store,
    logger: {
      error: (event, fields = {}) => {
        logged.push({ event, fields });
      },
    },
    smtp: (server, message) => mailServer.smtp(server, message),
    announce: (message) => announced.push(message),
    hasher,
    now: () => clock.now,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      sent.push(request);
      return outbound.respond(request);
    },
  });
  // Waits for the work a request leaves for after its response, such as mail, so a test sees its effects.
  const handler: Handler = async (request, client) => {
    const pending: Promise<unknown>[] = [];
    const response = await respondNow(request, { ...client, waitUntil: (work) => pending.push(work) });
    await Promise.all(pending);
    return response;
  };
  return {
    store,
    handler,
    respondNow,
    mail,
    logged,
    clock,
    hasher,
    announced,
    sent,
    get respond() {
      return outbound.respond;
    },
    set respond(value) {
      outbound.respond = value;
    },
    get smtp() {
      return mailServer.smtp;
    },
    set smtp(value) {
      mailServer.smtp = value;
    },
  };
}

/** Sets mail up to go through the test SMTP server, which records it in {@link Instance.mail}. */
export async function setUpMail(app: Instance): Promise<void> {
  await app.store.settings.set("mail", {
    provider: "smtp",
    from: "id@example.com",
    host: "smtp.example.com",
    port: 587,
    security: "starttls",
    username: "",
  });
}

/** The path and query of the one link on the instance an email carries, in its text. */
export function linkIn(message: MailMessage | undefined): string {
  const text = message?.text ?? "";
  const start = text.indexOf(`${ISSUER}/`);
  if (start === -1) {
    throw new Error("The email has no link.");
  }
  const [link = ""] = text.slice(start + ISSUER.length).split(/\s/);
  return link;
}

type FormFields = Record<string, string | readonly string[]>;

/** A browser: keeps the cookies an instance sets, and sends them back as a browser would. */
export class Browser {
  readonly cookies = new Map<string, string>();
  readonly #handler: Handler;
  readonly #ip: string | undefined;

  /** @param ip - The address the requests come from, as the runtime would determine it; unknown by default. */
  constructor(handler: Handler, ip?: string) {
    this.#handler = handler;
    this.#ip = ip;
  }

  async get(path: string, headers: Record<string, string> = {}): Promise<Response> {
    return this.#send(new Request(`${ISSUER}${path}`, { headers: this.#headers(headers) }));
  }

  /** Posts a form; a field given a list is sent once per value, as checkboxes are. */
  async post(path: string, fields: FormFields, headers: Record<string, string> = {}): Promise<Response> {
    const body = new URLSearchParams();
    for (const [name, value] of Object.entries(fields)) {
      for (const each of typeof value === "string" ? [value] : value) {
        body.append(name, each);
      }
    }
    return this.#send(
      new Request(`${ISSUER}${path}`, {
        method: "POST",
        headers: this.#headers({ "Content-Type": "application/x-www-form-urlencoded", ...headers }),
        body: body.toString(),
      }),
    );
  }

  /** Posts a `multipart/form-data` form with files, as a browser sends a file input. */
  async upload(
    path: string,
    fields: Record<string, string>,
    files: Record<string, { readonly bytes: Uint8Array<ArrayBuffer>; readonly name: string; readonly type: string }>,
  ): Promise<Response> {
    const body = new FormData();
    for (const [name, value] of Object.entries(fields)) {
      body.append(name, value);
    }
    for (const [name, file] of Object.entries(files)) {
      body.append(name, new File([file.bytes], file.name, { type: file.type }));
    }
    return this.#send(new Request(`${ISSUER}${path}`, { method: "POST", headers: this.#headers({}), body }));
  }

  /** Gets a page and posts its form back with the token the page carried, as a person filling it in would. */
  async submit(path: string, fields: FormFields, action = path): Promise<Response> {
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
    const response = await this.#handler(request, { ip: this.#ip });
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

/** Adds an active user, `member@example.com` unless overridden, with {@link PASSWORD}. */
export async function addUser(
  { store, hasher }: Instance,
  overrides: Partial<User> = {},
  hash?: string,
): Promise<User> {
  const user: User = {
    id: randomId(),
    email: "member@example.com",
    isEmailVerified: true,
    name: "Member",
    status: "active",
    createdAt: START,
    updatedAt: START,
    ...overrides,
  };
  await store.users.create(user, hash ?? (await hasher.hash(PASSWORD)), [], {
    id: randomId(),
    at: START,
    action: "user.created",
    actor: { type: "system" },
  });
  return user;
}

/** Signs in through the login page, as a person would. */
export async function signIn(browser: Browser, email: string, password = PASSWORD, next = "/"): Promise<Response> {
  return browser.submit(`/login?next=${encodeURIComponent(next)}`, { email, password, next }, "/login");
}

/** The recovery codes a page shows. */
export function recoveryCodesOf(page: string): string[] {
  return [...page.matchAll(/<code class="code">([a-z2-7]{5}-[a-z2-7]{5})<[/]code>/g)].map((match) => match[1] ?? "");
}

/** The code an authenticator with this secret shows at the instance's time. */
export async function codeAt(app: Instance, secret: string): Promise<string> {
  return totpCode(secret, totpStep(app.clock.now));
}

/**
 * Sets up an authenticator through the account page of a signed-in browser, as a person would, and moves the
 * clock past the code it used, so the next code differs.
 *
 * @returns The authenticator's secret and the recovery codes shown.
 */
export async function enroll(app: Instance, browser: Browser): Promise<{ secret: string; codes: string[] }> {
  const page = await (await browser.get("/account/mfa/setup")).text();
  const secret = /id="totp-key">([^<]+)</.exec(page)?.[1]?.replaceAll(" ", "");
  if (secret === undefined) {
    throw new Error("The setup page shows no key.");
  }
  const response = await browser.post("/account/mfa/setup", { csrf: csrfOf(page), code: await codeAt(app, secret) });
  if (response.status !== 200) {
    throw new Error(`Setting up the authenticator answered ${response.status}.`);
  }
  app.clock.now += 30;
  return { secret, codes: recoveryCodesOf(await response.text()) };
}

/** Enters a code on the page a password step sent the browser to. */
export async function enterCode(browser: Browser, location: string, code: string): Promise<Response> {
  const signIn = new URL(location, ISSUER).searchParams.get("sign_in") ?? "";
  const page = await browser.get(location);
  const action = new URL(location, ISSUER).pathname;
  return browser.post(action, { csrf: csrfOf(await page.text()), sign_in: signIn, code });
}
