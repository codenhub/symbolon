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
import { saveBar } from "../admin/save-bar";
import { APPEARANCE_FIELDS, personalAppearanceForm } from "../appearance";
import { mailSettings } from "../mail";
import { confirmTotp, isMfaRequired, openTotp, recoveryHashes, startTotp } from "../mfa";
import { deleteFlow, findFlow, FLOW_SECONDS, saveFlow, totpSetupId, type TotpSetupFlow } from "../oidc/flows";
import { endingSessions } from "../oidc/logout";
import { registrationMode } from "../registration";
import { isSessionLive, sessionLifetimes, type SignedIn } from "../sessions";
import type { AppRoute, Context } from "../web/context";
import { html, type Html } from "../web/html";
import { redirect } from "../web/responses";
import { isBrowserName, isSystemName, parseUserAgent } from "../web/user-agent";
import { appearanceChoices } from "./appearance";
import { describeScope } from "./authorize";
import { csrfField, field, fieldErrors, formAlert, type FieldErrors } from "./forms";
import { emptyConnectedApps, shieldCheck } from "./illustrations";
import { avatar, errorPage, page } from "./layout";
import { recoveryCodeList, totpSetup } from "./mfa";
import { button, dialog, emptyState, section, settingsGroup, settingsRow, statusBadge, tile, toast } from "./ui";

// A password's UTF-16 length bound, before checkNewPassword counts its characters.
const MAX_PASSWORD_UNITS = MAX_PASSWORD_LENGTH * 4;
const MAX_NAME_LENGTH = 200;
const MAX_CODE_LENGTH = 64;
const MAX_EMAIL_LENGTH = 320;

/** The notices a change on the account page may leave, by the `done` parameter. */
const NOTICES = [
  "profileSaved",
  "appearanceSaved",
  "passwordChanged",
  "mfaRemoved",
  "sessionEnded",
  "otherSessionsEnded",
  "appRemoved",
  "confirmationSent",
  "invitationSent",
  "mfaEnabled",
] as const;

type Notice = (typeof NOTICES)[number];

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

/**
 * A button that posts a change at once, which the script turns into opening a dialog that asks first. Without the
 * script it posts as it always did; the dialog repeats the form, so either way the same request is sent.
 */
function confirmButton(
  context: Context,
  options: {
    readonly action: string;
    readonly dialog: string;
    readonly label: string;
    readonly icon?: string | undefined;
    /** The button's whole class list, written out so the stylesheet keeps it. */
    readonly classes: string;
    /** A longer accessible name, which starts with the label, for a button repeated on every row. */
    readonly name?: string | undefined;
  },
): Html {
  return html`
    <form method="post" action="${options.action}">
      ${csrfField(context)}
      <button
        class="${options.classes}"
        type="submit"
        data-dialog="${options.dialog}"
        aria-haspopup="dialog"
        ${
          options.name !== undefined &&
          html`
            aria-label="${options.name}"
          `
        }
      >
        ${
          options.icon !== undefined &&
          html`
            <i class="btn-icon ${options.icon}" aria-hidden="true"></i>
          `
        }
        <span>${options.label}</span>
      </button>
    </form>
  `;
}

/** A browser's name, such as "Chrome on macOS", and the icon of the kind of device it runs on. */
function deviceOf(context: Context, session: Session): { readonly name: string; readonly icon: string } {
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
  return { name, icon };
}

/**
 * A signed-in browser: what it is, where it signed in from and when it was last used, and a way to sign it out. The
 * row and its dialog come apart, so the group holds only rows and draws a line between each.
 */
function deviceRow(
  context: Context,
  session: Session,
  index: number,
  isCurrent: boolean,
): { readonly row: Html; readonly dialog: Html | false } {
  const { t } = context;
  const { name, icon } = deviceOf(context, session);
  const dialogId = `end-session-${index}`;
  const action = `/account/sessions/${session.id}/end`;
  return {
    row: settingsRow({
      icon,
      tone: isCurrent ? "blue" : "neutral",
      title: html`
        <span title="${session.userAgent ?? ""}">${name}</span>
        ${isCurrent && statusBadge({ tone: "info", label: t("account.thisDevice") })}
      `,
      description: html`
        <span class="account-facts">
          ${
            session.ip !== undefined &&
            html`
              <span class="tabular">${session.ip}</span>
            `
          }
          <span>${t("account.activeAt")} ${time(context, session.lastSeenAt)}</span>
        </span>
      `,
      end: isCurrent
        ? undefined
        : confirmButton(context, {
            action,
            dialog: dialogId,
            label: t("account.endSession"),
            name: t("account.endSessionOf", { device: name }),
            icon: "ic-phosphor-sign-out",
            classes: "btn secondary ghost sm",
          }),
    }),
    dialog:
      !isCurrent &&
      dialog(context, {
        intent: "destructive",
        id: dialogId,
        title: t("account.endSessionTitle", { device: name }),
        description: t("account.endSessionText"),
        action,
        actions: button({ label: t("account.endSession"), kind: "destructive", type: "submit" }),
      }),
  };
}

