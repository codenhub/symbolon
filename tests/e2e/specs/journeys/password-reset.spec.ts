import { eachRuntime, expect, newPassword, setUpOwner, signIn, signOut, test } from "../../support/fixtures";

// Node.js only: the Worker cannot open the SMTP connection this test captures mail on, and sends only through
// Resend or Postmark, at their real addresses.
eachRuntime(() => {
  test("a user who forgot their password resets it from the emailed link", async ({ page, instance, mailbox }) => {
    const owner = await setUpOwner(page, instance);

    // The owner points the instance at the test's mail server.
    await page.goto("/admin/settings/mail");
    const mail = page.locator('form[action="/admin/settings/mail"]');
    await mail.getByRole("radio", { name: /An SMTP server/ }).check();
    await mail.getByLabel("From address").fill("symbolon@example.com");
    await mail.getByLabel("Host").fill("localhost");
    await mail.getByLabel("Port").fill(String(mailbox.port));
    await mail.getByLabel("Security").selectOption({ label: "None, for a local test server (development mode only)" });
    await mail.getByRole("button", { name: "Save" }).click();
    // The form's save bar reports the save, in place of a toast.
    await expect(mail.getByText("Saved", { exact: true })).toBeVisible();
    await signOut(page);

    await page.getByRole("link", { name: "Forgot your password?" }).click();
    await page.getByLabel("Email").fill(owner.email);
    await page.getByRole("button", { name: "Send the link" }).click();
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();

    const link = await mailbox.linkTo(owner.email, instance.origin);
    const password = newPassword();
    await page.goto(link);
    await page.getByLabel("New password").fill(password);
    await page.getByLabel("Confirm password").fill(password);
    await page.getByRole("button", { name: "Set the password" }).click();
    await expect(page.getByRole("heading", { name: "Password set" })).toBeVisible();

    await signIn(page, owner);
    await expect(page.getByText("The email or the password is wrong.")).toBeVisible();
    await signIn(page, { email: owner.email, password });
    await expect(page.getByRole("heading", { name: "Your account", exact: true })).toBeVisible();

    // Reopening a used link immediately shows how to request another one.
    await page.goto(link);
    await expect(page.getByRole("heading", { name: "Invalid link" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Send a new link" })).toBeVisible();
    await expect(page.getByLabel("New password")).toHaveCount(0);
  });
}, ["node"]);
