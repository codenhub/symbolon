import { object, searchParams, string } from "@codenhub/validation";
import { isPermission, permissionsOf, PERMISSIONS, randomId, type Permission, type Role } from "@symbolon/core";

import { csrfField, field, fieldErrors, textarea, type FieldErrors } from "../pages/forms";
import { emptyRoles } from "../pages/illustrations";
import {
  button,
  dialog,
  emptyRow,
  emptyState,
  hint,
  menu,
  recordDetails,
  section,
  settingsGroup,
  settingsRow,
  tile,
  type Tone,
} from "../pages/ui";
import type { AppRoute, Context } from "../web/context";
import { html, type Html } from "../web/html";
import { redirect } from "../web/responses";
import { isWithin, mayGrant, mayTakeRoles } from "./guard";
import { actorRoles, adminPage, auditBy, avatar, forbidden, notFound, storeError, table, time } from "./layout";

/** The longest role name: it is shown in lists and sent to apps in the `roles` claim. */
export const MAX_ROLE_NAME_LENGTH = 50;
const MAX_DESCRIPTION_LENGTH = 200;

/** How many of a role's members its page lists before linking to the rest. */
const MEMBERS_SHOWN = 6;

const roleForm = searchParams(
  object({
    name: string({ trim: true, min: 1, max: MAX_ROLE_NAME_LENGTH }),
    description: string({ trim: true, max: MAX_DESCRIPTION_LENGTH }),
  }),
);

interface RoleValues {
  readonly name?: string | undefined;
  readonly description?: string | undefined;
  readonly permissions?: readonly string[] | undefined;
}

// The permissions a form posted, among those that exist.
function postedPermissions(context: Context): readonly Permission[] {
  const posted = new Set(context.form.getAll("permission"));
  return PERMISSIONS.filter((permission) => posted.has(permission));
}

function postedValues(context: Context): RoleValues {
  return {
    name: context.form.get("name")?.slice(0, MAX_ROLE_NAME_LENGTH),
    description: context.form.get("description")?.slice(0, MAX_DESCRIPTION_LENGTH),
    permissions: postedPermissions(context),
  };
}

/**
 * A role's name as the dashboard shows it: a built-in role's in the page's language, such as "Owner" for `owner`,
 * and a custom role's as its admins wrote it. Apps see the stored name either way.
 *
 * @param context - The request, for its language.
 * @param role - The role.
 * @returns The name.
 */
export function roleName(context: Context, role: Role): string {
  return role.isBuiltin && (role.id === "owner" || role.id === "admin")
    ? context.t(`roles.builtinNames.${role.id}`)
    : role.name;
}

/**
 * What a role is for: its description, or for a built-in role without one, what it grants, in the page's language.
 *
 * @param context - The request, for its language.
 * @param role - The role.
 * @returns The sentence, or `undefined` for a custom role with no description.
 */
export function roleDescription(context: Context, role: Role): string | undefined {
  if (role.description !== "") {
    return role.description;
  }
  return role.isBuiltin && (role.id === "owner" || role.id === "admin")
    ? context.t(`roles.builtinDescriptions.${role.id}`)
    : undefined;
}

/**
 * A role's icon and tint: a crown for the owner, a shield for the admin, a badge for any other.
 *
 * @param role - The role.
 * @returns The icon's whole class and the tile's tone.
 */
export function roleLook(role: Role): { readonly icon: string; readonly tone: Tone } {
  if (role.isBuiltin && role.id === "owner") {
    return { icon: "ic-phosphor-crown-simple", tone: "amber" };
  }
  if (role.isBuiltin && role.id === "admin") {
    return { icon: "ic-phosphor-shield-check", tone: "violet" };
  }
  return { icon: "ic-phosphor-identification-badge", tone: "blue" };
}

/**
 * Roles in the order the dashboard lists them: the owner, then the admin, then the custom ones in the store's order.
 *
 * @param roles - The roles.
 * @returns A sorted copy.
 */
export function rolesInOrder(roles: readonly Role[]): readonly Role[] {
  const rank = (role: Role): number =>
    role.isBuiltin && role.id === "owner" ? 0 : role.isBuiltin && role.id === "admin" ? 1 : 2;
  return roles.toSorted((one, other) => rank(one) - rank(other));
}

/** What each permission is about, in the order the dashboard groups them. */
const PERMISSION_GROUPS = ["users", "roles", "apps", "audit", "settings", "keys"] as const;

