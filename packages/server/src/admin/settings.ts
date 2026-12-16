import { email, pipe, string } from "@codenhub/validation";
import { sha256, toBase64Url, type SmtpSecurity } from "@symbolon/core";

import { accountLimit, MAX_ACCOUNTS } from "../accounts";
import { APPEARANCE_FIELDS, APPEARANCE_SETTING, instanceAppearanceForm } from "../appearance";
import {
  BRANDING_SETTING,
  DEFAULT_NAME,
  LOGO_SETTING,
  MAX_INSTANCE_NAME_LENGTH,
  MAX_LOGO_BYTES,
  readBranding,
  sniffLogoType,
  type Branding,
  type StoredLogo,
} from "../branding";
import { ACCENT_PATTERN } from "../branding-colors";
import { recipientLanguage, testEmail } from "../emails";
import {
  availableProviders,
  HOST_PATTERN,
  MAIL_SETTING,
  MailError,
  mailSettings,
  MAX_HOST_LENGTH,
  MAX_SECRET_LENGTH,
  sealMailSecret,
  sendMail,
  type MailProvider,
  type StoredMail,
} from "../mail";
import { MFA_REQUIRED_SETTING } from "../mfa";
import { appearanceChoices } from "../pages/appearance";
import { csrfField, field, fieldErrors, select, type FieldErrors } from "../pages/forms";
import { instanceMark } from "../pages/layout";
import { MAX_EMAIL_LENGTH } from "../pages/setup";
import { button, choiceList, section, settingsGroup, settingsRow, tabs } from "../pages/ui";
import { REGISTRATION_MODES, REGISTRATION_SETTING, registrationMode, type RegistrationMode } from "../registration";
import { SESSION_LIFETIME_BOUNDS, SESSION_SETTING, sessionLifetimes, type SessionLifetimes } from "../sessions";
import type { AppRoute, Context } from "../web/context";
import { html, type Html } from "../web/html";
import { redirect } from "../web/responses";
import { admin, adminPage, auditBy } from "./layout";
import { doneToast, saveBar } from "./save-bar";

const fromAddress = pipe(string({ trim: true, case: "lower", min: 1, max: MAX_EMAIL_LENGTH }), email());

/** What the branding form shows: the saved name and color, or what was sent back with its errors. */
interface BrandingForm {
  readonly name: string;
  readonly accent: string;
}

/** The branding setting as stored: only what differs from the defaults. */
function storedBranding(branding: Branding): Record<string, string> {
  return {
    ...(branding.name === DEFAULT_NAME ? {} : { name: branding.name }),
    ...(branding.accent === undefined ? {} : { accent: branding.accent }),
    ...(branding.logo === undefined ? {} : { logo: branding.logo }),
  };
}

/** Saves the branding when it changed, audited with what changed. */
async function saveBranding(context: Context, saved: Branding, branding: Branding): Promise<void> {
  const changed = Object.fromEntries(
    (["name", "accent", "logo"] as const)
      .filter((key) => saved[key] !== branding[key])
      .map((key) => [key, branding[key] ?? ""]),
  );
  if (Object.keys(changed).length === 0) {
    return;
  }
  await context.services.store.settings.set(
    BRANDING_SETTING,
    storedBranding(branding),
    auditBy(context, "settings.updated", { type: "settings", id: BRANDING_SETTING }, changed),
  );
}

/** What the session form shows, in minutes: the saved lifetimes, or what was sent back with its errors. */
interface SessionsForm {
  readonly idle: string;
  readonly absolute: string;
  readonly accounts: string;
}

/** What the sessions form saves: the lifetimes, and how many accounts a browser may hold. */
interface SessionSettings extends SessionLifetimes {
  readonly accountLimit: number;
}

const minutes = (seconds: number): string => String(seconds / 60);

/**
 * Reads the session form: whole minutes, each within its bounds, the total no shorter than the idle time, and a
 * whole number of accounts from 1 to {@link MAX_ACCOUNTS}.
 */
