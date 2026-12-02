import { object, searchParams, string } from "@codenhub/validation";
import {
  checkNewPassword,
  generateRecoveryCodes,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  type Session,
} from "@symbolon/core";

import { auditBy, formatTime, table } from "../admin/layout";
import { mailSettings } from "../mail";
import { confirmTotp, isMfaRequired, pendingTotpSecret, recoveryHashes } from "../mfa";
import { endingSessions } from "../oidc/logout";
import { registrationMode } from "../registration";
import { isSessionLive, sessionLifetimes, type SignedIn } from "../sessions";
import type { AppRoute, Context } from "../web/context";
import { html, type Html } from "../web/html";
import { redirect } from "../web/responses";
import { csrfField, field, fieldErrors, formAlert, type FieldErrors } from "./forms";
import { errorPage, page } from "./layout";
import { recoveryCodeList, totpSetup } from "./mfa";

// A password's UTF-16 length bound, before checkNewPassword counts its characters.
const MAX_PASSWORD_UNITS = MAX_PASSWORD_LENGTH * 4;
const MAX_NAME_LENGTH = 200;
const MAX_CODE_LENGTH = 64;

/** The notices a change on the account page may leave, by the `done` parameter. */
const NOTICES = [
  "profileSaved",
  "passwordChanged",
  "mfaRemoved",
  "sessionEnded",
  "otherSessionsEnded",
  "appRemoved",
  "confirmationSent",
  "invitationSent",
] as const;

const profileForm = searchParams(object({ name: string({ trim: true, max: MAX_NAME_LENGTH }) }));
const passwordForm = searchParams(
  object({
    password: string({ min: 1, max: MAX_PASSWORD_UNITS }),
    confirm: string({ max: MAX_PASSWORD_UNITS }),
  }),
);
const codeForm = searchParams(object({ code: string({ trim: true, max: MAX_CODE_LENGTH }) }));

// Every account route is behind `signed-in`, which guarantees a session.
function me(context: Context): SignedIn {
  if (context.signedIn === undefined) {
    throw new Error("An account page was reached without a session.");
  }
  return context.signedIn;
}

function section(title: string, body: Html): Html {
  return html`
    <section class="card stack">
      <h2 class="text-title-sm">${title}</h2>
      ${body}
    </section>
  `;
}

function postButton(context: Context, action: string, label: string, kind = "secondary"): Html {
  return html`
    <form method="post" action="${action}">
      ${csrfField(context)}
      <button class="btn ${kind}" type="submit">${label}</button>
    </form>
  `;
}

