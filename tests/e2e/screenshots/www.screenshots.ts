// The product screenshots on the website (docs/specs/website.md, "Screenshots"): a fresh instance per language,
// seeded as a small company named Acme would set it up, then shot in the light and the dark theme and saved as
// WebP in `apps/www/src/assets/screenshots/{locale}/{theme}/`. Retake them with
// `pnpm --filter @symbolon/e2e run screenshots` after a change to what the pages show.
// Every step waits on the one before it: each form posts what the next page lists.
/* oxlint-disable eslint/no-await-in-loop */
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { test, type Browser, type BrowserContext, type Page } from "@playwright/test";

import { TestApp } from "../support/app";
import { expect, newPassword, submit, type Account } from "../support/fixtures";
import { startInstance, type Instance } from "../support/instance";

const LOCALES = ["en", "pt-BR"] as const;
type Locale = (typeof LOCALES)[number];
const THEMES = ["light", "dark"] as const;
type Theme = (typeof THEMES)[number];

/** A person at Acme. The names are made up and the addresses use example.com, which no one receives mail at. */
interface Person {
  readonly name: string;
  readonly email: string;
  /** The index in the language's roles, or none. */
  readonly role?: number;
  /** Whether they set a password and sign in, or stay pending. */
  readonly active: boolean;
}

const OWNER = { name: "Marina Costa", email: "marina@example.com" };

const PEOPLE: readonly Person[] = [
  { name: "Daniel Okafor", email: "daniel@example.com", role: 0, active: true },
  { name: "Priya Raman", email: "priya@example.com", role: 0, active: true },
  { name: "Lucas Ferreira", email: "lucas@example.com", role: 1, active: true },
  { name: "Hannah Weiss", email: "hannah@example.com", role: 2, active: true },
  { name: "Aiko Tanaka", email: "aiko@example.com", role: 2, active: true },
  { name: "Tomás Ortega", email: "tomas@example.com", role: 1, active: false },
];

/** What Acme names its roles and apps in each language. The people keep their names. */
const DEMO: Readonly<
  Record<
    Locale,
    {
      roles: readonly { name: string; description: string }[];
      wiki: string;
      expenses: string;
      helpdesk: string;
      partner: string;
      mobile: string;
    }
  >
> = {
  en: {
    roles: [
      { name: "Engineering", description: "Builds and runs Acme's products." },
      { name: "Finance", description: "Approves expenses and runs payroll." },
      { name: "Support", description: "Answers customers in the helpdesk." },
    ],
    wiki: "Acme Wiki",
    expenses: "Expenses",
    helpdesk: "Helpdesk",
    partner: "Northwind Portal",
    mobile: "Acme Mobile",
  },
  "pt-BR": {
    roles: [
      { name: "Engenharia", description: "Cria e mantém os produtos da Acme." },
      { name: "Financeiro", description: "Aprova despesas e cuida da folha." },
      { name: "Suporte", description: "Atende os clientes na central de ajuda." },
    ],
    wiki: "Wiki da Acme",
    expenses: "Despesas",
    helpdesk: "Central de ajuda",
    partner: "Portal Northwind",
    mobile: "Acme Mobile",
  },
};

/** The accent and logo of the branded shots: a brand that is clearly not Symbolon's. */
const BRAND_ACCENT = "#c2410c";

const OUT = (locale: Locale, theme: Theme) =>
  fileURLToPath(new URL(`../../../apps/www/src/assets/screenshots/${locale}/${theme}/`, import.meta.url));

/** Converts a PNG to WebP in a blank page, so the script needs no image library. */
async function toWebp(converter: Page, png: Buffer): Promise<Buffer> {
  const webp = await converter.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.86 });
    let binary = "";
    for (const byte of new Uint8Array(await blob.arrayBuffer())) {
      binary += String.fromCodePoint(byte);
    }
    return btoa(binary);
  }, png.toString("base64"));
  return Buffer.from(webp, "base64");
}

/** Draws the made-up Acme logo, an orange tile with a white triangle, as a PNG. */
async function acmeLogo(converter: Page): Promise<Buffer> {
  const png = await converter.evaluate(async (accent) => {
    const canvas = new OffscreenCanvas(256, 256);
    const context = canvas.getContext("2d")!;
    context.fillStyle = accent;
    context.beginPath();
    context.roundRect(0, 0, 256, 256, 56);
    context.fill();
    context.fillStyle = "#ffffff";
    context.beginPath();
    context.moveTo(128, 58);
    context.lineTo(204, 194);
    context.lineTo(52, 194);
    context.closePath();
    context.fill();
    const blob = await canvas.convertToBlob({ type: "image/png" });
    let binary = "";
    for (const byte of new Uint8Array(await blob.arrayBuffer())) {
      binary += String.fromCodePoint(byte);
    }
    return btoa(binary);
  }, BRAND_ACCENT);
  return Buffer.from(png, "base64");
}

