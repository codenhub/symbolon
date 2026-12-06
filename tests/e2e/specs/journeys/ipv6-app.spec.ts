import { TestApp } from "../../support/app";
import { eachRuntime, expect, setUpOwner, test } from "../../support/fixtures";

// A policy cannot name an app at an IPv6 address, so the pages leave form-action out for it (#90). With the
// app's origin in form-action, Chromium and WebKit drop that source and block the redirect to the app that follows
// the consent form; Firefox follows it either way (Playwright 2026-12-05). Both runtimes serve the same pages, so
// Node.js alone covers it.
eachRuntime(() => {
  test("an app at an IPv6 address gets its callback after the user agrees", async ({ page, instance }) => {
    const app = await TestApp.start("::1");
    try {
      await setUpOwner(page, instance);
      await page.goto("/admin/apps/new");
      await page.getByLabel("Name", { exact: true }).fill("Test app");
      await page.getByLabel("Redirect URIs", { exact: true }).fill(app.redirectUri);
      await page.getByRole("button", { name: "Register the app" }).click();
      await expect(page.getByRole("heading", { name: "App registered" })).toBeVisible();
      const clientId = await page.getByLabel("Client ID", { exact: true }).inputValue();
      const secret = await page.getByLabel("Client secret", { exact: true }).inputValue();
      await app.register("@codenhub/oidc", instance.origin, clientId, secret);

      await page.goto(`${app.origin}/login`);
      await page.getByRole("button", { name: "Allow" }).click();

      await expect(page.getByRole("heading", { name: "Welcome to the app" })).toBeVisible();
      expect(page.url().startsWith(`${app.redirectUri}?`)).toBe(true);
    } finally {
      await app.stop();
    }
  });
}, ["node"]);
