import { describe, expect, it } from "vitest";

import type { Handler } from "../../src/create-handler";
import { SESSION_COOKIE } from "../../src/web/cookies";
import { Browser, csrfOf, enroll, instance, linkIn, PASSWORD, setUpMail, signIn } from "../browser";

// Invariant 2: a journey makes every kind of secret the instance shows or sends, records each, and then looks for
// it everywhere it must not be: the audit log, the log, and every response but the one meant to show it.

const WRONG = `${PASSWORD}!`;

interface Answer {
  readonly path: string;
  readonly text: string;
}

/** The handler, recording each response's path and its body and headers as text. */
function recording(handler: Handler, answers: Answer[]): Handler {
  return async (request, client) => {
    const response = await handler(request, client);
    const headers = [...response.headers].map(([header, value]) => `${header}: ${value}`).join("\n");
    answers.push({ path: new URL(request.url).pathname, text: `${headers}\n${await response.clone().text()}` });
    return response;
  };
}

function shownValue(page: string, id: string): string {
  const value = new RegExp(`id="${id}"[^>]*value="([^"]+)"`).exec(page)?.[1];
  if (value === undefined) {
    throw new Error(`The page shows no ${id}.`);
  }
  return value;
}

const appFields = {
  name: "Notes",
  authMethod: "client_secret_basic",
  redirectUris: "https://notes.example/callback",
  postLogoutRedirectUris: "",
  scope: "email",
  backchannelLogoutUri: "",
  "ttl.accessToken": "",
  "ttl.idToken": "",
  "ttl.refreshToken": "",
  requirePkce: "1",
  access: "all",
  allowedUsers: "",
};

describe("secrets", () => {
  it("shouldShowEachSecretOnlyWhereItIsMeantToBeShown_I2", async () => {
    const app = await instance();
    const answers: Answer[] = [];
    const handler = recording(app.handler, answers);
    await setUpMail(app);

    // The setup token, announced to the operator.
    const owner = new Browser(handler, "203.0.113.7");
    const setupPage = await (await owner.get("/setup")).text();
    const setupToken = /setup token: (\S+)$/.exec(app.announced.at(-1) ?? "")?.[1] ?? "";
    await owner.post("/setup", {
      csrf: csrfOf(setupPage),
      token: setupToken,
      name: "Owner",
      email: "owner@example.com",
      password: PASSWORD,
      confirm: PASSWORD,
    });
    // A wrong password, then the right one.
    await signIn(new Browser(handler), "owner@example.com", WRONG);
    // The authenticator's key and the recovery codes.
    const { secret: totpSecret, codes } = await enroll(app, owner);
    // A client secret.
    const appPage = await (await owner.submit("/admin/apps/new", appFields)).text();
    const clientSecret = shownValue(appPage, "field-secret");
    // A password link an admin hands over, and one sent by email.
    const userPage = await (
      await owner.submit("/admin/users/new", { email: "member@example.com", name: "Member", role: "" })
    ).text();
    const adminLink = shownValue(userPage, "field-link");
    await new Browser(handler).submit("/password/forgot", { email: "owner@example.com" });
    const mailLink = linkIn(app.mail.at(-1));
    await new Browser(handler).get(mailLink);
    const session = owner.cookies.get(SESSION_COOKIE) ?? "";
    const tokenOf = (link: string): string => new URL(link, "https://id.example.com").searchParams.get("token") ?? "";

    const secrets = {
      password: PASSWORD,
      wrongPassword: WRONG,
      setupToken,
      totpSecret,
      recoveryCode: codes[0] ?? "",
      clientSecret,
      adminLink: tokenOf(adminLink),
      mailLink: tokenOf(mailLink),
      session,
    };
    expect(Object.values(secrets).every((value) => value.length >= 8)).toBe(true);

    const audit = JSON.stringify((await app.store.audit.list({ limit: 1000, offset: 0 })).items);
    const logged = JSON.stringify(app.logged);
    const shownAt = (value: string): string[] =>
      answers.filter((answer) => answer.text.includes(value)).map((answer) => answer.path);

    for (const [kind, value] of Object.entries(secrets)) {
      expect({ kind, inAudit: audit.includes(value), inLog: logged.includes(value) }).toEqual({
        kind,
        inAudit: false,
        inLog: false,
      });
    }
    expect({
      password: shownAt(secrets.password),
      wrongPassword: shownAt(secrets.wrongPassword),
      setupToken: shownAt(secrets.setupToken),
      totpSecret: shownAt(secrets.totpSecret),
      recoveryCode: shownAt(secrets.recoveryCode),
      clientSecret: shownAt(secrets.clientSecret),
      adminLink: shownAt(secrets.adminLink),
      mailLink: shownAt(secrets.mailLink),
    }).toEqual({
      password: [],
      wrongPassword: [],
      setupToken: [],
      // Shown while it is set up, and once more when the code is checked.
      totpSecret: expect.arrayContaining(["/account/mfa/setup"]),
      recoveryCode: ["/account/mfa/setup"],
      clientSecret: ["/admin/apps/new"],
      adminLink: ["/admin/users/new"],
      // The page the link opens carries its token in the form that sets the password.
      mailLink: ["/password"],
    });
    expect(shownAt(secrets.totpSecret).every((path) => path === "/account/mfa/setup")).toBe(true);
    // The session token is only ever set as the cookie.
    expect(
      answers.filter(
        (answer) => answer.text.includes(session) && !answer.text.includes(`${SESSION_COOKIE}=${session}`),
      ),
    ).toEqual([]);
  });
});
