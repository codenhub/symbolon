import { createFlow, deleteFlow, findFlow, FLOW_SECONDS } from "../oidc/flows";
import { endSession } from "../oidc/logout";
import type { AppRoute, Context } from "../web/context";
import { cookieHeader, SESSION_COOKIE } from "../web/cookies";
import { html } from "../web/html";
import { redirect, repeatAsGet } from "../web/responses";
import { csrfField } from "./forms";
import { signedOut } from "./illustrations";
import { avatar, errorPage, outcome, page } from "./layout";
import { tile } from "./ui";

function signedOutPage(context: Context): Response {
  const { t } = context;
  return page(
    { ...context, signedIn: undefined },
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

/** Ends the request's session, if any, and has the browser forget its cookie. */
async function signOut(context: Context): Promise<void> {
  if (context.signedIn !== undefined) {
    await endSession(context, context.signedIn, "user.signed_out");
  }
  context.cookies.push(cookieHeader(SESSION_COOKIE, "", 0));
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
  const { signedIn } = context;
  if (signedIn === undefined) {
    return ending.redirect ?? signedOutPage(context);
  }
  // An ID token of this user and session, which the app holds, shows the request comes from an app the user
  // signed in to. Without one, any site could sign the user out, so the user confirms.
  const isHinted =
    ending.subject === signedIn.user.id && (ending.sessionId === undefined || ending.sessionId === signedIn.session.id);
  if (isHinted) {
    await signOut(context);
    return ending.redirect ?? signedOutPage(context);
  }
  const location = ending.redirect?.headers.get("Location") ?? undefined;
  const id = await createFlow(
    context,
    { kind: "logout", location, clientId: ending.clientId },
    context.now + FLOW_SECONDS,
  );
  const app = ending.clientId === undefined ? undefined : await context.services.store.apps.find(ending.clientId);
  return page(context, {
    title: t("logout.title"),
    description:
      app === undefined
        ? t("logout.confirm", { instance: context.branding.name })
        : t("logout.confirmFor", { app: app.name, instance: context.branding.name }),
    lead: tile("ic-phosphor-sign-out", "neutral"),
    isFocused: true,
    hasSignOut: false,
    formTargets: location === undefined ? undefined : [location],
    body: html`
      <div class="consent-account">
        ${avatar(signedIn.user.id, signedIn.user.name || signedIn.user.email)}
        <span class="consent-account-text">
          ${
            signedIn.user.name !== "" &&
            html`
              <span class="consent-account-name">${signedIn.user.name}</span>
            `
          }
          <span class="consent-account-email">${signedIn.user.email}</span>
        </span>
      </div>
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
      await signOut(context);
      const location = found?.flow.kind === "logout" ? found.flow.location : undefined;
      if (location === undefined) {
        // The sign-in page says the sign-out happened, which is all the flag does.
        return redirect("/login?done=signedOut");
      }
      // The app's registered `post_logout_redirect_uri`, which the provider checked.
      return new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
    },
  },
];
