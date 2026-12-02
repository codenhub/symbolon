import type { Role } from "./model";

/** Every dashboard permission. A role grants a subset; the built-in `owner` and `admin` roles grant all of them. */
export const PERMISSIONS = [
  "users:read",
  "users:write",
  "roles:read",
  "roles:write",
  "apps:read",
  "apps:write",
  "audit:read",
  "settings:write",
  "keys:write",
] as const;

/** One dashboard permission. */
export type Permission = (typeof PERMISSIONS)[number];

const KNOWN: ReadonlySet<string> = new Set(PERMISSIONS);

/**
 * Whether a string names a permission.
 *
 * @param value - Any string, such as one stored in a role.
 * @returns Whether it is one of {@link PERMISSIONS}.
 */
export function isPermission(value: string): value is Permission {
  return KNOWN.has(value);
}

/**
 * The permissions a set of roles grants together.
 *
 * @param roles - The user's roles.
 * @returns Every permission of the built-in roles, or the union of what the custom roles list. A name a role
 *   stores that is not a permission, such as one a later version removed, grants nothing.
 */
export function permissionsOf(roles: readonly Role[]): ReadonlySet<Permission> {
  if (roles.some((role) => role.id === "owner" || role.id === "admin")) {
    return new Set(PERMISSIONS);
  }
  return new Set(roles.flatMap((role) => role.permissions.filter(isPermission)));
}
