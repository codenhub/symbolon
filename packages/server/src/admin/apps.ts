import { generateClientSecret, hashClientSecret } from "@codenhub/oidc/provider";
import { randomId, type App, type AppAuthMethod, type AppSecret, type Role } from "@symbolon/core";

import { APP_AUTH_METHODS, APP_SCOPES, REFRESH_TOKEN_MAX_SECONDS } from "../oidc/provider";
import { csrfField, field, textarea, type FieldErrors } from "../pages/forms";
import { emptyApps, keyRotate, success } from "../pages/illustrations";
import { MAX_EMAIL_LENGTH } from "../pages/setup";
import {
  alert,
  button,
  choiceList,
  copyField,
  dialog,
  dialogTrigger,
  emptyState,
  menu,
  propertyList,
  section,
  settingsGroup,
  settingsRow,
  statusBadge,
  tabs,
} from "../pages/ui";
import type { AppRoute, Context } from "../web/context";
import { html, type Html } from "../web/html";
import { redirect } from "../web/responses";
import { adminPage, auditBy, avatar, forbidden, notFound, PAGE_SIZE, pageNumber, pager, table, time } from "./layout";
import { roleDescription, roleName } from "./roles";
import { doneToast, saveBar } from "./save-bar";
import { isAcceptableRedirectUri, isHttpsUrl, MAX_URL_LENGTH } from "./urls";

const MAX_APP_NAME_LENGTH = 100;
/** How many redirect URIs, or post-logout redirect URIs, an app may list. */
const MAX_URIS = 20;
/** How many users an app with restricted access may list by email; more belong in a role. */
const MAX_ALLOWED_USERS = 100;
/** How many secrets an app holds: one, and a second while the app moves to it. */
const MAX_SECRETS = 2;

/** Token lifetimes an admin may set, in seconds, within the bounds the provider accepts. */
const TTLS = {
  accessToken: { min: 60, max: 86_400 },
  idToken: { min: 60, max: 86_400 },
  refreshToken: { min: 60, max: REFRESH_TOKEN_MAX_SECONDS },
} as const;
type TtlName = keyof typeof TTLS;
const TTL_NAMES = Object.keys(TTLS) as TtlName[];

/** What the app form holds, as typed, so a refused form comes back as it was sent. */
interface AppValues {
  readonly name: string;
  readonly authMethod: AppAuthMethod;
  readonly redirectUris: string;
  readonly postLogoutRedirectUris: string;
  readonly scopes: readonly string[];
  readonly backchannelLogoutUri: string;
  readonly ttl: Readonly<Record<TtlName, string>>;
  readonly isFirstParty: boolean;
  readonly requirePkce: boolean;
  readonly access: "all" | "restricted";
  readonly allowedRoleIds: readonly string[];
  readonly allowedUsers: string;
}

/** The app form, checked: everything {@link AppStore.update} changes, and how the app authenticates. */
type AppFields = Pick<
  App,
  | "name"
  | "redirectUris"
  | "postLogoutRedirectUris"
  | "scopes"
  | "backchannelLogoutUri"
  | "ttl"
  | "isFirstParty"
  | "requirePkce"
  | "access"
  | "allowedRoleIds"
  | "allowedUserIds"
>;

function lines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

function valuesOf(app: App, allowedEmails: readonly string[]): AppValues {
  return {
    name: app.name,
    authMethod: app.authMethod,
    redirectUris: app.redirectUris.join("\n"),
    postLogoutRedirectUris: app.postLogoutRedirectUris.join("\n"),
    scopes: app.scopes,
    backchannelLogoutUri: app.backchannelLogoutUri ?? "",
    ttl: {
      accessToken: app.ttl.accessToken?.toString() ?? "",
      idToken: app.ttl.idToken?.toString() ?? "",
      refreshToken: app.ttl.refreshToken?.toString() ?? "",
    },
    isFirstParty: app.isFirstParty,
    requirePkce: app.requirePkce,
    access: app.access,
    allowedRoleIds: app.allowedRoleIds,
    allowedUsers: allowedEmails.join("\n"),
  };
}

const NEW_APP: AppValues = {
  name: "",
  authMethod: "client_secret_basic",
  redirectUris: "",
  postLogoutRedirectUris: "",
  scopes: ["openid", "profile", "email"],
  backchannelLogoutUri: "",
  ttl: { accessToken: "", idToken: "", refreshToken: "" },
  isFirstParty: false,
  requirePkce: true,
  access: "all",
  allowedRoleIds: [],
  allowedUsers: "",
};

// The form supplies only its own fields. The authentication method comes from the registered app on edits.
function postedValues(context: Context, current: AppValues, tab?: FormTab): AppValues {
  const { form } = context;
  const text = (name: string, max: number): string => (form.get(name) ?? "").slice(0, max);
  return {
    ...current,
    ...(tab === undefined || tab === "overview" ? { name: text("name", MAX_APP_NAME_LENGTH * 2) } : {}),
    ...(tab === undefined || tab === "sign-in"
      ? {
          redirectUris: text("redirectUris", (MAX_URL_LENGTH + 2) * MAX_URIS),
          postLogoutRedirectUris: text("postLogoutRedirectUris", (MAX_URL_LENGTH + 2) * MAX_URIS),
          scopes: form.getAll("scope").slice(0, APP_SCOPES.length * 2),
          backchannelLogoutUri: text("backchannelLogoutUri", MAX_URL_LENGTH * 2),
          ttl: {
            accessToken: text("ttl.accessToken", 20),
            idToken: text("ttl.idToken", 20),
            refreshToken: text("ttl.refreshToken", 20),
          },
          isFirstParty: form.get("isFirstParty") === "1",
          requirePkce: current.authMethod === "none" || form.get("requirePkce") === "1",
        }
      : {}),
    ...(tab === undefined || tab === "access"
      ? {
          access: form.get("access") === "restricted" ? "restricted" : "all",
          allowedRoleIds: form.getAll("allowedRole").slice(0, 1000),
          allowedUsers: text("allowedUsers", (MAX_EMAIL_LENGTH + 2) * MAX_ALLOWED_USERS),
        }
      : {}),
  };
}

function checkName(context: Context, typed: string, errors: Record<string, string>): Pick<AppFields, "name"> {
  const name = typed.trim();
  if (name === "") {
    errors["name"] = context.t("field.required");
  } else if (name.length > MAX_APP_NAME_LENGTH) {
    errors["name"] = context.t("field.tooLong");
  }
  return { name };
}

