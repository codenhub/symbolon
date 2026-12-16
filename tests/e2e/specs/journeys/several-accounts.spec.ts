import { TestApp } from "../../support/app";
import { eachRuntime, expect, setUpOwner, submit, test } from "../../support/fixtures";
import { addUser } from "../../support/users";

eachRuntime(() => {
  test("a browser signs in to two accounts, signs in to an app as the second, and signs only that one out", async ({
    page,
    browser,
    instance,
  }) => {
    const app = await TestApp.start();
    try {
      await setUpOwner(page, instance);
      await page.goto("/admin/apps/new");
      await page.getByLabel("Name", { exact: true }).fill("Test app");
      await page.getByLabel("Redirect URIs", { exact: true }).fill(app.redirectUri);
      await page.getByLabel("Post-logout redirect URIs").fill(app.postLogoutRedirectUri);
      await page.getByRole("button", { name: "Register the app" }).click();
      const clientId = await page.getByLabel("Client ID", { exact: true }).inputValue();
      const secret = await page.getByLabel("Client secret", { exact: true }).inputValue();
      await app.register("@codenhub/oidc", instance.origin, clientId, secret);
      const { user } = await addUser(page, browser, instance, "user@example.com");

      // The owner signs in to the user's account too, from the account switcher, and keeps their own.
      await page.goto("/");
      await page.getByRole("button", { name: "Switch account" }).click();
      await page.getByRole("link", { name: "Use another account" }).click();
      await page.getByLabel("Email").fill(user.email);
      await page.getByLabel("Password", { exact: true }).fill(user.password);
      await submit(page, "Sign in");
      await expect(page).toHaveURL(/\/u\/1\/$/);
      await expect(page.getByRole("heading", { name: "Your account", exact: true })).toBeVisible();
      await expect(page.getByRole("main").getByText(user.email).first()).toBeVisible();

      // The app asks which account; the second one signs in to it.
      await page.goto(`${app.origin}/login`);
      await expect(page.getByRole("heading", { name: "Choose an account" })).toBeVisible();
      await page.getByRole("button", { name: /user@example\.com/ }).click();
      await page.getByRole("button", { name: "Allow" }).click();
      await expect(page.getByText("Signed in as user@example.com")).toBeVisible();

      // Signing out of the app ends the second account's session only; the owner stays signed in.
      await page.getByRole("link", { name: "Sign out of the app" }).click();
      await expect(page.getByRole("heading", { name: "Signed out of the app" })).toBeVisible();
      await page.goto(`${instance.origin}/u/1/`);
      await expect(page).toHaveURL(`${instance.origin}/`);
      await expect(page.getByRole("main").getByText("owner@example.com").first()).toBeVisible();
    } finally {
      await app.stop();
    }
  });
});
