import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import type { AuthSession } from "@/lib/auth";
import { canEditCustomerConfig, normalizeCustomerRole } from "@/lib/customer-accounts";
import { canAccessAdminProject, hasAnyPermission, hasPermission, isAdminRole } from "@/lib/permissions";
import { loadServerSession } from "@/lib/server-auth";
import { queryRows } from "@/lib/server-db";

/**
 * Cổng kiểm soát truy cập chung của API: MẶC ĐỊNH CHẶN. Tài nguyên / thao tác không khai báo ở đây chỉ Admin gọi được.
 * - Chưa đăng nhập: 401, trừ thông tin công khai của trang đăng nhập (project-public).
 * - Tài khoản khách hàng: chỉ dự án của mình; ghi cần quyền "Admin" / "Xem và chỉnh sửa".
 * - Tài khoản quản trị khác Admin: chỉ dự án được giao, theo ma trận phân quyền.
 * Các nhánh trong route vẫn kiểm tra thêm quyền chi tiết của từng thao tác.
 */

type Row = Record<string, unknown>;
type Method = "GET" | "POST" | "DELETE";

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export function unauthorized() {
  return Response.json({ error: "Phiên đăng nhập đã hết. Vui lòng đăng nhập lại." }, { status: 401 });
}
export function denied(message = "Bạn không có quyền thực hiện thao tác này.") {
  return Response.json({ error: message }, { status: 403 });
}

export function canReadProject(session: AuthSession | null, projectId: string) {
  if (!session || !projectId) return false;
  if (session.portal === "admin") return canAccessAdminProject(session, projectId);
  return session.projectId === projectId;
}

export function canWriteProject(session: AuthSession | null, projectId: string) {
  if (!session || !canReadProject(session, projectId)) return false;
  if (session.portal === "admin") return hasPermission(session, "projects.update");
  return canEditCustomerConfig(session, projectId);
}

async function one(sql: string, params: string[]) {
  return (await queryRows<Row>(sql, params))[0];
}

/**
 * Cấp của tài khoản khách hàng: Admin (kể cả tài khoản gốc cus-…) = 3, Xem và chỉnh sửa = 2, Chỉ xem = 1.
 * Vai trò để trống được lưu thành Admin nên cũng tính là cấp Admin.
 */
export function customerLevel(role: unknown, id: string, projectId: string) {
  const raw = text(role).trim();
  if (!raw || id === `cus-${projectId}`) return 3;
  const normalized = normalizeCustomerRole(raw, false);
  return normalized === "Admin" ? 3 : normalized === "Xem và chỉnh sửa" ? 2 : 1;
}

function sessionCustomerLevel(session: AuthSession) {
  return customerLevel(session.role || "Chỉ xem", session.userId, session.projectId ?? "");
}

async function customerAccountWrite(
  session: AuthSession,
  id: string,
  projectId: string | null,
  role?: unknown,
  remove = false,
): Promise<boolean> {
  const existing = id
    ? await one("SELECT project_id AS projectId, role FROM customer_accounts WHERE id = ? LIMIT 1", [id])
    : undefined;
  // Sửa / xoá: dự án hiện tại của tài khoản. Thêm hoặc chuyển dự án: cả dự án đích.
  const scopes = [existing ? text(existing.projectId) : "", projectId ?? ""].filter(Boolean);
  if (!scopes.length) return false;
  if (session.portal === "admin") return scopes.every((scope) => canWriteProject(session, scope));
  if (scopes.some((scope) => scope !== session.projectId)) return false;
  const mine = sessionCustomerLevel(session);
  const scope = session.projectId ?? "";
  // Tài khoản của chính mình: được sửa (tên, email, mật khẩu) nhưng không tự đổi quyền, không tự xoá.
  if (id === session.userId) {
    if (remove || !existing) return false;
    return role === undefined || customerLevel(role, id, scope) === customerLevel(existing.role, id, scope);
  }
  // Tài khoản gốc của dự án đúng bằng mã cus-<dự án>: chỉ chính nó sửa được. Tài khoản nhánh có mã cus-<dự án>-<số>
  // (cùng tiền tố "cus-") nên không được coi là tài khoản gốc, nếu không khách không tạo / xoá được tài khoản nhánh.
  if (id === `cus-${scope}`) return false;
  // Tạo mới: chỉ mã thuộc dự án của mình, không chiếm trước mã gốc của dự án khác.
  if (!existing && !id.startsWith(`cus-${scope}-`)) return false;
  // Tài khoản khác: chỉ thêm / sửa / xoá tài khoản cấp THẤP hơn mình (không đụng người cùng cấp hoặc cấp trên)
  // và chỉ gán quyền thấp hơn mình. Chỉ xem không quản lý tài khoản khác.
  if (mine < 2) return false;
  if (existing && customerLevel(existing.role, id, scope) >= mine) return false;
  if (role !== undefined && customerLevel(role, id, scope) >= mine) return false;
  return true;
}

