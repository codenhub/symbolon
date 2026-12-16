import { object, searchParams, string } from "@codenhub/validation";
import { MAX_PASSWORD_LENGTH, randomId, type AuditEntry, type User } from "@symbolon/core";

import { forgetAccounts } from "../accounts";
import { storeError } from "../admin/layout";
import { beginSignIn } from "../limits";
import { endingEverySession } from "../oidc/logout";
import { pendingInvitations, type Invitation } from "../registration";
import type { SignedIn } from "../sessions";
import type { AppRoute, Context } from "../web/context";
import { html } from "../web/html";
import { csrfField, field, fieldErrors, formAlert, type FieldErrors } from "./forms";
import { signedOut } from "./illustrations";
import { page } from "./layout";
import { tile } from "./ui";

// A password's UTF-16 length bound, before the hasher sees it.
const MAX_PASSWORD_UNITS = MAX_PASSWORD_LENGTH * 4;
const MAX_EMAIL_LENGTH = 320;
// The audit entries about a user, and the invitations they sent, are read a page at a time.
const EXPORT_PAGE = 500;

const deleteForm = searchParams(
  object({
    confirm: string({ trim: true, max: MAX_EMAIL_LENGTH }),
    password: string({ min: 1, max: MAX_PASSWORD_UNITS }),
  }),
);

// Both routes are behind `signed-in`, which guarantees a session.
function me(context: Context): SignedIn {
  if (context.signedIn === undefined) {
    throw new Error("An account page was reached without a session.");
  }
  return context.signedIn;
}

function time(seconds: number | undefined): string | undefined {
  return seconds === undefined ? undefined : new Date(seconds * 1000).toISOString();
}

async function auditAbout(context: Context, userId: string): Promise<AuditEntry[]> {
  const entries: AuditEntry[] = [];
  for (let offset = 0; ; offset += EXPORT_PAGE) {
    // oxlint-disable-next-line no-await-in-loop -- each page starts where the one before ended.
    const found = await context.services.store.audit.list({ subjectId: userId, limit: EXPORT_PAGE, offset });
    entries.push(...found.items);
    if (found.items.length < EXPORT_PAGE) {
      return entries;
    }
  }
}

async function invitationsBy(context: Context, userId: string): Promise<Invitation[]> {
  const invitations: Invitation[] = [];
  for (let offset = 0; ; offset += EXPORT_PAGE) {
    // oxlint-disable-next-line no-await-in-loop -- each page starts where the one before ended.
    const found = await pendingInvitations(
      context.services.store,
      { sentBy: userId, limit: EXPORT_PAGE, offset },
      context.now,
    );
    invitations.push(...found.items.map(({ invitation }) => invitation));
    if (offset + EXPORT_PAGE >= found.total) {
      return invitations;
    }
  }
}

/**
 * What the instance keeps about a user, for the user. Never a password hash, a second-factor secret or a
 * recovery code; and an audit entry of what another user did keeps that user's address to itself.
 */
async function accountData(context: Context, user: User): Promise<unknown> {
  const { store } = context.services;
  const [roles, factor, sessions, consents, apps, invitations, audit] = await Promise.all([
    store.users.rolesOf(user.id),
    store.mfa.findTotp(user.id),
    store.sessions.listForUser(user.id),
    store.consents.listForUser(user.id),
    store.apps.list(),
    invitationsBy(context, user.id),
    auditAbout(context, user.id),
  ]);
  const hasTotp = factor?.isConfirmed === true;
  const names = new Map(apps.map((app) => [app.clientId, app.name]));
  return {
    exportedAt: time(context.now),
    user: {
      id: user.id,
      email: user.email,
      isEmailVerified: user.isEmailVerified,
      name: user.name,
      status: user.status,
      locale: user.locale,
      appearance: user.appearance,
      createdAt: time(user.createdAt),
      updatedAt: time(user.updatedAt),
      lastLoginAt: time(user.lastLoginAt),
    },
    roles: roles.map((role) => ({ id: role.id, name: role.name })),
    mfa: { totp: hasTotp, recoveryCodesLeft: hasTotp ? await store.mfa.countRecoveryCodes(user.id) : 0 },
    sessions: sessions.map((session) => ({
      createdAt: time(session.createdAt),
      lastSeenAt: time(session.lastSeenAt),
      expiresAt: time(session.expiresAt),
      signedInAt: time(session.authTime),
      methods: session.amr,
      ip: session.ip,
      userAgent: session.userAgent,
    })),
    apps: consents.map((consent) => ({
      clientId: consent.clientId,
      name: names.get(consent.clientId),
      scopes: consent.scopes,
      allowedAt: time(consent.createdAt),
      updatedAt: time(consent.updatedAt),
    })),
    invitations: invitations.map((invitation) => ({
      id: invitation.id,
      email: invitation.email,
      expiresAt: time(invitation.expiresAt),
    })),
    audit: audit.map((entry) => ({
      at: time(entry.at),
      action: entry.action,
      actor: entry.actor,
      targetType: entry.targetType,
      targetId: entry.targetId,
      ip: entry.actor.type === "user" && entry.actor.id !== user.id ? undefined : entry.ip,
      details: entry.details,
    })),
  };
}

