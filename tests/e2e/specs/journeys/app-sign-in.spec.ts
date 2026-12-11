import { LIBRARIES, TestApp } from "../../support/app";
import { eachRuntime, expect, setUpOwner, test } from "../../support/fixtures";
import { addUser } from "../../support/users";

eachRuntime(() => {
  for (const library of LIBRARIES) {
    test(`an app signs a user in with ${library}, gets their tokens and signs them out`, async ({
      page,
      browser,
      instance,
    }) => {
      const app = await TestApp.start();
      try {
        // An admin registers the app, as its developer would ask them to.
        await setUpOwner(page, instance);
        await page.goto("/admin/apps/new");
        await page.getByLabel("Name", { exact: true }).fill("Test app");
        await page.getByLabel("Redirect URIs", { exact: true }).fill(app.redirectUri);
        await page.getByText("Optional settings", { exact: true }).click();
        await page.getByLabel("Post-logout redirect URIs").fill(app.postLogoutRedirectUri);
        await page.getByRole("button", { name: "Register the app" }).click();
        await expect(page.getByRole("heading", { name: "App registered" })).toBeVisible();
        const clientId = await page.getByLabel("Client ID", { exact: true }).inputValue();
        const secret = await page.getByLabel("Client secret", { exact: true }).inputValue();
        await app.register(library, instance.origin, clientId, secret);

        const { page: user } = await addUser(page, browser, instance, "user@example.com");

        // The user, already signed in to Symbolon, opens the app and is asked to agree once.
        await user.goto(`${app.origin}/login`);
        await expect(user.getByRole("heading", { name: "Allow Test app to use your account?" })).toBeVisible();
        await expect(user.getByText("See your email address")).toBeVisible();
        await user.getByRole("button", { name: "Allow" }).click();

        // Back in the app, which exchanged the code, verified the ID token and read the email from userinfo.
        await expect(user.getByRole("heading", { name: "Welcome to the app" })).toBeVisible();
        await expect(user.getByText("Signed in as user@example.com")).toBeVisible();

        // Signing out of the app signs the user out of Symbolon too, then returns them to the app. The app sends
        // its ID token along, so Symbolon need not ask the user to confirm.
        await user.getByRole("link", { name: "Sign out of the app" }).click();
        await expect(user.getByRole("heading", { name: "Signed out of the app" })).toBeVisible();
        await user.goto(`${instance.origin}/`);
        await expect(user).toHaveURL(/\/login/);
      } finally {
        await app.stop();
      }
    });
  }
});