async function projectsWrite(session: AuthSession, body: Row): Promise<boolean> {
  const items = (Array.isArray(body.items) ? body.items : [body]) as Row[];
  for (const item of items) {
    const id = text(item?.id);
    if (!id) return false;
    const existing = await one("SELECT id FROM projects WHERE id = ? LIMIT 1", [id]);
    if (existing && !canAccessAdminProject(session, id)) return false;
  }
  return true;
}

/** "Hàm nhận dữ liệu" của đồng hồ: chỉ đồng hồ đang gắn ở dự án mà người này được sửa. */
async function deviceRegistersWrite(session: AuthSession, deviceId: string): Promise<boolean> {
  if (!deviceId) return false;
  const rows = await queryRows<Row>(
    `SELECT DISTINCT mp.project_id AS projectId
       FROM devices d
       JOIN meter_points mp
         ON mp.device_id = d.id
         OR (TRIM(COALESCE(mp.serial_number, '')) <> '' AND TRIM(mp.serial_number) = TRIM(d.serial_number))
      WHERE d.id = ?`,
    [deviceId],
  );
  return rows.length > 0 && rows.every((row) => canWriteProject(session, text(row.projectId)));
}

const ANY_SIGNED_IN = new Set([
  "projects",
  "devices",
  "meter-types",
  "meter-models",
  "gateway-protocol-versions",
  "emission-factors",
  "ghg-templates",
  "report-templates",
  "customer-accounts",
  "alarm-codes",
]);
const STAFF_READ = new Set([
  "accounts",
  "roles",
  "project-telemetry",
  "project-managers",
  "notification-settings",
  "telegram-chats",
  "notification-test",
  "notifications",
  "alert-library",
  "cost-library",
  "meter-replacements",
]);
const PROJECT_SCOPED = new Set([
  "client-meters",
  "ghg-sources",
  "alert-events",
  "meter-readings",
  "diagram-states",
  "project-settings",
]);
const STAFF_WRITE = new Set([
  "accounts",
  "roles",
  "emission-factors",
  "meter-types",
  "meter-models",
  "ghg-templates",
  "report-templates",
  "alert-library",
  "cost-library",
  "alarm-codes",
  "notification-settings",
  "notification-test",
  "telegram-chats",
  "notifications",
  "project-deletions",
  "project-managers",
  "meter-replacements",
]);

