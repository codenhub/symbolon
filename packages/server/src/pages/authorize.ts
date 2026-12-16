import type { AuthorizationDenial, AuthorizationGrant } from "@codenhub/oidc/provider";
import { object, searchParams, string } from "@codenhub/validation";
import { randomId, type App } from "@symbolon/core";

import type { Account } from "../accounts";
import type { Translate } from "../i18n";
import { createFlow, deleteFlow, findFlow, FLOW_SECONDS, saveFlow, type AuthorizeFlow } from "../oidc/flows";
import { mayUseApp } from "../oidc/provider";
import type { AppRoute, Context } from "../web/context";
import { html } from "../web/html";
import { redirect, repeatAsGet } from "../web/responses";
import { csrfField } from "./forms";
import { forbidden } from "./illustrations";
import { avatar, errorPage, firstCharacter, instanceMark, page } from "./layout";
import { tile } from "./ui";

// The scopes the consent page describes in its own words; any other is named as it is.
const KNOWN_SCOPES = ["openid", "profile", "email", "address", "phone", "offline_access", "roles"] as const;

const consentForm = searchParams(
  object({
    flow: string({ max: 128 }),
    decision: string({ max: 16 }),
  }),
);

const chooseForm = searchParams(
  object({
    flow: string({ max: 128 }),
    session: string({ max: 128 }),
  }),
);

/** A flow found for this browser, with its id. */
interface Found {
  readonly id: string;
  readonly flow: AuthorizeFlow;
  readonly expiresAt: number;
}

async function findAuthorizeFlow(context: Context, id: string | null): Promise<Found | undefined> {
  const found = await findFlow(context, id);
  if (id === null || found === undefined || found.flow.kind !== "authorize") {
    return undefined;
  }
  return { id, flow: found.flow, expiresAt: found.expiresAt };
}

function isSilent(flow: AuthorizeFlow): boolean {
  return flow.interaction.prompt.includes("none");
}

function expired(context: Context): Response {
  return errorPage(context, 400, context.t("authorize.expired"), context.t("error.expiredTitle"));
}

/**
 * Ends a flow with the app's answer: a code for a grant, or the error for a denial.
 *
 * @param context - The request.
 * @param found - The flow.
 * @param outcome - What to send the app.
 * @returns The provider's response, a redirect to the app or the page that posts to it.
 */
async function finish(
  context: Context,
  found: Found,
  outcome: AuthorizationGrant | AuthorizationDenial,
): Promise<Response> {
  await deleteFlow(context, found.id);
  const provider = await context.services.provider();
  const result = await provider.completeAuthorization(found.flow.interaction.id, outcome);
  // Without a result, the interaction expired, or its app was disabled, deleted or changed since: nothing to
  // redirect to.
  return result.ok ? result.value : expired(context);
}

/** The account the flow goes on as, a choice still to make, or a sign-in still to happen. */
type AccountPick = { readonly account: Account } | "choose" | "sign_in";

/**
 * Which of the browser's accounts a flow goes on as (docs/architecture.md, "Several accounts"): the one it already
 * chose, unless the app asks the user to choose; the one a hint names; or the only one. A hint naming none asks
 * for a sign-in as that user, and two or more accounts with no hint ask the user to choose.
 */
function pickAccount(context: Context, flow: AuthorizeFlow): AccountPick {
  const { accounts } = context;
  const { interaction } = flow;
  const chosen = accounts.find(({ session }) => session.id === flow.chosenSession);
  if (chosen !== undefined) {
    return { account: chosen };
  }
  if (interaction.prompt.includes("select_account")) {
    return accounts.length === 0 ? "sign_in" : "choose";
  }
  const subject = interaction.idTokenHint?.subject;
  const email = interaction.loginHint?.trim().toLowerCase();
  if (subject !== undefined || (email !== undefined && email !== "")) {
    const hinted = accounts.find(({ user }) => user.id === subject || user.email === email);
    return hinted === undefined ? "sign_in" : { account: hinted };
  }
  const [only, second] = accounts;
  return only === undefined ? "sign_in" : second === undefined ? { account: only } : "choose";
}

