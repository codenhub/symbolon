import { object, searchParams, string } from "@codenhub/validation";
import { isPermission, permissionsOf, PERMISSIONS, randomId, type Permission, type Role } from "@symbolon/core";

import { checkboxes, csrfField, field, fieldErrors, textarea, type FieldErrors } from "../pages/forms";
import type { AppRoute, Context } from "../web/context";
import { html, type Html } from "../web/html";
import { redirect } from "../web/responses";
import { isWithin, mayGrant } from "./guard";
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

function permissionList(context: Context, role: Role): string {
  const granted = role.isBuiltin ? PERMISSIONS : role.permissions.filter(isPermission);
  return granted.length === 0 ? context.t("roles.noPermissions") : granted.join(", ");
}

// Whether the role's members must sign in with a second factor, and the switch for an admin who may change it.
function mfaCard(context: Context, role: Role, canChange: boolean): Html {
  const { t } = context;
  return html`
    <section class="card stack">
      <h2 class="text-title-sm">${t("roles.mfa")}</h2>
      <p class="text-body">${role.requiresMfa ? t("roles.mfaRequired") : t("roles.mfaNotRequired")}</p>
      ${
        canChange &&
        html`
          <form method="post" action="/admin/roles/${role.id}/mfa">
            ${csrfField(context)}
            <input type="hidden" name="require" value="${role.requiresMfa ? "0" : "1"}" />
            <button class="btn secondary" type="submit">
              ${role.requiresMfa ? t("roles.stopRequiringMfa") : t("roles.requireMfa")}
            </button>
          </form>
        `
      }
    </section>
  `;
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
    title: role === undefined ? t("roles.newTitle") : role.name,
    section: "roles",
    status: state.status,
    alert: Object.keys(errors).length > 0 ? t("common.problems") : undefined,
    body: html`
      <form class="card stack" method="post" action="${action}" novalidate>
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
        <div class="cluster">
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
      ${role !== undefined && mfaCard(context, role, true)}
    `,
  });
}

function roleView(context: Context, role: Role, members: number, canChangeMfa: boolean): Response {
  const { t } = context;
  return adminPage(context, {
    title: role.name,
    section: "roles",
    body: html`
      <div class="card stack">
        ${
          role.description !== "" &&
          html`
            <p class="text-body">${role.description}</p>
          `
        }
        <p class="text-body">
          <span class="text-label">${t("roles.permissions")}</span>
          ${permissionList(context, role)}
        </p>
        ${
          role.isBuiltin &&
          html`
            <p class="text-body hint">${t("roles.builtinHint")}</p>
          `
        }
      </div>
      ${mfaCard(context, role, canChangeMfa)} ${membersLink(context, role, members)}
    `,
  });
}

function membersLink(context: Context, role: Role, members: number) {
  const { t } = context;
  const count = t("roles.memberCount", { count: members });
  return context.permissions.has("users:read")
    ? html`
        <p class="text-body"><a href="/admin/users?role=${role.id}">${count}</a></p>
      `
    : html`
        <p class="text-body">${count}</p>
      `;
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
            <td>
              <a href="/admin/roles/${role.id}">${role.name}</a>
              ${
                role.isBuiltin &&
                html`
                  <span class="badge">${t("roles.builtin")}</span>
                `
              }
            </td>
            <td>${role.description}</td>
            <td>${permissionList(context, role)}</td>
            <td>${counts.get(role.id) ?? 0}</td>
          </tr>
        `,
      );
      return adminPage(context, {
        title: t("roles.title"),
        section: "roles",
        body: html`
          <p class="text-body">${t("roles.intro")}</p>
          ${
            context.permissions.has("roles:write") &&
            html`
              <div class="cluster"><a class="btn primary" href="/admin/roles/new">${t("roles.new")}</a></div>
            `
          }
          ${table(
            t("roles.title"),
            [t("common.name"), t("roles.description"), t("roles.permissions"), t("roles.members")],
            rows,
            t("roles.none"),
          )}
        `,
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
        body: html`
          <p class="text-body">${t("roles.deleteIntro", { count: members })}</p>
          <form class="cluster" method="post" action="/admin/roles/${role.id}/delete">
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