// The permissions on each kind of record, in their groups' order, leaving out groups with none.
function groupedPermissions(
  permissions: readonly Permission[],
): readonly { readonly group: (typeof PERMISSION_GROUPS)[number]; readonly permissions: readonly Permission[] }[] {
  return PERMISSION_GROUPS.map((group) => ({
    group,
    permissions: permissions.filter((permission) => permission.split(":")[0] === group),
  })).filter((entry) => entry.permissions.length > 0);
}

// What a permission allows, unless it only repeats the permission's name, as "Read the audit log" does.
function permissionDescription(context: Context, permission: Permission): string | undefined {
  const text = context.t(`permission.${permission}`);
  return text === context.t(`roles.permissionNames.${permission}`) ? undefined : text;
}

function roleBadge(context: Context, role: Role): Html {
  return role.isBuiltin
    ? builtinBadge(context)
    : html`
        <span class="status-badge">${context.t("roles.custom")}</span>
      `;
}

/** The "Built-in" badge, with the lock that says it cannot be changed. */
function builtinBadge(context: Context): Html {
  return html`
    <span class="status-badge role-badge">
      <i class="ic-phosphor-lock-simple" aria-hidden="true"></i>
      ${context.t("roles.builtin")}
    </span>
  `;
}

function permissionSummary(context: Context, role: Role): string {
  if (role.isBuiltin) {
    return context.t("roles.allPermissions");
  }
  return context.t("roles.permissionCount", { count: role.permissions.filter(isPermission).length });
}

/**
 * A page that asks before a change that cannot be undone, for a browser without the script, whose dialog asks the
 * same in place.
 *
 * @param context - The request.
 * @param options - The page's title, where it belongs, the sentence that says what happens, and the form it posts.
 * @returns The response.
 */
export function confirmPage(
  context: Context,
  options: {
    readonly title: string;
    readonly section: "users" | "roles";
    readonly back: { readonly href: string; readonly label: string };
    readonly text: string;
    readonly action: string;
    readonly fields?: Readonly<Record<string, string>> | undefined;
    readonly submit: { readonly label: string; readonly icon: string; readonly isDestructive: boolean };
  },
): Response {
  const { t } = context;
  return adminPage(context, {
    title: options.title,
    section: options.section,
    back: options.back,
    body: html`
      <form class="stack confirm-panel" method="post" action="${options.action}">
        ${csrfField(context)}
        ${Object.entries(options.fields ?? {}).map(
          ([name, value]) => html`
            <input type="hidden" name="${name}" value="${value}" />
          `,
        )}
        ${tile(
          options.submit.isDestructive ? "ic-phosphor-warning" : "ic-phosphor-question",
          options.submit.isDestructive ? "red" : "neutral",
        )}
        <p class="text-body confirm-text">${options.text}</p>
        <div class="form-actions">
          ${button({
            label: options.submit.label,
            icon: options.submit.icon,
            kind: options.submit.isDestructive ? "destructive" : "primary",
            type: "submit",
          })}
          ${button({ label: t("common.cancel"), kind: "ghost", href: options.back.href })}
        </div>
      </form>
    `,
  });
}

// Whether the role's members must sign in with a second factor, and the switch for an admin who may change it.
function mfaSection(context: Context, role: Role, canChange: boolean): Html {
  const { t } = context;
  return section({
    id: "role-mfa",
    title: t("roles.mfa"),
    body: settingsGroup([
      settingsRow({
        icon: "ic-phosphor-device-mobile",
        tone: role.requiresMfa ? "green" : "neutral",
        // The section's title names the setting, so the row says where it stands.
        title: role.requiresMfa ? t("roles.mfaRequired") : t("roles.mfaNotRequired"),
        end: canChange
          ? html`
              <form method="post" action="/admin/roles/${role.id}/mfa">
                ${csrfField(context)}
                <input type="hidden" name="require" value="${role.requiresMfa ? "0" : "1"}" />
                ${button({
                  label: role.requiresMfa ? t("roles.stopRequiringMfa") : t("roles.requireMfa"),
                  size: "sm",
                  type: "submit",
                })}
              </form>
            `
          : undefined,
      }),
    ]),
  });
}