/**
 * The account a flow chose, for the pages after the choice.
 *
 * @param context - The request.
 * @param flow - The flow.
 * @returns The account, while the browser still holds it.
 */
function chosenAccount(context: Context, flow: AuthorizeFlow): Account | undefined {
  return context.accounts.find(({ session }) => session.id === flow.chosenSession);
}

/**
 * Takes a flow as far as it can go: to the login page, the account chooser, the consent page, or the app.
 *
 * @param context - The request.
 * @param found - The flow.
 * @returns The response.
 */
async function proceed(context: Context, found: Found): Promise<Response> {
  const { flow } = found;
  const { interaction } = flow;
  const silent = isSilent(flow);
  const picked = pickAccount(context, flow);
  if (picked === "choose") {
    // OpenID Connect Core §3.1.2.6: the user must choose, which `prompt=none` forbids.
    return silent
      ? finish(context, found, { error: "account_selection_required" })
      : redirect(`/authorize/choose?flow=${found.id}`);
  }
  const signedIn = picked === "sign_in" ? undefined : picked.account;
  if (signedIn !== undefined && flow.chosenSession !== signedIn.session.id) {
    // Every later step, and the pages it shows, go on as this account.
    await saveFlow(context, found.id, { ...flow, chosenSession: signedIn.session.id }, found.expiresAt);
  }

  // OpenID Connect Core §3.1.2.1: `prompt=login` and `max_age` ask for a sign-in during this request, or a recent one.
  // A sign-in during this flow satisfies both, whatever the clock of the instance that recorded it said.
  const signedInDuringFlow = signedIn !== undefined && flow.signedInSession === signedIn.session.id;
  const needsLogin =
    signedIn === undefined ||
    (!signedInDuringFlow &&
      (interaction.prompt.includes("login") ||
        (interaction.maxAge !== undefined && signedIn.session.authTime < interaction.createdAt - interaction.maxAge)));
  if (needsLogin) {
    return silent ? finish(context, found, { error: "login_required" }) : redirect(`/login?flow=${found.id}`);
  }
  const { session, user } = signedIn;
  if (interaction.idTokenHint !== undefined && interaction.idTokenHint.subject !== user.id) {
    // The app asked for another user than the one signed in here.
    return finish(context, found, { error: "login_required" });
  }

  const { store } = context.services;
  const app = await store.apps.find(interaction.clientId);
  if (app === undefined || !app.isEnabled) {
    return finish(context, found, { error: "access_denied" });
  }
  if (!mayUseApp(app, user.id, await store.users.rolesOf(user.id))) {
    return silent ? finish(context, found, { error: "access_denied" }) : noAccessPage(context, found, app);
  }

  // Apps the admin marked first-party need no consent; `prompt=consent` asks anyway, as the app wants.
  const consent = app.isFirstParty ? undefined : await store.consents.find(user.id, app.clientId);
  const isCovered =
    app.isFirstParty || (consent !== undefined && interaction.scopes.every((scope) => consent.scopes.includes(scope)));
  const needsConsent = !isCovered || (interaction.prompt.includes("consent") && flow.hasConsented !== true);
  if (needsConsent) {
    return silent ? finish(context, found, { error: "consent_required" }) : redirect(`/consent?flow=${found.id}`);
  }

  // Instances sharing a store can disagree on the time by a little: a sign-in recorded by one whose clock is ahead
  // would be in the future here, and one during this flow by one whose clock is behind would precede the request,
  // which the provider refuses under `prompt=login` or `max_age`. The time reported is brought within those bounds,
  // off by at most the difference.
  const earliest = signedInDuringFlow ? interaction.createdAt : 0;
  return finish(context, found, {
    subject: user.id,
    authTime: Math.min(Math.max(session.authTime, earliest), context.now),
    scopes: interaction.scopes,
    ...(session.amr.length > 0 ? { amr: session.amr } : {}),
    sessionId: session.id,
  });
}

