import { randomBytes } from "node:crypto";

import { test as base, expect, type Browser, type Page } from "@playwright/test";

import { RUNTIMES, startInstance, type Instance, type Runtime } from "./instance";
import { Mailbox } from "./mailbox";

export { expect };

/**
 * Defines a journey's tests once per runtime, in a `describe` block named after it, inside each browser's
 * project, so the CI job of each engine runs both.
 */
export function eachRuntime(define: (runtime: Runtime) => void, runtimes: readonly Runtime[] = RUNTIMES): void {
  for (const runtime of runtimes) {
    test.describe(runtime, () => {
      test.use({ runtime });
      define(runtime);
    });
  }
}

/** A made-up password, new on every run, so none is written in the repository. */
export function newPassword(): string {
  return randomBytes(18).toString("base64url");
}

/** An account a journey signs in with. */
export interface Account {
  readonly email: string;
  readonly password: string;
}

/**
 * Each journey gets its own Symbolon, on the runtime its `describe` block chose, with an empty database and a
 * page whose relative URLs go to it. `mailbox` is started only by the journeys that read email.
 */
export const test = base.extend<{ runtime: Runtime; instance: Instance; mailbox: Mailbox }>({
  runtime: ["node", { option: true }],
  instance: async ({ runtime }, use) => {
    const { instance, stop } = await startInstance(runtime);
    try {
      await use(instance);
    } finally {
      await stop();
    }
  },
  baseURL: async ({ instance }, use) => {
    await use(instance.origin);
  },
  // oxlint-disable-next-line no-empty-pattern -- Playwright reads the fixtures a fixture needs from this pattern.
  mailbox: async ({}, use) => {
    const mailbox = await Mailbox.start();
    try {
      await use(mailbox);
    } finally {
      await mailbox.stop();
    }
  },
});

/** Creates the owner on the setup page, as the operator of a fresh instance does, and leaves them signed in. */
export async function setUpOwner(page: Page, instance: Instance): Promise<Account> {
  const owner = { email: "owner@example.com", password: newPassword() };
  await page.goto("/setup");
  await page.getByLabel("Setup token").fill(instance.setupToken);
  await page.getByLabel("Email").fill(owner.email);
  await page.getByLabel("Password", { exact: true }).fill(owner.password);
  await page.getByLabel("Confirm password").fill(owner.password);
  await page.getByRole("button", { name: "Create the owner account" }).click();
  await expect(page.getByRole("heading", { name: "Your account", exact: true })).toBeVisible();
  return owner;
}

/** A second browser of its own, such as another device of the same user, on the instance. */
export async function newDevice(browser: Browser, instance: Instance): Promise<Page> {
  const context = await browser.newContext({ baseURL: instance.origin, ignoreHTTPSErrors: true });
  return context.newPage();
}

/**
 * Clicks a button that posts a form and waits for the server's answer, so the next `goto` cannot cancel the
 * post: WebKit drops a form post that a navigation started right after the click overtakes.
 */
export async function submit(page: Page, button: string): Promise<void> {
  await Promise.all([
    page.waitForResponse((response) => response.request().method() === "POST"),
    page.getByRole("button", { name: button, exact: true }).click(),
  ]);
}

/** Signs in on the sign-in page, whether or not the password is right. */
export async function signIn(page: Page, account: Account): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(account.password);
  await submit(page, "Sign in");
}

/** Signs out from the signed-in layout's account menu. */
export async function signOut(page: Page): Promise<void> {
  await page.getByRole("button", { name: /^Account menu/ }).click();
  await submit(page, "Sign out");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
}
