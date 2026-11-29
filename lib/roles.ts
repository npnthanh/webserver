import { dbFetch, emitDbChange } from "@/lib/db-client";
import type { Permission } from "@/lib/permissions";

/** Vai trò tài khoản quản trị (trừ Admin) và ma trận quyền của nó. */
export type RoleDefinition = {
  id: string;
  name: string;
  description: string;
  permissions: Permission[];
  /** Số tài khoản đang mang vai trò này (server tính, chỉ đọc). */
  accountCount: number;
};

let rolesCache: RoleDefinition[] = [];

export function loadRoles() {
  return rolesCache;
}

export async function hydrateRoles() {
  rolesCache = await dbFetch<RoleDefinition[]>("roles");
  return rolesCache;
}

export async function saveRole(role: Pick<RoleDefinition, "name" | "description" | "permissions"> & { id?: string }) {
  rolesCache = await dbFetch<RoleDefinition[]>("roles", { method: "POST", body: JSON.stringify(role) });
  emitDbChange("roles");
  return rolesCache;
}

export async function deleteRole(id: string) {
  rolesCache = await dbFetch<RoleDefinition[]>("roles", { method: "DELETE", query: { id } });
  emitDbChange("roles");
  return rolesCache;
}

/** Tên hiển thị của vai trò theo mã (Admin cố định). */
export function roleDisplayName(roleId: string, roles: RoleDefinition[]) {
  if (roleId === "Admin") return "Admin";
  return roles.find((role) => role.id === roleId)?.name ?? roleId;
}