function readSessionsForm(
  context: Context,
): { readonly settings: SessionSettings } | { readonly form: SessionsForm; readonly errors: FieldErrors } {
  const { t } = context;
  const form = {
    idle: (context.form.get("idle") ?? "").trim().slice(0, 9),
    absolute: (context.form.get("absolute") ?? "").trim().slice(0, 9),
    accounts: (context.form.get("accounts") ?? "").trim().slice(0, 9),
  };
  const errors: Record<string, string> = {};
  const seconds = (name: "idle" | "absolute"): number => {
    const { min, max } = SESSION_LIFETIME_BOUNDS[name];
    const value = /^\d{1,9}$/.test(form[name]) ? Number(form[name]) * 60 : Number.NaN;
    if (!(value >= min && value <= max)) {
      errors[name] = t("settings.sessionInvalid", { min: min / 60, max: max / 60 });
    }
    return value;
  };
  const idleSeconds = seconds("idle");
  const absoluteSeconds = seconds("absolute");
  if (errors["idle"] === undefined && errors["absolute"] === undefined && absoluteSeconds < idleSeconds) {
    errors["absolute"] = t("settings.sessionShorterThanIdle");
  }
  const accountLimit = /^\d{1,2}$/.test(form.accounts) ? Number(form.accounts) : Number.NaN;
  if (!(accountLimit >= 1 && accountLimit <= MAX_ACCOUNTS)) {
    errors["accounts"] = t("settings.accountLimitInvalid", { max: MAX_ACCOUNTS });
  }
  return Object.keys(errors).length > 0
    ? { form, errors }
    : { settings: { idleSeconds, absoluteSeconds, accountLimit } };
}

/** What the mail form shows: the saved settings, or what was sent back with its errors. */
interface MailForm {
  readonly provider: MailProvider | "none";
  readonly from: string;
  readonly host: string;
  readonly port: string;
  readonly security: SmtpSecurity;
  readonly username: string;
  /** Whether a password or API key is saved for the provider shown, which an empty field keeps. */
  readonly hasSecret: boolean;
}

function savedForm(stored: StoredMail | undefined): MailForm {
  return {
    provider: stored?.provider ?? "none",
    from: stored?.from ?? "",
    host: stored?.host ?? "",
    port: stored?.port === undefined ? "587" : String(stored.port),
    security: stored?.security ?? "starttls",
    username: stored?.username ?? "",
    hasSecret: stored?.secret !== undefined,
  };
}

/** The settings, one area to a page, each with its own address and form. */
type Area = "sign-in" | "branding" | "appearance" | "sessions" | "mail";

const AREA_PATHS: Readonly<Record<Area, string>> = {
  "sign-in": "/admin/settings",
  branding: "/admin/settings/branding",
  appearance: "/admin/settings/appearance",
  sessions: "/admin/settings/sessions",
  mail: "/admin/settings/mail",
};

interface PageState {
  readonly mail?: MailForm;
  readonly sessions?: SessionsForm;
  readonly branding?: BrandingForm;
  readonly mode?: RegistrationMode;
  readonly errors?: FieldErrors;
  readonly alert?: string;
  readonly status?: number;
}

async function signInArea(context: Context, state: PageState): Promise<Html> {
  const { t } = context;
  const { store } = context.services;
  const errors = state.errors ?? {};
  const [isMfaRequired, mode, mail] = await Promise.all([
    store.settings.get(MFA_REQUIRED_SETTING).then((value) => value === true),
    state.mode === undefined ? registrationMode(store) : Promise.resolve(state.mode),
    mailSettings(context.services),
  ]);
  const modes = {
    closed: {
      icon: "ic-phosphor-lock-simple",
      label: "settings.registrationClosed",
      text: "settings.registrationClosedText",
    },
    invite_only: {
      icon: "ic-phosphor-envelope-simple",
      label: "settings.registrationInviteOnly",
      text: "settings.registrationInviteOnlyText",
    },
    open: {
      icon: "ic-phosphor-globe-simple",
      label: "settings.registrationOpen",
      text: "settings.registrationOpenText",
    },
  } as const;
  return html`
    <form class="settings-form" method="post" action="/admin/settings" novalidate>
      ${csrfField(context)}
      ${section({
        id: "settings-mfa",
        title: t("settings.mfa"),
        // The section's title names the list, so its legend is left to screen readers.
        body: html`
          <div class="settings-choice">
            ${choiceList({
              name: "mfa_required",
              legend: t("settings.mfa"),
              type: "checkbox",
              choices: [
                {
                  value: "1",
                  label: t("settings.mfaRequired"),
                  description: t("settings.mfaRequiredHint"),
                  icon: "ic-phosphor-device-mobile",
                  isChosen: isMfaRequired,
                },
              ],
            })}
          </div>
        `,
      })}
      ${section({
        id: "settings-registration",
        title: t("settings.registration"),
        body: html`
          <div class="settings-choice">
            ${choiceList({
              name: "registration",
              legend: t("settings.registration"),
              hint: t("settings.registrationHint"),
              type: "radio",
              error: errors["registration"],
              choices: REGISTRATION_MODES.map((value) => ({
                value,
                label: t(modes[value].label),
                description: t(modes[value].text),
                icon: modes[value].icon,
                isChosen: mode === value,
                // Signing up confirms the address by email, so open registration waits for mail; the server checks too.
                lockedReason:
                  value === "open" && mode !== "open" && mail === undefined
                    ? t("settings.openNeedsMailShort")
                    : undefined,
              })),
            })}
          </div>
        `,
      })}
      ${saveBar(context)}
    </form>
  `;
}

