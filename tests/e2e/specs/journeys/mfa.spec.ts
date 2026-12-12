import { eachRuntime, expect, setUpOwner, signIn, signOut, test } from "../../support/fixtures";
import { totp } from "../../support/totp";

eachRuntime(() => {
  test("a user turns on an authenticator, then needs its code to sign in", async ({ page, instance }) => {
    const owner = await setUpOwner(page, instance);

    await page.goto("/");
    // The whole "Two-step sign-in" row is the link to the setup page.
    await page.getByRole("link", { name: /^Two-step sign-in/ }).click();
    // The key sits in a closed disclosure, for when scanning is not an option.
    await page.getByText("Enter a setup key instead").click();
    // The disclosure opens with an animation; its text reads as empty until the content shows.
    await expect(page.locator("#totp-key")).toBeVisible();
    const key = await page.locator("#totp-key").innerText();
    // Six digits send the form on their own, as authenticator apps' codes do on most sites.
    await page.getByLabel("Enter the code from the app").fill(totp(key));
    await expect(page.getByRole("heading", { name: "Save your recovery codes" })).toBeVisible();
    await page.getByRole("link", { name: "Back to your account" }).click();

    await signOut(page);
    await signIn(page, owner);
    // The password alone is not enough: the code page comes before the account.
    await expect(page.getByRole("heading", { name: "Enter your code" })).toBeVisible();
    // A code the authenticator does not show is refused. One more than a real code is another step's code only
    // by a one-in-a-million chance.
    await page
      .getByLabel("Code", { exact: true })
      .fill(String((Number(totp(key, 1)) + 1) % 1_000_000).padStart(6, "0"));
    await expect(page.getByText("That code is wrong or was already used. Try the newest code.")).toBeVisible();

    // The next step's code: the one that turned the authenticator on cannot be used again.
    await page.getByLabel("Code", { exact: true }).fill(totp(key, 1));
    await expect(page.getByRole("heading", { name: "Your account", exact: true })).toBeVisible();
  });
});
