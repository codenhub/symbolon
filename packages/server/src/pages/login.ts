import { object, optional, searchParams, string } from "@codenhub/validation";
import { MAX_PASSWORD_LENGTH, randomId, sha256, type User } from "@symbolon/core";

import { accountLimit, accountPath, setAccounts } from "../accounts";
import { rememberBrowser } from "../devices";
import { beginSignIn } from "../limits";
import { mailSettings } from "../mail";
import { isMfaLocked, isMfaRequired } from "../mfa";
import { createFlow } from "../oidc/flows";
import { registrationMode } from "../registration";
import { renewSession, startSession } from "../sessions";
import type { AppRoute, Context } from "../web/context";
import { html } from "../web/html";
import { localPath, redirect } from "../web/responses";
import { loginFlow, signedInDuringFlow } from "./authorize";
import { csrfField, field, formAlert } from "./forms";
import { page } from "./layout";
import { MAX_EMAIL_LENGTH } from "./setup";
import { tile, toast } from "./ui";

const loginForm = searchParams(
  object({
    email: string({ trim: true, case: "lower", max: MAX_EMAIL_LENGTH }),
    password: string({ max: MAX_PASSWORD_LENGTH * 4 }),
    next: optional(string({ max: 2048 })),
    flow: optional(string({ max: 128 })),
    reauth: optional(string({ max: 1 })),
  }),
);

/** The authorization flow a sign-in continues, as the login page shows it. */
type LoginFlow = Awaited<ReturnType<typeof loginFlow>>;

/** How long the second step of a sign-in may take after the password, in seconds. */
export const SIGN_IN_SECONDS = 600;

/**
 * Whether this browser can take one more account: it is under the instance's limit, or already holds the account
 * that signs in, whose session a sign-in renews.
 *
 * @param context - The request.
 * @param email - The address signing in.
 * @returns Whether the sign-in may go on.
 */
export async function hasRoomFor(context: Context, email: string): Promise<boolean> {
  return (
    context.accounts.some((account) => account.user.email === email) ||
    context.accounts.length < (await accountLimit(context.services.store))
  );
}

/**
 * Signs a user in once every factor is proved, alongside the accounts already signed in in this browser: renews
 * the user's session when the browser holds one, so the apps holding its id keep it, or starts one at the end of
 * the list, under a fresh cookie value either way. Ends no other account's session.
 *
 * @param context - The request.
 * @param user - Who proved who they are.
 * @param amr - How, as RFC 8176 values.
 * @param authorizeFlow - The authorization flow the sign-in is for, if any.
 * @returns The account's position in the browser, or `"full"` when the browser holds as many accounts as the
 *   instance allows and this is not one of them.
 */
export async function signInAs(
  context: Context,
  user: User,
  amr: readonly string[],
  authorizeFlow: string | undefined,
): Promise<number | "full"> {
  const { store } = context.services;
  // Every sign-in gets a fresh cookie value, so a value planted before it is worth nothing after. The same user
  // keeps their session, and the `sid` apps hold.
  const accounts = [...context.accounts];
  let position = accounts.findIndex((account) => account.user.id === user.id);
  const existing = accounts[position];
  let started;
  if (existing !== undefined) {
    started = await renewSession(store, existing.session, amr, context.now, context.ip);
    accounts[position] = { ...existing, ...started };
  } else {
    if (accounts.length >= (await accountLimit(store))) {
      return "full";
    }
    started = await startSession(
      store,
      user,
      amr,
      context.now,
      { ip: context.ip, userAgent: context.request.headers.get("User-Agent") },
      { action: "user.signed_in" },
    );
    position = accounts.push({ ...started, user }) - 1;
  }
  setAccounts(context, accounts);
  await rememberBrowser(context, user.email);
  if (authorizeFlow !== undefined) {
    await signedInDuringFlow(context, authorizeFlow, started.session.id);
  }
  return position;
}

/**
 * Where a sign-in goes once done: back to the authorization flow it is for, or to `next` as the account that
 * signed in.
 *
 * @param next - A local path.
 * @param authorizeFlow - The authorization flow, if any.
 * @param position - The account's position in the browser.
 * @returns The path.
 */
export function afterSignIn(next: string, authorizeFlow: string | undefined, position: number): string {
  return authorizeFlow === undefined ? accountPath(position, next) : `/authorize/continue?flow=${authorizeFlow}`;
}

