import { expect, setUpOwner, signIn, test } from "../../support/fixtures";

test("the owner sets up a fresh instance, signs out and signs back in", async ({ page, instance }) => {
  const owner = await setUpOwner(page, instance);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  // The session is gone, not just the page: the start page sends the browser back to sign in.
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/);

  await signIn(page, owner);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Your account" })).toBeVisible();
  await expect(page.getByText(owner.email).first()).toBeVisible();
});
