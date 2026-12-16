import { randomId } from "@symbolon/core";
import { describe, expect, it } from "vitest";

import { addUser, Browser, csrfOf, instance, signIn, START, type Instance } from "../../tests/browser";
import { BRANDING_SETTING, MAX_LOGO_BYTES } from "../branding";
import { LOGO } from "../pages/layout";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A file that starts like a PNG image, padded to `size` bytes. */
function png(size = 64): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  bytes.set(PNG);
  return bytes;
}

async function owner(app: Instance): Promise<Browser> {
  const user = await addUser(app, { email: "owner@example.com" });
  await app.store.users.setRoles(user.id, ["owner"], {
    id: randomId(),
    at: START,
    action: "user.roles_changed",
    actor: { type: "system" },
  });
  const browser = new Browser(app.handler);
  await signIn(browser, user.email);
  return browser;
}

async function uploadLogo(
  browser: Browser,
  bytes: Uint8Array<ArrayBuffer>,
  name = "logo.png",
  type = "image/png",
): Promise<Response> {
  const csrf = csrfOf(await (await browser.get("/admin/settings")).text());
  return browser.upload("/admin/settings/logo", { csrf }, { logo: { bytes, name, type } });
}

const logoSrc = (page: string): string | undefined => /<img class="brand-logo" src="([^"]+)"/.exec(page)?.[1];

