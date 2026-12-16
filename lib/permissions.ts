import type { AuthSession } from "@/lib/auth";
import { normalizeAccountRole } from "@/lib/accounts";

/**
 * Ma trận phân quyền: mỗi quyền = <chức năng>.<thao tác> (VD "devices.update").
 * Vai trò Admin luôn đủ mọi quyền (không lưu, không sửa được). Các vai trò khác lưu danh sách quyền trong bảng
 * `roles` (trang Cấu hình website → Cấu hình phân quyền, chỉ Admin vào được); phiên đăng nhập mang theo danh sách đó.
 */
export type PermissionAction = "view" | "create" | "update" | "delete";

export const PERMISSION_ACTIONS: { id: PermissionAction; label: string }[] = [
  { id: "view", label: "Xem" },
  { id: "create", label: "Thêm" },
  { id: "update", label: "Sửa" },
  { id: "delete", label: "Xoá" },
];

export const PERMISSION_MODULES = [
  {
    id: "projects",
    label: "Dự án",
    description: "Danh sách dự án, tạo / sửa / xoá dự án và các mục cấu hình trong dự án",
    actions: ["view", "create", "update", "delete"],
  },
  {
    id: "devices",
    label: "Danh sách đồng hồ",
    description: "Đồng hồ (thiết bị), serial, hàm nhận dữ liệu từ gateway",
    actions: ["view", "create", "update", "delete"],
  },
  {
    id: "gateway",
    label: "Danh sách Gateway",
    description: "Theo dõi gateway, gói tin, ngưỡng đồng bộ xuống gateway",
    actions: ["view", "update"],
  },
  {
    id: "emissionFactors",
    label: "Hệ số phát thải",
    description: "Hệ số phát thải và thư viện công thức nguồn phát thải",
    actions: ["view", "create", "update", "delete"],
  },
  {
    id: "meterTypes",
    label: "Cấu hình loại đồng hồ (MT)",
    description: "Loại điểm đo và mã nhận dạng MT",
    actions: ["view", "create", "update", "delete"],
  },
  {
    id: "libraries",
    label: "Thư viện mẫu",
    description: "Thư viện đồng hồ (MM), cảnh báo, chi phí, báo cáo",
    actions: ["view", "create", "update", "delete"],
  },
  {
    id: "users",
    label: "Quản trị người dùng",
    description: "Tài khoản quản trị, giao dự án cho người quản lý",
    actions: ["view", "create", "update", "delete"],
  },
  {
    id: "notifications",
    label: "Cấu hình thông báo",
    description: "Tài khoản gửi Email / Telegram / Zalo / SMS (chứa mật khẩu dịch vụ)",
    actions: ["view", "update"],
  },
] as const satisfies readonly { id: string; label: string; description: string; actions: readonly PermissionAction[] }[];

export type PermissionModuleId = (typeof PERMISSION_MODULES)[number]["id"];
export type Permission = `${PermissionModuleId}.${PermissionAction}`;

/** Mọi quyền hợp lệ (theo thao tác mà từng chức năng có). */
export const ALL_PERMISSIONS: Permission[] = PERMISSION_MODULES.flatMap((module) =>
  module.actions.map((action) => `${module.id}.${action}` as Permission),
);

export function isPermission(value: unknown): value is Permission {
  return typeof value === "string" && (ALL_PERMISSIONS as string[]).includes(value);
}

/** Chuẩn hoá danh sách quyền: bỏ quyền lạ; có Thêm / Sửa / Xoá thì tự có Xem của chức năng đó. */
export function normalizePermissions(values: unknown): Permission[] {
  const picked = new Set((Array.isArray(values) ? values : []).filter(isPermission));
  for (const permission of [...picked]) {
    const [moduleId] = permission.split(".");
    picked.add(`${moduleId}.view` as Permission);
  }
  return ALL_PERMISSIONS.filter((permission) => picked.has(permission));
}

/** Quyền mặc định của vai trò Manage (bằng quyền cũ: mọi chức năng trừ người dùng và cấu hình thông báo). */
export const DEFAULT_MANAGE_PERMISSIONS: Permission[] = ALL_PERMISSIONS.filter(
  (permission) => !permission.startsWith("users.") && !permission.startsWith("notifications."),
);

export const ADMIN_ROLE_ID = "Admin";

/** Quyền của một vai trò khi phiên chưa mang danh sách quyền (phiên cũ): Admin đủ, Manage theo mặc định. */
export function permissionsForRole(role: string | undefined | null): Permission[] {
  if (!role) return [];
  const normalized = normalizeAccountRole(role);
  if (normalized === ADMIN_ROLE_ID) return [...ALL_PERMISSIONS];
  if (normalized === "Manage") return [...DEFAULT_MANAGE_PERMISSIONS];
  return [];
}