async function accountPage(context: Context, state: { errors?: FieldErrors; status?: number } = {}): Promise<Response> {
  const { t } = context;
  const { store } = context.services;
  const { user, session: current } = me(context);
  const errors = state.errors ?? {};
  const [settings, mode, factor, isRequired, sessions, lifetimes, consents, apps] = await Promise.all([
    mailSettings(context.services),
    registrationMode(store),
    store.mfa.findTotp(user.id),
    isMfaRequired(store, user.id),
    store.sessions.listForUser(user.id),
    sessionLifetimes(store),
    store.consents.listForUser(user.id),
    store.apps.list(),
  ]);
  const hasMfa = factor?.isConfirmed === true;
  const codesLeft = hasMfa ? await store.mfa.countRecoveryCodes(user.id) : 0;
  const done = context.url.searchParams.get("done");
  const notice = NOTICES.find((key) => key === done);

  const profile = section(
    t("account.profile"),
    html`
      <form class="stack" method="post" action="/account/profile" novalidate>
        ${csrfField(context)}
        ${field({
          name: "name",
          label: t("common.name"),
          type: "text",
          autocomplete: "name",
          value: context.form.get("name") ?? user.name,
          error: errors["name"],
          maxLength: MAX_NAME_LENGTH,
        })}
        <div class="cluster"><button class="btn primary" type="submit">${t("common.save")}</button></div>
      </form>
      <p class="text-body">
        ${t("account.email", { email: user.email })}
        ${
          !user.isEmailVerified &&
          html`
            <span class="badge">${t("account.emailUnconfirmed")}</span>
          `
        }
      </p>
      ${
        settings !== undefined &&
        html`
          <div class="cluster">
            ${!user.isEmailVerified && postButton(context, "/account/email/confirm", t("account.sendConfirmation"))}
            <a class="btn secondary" href="/account/email">${t("account.changeEmail")}</a>
          </div>
        `
      }
    `,
  );

  const password = section(
    t("account.password"),
    html`
      <p class="text-body">${t("account.passwordIntro")}</p>
      <div class="cluster">
        <a class="btn secondary" href="/account/password">${t("account.changePassword")}</a>
      </div>
    `,
  );

  const mfa = section(
    t("account.mfa"),
    hasMfa
      ? html`
          <p class="text-body"><span class="badge">${t("account.mfaOn")}</span></p>
          <p class="text-body hint">${t("account.codesLeft", { count: codesLeft })}</p>
          <div class="cluster">
            ${postButton(context, "/account/mfa/recovery-codes", t("account.newCodes"))}
            ${!isRequired && postButton(context, "/account/mfa/remove", t("account.removeMfa"), "destructive secondary")}
          </div>
          ${
            isRequired &&
            html`
              <p class="text-body hint">${t("account.mfaRequired")}</p>
            `
          }
        `
      : html`
          <p class="text-body">${t("account.mfaOff")}</p>
          <div class="cluster">
            <a class="btn secondary" href="/account/mfa/setup">${t("account.setUpMfa")}</a>
          </div>
        `,
  );

  // In open mode anyone signs up, so there is no one to invite.
  const invite =
    settings !== undefined &&
    mode === "invite_only" &&
    section(
      t("account.invite"),
      html`
        <p class="text-body">${t("account.inviteIntro")}</p>
        <div class="cluster"><a class="btn secondary" href="/account/invite">${t("account.inviteSomeone")}</a></div>
      `,
    );

  const live = sessions.filter((session) => isSessionLive(session, lifetimes, context.now) && session.level === "full");
  const others = live.filter((session) => session.id !== current.id);
  const sessionRow = (session: Session): Html => html`
    <tr>
      <td>
        ${session.userAgent ?? "—"}
        ${
          session.id === current.id &&
          html`
            <span class="badge">${t("account.thisDevice")}</span>
          `
        }
      </td>
      <td>${session.ip ?? "—"}</td>
      <td>${formatTime(context, session.createdAt)}</td>
      <td>${formatTime(context, session.lastSeenAt)}</td>
      <td>
        ${
          session.id !== current.id &&
          postButton(context, `/account/sessions/${session.id}/end`, t("account.endSession"), "secondary sm")
        }
      </td>
    </tr>
  `;
  const sessionList = section(
    t("account.sessions"),
    html`
      ${table(
        t("account.sessions"),
        [
          t("account.sessionBrowser"),
          t("account.sessionIp"),
          t("account.sessionStarted"),
          t("account.sessionSeen"),
          t("account.sessionAction"),
        ],
        live.map((session) => sessionRow(session)),
        t("account.noSessions"),
      )}
      ${
        others.length > 0 &&
        html`
          <div class="cluster">${postButton(context, "/account/sessions/end-others", t("account.endOthers"))}</div>
        `
      }
    `,
  );

  const names = new Map(apps.map((app) => [app.clientId, app.name]));
  const appList = section(
    t("account.apps"),
    table(
      t("account.apps"),
      [t("account.appName"), t("account.appSince"), t("account.appAction")],
      consents.map(
        (consent) => html`
          <tr>
            <td>${names.get(consent.clientId) ?? consent.clientId}</td>
            <td>${formatTime(context, consent.createdAt)}</td>
            <td>
              ${postButton(
                context,
                `/account/apps/${consent.clientId}/remove`,
                t("account.removeApp"),
                "destructive secondary sm",
              )}
            </td>
          </tr>
        `,
      ),
      t("account.noApps"),
    ),
  );

  const data = section(
    t("account.data"),
    html`
      <p class="text-body">${t("account.dataIntro")}</p>
      <div class="cluster">
        <a class="btn secondary" href="/account/export">${t("account.download")}</a>
        <a class="btn destructive secondary" href="/account/delete">${t("account.deleteAccount")}</a>
      </div>
    `,
  );

  return page(context, {
    title: t("account.title"),
    status: state.status,
    isWide: true,
    body: html`
      ${
        notice !== undefined &&
        html`
          <div role="status"><p class="alert success">${t(`account.notice.${notice}`)}</p></div>
        `
      }
      ${formAlert(Object.keys(errors).length > 0 ? t("common.problems") : undefined)} ${profile} ${password} ${mfa}
      ${invite} ${sessionList} ${appList} ${data}
    `,
  });
}