/** The account chooser, shown when two or more accounts are signed in, or when the app asked the user to choose. */
async function choosePage(context: Context, found: Found): Promise<Response> {
  const { t } = context;
  const app = await context.services.store.apps.find(found.flow.interaction.clientId);
  return page(context, {
    title: t("authorize.chooseTitle"),
    description: t("authorize.chooseFor", { app: app?.name ?? found.flow.interaction.clientId }),
    lead: tile("ic-phosphor-users", "accent"),
    isFocused: true,
    hasSignOut: false,
    formTargets: [found.flow.interaction.redirectUri],
    body: html`
      <ul class="account-choices">
        ${context.accounts.map(
          ({ session, user }) => html`
            <li>
              <form method="post" action="/authorize/choose">
                ${csrfField(context)}
                <input type="hidden" name="flow" value="${found.id}" />
                <input type="hidden" name="session" value="${session.id}" />
                <button class="account-choice" type="submit">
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
                  <i class="ic-phosphor-caret-right" aria-hidden="true"></i>
                </button>
              </form>
            </li>
          `,
        )}
        <li>
          <a class="account-choice" href="${`/login?flow=${found.id}&add=1`}">
            <span class="avatar account-choice-add" aria-hidden="true"><i class="ic-phosphor-plus"></i></span>
            <span class="consent-account-text">
              <span class="consent-account-name">${t("common.useAnotherAccount")}</span>
            </span>
          </a>
        </li>
      </ul>
    `,
  });
}

// Going back tells the app the user was refused, as denying consent does.
function noAccessPage(context: Context, found: Found, app: App): Response {
  const { t } = context;
  return page(context, {
    title: t("authorize.noAccessTitle"),
    illustration: forbidden(),
    status: 403,
    isFocused: true,
    formTargets: [found.flow.interaction.redirectUri],
    body: html`
      <div class="outcome">
        <p class="text-body outcome-text">${t("authorize.noAccess", { app: app.name })}</p>
      </div>
      <form class="form-actions fill outcome-actions" method="post" action="/consent">
        ${csrfField(context)}
        <input type="hidden" name="flow" value="${found.id}" />
        <button class="btn secondary" type="submit" name="decision" value="deny">
          <i class="btn-icon ic-phosphor-arrow-left" aria-hidden="true"></i>
          <span>${t("authorize.back", { app: app.name })}</span>
        </button>
      </form>
    `,
  });
}

/**
 * Where allowing sends the user, as the consent page says it: the site's host for a web app, "an app on this
 * device" for a loopback address (RFC 8252 §7.3), and the scheme for an app's own one (RFC 8252 §7.1), such as
 * `com.example.app:/callback`, which has no host to name.
 *
 * @param t - The request's translate function.
 * @param redirectUri - The redirect URI the app asked for, which the provider checked.
 * @returns The sentence.
 */
export function returnTo(t: Translate, redirectUri: string): string {
  const url = new URL(redirectUri);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return t("authorize.returnToApp", { scheme: url.protocol.slice(0, -1) });
  }
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]") {
    return t("authorize.returnToDevice");
  }
  return t("authorize.returnTo", { host: url.host });
}

const SCOPE_ICONS: Readonly<Record<(typeof KNOWN_SCOPES)[number], string>> = {
  openid: "ic-phosphor-user-circle",
  profile: "ic-phosphor-identification-card",
  email: "ic-phosphor-envelope-simple",
  address: "ic-phosphor-map-pin",
  phone: "ic-phosphor-phone",
  offline_access: "ic-phosphor-arrows-clockwise",
  roles: "ic-phosphor-users-three",
};

/**
 * A scope as the consent page and the account page describe it to the person it is about.
 *
 * @param context - The request, for its language.
 * @param scope - The scope's name.
 * @returns Its icon class and its words; a scope Symbolon does not know is named as it is.
 */
