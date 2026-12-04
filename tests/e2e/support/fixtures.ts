import { randomBytes } from "node:crypto";

import { test as base, expect, type Page } from "@playwright/test";

import { startInstance, type Instance } from "./instance";
import { Mailbox } from "./mailbox";

export { expect };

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
 * Each journey gets its own Symbolon, with an empty database, and a page whose relative URLs go to it.
 * `mailbox` is started only by the journeys that read email.
 */
export const test = base.extend<{ instance: Instance; mailbox: Mailbox; webkitOverHttp: void }>({
  // WebKit keeps the `Secure` session and CSRF cookies an http://localhost issuer sets but never sends them
  // back, so no journey gets past its first form there; over HTTPS it sends them (codenhub/symbolon#78). Seen
  // with Playwright WebKit 27.2 (v2388) on 2026-12-03.
  webkitOverHttp: [
    async ({ browserName }, use, testInfo) => {
      testInfo.skip(browserName === "webkit", "WebKit does not send Secure cookies to http://localhost");
      await use();
    },
    { auto: true },
  ],
  // oxlint-disable-next-line no-empty-pattern -- Playwright reads the fixtures a fixture needs from this pattern.
  instance: async ({}, use) => {
    const { instance, stop } = await startInstance();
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
  await page.getByLabel("Repeat the password").fill(owner.password);
  await page.getByRole("button", { name: "Create the owner account" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  return owner;
}

/** Signs in on the sign-in page. */
export async function signIn(page: Page, account: Account): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
}