async function allowed(
  session: AuthSession,
  resource: string,
  method: Method,
  query: URLSearchParams,
  body: Row,
): Promise<boolean> {
  const staff = session.portal === "admin";
  const projectId = method === "POST" ? text(body.projectId) : text(query.get("projectId"));

  if (method === "GET") {
    if (resource === "customer-accounts" && projectId) return canReadProject(session, projectId);
    if (ANY_SIGNED_IN.has(resource)) return true;
    if (STAFF_READ.has(resource)) {
      return staff && (resource !== "accounts" || hasPermission(session, "users.view"));
    }
    if (resource === "meter-readings" && !projectId) {
      const point = await one("SELECT project_id AS projectId FROM meter_points WHERE id = ? LIMIT 1", [
        text(query.get("meterPointId")),
      ]);
      return canReadProject(session, text(point?.projectId));
    }
    return PROJECT_SCOPED.has(resource) && canReadProject(session, projectId);
  }

  if (method === "POST") {
    if (resource === "projects") return staff && projectsWrite(session, body);
    if (resource === "devices") {
      if (body.registersOnly !== true) return staff;
      // Người quản lý kho đồng hồ sửa được mọi đồng hồ; người khác chỉ đồng hồ của dự án mình.
      return (staff && hasPermission(session, "devices.update")) || deviceRegistersWrite(session, text(body.id));
    }
    if (resource === "customer-accounts") return customerAccountWrite(session, text(body.id), projectId, body.role ?? "");
    if (resource === "client-meters") {
      if (!canWriteProject(session, projectId)) return false;
      // Mã điểm đo của dự án khác: không cho ghi đè.
      const ids = (Array.isArray(body.meters) ? (body.meters as Row[]) : []).map((meter) => text(meter?.id)).filter(Boolean);
      if (!ids.length) return true;
      const foreign = await queryRows<Row>(
        `SELECT id FROM meter_points WHERE project_id <> ? AND id IN (${ids.map(() => "?").join(",")}) LIMIT 1`,
        [projectId, ...ids],
      );
      return foreign.length === 0;
    }
    if (resource === "meter-readings") return false;
    if (PROJECT_SCOPED.has(resource)) return canWriteProject(session, projectId);
    return STAFF_WRITE.has(resource) && staff;
  }

  const id = text(query.get("id"));
  if (resource === "diagram-states") return canWriteProject(session, projectId);
  if (resource === "ghg-sources") {
    const row = await one("SELECT project_id AS projectId FROM ghg_emission_sources WHERE id = ? LIMIT 1", [id]);
    return canWriteProject(session, text(row?.projectId));
  }
  if (resource === "customer-accounts") {
    // Xoá tài khoản gốc của dự án (cus-<dự án>): chỉ nhân viên quản trị. Tài khoản nhánh: theo cấp như khi sửa.
    const row = await one("SELECT project_id AS projectId FROM customer_accounts WHERE id = ? LIMIT 1", [id]);
    if (row && id === `cus-${text(row.projectId)}`) return staff && customerAccountWrite(session, id, null);
    return customerAccountWrite(session, id, null, undefined, true);
  }
  return (
    staff &&
    ["accounts", "roles", "projects", "devices", "emission-factors", "meter-types", "meter-models", "ghg-templates", "report-templates"].includes(
      resource,
    )
  );
}

/** Kiểm tra một lời gọi /api/ems. Trả về Response khi bị chặn, hoặc phiên đăng nhập khi được phép. */
export async function authorizeEms(
  resource: string,
  method: Method,
  query: URLSearchParams,
  body: Row = {},
): Promise<{ response: Response; session?: undefined } | { response?: undefined; session: AuthSession | null }> {
  if (resource === "project-public" && method === "GET") return { session: null };
  const session = await loadServerSession({ cached: method === "GET" });
  if (!session) return { response: unauthorized() };
  if (isAdminRole(session)) return { session };
  if (!(await allowed(session, resource, method, query, body))) return { response: denied() };
  return { session };
}

/** Lọc danh sách dùng chung theo phạm vi của người gọi (Admin: giữ nguyên). */
export function filterForSession(resource: string, session: AuthSession | null, data: unknown): unknown {
  if (!session || isAdminRole(session) || !Array.isArray(data)) return data;
  const rows = data as Row[];
  switch (resource) {
    case "projects":
      return rows.filter((row) => canReadProject(session, text(row.id)));
    case "customer-accounts": {
      const visible = rows.filter((row) => canReadProject(session, text(row.projectId)));
      if (session.portal === "admin") return visible;
      // Khách hàng không thấy tài khoản cấp cao hơn mình (VD Xem và chỉnh sửa không thấy Admin), cũng không thấy
      // tài khoản nào còn dùng mật khẩu ban đầu.
      const mine = sessionCustomerLevel(session);
      return visible
        .filter((row) => customerLevel(row.role, text(row.id), text(row.projectId)) <= mine)
        .map((row) => {
          const shown = { ...row };
          delete shown.defaultPassword;
          return shown;
        });
    }
    case "project-telemetry":
      return rows.filter((row) => canReadProject(session, text(row.projectId)));
    case "alert-events":
      // Cảnh báo gateway chưa gắn điểm đo nào: không thuộc riêng dự án này.
      return rows.filter((row) => !text(row.id).startsWith("GW-ALM-") || Boolean(row.meterPointId));
    case "devices": {
      if (session.portal === "admin") return data;
      // Khách hàng: đồng hồ của dự án mình hoặc chưa gắn dự án nào; không lộ tên dự án của khách khác.
      return rows
        .filter((row) => {
          const links = Array.isArray(row.projects) ? (row.projects as Row[]) : [];
          return !links.length || links.some((link) => text(link.projectId) === session.projectId);
        })
        .map((row) => ({
          ...row,
          projects: (Array.isArray(row.projects) ? (row.projects as Row[]) : []).filter(
            (link) => text(link.projectId) === session.projectId,
          ),
        }));
    }
    case "meter-types":
      return session.portal === "admin" ? data : rows.map((row) => ({ ...row, projects: [] }));
    default:
      return data;
  }
}