export function describeScope(context: Context, scope: string): { readonly icon: string; readonly text: string } {
  const known = KNOWN_SCOPES.find((name) => name === scope);
  return known === undefined
    ? { icon: "ic-phosphor-key", text: context.t("scope.other", { scope }) }
    : { icon: SCOPE_ICONS[known], text: context.t(`scope.${known}`) };
}

function consentPage(context: Context, found: Found, app: App, user: Account["user"]): Response {
  const { t } = context;
  const { interaction } = found.flow;
  const scopes = interaction.scopes.map((scope) => describeScope(context, scope));
  return page(context, {
    title: t("authorize.title", { app: app.name }),
    // The app, a link drawing itself between, and the instance whose account it asks for.
    lead: html`
      <div class="handshake" aria-hidden="true">
        <span class="app-mark">${firstCharacter(app.name)}</span>
        <span class="handshake-link">
          <span></span>
          <span></span>
          <span></span>
        </span>
        ${instanceMark(context)}
      </div>
    `,
    isFocused: true,
    // Who is agreeing shows in the sheet, with the way to be someone else.
    hasSignOut: false,
    formTargets: [interaction.redirectUri],
    body: html`
      <div class="consent-account">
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
        <a class="consent-account-switch" href="/authorize/choose?flow=${found.id}">${t("authorize.notYou")}</a>
      </div>
      <div class="stack tight">
        <p class="text-label">${t("authorize.wants")}</p>
        <ul class="scopes">
          ${scopes.map(
            ({ icon, text }) => html`
              <li>
                ${tile(icon, "neutral")}
                <span>${text}</span>
              </li>
            `,
          )}
        </ul>
      </div>
      <p class="hint consent-return">
        <i class="ic-phosphor-arrow-square-out" aria-hidden="true"></i>
        <span>${returnTo(context.t, interaction.redirectUri)}</span>
      </p>
      <form class="form-actions fill" method="post" action="/consent">
        ${csrfField(context)}
        <input type="hidden" name="flow" value="${found.id}" />
        <button class="btn secondary" type="submit" name="decision" value="deny">${t("authorize.deny")}</button>
        <button class="btn primary" type="submit" name="decision" value="allow">${t("authorize.allow")}</button>
      </form>
    `,
  });
}

/** Starts a flow from an authorization request. */
async function begin(context: Context): Promise<Response> {
  const provider = await context.services.provider();
  const result = await provider.beginAuthorization(context.request);
  if (!result.ok) {
    // An error the app can be told goes to its redirect URI; one about the app or the URI itself cannot.
    return (
      result.error.redirect ??
      errorPage(context, 400, context.t("authorize.invalid"), context.t("authorize.invalidTitle"))
    );
  }
  const interaction = result.value;
  const flow: AuthorizeFlow = { kind: "authorize", interaction };
  const expiresAt = interaction.createdAt + FLOW_SECONDS;
  const id = await createFlow(context, flow, expiresAt);
  return proceed(context, { id, flow, expiresAt });
}

/**
 * The flow behind the login page, when there is one: the page then says which app the sign-in is for.
 *
 * @param context - The request.
 * @param id - The `flow` parameter.
 * @returns The flow and its app, or `undefined`.
 */
export async function loginFlow(
  context: Context,
  id: string | null,
): Promise<{ readonly id: string; readonly flow: AuthorizeFlow; readonly appName: string } | undefined> {
  const found = await findAuthorizeFlow(context, id);
  if (found === undefined) {
    return undefined;
  }
  const app = await context.services.store.apps.find(found.flow.interaction.clientId);
  return { id: found.id, flow: found.flow, appName: app?.name ?? found.flow.interaction.clientId };
}

/**
 * Records that a sign-in happened during a flow, which satisfies its `prompt=login`, and that the flow goes on as
 * the account that signed in.
 *
 * @param context - The request.
 * @param id - The flow.
 * @param sessionId - The session the sign-in started or renewed.
 */