function passwordPage(context: Context, errors: FieldErrors = {}, status?: number): Response {
  const { t } = context;
  return page(context, {
    title: t("account.changePassword"),
    status,
    body: html`
      ${formAlert(Object.keys(errors).length > 0 ? t("common.problems") : undefined)}
      <p class="text-body">${t("account.passwordOthers")}</p>
      <form class="stack" method="post" action="/account/password" novalidate>
        ${csrfField(context)}
        <input type="hidden" name="username" value="${me(context).user.email}" autocomplete="username" />
        ${field({
          name: "password",
          label: t("setPassword.new"),
          type: "password",
          autocomplete: "new-password",
          hint: t("password.hint", { min: MIN_PASSWORD_LENGTH }),
          error: errors["password"],
          maxLength: MAX_PASSWORD_UNITS,
          isRequired: true,
          hasFocus: true,
        })}
        ${field({
          name: "confirm",
          label: t("setup.confirm"),
          type: "password",
          autocomplete: "new-password",
          error: errors["confirm"],
          maxLength: MAX_PASSWORD_UNITS,
          isRequired: true,
        })}
        <div class="cluster">
          <button class="btn primary" type="submit">${t("account.changePassword")}</button>
          <a class="btn secondary ghost" href="/">${t("common.cancel")}</a>
        </div>
      </form>
    `,
  });
}

function setupPage(context: Context, secret: string, error?: string): Response {
  const { t } = context;
  return page(context, {
    title: t("mfa.setupTitle"),
    status: error === undefined ? undefined : 400,
    body: html`
      ${totpSetup(context, { user: me(context).user, secret, action: "/account/mfa/setup", error })}
      <div class="cluster"><a class="btn secondary ghost" href="/">${t("common.cancel")}</a></div>
    `,
  });
}

function codesPage(context: Context, codes: readonly string[]): Response {
  const { t } = context;
  const response = page(context, {
    title: t("mfa.recoveryTitle"),
    body: html`
      ${recoveryCodeList(context, codes)}
      <div class="cluster"><a class="btn primary" href="/">${t("account.back")}</a></div>
    `,
  });
  // Shown once: neither the browser nor anything between may keep them.
  response.headers.set("Cache-Control", "no-store");
  return response;
}

