import { object, searchParams, string } from "@codenhub/validation";
import {
  checkNewPassword,
  generateRecoveryCodes,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  type Consent,
  type Session,
} from "@symbolon/core";

import { auditBy, time } from "../admin/layout";
import { mailSettings } from "../mail";
import { confirmTotp, isMfaRequired, openTotp, recoveryHashes, startTotp } from "../mfa";
import { deleteFlow, findFlow, FLOW_SECONDS, saveFlow, totpSetupId, type TotpSetupFlow } from "../oidc/flows";
import { endingSessions } from "../oidc/logout";
import { registrationMode } from "../registration";
import { isSessionLive, sessionLifetimes, type SignedIn } from "../sessions";
import type { AppRoute, Context } from "../web/context";
import { html, type Html } from "../web/html";
import { redirect } from "../web/responses";
import { parseUserAgent } from "../web/user-agent";
import { csrfField, field, fieldErrors, formAlert, type FieldErrors } from "./forms";
import { errorPage, group, page, row } from "./layout";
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

function postButton(context: Context, action: string, label: string, kind = "secondary"): Html {
  return html`
    <form method="post" action="${action}">
      ${csrfField(context)}
      <button class="btn ${kind}" type="submit">${label}</button>
    </form>
  `;
}

// The scopes the account page describes in the consent page's words; any other is named as it is.
const KNOWN_SCOPES = ["openid", "profile", "email", "address", "phone", "offline_access", "roles"] as const;

/** The first character a reader sees of a name, kept whole when it is several code points. */
function initial(name: string): string {
  return (
    new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(name)[Symbol.iterator]().next().value?.segment ??
    ""
  );
}

/** A signed-in browser, named from its user agent, with where it signed in from and when it was last used. */
function deviceRow(context: Context, session: Session, isCurrent: boolean): Html {
  const { t } = context;
  const { browser, os, kind } = parseUserAgent(session.userAgent);
  const name =
    browser !== undefined && os !== undefined
      ? t("account.deviceOn", { browser, os })
      : (browser ?? os ?? t("account.unknownDevice"));
  const icon = {
    desktop: "ic-phosphor-desktop",
    phone: "ic-phosphor-device-mobile",
    tablet: "ic-phosphor-device-tablet",
    unknown: "ic-phosphor-globe-simple",
  }[kind];
  return html`
    <li class="row item">
      <span class="item-icon"><i class="${icon}" aria-hidden="true"></i></span>
      <div class="row-text">
        <p class="row-title">
          <span title="${session.userAgent ?? ""}">${name}</span>
          ${
            isCurrent &&
            html`
              <span class="badge success">${t("account.thisDevice")}</span>
            `
          }
        </p>
        <p class="hint item-facts">
          ${
            session.ip !== undefined &&
            html`
              <span class="tabular">${session.ip}</span>
            `
          }
          <span>${t("account.activeAt")} ${time(context, session.lastSeenAt)}</span>
        </p>
      </div>
      ${
        !isCurrent &&
        html`
          <div class="row-end">
            ${postButton(context, `/account/sessions/${session.id}/end`, t("account.endSession"), "secondary sm")}
          </div>
        `
      }
    </li>
  `;
}

