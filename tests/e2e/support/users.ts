import type { Browser, Page } from "@playwright/test";

import { expect, newDevice, newPassword, signIn, type Account } from "./fixtures";
import type { Instance } from "./instance";

/**
 * Adds a user from the dashboard, as a signed-in admin, and hands them their password link in a browser of
 * their own, where they choose a password and sign in.
 *
 * @returns The user's account and their signed-in page.
 */
export async function addUser(
  admin: Page,
  browser: Browser,
  instance: Instance,
  email: string,
): Promise<{ user: Account; page: Page }> {
  await admin.goto("/admin/users/new");
  await admin.getByLabel("Email").fill(email);
  await admin.getByRole("button", { name: "Add user", exact: true }).click();
  const link = await admin.getByLabel("Password link").inputValue();

  const page = await newDevice(browser, instance);
  const user = { email, password: newPassword() };
  await page.goto(link);
  await page.getByLabel("New password").fill(user.password);
  await page.getByLabel("Repeat the password").fill(user.password);
  await page.getByRole("button", { name: "Set the password" }).click();
  await expect(page.getByRole("heading", { name: "Password set" })).toBeVisible();
  await signIn(page, user);
  await expect(page.getByRole("heading", { name: "Your account", exact: true })).toBeVisible();
  return { user, page };
}