// A few of the role's members, linking to the rest in the users list, for an admin who may see users.
async function membersSection(context: Context, role: Role, count: number): Promise<Html | false> {
  const { t } = context;
  if (!context.permissions.has("users:read")) {
    return false;
  }
  const found =
    count === 0
      ? { items: [], total: 0 }
      : await context.services.store.users.list({ roleId: role.id, limit: MEMBERS_SHOWN, offset: 0 });
  return section({
    id: "role-members",
    title: t("roles.members"),
    action:
      found.total > found.items.length
        ? button({
            label: t("roles.seeAllMembers", { count: found.total }),
            kind: "ghost",
            size: "sm",
            href: `/admin/users?role=${role.id}`,
          })
        : undefined,
    body:
      found.items.length === 0
        ? emptyRow(t("roles.noMembers"))
        : html`
            <ul class="row-group member-list">
              ${found.items.map(
                (user) => html`
                  <li>
                    <a class="member" href="/admin/users/${user.id}">
                      ${avatar(user.id, user.name || user.email)}
                      <span class="member-name">${user.name || user.email}</span>
                      ${
                        user.name !== "" &&
                        html`
                          <span class="member-email">${user.email}</span>
                        `
                      }
                      <i class="member-chevron ic-phosphor-caret-right" aria-hidden="true"></i>
                    </a>
                  </li>
                `,
              )}
            </ul>
          `,
  });
}

function roleDetails(context: Context, role: Role, members: number): Html {
  const { t } = context;
  return recordDetails(context, [
    {
      label: t("roles.claimName"),
      value: html`
        <code class="code">${role.name}</code>
      `,
    },
    { label: t("roles.members"), value: t("roles.memberCount", { count: members }) },
    { label: t("users.created"), value: time(context, role.createdAt) },
    { label: t("roles.updated"), value: time(context, role.updatedAt) },
  ]);
}

// The two kinds of access a permission gives on its area, as the grid's columns.
const ACCESS = ["read", "write"] as const;

/**
 * The permissions as a grid: one row per area, such as Users, and a column for reading it and one for managing it,
 * so what a role can do reads at a glance. With `held`, each cell is a checkbox posted as `permission`, disabled for
 * a permission the signed-in user lacks; without it, a cell shows whether the role grants the permission.
 */