/**
 * The browsers the demo's people sign in from, which the account page names, such as "Chrome on macOS": the
 * one the shots are taken in, and a phone each person also signed in from once.
 */
const DESKTOP =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const PHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

/**
 * The addresses the account page shows for those browsers, from the ranges set aside for documentation (RFC
 * 5737), in place of the loopback address every browser here connects from.
 */
const ADDRESSES = ["203.0.113.24", "198.51.100.7"];

/** A browser of its own on the instance, in English, the language the seeding steps read the labels in. */
async function seedingPage(browser: Browser, instance: Instance, userAgent = DESKTOP): Promise<Page> {
  const context = await browser.newContext({
    baseURL: instance.origin,
    locale: "en",
    reducedMotion: "reduce",
    userAgent,
  });
  return context.newPage();
}

/** Confirms a person's email from their profile in the dashboard, as an admin who knows it is theirs does. */
async function confirmEmail(admin: Page, name: string): Promise<void> {
  await admin.goto("/admin/users");
  await admin.getByRole("link", { name }).click();
  await admin.goto(`${admin.url()}?edit=profile`);
  await admin.getByLabel("Email confirmed").check();
  await submit(admin, "Save");
}

/** Signs in on the sign-in page and waits for the account page. */
async function signIn(page: Page, account: Account): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(account.password);
  await submit(page, "Sign in");
  await expect(page.getByRole("heading", { name: "Your account", exact: true })).toBeVisible();
}