export async function signedInDuringFlow(context: Context, id: string, sessionId: string): Promise<void> {
  const found = await findAuthorizeFlow(context, id);
  if (found !== undefined) {
    await saveFlow(
      context,
      id,
      { ...found.flow, signedInSession: sessionId, chosenSession: sessionId },
      found.expiresAt,
    );
  }
}

/** The authorization endpoint and the pages of its flow: login hands back to `/authorize/continue`. */
export const authorizeRoutes: readonly AppRoute[] = [
  { method: "GET", path: "/authorize", access: "public", handle: begin },
  // An app's request carries no CSRF token, and changes nothing: it starts a flow, as the `GET` it becomes does.
  {
    method: "POST",
    path: "/authorize",
    access: "public",
    csrf: false,
    handle: async (context) => repeatAsGet("/authorize", context.form),
  },
  {
    method: "GET",
    path: "/authorize/continue",
    access: "public",
    async handle(context) {
      const found = await findAuthorizeFlow(context, context.url.searchParams.get("flow"));
      return found === undefined ? expired(context) : proceed(context, found);
    },
  },
  {
    method: "GET",
    path: "/authorize/choose",
    access: "public",
    async handle(context) {
      const found = await findAuthorizeFlow(context, context.url.searchParams.get("flow"));
      if (found === undefined) {
        return expired(context);
      }
      return context.accounts.length === 0 ? redirect(`/login?flow=${found.id}`) : choosePage(context, found);
    },
  },
  {
    method: "POST",
    path: "/authorize/choose",
    access: "public",
    async handle(context) {
      const parsed = chooseForm(context.form);
      const found = parsed.ok ? await findAuthorizeFlow(context, parsed.value.flow) : undefined;
      // Only an account this browser holds: a session id from elsewhere chooses nothing.
      const account = context.accounts.find(({ session }) => parsed.ok && session.id === parsed.value.session);
      if (found === undefined) {
        return expired(context);
      }
      if (account === undefined) {
        return choosePage(context, found);
      }
      const flow: AuthorizeFlow = { ...found.flow, chosenSession: account.session.id };
      await saveFlow(context, found.id, flow, found.expiresAt);
      return proceed(context, { ...found, flow });
    },
  },
  {
    method: "GET",
    path: "/consent",
    access: "signed-in",
    async handle(context) {
      const found = await findAuthorizeFlow(context, context.url.searchParams.get("flow"));
      const user = found === undefined ? undefined : chosenAccount(context, found.flow)?.user;
      if (found === undefined || user === undefined) {
        return expired(context);
      }
      const app = await context.services.store.apps.find(found.flow.interaction.clientId);
      if (app === undefined) {
        return finish(context, found, { error: "access_denied" });
      }
      return consentPage(context, found, app, user);
    },
  },
  {
    method: "POST",
    path: "/consent",
    access: "signed-in",
    async handle(context) {
      const parsed = consentForm(context.form);
      const found = parsed.ok ? await findAuthorizeFlow(context, parsed.value.flow) : undefined;
      const user = found === undefined ? undefined : chosenAccount(context, found.flow)?.user;
      if (!parsed.ok || found === undefined || user === undefined) {
        return expired(context);
      }
      if (parsed.value.decision !== "allow") {
        return finish(context, found, { error: "access_denied" });
      }
      const { store } = context.services;
      const { clientId, scopes } = found.flow.interaction;
      const earlier = await store.consents.find(user.id, clientId);
      const granted = [...new Set([...(earlier?.scopes ?? []), ...scopes])];
      await store.consents.save(user.id, clientId, granted, context.now, {
        id: randomId(),
        at: context.now,
        action: "consent.granted",
        actor: { type: "user", id: user.id },
        targetType: "app",
        targetId: clientId,
        ip: context.ip,
        details: { scopes: [...scopes] },
      });
      const flow: AuthorizeFlow = { ...found.flow, hasConsented: true };
      await saveFlow(context, found.id, flow, found.expiresAt);
      return proceed(context, { ...found, flow });
    },
  },
];