/**
 * A browser's name from the query a sign-out redirects with, such as "Chrome on macOS". Only names the user-agent
 * parser gives are taken, so a link cannot make the notice say something of its own.
 */
function namedDevice(context: Context): string | undefined {
  const { searchParams } = context.url;
  const browser = searchParams.get("browser") ?? undefined;
  const os = searchParams.get("os") ?? undefined;
  const knownBrowser = browser !== undefined && isBrowserName(browser) ? browser : undefined;
  const knownOs = os !== undefined && isSystemName(os) ? os : undefined;
  return knownBrowser !== undefined && knownOs !== undefined
    ? context.t("account.deviceOn", { browser: knownBrowser, os: knownOs })
    : (knownBrowser ?? knownOs);
}

/**
 * What a notice says, naming what changed when the page can tell: the device signed out, the app that lost access,
 * or the address a link went to. An app is named only when it is registered, for the same reason as a device.
 */
function noticeText(
  context: Context,
  notice: Notice,
  apps: readonly { readonly clientId: string; readonly name: string }[],
): string {
  const { t } = context;
  switch (notice) {
    case "appearanceSaved":
      return t("appearance.saved");
    case "sessionEnded": {
      const device = namedDevice(context);
      return device === undefined ? t("account.notice.sessionEnded") : t("account.notice.sessionEndedOn", { device });
    }
    case "appRemoved": {
      const clientId = context.url.searchParams.get("app");
      const app = apps.find((one) => one.clientId === clientId);
      return app === undefined ? t("account.notice.appRemoved") : t("account.notice.appRemovedFrom", { app: app.name });
    }
    case "confirmationSent":
      return t("account.notice.confirmationSent", { email: me(context).user.email });
    default:
      return t(`account.notice.${notice}`);
  }
}

const SHORT_SCOPES = ["openid", "profile", "email", "address", "phone", "offline_access", "roles"] as const;

/** What an app may see, in a few words, such as "Name, email". */
function accessSummary(context: Context, scopes: readonly string[]): string {
  const { t } = context;
  const words = scopes
    // Every app knows who you are; only an app that asks for nothing else says so.
    .filter((scope) => scope !== "openid" || scopes.length === 1)
    .map((scope) => {
      const known = SHORT_SCOPES.find((name) => name === scope);
      return known === undefined ? scope : t(`account.access.${known}`);
    });
  return words.map((word, index) => (index === 0 ? word : word.toLocaleLowerCase(context.locale))).join(", ");
}

