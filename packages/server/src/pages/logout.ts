import { createFlow, deleteFlow, findFlow, FLOW_SECONDS } from "../oidc/flows";
import { endSession } from "../oidc/logout";
import type { AppRoute, Context } from "../web/context";
import { cookieHeader, SESSION_COOKIE } from "../web/cookies";
import { html } from "../web/html";
import { redirect, repeatAsGet } from "../web/responses";
import { csrfField } from "./forms";
import { errorPage, page } from "./layout";

function signedOutPage(context: Context): Response {
  const { t } = context;
  return page(
    { ...context, signedIn: undefined },
    {
      title: t("logout.signedOutTitle"),
      body: html`
        <p class="text-body">${t("logout.signedOut")}</p>
        <div class="form-actions fill"><a class="btn secondary" href="/login">${t("login.submit")}</a></div>
      `,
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
    isFocused: true,
    hasSignOut: false,
    formTargets: location === undefined ? undefined : [location],
    body: html`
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
        return redirect("/login");
      }
      // The app's registered `post_logout_redirect_uri`, which the provider checked.
      return new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
    },
  },
];