/**
 * The page a sign-in gets when the browser already holds as many accounts as the instance allows.
 *
 * @param context - The request.
 * @param state - Where the sign-in was going: `next`, and the app's flow if any, which the page keeps.
 * @returns The page, asking to sign out of one first.
 */
export async function accountsFullPage(
  context: Context,
  state: { readonly next: string; readonly flow: LoginFlow },
): Promise<Response> {
  return loginPage(context, {
    ...state,
    alert: context.t("login.accountsFull", { limit: await accountLimit(context.services.store) }),
    status: 409,
  });
}

async function loginPage(
  context: Context,
  state: {
    email?: string | undefined;
    next: string;
    flow?: LoginFlow;
    /** Whether the user is signed in and confirms their password for a page that needs a recent sign-in. */
    isReauth?: boolean;
    /** Whether the browser was just signed out, which the page says before anything else. */
    isSignedOut?: boolean;
    alert?: string;
    status?: number;
  },
): Promise<Response> {
  const { t } = context;
  const { flow } = state;
  // A reset link needs mail, and someone confirming their password is already signed in.
  const canReset = state.isReauth !== true && (await mailSettings(context.services)) !== undefined;
  // Signing up confirms the address by email, so it is offered only with mail.
  const canRegister = canReset && (await registrationMode(context.services.store)) === "open";
  return page(context, {
    title: state.isReauth === true ? t("login.reauthTitle") : t("login.title"),
    // The heading names who the account is with: the operator's name, or the instance's.
    heading: state.isReauth === true ? undefined : t("login.heading", { name: context.branding.name }),
    description:
      flow !== undefined
        ? t("authorize.loginFor", { app: flow.appName })
        : state.isReauth === true
          ? t("login.reauth")
          : undefined,
    // Confirming a password is a step inside the app, so it shows the step's icon; signing in shows the brand alone.
    lead: state.isReauth === true ? tile("ic-phosphor-lock-key", "accent") : undefined,
    status: state.status,
    // Signing in is one task, also for someone signed in who confirms their password or an app's sign-in.
    isFocused: true,
    // The sign-in of a flow may end at the app's redirect URI, after the redirects that follow the form.
    formTargets: flow === undefined ? undefined : [flow.flow.interaction.redirectUri],
    links:
      canReset || canRegister
        ? html`
            ${
              canReset &&
              html`
                <a href="/password/forgot">${t("login.forgot")}</a>
              `
            }
            ${
              canRegister &&
              html`
                <a href="/register">${t("login.register")}</a>
              `
            }
          `
        : undefined,
    body: html`
      ${state.isSignedOut === true && toast(context, { intent: "success", text: t("login.signedOut") })}
      ${formAlert(state.alert)}
      <form class="stack" method="post" action="/login">
        ${csrfField(context)}
        ${
          flow === undefined
            ? html`
                <input type="hidden" name="next" value="${state.next}" />
                ${
                  state.isReauth === true
                    ? html`
                        <input type="hidden" name="reauth" value="1" />
                      `
                    : ""
                }
              `
            : html`
                <input type="hidden" name="flow" value="${flow.id}" />
              `
        }
        ${field({
          name: "email",
          label: t("common.email"),
          type: "email",
          autocomplete: "username",
          value: state.email,
          maxLength: MAX_EMAIL_LENGTH,
          hasFocus: state.email === undefined,
        })}
        ${field({
          name: "password",
          label: t("common.password"),
          type: "password",
          autocomplete: "current-password",
          hasFocus: state.email !== undefined,
        })}
        <div class="form-actions">
          <button class="btn primary" type="submit">${t("login.submit")}</button>
        </div>
      </form>
    `,
  });
}