async function checkSignIn(
  context: Context,
  values: AppValues,
  errors: Record<string, string>,
): Promise<Omit<AppFields, "name" | "access" | "allowedRoleIds" | "allowedUserIds">> {
  const { t } = context;
  const provider = await context.services.provider();
  const isRedirectUri = (value: string): boolean => isAcceptableRedirectUri(provider, value);
  const redirectUris = [...new Set(lines(values.redirectUris))];
  if (redirectUris.length === 0) {
    errors["redirectUris"] = t("apps.redirectUrisRequired");
  } else if (redirectUris.length > MAX_URIS || !redirectUris.every(isRedirectUri)) {
    errors["redirectUris"] = t("apps.redirectUrisInvalid", { max: MAX_URIS });
  }
  const postLogoutRedirectUris = [...new Set(lines(values.postLogoutRedirectUris))];
  if (postLogoutRedirectUris.length > MAX_URIS || !postLogoutRedirectUris.every(isRedirectUri)) {
    errors["postLogoutRedirectUris"] = t("apps.redirectUrisInvalid", { max: MAX_URIS });
  }
  const backchannel = values.backchannelLogoutUri.trim();
  if (backchannel !== "" && !isHttpsUrl(provider, backchannel)) {
    errors["backchannelLogoutUri"] = t("apps.backchannelInvalid");
  }
  const ttl: Partial<Record<TtlName, number>> = {};
  for (const ttlName of TTL_NAMES) {
    const typed = values.ttl[ttlName].trim();
    if (typed === "") {
      continue;
    }
    const { min, max } = TTLS[ttlName];
    const seconds = /^\d{1,9}$/.test(typed) ? Number(typed) : Number.NaN;
    if (!(seconds >= min && seconds <= max)) {
      errors[`ttl.${ttlName}`] = t("apps.ttlInvalid", { min, max });
    } else {
      ttl[ttlName] = seconds;
    }
  }
  return {
    redirectUris,
    postLogoutRedirectUris,
    // `openid` makes it a sign-in; the order is fixed, so a form sent twice stores the same list.
    scopes: APP_SCOPES.filter((scope) => scope === "openid" || values.scopes.includes(scope)),
    backchannelLogoutUri: backchannel === "" ? undefined : backchannel,
    ttl,
    isFirstParty: values.isFirstParty,
    requirePkce: values.requirePkce,
  };
}

async function checkAccess(
  context: Context,
  values: AppValues,
  options: { roles: readonly Role[]; keptUserIds: readonly string[]; errors: Record<string, string> },
): Promise<Pick<AppFields, "access" | "allowedRoleIds" | "allowedUserIds">> {
  const { t } = context;
  // A role or user left listed while access is open to all would quietly apply if it were restricted later.
  if (values.access === "all") {
    return { access: "all", allowedRoleIds: [], allowedUserIds: [] };
  }
  const { roles, keptUserIds, errors } = options;
  const allowedRoleIds = roles.filter((role) => values.allowedRoleIds.includes(role.id)).map((role) => role.id);
  // Without access to users, the field is not shown and the users already listed stay: looking an email up would
  // tell whether it has an account.
  if (!seesUsers(context)) {
    return { access: "restricted", allowedRoleIds, allowedUserIds: keptUserIds };
  }
  const emails = [...new Set(lines(values.allowedUsers).map((line) => line.toLowerCase()))];
  if (emails.length > MAX_ALLOWED_USERS) {
    errors["allowedUsers"] = t("apps.tooManyUsers", { max: MAX_ALLOWED_USERS });
    return { access: "restricted", allowedRoleIds, allowedUserIds: [] };
  }
  const found = await Promise.all(
    emails.map((email) =>
      email.length > MAX_EMAIL_LENGTH ? undefined : context.services.store.users.findByEmail(email),
    ),
  );
  const unknown = emails.filter((_, index) => found[index] === undefined);
  if (unknown.length > 0) {
    // The admin can list users, so naming the addresses with no account tells them nothing new.
    errors["allowedUsers"] = t("apps.unknownUsers", { emails: unknown.slice(0, 5).join(", ") });
  }
  const allowedUserIds = found.flatMap((credentials) => (credentials === undefined ? [] : [credentials.user.id]));
  return { access: "restricted", allowedRoleIds, allowedUserIds };
}

/** Each kind of app, as the card that picks it when the app is registered, by how it authenticates. */
const AUTH_ICONS: Readonly<Record<AppAuthMethod, string>> = {
  client_secret_basic: "ic-phosphor-globe-simple",
  client_secret_post: "ic-phosphor-code",
  none: "ic-phosphor-device-mobile",
};

/** An app's kind, from how it authenticates: one with a server that keeps a secret, or one that runs on the device. */
const KIND_ICONS: Readonly<Record<App["type"], string>> = {
  confidential: "ic-phosphor-globe-simple",
  public: "ic-phosphor-device-mobile",
};

/** The parts of an app's settings, each a section of the form, with the fields it posts. */
type Part = "general" | "addresses" | "permissions" | "access";

const PART_IDS: Readonly<Record<Part, string>> = {
  general: "app-general",
  addresses: "app-addresses",
  permissions: "app-permissions",
  access: "app-access",
};

/** The tabs of an app's page, in order; the first is the page without `?tab=`. */
const TABS = ["overview", "sign-in", "access", "credentials", "consents"] as const;
type TabKey = (typeof TABS)[number];
const TAB_NAMES = {
  overview: "overview",
  "sign-in": "signIn",
  access: "access",
  credentials: "credentials",
  consents: "consents",
} as const satisfies Record<TabKey, string>;
const TAB_ICONS: Readonly<Record<TabKey, string>> = {
  overview: "ic-phosphor-squares-four",
  "sign-in": "ic-phosphor-sign-in",
  access: "ic-phosphor-users-three",
  credentials: "ic-phosphor-key",
  consents: "ic-phosphor-handshake",
};

/** The tabs whose form changes the app, and the parts each shows; the others hold its secrets and consents. */
const FORM_TABS = ["overview", "sign-in", "access"] as const;
type FormTab = (typeof FORM_TABS)[number];
const TAB_PARTS: Readonly<Record<FormTab, readonly Part[]>> = {
  overview: ["general"],
  "sign-in": ["addresses", "permissions"],
  access: ["access"],
};

/** Which part of the form shows a field of {@link AppFields}, or the error of a posted field. */
function partOf(field: string): Part {
  if (field === "name") {
    return "general";
  }
  if (field === "access" || field.startsWith("allowed")) {
    return "access";
  }
  if (field === "scopes" || field.startsWith("ttl") || field === "isFirstParty" || field === "requirePkce") {
    return "permissions";
  }
  return "addresses";
}