/** `/` and `/account/...`: what a user sees and changes of their own account. */
export const accountRoutes: readonly AppRoute[] = [
  {
    method: "GET",
    path: "/",
    access: "signed-in",
    async handle(context) {
      return accountPage(context);
    },
  },
  {
    method: "POST",
    path: "/account/profile",
    access: "signed-in",
    async handle(context) {
      const { user } = me(context);
      const parsed = profileForm(context.form);
      if (!parsed.ok) {
        return accountPage(context, { errors: fieldErrors(context, parsed.error), status: 400 });
      }
      const { name } = parsed.value;
      if (name !== user.name) {
        await context.services.store.users.update(
          user.id,
          { name },
          context.now,
          auditBy(context, "user.updated", { type: "user", id: user.id }, { fields: ["name"] }),
        );
      }
      return redirect("/?done=profileSaved");
    },
  },
  {
    method: "GET",
    path: "/account/password",
    access: "signed-in",
    recent: true,
    async handle(context) {
      return passwordPage(context);
    },
  },
  {
    method: "POST",
    path: "/account/password",
    access: "signed-in",
    recent: true,
    async handle(context) {
      const { t } = context;
      const { store, hasher } = context.services;
      const { user, session } = me(context);
      const parsed = passwordForm(context.form);
      if (!parsed.ok) {
        return passwordPage(context, fieldErrors(context, parsed.error), 400);
      }
      const { password, confirm } = parsed.value;
      const problem = checkNewPassword(password);
      if (problem !== undefined) {
        const message =
          problem === "too_short"
            ? t("password.tooShort", { min: MIN_PASSWORD_LENGTH })
            : t("password.tooLong", { max: MAX_PASSWORD_LENGTH });
        return passwordPage(context, { password: message }, 400);
      }
      if (confirm !== password) {
        return passwordPage(context, { confirm: t("setup.mismatch") }, 400);
      }
      const hash = await hasher.hash(password);
      // Whoever knew the old password loses the sessions they had, and the apps are told; this one stays.
      const others = (await store.sessions.listForUser(user.id)).filter((other) => other.id !== session.id);
      await endingSessions(
        context,
        user.id,
        others.map((other) => other.id),
        () =>
          store.users.setPassword(
            user.id,
            hash,
            session.id,
            auditBy(context, "user.password_changed", { type: "user", id: user.id }),
          ),
      );
      return redirect("/?done=passwordChanged");
    },
  },
  {
    method: "GET",
    path: "/account/mfa/setup",
    access: "signed-in",
    recent: true,
    async handle(context) {
      const secret = await pendingTotpSecret(context, me(context).user.id);
      return secret === undefined ? redirect("/") : setupPage(context, secret);
    },
  },
  {
    method: "POST",
    path: "/account/mfa/setup",
    access: "signed-in",
    recent: true,
    async handle(context) {
      const { t } = context;
      const { user } = me(context);
      const parsed = codeForm(context.form);
      const code = parsed.ok ? parsed.value.code : "";
      const codes = await confirmTotp(
        context,
        user.id,
        code,
        auditBy(context, "user.mfa_enabled", { type: "user", id: user.id }),
      );
      if (codes !== undefined) {
        return codesPage(context, codes);
      }
      const secret = await pendingTotpSecret(context, user.id);
      return secret === undefined ? redirect("/") : setupPage(context, secret, t("mfa.wrongCode"));
    },
  },
  {
    method: "POST",
    path: "/account/mfa/recovery-codes",
    access: "signed-in",
    recent: true,
    async handle(context) {
      const { store } = context.services;
      const { user } = me(context);
      if ((await store.mfa.findTotp(user.id))?.isConfirmed !== true) {
        return redirect("/");
      }
      const codes = generateRecoveryCodes();
      await store.mfa.replaceRecoveryCodes(
        user.id,
        await recoveryHashes(codes),
        auditBy(context, "user.recovery_codes_replaced", { type: "user", id: user.id }),
      );
      return codesPage(context, codes);
    },
  },
  {
    method: "POST",
    path: "/account/mfa/remove",
    access: "signed-in",
    recent: true,
    async handle(context) {
      const { store } = context.services;
      const { user } = me(context);
      if (await isMfaRequired(store, user.id)) {
        return errorPage(context, 403, context.t("account.mfaRequired"));
      }
      if ((await store.mfa.findTotp(user.id)) !== undefined) {
        await store.mfa.removeTotp(user.id, auditBy(context, "user.mfa_disabled", { type: "user", id: user.id }));
      }
      return redirect("/?done=mfaRemoved");
    },
  },
  {
    method: "POST",
    path: "/account/sessions/:id/end",
    access: "signed-in",
    async handle(context) {
      const { store } = context.services;
      const { user, session: current } = me(context);
      const id = context.params["id"] ?? "";
      const session = (await store.sessions.listForUser(user.id)).find((mine) => mine.id === id);
      // Another user's session is as unknown as a missing one; this one ends by signing out.
      if (session === undefined || session.id === current.id) {
        return errorPage(context, 404, context.t("error.notFound"));
      }
      await endingSessions(context, user.id, [session.id], () =>
        store.sessions.delete(session.id, auditBy(context, "session.ended", { type: "session", id: session.id })),
      );
      return redirect("/?done=sessionEnded");
    },
  },
  {
    method: "POST",
    path: "/account/sessions/end-others",
    access: "signed-in",
    async handle(context) {
      const { store } = context.services;
      const { user, session: current } = me(context);
      const others = (await store.sessions.listForUser(user.id)).filter((session) => session.id !== current.id);
      await endingSessions(
        context,
        user.id,
        others.map((session) => session.id),
        () =>
          store.sessions.deleteForUser(
            user.id,
            current.id,
            auditBy(context, "user.other_sessions_ended", { type: "user", id: user.id }),
          ),
      );
      return redirect("/?done=otherSessionsEnded");
    },
  },
  {
    method: "POST",
    path: "/account/apps/:clientId/remove",
    access: "signed-in",
    async handle(context) {
      const { store } = context.services;
      const { user } = me(context);
      const clientId = context.params["clientId"] ?? "";
      if ((await store.consents.find(user.id, clientId)) === undefined) {
        return errorPage(context, 404, context.t("error.notFound"));
      }
      await store.consents.revoke(
        user.id,
        clientId,
        auditBy(context, "consent.revoked", { type: "user", id: user.id }, { clientId }),
      );
      return redirect("/?done=appRemoved");
    },
  },
];