function brandingArea(context: Context, state: PageState): Html {
  const { t } = context;
  const { branding: brand } = context;
  const errors = state.errors ?? {};
  const branding = state.branding ?? {
    name: brand.name === DEFAULT_NAME ? "" : brand.name,
    accent: brand.accent ?? "",
  };
  return html`
    <form class="settings-form" method="post" action="/admin/settings/branding" novalidate>
      ${csrfField(context)}
      ${section({
        id: "settings-identity",
        title: t("settings.identity"),
        body: html`
          <div class="stack">
            <figure
              class="brand-sample"
              data-brand-preview
              data-preview-label="${t("settings.preview")}"
              data-preview-default-name="${DEFAULT_NAME}"
              data-preview-saved-accent="${brand.accent ?? ""}"
            >
              <figcaption class="brand-sample-label">${t("settings.currentAppearance")}</figcaption>
              <div class="brand-preview" aria-hidden="true" inert>
                ${instanceMark(context)}
                <span class="brand-preview-name">${brand.name}</span>
                <span class="brand-preview-button">
                  <svg class="brand-preview-swatch" viewBox="0 0 12 12" aria-hidden="true">
                    <rect width="12" height="12" rx="3"></rect>
                  </svg>
                  ${t("settings.previewButton")}
                </span>
              </div>
            </figure>
            ${field({
              name: "name",
              label: t("settings.instanceName"),
              type: "text",
              autocomplete: "off",
              value: branding.name,
              hint: t("settings.instanceNameHint", { name: DEFAULT_NAME }),
              error: errors["name"],
              maxLength: MAX_INSTANCE_NAME_LENGTH,
              isRequired: false,
            })}
            ${field({
              name: "accent",
              label: t("settings.accent"),
              type: "text",
              autocomplete: "off",
              value: branding.accent,
              hint: t("settings.accentHint"),
              error: errors["accent"],
              maxLength: 7,
              isRequired: false,
            })}
            <input
              class="accent-swatch"
              type="color"
              value="${ACCENT_PATTERN.test(branding.accent) ? branding.accent : "#06726e"}"
              aria-label="${t("settings.accentPicker")}"
              data-accent-swatch="field-accent"
              hidden
            />
          </div>
        `,
      })}
      ${saveBar(context)}
    </form>
    ${section({
      id: "settings-logo",
      title: t("settings.logo"),
      // The empty drop area already says there is no logo.
      description: brand.logo === undefined ? undefined : t("settings.logoSet"),
      body: html`
        <form class="logo-form" method="post" action="/admin/settings/logo" enctype="multipart/form-data" novalidate>
          ${csrfField(context)}
          <label class="logo-drop" for="field-logo" data-logo-drop>
            <input
              class="visually-hidden"
              id="field-logo"
              name="logo"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              required
              aria-describedby="field-logo-hint${errors["logo"] === undefined ? "" : " field-logo-error"}"
              ${
                errors["logo"] !== undefined &&
                html`
                  aria-invalid="true"
                `
              }
            />
            <span class="logo-drop-icon">
              ${
                brand.logo === undefined
                  ? html`
                      <i class="ic-phosphor-upload-simple" aria-hidden="true"></i>
                    `
                  : instanceMark(context)
              }
            </span>
            <span class="logo-drop-text">
              <span class="logo-drop-title">${t("settings.logoDrop")}</span>
              <span class="hint" id="field-logo-hint">${t("settings.logoHint", { kb: MAX_LOGO_BYTES / 1024 })}</span>
              <span
                class="logo-drop-file"
                data-logo-file
                data-logo-file-text="${t("settings.logoChosen", { name: "{name}" })}"
              ></span>
            </span>
          </label>
          ${
            errors["logo"] !== undefined &&
            html`
              <p class="hint field-error" id="field-logo-error">
                <i class="ic-phosphor-warning-circle" aria-hidden="true"></i>
                ${errors["logo"]}
              </p>
            `
          }
          <div class="logo-actions">
            ${button({ label: t("settings.logoUploadAction"), icon: "ic-phosphor-upload-simple", size: "sm", type: "submit" })}
            ${
              brand.logo !== undefined &&
              button({
                label: t("settings.logoRemoveAction"),
                icon: "ic-phosphor-trash",
                kind: "destructive-quiet",
                size: "sm",
                type: "submit",
                form: "logo-remove",
              })
            }
          </div>
        </form>
        ${
          brand.logo !== undefined &&
          html`
            <form id="logo-remove" method="post" action="/admin/settings/logo/remove">${csrfField(context)}</form>
          `
        }
      `,
    })}
  `;
}