function tabHref(app: App, tab: TabKey): string {
  return tab === "overview" ? `/admin/apps/${app.clientId}` : `/admin/apps/${app.clientId}?tab=${tab}`;
}

function hidden(name: string, value: string): Html {
  return html`
    <input type="hidden" name="${name}" value="${value}" />
  `;
}

/** A checkbox as a card, posting `1` when checked, for an on-off setting with a line that explains it. */
function toggleCard(options: {
  readonly name: string;
  readonly label: string;
  readonly description: string;
  readonly icon: string;
  readonly isChecked: boolean;
}): Html {
  const id = `field-${options.name}`;
  return html`
    <label class="choice-card" for="${id}">
      <span class="choice-card-icon" aria-hidden="true">
        <i class="${options.icon}"></i>
      </span>
      <span class="choice-card-text">
        <span class="choice-card-name" id="${id}-label">${options.label}</span>
        <span class="choice-card-description" id="${id}-text">${options.description}</span>
      </span>
      <input
        class="checkbox"
        id="${id}"
        type="checkbox"
        name="${options.name}"
        value="1"
        aria-labelledby="${id}-label"
        aria-describedby="${id}-text"
        ${
          options.isChecked &&
          html`
            checked
          `
        }
      />
    </label>
  `;
}

/** The kinds of app, as large cards, each one way of authenticating, picked once when the app is registered. */
function typeCards(context: Context, chosen: AppAuthMethod): Html {
  const { t } = context;
  return html`
    <fieldset class="app-types" aria-describedby="field-authMethod-hint">
      <legend class="label">${t("apps.typeLegend")}</legend>
      <p class="hint" id="field-authMethod-hint">${t("apps.typeHint")}</p>
      <div class="app-type-cards">
        ${APP_AUTH_METHODS.map(
          (method, index) => html`
            <label class="app-type" for="field-authMethod-${index}">
              <input
                class="app-type-input"
                id="field-authMethod-${index}"
                type="radio"
                name="authMethod"
                value="${method}"
                aria-labelledby="field-authMethod-${index}-label"
                aria-describedby="field-authMethod-${index}-text field-authMethod-${index}-method"
                ${
                  method === chosen &&
                  html`
                    checked
                  `
                }
              />
              <span class="app-type-heading">
                <span class="app-type-icon" aria-hidden="true">
                  <i class="${AUTH_ICONS[method]}"></i>
                </span>
                <span class="app-type-name" id="field-authMethod-${index}-label">${t(`apps.type.${method}.name`)}</span>
              </span>
              <i class="app-type-check ic-phosphor-check" aria-hidden="true"></i>
              <span class="app-type-text" id="field-authMethod-${index}-text">${t(`apps.type.${method}.text`)}</span>
              <code class="code app-type-tech" id="field-authMethod-${index}-method">${method}</code>
            </label>
          `,
        )}
      </div>
    </fieldset>
  `;
}

/** How an app authenticates, in words, with the name the specification gives it under them. */
function authMethodText(context: Context, method: AppAuthMethod): Html {
  return html`
    <span class="app-auth-text">
      <span>${context.t(`apps.authPlain.${method}`)}</span>
      <code class="app-auth-tech">${method}</code>
    </span>
  `;
}

