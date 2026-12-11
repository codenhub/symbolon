import { email, pipe, string } from "@codenhub/validation";
import { sha256, toBase64Url, type SmtpSecurity } from "@symbolon/core";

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
import { checkbox, csrfField, field, select, type FieldErrors } from "../pages/forms";
import { group } from "../pages/layout";
import { MAX_EMAIL_LENGTH } from "../pages/setup";
import { REGISTRATION_MODES, REGISTRATION_SETTING, registrationMode, type RegistrationMode } from "../registration";
import { SESSION_LIFETIME_BOUNDS, SESSION_SETTING, sessionLifetimes, type SessionLifetimes } from "../sessions";
import type { AppRoute, Context } from "../web/context";
import { html } from "../web/html";
import { redirect } from "../web/responses";
import { admin, adminPage, auditBy } from "./layout";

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
}

const minutes = (seconds: number): string => String(seconds / 60);

/** Reads the session form: whole minutes, each within its bounds, the total no shorter than the idle time. */
function readSessionsForm(
  context: Context,
): { readonly lifetimes: SessionLifetimes } | { readonly form: SessionsForm; readonly errors: FieldErrors } {
  const { t } = context;
  const form = {
    idle: (context.form.get("idle") ?? "").trim().slice(0, 9),
    absolute: (context.form.get("absolute") ?? "").trim().slice(0, 9),
  };
  const errors: Record<string, string> = {};
  const seconds = (name: keyof SessionsForm): number => {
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
  return Object.keys(errors).length > 0 ? { form, errors } : { lifetimes: { idleSeconds, absoluteSeconds } };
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

async function settingsPage(
  context: Context,
  state: {
    mail?: MailForm;
    sessions?: SessionsForm;
    branding?: BrandingForm;
    mode?: RegistrationMode;
    errors?: FieldErrors;
    alert?: string;
    status?: number;
  } = {},
): Promise<Response> {
  const { t } = context;
  const { store } = context.services;
  const isMfaRequired = (await store.settings.get(MFA_REQUIRED_SETTING)) === true;
  const mode = state.mode ?? (await registrationMode(store));
  const saved = await mailSettings(context.services);
  const mail = state.mail ?? savedForm(saved);
  const lifetimes = await sessionLifetimes(store);
  const { branding: brand } = context;
  const branding = state.branding ?? {
    name: brand.name === DEFAULT_NAME ? "" : brand.name,
    accent: brand.accent ?? "",
  };
  const sessions = state.sessions ?? {
    idle: minutes(lifetimes.idleSeconds),
    absolute: minutes(lifetimes.absoluteSeconds),
  };
  const errors = state.errors ?? {};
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
  const providerLabel = {
    smtp: "settings.providerSmtp",
    resend: "settings.providerResend",
    postmark: "settings.providerPostmark",
  } as const;
  const modeLabel = {
    closed: "settings.registrationClosed",
    invite_only: "settings.registrationInviteOnly",
    open: "settings.registrationOpen",
  } as const;
  return adminPage(context, {
    title: t("settings.title"),
    description: t("settings.summary"),
    section: "settings",
    isWide: false,
    status: state.status,
    alert: state.alert,
    body: html`
      ${group(
        "settings-sign-in",
        t("settings.signIn"),
        html`
          <form class="form-panel" method="post" action="/admin/settings" novalidate>
            ${csrfField(context)}
            ${checkbox({
              name: "mfa_required",
              label: t("settings.mfaRequired"),
              hint: t("settings.mfaRequiredHint"),
              isChecked: isMfaRequired,
            })}
            ${select({
              name: "registration",
              label: t("settings.registration"),
              hint: t("settings.registrationHint"),
              error: errors["registration"],
              choices: REGISTRATION_MODES.map((value) => ({
                value,
                label: t(modeLabel[value]),
                isChosen: mode === value,
              })),
            })}
            <div class="form-actions"><button class="btn primary" type="submit">${t("common.save")}</button></div>
          </form>
        `,
      )}
      ${group(
        "settings-branding",
        t("settings.branding"),
        html`
          <form class="form-panel" method="post" action="/admin/settings/branding" novalidate>
            ${csrfField(context)}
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
            <div class="form-actions"><button class="btn primary" type="submit">${t("common.save")}</button></div>
          </form>
        `,
      )}
      ${group(
        "settings-logo",
        t("settings.logo"),
        html`
          <form class="form-panel" method="post" action="/admin/settings/logo" enctype="multipart/form-data" novalidate>
            ${csrfField(context)}
            <div class="field">
              <label class="label" for="field-logo">${t("settings.logoFile")}</label>
              <input
                class="ipt"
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
              <p class="hint" id="field-logo-hint">${t("settings.logoHint", { kb: MAX_LOGO_BYTES / 1024 })}</p>
              ${
                errors["logo"] !== undefined &&
                html`
                  <p class="hint destructive" id="field-logo-error">${errors["logo"]}</p>
                `
              }
            </div>
            <div class="form-actions">
              <button class="btn primary" type="submit">${t("settings.logoUpload")}</button>
            </div>
          </form>
        `,
        brand.logo !== undefined &&
          html`
            <form method="post" action="/admin/settings/logo/remove">
              ${csrfField(context)}
              <button class="btn destructive ghost edged sm" type="submit">${t("settings.logoRemove")}</button>
            </form>
          `,
      )}
      ${group(
        "settings-sessions",
        t("settings.sessions"),
        html`
          <form class="form-panel" method="post" action="/admin/settings/sessions" novalidate>
            ${csrfField(context)}
            <p class="text-body hint">${t("settings.sessionsIntro")}</p>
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
            <div class="form-actions"><button class="btn primary" type="submit">${t("common.save")}</button></div>
          </form>
        `,
      )}
      ${group(
        "settings-mail",
        t("settings.mail"),
        html`
          <form class="form-panel mail-form" method="post" action="/admin/settings/mail" novalidate>
            ${csrfField(context)}
            <p class="text-body hint">${t("settings.mailIntro")}</p>
            ${select({
              name: "provider",
              label: t("settings.provider"),
              error: errors["provider"],
              choices: [
                { value: "none", label: t("settings.providerNone"), isChosen: mail.provider === "none" },
                ...providers.map((provider) => ({
                  value: provider,
                  label: t(providerLabel[provider]),
                  isChosen: mail.provider === provider,
                })),
              ],
            })}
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
                  <legend class="text-label">${t("settings.smtp")}</legend>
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
                  ${select({
                    name: "security",
                    label: t("settings.security"),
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
            <div class="form-actions"><button class="btn primary" type="submit">${t("common.save")}</button></div>
          </form>
          ${
            saved !== undefined &&
            html`
              <div class="rows">
                <div class="row">
                  <p class="row-text hint">${t("settings.testHint", { email: admin(context).user.email })}</p>
                  <div class="row-end">
                    <form method="post" action="/admin/settings/mail/test">
                      ${csrfField(context)}
                      <button class="btn secondary" type="submit">${t("settings.test")}</button>
                    </form>
                  </div>
                </div>
              </div>
            `
          }
        `,
      )}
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
      return settingsPage(context);
    },
  },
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
        return settingsPage(context, {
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
      return redirect("/admin/settings?done=saved");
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
        return settingsPage(context, {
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
      return redirect("/admin/settings?done=saved");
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
        return settingsPage(context, { errors: { logo: message }, alert: t("common.problems"), status: 400 });
      }
      const data = toBase64Url(bytes);
      const logo: StoredLogo = { version: (await sha256(data)).slice(0, 16), type, data };
      // The bytes first, then the setting that points pages at them, which the audit entry goes with.
      await store.settings.set(LOGO_SETTING, logo);
      const saved = await readBranding(store);
      await saveBranding(context, saved, { ...saved, logo: logo.version });
      return redirect("/admin/settings?done=saved");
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
      return redirect("/admin/settings?done=saved");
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
        return settingsPage(context, {
          sessions: read.form,
          errors: read.errors,
          alert: context.t("common.problems"),
          status: 400,
        });
      }
      const { lifetimes } = read;
      const saved = await sessionLifetimes(store);
      if (saved.idleSeconds !== lifetimes.idleSeconds || saved.absoluteSeconds !== lifetimes.absoluteSeconds) {
        // A shorter lifetime ends the open sessions past it at their next request: see `isSessionLive`.
        await store.settings.set(
          SESSION_SETTING,
          lifetimes,
          auditBy(context, "settings.updated", { type: "settings", id: SESSION_SETTING }, { ...lifetimes }),
        );
      }
      return redirect("/admin/settings?done=saved");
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
        return settingsPage(context, {
          mail: choice.mail,
          errors: choice.errors,
          alert: context.t("common.problems"),
          status: 400,
        });
      }
      const { settings } = choice;
      if (settings === null && (await registrationMode(store)) === "open") {
        return settingsPage(context, {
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
      return redirect("/admin/settings?done=saved");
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
        return settingsPage(context, { alert: t("settings.notSetUp"), status: 409 });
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
        return settingsPage(context, { alert: t("settings.testFailed", { reason: error.message }), status: 502 });
      }
      return redirect("/admin/settings?done=testSent");
    },
  },
];