function appearanceArea(context: Context, state: PageState): Html {
  const { t } = context;
  return html`
    <form class="settings-form" method="post" action="/admin/settings/appearance" novalidate>
      ${csrfField(context)}
      ${section({
        id: "settings-appearance",
        // The tab already says Appearance; the section says whose it is.
        title: t("settings.siteDefaults"),
        description: t("appearance.instanceIntro"),
        body: appearanceChoices(context, {
          saved: context.instanceAppearance,
          fallback: "system",
          errors: state.errors ?? {},
        }),
      })}
      ${saveBar(context)}
    </form>
  `;
}

async function sessionsArea(context: Context, state: PageState): Promise<Html> {
  const { t } = context;
  const errors = state.errors ?? {};
  const lifetimes = await sessionLifetimes(context.services.store);
  const sessions = state.sessions ?? {
    idle: minutes(lifetimes.idleSeconds),
    absolute: minutes(lifetimes.absoluteSeconds),
    accounts: String(await accountLimit(context.services.store)),
  };
  return html`
    <form class="settings-form" method="post" action="/admin/settings/sessions" novalidate>
      ${csrfField(context)}
      ${section({
        id: "settings-sessions",
        title: t("settings.sessions"),
        description: t("settings.sessionsIntro"),
        body: html`
          <div class="stack">
            ${field({
              name: "idle",
              label: t("settings.sessionIdle"),
              type: "number",
              autocomplete: "off",
              value: sessions.idle,
              hint: t("settings.sessionIdleHint"),
              error: errors["idle"],
              maxLength: 9,
            })}
            ${field({
              name: "absolute",
              label: t("settings.sessionAbsolute"),
              type: "number",
              autocomplete: "off",
              value: sessions.absolute,
              hint: t("settings.sessionAbsoluteHint"),
              error: errors["absolute"],
              maxLength: 9,
            })}
            ${field({
              name: "accounts",
              label: t("settings.accountLimit"),
              type: "number",
              autocomplete: "off",
              value: sessions.accounts,
              hint: t("settings.accountLimitHint"),
              error: errors["accounts"],
              maxLength: 2,
            })}
          </div>
        `,
      })}
      ${saveBar(context)}
    </form>
  `;
}