/** The sections of the app form, each shown on its tab of an existing app's page, or all at once for a new one. */
function appSections(
  context: Context,
  state: {
    readonly app?: App | undefined;
    readonly values: AppValues;
    readonly roles: readonly Role[];
    readonly errors: FieldErrors;
  },
): Readonly<Record<Part | "logout", Html>> {
  const { t } = context;
  const { app, values, errors } = state;
  const isNew = app === undefined;
  const ttlField = (ttlName: TtlName): Html =>
    field({
      name: `ttl.${ttlName}`,
      label: t(`apps.ttl.${ttlName}`),
      type: "number",
      autocomplete: "off",
      value: values.ttl[ttlName],
      error: errors[`ttl.${ttlName}`],
      hint: t("apps.ttlHint", { min: TTLS[ttlName].min, max: TTLS[ttlName].max }),
      maxLength: 9,
      isRequired: false,
    });
  const general = section({
    id: PART_IDS.general,
    title: t("apps.general"),
    icon: "ic-phosphor-app-window",
    body: html`
      <div class="stack">
        ${isNew && typeCards(context, values.authMethod)}
        ${!isNew && copyField(context, { id: "app-client-id", label: t("apps.clientId"), value: app.clientId })}
        ${field({
          name: "name",
          label: t("common.name"),
          type: "text",
          autocomplete: "off",
          value: values.name,
          error: errors["name"],
          hint: t("apps.nameHint"),
          maxLength: MAX_APP_NAME_LENGTH,
          hasFocus: isNew,
        })}
      </div>
    `,
  });
  const logout = html`
    ${textarea({
      name: "postLogoutRedirectUris",
      label: t("apps.postLogoutRedirectUris"),
      value: values.postLogoutRedirectUris,
      error: errors["postLogoutRedirectUris"],
      hint: t("apps.postLogoutRedirectUrisHint"),
      rows: 2,
    })}
    ${field({
      name: "backchannelLogoutUri",
      label: t("apps.backchannelLogoutUri"),
      type: "url",
      autocomplete: "off",
      value: values.backchannelLogoutUri,
      error: errors["backchannelLogoutUri"],
      hint: t("apps.backchannelHint"),
      maxLength: MAX_URL_LENGTH,
      isRequired: false,
    })}
  `;
  const addresses = section({
    id: PART_IDS.addresses,
    title: t("apps.addresses"),
    icon: "ic-phosphor-link-simple",
    description: t("apps.addressesHint"),
    body: html`
      <div class="stack">
        ${textarea({
          name: "redirectUris",
          label: t("apps.redirectUris"),
          value: values.redirectUris,
          error: errors["redirectUris"],
          hint: t("apps.redirectUrisHint"),
          rows: 3,
        })}
        ${!isNew && logout}
      </div>
    `,
  });
  const permissions = section({
    id: PART_IDS.permissions,
    title: isNew ? t("apps.permissions") : t("apps.signInSection"),
    icon: "ic-phosphor-shield-check",
    body: html`
      <div class="stack">
        <div class="app-scopes">
          ${choiceList({
            name: "scope",
            legend: t("apps.scopes"),
            hint: t("apps.scopesHint"),
            type: "checkbox",
            choices: APP_SCOPES.map((scope) => ({
              value: scope,
              label: t(`apps.scopeTitle.${scope}`),
              description: scope,
              isChosen: scope === "openid" || values.scopes.includes(scope),
              lockedReason: scope === "openid" ? t("apps.openidRequired") : undefined,
            })),
          })}
        </div>
        <div class="choice-cards">
          ${toggleCard({
            name: "isFirstParty",
            label: t("apps.firstParty"),
            description: t("apps.firstPartyHint"),
            icon: "ic-phosphor-seal-check",
            isChecked: values.isFirstParty,
          })}
          ${
            values.authMethod !== "none" || isNew
              ? html`
                  <div class="app-pkce">
                    ${toggleCard({
                      name: "requirePkce",
                      label: t("apps.requirePkce"),
                      description: t("apps.requirePkceHint"),
                      icon: "ic-phosphor-lock-key",
                      isChecked: values.requirePkce,
                    })}
                  </div>
                `
              : ""
          }
        </div>
        <details
          class="app-lifetimes"
          ${
            TTL_NAMES.some((name) => errors[`ttl.${name}`] !== undefined) &&
            html`
              open
            `
          }
        >
          <summary class="app-lifetimes-summary">
            <i class="ic-phosphor-timer" aria-hidden="true"></i>
            ${t("apps.lifetimes")}
            <i class="app-lifetimes-caret ic-phosphor-caret-right" aria-hidden="true"></i>
          </summary>
          <div class="stack">${TTL_NAMES.map(ttlField)}</div>
        </details>
      </div>
    `,
  });
  const access = section({
    id: PART_IDS.access,
    title: t("apps.accessSection"),
    icon: "ic-phosphor-users-three",
    body: html`
      <div class="stack app-access">
        ${choiceList({
          name: "access",
          legend: t("apps.access"),
          type: "radio",
          choices: [
            {
              value: "all",
              label: t("apps.accessAll"),
              description: t("apps.accessAllText"),
              icon: "ic-phosphor-globe-hemisphere-west",
              isChosen: values.access === "all",
            },
            {
              value: "restricted",
              label: t("apps.accessRestricted"),
              description: t("apps.accessRestrictedText"),
              icon: "ic-phosphor-lock-simple",
              isChosen: values.access === "restricted",
            },
          ],
        })}
        <div class="app-allowed stack">
          ${
            state.roles.length > 0 &&
            choiceList({
              name: "allowedRole",
              legend: t("apps.allowedRoles"),
              type: "checkbox",
              choices: state.roles.map((role) => ({
                value: role.id,
                label: roleName(context, role),
                description: roleDescription(context, role),
                isChosen: values.allowedRoleIds.includes(role.id),
              })),
            })
          }
          ${
            seesUsers(context)
              ? textarea({
                  name: "allowedUsers",
                  label: t("apps.allowedUsers"),
                  value: values.allowedUsers,
                  error: errors["allowedUsers"],
                  hint: t("apps.allowedUsersHint", { max: MAX_ALLOWED_USERS }),
                  rows: 3,
                })
              : html`
                  <p class="text-body hint">
                    ${t("apps.allowedUsersHidden", { count: app?.allowedUserIds.length ?? 0 })}
                  </p>
                `
          }
        </div>
      </div>
    `,
  });
  return { general, addresses, permissions, access, logout };
}

/** The form that registers an app: its kind first, then everything else, sent at once. */
function newAppForm(
  context: Context,
  state: { readonly values: AppValues; readonly roles: readonly Role[]; readonly errors: FieldErrors },
): Html {
  const { t } = context;
  const parts = appSections(context, state);
  const { values, errors } = state;
  const showOptions =
    values.postLogoutRedirectUris !== "" ||
    values.backchannelLogoutUri !== "" ||
    values.isFirstParty ||
    (values.authMethod !== "none" && !values.requirePkce) ||
    values.access !== "all" ||
    TTL_NAMES.some((name) => values.ttl[name] !== "") ||
    APP_SCOPES.some(
      (scope) => scope !== "openid" && values.scopes.includes(scope) !== NEW_APP.scopes.includes(scope),
    ) ||
    Object.keys(errors).some((name) => name !== "name" && name !== "redirectUris");
  return html`
    <form class="app-form" method="post" action="/admin/apps/new" novalidate>
      ${csrfField(context)}
      <fieldset class="app-form-sections">
        <legend class="visually-hidden">${t("apps.settings")}</legend>
        ${parts.general} ${parts.addresses}
        <details
          class="app-optional"
          ${
            showOptions &&
            html`
              open
            `
          }
        >
          <summary class="app-lifetimes-summary">
            <i class="ic-phosphor-sliders-horizontal" aria-hidden="true"></i>
            <span class="app-optional-description">
              <span>${t("apps.optionalSettings")}</span>
              <span class="hint app-optional-defaults">${t("apps.registrationDefaults")}</span>
            </span>
            <i class="app-lifetimes-caret ic-phosphor-caret-right" aria-hidden="true"></i>
          </summary>
          <div class="app-optional-fields">
            ${section({
              id: "app-logout",
              title: t("apps.logoutAddresses"),
              icon: "ic-phosphor-sign-out",
              body: html`
                <div class="stack">${parts.logout}</div>
              `,
            })}
            ${parts.permissions} ${parts.access}
          </div>
        </details>
      </fieldset>
      <div class="form-actions app-form-actions">
        ${button({ label: t("apps.create"), icon: "ic-phosphor-plus", kind: "primary", type: "submit" })}
        ${button({ label: t("common.cancel"), kind: "ghost", href: "/admin/apps" })}
      </div>
    </form>
  `;
}

/** One tab's form on an app's page, with its sections and Save. */
function tabForm(
  context: Context,
  tab: FormTab,
  state: {
    readonly app: App;
    readonly values: AppValues;
    readonly roles: readonly Role[];
    readonly errors: FieldErrors;
    readonly canWrite: boolean;
  },
): Html {
  const { t } = context;
  const shown = TAB_PARTS[tab];
  const parts = appSections(context, state);
  return html`
    <form class="app-form" method="post" action="/admin/apps/${state.app.clientId}" novalidate>
      ${csrfField(context)} ${hidden("tab", tab)}
      <fieldset
        class="app-form-sections"
        ${
          !state.canWrite &&
          html`
            disabled
          `
        }
      >
        <legend class="visually-hidden">${t("apps.settings")}</legend>
        ${shown.map((part) => parts[part])}
      </fieldset>
      ${state.canWrite && saveBar(context)}
    </form>
  `;
}