function permissionGrid(
  context: Context,
  options: { readonly chosen: ReadonlySet<string>; readonly held?: ReadonlySet<Permission> | undefined },
): Html {
  const { t } = context;
  const held = options.held;
  const rows = groupedPermissions(PERMISSIONS).map(({ group, permissions }) => {
    const area = t(`roles.permissionGroups.${group}`);
    const about = permissions
      .map((permission) => permissionDescription(context, permission))
      .filter((text) => text !== undefined)
      .map((text) => `${text}.`)
      .join(" ");
    const cell = (access: (typeof ACCESS)[number]) => {
      const permission = permissions.find((each) => each.endsWith(`:${access}`));
      if (permission === undefined) {
        return html`
          <td></td>
        `;
      }
      const name = t(`roles.permissionNames.${permission}`);
      const isGranted = options.chosen.has(permission);
      if (held === undefined) {
        return html`
          <td>
            ${
              isGranted
                ? html`
                    <i class="ic-phosphor-check permission-granted" role="img" aria-label="${name}"></i>
                  `
                : html`
                    <span class="permission-denied" aria-hidden="true">–</span>
                  `
            }
          </td>
        `;
      }
      // No one grants a permission they do not hold.
      return html`
        <td>
          <label class="permission-cell">
            <input
              class="checkbox"
              type="checkbox"
              name="permission"
              value="${permission}"
              aria-label="${name}"
              ${
                isGranted &&
                html`
                  checked
                `
              }
              ${
                !held.has(permission) &&
                html`
                  disabled aria-describedby="field-permission-hint"
                `
              }
            />
          </label>
        </td>
      `;
    };
    return html`
      <tr>
        <th scope="row">
          <span class="permission-area">
            ${area} ${about !== "" && hint(context, { id: `permission-about-${group}`, topic: area, text: about })}
          </span>
        </th>
        ${ACCESS.map(cell)}
      </tr>
    `;
  });
  return html`
    <div class="row-group permission-grid-wrap">
      <table class="permission-grid${held === undefined ? "" : " is-editable"}">
        <thead>
          <tr>
            <th scope="col"><span class="visually-hidden">${t("roles.permissionArea")}</span></th>
            <th scope="col">${t("roles.access.read")}</th>
            <th scope="col">${t("roles.access.write")}</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

function permissionChoices(context: Context, chosen: ReadonlySet<string>, held: ReadonlySet<Permission>): Html {
  const { t } = context;
  return html`
    <fieldset class="permission-field" aria-describedby="field-permission-hint">
      <legend class="visually-hidden">${t("roles.permissions")}</legend>
      <p class="hint" id="field-permission-hint">${t("roles.permissionsHint")}</p>
      ${permissionGrid(context, { chosen, held })}
    </fieldset>
  `;
}

async function roleFormPage(
  context: Context,
  state: {
    readonly role?: Role | undefined;
    readonly values: RoleValues;
    readonly held: ReadonlySet<Permission>;
    readonly errors?: FieldErrors;
    readonly status?: number;
  },
): Promise<Response> {
  const { t } = context;
  const { role, values } = state;
  const errors = state.errors ?? {};
  const action = role === undefined ? "/admin/roles/new" : `/admin/roles/${role.id}`;
  const chosen = new Set(values.permissions ?? []);
  const form = html`
    <form class="detail-form" method="post" action="${action}" novalidate>
      ${csrfField(context)}
      <div class="stack" id="role-details">
        ${field({
          name: "name",
          label: t("common.name"),
          type: "text",
          autocomplete: "off",
          value: values.name,
          error: errors["name"],
          hint: t("roles.nameHint"),
          maxLength: MAX_ROLE_NAME_LENGTH,
          hasFocus: role === undefined,
        })}
        ${textarea({
          name: "description",
          label: t("roles.description"),
          value: values.description,
          error: errors["description"],
          maxLength: MAX_DESCRIPTION_LENGTH,
          rows: 2,
        })}
      </div>
      ${section({
        id: "role-permissions",
        title: t("roles.permissions"),
        body: html`
          <div class="section-form">${permissionChoices(context, chosen, state.held)}</div>
        `,
      })}
      <div class="form-actions">
        ${button({
          label: role === undefined ? t("roles.create") : t("common.save"),
          icon: role === undefined ? "ic-phosphor-plus" : "ic-phosphor-check",
          kind: "primary",
          type: "submit",
        })}
        ${button({
          label: t("common.cancel"),
          kind: "ghost",
          href: role === undefined ? "/admin/roles" : `/admin/roles/${role.id}`,
        })}
      </div>
    </form>
  `;
  const alertText = Object.keys(errors).length > 0 ? t("common.problems") : undefined;
  if (role === undefined) {
    return adminPage(context, {
      title: t("roles.newTitle"),
      section: "roles",
      back: { href: "/admin/roles", label: t("roles.title") },
      status: state.status,
      alert: alertText,
      body: form,
    });
  }
  const members = (await context.services.store.roles.memberCounts()).get(role.id) ?? 0;
  const look = roleLook(role);
  return adminPage(context, {
    title: roleName(context, role),
    lead: tile(look.icon, look.tone, "lg"),
    badge: roleBadge(context, role),
    description: roleDescription(context, role),
    section: "roles",
    back: { href: "/admin/roles", label: t("roles.title") },
    actions: menu(context, {
      id: "role-actions",
      label: t("common.moreActions"),
      align: "end",
      triggerClass: "btn secondary ghost icon menu-trigger record-menu-trigger",
      items: [
        {
          kind: "dialog",
          dialog: "role-delete",
          href: `/admin/roles/${role.id}/delete`,
          label: t("roles.delete"),
          icon: "ic-phosphor-trash",
          isDestructive: true,
        },
      ],
    }),
    status: state.status,
    alert: alertText,
    body: html`
      ${form} ${mfaSection(context, role, true)} ${await membersSection(context, role, members)}
      ${roleDetails(context, role, members)}
      ${dialog(context, {
        id: "role-delete",
        intent: "destructive",
        title: t("roles.deleteTitle", { name: role.name }),
        description: t("roles.deleteIntro", { count: members }),
        action: `/admin/roles/${role.id}/delete`,
        actions: button({ label: t("roles.delete"), icon: "ic-phosphor-trash", kind: "destructive", type: "submit" }),
      })}
    `,
  });
}

// A role the signed-in user may not edit: a built-in one, or one that grants more than they hold.
async function roleView(context: Context, role: Role, members: number, canChangeMfa: boolean): Promise<Response> {
  const { t } = context;
  const granted = role.isBuiltin
    ? PERMISSIONS
    : PERMISSIONS.filter((permission) => role.permissions.includes(permission));
  const look = roleLook(role);
  return adminPage(context, {
    title: roleName(context, role),
    lead: tile(look.icon, look.tone, "lg"),
    badge: roleBadge(context, role),
    description: roleDescription(context, role),
    section: "roles",
    back: { href: "/admin/roles", label: t("roles.title") },
    body: html`
      ${mfaSection(context, role, canChangeMfa)} ${await membersSection(context, role, members)}
      ${section({
        id: "role-permissions",
        title: t("roles.permissions"),
        footer: role.isBuiltin ? t("roles.builtinHint") : undefined,
        body:
          granted.length === 0
            ? emptyRow(t("roles.noPermissions"))
            : permissionGrid(context, { chosen: new Set(granted) }),
      })}
      ${roleDetails(context, role, members)}
    `,
  });
}

/**
 * The custom role a route acts on, when the signed-in user holds every permission it grants; a role with more is
 * one they could otherwise strip from, or hand to, its members.
 */
function withRole(handle: (context: Context, role: Role, held: ReadonlySet<Permission>) => Promise<Response>) {
  return async (context: Context): Promise<Response> => {
    const role = await context.services.store.roles.find(context.params["id"] ?? "");
    if (role === undefined) {
      return notFound(context);
    }
    const mine = await actorRoles(context);
    if (role.isBuiltin || !mayGrant(mine, [role])) {
      return forbidden(context);
    }
    return handle(context, role, permissionsOf(mine));
  };
}

/** `/admin/roles`: list roles, and create, edit and delete custom ones. */
export const roleRoutes: readonly AppRoute[] = [
  {
    method: "GET",
    path: "/admin/roles",
    access: { permission: "roles:read" },
    recent: true,
    async handle(context) {
      const { t } = context;
      const { store } = context.services;
      const [roles, counts] = await Promise.all([store.roles.list(), store.roles.memberCounts()]);
      const canWrite = context.permissions.has("roles:write");
      const rows = rolesInOrder(roles).map((role) => {
        const look = roleLook(role);
        const description = roleDescription(context, role);
        return html`
          <tr>
            <td class="cell-grow cell-wrap">
              <div class="identity">
                ${tile(look.icon, look.tone)}
                <div class="cell-main">
                  <span class="cell-title">
                    <a class="row-link stretched" href="/admin/roles/${role.id}">${roleName(context, role)}</a>
                    ${role.isBuiltin && builtinBadge(context)}
                  </span>
                  ${
                    description !== undefined &&
                    html`
                      <span class="hint">${description}</span>
                    `
                  }
                </div>
              </div>
            </td>
            <td class="col-optional cell-nowrap hint">${permissionSummary(context, role)}</td>
            <td class="cell-count member-count">${counts.get(role.id) ?? 0}</td>
            <td class="cell-chevron" aria-hidden="true"><i class="ic-phosphor-caret-right"></i></td>
          </tr>
        `;
      });
      const add = button({
        label: t("roles.new"),
        icon: "ic-phosphor-plus",
        kind: "primary",
        href: "/admin/roles/new",
      });
      return adminPage(context, {
        width: "wide",
        title: t("roles.title"),
        count: roles.length,
        description: t("roles.intro"),
        section: "roles",
        actions: canWrite ? add : undefined,
        body:
          rows.length === 0
            ? emptyState({ illustration: emptyRoles(), title: t("roles.none"), action: canWrite ? add : undefined })
            : table(
                t("roles.title"),
                [
                  t("common.name"),
                  { label: t("roles.permissions"), class: "col-optional" },
                  { label: t("roles.members"), class: "cell-count" },
                  { label: "", class: "cell-chevron" },
                ],
                rows,
                t("roles.none"),
              ),
      });
    },
  },
  {
    method: "GET",
    path: "/admin/roles/new",
    access: { permission: "roles:write" },
    recent: true,
    async handle(context) {
      return roleFormPage(context, { values: {}, held: permissionsOf(await actorRoles(context)) });
    },
  },
  {
    method: "POST",
    path: "/admin/roles/new",
    access: { permission: "roles:write" },
    recent: true,
    async handle(context) {
      const held = permissionsOf(await actorRoles(context));
      const values = postedValues(context);
      const permissions = postedPermissions(context);
      if (!isWithin(held, permissions)) {
        return forbidden(context);
      }
      const parsed = roleForm(context.form);
      if (!parsed.ok) {
        return roleFormPage(context, { values, held, errors: fieldErrors(context, parsed.error), status: 400 });
      }
      const role: Role = {
        id: randomId(),
        name: parsed.value.name,
        description: parsed.value.description,
        permissions,
        isBuiltin: false,
        requiresMfa: false,
        createdAt: context.now,
        updatedAt: context.now,
      };
      try {
        await context.services.store.roles.create(
          role,
          auditBy(context, "role.created", { type: "role", id: role.id }, { permissions }),
        );
      } catch (error) {
        if (storeError(error) !== "name_taken") {
          throw error;
        }
        return roleFormPage(context, { values, held, errors: { name: context.t("roles.nameTaken") }, status: 409 });
      }
      return redirect(`/admin/roles/${role.id}?done=created`);
    },
  },
  {
    method: "GET",
    path: "/admin/roles/:id",
    access: { permission: "roles:read" },
    recent: true,
    async handle(context) {
      const { store } = context.services;
      const role = await store.roles.find(context.params["id"] ?? "");
      if (role === undefined) {
        return notFound(context);
      }
      const mine = await actorRoles(context);
      const mayChange = context.permissions.has("roles:write") && mayGrant(mine, [role]);
      if (mayChange && !role.isBuiltin) {
        return roleFormPage(context, { role, values: role, held: permissionsOf(mine) });
      }
      return roleView(context, role, (await store.roles.memberCounts()).get(role.id) ?? 0, mayChange);
    },
  },
  {
    method: "POST",
    path: "/admin/roles/:id/mfa",
    access: { permission: "roles:write" },
    recent: true,
    async handle(context) {
      const { store } = context.services;
      const role = await store.roles.find(context.params["id"] ?? "");
      if (role === undefined) {
        return notFound(context);
      }
      // Built-in roles too, but only for an admin who holds everything the role grants.
      if (!mayGrant(await actorRoles(context), [role])) {
        return forbidden(context);
      }
      const requiresMfa = context.form.get("require") === "1";
      if (requiresMfa !== role.requiresMfa) {
        await store.roles.setRequiresMfa(
          role.id,
          requiresMfa,
          context.now,
          auditBy(context, requiresMfa ? "role.mfa_required" : "role.mfa_not_required", { type: "role", id: role.id }),
        );
      }
      return redirect(`/admin/roles/${role.id}?done=roleMfaSaved#role-mfa`);
    },
  },
  {
    method: "POST",
    path: "/admin/roles/:id",
    access: { permission: "roles:write" },
    recent: true,
    handle: withRole(async (context, role, held) => {
      const values = postedValues(context);
      const permissions = postedPermissions(context);
      if (!isWithin(held, permissions)) {
        return forbidden(context);
      }
      const parsed = roleForm(context.form);
      if (!parsed.ok) {
        return roleFormPage(context, { role, values, held, errors: fieldErrors(context, parsed.error), status: 400 });
      }
      // Apps read roles by name, so renaming a role one holds would take whatever an app gives that name.
      const mine = await actorRoles(context);
      if (parsed.value.name !== role.name && mine.some((other) => other.id === role.id) && !mayTakeRoles(mine)) {
        return roleFormPage(context, {
          role,
          values,
          held,
          errors: { name: context.t("roles.renameHeld") },
          status: 403,
        });
      }
      try {
        await context.services.store.roles.update(
          role.id,
          { name: parsed.value.name, description: parsed.value.description, permissions },
          context.now,
          auditBy(context, "role.updated", { type: "role", id: role.id }, { permissions }),
        );
      } catch (error) {
        if (storeError(error) !== "name_taken") {
          throw error;
        }
        return roleFormPage(context, {
          role,
          values,
          held,
          errors: { name: context.t("roles.nameTaken") },
          status: 409,
        });
      }
      return redirect(`/admin/roles/${role.id}?done=permissionsSaved#role-permissions`);
    }),
  },
  {
    method: "GET",
    path: "/admin/roles/:id/delete",
    access: { permission: "roles:write" },
    recent: true,
    handle: withRole(async (context, role) => {
      const { t } = context;
      const members = (await context.services.store.roles.memberCounts()).get(role.id) ?? 0;
      return confirmPage(context, {
        title: t("roles.deleteTitle", { name: role.name }),
        section: "roles",
        back: { href: `/admin/roles/${role.id}`, label: role.name },
        text: t("roles.deleteIntro", { count: members }),
        action: `/admin/roles/${role.id}/delete`,
        submit: { label: t("roles.delete"), icon: "ic-phosphor-trash", isDestructive: true },
      });
    }),
  },
  {
    method: "POST",
    path: "/admin/roles/:id/delete",
    access: { permission: "roles:write" },
    recent: true,
    handle: withRole(async (context, role) => {
      await context.services.store.roles.delete(
        role.id,
        auditBy(context, "role.deleted", { type: "role", id: role.id }),
      );
      return redirect("/admin/roles?done=deleted");
    }),
  },
];