/** `/login`, on its own or for an app's authorization request. */
export const loginRoutes: readonly AppRoute[] = [
  {
    method: "GET",
    path: "/login",
    access: "public",
    async handle(context) {
      const next = localPath(context.url.searchParams.get("next"));
      const flow = await loginFlow(context, context.url.searchParams.get("flow"));
      if (flow === undefined) {
        const { signedIn } = context;
        // "Use another account" signs in one more, whoever is signed in.
        if (signedIn === undefined || context.url.searchParams.get("add") === "1") {
          return loginPage(context, { next, isSignedOut: context.url.searchParams.get("done") === "signedOut" });
        }
        // A page that needs a recent sign-in sent the user here to confirm their password.
        return context.url.searchParams.get("reauth") === "1"
          ? loginPage(context, { email: signedIn.user.email, next, isReauth: true })
          : redirect(next);
      }
      // A flow sends a signed-in user here to sign in again, as the account it chose unless they choose otherwise;
      // "Use another account" signs in one more.
      const hint = flow.flow.interaction.loginHint;
      const chosen = context.accounts.find(({ session }) => session.id === flow.flow.chosenSession);
      const email =
        context.url.searchParams.get("add") === "1"
          ? undefined
          : (chosen?.user.email ?? (hint !== undefined && hint.length <= MAX_EMAIL_LENGTH ? hint : undefined));
      return loginPage(context, { email, next, flow });
    },
  },
  {
    method: "POST",
    path: "/login",
    access: "public",
    async handle(context) {
      const { store, hasher, dummyHash } = context.services;
      const { t } = context;
      const parsed = loginForm(context.form);
      const next = localPath(parsed.ok ? (parsed.value.next ?? null) : null);
      const flow = parsed.ok ? await loginFlow(context, parsed.value.flow ?? null) : undefined;
      const isReauth = parsed.ok && parsed.value.reauth === "1" && context.signedIn !== undefined;
      if (!parsed.ok) {
        return loginPage(context, { next, flow, alert: t("login.failed"), status: 400 });
      }
      const { email, password } = parsed.value;
      // Said before the password is checked, from what the browser holds: it reveals nothing about the account.
      if (!(await hasRoomFor(context, email))) {
        return accountsFullPage(context, { next, flow });
      }
      // Refused before the password is checked, the same whether or not the address has an account (invariant 3).
      const attempt = await beginSignIn(context, email);
      if (attempt === undefined) {
        return loginPage(context, { email, next, flow, isReauth, alert: t("login.tooMany"), status: 429 });
      }
      const found = await store.users.findByEmail(email);
      // A missing account, or one without a password yet, is checked against a dummy hash, so the response
      // takes as long as a wrong password does and says the same (invariant 3).
      const stored = found?.passwordHash;
      const check = await hasher.verify(password, stored ?? dummyHash);
      if (found === undefined || stored === undefined || !check.isMatch) {
        await store.audit.record({
          id: randomId(),
          at: context.now,
          action: "user.sign_in_failed",
          actor: { type: "anonymous" },
          targetType: found === undefined ? undefined : "user",
          targetId: found?.user.id,
          ip: context.ip,
          details: { reason: found === undefined ? "unknown_account" : "wrong_password" },
        });
        await attempt.failed();
        return loginPage(context, { email, next, flow, isReauth, alert: t("login.failed"), status: 401 });
      }
      const { user } = found;
      await attempt.succeeded();
      if (user.status !== "active") {
        // Said only to someone who knows the password: it reveals nothing to anyone else.
        const alert = user.status === "disabled" ? t("login.disabled") : t("login.failed");
        return loginPage(context, { email, next, flow, alert, status: 403 });
      }
      // The hash the account has from here on, unless a new password was set meanwhile, which the second step
      // then sees.
      let proved = stored;
      if (check.needsRehash) {
        proved = await hasher.hash(password);
        await store.users.rehashPassword(user.id, proved, stored);
        // Another sign-in may have upgraded the hash first, so this one was not kept. The hash kept instead is
        // bound only if it is of the same password: a new one must still end this sign-in.
        const kept = (await store.users.findById(user.id))?.passwordHash;
        if (kept !== undefined && kept !== proved && (await hasher.verify(password, kept)).isMatch) {
          proved = kept;
        }
      }
      // A second factor, when the user has one or must set one up, comes before any session: until then the
      // request is as signed in, or out, as it was.
      const factor = await store.mfa.findTotp(user.id);
      const stage =
        factor?.isConfirmed === true ? "verify" : (await isMfaRequired(store, user.id)) ? "enroll" : undefined;
      if (stage === "verify" && (await isMfaLocked(context, user.id))) {
        return loginPage(context, { email, next, flow, isReauth, alert: t("mfa.locked"), status: 429 });
      }
      if (stage !== undefined) {
        const signIn = await createFlow(
          context,
          {
            kind: "sign_in",
            userId: user.id,
            passwordDigest: await sha256(proved),
            stage,
            next,
            authorizeFlow: flow?.id,
          },
          context.now + SIGN_IN_SECONDS,
        );
        return redirect(`/login/${stage === "verify" ? "code" : "setup"}?sign_in=${signIn}`);
      }
      const position = await signInAs(context, user, ["pwd"], flow?.id);
      return position === "full"
        ? accountsFullPage(context, { next, flow })
        : redirect(afterSignIn(next, flow?.id, position));
    },
  },
];