/**
 * Creates a client secret for an app and shows it, the only time it is shown.
 *
 * @param context - The request.
 * @param app - The app, as it was before the secret.
 * @param isNew - Whether the app was just registered, rather than given another secret.
 * @param save - Stores the secret with its audit entry.
 * @returns The page with the secret.
 */
async function secretPage(
  context: Context,
  app: App,
  isNew: boolean,
  save: (secret: AppSecret) => Promise<void>,
): Promise<Response> {
  const { t } = context;
  const plain = generateClientSecret();
  const secret: AppSecret = {
    id: randomId(),
    hash: await hashClientSecret(plain),
    hint: plain.slice(-4),
    createdAt: context.now,
  };
  await save(secret);
  const detail = tabHref(app, isNew ? "overview" : "credentials");
  return adminPage(context, {
    title: app.name,
    heading: isNew ? t("apps.createdTitle") : t("apps.newSecretTitle"),
    description: t("apps.secretIntro", { name: app.name }),
    illustration: isNew ? success() : keyRotate(),
    section: "apps",
    back: { href: "/admin/apps", label: t("apps.title") },
    isWide: false,
    body: html`
      <div class="form-panel secret-panel" data-replace-url="${detail}">
        ${alert({
          intent: "warning",
          id: "field-secret-once",
          title: t("apps.secretOnce"),
          text: t("apps.secretOnceText"),
        })}
        ${copyField(context, { id: "field-client-id", label: t("apps.clientId"), value: app.clientId })}
        ${copyField(context, { id: "field-secret", label: t("apps.secret"), value: plain, hint: t("apps.secretHint") })}
        <div class="form-actions">${button({ label: t("apps.done"), kind: "primary", href: detail })}</div>
      </div>
    `,
  });
}

/** Whether the signed-in admin may see who has an account, and so the emails of the users an app lists. */
function seesUsers(context: Context): boolean {
  return context.permissions.has("users:read");
}

async function allowedEmails(context: Context, app: App): Promise<readonly string[]> {
  if (!seesUsers(context)) {
    return [];
  }
  const found = await Promise.all(app.allowedUserIds.map((id) => context.services.store.users.findById(id)));
  return found.flatMap((credentials) => (credentials === undefined ? [] : [credentials.user.email]));
}

/** An app's square tile: its initial on a tint picked from its client ID. */
function appTile(app: App, size?: "md"): Html {
  return html`
    <span class="app-tile">${avatar(app.clientId, app.name, size)}</span>
  `;
}

/** Where an app sends users back: the first redirect URI's host, or its scheme for a native app, and how many more. */
function redirectHost(app: App): string {
  const [first] = app.redirectUris;
  if (first === undefined) {
    return "";
  }
  let shown = first;
  try {
    const url = new URL(first);
    shown = url.host === "" ? url.protocol.replace(/:$/, "") : url.host;
  } catch {
    // A URI the provider accepted always parses; shown whole otherwise.
  }
  return app.redirectUris.length > 1 ? `${shown} +${app.redirectUris.length - 1}` : shown;
}

function kindBadge(context: Context, app: App): Html {
  return html`
    <span class="badge app-kind">
      <i class="${KIND_ICONS[app.type]}" aria-hidden="true"></i>
      ${context.t(`apps.kind.${app.type}`)}
    </span>
  `;
}

function appRow(context: Context, app: App): Html {
  const { t } = context;
  return html`
    <li class="app-row">
      ${appTile(app)}
      <div class="app-row-text">
        <a class="app-row-name" href="/admin/apps/${app.clientId}">${app.name}</a>
        <span class="app-row-host">${redirectHost(app)}</span>
      </div>
      <div class="app-row-badges">
        ${
          app.access === "restricted" &&
          html`
            <span class="badge app-flag">
              <i class="ic-phosphor-lock-simple" aria-hidden="true"></i>
              ${t("apps.restrictedBadge")}
            </span>
          `
        }
        ${
          app.isFirstParty &&
          html`
            <span class="badge app-flag">
              <i class="ic-phosphor-seal-check" aria-hidden="true"></i>
              ${t("apps.firstPartyBadge")}
            </span>
          `
        }
        ${kindBadge(context, app)} ${!app.isEnabled && statusBadge({ tone: "inactive", label: t("apps.disabled") })}
      </div>
      <i class="app-row-chevron ic-phosphor-caret-right" aria-hidden="true"></i>
    </li>
  `;
}

