import { generateClientSecret, hashClientSecret } from "@codenhub/oidc/provider";
import { randomId, type App, type AppAuthMethod, type AppSecret, type Role } from "@symbolon/core";

import { APP_AUTH_METHODS, APP_SCOPES, REFRESH_TOKEN_MAX_SECONDS } from "../oidc/provider";
import { checkbox, checkboxes, copyButton, csrfField, field, select, textarea, type FieldErrors } from "../pages/forms";
import { group, row } from "../pages/layout";
import { MAX_EMAIL_LENGTH } from "../pages/setup";
import type { AppRoute, Context } from "../web/context";
import { html, type Html } from "../web/html";
import { redirect } from "../web/responses";
import { adminPage, auditBy, forbidden, notFound, PAGE_SIZE, pageNumber, pager, table, time } from "./layout";
import { roleName } from "./roles";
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

// Every field is bounded before it is read, so an oversized form costs no more than a full one.
function postedValues(context: Context, authMethod: AppAuthMethod): AppValues {
  const { form } = context;
  const text = (name: string, max: number): string => (form.get(name) ?? "").slice(0, max);
  const access = form.get("access") === "restricted" ? "restricted" : "all";
  return {
    name: text("name", MAX_APP_NAME_LENGTH * 2),
    authMethod,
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
    requirePkce: authMethod === "none" || form.get("requirePkce") === "1",
    access,
    allowedRoleIds: form.getAll("allowedRole").slice(0, 1000),
    allowedUsers: text("allowedUsers", (MAX_EMAIL_LENGTH + 2) * MAX_ALLOWED_USERS),
  };
}

/**
 * Checks the app form, resolving the emails of restricted access to users.
 *
 * @returns The fields, or the error of each field that is wrong.
 */
async function checkValues(
  context: Context,
  values: AppValues,
  roles: readonly Role[],
  keptUserIds: readonly string[],
): Promise<{ ok: true; fields: AppFields } | { ok: false; errors: FieldErrors }> {
  const { t } = context;
  const errors: Record<string, string> = {};
  const name = values.name.trim();
  if (name === "") {
    errors["name"] = t("field.required");
  } else if (name.length > MAX_APP_NAME_LENGTH) {
    errors["name"] = t("field.tooLong");
  }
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
  const allowedRoleIds = roles.filter((role) => values.allowedRoleIds.includes(role.id)).map((role) => role.id);
  const emails = [...new Set(lines(values.allowedUsers).map((line) => line.toLowerCase()))];
  // Without access to users, the field is not shown and the users already listed stay: looking an email up would
  // tell whether it has an account.
  const allowedUserIds: string[] = seesUsers(context) ? [] : [...keptUserIds];
  if (values.access === "restricted" && seesUsers(context)) {
    if (emails.length > MAX_ALLOWED_USERS) {
      errors["allowedUsers"] = t("apps.tooManyUsers", { max: MAX_ALLOWED_USERS });
    } else {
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
      allowedUserIds.push(...found.flatMap((credentials) => (credentials === undefined ? [] : [credentials.user.id])));
    }
  }
  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    fields: {
      name,
      redirectUris,
      postLogoutRedirectUris,
      // `openid` makes it a sign-in; the order is fixed, so a form sent twice stores the same list.
      scopes: APP_SCOPES.filter((scope) => scope === "openid" || values.scopes.includes(scope)),
      backchannelLogoutUri: backchannel === "" ? undefined : backchannel,
      ttl,
      isFirstParty: values.isFirstParty,
      requirePkce: values.authMethod === "none" || values.requirePkce,
      access: values.access,
      // A role or user left listed while access is open to all would quietly apply if it were restricted later.
      allowedRoleIds: values.access === "restricted" ? allowedRoleIds : [],
      allowedUserIds: values.access === "restricted" ? allowedUserIds : [],
    },
  };
}

