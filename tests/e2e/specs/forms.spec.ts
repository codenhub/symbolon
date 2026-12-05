import { eachRuntime, expect, test } from "../support/fixtures";

// A form submitted by a real browser, whose own headers a server-side test cannot reproduce: under the pages'
// `Referrer-Policy: no-referrer`, it sends `Origin: null`, which the CSRF check must not read as another site.
eachRuntime(() => {
  test("a form posted by the browser reaches its handler", async ({ page }) => {
    await page.goto("/setup");
    await page.getByLabel("Setup token").fill("not-the-setup-token");
    await page.getByLabel("Email").fill("owner@example.com");
    await page.getByLabel("Password", { exact: true }).fill("correct horse battery staple");
    await page.getByLabel("Repeat the password").fill("correct horse battery staple");

    const [response] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === "POST"),
      page.getByRole("button", { name: "Create the owner account" }).click(),
    ]);

    // The handler answers 400 for the wrong token; the CSRF check would have answered 403 first.
    expect(response.status()).toBe(400);
    await expect(page.getByText("This setup token is wrong or has expired.")).toBeVisible();
  });
});