async function mailArea(context: Context, state: PageState): Promise<Html> {
  const { t } = context;
  const errors = state.errors ?? {};
  const saved = await mailSettings(context.services);
  const mail = state.mail ?? savedForm(saved);
  const providers = availableProviders(context.services);
  const keeps = mail.hasSecret ? t("settings.secretKept") : undefined;
  const securities: readonly SmtpSecurity[] = context.services.config.isDevMode
    ? ["starttls", "tls", "none"]
    : ["starttls", "tls"];
  const securityLabel = {
    tls: "settings.securityTls",
    starttls: "settings.securityStarttls",
    none: "settings.securityNone",
  } as const;
  const providerCard = {
    smtp: { icon: "ic-phosphor-desktop-tower", label: "settings.providerSmtp", text: "settings.providerSmtpText" },
    resend: {
      icon: "ic-phosphor-paper-plane-tilt",
      label: "settings.providerResend",
      text: "settings.providerResendText",
    },
    postmark: {
      icon: "ic-phosphor-envelope-simple",
      label: "settings.providerPostmark",
      text: "settings.providerPostmarkText",
    },
  } as const;
  return html`
    <form class="settings-form mail-form" method="post" action="/admin/settings/mail" novalidate>
      ${csrfField(context)}
      ${section({
        id: "settings-mail",
        title: t("settings.mailDelivery"),
        description: t("settings.mailIntro"),
        // The section's title names the choice, so the list's legend is left to screen readers.
        body: html`
          <div class="stack">
            <div class="settings-choice">
              ${choiceList({
                name: "provider",
                legend: t("settings.provider"),
                type: "radio",
                error: errors["provider"],
                choices: [
                  {
                    value: "none",
                    label: t("settings.providerNone"),
                    description: t("settings.providerNoneText"),
                    icon: "ic-phosphor-prohibit",
                    isChosen: mail.provider === "none",
                  },
                  ...providers.map((provider) => ({
                    value: provider,
                    label: t(providerCard[provider].label),
                    description: t(providerCard[provider].text),
                    icon: providerCard[provider].icon,
                    isChosen: mail.provider === provider,
                  })),
                ],
              })}
            </div>
            <div class="mail-from">
              ${field({
                name: "from",
                label: t("settings.from"),
                type: "email",
                autocomplete: "off",
                value: mail.from,
                hint: t("settings.fromHint"),
                error: errors["from"],
                maxLength: MAX_EMAIL_LENGTH,
              })}
            </div>
            ${
              providers.includes("smtp") &&
              html`
                <fieldset class="stack mail-smtp">
                  <legend class="label mail-legend">${t("settings.smtp")}</legend>
                  <div class="mail-server">
                    ${field({
                      name: "host",
                      label: t("settings.host"),
                      type: "text",
                      autocomplete: "off",
                      value: mail.host,
                      error: errors["host"],
                      maxLength: MAX_HOST_LENGTH,
                    })}
                    ${field({
                      name: "port",
                      label: t("settings.port"),
                      type: "number",
                      autocomplete: "off",
                      value: mail.port,
                      error: errors["port"],
                    })}
                  </div>
                  ${select({
                    name: "security",
                    label: t("settings.security"),
                    error: errors["security"],
                    choices: securities.map((security) => ({
                      value: security,
                      label: t(securityLabel[security]),
                      isChosen: mail.security === security,
                    })),
                  })}
                  ${field({
                    name: "username",
                    label: t("settings.username"),
                    type: "text",
                    autocomplete: "off",
                    value: mail.username,
                    hint: t("settings.usernameHint"),
                    maxLength: MAX_SECRET_LENGTH,
                  })}
                  ${field({
                    name: "password",
                    label: t("settings.password"),
                    type: "password",
                    autocomplete: "new-password",
                    hint: mail.provider === "smtp" ? keeps : undefined,
                    error: errors["password"],
                  })}
                </fieldset>
              `
            }
            <div class="mail-api">
              ${field({
                name: "api_key",
                label: t("settings.apiKey"),
                type: "password",
                autocomplete: "off",
                hint:
                  mail.provider === "resend" || mail.provider === "postmark"
                    ? (keeps ?? t("settings.apiKeyHint"))
                    : t("settings.apiKeyHint"),
                error: errors["api_key"],
              })}
            </div>
          </div>
        `,
      })}
      ${saveBar(context)}
    </form>
    ${
      saved !== undefined &&
      section({
        id: "settings-mail-test",
        title: t("settings.testSection"),
        body: settingsGroup([
          settingsRow({
            icon: "ic-phosphor-paper-plane-tilt",
            tone: "blue",
            title: t("settings.test"),
            description: t("settings.testHint", { email: admin(context).user.email }),
            end: html`
              <form method="post" action="/admin/settings/mail/test">
                ${csrfField(context)}
                ${button({ label: t("settings.testSend"), icon: "ic-phosphor-paper-plane-tilt", size: "sm", type: "submit" })}
              </form>
            `,
          }),
        ]),
      })
    }
  `;
}

