import "server-only";
import { normalizeAccountRole } from "@/lib/accounts";
import {
  ADMIN_ROLE_ID,
  ALL_PERMISSIONS,
  DEFAULT_MANAGE_PERMISSIONS,
  normalizePermissions,
  type Permission,
} from "@/lib/permissions";
import type { RoleDefinition } from "@/lib/roles";
import { emsDb, queryRows } from "@/lib/server-db";

/**
 * Vai trò tài khoản quản trị và ma trận quyền của từng vai trò (bảng `roles`).
 * Admin không lưu ở đây: luôn đủ quyền, không sửa / xoá được. Tài khoản gắn vai trò qua accounts.role = roles.id.
 */

type Row = Record<string, unknown>;

let rolesReady: Promise<void> | null = null;

export function ensureRolesSchema() {
  if (!rolesReady) {
    rolesReady = (async () => {
      const existed = await queryRows<Row>("SHOW TABLES LIKE 'roles'");
      await emsDb.query(
        `CREATE TABLE IF NOT EXISTS roles (
           id VARCHAR(64) NOT NULL,
           name VARCHAR(120) NOT NULL,
           description VARCHAR(255) NULL,
           permissions_json LONGTEXT NULL,
           created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
           updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
           PRIMARY KEY (id)
         ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      );
      // Lần đầu tạo bảng: thêm sẵn vai trò Manage với đúng quyền cũ (xoá đi rồi thì không tự tạo lại).
      if (!existed.length) {
        await emsDb.execute(
          `INSERT IGNORE INTO roles (id, name, description, permissions_json) VALUES (?, ?, ?, ?)`,
          [
            "Manage",
            "Manage",
            "Quản trị theo dự án được giao",
            JSON.stringify(DEFAULT_MANAGE_PERMISSIONS),
          ],
        );
      }
    })().catch((error) => {
      rolesReady = null;
      throw error;
    });
  }
  return rolesReady;
}

function parsePermissions(value: unknown): Permission[] {
  if (typeof value !== "string" || !value.trim()) return [];
  try {
    return normalizePermissions(JSON.parse(value));
  } catch {
    return [];
  }
}

// Bộ nhớ đệm ngắn cho phiên đăng nhập (mỗi request đều cần quyền của vai trò).
let cache: { at: number; roles: Map<string, { name: string; permissions: Permission[] }> } | null = null;
const CACHE_MS = 15_000;

async function roleMap() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.roles;
  await ensureRolesSchema();
  const rows = await queryRows<Row>("SELECT id, name, permissions_json AS permissions FROM roles");
  const roles = new Map<string, { name: string; permissions: Permission[] }>();
  for (const row of rows) {
    roles.set(String(row.id), { name: String(row.name ?? row.id), permissions: parsePermissions(row.permissions) });
  }
  cache = { at: Date.now(), roles };
  return roles;
}

/** Quyền + tên hiển thị của vai trò (Admin = đủ quyền). Vai trò không còn tồn tại = không có quyền nào. */
export async function resolveRole(role: string | null | undefined): Promise<{ name: string; permissions: Permission[] }> {
  const id = normalizeAccountRole(role);
  if (id === ADMIN_ROLE_ID) return { name: "Admin", permissions: [...ALL_PERMISSIONS] };
  const found = (await roleMap()).get(id);
  return found ?? { name: id, permissions: [] };
}

export async function roleExists(role: string) {
  const id = normalizeAccountRole(role);
  return id === ADMIN_ROLE_ID || (await roleMap()).has(id);
}

export async function listRoles(): Promise<RoleDefinition[]> {
  await ensureRolesSchema();
  const [rows, counts] = await Promise.all([
    queryRows<Row>("SELECT id, name, description, permissions_json AS permissions FROM roles ORDER BY created_at, name"),
    queryRows<Row>("SELECT role, COUNT(*) AS total FROM accounts GROUP BY role"),
  ]);
  const used = new Map<string, number>();
  for (const row of counts) {
    const id = normalizeAccountRole(String(row.role ?? ""));
    used.set(id, (used.get(id) ?? 0) + Number(row.total ?? 0));
  }
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.name ?? row.id),
    description: String(row.description ?? ""),
    permissions: parsePermissions(row.permissions),
    accountCount: used.get(String(row.id)) ?? 0,
  }));
}

export class RoleError extends Error {}

export async function saveRole(input: Row): Promise<RoleDefinition[]> {
  await ensureRolesSchema();
  const name = String(input.name ?? "").trim().slice(0, 120);
  if (!name) throw new RoleError("Vui lòng nhập tên vai trò.");
  if (normalizeAccountRole(name) === ADMIN_ROLE_ID) throw new RoleError("Tên Admin dành cho vai trò toàn quyền.");
  let id = String(input.id ?? "").trim().slice(0, 64);
  if (id === ADMIN_ROLE_ID) throw new RoleError("Không sửa được vai trò Admin.");
  const duplicate = await queryRows<Row>("SELECT id FROM roles WHERE LOWER(name) = LOWER(?) AND id <> ? LIMIT 1", [
    name,
    id || "",
  ]);
  if (duplicate.length) throw new RoleError(`Đã có vai trò tên "${name}".`);
  if (id && !(await queryRows<Row>("SELECT id FROM roles WHERE id = ? LIMIT 1", [id])).length) {
    throw new RoleError("Vai trò không tồn tại (có thể vừa bị xoá).");
  }
  if (!id) id = `role-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  await emsDb.execute(
    `INSERT INTO roles (id, name, description, permissions_json) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description), permissions_json = VALUES(permissions_json)`,
    [
      id,
      name,
      String(input.description ?? "").trim().slice(0, 255) || null,
      JSON.stringify(normalizePermissions(input.permissions)),
    ],
  );
  cache = null;
  return listRoles();
}

export async function deleteRole(id: string): Promise<RoleDefinition[]> {
  await ensureRolesSchema();
  if (!id || id === ADMIN_ROLE_ID) throw new RoleError("Không xoá được vai trò Admin.");
  const roles = await listRoles();
  const target = roles.find((role) => role.id === id);
  if (!target) throw new RoleError("Vai trò không tồn tại.");
  if (target.accountCount > 0) {
    throw new RoleError(
      `Vai trò "${target.name}" đang có ${target.accountCount} tài khoản. Đổi vai trò các tài khoản đó trước khi xoá.`,
    );
  }
  await emsDb.execute("DELETE FROM roles WHERE id = ?", [id]);
  cache = null;
  return listRoles();
}