function deletePage(context: Context, errors: FieldErrors = {}, status?: number, alert?: string): Response {
  const { t } = context;
  const { user } = me(context);
  return page(context, {
    title: t("deleteAccount.title"),
    description: t("deleteAccount.intro"),
    lead: tile("ic-phosphor-trash", "red", "lg"),
    place: "account",
    back: { href: "/", label: t("account.title") },
    status,
    body: html`
      ${formAlert(alert ?? (Object.keys(errors).length > 0 ? t("common.problems") : undefined))}
      <form class="stack" method="post" action="/account/delete" novalidate>
        ${csrfField(context)}
        <p class="hint">${t("deleteAccount.retention")}</p>
        ${field({
          name: "confirm",
          label: t("deleteAccount.confirm", { email: user.email }),
          type: "text",
          autocomplete: "off",
          error: errors["confirm"],
          maxLength: MAX_EMAIL_LENGTH,
          isRequired: true,
          hasFocus: true,
        })}
        <input type="hidden" name="username" value="${user.email}" autocomplete="username" />
        ${field({
          name: "password",
          label: t("common.password"),
          type: "password",
          autocomplete: "current-password",
          error: errors["password"],
          maxLength: MAX_PASSWORD_UNITS,
          isRequired: true,
        })}
        <div class="form-actions">
          <button class="btn destructive" type="submit">${t("deleteAccount.submit")}</button>
          <a class="btn secondary ghost" href="/">${t("common.cancel")}</a>
        </div>
      </form>
    `,
  });
}

/** `/account/export` and `/account/delete`: a user's copy of their data, and the end of their account. */
export const accountDataRoutes: readonly AppRoute[] = [
  {
    method: "GET",
    path: "/account/export",
    access: "signed-in",
    recent: true,
    async handle(context) {
      const data = await accountData(context, me(context).user);
      return new Response(JSON.stringify(data, undefined, 2), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": 'attachment; filename="account.json"',
          "Cache-Control": "no-store",
        },
      });
    },
  },
  {
    method: "GET",
    path: "/account/delete",
    access: "signed-in",
    recent: true,
    async handle(context) {
      return deletePage(context);
    },
  },
  {
    method: "POST",
    path: "/account/delete",
    access: "signed-in",
    recent: true,
    async handle(context) {
      const { t } = context;
      const { store, hasher } = context.services;
      const { user } = me(context);
      const parsed = deleteForm(context.form);
      if (!parsed.ok) {
        return deletePage(context, fieldErrors(context, parsed.error), 400);
      }
      const { confirm, password } = parsed.value;
      if (confirm.toLowerCase() !== user.email.toLowerCase()) {
        return deletePage(context, { confirm: t("deleteAccount.wrongAddress") }, 400);
      }
      // The password guards an end that cannot be undone, and counts against the sign-in limits like one typed
      // at sign-in, so a stolen session cannot guess it.
      const attempt = await beginSignIn(context, user.email);
      if (attempt === undefined) {
        return deletePage(context, {}, 429, t("login.tooMany"));
      }
      const found = await store.users.findById(user.id);
      const isMatch = found?.passwordHash !== undefined && (await hasher.verify(password, found.passwordHash)).isMatch;
      if (!isMatch) {
        await store.audit.record({
          id: randomId(),
          at: context.now,
          action: "user.sign_in_failed",
          actor: { type: "user", id: user.id },
          targetType: "user",
          targetId: user.id,
          ip: context.ip,
          details: { reason: "wrong_password" },
        });
        await attempt.failed();
        return deletePage(context, { password: t("deleteAccount.wrongPassword") }, 400);
      }
      await attempt.succeeded();
      try {
        // The entry keeps no address: the deletion clears the user's from every entry about them.
        await endingEverySession(context, user.id, () =>
          store.users.delete(user.id, {
            id: randomId(),
            at: context.now,
            action: "user.deleted",
            actor: { type: "user", id: user.id },
            targetType: "user",
            targetId: user.id,
          }),
        );
      } catch (error) {
        if (storeError(error) !== "last_owner") {
          throw error;
        }
        return deletePage(context, {}, 409, t("users.lastOwner"));
      }
      // The other accounts signed in in this browser stay, and move up a position, so the sign-in link names none
      // (`/u/0` loses its prefix).
      forgetAccounts(context, [context.signedIn?.session.id ?? ""]);
      return page(
        { ...context, signedIn: undefined, accounts: [] },
        {
          title: t("deleteAccount.doneTitle"),
          illustration: signedOut(),
          body: html`
            <p class="text-body">${t("deleteAccount.done")}</p>
            <div class="form-actions fill"><a class="btn secondary" href="/u/0/login">${t("login.submit")}</a></div>
          `,
        },
      );
    },
  },
];