async function settingsPage(context: Context, area: Area, state: PageState = {}): Promise<Response> {
  const { t } = context;
  const body =
    area === "sign-in"
      ? await signInArea(context, state)
      : area === "branding"
        ? brandingArea(context, state)
        : area === "appearance"
          ? appearanceArea(context, state)
          : area === "sessions"
            ? await sessionsArea(context, state)
            : await mailArea(context, state);
  const tab = (key: Area, label: string, icon: string) => ({
    href: AREA_PATHS[key],
    label,
    icon,
    isCurrent: key === area,
  });
  return adminPage(context, {
    title: t("settings.title"),
    section: "settings",
    status: state.status,
    alert: state.alert,
    tabs: tabs({
      label: t("settings.areas"),
      items: [
        tab("sign-in", t("settings.signIn"), "ic-phosphor-sign-in"),
        tab("branding", t("settings.branding"), "ic-phosphor-paint-brush"),
        tab("appearance", t("appearance.title"), "ic-phosphor-sun"),
        tab("sessions", t("settings.sessions"), "ic-phosphor-timer"),
        tab("mail", t("settings.mail"), "ic-phosphor-envelope-simple"),
      ],
    }),
    body: html`
      ${doneToast(context, {
        signInSaved: t("settings.saved.signIn"),
        brandingSaved: t("settings.saved.branding"),
        appearanceSaved: t("appearance.saved"),
        logoSaved: t("settings.saved.logo"),
        logoRemoved: t("settings.saved.logoRemoved"),
        sessionsSaved: t("settings.saved.sessions"),
        mailSaved: t("settings.saved.mail"),
      })}
      ${body}
    `,
  });
}

type MailChoice = { readonly settings: StoredMail | null } | { readonly mail: MailForm; readonly errors: FieldErrors };

// Reads the mail form. A password or key left empty keeps the saved one, when the provider stays the same.
async function readMailForm(context: Context, saved: StoredMail | undefined): Promise<MailChoice> {
  const { t } = context;
  const { form } = context;
  const value = (name: string, max: number): string => (form.get(name) ?? "").trim().slice(0, max);
  const chosen = form.get("provider");
  const provider = availableProviders(context.services).find((candidate) => candidate === chosen);
  if (provider === undefined) {
    return { settings: null };
  }
  const security = (["tls", "starttls", "none"] as const).find((candidate) => candidate === form.get("security"));
  const mail: MailForm = {
    provider,
    from: value("from", MAX_EMAIL_LENGTH),
    host: value("host", MAX_HOST_LENGTH),
    port: value("port", 5),
    security: security ?? "starttls",
    username: value("username", MAX_SECRET_LENGTH),
    hasSecret: saved?.provider === provider && saved.secret !== undefined,
  };
  const errors: Record<string, string> = {};
  const from = fromAddress(form.get("from") ?? "");
  if (!from.ok) {
    errors["from"] = t(mail.from === "" ? "field.required" : "field.email");
  }
  const secretField = provider === "smtp" ? "password" : "api_key";
  const typed = form.get(secretField) ?? "";
  if (typed.length > MAX_SECRET_LENGTH) {
    errors[secretField] = t("field.tooLong");
  }
  const keepsSecret = typed === "" && mail.hasSecret;
  if (provider === "smtp") {
    if (!HOST_PATTERN.test(mail.host)) {
      errors["host"] = t("settings.invalidHost");
    }
    const port = Number(mail.port);
    if (!/^[0-9]{1,5}$/.test(mail.port) || port < 1 || port > 65_535) {
      errors["port"] = t("settings.invalidPort");
    }
    if (security === undefined || (security === "none" && !context.services.config.isDevMode)) {
      errors["security"] = t("settings.required");
    }
    if (mail.username !== "" && typed === "" && !keepsSecret) {
      errors["password"] = t("settings.required");
    }
  } else if (typed === "" && !keepsSecret) {
    errors["api_key"] = t("settings.required");
  }
  if (Object.keys(errors).length > 0 || !from.ok) {
    return { mail, errors };
  }
  const needsSecret = provider !== "smtp" || mail.username !== "";
  const secret = !needsSecret ? undefined : keepsSecret ? saved?.secret : await sealMailSecret(context.services, typed);
  return {
    settings: {
      provider,
      from: from.value,
      ...(provider === "smtp"
        ? { host: mail.host, port: Number(mail.port), security: mail.security, username: mail.username }
        : {}),
      ...(secret === undefined ? {} : { secret }),
    },
  };
}

