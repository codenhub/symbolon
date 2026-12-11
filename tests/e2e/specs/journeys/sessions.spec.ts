import { eachRuntime, expect, newDevice, setUpOwner, signIn, test } from "../../support/fixtures";
import { addUser } from "../../support/users";

eachRuntime(() => {
  test("signing out everywhere else ends the session on the other device", async ({ page, browser, instance }) => {
    const owner = await setUpOwner(page, instance);
    const laptop = await newDevice(browser, instance);
    await signIn(laptop, owner);
    await expect(laptop.getByRole("heading", { name: "Your account", exact: true })).toBeVisible();

    await page.goto("/");
    await page.getByRole("button", { name: "Sign out everywhere else" }).click();
    // The page asks first, in a dialog.
    await page.getByRole("dialog").getByRole("button", { name: "Sign out the others" }).click();
    await expect(page.getByText("Signed out of every other device.")).toBeVisible();

    await laptop.reload();
    await expect(laptop).toHaveURL(/\/login/);
    // The device that asked stays signed in.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Your account", exact: true })).toBeVisible();
  });

  test("an admin ending a user's sessions signs the user out", async ({ page, browser, instance }) => {
    await setUpOwner(page, instance);
    const { page: userPage } = await addUser(page, browser, instance, "user@example.com");

    await page.goto("/admin/users");
    await page.getByRole("link", { name: "user@example.com" }).click();
    // The user's destructive actions are in the "…" menu, and each asks first, in a dialog.
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("link", { name: "End every session" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "End every session" }).click();
    await expect(page.getByText("Every session of this user ended.")).toBeVisible();

    await userPage.reload();
    await expect(userPage).toHaveURL(/\/login/);
  });
});