export function isAdminRole(session: AuthSession | null | undefined) {
  if (!session || session.portal !== "admin") return false;
  return normalizeAccountRole(session.role) === ADMIN_ROLE_ID;
}

export function hasPermission(session: AuthSession | null | undefined, permission: Permission) {
  if (!session || session.portal !== "admin") return false;
  if (isAdminRole(session)) return true;
  const list = Array.isArray(session.permissions) ? session.permissions : permissionsForRole(session.role);
  return list.includes(permission);
}

/** Có ít nhất một trong các quyền. */
export function hasAnyPermission(session: AuthSession | null | undefined, permissions: Permission[]) {
  return permissions.some((permission) => hasPermission(session, permission));
}

/** Cấp bậc vai trò: Admin cao nhất, mọi vai trò khác ngang nhau. */
export function roleRank(role: string | undefined | null) {
  if (!role) return 0;
  return normalizeAccountRole(role) === ADMIN_ROLE_ID ? 2 : 1;
}

/**
 * Chỉ người có cấp CAO HƠN mới được đổi vai trò hoặc xoá một tài khoản.
 * Không ai tự hạ cấp / tự xoá chính mình, và người cùng cấp không sửa vai trò của nhau.
 */
export function canManageAccountRole(
  session: AuthSession | null | undefined,
  target: { id: string; role: string } | null | undefined,
) {
  if (!session || session.portal !== "admin" || !target) return false;
  if (session.userId === target.id) return false;
  return roleRank(session.role) > roleRank(target.role);
}

/** Kiểm tra tài khoản quản trị có quyền truy cập vào dự án cụ thể hay không (vai trò khác Admin: dự án được giao). */
export function canAccessAdminProject(
  session: AuthSession | null | undefined,
  projectId: string | undefined | null,
) {
  if (!session || session.portal !== "admin" || !projectId) return false;
  if (isAdminRole(session)) return true;
  return Array.isArray(session.managedProjectIds) && session.managedProjectIds.includes(projectId);
}

function extractAdminProjectId(pathname: string): string | null {
  const editMatch = pathname.match(/^\/sua-du-an\/([^/]+)/);
  if (editMatch?.[1]) return decodeURIComponent(editMatch[1]);
  const configMatch = pathname.match(/^\/chinh-sua-du-an\/([^/]+)/);
  if (configMatch?.[1]) return decodeURIComponent(configMatch[1]);
  return null;
}

/** Trang chỉ dành cho Admin (không phân quyền được). */
export function isAdminOnlyPath(pathname: string) {
  const under = (base: string) => pathname === base || pathname.startsWith(`${base}/`);
  if (under("/cau-hinh/phan-quyen")) return true;
  if (under("/tai-khoan/phan-quyen")) return true;
  // Cấu hình website: chung + phân quyền chỉ Admin; riêng tab thông báo theo quyền Cấu hình thông báo.
  return under("/cau-hinh/website") && !under("/cau-hinh/website/thong-bao");
}

/** Quyền tối thiểu để mở từng khu vực quản trị. */
export function permissionForPath(pathname: string): Permission | null {
  const under = (base: string) => pathname === base || pathname.startsWith(`${base}/`);
  if (under("/tai-khoan")) return "users.view";
  if (under("/tao-du-an")) return "projects.create";
  if (pathname.startsWith("/sua-du-an/") || pathname.startsWith("/chinh-sua-du-an/")) return "projects.update";
  if (under("/gateway")) return "gateway.view";
  if (under("/thiet-bi")) return "devices.view";
  if (under("/cau-hinh/thong-bao") || under("/cau-hinh/website/thong-bao")) return "notifications.view";
  if (under("/cau-hinh/nguon-phat-thai")) return "emissionFactors.view";
  if (under("/cau-hinh/loai-diem-do")) return "meterTypes.view";
  if (under("/cau-hinh")) return "libraries.view";
  if (under("/he-so-phat-thai")) return "emissionFactors.view";
  return null;
}

export function canAccessPath(session: AuthSession | null | undefined, pathname: string) {
  if (isAdminOnlyPath(pathname)) return isAdminRole(session);
  const required = permissionForPath(pathname);
  if (required && !hasPermission(session, required)) return false;
  const targetProjectId = extractAdminProjectId(pathname);
  if (targetProjectId && !canAccessAdminProject(session, targetProjectId)) {
    return false;
  }
  return true;
}
