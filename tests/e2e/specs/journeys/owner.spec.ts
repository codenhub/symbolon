import { eachRuntime, expect, setUpOwner, signIn, signOut, test } from "../../support/fixtures";

eachRuntime(() => {
  test("the owner sets up a fresh instance, signs out and signs back in", async ({ page, instance }) => {
    const owner = await setUpOwner(page, instance);

    await signOut(page);
    // The session is gone, not just the page: the start page sends the browser back to sign in.
    await page.goto("/");
    await expect(page).toHaveURL(/\/login/);

    await signIn(page, owner);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Your account", exact: true })).toBeVisible();
    await expect(page.getByRole("main").getByText(owner.email).first()).toBeVisible();
  });
});
