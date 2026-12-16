import { forgetAccounts, type Account } from "../accounts";
import { createFlow, deleteFlow, findFlow, FLOW_SECONDS } from "../oidc/flows";
import { endSession } from "../oidc/logout";
import type { AppRoute, Context } from "../web/context";
import { html } from "../web/html";
import { redirect, repeatAsGet } from "../web/responses";
import { csrfField } from "./forms";
import { signedOut } from "./illustrations";
import { avatar, errorPage, outcome, page } from "./layout";
import { tile } from "./ui";

function signedOutPage(context: Context): Response {
  const { t } = context;
  return page(
    { ...context, signedIn: undefined, accounts: [] },
    {
      title: t("logout.signedOutTitle"),
      illustration: signedOut(),
      body: outcome(
        t("logout.signedOut"),
        html`
          <a class="btn primary" href="/login">
            <i class="btn-icon ic-phosphor-sign-in" aria-hidden="true"></i>
            <span>${t("logout.signInAgain")}</span>
          </a>
        `,
      ),
    },
  );
}

/** Ends some of the browser's accounts' sessions, telling their apps, and has the browser forget them. */
async function signOut(context: Context, accounts: readonly Account[]): Promise<void> {
  await Promise.all(accounts.map((account) => endSession(context, account, "user.signed_out")));
  forgetAccounts(
    context,
    accounts.map(({ session }) => session.id),
  );
}

/** Answers an app's logout request (RP-Initiated Logout 1.0). */
async function rpLogout(context: Context): Promise<Response> {
  const { t } = context;
  const provider = await context.services.provider();
  const result = await provider.endSession(context.request);
  if (!result.ok) {
    return errorPage(context, 400, t("logout.invalid"), t("error.linkTitle"));
  }
  const ending = result.value;
  const { accounts } = context;
  if (accounts.length === 0) {
    return ending.redirect ?? signedOutPage(context);
  }
  // An ID token of a user and session signed in here, which the app holds, shows the request comes from an app
  // that user signed in to: that account alone signs out. Without one, any site could sign the user out, so the
  // user confirms, for every account, since the request names none of them.
  const hinted = accounts.find(
    ({ session, user }) =>
      ending.subject === user.id && (ending.sessionId === undefined || ending.sessionId === session.id),
  );
  if (hinted !== undefined) {
    await signOut(context, [hinted]);
    return ending.redirect ?? (accounts.length > 1 ? redirect("/u/0/") : signedOutPage(context));
  }
  const location = ending.redirect?.headers.get("Location") ?? undefined;
  const id = await createFlow(
    context,
    { kind: "logout", location, clientId: ending.clientId },
    context.now + FLOW_SECONDS,
  );
  const app = ending.clientId === undefined ? undefined : await context.services.store.apps.find(ending.clientId);
  return page(context, {
    title: t("logout.confirm", { instance: context.branding.name }),
    description: app === undefined ? undefined : t("logout.confirmFor", { app: app.name }),
    lead: tile("ic-phosphor-sign-out", "neutral"),
    isFocused: true,
    hasSignOut: false,
    formTargets: location === undefined ? undefined : [location],
    body: html`
      ${
        accounts.length > 1 &&
        html`
          <p class="text-body">${t("logout.confirmAll")}</p>
        `
      }
      <ul class="account-choices">
        ${accounts.map(
          ({ user }) => html`
            <li class="consent-account">
              ${avatar(user.id, user.name || user.email)}
              <span class="consent-account-text">
                ${
                  user.name !== "" &&
                  html`
                    <span class="consent-account-name">${user.name}</span>
                  `
                }
                <span class="consent-account-email">${user.email}</span>
              </span>
            </li>
          `,
        )}
      </ul>
      <form class="form-actions fill" method="post" action="/signout">
        ${csrfField(context)}
        <input type="hidden" name="flow" value="${id}" />
        <a class="btn secondary" href="/">${t("logout.stay")}</a>
        <button class="btn primary" type="submit">${t("common.signOut")}</button>
      </form>
    `,
  });
}

/** RP-initiated logout at `/logout`, and the sign-out button's `/signout`. */
export const logoutRoutes: readonly AppRoute[] = [
  { method: "GET", path: "/logout", access: "public", handle: rpLogout },
  // An app's request carries no CSRF token. It signs out only with an ID token of the session; without one, the
  // user confirms on a page whose form carries the token.
  {
    method: "POST",
    path: "/logout",
    access: "public",
    csrf: false,
    handle: async (context) => repeatAsGet("/logout", context.form),
  },
  {
    method: "POST",
    path: "/signout",
    access: "public",
    async handle(context) {
      const id = context.form.get("flow");
      const found = await findFlow(context, id);
      if (id !== null && found !== undefined) {
        await deleteFlow(context, id);
      }
      // An app's logout the user confirmed, and the switcher's "sign out of all", end every account; the
      // header's button ends the one its page acts as.
      const isAll = found?.flow.kind === "logout" || context.form.get("all") === "1";
      const { accounts, signedIn } = context;
      const ending = isAll ? accounts : signedIn === undefined ? [] : [signedIn];
      await signOut(context, ending);
      const location = found?.flow.kind === "logout" ? found.flow.location : undefined;
      if (location === undefined) {
        // The first account left, or the sign-in page, which says the sign-out happened: all the flag does.
        return redirect(accounts.length > ending.length ? "/u/0/" : "/u/0/login?done=signedOut");
      }
      // The app's registered `post_logout_redirect_uri`, which the provider checked.
      return new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
    },
  },
];
