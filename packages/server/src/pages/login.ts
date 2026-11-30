import { object, optional, searchParams, string } from "@codenhub/validation";
import { MAX_PASSWORD_LENGTH, randomId } from "@symbolon/core";

import { startSession } from "../sessions";
import type { AppRoute, Context } from "../web/context";
import { cookieHeader, SESSION_COOKIE } from "../web/cookies";
import { html } from "../web/html";
import { localPath, redirect } from "../web/responses";
import { csrfField, field, formAlert } from "./forms";
import { page } from "./layout";
import { MAX_EMAIL_LENGTH } from "./setup";

const loginForm = searchParams(
  object({
    email: string({ trim: true, case: "lower", max: MAX_EMAIL_LENGTH }),
    password: string({ max: MAX_PASSWORD_LENGTH * 4 }),
    next: optional(string({ max: 2048 })),
  }),
);

function loginPage(
  context: Context,
  state: { email?: string | undefined; next: string; alert?: string; status?: number },
): Response {
  const { t } = context;
  return page(context, {
    title: t("login.title"),
    status: state.status,
    body: html`
      ${formAlert(state.alert)}
      <form class="stack" method="post" action="/login">
        ${csrfField(context)}
        <input type="hidden" name="next" value="${state.next}" />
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
        <div class="cluster">
          <button class="btn primary" type="submit">${t("login.submit")}</button>
        </div>
      </form>
    `,
  });
}

/** `/login` and `/logout`. */
export const loginRoutes: readonly AppRoute[] = [
  {
    method: "GET",
    path: "/login",
    access: "public",
    async handle(context) {
      const next = localPath(context.url.searchParams.get("next"));
      if (context.signedIn !== undefined) {
        return redirect(next);
      }
      return loginPage(context, { next });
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
      if (!parsed.ok) {
        return loginPage(context, { next, alert: t("login.failed"), status: 400 });
      }
      const { email, password } = parsed.value;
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
        return loginPage(context, { email, next, alert: t("login.failed"), status: 401 });
      }
      const { user } = found;
      if (user.status !== "active") {
        // Said only to someone who knows the password: it reveals nothing to anyone else.
        const alert = user.status === "disabled" ? t("login.disabled") : t("login.failed");
        return loginPage(context, { email, next, alert, status: 403 });
      }
      if (check.needsRehash) {
        await store.users.rehashPassword(user.id, await hasher.hash(password), stored);
      }
      if (context.signedIn !== undefined) {
        // A sign-in always gets a fresh session, so a session id planted before it is worth nothing after.
        await store.sessions.delete(context.signedIn.session.id, undefined);
      }
      const { session, token } = await startSession(
        store,
        user,
        ["pwd"],
        context.now,
        { ip: context.ip, userAgent: context.request.headers.get("User-Agent") },
        { action: "user.signed_in" },
      );
      context.cookies.push(cookieHeader(SESSION_COOKIE, token, session.expiresAt - context.now));
      return redirect(next);
    },
  },
  {
    method: "POST",
    path: "/logout",
    access: "public",
    async handle(context) {
      const { signedIn } = context;
      if (signedIn !== undefined) {
        await context.services.store.sessions.delete(signedIn.session.id, {
          id: randomId(),
          at: context.now,
          action: "user.signed_out",
          actor: { type: "user", id: signedIn.user.id },
          targetType: "session",
          targetId: signedIn.session.id,
          ip: context.ip,
        });
      }
      context.cookies.push(cookieHeader(SESSION_COOKIE, "", 0));
      return redirect("/login");
    },
  },
];
