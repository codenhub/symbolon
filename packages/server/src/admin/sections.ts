import type { Permission } from "@symbolon/core";

/** One part of the dashboard, shown to users whose roles grant its permission. */
export interface Section {
  readonly key: "users" | "roles" | "apps" | "keys" | "audit" | "settings";
  readonly path: string;
  /** The permission that lets a user see the section. */
  readonly permission: Permission;
}

/** The dashboard's sections, in the order its navigation lists them. */
export const SECTIONS: readonly Section[] = [
  { key: "users", path: "/admin/users", permission: "users:read" },
  { key: "roles", path: "/admin/roles", permission: "roles:read" },
  { key: "apps", path: "/admin/apps", permission: "apps:read" },
  { key: "keys", path: "/admin/keys", permission: "keys:write" },
  { key: "audit", path: "/admin/audit", permission: "audit:read" },
  { key: "settings", path: "/admin/settings", permission: "settings:write" },
];

/**
 * Where the dashboard starts for a user: the first section they may see.
 *
 * @param permissions - What the user's roles grant.
 * @returns The section's path, or `undefined` for a user who may see none.
 */
export function dashboardPath(permissions: ReadonlySet<Permission>): string | undefined {
  return SECTIONS.find((section) => permissions.has(section.permission))?.path;
}