describe("branding", () => {
  it("shouldShowTheNameInTheHeaderAndTitleOfEveryPage", async () => {
    const app = await instance();
    const browser = await owner(app);

    const saved = await browser.submit("/admin/settings", { name: "Acme ID", accent: "" }, "/admin/settings/branding");
    const login = await (await new Browser(app.handler).get("/login")).text();

    expect(saved.headers.get("Location")).toBe("/admin/settings/branding?done=brandingSaved#settings-identity");
    expect(login).toContain("<title>Sign in - Acme ID</title>");
    expect(login).toContain('<link rel="icon" href="/assets/favicon.svg" />');
    // A renamed instance shows its initial, never Symbolon's mark beside another name.
    expect(login).toMatch(
      /<a class="brand" href="\/">\s*<span class="brand-initial" aria-hidden="true">A<\/span>\s*<span class="brand-name">Acme ID<\/span>/,
    );
    expect(login).not.toContain('class="brand-logotype"');
    const entries = await app.store.audit.list({ action: "settings.updated", limit: 10, offset: 0 });
    expect(entries.items.map((entry) => [entry.targetId, entry.details])).toEqual([
      [BRANDING_SETTING, { name: "Acme ID" }],
    ]);
  });

  it("shouldDescribeThePreviewAsTheCurrentAppearanceUntilTheScriptRuns", async () => {
    const browser = await owner(await instance());
    await browser.submit("/admin/settings", { name: "Acme ID", accent: "#1d4ed8" }, "/admin/settings/branding");

    const page = await (await browser.get("/admin/settings/branding")).text();

    expect(page).toMatch(/<figcaption[^>]*>Current appearance<\/figcaption>/);
    expect(page).toContain('data-preview-label="Preview"');
    expect(page).toContain('<span class="brand-preview-name">Acme ID</span>');
  });

  it("shouldShowSymbolonsLogoOnlyOnAnInstanceItsOperatorHasNotBranded", async () => {
    const app = await instance();
    const browser = await owner(app);
    const before = await (await new Browser(app.handler).get("/login")).text();
    const dashboard = await (await browser.get("/admin/users")).text();

    await browser.submit("/admin/settings", { name: "", accent: "#1d4ed8" }, "/admin/settings/branding");
    const after = await (await new Browser(app.handler).get("/login")).text();

    // scripts/assets.test.ts checks LOGO against the logo files; this checks the page draws LOGO, path by path.
    const svg = /<svg class="brand-logotype" viewBox="([^"]+)" role="img" aria-label="Symbolon">([\s\S]*?)<\/svg>/.exec(
      before,
    );
    expect(svg?.[1]).toBe(LOGO.viewBox);
    expect([...(svg?.[2] ?? "").matchAll(/ d="([^"]+)"/g)].map((match) => match[1])).toEqual([LOGO.mark, LOGO.letters]);
    expect(/id="sidebar-menu"[^>]*>[\s\S]*?class="brand-logotype"[\s\S]*?<nav class="nav"/.test(dashboard)).toBe(true);
    expect(
      /<\/nav>\s*<div class="account-controls">[\s\S]*?class="account-link"[\s\S]*?popovertarget="account-menu"[\s\S]*?href="\/"[\s\S]*?action="\/signout"[\s\S]*?Sign out/.test(
        dashboard,
      ),
    ).toBe(true);
    // An accent is the operator's branding: Symbolon's mark is never drawn in an operator's color.
    expect(after).not.toContain('class="brand-logotype"');
    expect(after).toMatch(
      /<span class="brand-initial" aria-hidden="true">S<\/span>\s*<span class="brand-name">Symbolon<\/span>/,
    );
  });

  it("shouldKeepANameWhoseFirstCharacterIsSeveralCodePointsWholeInItsTile", async () => {
    const app = await instance();
    const browser = await owner(app);

    await browser.submit("/admin/settings", { name: "🇧🇷 Conta", accent: "" }, "/admin/settings/branding");
    const login = await (await new Browser(app.handler).get("/login")).text();

    expect(login).toContain('<span class="brand-initial" aria-hidden="true">🇧🇷</span>');
  });

  it("shouldGoBackToTheDefaultNameWhenItIsCleared", async () => {
    const app = await instance();
    const browser = await owner(app);
    await browser.submit("/admin/settings", { name: "Acme ID", accent: "" }, "/admin/settings/branding");

    await browser.submit("/admin/settings", { name: "  ", accent: "" }, "/admin/settings/branding");

    expect(await (await new Browser(app.handler).get("/login")).text()).toContain("<title>Sign in - Symbolon</title>");
    expect(await app.store.settings.get(BRANDING_SETTING)).toEqual({});
  });

  it("shouldRefuseANameOverSixtyCharactersOrAnAccentThatIsNotAHexColor", async () => {
    const app = await instance();
    const browser = await owner(app);

    const statuses = await Promise.all(
      [
        { name: "x".repeat(61), accent: "" },
        { name: "", accent: "teal" },
        { name: "", accent: "#0f766" },
        { name: "", accent: "0f766e" },
      ].map(async (fields) => (await browser.submit("/admin/settings", fields, "/admin/settings/branding")).status),
    );

    expect(statuses).toEqual([400, 400, 400, 400]);
    expect(await app.store.settings.get(BRANDING_SETTING)).toBeUndefined();
  });

  it("shouldColorThePagesWithAStylesheetNamedForTheAccent", async () => {
    const app = await instance();
    const browser = await owner(app);

    await browser.submit("/admin/settings", { name: "", accent: "#0F766E" }, "/admin/settings/branding");
    const login = await (await new Browser(app.handler).get("/login")).text();
    const css = await new Browser(app.handler).get("/branding/0f766e.css");

    expect(login).toContain('<link rel="stylesheet" href="/branding/0f766e.css" />');
    expect(css.status).toBe(200);
    expect(css.headers.get("Content-Type")).toBe("text/css; charset=utf-8");
    expect(css.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(await css.text()).toContain("--color-primary: light-dark(#0f766e, #0f766e);");
    expect((await new Browser(app.handler).get("/branding/0F766E.css")).status).toBe(404);
    expect((await new Browser(app.handler).get("/branding/style.css")).status).toBe(404);
  });

  it("shouldLinkNoAccentStylesheetByDefault", async () => {
    const app = await instance();

    const login = await (await new Browser(app.handler).get("/login")).text();

    expect(login).not.toContain("/branding/");
  });

  it("shouldServeAnUploadedLogoUnderAUrlThatChangesWithIt", async () => {
    const app = await instance();
    const browser = await owner(app);

    const response = await uploadLogo(browser, png());
    const page = await (await new Browser(app.handler).get("/login")).text();
    const first = logoSrc(page) ?? "";
    const served = await new Browser(app.handler).get(first);
    await uploadLogo(browser, png(65));
    const second = logoSrc(await (await new Browser(app.handler).get("/login")).text()) ?? "";

    expect(response.headers.get("Location")).toBe("/admin/settings/branding?done=logoSaved#settings-logo");
    expect(first).toMatch(/^\/branding\/logo\/[\w-]{16}$/);
    expect(page).toContain(`<link rel="icon" href="${first}" />`);
    expect(served.status).toBe(200);
    expect(served.headers.get("Content-Type")).toBe("image/png");
    expect(served.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(served.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(png());
    expect(second).not.toBe(first);
    expect((await new Browser(app.handler).get(first)).status).toBe(404);
  });

  it("shouldRefuseALogoThatIsNotAPngJpegOrWebpWhateverItClaims", async () => {
    const app = await instance();
    const browser = await owner(app);
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

    const refused = await uploadLogo(browser, svg as Uint8Array<ArrayBuffer>, "logo.png", "image/png");

    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain("Choose a PNG, JPEG or WebP image.");
    expect(logoSrc(await (await new Browser(app.handler).get("/login")).text())).toBeUndefined();
  });

  it("shouldRefuseALogoOverTheLimit", async () => {
    const app = await instance();
    const browser = await owner(app);

    const atLimit = await uploadLogo(browser, png(MAX_LOGO_BYTES));
    const over = await uploadLogo(browser, png(MAX_LOGO_BYTES + 1));
    const farOver = await uploadLogo(browser, png(MAX_LOGO_BYTES * 2));

    expect(atLimit.status).toBe(303);
    expect(over.status).toBe(400);
    expect(await over.text()).toContain("Choose an image of up to 100 KB.");
    // A body past the upload limit is not read at all.
    expect(farOver.status).toBe(413);
  });

  it("shouldRemoveTheLogo", async () => {
    const app = await instance();
    const browser = await owner(app);
    await uploadLogo(browser, png());
    const src = logoSrc(await (await new Browser(app.handler).get("/login")).text()) ?? "";

    const removed = await browser.submit("/admin/settings", {}, "/admin/settings/logo/remove");

    expect(removed.status).toBe(303);
    expect(logoSrc(await (await new Browser(app.handler).get("/login")).text())).toBeUndefined();
    expect((await new Browser(app.handler).get(src)).status).toBe(404);
  });

  it("shouldTakeAFileOnlyOnTheLogoUpload", async () => {
    const app = await instance();
    const browser = await owner(app);
    const csrf = csrfOf(await (await browser.get("/admin/settings")).text());

    const response = await browser.upload(
      "/admin/settings/branding",
      { csrf, name: "Acme ID", accent: "" },
      { logo: { bytes: png(), name: "logo.png", type: "image/png" } },
    );

    expect(response.status).toBe(415);
  });
});
