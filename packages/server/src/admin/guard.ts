import { permissionsOf, type Permission, type Role } from "@symbolon/core";

/**
 * Whether a user may hand out what a set of roles grants, or act on a user who holds those roles. No one gives
 * more than they hold, so a role that can manage users cannot make its members admins, or take over an admin's
 * account: every permission the roles grant must be the actor's too, and the owner role takes an owner.
 *
 * @param actorRoles - The roles of the user acting.
 * @param roles - The roles to grant, or the roles of the user acted on.
 * @returns Whether the actor holds everything the roles grant.
 */
export function mayGrant(actorRoles: readonly Role[], roles: readonly Role[]): boolean {
  if (roles.some((role) => role.id === "owner") && !actorRoles.some((role) => role.id === "owner")) {
    return false;
  }
  return isWithin(permissionsOf(actorRoles), permissionsOf(roles));
}

/**
 * Whether someone may give themselves a role or rename one they hold. Apps read roles by name, which permissions
 * cannot see, so only an owner may: an owner can already change every app and role.
 *
 * @param actorRoles - The roles of the user acting.
 * @returns Whether they may.
 */
export function mayTakeRoles(actorRoles: readonly Role[]): boolean {
  return actorRoles.some((role) => role.id === "owner");
}

/**
 * Whether one set of permissions holds every one of another.
 *
 * @param held - The permissions held.
 * @param wanted - The permissions asked for.
 * @returns Whether `held` includes all of `wanted`.
 */
export function isWithin(held: ReadonlySet<Permission>, wanted: Iterable<Permission>): boolean {
  return [...wanted].every((permission) => held.has(permission));
}