async function appPage(
  context: Context,
  app: App,
  state: { values?: AppValues; errors?: FieldErrors; status?: number; tab?: TabKey } = {},
): Promise<Response> {
  const { t } = context;
  const { store } = context.services;
  const canWrite = context.permissions.has("apps:write");
  const errors = state.errors ?? {};
  const requested = context.url.searchParams.get("tab");
  const tab: TabKey = state.tab ?? TABS.find((key) => key === requested) ?? "overview";
  const pageIndex = pageNumber(context);
  const [roles, consents] = await Promise.all([
    store.roles.list(),
    store.consents.listForApp(app.clientId, { limit: PAGE_SIZE, offset: (pageIndex - 1) * PAGE_SIZE }),
  ]);
  const values = state.values ?? valuesOf(app, tab === "access" ? await allowedEmails(context, app) : []);
  const consentUsers =
    tab === "consents" && seesUsers(context)
      ? await Promise.all(consents.items.map((consent) => store.users.findById(consent.userId)))
      : [];

  const secretRows = app.secrets.map((secret) =>
    settingsRow({
      icon: "ic-phosphor-key",
      tone: "neutral",
      title: html`
        <code class="code">…${secret.hint}</code>
      `,
      description: html`
        ${t("apps.secretCreated")} ${time(context, secret.createdAt)}
      `,
      end: canWrite
        ? dialogTrigger({
            dialog: `revoke-secret-${secret.id}`,
            href: `/admin/apps/${app.clientId}/secrets/${secret.id}/delete`,
            label: t("apps.revokeSecret"),
            kind: "destructive-quiet",
            size: "sm",
          })
        : undefined,
    }),
  );

  const credentials = section({
    id: "app-credentials",
    title: t("apps.credentials"),
    icon: "ic-phosphor-key",
    description: app.authMethod === "none" ? undefined : t("apps.secretsHint"),
    action:
      canWrite && app.authMethod !== "none" && app.secrets.length < MAX_SECRETS
        ? html`
            <form method="post" action="/admin/apps/${app.clientId}/secrets">
              ${csrfField(context)}
              ${button({ label: t("apps.newSecret"), icon: "ic-phosphor-plus", size: "sm", type: "submit" })}
            </form>
          `
        : undefined,
    body:
      app.authMethod === "none"
        ? alert({ intent: "info", text: t("apps.publicNote") })
        : app.secrets.length === 0
          ? alert({ intent: "warning", title: t("apps.noSecretTitle"), text: t("apps.noSecret") })
          : settingsGroup(secretRows),
  });

  const consentRows = consents.items.map(
    (consent, index) => html`
      <tr>
        <td class="app-consent-identity">
          ${
            consentUsers[index] === undefined
              ? html`
                  <code class="code">${consent.userId}</code>
                `
              : html`
                  <span class="identity">
                    ${avatar(consent.userId, consentUsers[index].user.name || consentUsers[index].user.email, "xs")}
                    <span>${consentUsers[index].user.email}</span>
                  </span>
                `
          }
        </td>
        <td class="col-optional">${consent.scopes.join(" ")}</td>
        <td class="cell-nowrap col-optional">${time(context, consent.updatedAt)}</td>
        <td class="cell-actions app-consent-action">
          ${
            canWrite &&
            dialogTrigger({
              dialog: `withdraw-consent-${index}`,
              href: `/admin/apps/${app.clientId}/consents/${consent.userId}/delete`,
              label: t("apps.revokeConsent"),
              kind: "ghost",
              size: "sm",
            })
          }
        </td>
      </tr>
    `,
  );

  const consentSection = section({
    id: "app-consents",
    title: t("apps.consents"),
    icon: "ic-phosphor-handshake",
    body: html`
      ${table(
        t("apps.consents"),
        [
          seesUsers(context) ? t("common.email") : t("apps.userId"),
          { label: t("apps.scopes"), class: "col-optional" },
          { label: t("apps.consentChanged"), class: "col-optional" },
          { label: "", class: "app-consent-action" },
        ],
        consentRows,
        t("apps.noConsents"),
      )}
      ${pager(context, consents.total)}
    `,
  });

  const rail = propertyList([
    {
      label: t("apps.status"),
      value: statusBadge({
        tone: app.isEnabled ? "active" : "inactive",
        label: app.isEnabled ? t("apps.active") : t("apps.disabled"),
      }),
    },
    { label: t("apps.kindLabel"), value: kindBadge(context, app) },
    { label: t("apps.authMethod"), value: authMethodText(context, app.authMethod), icon: "ic-phosphor-fingerprint" },
    {
      label: t("apps.access"),
      value: app.access === "restricted" ? t("apps.restrictedBadge") : t("apps.accessAllShort"),
      icon: app.access === "restricted" ? "ic-phosphor-lock-simple" : "ic-phosphor-users-three",
    },
    { label: t("apps.created"), value: time(context, app.createdAt), icon: "ic-phosphor-calendar-blank" },
  ]);

  const dialogs =
    canWrite &&
    html`
      ${dialog(context, {
        id: "delete-app",
        intent: "destructive",
        title: t("apps.deleteTitle", { name: app.name }),
        description: t("apps.deleteIntro"),
        action: `/admin/apps/${app.clientId}/delete`,
        actions: button({ label: t("apps.delete"), icon: "ic-phosphor-trash", kind: "destructive", type: "submit" }),
      })}
      ${
        app.isEnabled &&
        dialog(context, {
          id: "disable-app",
          title: t("apps.disableTitle", { name: app.name }),
          description: t("apps.disableText"),
          action: `/admin/apps/${app.clientId}/status`,
          body: html`
            <input type="hidden" name="enabled" value="0" />
          `,
          actions: button({ label: t("apps.disable"), icon: "ic-phosphor-power", kind: "destructive", type: "submit" }),
        })
      }
      ${
        tab === "credentials" &&
        app.secrets.map((secret) =>
          dialog(context, {
            id: `revoke-secret-${secret.id}`,
            intent: "destructive",
            title: t("apps.revokeTitle", { hint: secret.hint }),
            description: t("apps.revokeText"),
            action: `/admin/apps/${app.clientId}/secrets/${secret.id}/delete`,
            actions: button({ label: t("apps.revokeSecret"), kind: "destructive", type: "submit" }),
          }),
        )
      }
      ${
        tab === "consents" &&
        consents.items.map((consent, index) =>
          dialog(context, {
            id: `withdraw-consent-${index}`,
            intent: "destructive",
            title: t("apps.withdrawTitle"),
            description: t("apps.withdrawText"),
            action: `/admin/apps/${app.clientId}/consents/${consent.userId}/delete`,
            actions: button({ label: t("apps.revokeConsent"), kind: "destructive", type: "submit" }),
          }),
        )
      }
    `;

  const actions = html`
    ${menu(context, {
      id: "app-actions",
      label: t("common.moreActions"),
      items: [
        ...(context.permissions.has("audit:read")
          ? [
              {
                kind: "link" as const,
                href: `/admin/audit?subject=${app.clientId}`,
                label: t("apps.viewAudit"),
                icon: "ic-phosphor-clock-counter-clockwise",
              },
            ]
          : []),
        ...(canWrite
          ? [
              ...(context.permissions.has("audit:read") ? [{ kind: "separator" as const }] : []),
              app.isEnabled
                ? {
                    kind: "dialog" as const,
                    dialog: "disable-app",
                    href: `/admin/apps/${app.clientId}/status`,
                    label: t("apps.disable"),
                    icon: "ic-phosphor-power",
                  }
                : {
                    kind: "post" as const,
                    action: `/admin/apps/${app.clientId}/status`,
                    label: t("apps.enable"),
                    icon: "ic-phosphor-play",
                    fields: { enabled: "1" },
                  },
              {
                kind: "dialog" as const,
                dialog: "delete-app",
                href: `/admin/apps/${app.clientId}/delete`,
                label: t("apps.delete"),
                icon: "ic-phosphor-trash",
                isDestructive: true,
              },
            ]
          : []),
      ],
    })}
  `;

  const main =
    tab === "credentials"
      ? credentials
      : tab === "consents"
        ? consentSection
        : tabForm(context, tab, { app, values, roles, errors, canWrite });

  return adminPage(context, {
    title: app.name,
    description: t(`apps.kind.${app.type}`),
    lead: appTile(app, "md"),
    badge: !app.isEnabled ? statusBadge({ tone: "inactive", label: t("apps.disabled") }) : undefined,
    section: "apps",
    back: { href: "/admin/apps", label: t("apps.title") },
    status: state.status,
    alert: Object.keys(errors).length > 0 ? t("common.problems") : undefined,
    actions: canWrite || context.permissions.has("audit:read") ? actions : undefined,
    tabs: html`
      <div class="app-detail-tabs">
        ${tabs({
          label: t("apps.tabsLabel"),
          items: TABS.map((key) => ({
            href: tabHref(app, key),
            label: t(`apps.tab.${TAB_NAMES[key]}`),
            icon: TAB_ICONS[key],
            count: key === "consents" && consents.total > 0 ? consents.total : undefined,
            isCurrent: key === tab,
          })),
        })}
      </div>
    `,
    body: html`
      ${doneToast(context, {
        appSaved:
          tab === "sign-in" ? t("settings.saved.signIn") : tab === "access" ? t("apps.accessSaved") : t("apps.saved"),
      })}
      <div class="detail app-detail${tab === "overview" ? " app-detail-overview" : ""}">
        <div class="detail-main">${main}</div>
        <aside class="detail-rail">${rail}</aside>
      </div>
      ${dialogs}
    `,
  });
}

