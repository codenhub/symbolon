import { object, searchParams, string } from "@codenhub/validation";
import { isPermission, permissionsOf, PERMISSIONS, randomId, type Permission, type Role } from "@symbolon/core";

import { csrfField, field, fieldErrors, textarea, type FieldErrors } from "../pages/forms";
import { emptyRoles } from "../pages/illustrations";
import {
  alert,
  button,
  choiceList,
  detailLayout,
  dialog,
  emptyState,
  menu,
  propertyList,
  section,
  settingsGroup,
  settingsRow,
  statusBadge,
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

/** The "Built-in" badge, with the lock that says it cannot be changed. */
function builtinBadge(context: Context): Html {
  return html`
    <span class="badge role-badge">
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
    isWide: false,
    body: html`
      <form class="confirm-panel" method="post" action="${options.action}">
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
        <div class="form-actions confirm-actions">
          ${button({ label: t("common.cancel"), kind: "ghost", href: options.back.href })}
          ${button({
            label: options.submit.label,
            icon: options.submit.icon,
            kind: options.submit.isDestructive ? "destructive" : "primary",
            type: "submit",
          })}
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
    icon: "ic-phosphor-shield-check",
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
    icon: "ic-phosphor-users",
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
        ? emptyState({ icon: "ic-phosphor-users", title: t("roles.noMembers"), isCompact: true })
        : html`
            <ul class="member-list">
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

// The facts at the side of a role's page.
function roleRail(context: Context, role: Role, members: number): Html {
  const { t } = context;
  return propertyList([
    {
      label: t("roles.type"),
      icon: "ic-phosphor-tag",
      value: role.isBuiltin ? builtinBadge(context) : t("roles.custom"),
    },
    {
      label: t("roles.claimName"),
      icon: "ic-phosphor-code",
      value: html`
        <code class="code">${role.name}</code>
      `,
    },
    { label: t("roles.members"), icon: "ic-phosphor-users", value: t("roles.memberCount", { count: members }) },
    {
      label: t("roles.mfa"),
      icon: "ic-phosphor-shield-check",
      value: statusBadge({
        tone: role.requiresMfa ? "active" : "inactive",
        label: role.requiresMfa ? t("roles.mfaRequiredShort") : t("roles.mfaOptional"),
      }),
    },
    { label: t("users.created"), icon: "ic-phosphor-calendar-blank", value: time(context, role.createdAt) },
    { label: t("roles.updated"), icon: "ic-phosphor-clock-counter-clockwise", value: time(context, role.updatedAt) },
  ]);
}

function permissionChoices(context: Context, chosen: ReadonlySet<string>, held: ReadonlySet<Permission>): Html {
  const { t } = context;
  return choiceList({
    name: "permission",
    legend: t("roles.permissions"),
    hint: t("roles.permissionsHint"),
    type: "checkbox",
    groups: groupedPermissions(PERMISSIONS).map(({ group, permissions }) => ({
      heading: t(`roles.permissionGroups.${group}`),
      choices: permissions.map((permission) => ({
        value: permission,
        label: t(`roles.permissionNames.${permission}`),
        description: permissionDescription(context, permission),
        isChosen: chosen.has(permission),
        // No one grants a permission they do not hold.
        lockedReason: held.has(permission) ? undefined : t("roles.lockedPermission"),
      })),
    })),
  });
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
      ${section({
        id: "role-details",
        title: t("roles.details"),
        icon: "ic-phosphor-note-pencil",
        body: html`
          <div class="panel-fields">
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
        `,
      })}
      ${section({
        id: "role-permissions",
        title: t("roles.permissions"),
        icon: "ic-phosphor-check-circle",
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
      isWide: false,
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
      ${detailLayout({
        main: html`
          ${form} ${mfaSection(context, role, true)} ${await membersSection(context, role, members)}
        `,
        rail: html`
          <div class="record-rail">${roleRail(context, role, members)}</div>
        `,
      })}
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
    badge: role.isBuiltin ? builtinBadge(context) : undefined,
    description: roleDescription(context, role),
    section: "roles",
    back: { href: "/admin/roles", label: t("roles.title") },
    body: detailLayout({
      main: html`
        ${role.isBuiltin && alert({ intent: "info", text: t("roles.builtinHint") })}
        ${section({
          id: "role-permissions",
          title: t("roles.permissions"),
          icon: "ic-phosphor-check-circle",
          body:
            granted.length === 0
              ? emptyState({ icon: "ic-phosphor-prohibit", title: t("roles.noPermissions"), isCompact: true })
              : html`
                  <div class="permission-groups">
                    ${groupedPermissions(granted).map(
                      ({ group, permissions }) => html`
                        <div class="choice-group">
                          <p class="choice-group-heading">${t(`roles.permissionGroups.${group}`)}</p>
                          <ul class="permission-list">
                            ${permissions.map(
                              (permission) => html`
                                <li class="permission-item">
                                  <span class="permission-text">
                                    <span class="permission-name">${t(`roles.permissionNames.${permission}`)}</span>
                                    ${
                                      permissionDescription(context, permission) !== undefined &&
                                      html`
                                        <span class="permission-description">
                                          ${permissionDescription(context, permission)}
                                        </span>
                                      `
                                    }
                                  </span>
                                  <code class="code permission-code">${permission}</code>
                                </li>
                              `,
                            )}
                          </ul>
                        </div>
                      `,
                    )}
                  </div>
                `,
        })}
        ${mfaSection(context, role, canChangeMfa)} ${await membersSection(context, role, members)}
      `,
      rail: html`
        <div class="record-rail">${roleRail(context, role, members)}</div>
      `,
    }),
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
            <td class="cell-grow">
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