/** An app the user let in: what it may see, since when, and a way to take that back; the row and its dialog apart. */
function appRow(
  context: Context,
  consent: Consent,
  name: string,
  index: number,
): { readonly row: Html; readonly dialog: Html } {
  const { t } = context;
  const dialogId = `remove-app-${index}`;
  const action = `/account/apps/${consent.clientId}/remove`;
  const scopes = consent.scopes.map((scope) => describeScope(context, scope));
  return {
    row: html`
      <div class="settings-row">
        <span class="account-app-tile">${avatar(consent.clientId, name)}</span>
        <span class="settings-row-text">
          <span class="settings-row-title">${name}</span>
          <span class="settings-row-description account-facts">
            <span>${accessSummary(context, consent.scopes)}</span>
            <span>${t("account.connectedAt")} ${time(context, consent.createdAt)}</span>
          </span>
        </span>
        <span class="settings-row-end">
          ${confirmButton(context, {
            action,
            dialog: dialogId,
            label: t("account.removeAppShort"),
            name: t("account.removeAppOf", { app: name }),
            icon: "ic-phosphor-link-break",
            classes: "btn secondary ghost sm",
          })}
        </span>
      </div>
    `,
    dialog: dialog(context, {
      intent: "destructive",
      id: dialogId,
      title: t("account.removeAppTitle", { app: name }),
      description: t("account.removeAppText", { app: name }),
      action,
      body: html`
        <div class="account-scopes">
          <p class="label">${t("account.appSees", { app: name })}</p>
          <ul class="scopes">
            ${scopes.map(
              (scope) => html`
                <li>
                  <i class="${scope.icon}" aria-hidden="true"></i>
                  ${scope.text}
                </li>
              `,
            )}
          </ul>
        </div>
      `,
      actions: button({ label: t("account.removeApp"), kind: "destructive", type: "submit" }),
    }),
  };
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
  // Without the script the name is edited in its row, at `/?edit=name`; a refused name comes back the same way.
  const isEditingName = context.url.searchParams.get("edit") === "name" || errors["name"] !== undefined;
  const displayName = user.name === "" ? user.email : user.name;

  const hero = html`
    <div class="account-hero">
      ${avatar(user.id, displayName, "lg")}
      <div class="account-hero-text">
        <p class="account-hero-name">${displayName}</p>
        <p class="account-hero-email">
          <span>${user.email}</span>
          ${
            user.isEmailVerified
              ? statusBadge({ tone: "active", label: t("account.emailConfirmed") })
              : statusBadge({ tone: "pending", label: t("account.emailUnconfirmed") })
          }
        </p>
      </div>
    </div>
  `;

  const nameValue = context.form.get("name") ?? user.name;
  const nameRow = isEditingName
    ? html`
        <form class="settings-row account-edit" method="post" action="/account/profile" novalidate>
          ${csrfField(context)} ${tile("ic-phosphor-user", "blue")}
          <div class="account-edit-field">
            ${field({
              name: "name",
              label: t("common.name"),
              type: "text",
              autocomplete: "name",
              value: nameValue,
              error: errors["name"],
              maxLength: MAX_NAME_LENGTH,
              isRequired: false,
              hasFocus: true,
            })}
          </div>
          <div class="settings-row-end">
            ${button({ label: t("common.cancel"), kind: "ghost", size: "sm", href: "/" })}
            ${button({ label: t("common.save"), kind: "primary", size: "sm", type: "submit" })}
          </div>
        </form>
      `
    : settingsRow({
        icon: "ic-phosphor-user",
        tone: "blue",
        title: t("common.name"),
        description: user.name === "" ? t("account.noName") : user.name,
        href: "/?edit=name",
        dialog: "edit-name",
      });
  const nameDialog =
    !isEditingName &&
    dialog(context, {
      id: "edit-name",
      title: t("account.nameTitle"),
      description: t("account.nameIntro"),
      action: "/account/profile",
      body: field({
        name: "name",
        label: t("common.name"),
        type: "text",
        autocomplete: "name",
        value: user.name,
        maxLength: MAX_NAME_LENGTH,
        isRequired: false,
        hasFocus: true,
      }),
      actions: button({ label: t("common.save"), kind: "primary", type: "submit" }),
    });

  const emailRow = settingsRow({
    icon: "ic-phosphor-envelope-simple",
    tone: "blue",
    title: t("common.email"),
    description: user.email,
    href: settings === undefined ? undefined : "/account/email",
  });

  // An address not confirmed yet gets a quiet row under it with the way to confirm it; the badge says the rest.
  const confirmRow =
    !user.isEmailVerified &&
    settings !== undefined &&
    settingsRow({
      icon: "ic-phosphor-envelope-simple-open",
      tone: "amber",
      title: t("account.confirmTitle"),
      description: t("account.confirmText"),
      end: html`
        <form method="post" action="/account/email/confirm">
          ${csrfField(context)}
          ${button({
            label: t("account.sendConfirmation"),
            icon: "ic-phosphor-paper-plane-tilt",
            kind: "ghost",
            size: "sm",
            type: "submit",
          })}
        </form>
      `,
    });

  const personal = section({
    id: "account-personal",
    title: t("account.personal"),
    body: html`
      ${settingsGroup([nameRow, emailRow, ...(confirmRow === false ? [] : [confirmRow])])} ${nameDialog}
    `,
  });

  const mfaRow = hasMfa
    ? settingsRow({
        icon: "ic-phosphor-shield-check",
        tone: "green",
        title: html`
          ${t("account.mfa")} ${statusBadge({ tone: "active", label: t("account.mfaOn") })}
        `,
        description: isRequired
          ? html`
              <span class="account-lock">
                <i class="ic-phosphor-lock-simple" aria-hidden="true"></i>
                ${t("account.mfaRequiredShort")}
              </span>
            `
          : t("account.mfaOnIntro"),
        end: isRequired
          ? undefined
          : confirmButton(context, {
              action: "/account/mfa/remove",
              dialog: "turn-off-mfa",
              label: t("account.removeMfa"),
              classes: "btn destructive ghost edged sm",
            }),
      })
    : settingsRow({
        icon: "ic-phosphor-shield",
        tone: "amber",
        title: html`
          ${t("account.mfa")} ${statusBadge({ tone: "inactive", label: t("account.mfaOffLabel") })}
        `,
        description: t("account.mfaOffIntro"),
        href: "/account/mfa/setup",
      });
  const codesRow =
    hasMfa &&
    settingsRow({
      icon: "ic-phosphor-lifebuoy",
      tone: "green",
      title: t("account.recoveryCodes"),
      description: t("account.codesLeft", { count: codesLeft }),
      end: confirmButton(context, {
        action: "/account/mfa/recovery-codes",
        dialog: "new-codes",
        label: t("account.newCodesShort"),
        classes: "btn secondary sm",
      }),
    });
  const security = section({
    id: "account-security",
    title: t("account.security"),
    body: html`
      ${settingsGroup([
        settingsRow({
          icon: "ic-phosphor-key",
          tone: "amber",
          title: t("account.password"),
          description: t("account.passwordIntro"),
          href: "/account/password",
        }),
        mfaRow,
        ...(codesRow === false ? [] : [codesRow]),
      ])}
      ${
        hasMfa &&
        !isRequired &&
        dialog(context, {
          intent: "destructive",
          id: "turn-off-mfa",
          title: t("account.turnOffTitle"),
          description: t("account.turnOffText"),
          action: "/account/mfa/remove",
          actions: button({ label: t("account.removeMfa"), kind: "destructive", type: "submit" }),
        })
      }
      ${
        hasMfa &&
        dialog(context, {
          intent: "destructive",
          id: "new-codes",
          title: t("account.newCodesTitle"),
          description: t("account.newCodesText"),
          action: "/account/mfa/recovery-codes",
          actions: button({ label: t("account.newCodesShort"), kind: "destructive", type: "submit" }),
        })
      }
    `,
  });

  // In open mode anyone signs up, so there is no one to invite.
  const canInvite = settings !== undefined && mode === "invite_only";
  const invite =
    canInvite &&
    section({
      id: "account-invite",
      title: t("account.inviteGroup"),
      body: settingsGroup([
        settingsRow({
          icon: "ic-phosphor-user-plus",
          tone: "violet",
          title: t("account.invite"),
          description: t("account.inviteIntro"),
          href: "/account/invite",
        }),
      ]),
    });

  const live = sessions
    .filter((session) => isSessionLive(session, lifetimes, context.now) && session.level === "full")
    // This device first, then the most recently used.
    .toSorted((a, b) => Number(b.id === current.id) - Number(a.id === current.id) || b.lastSeenAt - a.lastSeenAt);
  const others = live.filter((session) => session.id !== current.id);
  const deviceRows = live.map((session, index) => deviceRow(context, session, index, session.id === current.id));
  const devices = section({
    id: "account-sessions",
    title: t("account.sessions"),
    action:
      others.length === 0
        ? undefined
        : confirmButton(context, {
            action: "/account/sessions/end-others",
            dialog: "end-others",
            label: t("account.endOthers"),
            icon: "ic-phosphor-sign-out",
            classes: "btn secondary sm",
          }),
    body: html`
      ${settingsGroup(deviceRows.map((device) => device.row))} ${deviceRows.map((device) => device.dialog)}
      ${
        others.length === 0 &&
        html`
          <p class="account-footnote">
            <i class="ic-phosphor-check-circle" aria-hidden="true"></i>
            ${t("account.noSessions")}
          </p>
        `
      }
      ${
        others.length > 0 &&
        dialog(context, {
          intent: "destructive",
          id: "end-others",
          title: t("account.endOthersTitle"),
          description: t("account.endOthersText", { count: others.length }),
          action: "/account/sessions/end-others",
          actions: button({ label: t("account.endOthersSubmit"), kind: "destructive", type: "submit" }),
        })
      }
    `,
  });

  const names = new Map(apps.map((app) => [app.clientId, app.name]));
  const appRows = consents.map((consent, index) =>
    appRow(context, consent, names.get(consent.clientId) ?? consent.clientId, index),
  );
  const connected = section({
    id: "account-apps",
    title: t("account.apps"),
    body:
      consents.length === 0
        ? emptyState({
            illustration: emptyConnectedApps(),
            title: t("account.noAppsTitle"),
            text: t("account.noApps"),
            isCompact: true,
          })
        : html`
            ${settingsGroup(appRows.map((app) => app.row))} ${appRows.map((app) => app.dialog)}
          `,
  });

  const privacy = section({
    id: "account-data",
    title: t("account.data"),
    body: settingsGroup([
      settingsRow({
        icon: "ic-phosphor-download-simple",
        tone: "violet",
        title: t("account.exportTitle"),
        description: t("account.exportIntro"),
        href: "/account/export",
      }),
    ]),
  });

  // Apart and last, so it is not reached by accident.
  const danger = html`
    <section class="page-group account-danger" aria-label="${t("account.deleteTitle")}">
      ${settingsGroup([
        settingsRow({
          icon: "ic-phosphor-trash",
          tone: "red",
          title: t("account.deleteAccount"),
          description: t("account.deleteIntro"),
          href: "/account/delete",
          dialog: "delete-account",
        }),
      ])}
      ${dialog(context, {
        intent: "destructive",
        id: "delete-account",
        title: t("account.deleteDialogTitle"),
        description: t("deleteAccount.intro"),
        action: "/account/delete",
        body: html`
          ${field({
            name: "confirm",
            label: t("deleteAccount.confirm", { email: user.email }),
            type: "text",
            autocomplete: "off",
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
            maxLength: MAX_PASSWORD_UNITS,
            isRequired: true,
          })}
        `,
        actions: button({ label: t("deleteAccount.submit"), kind: "destructive", type: "submit" }),
      })}
    </section>
  `;

  return page(context, {
    title: t("account.title"),
    place: "account",
    status: state.status,
    body: html`
      ${notice !== undefined && toast(context, { intent: "success", text: noticeText(context, notice, apps) })}
      ${formAlert(Object.keys(errors).length > 0 ? t("common.problems") : undefined)}
      <div class="account">
        ${hero} ${personal} ${security} ${invite}
        <form class="settings-form" method="post" action="/account/appearance" novalidate>
          ${csrfField(context)}
          ${section({
            id: "account-appearance",
            title: t("appearance.title"),
            icon: "ic-phosphor-sun",
            description: t("appearance.accountIntro"),
            body: appearanceChoices(context, { saved: user.appearance, fallback: "inherit", errors }),
          })}
          ${saveBar(context)}
        </form>
        ${devices} ${connected} ${privacy} ${danger}
      </div>
    `,
  });
}