/** The confirmation page used when the dialog cannot open. */
function confirmPage(
  context: Context,
  app: App,
  options: {
    readonly title: string;
    readonly text: string;
    readonly action: string;
    readonly fields?: Html;
    readonly submit: Html;
    readonly tab?: TabKey;
  },
): Response {
  const { t } = context;
  const back = tabHref(app, options.tab ?? "overview");
  return adminPage(context, {
    title: options.title,
    section: "apps",
    back: { href: back, label: app.name },
    isWide: false,
    body: html`
      <form class="form-panel confirm-panel" method="post" action="${options.action}">
        ${csrfField(context)} ${options.fields}
        <p class="text-body">${options.text}</p>
        <div class="form-actions">
          ${options.submit} ${button({ label: t("common.cancel"), kind: "ghost", href: back })}
        </div>
      </form>
    `,
  });
}

function withApp(handle: (context: Context, app: App) => Promise<Response>) {
  return async (context: Context): Promise<Response> => {
    const app = await context.services.store.apps.find(context.params["clientId"] ?? "");
    return app === undefined ? notFound(context) : handle(context, app);
  };
}

/** `/admin/apps`: register apps, and change their settings, secrets and access. */
export const appRoutes: readonly AppRoute[] = [
  {
    method: "GET",
    path: "/admin/apps",
    access: { permission: "apps:read" },
    recent: true,
    async handle(context) {
      const { t } = context;
      const apps = await context.services.store.apps.list();
      const canWrite = context.permissions.has("apps:write");
      const add = button({ label: t("apps.new"), icon: "ic-phosphor-plus", kind: "primary", href: "/admin/apps/new" });
      return adminPage(context, {
        title: t("apps.title"),
        description: t("apps.summary"),
        section: "apps",
        count: apps.length > 0 ? apps.length : undefined,
        actions: canWrite && apps.length > 0 ? add : undefined,
        body:
          apps.length === 0
            ? emptyState({
                illustration: emptyApps(),
                title: t("apps.none"),
                text: t("apps.noneText"),
                action: canWrite ? add : undefined,
              })
            : html`
                <ul class="app-list" aria-label="${t("apps.title")}">
                  ${apps.map((app) => appRow(context, app))}
                </ul>
              `,
      });
    },
  },
  {
    method: "GET",
    path: "/admin/apps/new",
    access: { permission: "apps:write" },
    recent: true,
    async handle(context) {
      const roles = await context.services.store.roles.list();
      return adminPage(context, {
        title: context.t("apps.newTitle"),
        section: "apps",
        back: { href: "/admin/apps", label: context.t("apps.title") },
        isWide: false,
        body: newAppForm(context, { values: NEW_APP, roles, errors: {} }),
      });
    },
  },
  {
    method: "POST",
    path: "/admin/apps/new",
    access: { permission: "apps:write" },
    recent: true,
    async handle(context) {
      const { t } = context;
      const { store } = context.services;
      const authMethod = APP_AUTH_METHODS.find((method) => method === context.form.get("authMethod"));
      if (authMethod === undefined) {
        return forbidden(context);
      }
      const roles = await store.roles.list();
      const values = postedValues(context, { ...NEW_APP, authMethod });
      const errors: Record<string, string> = {};
      const general = checkName(context, values.name, errors);
      const [signIn, access] = await Promise.all([
        checkSignIn(context, values, errors),
        checkAccess(context, values, { roles, keptUserIds: [], errors }),
      ]);
      if (Object.keys(errors).length > 0) {
        return adminPage(context, {
          title: t("apps.newTitle"),
          section: "apps",
          back: { href: "/admin/apps", label: t("apps.title") },
          isWide: false,
          status: 400,
          alert: t("common.problems"),
          body: newAppForm(context, { values, roles, errors }),
        });
      }
      const app: App = {
        ...general,
        ...signIn,
        ...access,
        authMethod,
        clientId: randomId(),
        type: authMethod === "none" ? "public" : "confidential",
        isEnabled: true,
        secrets: [],
        createdAt: context.now,
        updatedAt: context.now,
      };
      const audit = auditBy(context, "app.created", { type: "app", id: app.clientId }, { authMethod });
      if (app.type === "public") {
        await store.apps.create(app, audit);
        return redirect(`/admin/apps/${app.clientId}?done=created`);
      }
      // A confidential app is stored with its first secret, in the one entry that records its creation.
      return secretPage(context, app, true, (secret) => store.apps.create({ ...app, secrets: [secret] }, audit));
    },
  },
  {
    method: "GET",
    path: "/admin/apps/:clientId",
    access: { permission: "apps:read" },
    recent: true,
    handle: withApp((context, app) => appPage(context, app)),
  },
  {
    method: "POST",
    path: "/admin/apps/:clientId",
    access: { permission: "apps:write" },
    recent: true,
    handle: withApp(async (context, app) => {
      const { store } = context.services;
      const posted = FORM_TABS.find((key) => key === context.form.get("tab")) ?? "overview";
      const values = postedValues(context, valuesOf(app, []), posted);
      const errors: Record<string, string> = {};
      const patch: Partial<AppFields> =
        posted === "overview"
          ? checkName(context, values.name, errors)
          : posted === "sign-in"
            ? await checkSignIn(context, values, errors)
            : await checkAccess(context, values, {
                roles: await store.roles.list(),
                keptUserIds: app.allowedUserIds,
                errors,
              });
      if (Object.keys(errors).length > 0) {
        return appPage(context, app, { values, errors, status: 400, tab: posted });
      }
      const changed = (Object.keys(patch) as (keyof AppFields)[]).filter(
        (key) => JSON.stringify(app[key]) !== JSON.stringify(patch[key]),
      );
      await store.apps.update(
        app.clientId,
        patch,
        context.now,
        auditBy(context, "app.updated", { type: "app", id: app.clientId }, { fields: changed }),
      );
      // Back to the section that changed, so the page does not open at its top.
      const firstChanged = changed[0];
      const anchor = PART_IDS[firstChanged === undefined ? (TAB_PARTS[posted][0] ?? "general") : partOf(firstChanged)];
      const query = posted === "overview" ? "?" : `?tab=${posted}&`;
      return redirect(`/admin/apps/${app.clientId}${query}done=appSaved#${anchor}`);
    }),
  },
  {
    // What the Disable item of the app's menu leads to without the script, which opens a dialog instead.
    method: "GET",
    path: "/admin/apps/:clientId/status",
    access: { permission: "apps:write" },
    recent: true,
    handle: withApp(async (context, app) => {
      const { t } = context;
      return app.isEnabled
        ? confirmPage(context, app, {
            title: t("apps.disableTitle", { name: app.name }),
            text: t("apps.disableText"),
            action: `/admin/apps/${app.clientId}/status`,
            fields: html`
              <input type="hidden" name="enabled" value="0" />
            `,
            submit: button({
              label: t("apps.disable"),
              icon: "ic-phosphor-power",
              kind: "destructive",
              type: "submit",
            }),
          })
        : redirect(`/admin/apps/${app.clientId}`);
    }),
  },
  {
    method: "POST",
    path: "/admin/apps/:clientId/status",
    access: { permission: "apps:write" },
    recent: true,
    handle: withApp(async (context, app) => {
      const isEnabled = context.form.get("enabled") === "1";
      // Disabling also revokes every token the app holds.
      await context.services.store.apps.update(
        app.clientId,
        { isEnabled },
        context.now,
        auditBy(context, isEnabled ? "app.enabled" : "app.disabled", { type: "app", id: app.clientId }),
      );
      return redirect(`/admin/apps/${app.clientId}?done=${isEnabled ? "enabled" : "disabled"}`);
    }),
  },
  {
    method: "POST",
    path: "/admin/apps/:clientId/secrets",
    access: { permission: "apps:write" },
    recent: true,
    handle: withApp(async (context, app) => {
      if (app.authMethod === "none" || app.secrets.length >= MAX_SECRETS) {
        return forbidden(context);
      }
      return secretPage(context, app, false, (secret) =>
        context.services.store.apps.addSecret(
          app.clientId,
          secret,
          auditBy(context, "app.secret_created", { type: "app", id: app.clientId }, { secretId: secret.id }),
        ),
      );
    }),
  },
  {
    method: "GET",
    path: "/admin/apps/:clientId/secrets/:secretId/delete",
    access: { permission: "apps:write" },
    recent: true,
    handle: withApp(async (context, app) => {
      const { t } = context;
      const secret = app.secrets.find((candidate) => candidate.id === context.params["secretId"]);
      if (secret === undefined) {
        return notFound(context);
      }
      return confirmPage(context, app, {
        title: t("apps.revokeTitle", { hint: secret.hint }),
        text: t("apps.revokeText"),
        action: `/admin/apps/${app.clientId}/secrets/${secret.id}/delete`,
        submit: button({ label: t("apps.revokeSecret"), kind: "destructive", type: "submit" }),
        tab: "credentials",
      });
    }),
  },
  {
    method: "POST",
    path: "/admin/apps/:clientId/secrets/:secretId/delete",
    access: { permission: "apps:write" },
    recent: true,
    handle: withApp(async (context, app) => {
      const secret = app.secrets.find((candidate) => candidate.id === context.params["secretId"]);
      if (secret === undefined) {
        return notFound(context);
      }
      await context.services.store.apps.removeSecret(
        app.clientId,
        secret.id,
        auditBy(context, "app.secret_deleted", { type: "app", id: app.clientId }, { secretId: secret.id }),
      );
      return redirect(`/admin/apps/${app.clientId}?tab=credentials&done=secretRevoked#app-credentials`);
    }),
  },
  {
    method: "GET",
    path: "/admin/apps/:clientId/consents/:userId/delete",
    access: { permission: "apps:write" },
    recent: true,
    handle: withApp(async (context, app) => {
      const { t } = context;
      const userId = context.params["userId"] ?? "";
      if ((await context.services.store.consents.find(userId, app.clientId)) === undefined) {
        return notFound(context);
      }
      return confirmPage(context, app, {
        title: t("apps.withdrawTitle"),
        text: t("apps.withdrawText"),
        action: `/admin/apps/${app.clientId}/consents/${userId}/delete`,
        submit: button({ label: t("apps.revokeConsent"), kind: "destructive", type: "submit" }),
        tab: "consents",
      });
    }),
  },
  {
    method: "POST",
    path: "/admin/apps/:clientId/consents/:userId/delete",
    access: { permission: "apps:write" },
    recent: true,
    handle: withApp(async (context, app) => {
      const userId = context.params["userId"] ?? "";
      const { store } = context.services;
      if ((await store.consents.find(userId, app.clientId)) === undefined) {
        return notFound(context);
      }
      // Withdrawing the consent also revokes the app's tokens for the user, who is asked again at their next sign-in.
      await store.consents.revoke(
        userId,
        app.clientId,
        auditBy(context, "consent.revoked", { type: "user", id: userId }, { clientId: app.clientId }),
      );
      return redirect(`/admin/apps/${app.clientId}?tab=consents&done=consentRevoked#app-consents`);
    }),
  },
  {
    method: "GET",
    path: "/admin/apps/:clientId/delete",
    access: { permission: "apps:write" },
    recent: true,
    handle: withApp(async (context, app) => {
      const { t } = context;
      return confirmPage(context, app, {
        title: t("apps.deleteTitle", { name: app.name }),
        text: t("apps.deleteIntro"),
        action: `/admin/apps/${app.clientId}/delete`,
        submit: button({ label: t("apps.delete"), icon: "ic-phosphor-trash", kind: "destructive", type: "submit" }),
      });
    }),
  },
  {
    method: "POST",
    path: "/admin/apps/:clientId/delete",
    access: { permission: "apps:write" },
    recent: true,
    handle: withApp(async (context, app) => {
      await context.services.store.apps.delete(
        app.clientId,
        auditBy(context, "app.deleted", { type: "app", id: app.clientId }),
      );
      return redirect("/admin/apps?done=deleted");
    }),
  },
];
