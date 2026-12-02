import { describe, expect, it } from "vitest";

import type { Role } from "./model";
import { PERMISSIONS, permissionsOf } from "./permissions";

function role(id: string, permissions: readonly string[] = []): Role {
  return {
    id,
    name: id,
    description: "",
    permissions,
    isBuiltin: false,
    requiresMfa: false,
    createdAt: 0,
    updatedAt: 0,
  };
}

describe("permissionsOf", () => {
  it("shouldGrantEveryPermissionToTheBuiltInRoles", () => {
    expect([...permissionsOf([role("owner")])]).toEqual([...PERMISSIONS]);
    expect([...permissionsOf([role("admin")])]).toEqual([...PERMISSIONS]);
  });

  it("shouldGrantTheUnionOfCustomRolesAndIgnoreUnknownNames", () => {
    const granted = permissionsOf([role("a", ["users:read", "gone:write"]), role("b", ["audit:read", "users:read"])]);

    expect([...granted].toSorted()).toEqual(["audit:read", "users:read"]);
  });

  it("shouldGrantNothingWithoutRoles", () => {
    expect(permissionsOf([]).size).toBe(0);
  });
});