/** An app the user let in: what it may see, since when, and a way to take that back. */
function appRow(context: Context, consent: Consent, name: string): Html {
  const { t } = context;
  const scopes = consent.scopes.map((scope) => {
    const known = KNOWN_SCOPES.find((each) => each === scope);
    return known === undefined ? t("scope.other", { scope }) : t(`scope.${known}`);
  });
  return html`
    <li class="row item">
      <span class="item-icon app-initial" aria-hidden="true">${initial(name)}</span>
      <div class="row-text">
        <p class="row-title">${name}</p>
        <p class="hint">${scopes.join(" · ")}</p>
        <p class="hint">${t("account.connectedAt")} ${time(context, consent.createdAt)}</p>
      </div>
      <div class="row-end">
        ${postButton(context, `/account/apps/${consent.clientId}/remove`, t("account.removeApp"), "destructive ghost edged sm")}
      </div>
    </li>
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

  const profile = group(
    "account-profile",
    t("account.profile"),
    html`
      <form class="form-panel" method="post" action="/account/profile" novalidate>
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
        <div class="form-actions"><button class="btn primary" type="submit">${t("common.save")}</button></div>
      </form>
    `,
  );

  // In open mode anyone signs up, so there is no one to invite.
  const canInvite = settings !== undefined && mode === "invite_only";
  const security = group(
    "account-security",
    t("account.security"),
    html`
      <div class="rows">
        ${row(
          html`
            ${t("common.email")}
            ${
              !user.isEmailVerified &&
              html`
                <span class="badge warning">${t("account.emailUnconfirmed")}</span>
              `
            }
          `,
          user.email,
          settings !== undefined &&
            html`
              ${!user.isEmailVerified && postButton(context, "/account/email/confirm", t("account.sendConfirmation"))}
              <a class="btn secondary" href="/account/email">${t("account.changeEmail")}</a>
            `,
        )}
        ${row(
          t("account.password"),
          t("account.passwordIntro"),
          html`
            <a class="btn secondary" href="/account/password">${t("account.changePassword")}</a>
          `,
        )}
        ${
          hasMfa
            ? row(
                html`
                  ${t("account.mfa")}
                  <span class="badge success">${t("account.mfaOn")}</span>
                `,
                html`
                  ${t("account.codesLeft", { count: codesLeft })}
                  ${
                    isRequired &&
                    html`
                      <br />
                      ${t("account.mfaRequired")}
                    `
                  }
                `,
                html`
                  ${postButton(context, "/account/mfa/recovery-codes", t("account.newCodes"))}
                  ${!isRequired && postButton(context, "/account/mfa/remove", t("account.removeMfa"), "destructive ghost edged")}
                `,
              )
            : row(
                t("account.mfa"),
                t("account.mfaOff"),
                html`
                  <a class="btn secondary" href="/account/mfa/setup">${t("account.setUpMfa")}</a>
                `,
              )
        }
        ${
          canInvite &&
          row(
            t("account.invite"),
            t("account.inviteIntro"),
            html`
              <a class="btn secondary" href="/account/invite">${t("account.inviteSomeone")}</a>
            `,
          )
        }
      </div>
    `,
  );

  const live = sessions
    .filter((session) => isSessionLive(session, lifetimes, context.now) && session.level === "full")
    // This device first, then the most recently used.
    .toSorted((a, b) => Number(b.id === current.id) - Number(a.id === current.id) || b.lastSeenAt - a.lastSeenAt);
  const others = live.filter((session) => session.id !== current.id);
  const sessionList = group(
    "account-sessions",
    t("account.sessions"),
    html`
      <ul class="rows">
        ${live.map((session) => deviceRow(context, session, session.id === current.id))}
      </ul>
    `,
    others.length > 0 && postButton(context, "/account/sessions/end-others", t("account.endOthers"), "secondary sm"),
  );

  const names = new Map(apps.map((app) => [app.clientId, app.name]));
  const appList = group(
    "account-apps",
    t("account.apps"),
    consents.length === 0
      ? html`
          <div class="empty">
            <i class="ic-phosphor-squares-four" aria-hidden="true"></i>
            <p class="text-body">${t("account.noApps")}</p>
          </div>
        `
      : html`
          <ul class="rows">
            ${consents.map((consent) => appRow(context, consent, names.get(consent.clientId) ?? consent.clientId))}
          </ul>
        `,
  );

  const data = group(
    "account-data",
    t("account.data"),
    html`
      <div class="rows">
        ${row(
          t("account.exportTitle"),
          t("account.exportIntro"),
          html`
            <a class="btn secondary" href="/account/export">
              <i class="ic-phosphor-download-simple" aria-hidden="true"></i>
              ${t("account.download")}
            </a>
          `,
        )}
      </div>
    `,
  );

  // Apart and last, so it is not reached by accident.
  const danger = html`
    <section class="page-group danger-zone" aria-labelledby="account-delete">
      <div class="group-heading"><h2 class="text-title-sm" id="account-delete">${t("account.deleteTitle")}</h2></div>
      <div class="rows">
        <div class="row">
          <p class="row-text hint">${t("account.deleteIntro")}</p>
          <div class="row-end">
            <a class="btn destructive ghost edged" href="/account/delete">${t("account.deleteAccount")}</a>
          </div>
        </div>
      </div>
    </section>
  `;

  return page(context, {
    title: t("account.title"),
    description: t("account.summary"),
    place: "account",
    status: state.status,
    body: html`
      ${
        notice !== undefined &&
        html`
          <div role="status">
            <p class="alert success">
              <i class="ic-phosphor-check-circle" aria-hidden="true"></i>
              ${t(`account.notice.${notice}`)}
            </p>
          </div>
        `
      }
      ${formAlert(Object.keys(errors).length > 0 ? t("common.problems") : undefined)} ${profile} ${security}
      ${sessionList} ${appList} ${data} ${danger}
    `,
  });
}

function passwordPage(context: Context, errors: FieldErrors = {}, status?: number): Response {
  const { t } = context;
  return page(context, {
    title: t("account.changePassword"),
    description: t("account.passwordOthers"),
    place: "account",
    back: { href: "/", label: t("account.title") },
    status,
    body: html`
      ${formAlert(Object.keys(errors).length > 0 ? t("common.problems") : undefined)}
      <form class="form-panel" method="post" action="/account/password" novalidate>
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
        <div class="form-actions">
          <button class="btn primary" type="submit">${t("account.changePassword")}</button>
          <a class="btn secondary ghost" href="/">${t("common.cancel")}</a>
        </div>
      </form>
    `,
  });
}

// The authenticator this browser is setting up for the user, if any.
async function findTotpSetup(context: Context, userId: string): Promise<TotpSetupFlow | undefined> {
  const found = await findFlow(context, await totpSetupId(context, userId));
  return found?.flow.kind === "totp_setup" && found.flow.userId === userId ? found.flow : undefined;
}

function setupPage(context: Context, secret: string, error?: string): Response {
  const { t } = context;
  return page(context, {
    title: t("mfa.setupTitle"),
    place: "account",
    back: { href: "/", label: t("account.title") },
    status: error === undefined ? undefined : 400,
    body: totpSetup(context, {
      user: me(context).user,
      secret,
      action: "/account/mfa/setup",
      error,
      isPanel: true,
      actions: html`
        <a class="btn secondary ghost" href="/">${t("common.cancel")}</a>
      `,
    }),
  });
}

function codesPage(context: Context, codes: readonly string[]): Response {
  const { t } = context;
  const response = page(context, {
    title: t("mfa.recoveryTitle"),
    description: t("mfa.recoveryIntro"),
    place: "account",
    back: { href: "/", label: t("account.title") },
    body: html`
      <div class="form-panel">
        ${recoveryCodeList(context, codes)}
        <div class="form-actions"><a class="btn primary" href="/">${t("account.back")}</a></div>
      </div>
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
      const { user } = me(context);
      if ((await context.services.store.mfa.findTotp(user.id))?.isConfirmed === true) {
        return redirect("/");
      }
      const setup = await findTotpSetup(context, user.id);
      if (setup !== undefined) {
        return setupPage(context, await openTotp(context, user.id, setup.totpSecret));
      }
      const totpSecret = await startTotp(context, user.id);
      await saveFlow(
        context,
        await totpSetupId(context, user.id),
        { kind: "totp_setup", userId: user.id, totpSecret },
        context.now + FLOW_SECONDS,
      );
      return setupPage(context, await openTotp(context, user.id, totpSecret));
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
      const setup = await findTotpSetup(context, user.id);
      if (setup === undefined) {
        return redirect("/account/mfa/setup");
      }
      const parsed = codeForm(context.form);
      const codes = await confirmTotp(context, {
        userId: user.id,
        sealed: setup.totpSecret,
        code: parsed.ok ? parsed.value.code : "",
        audit: auditBy(context, "user.mfa_enabled", { type: "user", id: user.id }),
      });
      if (codes === "wrong") {
        return setupPage(context, await openTotp(context, user.id, setup.totpSecret), t("mfa.wrongCode"));
      }
      await deleteFlow(context, await totpSetupId(context, user.id));
      return codes === "enrolled" ? redirect("/") : codesPage(context, codes);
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
        await recoveryHashes(context, user.id, codes),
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