/* ---------------- API gateway ---------------- */

/**
 * Server khác đồng bộ dữ liệu gateway từ server này (không có phiên đăng nhập): gửi header x-ems-sync-token trùng biến
 * môi trường GATEWAY_SYNC_TOKEN (tối thiểu 24 ký tự; không đặt = tắt). Chỉ đọc, không kèm mật khẩu WiFi / khoá HMAC.
 */
export function hasSyncToken(headers: Headers) {
  const expected = process.env.GATEWAY_SYNC_TOKEN?.trim() ?? "";
  const provided = headers.get("x-ems-sync-token")?.trim() ?? "";
  if (expected.length < 24 || !provided) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(expected), digest(provided));
}

export async function authorizeGatewaySeries(headers: Headers, projectId: string): Promise<Response | null> {
  if (hasSyncToken(headers)) return null;
  const session = await loadServerSession({ cached: true });
  if (!session) return unauthorized();
  return canReadProject(session, projectId) ? null : denied();
}

export type ConsoleAccess = { secrets: boolean; packets: boolean };

/** Quyền xem trang gateway: bí mật (WiFi / HMAC) chỉ người được Sửa gateway; gói tin chỉ người được Xem gateway. */
export async function authorizeGatewayConsole(headers: Headers): Promise<{ response: Response } | ConsoleAccess> {
  if (hasSyncToken(headers)) return { secrets: false, packets: true };
  const session = await loadServerSession({ cached: true });
  if (!session) return { response: unauthorized() };
  if (!hasAnyPermission(session, ["gateway.view", "projects.update", "libraries.view"])) return { response: denied() };
  return { secrets: hasPermission(session, "gateway.update"), packets: hasPermission(session, "gateway.view") };
}

/** Xem giá trị tức thời / cảnh báo / ngưỡng gateway của RIÊNG một dự án (trang Cảnh báo của dự án). */
export async function authorizeProjectGatewayRead(projectId: string): Promise<Response | null> {
  const session = await loadServerSession({ cached: true });
  if (!session) return unauthorized();
  return canReadProject(session, projectId) ? null : denied();
}

export async function authorizeGatewayWrite(body: Row): Promise<Response | null> {
  const session = await loadServerSession();
  if (!session) return unauthorized();
  const action = text(body.action);
  // Ngưỡng theo dự án: chỉ ghi cho đồng hồ của dự án, người được sửa dự án đó.
  if (action === "project-threshold" || action === "project-clear-threshold") {
    return canWriteProject(session, text(body.projectId)) ? null : denied();
  }
  if (hasPermission(session, "gateway.update")) return null;
  if (action === "threshold" || action === "delete-threshold" || action === "clear-threshold") {
    // Trang cảnh báo trong Sửa dự án đồng bộ ngưỡng xuống gateway.
    if (hasPermission(session, "projects.update")) return null;
    // Khách hàng: chỉ đặt ngưỡng cho đúng đồng hồ thuộc dự án của mình.
    const serial = text(body.meterId);
    if ((action === "threshold" || action === "clear-threshold") && session.portal === "customer" && serial && !text(body.gatewayId)) {
      const projectId = session.projectId ?? "";
      if (!canWriteProject(session, projectId)) return denied();
      const rows = await queryRows<Row>(
        `SELECT mp.serial_number AS pointSerial, d.serial_number AS deviceSerial
           FROM meter_points mp LEFT JOIN devices d ON d.id = mp.device_id
          WHERE mp.project_id = ?`,
        [projectId],
      );
      const clean = (value: unknown) => text(value).replace(/^SN:\s*/i, "").toLowerCase();
      if (rows.some((row) => [row.pointSerial, row.deviceSerial].some((item) => clean(item) === clean(serial)))) return null;
    }
  }
  return denied();
}