function appForm(
  context: Context,
  state: {
    readonly app?: App | undefined;
    readonly values: AppValues;
    readonly roles: readonly Role[];
    readonly errors: FieldErrors;
    readonly canWrite: boolean;
  },
): Html {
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
  return html`
    <form
      class="form-panel"
      method="post"
      action="${isNew ? "/admin/apps/new" : `/admin/apps/${app.clientId}`}"
      novalidate
    >
      ${csrfField(context)}
      <fieldset
        class="stack"
        ${
          !state.canWrite &&
          html`
            disabled
          `
        }
      >
        <legend class="visually-hidden">${t("apps.settings")}</legend>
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
        ${
          isNew &&
          select({
            name: "authMethod",
            label: t("apps.authMethod"),
            hint: t("apps.authMethodHint"),
            choices: APP_AUTH_METHODS.map((method) => ({
              value: method,
              label: t(`apps.auth.${method}`),
              isChosen: method === values.authMethod,
            })),
          })
        }
        ${textarea({
          name: "redirectUris",
          label: t("apps.redirectUris"),
          value: values.redirectUris,
          error: errors["redirectUris"],
          hint: t("apps.redirectUrisHint"),
          rows: 3,
        })}
        ${textarea({
          name: "postLogoutRedirectUris",
          label: t("apps.postLogoutRedirectUris"),
          value: values.postLogoutRedirectUris,
          error: errors["postLogoutRedirectUris"],
          hint: t("apps.postLogoutRedirectUrisHint"),
          rows: 2,
        })}
        ${checkboxes({
          name: "scope",
          legend: t("apps.scopes"),
          hint: t("apps.scopesHint"),
          choices: APP_SCOPES.map((scope) => ({
            value: scope,
            label: scope,
            hint: t(`scope.${scope}`),
            isChosen: scope === "openid" || values.scopes.includes(scope),
            isDisabled: scope === "openid",
          })),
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
        ${checkbox({
          name: "isFirstParty",
          label: t("apps.firstParty"),
          hint: t("apps.firstPartyHint"),
          isChecked: values.isFirstParty,
        })}
        ${
          values.authMethod !== "none" &&
          checkbox({
            name: "requirePkce",
            label: t("apps.requirePkce"),
            hint: t("apps.requirePkceHint"),
            isChecked: values.requirePkce,
          })
        }
        <details class="stack">
          <summary class="text-label">${t("apps.lifetimes")}</summary>
          ${TTL_NAMES.map(ttlField)}
        </details>
        ${select({
          name: "access",
          label: t("apps.access"),
          hint: t("apps.accessHint"),
          choices: [
            { value: "all", label: t("apps.accessAll"), isChosen: values.access === "all" },
            { value: "restricted", label: t("apps.accessRestricted"), isChosen: values.access === "restricted" },
          ],
        })}
        ${
          state.roles.length > 0 &&
          checkboxes({
            name: "allowedRole",
            legend: t("apps.allowedRoles"),
            choices: state.roles.map((role) => ({
              value: role.id,
              label: roleName(context, role),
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
                  ${t("apps.allowedUsersHidden", { count: state.app?.allowedUserIds.length ?? 0 })}
                </p>
              `
        }
      </fieldset>
      ${
        state.canWrite &&
        html`
          <div class="form-actions">
            <button class="btn primary" type="submit">${isNew ? t("apps.create") : t("common.save")}</button>
            <a class="btn secondary ghost" href="/admin/apps">${t("common.cancel")}</a>
          </div>
        `
      }
    </form>
  `;
}

/**
 * Creates a client secret for an app and shows it, the only time it is shown.
 *
 * @param context - The request.
 * @param app - The app, as it was before the secret.
 * @param title - The page's title.
 * @param save - Stores the secret with its audit entry.
 * @returns The page with the secret.
 */
async function secretPage(
  context: Context,
  app: App,
  title: string,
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
  return adminPage(context, {
    title,
    section: "apps",
    back: { href: `/admin/apps/${app.clientId}`, label: app.name },
    isWide: false,
    body: html`
      <div class="form-panel">
        <p class="text-body">${t("apps.secretIntro", { name: app.name })}</p>
        <div class="field">
          <label class="label" for="field-client-id">${t("apps.clientId")}</label>
          <div class="copy-field">
            <input
              class="ipt mono"
              id="field-client-id"
              type="text"
              value="${app.clientId}"
              readonly
              autocomplete="off"
              spellcheck="false"
            />
            ${copyButton(context, app.clientId)}
          </div>
        </div>
        <div class="field">
          <label class="label" for="field-secret">${t("apps.secret")}</label>
          <div class="copy-field">
            <input
              class="ipt mono"
              id="field-secret"
              type="text"
              value="${plain}"
              readonly
              autocomplete="off"
              spellcheck="false"
              aria-describedby="field-secret-once"
            />
            ${copyButton(context, plain)}
          </div>
        </div>
        <p class="alert warning" id="field-secret-once">
          <i class="ic-phosphor-warning" aria-hidden="true"></i>
          <span>${t("apps.secretOnce")}</span>
        </p>
        <div class="form-actions">
          <a class="btn secondary" href="/admin/apps/${app.clientId}">${t("apps.back")}</a>
        </div>
      </div>
    `,
  });
}

function enabledBadge(context: Context, app: App): Html {
  return app.isEnabled
    ? html`
        <span class="badge success">${context.t("apps.enabled")}</span>
      `
    : html`
        <span class="badge destructive">${context.t("apps.disabled")}</span>
      `;
}

// What sets an app apart in the listing: whether it is off, skips consent, or lets in only some users.
function appBadges(context: Context, app: App): Html {
  const { t } = context;
  return html`
    ${
      !app.isEnabled &&
      html`
        <span class="badge destructive">${t("apps.disabled")}</span>
      `
    }
    ${
      app.isFirstParty &&
      html`
        <span class="badge">${t("apps.firstPartyBadge")}</span>
      `
    }
    ${
      app.access === "restricted" &&
      html`
        <span class="badge">${t("apps.restrictedBadge")}</span>
      `
    }
  `;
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

async function appPage(
  context: Context,
  app: App,
  state: { values?: AppValues; errors?: FieldErrors; status?: number } = {},
): Promise<Response> {
  const { t } = context;
  const { store } = context.services;
  const canWrite = context.permissions.has("apps:write");
  const errors = state.errors ?? {};
  const pageIndex = pageNumber(context);
  const [roles, consents] = await Promise.all([
    store.roles.list(),
    store.consents.listForApp(app.clientId, { limit: PAGE_SIZE, offset: (pageIndex - 1) * PAGE_SIZE }),
  ]);
  const values = state.values ?? valuesOf(app, await allowedEmails(context, app));
  const consentUsers = seesUsers(context)
    ? await Promise.all(consents.items.map((consent) => store.users.findById(consent.userId)))
    : [];

  const facts = html`
    <dl class="rows">
      <div class="row">
        <dt class="row-title">${t("apps.clientId")}</dt>
        <dd class="copy-value">
          <code class="code">${app.clientId}</code>
          ${copyButton(context, app.clientId)}
        </dd>
      </div>
      <div class="row">
        <dt class="row-title">${t("users.statusLabel")}</dt>
        <dd>${enabledBadge(context, app)}</dd>
      </div>
      <div class="row">
        <dt class="row-title">${t("apps.authMethod")}</dt>
        <dd>${t(`apps.auth.${app.authMethod}`)}</dd>
      </div>
      <div class="row">
        <dt class="row-title">${t("users.created")}</dt>
        <dd>${time(context, app.createdAt)}</dd>
      </div>
    </dl>
  `;

  const secrets =
    app.authMethod !== "none" &&
    group(
      "app-secrets",
      t("apps.secrets"),
      html`
        ${
          app.secrets.length === 0
            ? html`
                <p class="alert warning">
                  <i class="ic-phosphor-warning" aria-hidden="true"></i>
                  ${t("apps.noSecret")}
                </p>
              `
            : html`
                <div class="rows">
                  ${app.secrets.map((secret) =>
                    row(
                      html`
                        <code class="code">…${secret.hint}</code>
                      `,
                      time(context, secret.createdAt),
                      canWrite &&
                        html`
                          <form method="post" action="/admin/apps/${app.clientId}/secrets/${secret.id}/delete">
                            ${csrfField(context)}
                            <button class="btn destructive ghost edged sm" type="submit">
                              ${t("apps.revokeSecret")}
                            </button>
                          </form>
                        `,
                    ),
                  )}
                </div>
              `
        }
        <p class="text-body hint">${t("apps.secretsHint")}</p>
      `,
      canWrite &&
        app.secrets.length < MAX_SECRETS &&
        html`
          <form method="post" action="/admin/apps/${app.clientId}/secrets">
            ${csrfField(context)}
            <button class="btn secondary sm" type="submit">
              <i class="ic-phosphor-plus" aria-hidden="true"></i>
              ${t("apps.newSecret")}
            </button>
          </form>
        `,
    );

  const availability =
    canWrite &&
    group(
      "app-availability",
      t("apps.availability"),
      html`
        <div class="rows">
          <div class="row">
            <p class="row-text hint">${t("apps.availabilityHint")}</p>
            <div class="row-end">
              <form method="post" action="/admin/apps/${app.clientId}/status">
                ${csrfField(context)}
                ${
                  app.isEnabled
                    ? html`
                        <input type="hidden" name="enabled" value="0" />
                        <button class="btn destructive ghost edged" type="submit">${t("apps.disable")}</button>
                      `
                    : html`
                        <input type="hidden" name="enabled" value="1" />
                        <button class="btn secondary" type="submit">${t("apps.enable")}</button>
                      `
                }
              </form>
              <a class="btn destructive ghost" href="/admin/apps/${app.clientId}/delete">${t("apps.delete")}</a>
            </div>
          </div>
        </div>
      `,
    );

  const consentRows = consents.items.map(
    (consent, index) => html`
      <tr>
        <td>
          ${
            consentUsers[index] === undefined
              ? html`
                  <code class="code">${consent.userId}</code>
                `
              : consentUsers[index].user.email
          }
        </td>
        <td class="col-optional">${consent.scopes.join(" ")}</td>
        <td class="cell-nowrap col-optional">${time(context, consent.updatedAt)}</td>
        <td class="cell-actions">
          ${
            canWrite &&
            html`
              <form method="post" action="/admin/apps/${app.clientId}/consents/${consent.userId}/delete">
                ${csrfField(context)}
                <button class="btn destructive ghost sm" type="submit">${t("apps.revokeConsent")}</button>
              </form>
            `
          }
        </td>
      </tr>
    `,
  );

  return adminPage(context, {
    title: app.name,
    section: "apps",
    back: { href: "/admin/apps", label: t("apps.title") },
    isWide: false,
    status: state.status,
    alert: Object.keys(errors).length > 0 ? t("common.problems") : undefined,
    body: html`
      ${facts} ${secrets}
      ${group("app-settings", t("apps.settings"), appForm(context, { app, values, roles, errors, canWrite }))}
      ${availability}
      ${group(
        "app-consents",
        t("apps.consents"),
        html`
          ${table(
            t("apps.consents"),
            [
              seesUsers(context) ? t("common.email") : t("apps.userId"),
              { label: t("apps.scopes"), class: "col-optional" },
              { label: t("apps.consentChanged"), class: "col-optional" },
              "",
            ],
            consentRows,
            t("apps.noConsents"),
          )}
          ${pager(context, consents.total)}
        `,
      )}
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
      const rows = apps.map(
        (app) => html`
          <tr>
            <td class="cell-grow">
              <div class="cell-main">
                <span class="cell-title app-title">
                  <a class="row-link stretched" href="/admin/apps/${app.clientId}">${app.name}</a>
                  ${appBadges(context, app)}
                </span>
                <span class="hint"><code class="code" title="${app.clientId}">${app.clientId}</code></span>
              </div>
            </td>
            <td class="cell-nowrap">${t(`apps.authShort.${app.authMethod}`)}</td>
          </tr>
        `,
      );
      return adminPage(context, {
        title: t("apps.title"),
        description: t("apps.summary"),
        section: "apps",
        actions: context.permissions.has("apps:write")
          ? html`
              <a class="btn primary" href="/admin/apps/new">
                <i class="ic-phosphor-plus" aria-hidden="true"></i>
                ${t("apps.new")}
              </a>
            `
          : undefined,
        body: table(t("apps.title"), [t("common.name"), t("apps.authMethod")], rows, t("apps.none")),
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
        body: appForm(context, { values: NEW_APP, roles, errors: {}, canWrite: true }),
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
      const values = postedValues(context, authMethod);
      const checked = await checkValues(context, values, roles, []);
      if (!checked.ok) {
        return adminPage(context, {
          title: t("apps.newTitle"),
          section: "apps",
          back: { href: "/admin/apps", label: t("apps.title") },
          isWide: false,
          status: 400,
          alert: t("common.problems"),
          body: appForm(context, { values, roles, errors: checked.errors, canWrite: true }),
        });
      }
      const app: App = {
        ...checked.fields,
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
      return secretPage(context, app, t("apps.createdTitle"), (secret) =>
        store.apps.create({ ...app, secrets: [secret] }, audit),
      );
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
      const values = postedValues(context, app.authMethod);
      const checked = await checkValues(context, values, await store.roles.list(), app.allowedUserIds);
      if (!checked.ok) {
        return appPage(context, app, { values, errors: checked.errors, status: 400 });
      }
      const patch = checked.fields;
      await store.apps.update(
        app.clientId,
        patch,
        context.now,
        auditBy(
          context,
          "app.updated",
          { type: "app", id: app.clientId },
          {
            fields: Object.keys(patch).filter(
              (key) =>
                JSON.stringify(app[key as keyof typeof patch]) !== JSON.stringify(patch[key as keyof typeof patch]),
            ),
          },
        ),
      );
      return redirect(`/admin/apps/${app.clientId}?done=saved`);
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
      return secretPage(context, app, context.t("apps.newSecretTitle"), (secret) =>
        context.services.store.apps.addSecret(
          app.clientId,
          secret,
          auditBy(context, "app.secret_created", { type: "app", id: app.clientId }, { secretId: secret.id }),
        ),
      );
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
      return redirect(`/admin/apps/${app.clientId}?done=secretRevoked`);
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
      return redirect(`/admin/apps/${app.clientId}?done=consentRevoked`);
    }),
  },
  {
    method: "GET",
    path: "/admin/apps/:clientId/delete",
    access: { permission: "apps:write" },
    recent: true,
    handle: withApp(async (context, app) => {
      const { t } = context;
      return adminPage(context, {
        title: t("apps.deleteTitle", { name: app.name }),
        section: "apps",
        back: { href: `/admin/apps/${app.clientId}`, label: app.name },
        isWide: false,
        body: html`
          <p class="text-body">${t("apps.deleteIntro")}</p>
          <form class="form-actions" method="post" action="/admin/apps/${app.clientId}/delete">
            ${csrfField(context)}
            <button class="btn destructive" type="submit">${t("apps.delete")}</button>
            <a class="btn secondary ghost" href="/admin/apps/${app.clientId}">${t("common.cancel")}</a>
          </form>
        `,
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
