import { eachRuntime, expect, setUpOwner, test } from "../../support/fixtures";
import { addUser } from "../../support/users";

const ADMIN_PAGES = ["/admin/users", "/admin/roles", "/admin/apps", "/admin/keys", "/admin/audit", "/admin/settings"];

eachRuntime(() => {
  test("a user without an admin role is refused every dashboard page", async ({ page, browser, instance }) => {
    await setUpOwner(page, instance);
    const { page: userPage } = await addUser(page, browser, instance, "user@example.com");

    for (const path of ADMIN_PAGES) {
      // oxlint-disable-next-line no-await-in-loop -- one page after the other, in the user's one browser.
      const response = await userPage.goto(path);
      expect(response?.status(), path).toBe(403);
      // oxlint-disable-next-line no-await-in-loop -- as above.
      await expect(userPage.getByText("You are not allowed to do this.")).toBeVisible();
    }

    // The owner, signed in the same way, is let in: the refusal is about the role, not the pages.
    for (const path of ADMIN_PAGES) {
      // oxlint-disable-next-line no-await-in-loop -- as above.
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(200);
    }
  });
});
