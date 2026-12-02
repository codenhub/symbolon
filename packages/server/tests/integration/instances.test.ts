import { randomId } from "@symbolon/core";
import { describe, expect, it } from "vitest";

import { createHandler, type Handler } from "../../src/create-handler";
import { KEY_REFRESH_SECONDS } from "../../src/signing-keys";
import { addUser, Browser, ISSUER, instance, signIn, START, type Instance } from "../browser";

// Several Node.js instances share one database (docs/architecture.md, "Several instances"): each test runs two
// handlers on the same store, as two containers behind a load balancer would.

function secondInstance(app: Instance): Handler {
  return createHandler({
    config: { issuer: ISSUER, secret: "s".repeat(44), isDevMode: false },
    store: app.store,
    logger: { error: () => undefined },
    hasher: app.hasher,
    now: () => app.clock.now,
    announce: () => undefined,
  });
}

/** The same browser, sending its cookies to the other instance. */
function sameBrowser(browser: Browser, handler: Handler): Browser {
  const moved = new Browser(handler);
  for (const [name, value] of browser.cookies) {
    moved.cookies.set(name, value);
  }
  return moved;
}

async function kids(handler: Handler): Promise<string[]> {
  const jwks = (await (await handler(new Request(`${ISSUER}/jwks`))).json()) as { keys: { kid: string }[] };
  return jwks.keys.map((key) => key.kid).toSorted();
}

describe("several instances on one database", () => {
  it("shouldKeepASignedInBrowserSignedInAndItsFormsValidOnEitherInstance", async () => {
    const app = await instance();
    const other = secondInstance(app);
    await addUser(app);
    const browser = new Browser(app.handler);
    await signIn(browser, "member@example.com");
    const page = await (await browser.get("/")).text();

    const moved = sameBrowser(browser, other);
    const home = await moved.get("/");
    const csrf = /name="csrf" value="([^"]+)"/.exec(page)?.[1] ?? "";
    const saved = await moved.post("/account/profile", { csrf, name: "Renamed" });

    expect(home.status).toBe(200);
    expect(saved.status).toBe(303);
  });

  it("shouldPublishAKeyRotatedOnOneInstanceOnTheOtherWithinAMinute", async () => {
    const app = await instance();
    const other = secondInstance(app);
    const owner = await addUser(app, { email: "owner@example.com" });
    await app.store.users.setRoles(owner.id, ["owner"], {
      id: randomId(),
      at: START,
      action: "user.roles_changed",
      actor: { type: "system" },
    });
    const browser = new Browser(app.handler);
    await signIn(browser, "owner@example.com");
    const before = await kids(other);

    await browser.submit("/admin/keys", {}, "/admin/keys/rotate");
    const rotated = await kids(app.handler);
    const stale = await kids(other);
    app.clock.now += KEY_REFRESH_SECONDS;
    const fresh = await kids(other);

    expect(before).toHaveLength(1);
    expect(rotated).toHaveLength(2);
    // The other instance holds the keys it read for up to a minute; the new key signs only a day later.
    expect(stale).toEqual(before);
    expect(fresh).toEqual(rotated);
  });
});
