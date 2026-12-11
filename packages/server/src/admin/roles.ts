import { object, searchParams, string } from "@codenhub/validation";
import { isPermission, permissionsOf, PERMISSIONS, randomId, type Permission, type Role } from "@symbolon/core";

import { checkboxes, csrfField, field, fieldErrors, textarea, type FieldErrors } from "../pages/forms";
import { group } from "../pages/layout";
import type { AppRoute, Context } from "../web/context";
import { html, type Html } from "../web/html";
import { redirect } from "../web/responses";
import { isWithin, mayGrant, mayTakeRoles } from "./guard";
import { actorRoles, adminPage, auditBy, forbidden, notFound, storeError, table } from "./layout";

/** The longest role name: it is shown in lists and sent to apps in the `roles` claim. */
export const MAX_ROLE_NAME_LENGTH = 50;
const MAX_DESCRIPTION_LENGTH = 200;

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

function permissionList(context: Context, role: Role): string {
  if (role.isBuiltin) {
    return context.t("roles.allPermissions");
  }
  const granted = role.permissions.filter(isPermission);
  return granted.length === 0 ? context.t("roles.noPermissions") : granted.join(", ");
}

// Whether the role's members must sign in with a second factor, and the switch for an admin who may change it.
function mfaGroup(context: Context, role: Role, canChange: boolean): Html {
  const { t } = context;
  return group(
    "role-mfa",
    t("roles.mfa"),
    html`
      <div class="rows">
        <div class="row">
          <p class="row-text">${role.requiresMfa ? t("roles.mfaRequired") : t("roles.mfaNotRequired")}</p>
          ${
            canChange &&
            html`
              <div class="row-end">
                <form method="post" action="/admin/roles/${role.id}/mfa">
                  ${csrfField(context)}
                  <input type="hidden" name="require" value="${role.requiresMfa ? "0" : "1"}" />
                  <button class="btn secondary" type="submit">
                    ${role.requiresMfa ? t("roles.stopRequiringMfa") : t("roles.requireMfa")}
                  </button>
                </form>
              </div>
            `
          }
        </div>
      </div>
    `,
  );
}

function roleFormPage(
  context: Context,
  state: {
    readonly role?: Role | undefined;
    readonly values: RoleValues;
    readonly held: ReadonlySet<Permission>;
    readonly errors?: FieldErrors;
    readonly status?: number;
  },
): Response {
  const { t } = context;
  const { role, values } = state;
  const errors = state.errors ?? {};
  const action = role === undefined ? "/admin/roles/new" : `/admin/roles/${role.id}`;
  const chosen = new Set(values.permissions ?? []);
  return adminPage(context, {
    title: role === undefined ? t("roles.newTitle") : roleName(context, role),
    section: "roles",
    back: { href: "/admin/roles", label: t("roles.title") },
    isWide: false,
    status: state.status,
    alert: Object.keys(errors).length > 0 ? t("common.problems") : undefined,
    body: html`
      <form class="form-panel" method="post" action="${action}" novalidate>
        ${csrfField(context)}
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
        ${checkboxes({
          name: "permission",
          legend: t("roles.permissions"),
          hint: t("roles.permissionsHint"),
          choices: PERMISSIONS.map((permission) => ({
            value: permission,
            label: permission,
            hint: t(`permission.${permission}`),
            isChosen: chosen.has(permission),
            // No one grants a permission they do not hold.
            isDisabled: !state.held.has(permission),
          })),
        })}
        <div class="form-actions">
          <button class="btn primary" type="submit">
            ${role === undefined ? t("roles.create") : t("common.save")}
          </button>
          <a class="btn secondary ghost" href="/admin/roles">${t("common.cancel")}</a>
          ${
            role !== undefined &&
            html`
              <a class="btn destructive ghost" href="/admin/roles/${role.id}/delete">${t("roles.delete")}</a>
            `
          }
        </div>
      </form>
      ${role !== undefined && mfaGroup(context, role, true)}
    `,
  });
}

function roleView(context: Context, role: Role, members: number, canChangeMfa: boolean): Response {
  const { t } = context;
  const count = t("roles.memberCount", { count: members });
  // A built-in role says why it cannot be changed where a custom one says what it is for.
  const hasHint = role.isBuiltin && role.description !== "";
  return adminPage(context, {
    title: roleName(context, role),
    description: role.description !== "" ? role.description : role.isBuiltin ? t("roles.builtinHint") : undefined,
    section: "roles",
    back: { href: "/admin/roles", label: t("roles.title") },
    isWide: false,
    body: html`
      <dl class="rows facts">
        ${
          role.isBuiltin &&
          html`
            <div class="row">
              <dt class="row-title">${t("roles.claimName")}</dt>
              <dd><code class="code">${role.name}</code></dd>
            </div>
          `
        }
        <div class="row">
          <dt class="row-title">${t("roles.permissions")}</dt>
          <dd>${permissionList(context, role)}</dd>
        </div>
        <div class="row">
          <dt class="row-title">${t("roles.members")}</dt>
          <dd>
            ${
              context.permissions.has("users:read")
                ? html`
                    <a href="/admin/users?role=${role.id}">${count}</a>
                  `
                : count
            }
          </dd>
        </div>
      </dl>
      ${
        hasHint &&
        html`
          <p class="text-body hint">${t("roles.builtinHint")}</p>
        `
      }
      ${mfaGroup(context, role, canChangeMfa)}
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
      const rows = roles.map(
        (role) => html`
          <tr>
            <td class="cell-wrap">
              <div class="cell-main">
                <span class="cell-title">
                  <a class="row-link stretched" href="/admin/roles/${role.id}">${roleName(context, role)}</a>
                  ${
                    role.isBuiltin &&
                    html`
                      <span class="badge">${t("roles.builtin")}</span>
                    `
                  }
                </span>
                ${
                  role.description !== "" &&
                  html`
                    <span class="hint">${role.description}</span>
                  `
                }
              </div>
            </td>
            <td class="col-optional hint">${permissionList(context, role)}</td>
            <td class="cell-count">${counts.get(role.id) ?? 0}</td>
          </tr>
        `,
      );
      return adminPage(context, {
        title: t("roles.title"),
        description: t("roles.intro"),
        section: "roles",
        actions: context.permissions.has("roles:write")
          ? html`
              <a class="btn primary" href="/admin/roles/new">
                <i class="ic-phosphor-plus" aria-hidden="true"></i>
                ${t("roles.new")}
              </a>
            `
          : undefined,
        body: table(
          t("roles.title"),
          [
            t("common.name"),
            { label: t("roles.permissions"), class: "col-optional" },
            { label: t("roles.members"), class: "cell-count" },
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
      return redirect(`/admin/roles/${role.id}?done=saved`);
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
      return redirect(`/admin/roles/${role.id}?done=saved`);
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
      return adminPage(context, {
        title: t("roles.deleteTitle", { name: role.name }),
        section: "roles",
        back: { href: `/admin/roles/${role.id}`, label: role.name },
        isWide: false,
        body: html`
          <p class="text-body">${t("roles.deleteIntro", { count: members })}</p>
          <form class="form-actions" method="post" action="/admin/roles/${role.id}/delete">
            ${csrfField(context)}
            <button class="btn destructive" type="submit">${t("roles.delete")}</button>
            <a class="btn secondary ghost" href="/admin/roles/${role.id}">${t("common.cancel")}</a>
          </form>
        `,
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