function passwordPage(context: Context, errors: FieldErrors = {}, status?: number): Response {
  const { t } = context;
  return page(context, {
    title: t("account.changePassword"),
    description: t("account.passwordOthers"),
    lead: tile("ic-phosphor-key", "amber", "lg"),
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
    lead: tile("ic-phosphor-shield-check", "green", "lg"),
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

/** The recovery codes, shown once; `back` is where the reader goes next, with the notice that says what changed. */
function codesPage(context: Context, codes: readonly string[], back = "/"): Response {
  const { t } = context;
  const response = page(context, {
    title: t("mfa.recoveryTitle"),
    description: t("mfa.recoveryIntro"),
    illustration: shieldCheck(),
    place: "account",
    back: { href: "/", label: t("account.title") },
    // The codes stand in their own panel, with the way back under them, not in a second panel around it.
    body: html`
      ${recoveryCodeList(context, codes)}
      <div class="form-actions"><a class="btn primary" href="${back}">${t("account.back")}</a></div>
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
    path: "/account/appearance",
    access: "signed-in",
    async handle(context) {
      const { user } = me(context);
      const parsed = personalAppearanceForm(context.form);
      if (!parsed.ok) {
        return accountPage(context, { errors: fieldErrors(context, parsed.error), status: 400 });
      }
      const { theme, contrast, motion } = parsed.value;
      const appearance = {
        ...(theme === "inherit" ? {} : { theme }),
        ...(contrast === "inherit" ? {} : { contrast }),
        ...(motion === "inherit" ? {} : { motion }),
      };
      if (APPEARANCE_FIELDS.some((field) => appearance[field] !== user.appearance?.[field])) {
        await context.services.store.users.update(
          user.id,
          { appearance: Object.keys(appearance).length === 0 ? null : appearance },
          context.now,
          auditBy(context, "user.updated", { type: "user", id: user.id }, { fields: ["appearance"] }),
        );
      }
      return redirect("/?done=appearanceSaved#account-appearance");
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
      return codes === "enrolled" ? redirect("/?done=mfaEnabled") : codesPage(context, codes, "/?done=mfaEnabled");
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
        return errorPage(context, 403, context.t("account.mfaRequired"), context.t("account.mfaRequiredTitle"));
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
      // The notice names the browser, by the names the parser gives, which the page checks again.
      const { browser, os } = parseUserAgent(session.userAgent);
      const query = new URLSearchParams({ done: "sessionEnded" });
      if (browser !== undefined) {
        query.set("browser", browser);
      }
      if (os !== undefined) {
        query.set("os", os);
      }
      return redirect(`/?${query.toString()}`);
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
      return redirect(`/?${new URLSearchParams({ done: "appRemoved", app: clientId }).toString()}`);
    },
  },
];
