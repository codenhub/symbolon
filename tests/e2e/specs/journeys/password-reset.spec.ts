import { eachRuntime, expect, newPassword, setUpOwner, signIn, signOut, test } from "../../support/fixtures";

// Node.js only: the Worker cannot open the SMTP connection this test captures mail on, and sends only through
// Resend or Postmark, at their real addresses.
eachRuntime(() => {
  test("a user who forgot their password resets it from the emailed link", async ({ page, instance, mailbox }) => {
    const owner = await setUpOwner(page, instance);

    // The owner points the instance at the test's mail server.
    await page.goto("/admin/settings");
    const mail = page.locator('form[action="/admin/settings/mail"]');
    await mail.getByLabel("Send with").selectOption({ label: "An SMTP server" });
    await mail.getByLabel("From address").fill("symbolon@example.com");
    await mail.getByLabel("Host").fill("localhost");
    await mail.getByLabel("Port").fill(String(mailbox.port));
    await mail.getByLabel("Security").selectOption({ label: "None, for a local test server (development mode only)" });
    await mail.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Saved.")).toBeVisible();
    await signOut(page);

    await page.getByRole("link", { name: "Forgot your password?" }).click();
    await page.getByLabel("Email").fill(owner.email);
    await page.getByRole("button", { name: "Send the link" }).click();
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();

    const link = await mailbox.linkTo(owner.email, instance.origin);
    const password = newPassword();
    await page.goto(link);
    await page.getByLabel("New password").fill(password);
    await page.getByLabel("Repeat the password").fill(password);
    await page.getByRole("button", { name: "Set the password" }).click();
    await expect(page.getByRole("heading", { name: "Password set" })).toBeVisible();

    await signIn(page, owner);
    await expect(page.getByText("The email or the password is wrong.")).toBeVisible();
    await signIn(page, { email: owner.email, password });
    await expect(page.getByRole("heading", { name: "Your account", exact: true })).toBeVisible();

    // The link works once.
    await page.goto(link);
    const again = newPassword();
    await page.getByLabel("New password").fill(again);
    await page.getByLabel("Repeat the password").fill(again);
    await page.getByRole("button", { name: "Set the password" }).click();
    await expect(page.getByRole("heading", { name: "Link not valid" })).toBeVisible();
  });
}, ["node"]);