/** `/admin/settings`: what applies to the whole instance. */
export const settingsRoutes: readonly AppRoute[] = [
  {
    method: "GET",
    path: "/admin/settings",
    access: { permission: "settings:write" },
    recent: true,
    async handle(context) {
      return settingsPage(context, "sign-in");
    },
  },
  ...(["branding", "appearance", "sessions", "mail"] as const).map((area): AppRoute => ({
    method: "GET",
    path: AREA_PATHS[area],
    access: { permission: "settings:write" },
    recent: true,
    async handle(context) {
      return settingsPage(context, area);
    },
  })),
  {
    method: "POST",
    path: "/admin/settings",
    access: { permission: "settings:write" },
    recent: true,
    async handle(context) {
      const { store } = context.services;
      const mode = REGISTRATION_MODES.find((value) => value === context.form.get("registration"));
      // Signing up confirms the address by email, so open registration needs mail.
      if (mode === undefined || (mode === "open" && (await mailSettings(context.services)) === undefined)) {
        return settingsPage(context, "sign-in", {
          errors: { registration: context.t(mode === undefined ? "field.required" : "settings.openNeedsMail") },
          alert: context.t("common.problems"),
          status: 400,
        });
      }
      if ((await registrationMode(store)) !== mode) {
        await store.settings.set(
          REGISTRATION_SETTING,
          mode,
          auditBy(context, "settings.updated", { type: "settings", id: REGISTRATION_SETTING }, { value: mode }),
        );
      }
      const isMfaRequired = context.form.get("mfa_required") !== null;
      if (((await store.settings.get(MFA_REQUIRED_SETTING)) === true) !== isMfaRequired) {
        await store.settings.set(
          MFA_REQUIRED_SETTING,
          isMfaRequired,
          auditBy(
            context,
            "settings.updated",
            { type: "settings", id: MFA_REQUIRED_SETTING },
            { value: isMfaRequired },
          ),
        );
      }
      return redirect("/admin/settings?done=signInSaved#settings-mfa");
    },
  },
  {
    method: "POST",
    path: "/admin/settings/branding",
    access: { permission: "settings:write" },
    recent: true,
    async handle(context) {
      const { t } = context;
      const form = {
        name: (context.form.get("name") ?? "").trim(),
        accent: (context.form.get("accent") ?? "").trim().toLowerCase(),
      };
      const errors: Record<string, string> = {};
      if (form.name.length > MAX_INSTANCE_NAME_LENGTH) {
        errors["name"] = t("field.tooLong");
      }
      if (form.accent !== "" && !ACCENT_PATTERN.test(form.accent)) {
        errors["accent"] = t("settings.accentInvalid");
      }
      if (Object.keys(errors).length > 0) {
        return settingsPage(context, "branding", {
          branding: { name: form.name.slice(0, MAX_INSTANCE_NAME_LENGTH), accent: form.accent.slice(0, 7) },
          errors,
          alert: t("common.problems"),
          status: 400,
        });
      }
      const saved = await readBranding(context.services.store);
      await saveBranding(context, saved, {
        ...saved,
        name: form.name === "" ? DEFAULT_NAME : form.name,
        accent: form.accent === "" ? undefined : form.accent,
      });
      return redirect("/admin/settings/branding?done=brandingSaved#settings-identity");
    },
  },
  {
    method: "POST",
    path: "/admin/settings/logo",
    access: { permission: "settings:write" },
    recent: true,
    takesFile: true,
    async handle(context) {
      const { t } = context;
      const { store } = context.services;
      const file = context.files.get("logo");
      const bytes =
        file === undefined || file.size > MAX_LOGO_BYTES ? undefined : new Uint8Array(await file.arrayBuffer());
      const type = bytes === undefined ? undefined : sniffLogoType(bytes);
      if (bytes === undefined || type === undefined) {
        const message =
          file === undefined || file.size === 0
            ? t("field.required")
            : file.size > MAX_LOGO_BYTES
              ? t("settings.logoTooLarge", { kb: MAX_LOGO_BYTES / 1024 })
              : t("settings.logoType");
        return settingsPage(context, "branding", {
          errors: { logo: message },
          alert: t("common.problems"),
          status: 400,
        });
      }
      const data = toBase64Url(bytes);
      const logo: StoredLogo = { version: (await sha256(data)).slice(0, 16), type, data };
      // The bytes first, then the setting that points pages at them, which the audit entry goes with.
      await store.settings.set(LOGO_SETTING, logo);
      const saved = await readBranding(store);
      await saveBranding(context, saved, { ...saved, logo: logo.version });
      return redirect("/admin/settings/branding?done=logoSaved#settings-logo");
    },
  },
  {
    method: "POST",
    path: "/admin/settings/logo/remove",
    access: { permission: "settings:write" },
    recent: true,
    async handle(context) {
      const { store } = context.services;
      const saved = await readBranding(store);
      await saveBranding(context, saved, { ...saved, logo: undefined });
      await store.settings.set(LOGO_SETTING, null);
      return redirect("/admin/settings/branding?done=logoRemoved#settings-logo");
    },
  },
  {
    method: "POST",
    path: "/admin/settings/appearance",
    access: { permission: "settings:write" },
    recent: true,
    async handle(context) {
      const parsed = instanceAppearanceForm(context.form);
      if (!parsed.ok) {
        return settingsPage(context, "appearance", {
          errors: fieldErrors(context, parsed.error),
          alert: context.t("common.problems"),
          status: 400,
        });
      }
      const appearance = parsed.value;
      if (APPEARANCE_FIELDS.some((field) => appearance[field] !== (context.instanceAppearance[field] ?? "system"))) {
        await context.services.store.settings.set(
          APPEARANCE_SETTING,
          appearance,
          auditBy(context, "settings.updated", { type: "settings", id: APPEARANCE_SETTING }, appearance),
        );
      }
      return redirect("/admin/settings/appearance?done=appearanceSaved#settings-appearance");
    },
  },
  {
    method: "POST",
    path: "/admin/settings/sessions",
    access: { permission: "settings:write" },
    recent: true,
    async handle(context) {
      const { store } = context.services;
      const read = readSessionsForm(context);
      if ("errors" in read) {
        return settingsPage(context, "sessions", {
          sessions: read.form,
          errors: read.errors,
          alert: context.t("common.problems"),
          status: 400,
        });
      }
      const { settings } = read;
      const saved = { ...(await sessionLifetimes(store)), accountLimit: await accountLimit(store) };
      if (
        saved.idleSeconds !== settings.idleSeconds ||
        saved.absoluteSeconds !== settings.absoluteSeconds ||
        saved.accountLimit !== settings.accountLimit
      ) {
        // A shorter lifetime ends the open sessions past it at their next request: see `isSessionLive`. A lower
        // limit applies at the next sign-in: a browser past it keeps its accounts until they sign out.
        await store.settings.set(
          SESSION_SETTING,
          settings,
          auditBy(context, "settings.updated", { type: "settings", id: SESSION_SETTING }, { ...settings }),
        );
      }
      return redirect("/admin/settings/sessions?done=sessionsSaved#settings-sessions");
    },
  },
  {
    method: "POST",
    path: "/admin/settings/mail",
    access: { permission: "settings:write" },
    recent: true,
    async handle(context) {
      const { store } = context.services;
      const choice = await readMailForm(context, await mailSettings(context.services));
      if ("errors" in choice) {
        return settingsPage(context, "mail", {
          mail: choice.mail,
          errors: choice.errors,
          alert: context.t("common.problems"),
          status: 400,
        });
      }
      const { settings } = choice;
      if (settings === null && (await registrationMode(store)) === "open") {
        return settingsPage(context, "mail", {
          errors: { provider: context.t("settings.mailNeededByOpen") },
          alert: context.t("common.problems"),
          status: 409,
        });
      }
      // The audit entry names the provider, never the address, the server or the secret.
      await store.settings.set(
        MAIL_SETTING,
        settings,
        auditBy(
          context,
          "settings.updated",
          { type: "settings", id: MAIL_SETTING },
          {
            provider: settings?.provider ?? "none",
          },
        ),
      );
      return redirect("/admin/settings/mail?done=mailSaved#settings-mail");
    },
  },
  {
    method: "POST",
    path: "/admin/settings/mail/test",
    access: { permission: "settings:write" },
    recent: true,
    async handle(context) {
      const { t } = context;
      const settings = await mailSettings(context.services);
      if (settings === undefined) {
        return settingsPage(context, "mail", { alert: t("settings.notSetUp"), status: 409 });
      }
      const { user } = admin(context);
      try {
        await sendMail(
          context.services,
          settings,
          testEmail(await recipientLanguage(context, user), context, user.email),
        );
      } catch (error) {
        if (!(error instanceof MailError)) {
          throw error;
        }
        context.services.logger.error("mail_test_failed", { error: error.message });
        return settingsPage(context, "mail", {
          alert: t("settings.testFailed", { reason: error.message }),
          status: 502,
        });
      }
      return redirect("/admin/settings/mail?done=testSent");
    },
  },
];