/** Claims the instance as Marina, names it Acme, and leaves her signed in. */
async function setUp(page: Page, instance: Instance): Promise<void> {
  const password = newPassword();
  await page.goto("/setup");
  await page.getByLabel("Setup token").fill(instance.setupToken);
  await page.getByLabel("Name").fill(OWNER.name);
  await page.getByLabel("Email").fill(OWNER.email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Create the owner account" }).click();
  await expect(page.getByRole("heading", { name: "Your account", exact: true })).toBeVisible();

  await page.goto("/admin/settings/branding");
  await page.getByLabel("Name", { exact: true }).fill("Acme");
  await submit(page, "Save");
  await confirmEmail(page, OWNER.name);
}

async function addRoles(page: Page, locale: Locale): Promise<void> {
  for (const role of DEMO[locale].roles) {
    await page.goto("/admin/roles/new");
    await page.getByLabel("Name", { exact: true }).fill(role.name);
    await page.getByLabel("Description").fill(role.description);
    await submit(page, "Add role");
  }
}

/** Adds each person, gives them their role and a confirmed email, and signs the active ones in once. */
async function addPeople(admin: Page, browser: Browser, instance: Instance, locale: Locale): Promise<Account[]> {
  const accounts: Account[] = [];
  for (const person of PEOPLE) {
    await admin.goto("/admin/users/new");
    await admin.getByLabel("Name", { exact: true }).fill(person.name);
    await admin.getByLabel("Email").fill(person.email);
    await admin.getByRole("button", { name: "Add user", exact: true }).click();
    const link = await admin.getByLabel("Password link").inputValue();

    await admin.goto("/admin/users");
    await admin.getByRole("link", { name: person.name }).click();
    if (person.role !== undefined) {
      await admin.getByRole("checkbox", { name: DEMO[locale].roles[person.role]!.name }).check();
      await submit(admin, "Save roles");
    }
    if (!person.active) {
      continue;
    }
    await confirmEmail(admin, person.name);

    const page = await seedingPage(browser, instance, PHONE);
    const account = { email: person.email, password: newPassword() };
    await page.goto(link);
    await page.getByLabel("New password").fill(account.password);
    await page.getByLabel("Confirm password").fill(account.password);
    await page.getByRole("button", { name: "Set the password" }).click();
    await expect(page.getByRole("heading", { name: "Password set" })).toBeVisible();
    await signIn(page, account);
    await page.context().close();
    accounts.push(account);
  }
  return accounts;
}

interface AppForm {
  readonly name: string;
  /** One or more, one per line, the first of which the list of apps shows. */
  readonly redirectUri: string;
  readonly type?: RegExp;
  readonly firstParty?: boolean;
  readonly onlyRole?: string;
}

/** Registers an app and returns its client ID and secret. */
async function registerApp(page: Page, app: AppForm): Promise<{ clientId: string; secret: string }> {
  await page.goto("/admin/apps/new");
  if (app.type !== undefined) {
    await page.getByRole("radio", { name: app.type }).check();
  }
  await page.getByLabel("Name", { exact: true }).fill(app.name);
  await page.getByLabel("Redirect URIs", { exact: true }).fill(app.redirectUri);
  if (app.firstParty === true) {
    await page.getByLabel("First-party app").check();
  }
  if (app.onlyRole !== undefined) {
    await page.getByRole("radio", { name: /Only the roles and users chosen/ }).check();
    await page.getByRole("checkbox", { name: new RegExp(`^${app.onlyRole}`) }).check();
  }
  await page.getByRole("button", { name: "Register the app" }).click();
  // A public app has no secret to show once, so it opens on its own page instead.
  await expect(page.getByRole("heading", { name: app.type === undefined ? "App registered" : app.name })).toBeVisible();
  const clientId = await page.getByLabel("Client ID", { exact: true }).inputValue();
  const secret = app.type === undefined ? await page.getByLabel("Client secret", { exact: true }).inputValue() : "";
  return { clientId, secret };
}

/** Sets Acme's accent color and logo, for the branded shots. */
async function brand(page: Page, converter: Page): Promise<void> {
  await page.goto("/admin/settings/branding");
  await page.getByLabel("Accent color", { exact: true }).fill(BRAND_ACCENT);
  await submit(page, "Save");
  await page.locator("#field-logo").setInputFiles({
    name: "acme.png",
    mimeType: "image/png",
    buffer: await acmeLogo(converter),
  });
  await submit(page, "Upload logo");
}

/**
 * Takes away the page's own background, the grey around the panels and the wash of the accent behind the
 * sign-in card, so the shot keeps only the interface, on a transparent ground the website puts its own under.
 */
const TRANSPARENT = `html, body { background: transparent !important; } .focus::before { display: none !important; }`;

/** Holds still for the shot: the pointer out of the way and any transition finished. */
async function settle(page: Page): Promise<void> {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(300);
}

class Camera {
  readonly #converter: Page;
  readonly #locale: Locale;

  constructor(converter: Page, locale: Locale) {
    this.#converter = converter;
    this.#locale = locale;
  }

  /** A browser in the shot's language and theme, signed in as the given state's account, or signed out. */
  async context(
    browser: Browser,
    instance: Instance,
    theme: Theme,
    storageState?: Awaited<ReturnType<BrowserContext["storageState"]>>,
    viewport = { width: 1280, height: 800 },
  ): Promise<BrowserContext> {
    return browser.newContext({
      baseURL: instance.origin,
      locale: this.#locale,
      colorScheme: theme,
      reducedMotion: "reduce",
      userAgent: DESKTOP,
      // Lets the shots add the stylesheet that takes the page's background away, which the pages' content
      // security policy would refuse.
      bypassCSP: true,
      viewport,
      deviceScaleFactor: 2,
      storageState,
    });
  }

  /** Shoots the viewport, on a transparent ground when asked. */
  async page(page: Page, theme: Theme, name: string, transparent = false): Promise<void> {
    if (transparent) {
      await page.addStyleTag({ content: TRANSPARENT });
    }
    await settle(page);
    // Every browser here connects from the loopback address; the shots show documentation addresses instead.
    await page.evaluate((addresses) => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let next = 0;
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        if (node.textContent?.trim() === "::1") {
          node.textContent = node.textContent.replace("::1", addresses[next++ % addresses.length]!);
        }
      }
    }, ADDRESSES);
    await this.#save(await page.screenshot({ omitBackground: transparent }), theme, name);
  }

  /** Shoots a centered page, such as sign-in, cropped to its logo and card with a margin, on a transparent ground. */
  async focus(page: Page, theme: Theme, name: string): Promise<void> {
    // The first field's focus ring would draw the eye away from the page itself.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.addStyleTag({ content: TRANSPARENT });
    await settle(page);
    const box = await page.locator("main").evaluate((main) => {
      const parts = [...main.children].map((child) => child.getBoundingClientRect());
      return {
        top: Math.min(...parts.map((part) => part.top)),
        bottom: Math.max(...parts.map((part) => part.bottom)),
        left: Math.min(...parts.map((part) => part.left)),
        right: Math.max(...parts.map((part) => part.right)),
      };
    });
    const margin = 32;
    const clip = {
      x: Math.max(0, box.left - margin),
      y: Math.max(0, box.top - margin),
      width: box.right - box.left + 2 * margin,
      height: box.bottom - box.top + 2 * margin,
    };
    await this.#save(await page.screenshot({ clip, omitBackground: true }), theme, name);
  }

  async #save(png: Buffer, theme: Theme, name: string): Promise<void> {
    const directory = OUT(this.#locale, theme);
    mkdirSync(directory, { recursive: true });
    writeFileSync(`${directory}${name}.webp`, await toWebp(this.#converter, png));
  }
}

for (const locale of LOCALES) {
  test(`screenshots in ${locale}`, async ({ browser }) => {
    const { instance, stop } = await startInstance("node");
    const partner = await TestApp.start();
    const converter = await (await browser.newContext()).newPage();
    try {
      const demo = DEMO[locale];
      const admin = await seedingPage(browser, instance);
      await setUp(admin, instance);
      await addRoles(admin, locale);
      const [daniel] = await addPeople(admin, browser, instance, locale);

      await registerApp(admin, { name: demo.wiki, redirectUri: "https://wiki.example.com/callback", firstParty: true });
      await registerApp(admin, {
        name: demo.expenses,
        redirectUri: "https://expenses.example.com/auth/callback",
        onlyRole: demo.roles[1]!.name,
      });
      await registerApp(admin, { name: demo.helpdesk, redirectUri: "https://help.example.com/oidc/callback" });
      // The partner's app runs on this machine; its first address, which the list shows, is made up.
      const { clientId, secret } = await registerApp(admin, {
        name: demo.partner,
        redirectUri: `https://portal.northwind.example/callback\n${partner.redirectUri}`,
      });
      await partner.register("@codenhub/oidc", instance.origin, clientId, secret);
      await registerApp(admin, {
        name: demo.mobile,
        redirectUri: "com.example.mobile:/callback",
        type: /Single-page or mobile app/,
      });

      // Daniel signs in to the partner's app, first in a browser of his own, to be shot in each theme on the
      // consent page, then agrees in the last one, so his account lists the app.
      const user = await seedingPage(browser, instance);
      await signIn(user, daniel!);
      const danielState = await user.context().storageState();
      const adminState = await admin.context().storageState();
      const camera = new Camera(converter, locale);

      for (const theme of THEMES) {
        const signedOut = await camera.context(browser, instance, theme);
        const page = await signedOut.newPage();
        await page.goto("/login");
        await page.getByRole("textbox").first().fill(daniel!.email);
        await camera.focus(page, theme, "sign-in");
        await signedOut.close();

        const danielContext = await camera.context(browser, instance, theme, danielState);
        const consent = await danielContext.newPage();
        await consent.goto(`${partner.origin}/login`);
        await expect(consent.getByRole("heading", { level: 1, name: new RegExp(demo.partner) })).toBeVisible();
        await camera.focus(consent, theme, "consent");
        await danielContext.close();
      }

      // Agrees for good, so the account page lists the partner's app as connected.
      await user.goto(`${partner.origin}/login`);
      await user.getByRole("button", { name: "Allow" }).click();
      await expect(user.getByText("Signed in as daniel@example.com")).toBeVisible();

      for (const theme of THEMES) {
        const danielContext = await camera.context(browser, instance, theme, danielState);
        const account = await danielContext.newPage();
        await account.goto("/");
        await camera.page(account, theme, "account", true);
        await danielContext.close();

        const adminContext = await camera.context(browser, instance, theme, adminState);
        const page = await adminContext.newPage();
        for (const [path, name] of [
          ["/admin/users", "users"],
          ["/admin/apps", "apps"],
          ["/admin/roles", "roles"],
          ["/admin/audit", "audit"],
        ] as const) {
          await page.goto(path);
          await camera.page(page, theme, name);
        }
        await adminContext.close();
      }

      // Acme's own colors and logo, on the sign-in page and on the settings page that sets them.
      await brand(admin, converter);
      for (const theme of THEMES) {
        const signedOut = await camera.context(browser, instance, theme);
        const page = await signedOut.newPage();
        await page.goto("/login");
        await page.getByRole("textbox").first().fill(daniel!.email);
        await camera.focus(page, theme, "sign-in-branded");
        await signedOut.close();

        const adminContext = await camera.context(browser, instance, theme, adminState);
        const settings = await adminContext.newPage();
        await settings.goto("/admin/settings/branding");
        await camera.page(settings, theme, "branding");
        await adminContext.close();
      }
    } finally {
      await partner.stop();
      await stop();
    }
  });
}
