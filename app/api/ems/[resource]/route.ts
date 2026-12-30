import { createHash } from "node:crypto";
import { alertGapOfProject, forgetAlertDelays } from "@/lib/server-alert-delay";
import { alarmCodeDef, alarmTimeOr, alarmTypeDef, alarmTypeName } from "@/lib/alarm-codes";
import { directionOfMessage, durationText, hourlyRecordStart, mergeExceedances, type ExceedRecord } from "@/lib/alert-merge";
import { getAlarmCodeConfig, saveAlarmCodeConfig } from "@/lib/server-alarm-codes";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { NextRequest } from "next/server";
import { normalizeAccountRole } from "@/lib/accounts";
import { DEFAULT_PASSWORD } from "@/lib/auth-constants";
import {
  ensureGatewaySchema,
  getProjectMeterSegments,
  getProjectsListTelemetry,
  invalidateMeterRegistry,
} from "@/lib/gateway-store";
import { compressedJson } from "@/lib/server-json";
import { PROTOCOL_VERSION } from "@/lib/gateway-protocol";
import {
  canAccessAdminProject,
  canManageAccountRole,
  hasPermission,
  isAdminRole,
  type Permission,
  type PermissionModuleId,
} from "@/lib/permissions";
import { authorizeEms, filterForSession } from "@/lib/server-access";
import { SiteError, readSiteInfo, saveSite } from "@/lib/server-site";
import { RELEASES } from "@/lib/changelog";
import { getServerResources } from "@/lib/server-resources";
import {
  LoginGuardError,
  loginGuardState,
  releaseAttempt,
  reserveAttempt,
  saveLoginGuardSettings,
  unblockLogin,
  waitText,
  type GuardResult,
} from "@/lib/server-login-guard";
import { deleteRole, listRoles, resolveRole, roleExists, RoleError, saveRole } from "@/lib/server-roles";
import { ensureAccountProjectsSchema, ensureCustomerAccountsSchema, getServerSession, requirePermission } from "@/lib/server-auth";
import {
  dismissResetSuspect,
  listMeterReplacements,
  MeterReplacementError,
  recordMeterReplacement,
  undoMeterReplacement,
} from "@/lib/server-meter-replacement";
import { emsDb, jsonField, queryRows } from "@/lib/server-db";
import {
  deleteReportTemplate,
  listReportTemplates,
  ReportTemplateError,
  saveReportTemplate,
} from "@/lib/server-report-templates";
import {
  ensureNotifierSchema,
  getMaskedSettings,
  listDeliveries,
  listTelegramChats,
  saveSettings as saveNotificationSettings,
  sendTestNotification,
  type NotificationChannel,
} from "@/lib/server-notifier";
import {
  ensureAlertEventsSchema,
  ensureProjectSettingsTable,
  evaluateProjectAlerts,
  resetAlertEvalThrottle,
} from "@/lib/server-alert-engine";
import {
  ensureProjectManagerSchema,
  getProjectManagerState,
  setProjectManager,
  syncProjectContact,
} from "@/lib/server-project-manager";
import { vietnamNow } from "@/lib/vietnam-time";
import {
  CatalogUserError,
  assertTypeCodeAvailable,
  assertTypeDeletable,
  assertTypeEditable,
  meterTypeProjectUsage,
  deleteMeterModel,
  ensureMeterCatalogSchema,
  invalidateCatalogCache,
  listMeterModels,
  parseTypeCode,
  saveMeterModel,
} from "@/lib/server-meter-catalog";
import {
  addProjectEvent,
  decideProjectDeletion,
  ensureProjectEventsSchema,
  listNotifications,
  markNotificationsSeen,
  pendingDeletionsByProject,
  ProjectEventError,
  requestProjectDeletion,
} from "@/lib/server-project-events";
import {
  decideDataPurge,
  estimateDataPurge,
  listDataPurges,
  processDataPurges,
  requestDataPurge,
} from "@/lib/server-data-purge";
import { isMeterTypeColor, isMeterTypeIcon } from "@/lib/meter-type-style";

type Params = { params: Promise<{ resource: string }> };
type Row = Record<string, any>;

const RESOURCE_NAMES = new Set([
  "accounts",
  "roles",
  "customer-accounts",
  "projects",
  "devices",
  "meter-types",
  "meter-models",
  "gateway-protocol-versions",
  "client-meters",
  "emission-factors",
  "ghg-sources",
  "ghg-templates",
  "alert-events",
  "meter-readings",
  "diagram-states",
  "project-settings",
  "project-telemetry",
  "project-managers",
  "notification-settings",
  "notification-test",
  "telegram-chats",
  "notifications",
  "project-deletions",
  "data-purges",
  "alert-library",
  "cost-library",
  "alarm-codes",
  "meter-replacements",
  "report-templates",
  "project-public",
  "login-guard",
  "site-settings",
  "changelog",
  "server-resources",
]);

/** Lỗi nghiệp vụ: thông điệp được trả nguyên văn cho người dùng với HTTP 400. */
class UserFacingError extends Error {}

function normalizeSerial(value: unknown) {
  return asString(value).trim().replace(/^SN:\s*/i, "");
}

type SerialConflict = { serial: string; projectId: string; projectName: string; pointName: string; pointCode: string };

/**
 * Điểm đo ở dự án KHÁC đang dùng các số serial này (serial nhập tay, hoặc serial của thiết bị nếu để trống).
 * Một serial chỉ được gắn với một dự án để dữ liệu gateway không bị lẫn giữa các dự án.
 */
async function findSerialConflicts(projectId: string, serials: unknown[]): Promise<SerialConflict[]> {
  const wanted = [...new Set(serials.map(normalizeSerial).filter(Boolean))];
  if (!wanted.length) return [];
  const variants = [...new Set(wanted.flatMap((serial) => [serial, `SN: ${serial}`, `SN:${serial}`]))];
  const marks = variants.map(() => "?").join(", ");
  const rows = await queryRows<Row>(
    `SELECT mp.project_id AS projectId, COALESCE(p.name, mp.project_id) AS projectName,
            mp.name AS pointName, mp.code AS pointCode,
            COALESCE(NULLIF(TRIM(mp.serial_number), ''), d.serial_number) AS serial
       FROM meter_points mp
       LEFT JOIN devices d ON d.id = mp.device_id
       LEFT JOIN projects p ON p.id = mp.project_id
      WHERE mp.project_id <> ?
        AND (TRIM(mp.serial_number) IN (${marks})
             OR (COALESCE(TRIM(mp.serial_number), '') = '' AND d.serial_number IN (${marks})))
      LIMIT 50`,
    [projectId, ...variants, ...variants],
  );
  const wantedKeys = new Set(wanted.map((serial) => serial.toLowerCase()));
  return rows
    .map((row) => ({
      serial: normalizeSerial(row.serial),
      projectId: asString(row.projectId),
      projectName: asString(row.projectName),
      pointName: asString(row.pointName),
      pointCode: asString(row.pointCode),
    }))
    .filter((row) => wantedKeys.has(row.serial.toLowerCase()));
}

function serialConflictMessage(conflict: SerialConflict) {
  const point = conflict.pointName || conflict.pointCode;
  return `Số serial "${conflict.serial}" đã được dùng ở dự án "${conflict.projectName}"${point ? ` (điểm đo "${point}")` : ""}.`;
}

function badRequest(message: string) {
  return Response.json({ error: message }, { status: 400 });
}

function forbidden(message = "Không có quyền thực hiện thao tác này.") {
  return Response.json({ error: message }, { status: 403 });
}

function serverError(error: unknown) {
  if (
    error instanceof UserFacingError ||
    error instanceof ProjectEventError ||
    error instanceof CatalogUserError ||
    error instanceof ReportTemplateError
  ) {
    return Response.json({ error: error.message }, { status: 400 });
  }
  const sqlMessage =
    typeof error === "object" && error && "sqlMessage" in error
      ? String((error as { sqlMessage?: string }).sqlMessage ?? "")
      : "";
  const code = typeof error === "object" && error && "code" in error ? String((error as { code?: string }).code) : "";
  const message = error instanceof Error ? error.message : "";
  const detail = `${sqlMessage} ${message}`;
  console.error("EMS API error", { code, message, sqlMessage, error });
  if (
    detail.includes("uq_accounts_username") ||
    detail.includes("uq_customer_accounts_username")
  ) {
    return Response.json({ error: "Tên người dùng này đã tồn tại trên hệ thống." }, { status: 400 });
  }
  if (
    detail.includes("uq_accounts_email") ||
    detail.includes("uq_customer_accounts_email")
  ) {
    return Response.json({ error: "Địa chỉ email này đã tồn tại trên hệ thống." }, { status: 400 });
  }
  if (code === "ER_DUP_ENTRY" || detail.includes("uq_devices_serial_number")) {
    return Response.json({ error: "Serial này đã được dùng cho loại thiết bị khác." }, { status: 400 });
  }
  if (code === "ER_DATA_TOO_LONG" || message.includes("Data too long")) {
    return Response.json({ error: "Dữ liệu quá dài, không lưu được vào database." }, { status: 400 });
  }
  if (code === "ER_NO_REFERENCED_ROW_2" || code === "ER_NO_REFERENCED_ROW") {
    return Response.json({ error: "Mã dự án không tồn tại trên database, không lưu được cấu hình." }, { status: 400 });
  }
  return Response.json({ error: "Không thể xử lý dữ liệu trên database." }, { status: 500 });
}

let deviceColumnsReady: Promise<void> | null = null;
let alertLibraryReady: Promise<void> | null = null;

/**
 * Thư viện cảnh báo dùng chung (không thuộc dự án nào): mẫu ngưỡng theo từng loại điểm đo, cùng cấu trúc
 * với alertConfig của dự án ({ categoriesByUtility, alarmsByCategory }). Dự án chép từ đây khi "Áp dụng từ thư viện".
 */
function ensureAlertLibrarySchema() {
  if (!alertLibraryReady) {
    alertLibraryReady = emsDb
      .query(
        `CREATE TABLE IF NOT EXISTS alert_library (
           id VARCHAR(32) NOT NULL,
           payload JSON NOT NULL,
           updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
           PRIMARY KEY (id)
         ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      )
      .then(() => undefined)
      .catch((error) => {
        alertLibraryReady = null;
        throw error;
      });
  }
  return alertLibraryReady;
}

/** Thư viện chi phí: lưu chung bảng alert_library (dòng id = 'cost'), payload { templates: [...] }. */
async function getCostLibrary() {
  await ensureAlertLibrarySchema();
  const [row] = await queryRows<Row>("SELECT payload FROM alert_library WHERE id = 'cost' LIMIT 1");
  return jsonField<Record<string, unknown>>(row?.payload, {});
}

async function getAlertLibrary() {
  await ensureAlertLibrarySchema();
  const [row] = await queryRows<Row>("SELECT payload FROM alert_library WHERE id = 'default' LIMIT 1");
  return jsonField<Record<string, unknown>>(row?.payload, {});
}
let ghgColumnsReady: Promise<void> | null = null;
let diagramDisplaysReady: Promise<void> | null = null;
function ensureDiagramDisplaysColumn() {
  if (!diagramDisplaysReady) {
    diagramDisplaysReady = emsDb
      .query("ALTER TABLE diagram_states ADD COLUMN displays JSON NULL AFTER viewport")
      .then(() => undefined)
      .catch(() => undefined);
  }
  return diagramDisplaysReady;
}

let emissionFactorOrderReady: Promise<void> | null = null;

/** Thứ tự hiển thị hệ số phát thải: nhóm mới nhất lên đầu, khí trong nhóm theo đúng thứ tự đã nhập. */
function ensureEmissionFactorOrdering() {
  emissionFactorOrderReady ??= (async () => {
    await emsDb
      .query("ALTER TABLE emission_factor_groups ADD COLUMN created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP")
      .catch(() => undefined);
    await emsDb
      .query("ALTER TABLE emission_factor_gases ADD COLUMN sort_order INT NOT NULL DEFAULT 0")
      .catch(() => undefined);
  })();
  return emissionFactorOrderReady;
}

let ghgTemplatesReady: Promise<void> | null = null;

/** Mẫu nguồn phát thải nhập thủ công (Cấu hình → Nguồn phát thải thủ công). */
function ensureGhgTemplatesTable() {
  ghgTemplatesReady ??= emsDb
    .query(
      `CREATE TABLE IF NOT EXISTS ghg_manual_templates (
         id VARCHAR(64) NOT NULL,
         name VARCHAR(255) NOT NULL,
         unit VARCHAR(40) NOT NULL,
         default_value DECIMAL(18,6) NULL,
         factor_group_id VARCHAR(100) NULL,
         multipliers_json LONGTEXT NULL,
         formula VARCHAR(500) NOT NULL,
         variables_json LONGTEXT NULL,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
         PRIMARY KEY (id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    )
    // Bảng đã có từ trước: thêm cột biến số liệu (A, B, C…).
    .then(() => emsDb.query("ALTER TABLE ghg_manual_templates ADD COLUMN variables_json LONGTEXT NULL").catch(() => undefined))
    .then(() => undefined)
    .catch((error) => {
      ghgTemplatesReady = null;
      throw error;
    });
  return ghgTemplatesReady;
}

async function listGhgTemplates() {
  await ensureGhgTemplatesTable();
  const rows = await queryRows<Row>(
    `SELECT id, name, unit, default_value AS defaultValue, factor_group_id AS factorGroupId,
            multipliers_json AS multipliers, formula, variables_json AS variables
       FROM ghg_manual_templates ORDER BY name, id`,
  );
  return rows.map((row) => ({
    id: asString(row.id),
    name: asString(row.name),
    unit: asString(row.unit),
    defaultValue: row.defaultValue == null ? null : asNumber(row.defaultValue),
    factorGroupId: asString(row.factorGroupId),
    multipliers: jsonField<unknown[]>(row.multipliers, []),
    formula: asString(row.formula),
    variables: asGhgVariables(row.variables),
  }));
}

let recipientChannelsReady: Promise<void> | null = null;

/** Kênh nhận cảnh báo của từng người nhận (VD "Email,SMS,Zalo"). */
function ensureRecipientChannelsColumn() {
  recipientChannelsReady ??= emsDb
    .query("ALTER TABLE alert_recipients ADD COLUMN channels VARCHAR(100) NULL")
    .then(() => undefined)
    .catch(() => undefined);
  return recipientChannelsReady;
}

const RECIPIENT_CHANNELS = new Set(["Email", "SMS", "Zalo", "Telegram"]);

function cleanChannels(value: unknown) {
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  return Array.from(new Set(list.map((item) => asString(item).trim()).filter((item) => RECIPIENT_CHANNELS.has(item))));
}

function ensureDeviceColumns() {
  deviceColumnsReady ??= emsDb
    .execute("ALTER TABLE devices MODIFY COLUMN image MEDIUMTEXT NULL")
    .then(() => undefined)
    .catch(() => undefined);
  return deviceColumnsReady;
}

function ensureGhgColumns() {
  if (!ghgColumnsReady) {
    ghgColumnsReady = (async () => {
      const queries = [
        "ALTER TABLE ghg_emission_sources ADD COLUMN multipliers_json JSON NULL",
        "ALTER TABLE ghg_emission_sources ADD COLUMN manual_value DECIMAL(18,6) NULL",
        "ALTER TABLE ghg_emission_sources ADD COLUMN manual_unit VARCHAR(40) NULL",
        "ALTER TABLE ghg_emission_sources ADD COLUMN manual_monthly_json JSON NULL",
        "ALTER TABLE ghg_emission_sources ADD COLUMN variables_json LONGTEXT NULL",
        "ALTER TABLE ghg_emission_sources ADD COLUMN manual_entries_json LONGTEXT NULL",
        "ALTER TABLE ghg_emission_sources DROP FOREIGN KEY fk_ghg_sources_factor",
        "ALTER TABLE ghg_emission_sources MODIFY COLUMN factor_group_id VARCHAR(100) NULL",
        "ALTER TABLE ghg_emission_sources MODIFY COLUMN gas_key VARCHAR(10) NULL",
        // Bản sao hệ số lúc áp dụng (tên nhóm + các khí): sửa / xóa hệ số trong thư viện không đổi nguồn đã áp dụng.
        "ALTER TABLE ghg_emission_sources ADD COLUMN factor_snapshot_json LONGTEXT NULL",
      ];
      for (const sql of queries) {
        await emsDb.execute(sql).catch(() => undefined);
      }
    })();
  }
  return ghgColumnsReady;
}

type GhgFactorSnapshot = { groupName: string; gases: { key: string; label: string; value: number; unit: string }[] };

/** Bản sao hệ số phát thải lưu cùng nguồn (null nếu không có khí nào). */
function asFactorSnapshot(groupName: unknown, gases: unknown): GhgFactorSnapshot | null {
  const list = Array.isArray(gases)
    ? (gases as Row[])
        .map((gas) => ({
          key: asString(gas.key),
          label: asString(gas.label),
          value: asNumber(gas.value),
          unit: asString(gas.unit),
        }))
        .filter((gas) => gas.key)
    : [];
  return list.length ? { groupName: asString(groupName), gases: list } : null;
}

/** Biến số liệu A, B, C… (ký hiệu 1 chữ cái in hoa). */
function asGhgVariables(value: unknown) {
  const rows = jsonField<Row[]>(value, []);
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((row) => row && typeof row === "object")
    .map((row) => ({
      key: asString(row.key).trim().toUpperCase().slice(0, 1),
      label: asString(row.label).trim().slice(0, 120),
      unit: asString(row.unit).trim().slice(0, 40),
      defaultValue: row.defaultValue == null || row.defaultValue === "" ? null : asNumber(row.defaultValue),
    }))
    .filter((row) => /^[A-Z]$/.test(row.key));
}

/** Các dòng nhập theo tháng: { "YYYY-MM": [ { A: số, B: số }, … ] }. */
function asManualEntries(value: unknown): Record<string, Array<Record<string, number>>> | undefined {
  const raw = jsonField<Record<string, unknown> | null>(value, null);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, Array<Record<string, number>>> = {};
  for (const [month, rows] of Object.entries(raw)) {
    if (!/^\d{4}-\d{2}$/.test(month) || !Array.isArray(rows)) continue;
    const clean = rows
      .filter((row) => row && typeof row === "object" && !Array.isArray(row))
      .map((row) => {
        const entry: Record<string, number> = {};
        for (const [key, v] of Object.entries(row as Record<string, unknown>)) {
          const num = Number(v);
          if (/^[A-Z]$/.test(key) && Number.isFinite(num)) entry[key] = num;
        }
        return entry;
      });
    if (clean.length) out[month] = clean;
  }
  return out;
}

function asManualMonthly(value: unknown): Record<string, number> | undefined {
  const raw = jsonField<Record<string, unknown> | null>(value, null);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!/^\d{4}-\d{2}$/.test(k)) continue;
    const num = Number(v);
    if (Number.isFinite(num) && num >= 0) {
      out[k] = num;
    }
  }
  return out;
}

function asMultipliers(value: unknown) {
  const rows = jsonField<Row[]>(value, []);
  if (!Array.isArray(rows)) return [];
  return rows
    .map((row, index) => ({
      id: asString(row.id) || `mul-${index + 1}`,
      label: asString(row.label).trim(),
      symbol: asString(row.symbol).trim(),
      value: asNumber(row.value),
      unit: asString(row.unit).trim(),
    }))
    .filter((row) => row.label || row.symbol);
}

function asString(value: unknown, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function recipientKey(value: unknown) {
  const id = asString(value).trim();
  if (id && id !== "rcpt-new") return id;
  return `rcpt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function projectDateForDb(value: unknown) {
  const input = asString(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(input)) return input;
  const match = input.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return "";
  return `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
}

function asNumber(value: unknown, fallback = 0) {
  const result = Number(value);
  return Number.isFinite(result) ? result : fallback;
}

async function resourceName(context: Params) {
  const { resource } = await context.params;
  return resource;
}

async function getAccounts() {
  await ensureAccountProjectsSchema();
  await ensureProjectManagerSchema();
  const [accounts, mappings] = await Promise.all([
    queryRows<Row>(
      `SELECT id, username, email, full_name AS fullName, phone, role, DATE_FORMAT(created_at, '%d/%m/%Y') AS createdAt
         FROM accounts ORDER BY created_at DESC, id`,
    ),
    queryRows<Row>(
      "SELECT account_id AS accountId, project_id AS projectId FROM account_projects ORDER BY account_id, project_id",
    ),
  ]);
  const projectsByAccount = new Map<string, string[]>();
  for (const row of mappings) {
    const accountId = String(row.accountId);
    const projectId = String(row.projectId);
    projectsByAccount.set(accountId, [...(projectsByAccount.get(accountId) ?? []), projectId]);
  }
  return accounts.map((row) => {
    const id = String(row.id);
    const role = normalizeAccountRole(asString(row.role));
    return {
      ...row,
      fullName: asString(row.fullName),
      phone: asString(row.phone),
      role,
      projectIds: role === "Admin" ? [] : (projectsByAccount.get(id) ?? []),
    };
  });
}

/** Tài khoản Manage và việc có được giao dự án này hay không (Admin luôn thấy mọi dự án nên không liệt kê). */
async function getProjectManagers(projectId: string) {
  await ensureAccountProjectsSchema();
  const rows = await queryRows<Row>(
    `SELECT a.id, a.username, a.email, a.role,
            CASE WHEN ap.project_id IS NULL THEN 0 ELSE 1 END AS assigned
       FROM accounts a
       LEFT JOIN account_projects ap ON ap.account_id = a.id AND ap.project_id = ?
      ORDER BY a.username, a.id`,
    [projectId],
  );
  return rows
    .filter((row) => normalizeAccountRole(asString(row.role)) !== "Admin")
    .map((row) => ({
      id: asString(row.id),
      username: asString(row.username),
      email: asString(row.email),
      assigned: Number(row.assigned) === 1,
    }));
}

async function getProjects(projectId?: string, allowedProjectIds?: string[]) {
  if (allowedProjectIds && allowedProjectIds.length === 0) return [];
  const clauses: string[] = [];
  const params: string[] = [];
  if (projectId) {
    clauses.push("p.id = ?");
    params.push(projectId);
  }
  if (allowedProjectIds) {
    clauses.push(`p.id IN (${allowedProjectIds.map(() => "?").join(",")})`);
    params.push(...allowedProjectIds);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const projects = await queryRows<Row>(
    `SELECT p.id, p.initials, p.accent, p.name, p.customer, p.status,
            DATE_FORMAT(p.start_date, '%Y-%m-%d') AS startDate,
            p.contact_name AS contactName, p.phone, p.email, p.address,
            p.logo_url AS logoUrl
       FROM projects p ${where}
      ORDER BY p.id DESC`,
    params,
  );
  if (!projects.length) return [];

  const ids = projects.map((project) => project.id as string);
  const placeholders = ids.map(() => "?").join(",");
  const types = await queryRows<Row>(
    `SELECT project_id AS projectId, meter_type_name AS meterType
       FROM project_meter_types WHERE project_id IN (${placeholders})
      ORDER BY project_id, meter_type_name`,
    ids,
  );
  await ensureRecipientChannelsColumn();
  await ensureNotifierSchema();
  const recipients = await queryRows<Row>(
    `SELECT id, project_id AS projectId, name, email, phone, channels,
            telegram_chat_id AS telegramChatId, zalo_user_id AS zaloUserId
       FROM alert_recipients WHERE project_id IN (${placeholders})
      ORDER BY project_id, id`,
    ids,
  );
  // Kỹ thuật phụ trách = các tài khoản Manage được giao dự án (Admin xem mọi dự án nên không liệt kê).
  await ensureAccountProjectsSchema();
  await ensureProjectManagerSchema();
  const managerRows = await queryRows<Row>(
    `SELECT ap.project_id AS projectId, a.id, a.username, a.email, a.role,
            a.full_name AS fullName, a.phone
       FROM account_projects ap
       JOIN accounts a ON a.id = ap.account_id
      WHERE ap.project_id IN (${placeholders})
      ORDER BY a.username, a.id`,
    ids,
  );
  const managersByProject = new Map<string, Row[]>();
  for (const row of managerRows) {
    if (normalizeAccountRole(asString(row.role)) === "Admin") continue;
    const id = asString(row.projectId);
    managersByProject.set(id, [
      ...(managersByProject.get(id) ?? []),
      {
        id: asString(row.id),
        username: asString(row.username),
        email: asString(row.email),
        fullName: asString(row.fullName),
        phone: asString(row.phone),
      },
    ]);
  }
  const pendingByProject = await pendingDeletionsByProject(ids);
  const typesByProject = new Map<string, string[]>();
  const recipientsByProject = new Map<string, Row[]>();
  for (const row of types) {
    const id = row.projectId as string;
    typesByProject.set(id, [...(typesByProject.get(id) ?? []), row.meterType as string]);
  }
  for (const row of recipients) {
    const id = row.projectId as string;
    recipientsByProject.set(id, [...(recipientsByProject.get(id) ?? []), {
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      telegramChatId: asString(row.telegramChatId),
      zaloUserId: asString(row.zaloUserId),
      // Dữ liệu cũ chưa có kênh: mặc định theo thông tin đã nhập (có email → Email, có SĐT → SMS).
      channels:
        row.channels == null
          ? [...(asString(row.email) ? ["Email"] : []), ...(asString(row.phone) ? ["SMS"] : [])]
          : cleanChannels(row.channels),
    }]);
  }
  return projects.map((project) => ({
    ...project,
    meterTypes: typesByProject.get(project.id as string) ?? [],
    recipients: recipientsByProject.get(project.id as string) ?? [],
    managers: managersByProject.get(project.id as string) ?? [],
    pendingDeletion: pendingByProject.get(project.id as string) ?? null,
  }));
}

type DeviceProjectLink = { projectId: string; projectName: string; meterId: string; meterName: string };

/** Điểm đo gắn với đồng hồ qua device_id hoặc trùng số serial (gateway ghép theo serial). */
/**
 * Đồng hồ → các dự án / điểm đo đang gắn (theo mã đồng hồ hoặc theo serial). `deviceId`: chỉ một đồng hồ.
 * Ghép trong bộ nhớ: ghép bằng SQL theo serial đã cắt khoảng trắng không dùng được chỉ mục (2000 × 2000 phép so).
 */
async function deviceProjectLinks(deviceId?: string) {
  const serialKey = (value: unknown) => asString(value).trim().toLowerCase();
  const [devices, points] = await Promise.all([
    queryRows<Row>(
      `SELECT id, serial_number AS sn FROM devices${deviceId === undefined ? "" : " WHERE id = ?"}`,
      deviceId === undefined ? [] : [deviceId],
    ),
    queryRows<Row>(
      `SELECT mp.device_id AS deviceId, mp.serial_number AS sn, p.id AS projectId, p.name AS projectName,
              mp.id AS meterId, mp.name AS meterName
         FROM meter_points mp
         JOIN projects p ON p.id = mp.project_id
        ORDER BY p.name, mp.name`,
    ),
  ]);
  const byId = new Map(devices.map((row) => [asString(row.id), asString(row.id)]));
  const bySerial = new Map<string, string[]>();
  for (const row of devices) {
    const key = serialKey(row.sn);
    if (key) bySerial.set(key, [...(bySerial.get(key) ?? []), asString(row.id)]);
  }
  const rows = points.flatMap((row) => {
    const own = byId.get(asString(row.deviceId));
    const ids = new Set([...(own ? [own] : []), ...(bySerial.get(serialKey(row.sn)) ?? [])]);
    return [...ids].map((id) => ({ ...row, deviceId: id }));
  }) as Row[];
  const map = new Map<string, DeviceProjectLink[]>();
  for (const row of rows) {
    const key = asString(row.deviceId);
    const list = map.get(key) ?? [];
    if (!list.some((item) => item.meterId === asString(row.meterId))) {
      list.push({
        projectId: asString(row.projectId),
        projectName: asString(row.projectName),
        meterId: asString(row.meterId),
        meterName: asString(row.meterName),
      });
    }
    map.set(key, list);
  }
  return map;
}

/** Danh mục đồng hồ; `id`: chỉ một đồng hồ (trả về sau khi lưu, khỏi gửi lại cả danh mục). */
async function getDevices(id?: string) {
  await ensureDeviceColumns();
  await ensureMeterCatalogSchema();
  const [rows, links] = await Promise.all([
    queryRows<Row>(
      `SELECT id, name, serial_number AS sn, brand_model AS brandModel, brand,
              device_type AS type, category, kind, status, last_sync_label AS lastSync,
              protocol, notes, image, extra_fields AS extraFields, registers, model_id AS modelId
         FROM devices${id === undefined ? "" : " WHERE id = ?"} ORDER BY id`,
      id === undefined ? [] : [id],
    ),
    deviceProjectLinks(id),
  ]);
  return rows.map((row) => ({
    ...row,
    extraFields: jsonField(row.extraFields, undefined),
    registers: jsonField(row.registers, undefined),
    projects: links.get(asString(row.id)) ?? [],
  }));
}

/** Ô Gmail / Mật khẩu cũ trong cấu hình dự án đã bỏ: không trả giá trị còn lưu ra trình duyệt nữa. */
function withoutLegacyMailLogin(payload: Row): Row {
  const config = payload.projectConfig;
  if (!config || typeof config !== "object" || Array.isArray(config)) return payload;
  const projectConfig = { ...(config as Row) };
  delete projectConfig.gmail;
  delete projectConfig.password;
  return { ...payload, projectConfig };
}

async function getResource(resource: string, request: NextRequest) {
  const projectId = request.nextUrl.searchParams.get("projectId") || undefined;
  if (resource === "accounts") {
    return getAccounts();
  }
  if (resource === "customer-accounts") {
    await ensureCustomerAccountsSchema();
    const rows = await queryRows<Row>(
      `SELECT id, username, email, display_name AS displayName, COALESCE(role, 'Admin') AS role, project_id AS projectId,
              password_hash = SHA2(?, 256) AS defaultPassword
         FROM customer_accounts ${projectId ? "WHERE project_id = ?" : ""}
        ORDER BY CASE WHEN COALESCE(role, 'Admin') = 'Admin' THEN 0 ELSE 1 END, id`,
      projectId ? [DEFAULT_PASSWORD, projectId] : [DEFAULT_PASSWORD],
    );
    // Còn dùng mật khẩu ban đầu hay không: nút sao chép thông tin đăng nhập ở danh sách dự án cần biết (chỉ trang quản trị).
    return rows.map((row) => ({ ...row, defaultPassword: Boolean(Number(row.defaultPassword)) }));
  }
  if (resource === "project-public") {
    // Trang đăng nhập của dự án (chưa có phiên): chỉ mã và tên dự án.
    const [row] = projectId ? await queryRows<Row>("SELECT id, name FROM projects WHERE id = ? LIMIT 1", [projectId]) : [];
    return row ? { id: asString(row.id), name: asString(row.name) } : null;
  }
  if (resource === "projects") {
    const session = await getServerSession();
    const allowedProjectIds =
      session?.portal === "admin" && !isAdminRole(session)
        ? (session.managedProjectIds ?? [])
        : undefined;
    return getProjects(projectId, allowedProjectIds);
  }
  if (resource === "project-telemetry") return getProjectsListTelemetry();
  if (resource === "alert-library") return getAlertLibrary();
  if (resource === "cost-library") return getCostLibrary();
  if (resource === "project-managers") {
    if (!projectId) throw new UserFacingError("Thiếu mã dự án.");
    await ensureAccountProjectsSchema();
    return getProjectManagerState(projectId);
  }
  if (resource === "devices") return getDevices();
  if (resource === "meter-types") {
    await ensureMeterCatalogSchema();
    const rows = await queryRows<Row>(
      "SELECT name, description, icon, color, builtin, gateway_code AS gatewayCode FROM meter_types ORDER BY builtin DESC, name",
    );
    const usage = await meterTypeProjectUsage().catch(() => new Map<string, string[]>());
    return rows.map((row) => ({
      ...row,
      builtin: Boolean(Number(row.builtin)),
      gatewayCode: row.gatewayCode == null ? null : Number(row.gatewayCode),
      // Dự án đang dùng loại này: trang cấu hình khóa đổi tên / mã MT và nút xóa.
      projects: usage.get(asString(row.name)) ?? [],
    }));
  }
  if (resource === "meter-models") {
    return listMeterModels();
  }
  if (resource === "gateway-protocol-versions") {
    // Protocol Version (PV) do gateway gửi lên + phiên bản server đang hỗ trợ.
    const rows = await queryRows<Row>(
      "SELECT DISTINCT protocol_version AS version FROM gateway_devices WHERE protocol_version IS NOT NULL",
    ).catch(() => [] as Row[]);
    const versions = new Set<string>([PROTOCOL_VERSION]);
    for (const row of rows) {
      const version = asString(row.version).trim();
      if (version) versions.add(version);
    }
    return [...versions].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  }
  if (resource === "ghg-templates") {
    return listGhgTemplates();
  }
  if (resource === "client-meters") {
    if (!projectId) throw new Error("projectId is required");
    const [rows, historyRows] = await Promise.all([
      queryRows<Row>(
        `SELECT id, name, code, device_type AS type, parent_id AS parentId,
                utility, device_id AS deviceId, serial_number AS serialNumber
           FROM meter_points WHERE project_id = ? ORDER BY id`,
        [projectId],
      ),
      queryRows<Row>(
        `SELECT meter_point_id AS meterPointId, category, serial_number AS serialNumber,
                DATE_FORMAT(DATE_ADD(valid_from, INTERVAL 7 HOUR), '%Y-%m-%d %H:%i') AS validFrom,
                DATE_FORMAT(DATE_ADD(valid_to, INTERVAL 7 HOUR), '%Y-%m-%d %H:%i') AS validTo
           FROM meter_point_history
          WHERE project_id = ?
          ORDER BY valid_from ASC, id ASC`,
        [projectId],
      ).catch(() => [] as Row[]),
    ]);
    const historyByPoint = new Map<string, Row[]>();
    for (const h of historyRows) {
      const pid = String(h.meterPointId);
      const list = historyByPoint.get(pid) ?? [];
      list.push({
        serialNumber: String(h.serialNumber),
        category: h.category ? String(h.category) : undefined,
        validFrom: h.validFrom ? String(h.validFrom) : undefined,
        validTo: h.validTo ? String(h.validTo) : undefined,
      });
      historyByPoint.set(pid, list);
    }
    return rows.map((r) => ({
      ...r,
      serialHistory: historyByPoint.get(String(r.id)) ?? [],
    }));
  }
  if (resource === "emission-factors") {
    await ensureEmissionFactorOrdering();
    const groups = await queryRows<Row>(
      "SELECT id, name, source FROM emission_factor_groups ORDER BY created_at DESC, name, id",
    );
    const gases = await queryRows<Row>(
      `SELECT group_id AS groupId, gas_key AS gasKey, gas_label AS gasLabel,
              factor_value AS value, unit
         FROM emission_factor_gases ORDER BY group_id, sort_order, CASE gas_key WHEN 'co2' THEN 0 WHEN 'ch4' THEN 1 WHEN 'n2o' THEN 2 ELSE 3 END, gas_key`,
    );
    return groups.map((group) => ({
      ...group,
      gases: gases
        .filter((gas) => gas.groupId === group.id)
        .map((gas) => ({
          key: asString(gas.gasKey),
          label: asString(gas.gasLabel),
          value: asNumber(gas.value),
          unit: asString(gas.unit),
        })),
    }));
  }
  if (resource === "ghg-sources") {
    await ensureGhgColumns();
    await ensureEmissionFactorOrdering();
    const [rows, gasRows, groupRows] = await Promise.all([
      queryRows<Row>(
        `SELECT id, project_id AS projectId, scope_id AS scope, name,
                meter_point_id AS meterPointId,
                input_method AS method, factor_group_id AS factorGroupId,
                gas_key AS gasKey, factor_value AS factorValue, formula,
                multipliers_json AS multipliers,
                manual_value AS manualValue, manual_unit AS manualUnit,
                manual_monthly_json AS manualMonthly,
                variables_json AS variables, manual_entries_json AS manualEntries,
                DATE_FORMAT(applied_at, '%Y-%m-%d') AS appliedAt,
                tons_co2e AS tons, factor_snapshot_json AS factorSnapshot
           FROM ghg_emission_sources ${projectId ? "WHERE project_id = ?" : ""}
          ORDER BY scope, id`,
        projectId ? [projectId] : [],
      ),
      queryRows<Row>(
        `SELECT group_id AS groupId, gas_key AS gasKey, gas_label AS gasLabel,
                factor_value AS value, unit
           FROM emission_factor_gases ORDER BY group_id, sort_order, CASE gas_key WHEN 'co2' THEN 0 WHEN 'ch4' THEN 1 WHEN 'n2o' THEN 2 ELSE 3 END, gas_key`,
      ).catch(() => [] as Row[]),
      queryRows<Row>("SELECT id, name FROM emission_factor_groups").catch(() => [] as Row[]),
    ]);
    const groupNames = new Map(groupRows.map((group) => [asString(group.id), asString(group.name)]));
    const gasesByGroup = new Map<string, { key: string; label: string; value: number; unit: string }[]>();
    for (const gas of gasRows) {
      const gid = asString(gas.groupId);
      if (!gid) continue;
      const list = gasesByGroup.get(gid) ?? [];
      list.push({
        key: asString(gas.gasKey),
        label: asString(gas.gasLabel),
        value: asNumber(gas.value),
        unit: asString(gas.unit),
      });
      gasesByGroup.set(gid, list);
    }
    // Nguồn lưu trước khi có bản sao: chụp hệ số thư viện hiện tại một lần rồi giữ cố định từ đó.
    const snapshots = new Map<string, GhgFactorSnapshot | null>();
    for (const row of rows) {
      const stored = jsonField<Row | null>(row.factorSnapshot, null);
      let snapshot = stored ? asFactorSnapshot(stored.groupName, stored.gases) : null;
      if (!snapshot && row.factorGroupId) {
        const groupId = asString(row.factorGroupId);
        snapshot = asFactorSnapshot(groupNames.get(groupId) ?? "", gasesByGroup.get(groupId));
        if (snapshot) {
          await emsDb
            .execute("UPDATE ghg_emission_sources SET factor_snapshot_json = ? WHERE id = ? AND factor_snapshot_json IS NULL", [
              JSON.stringify(snapshot),
              row.id,
            ])
            .catch(() => undefined);
        }
      }
      snapshots.set(asString(row.id), snapshot);
    }
    return rows.map((row) => ({
      ...row,
      factorSnapshot: undefined,
      scope: asNumber(row.scope),
      factorId:
        row.factorGroupId && row.gasKey
          ? `${row.factorGroupId}:${row.gasKey}`
          : "none:none",
      factorValue: asNumber(row.factorValue),
      gases: snapshots.get(asString(row.id))?.gases,
      factorGroupName: snapshots.get(asString(row.id))?.groupName || undefined,
      multipliers: asMultipliers(row.multipliers),
      manualValue: row.manualValue == null ? undefined : asNumber(row.manualValue),
      manualUnit: asString(row.manualUnit) || undefined,
      manualMonthly: asManualMonthly(row.manualMonthly),
      variables: asGhgVariables(row.variables).length ? asGhgVariables(row.variables) : undefined,
      manualEntries: asManualEntries(row.manualEntries),
      tons: row.tons == null ? undefined : asNumber(row.tons),
    }));
  }
  if (resource === "alert-events") {
    // Bộ lập lịch nền đánh giá cảnh báo mỗi phút: không bắt người dùng chờ.
    void evaluateProjectAlerts(projectId);
    await ensureAlertEventsSchema();
    const rows = await queryRows<Row>(
      `SELECT a.id, a.project_id AS projectId, a.meter_point_id AS meterPointId,
              DATE_FORMAT(a.occurred_at, '%Y-%m-%d %H:%i:%s') AS occurredAt,
              DATE_FORMAT(a.last_at, '%Y-%m-%d %H:%i:%s') AS lastAt,
              a.parameter_name AS parameter, a.value, a.unit, a.severity, a.status, a.note,
              a.category, a.message, a.threshold_value AS thresholdValue,
              a.acknowledged_by AS acknowledgedBy,
              DATE_FORMAT(a.acknowledged_at, '%Y-%m-%d %H:%i:%s') AS acknowledgedAt,
              p.code AS pointCode, p.name AS pointName, p.utility
         FROM alert_events a
         LEFT JOIN meter_points p ON p.id = a.meter_point_id
        ${projectId ? "WHERE a.project_id = ?" : ""}
        ORDER BY occurred_at DESC`,
      projectId ? [projectId] : [],
    );
    const mappedEvents: Record<string, unknown>[] = [];
    /** Bản ghi vượt ngưỡng: gộp theo từng lần vượt rồi mới thành dòng của nhật ký. */
    const exceeded: (ExceedRecord & { event: Record<string, unknown> })[] = [];
    for (const row of rows) {
      const id = asString(row.id);
      const message = asString(row.message);
      const event = {
        ...row,
        // Điểm đo đã bị xóa / tạo lại (FK ON DELETE SET NULL) => lấy lại tên đã ghi trong nội dung cảnh báo.
        pointName: asString(row.pointName) || pointNameFromAlertMessage(message) || undefined,
        value: asNumber(row.value),
        thresholdValue: row.thresholdValue == null ? undefined : asNumber(row.thresholdValue),
      };
      if (!id.startsWith("THR-")) {
        mappedEvents.push(event);
        continue;
      }
      const start = asString(row.occurredAt);
      exceeded.push({
        id,
        // Điểm đo đã xoá: phân biệt theo phần mã điểm đo nằm trong id.
        point: asString(row.meterPointId) || id.split("-")[1],
        parameter: asString(row.parameter),
        direction: directionOfMessage(message),
        start,
        end: asString(row.lastAt) || start,
        joinFrom: hourlyRecordStart(id),
        value: event.value,
        threshold: event.thresholdValue ?? null,
        evaluated: true,
        event,
      });
    }

    // Bổ sung các bản ghi cảnh báo thực tế từ bảng gateway_alarms của các đồng hồ thuộc dự án
    try {
      await ensureGatewaySchema();
      const alarmColumns = `ga.id, ga.source, ga.gateway_id AS gatewayId, ga.meter_model AS meterModel,
                ga.meter_id AS meterId, ga.occurred_at AS occurredAt, ga.last_at AS lastAt, ga.created_at AS createdAt,
                ga.alarm_code AS alarmCode, ga.alarm_name AS alarmName, ga.alarm_value AS alarmValue,
                ga.alarm_type AS alarmType,
                ga.parameter_name AS parameterName, ga.parameter_value AS parameterValue,
                ga.min_value AS \`minValue\`, ga.max_value AS \`maxValue\``;
      let gwRows: Row[] = [];
      if (projectId) {
        // Chỉ cảnh báo của đồng hồ thuộc dự án, trong đúng khoảng thời gian đồng hồ gắn vào điểm đo
        // (đồng hồ chuyển từ dự án cũ sang thì cảnh báo trước lúc gắn vẫn thuộc dự án cũ).
        const segments = await getProjectMeterSegments(projectId);
        const meterIds = [...new Set(segments.map((seg) => seg.meterId))];
        if (meterIds.length) {
          const marks = meterIds.map(() => "?").join(", ");
          const [hardwareRows, thresholdRows, pointRows] = await Promise.all([
            queryRows<Row>(
              `SELECT ${alarmColumns} FROM gateway_alarms ga
                WHERE ga.source = 'gateway' AND ga.meter_id IN (${marks})
                ORDER BY ga.created_at DESC, ga.id DESC
                LIMIT 200`,
              meterIds,
            ),
            queryRows<Row>(
              `SELECT ${alarmColumns} FROM gateway_alarms ga
                WHERE ga.source = 'threshold' AND ga.meter_id IN (${marks})
                ORDER BY ga.id DESC
                LIMIT 400`,
              meterIds,
            ),
            queryRows<Row>("SELECT id, code, name, utility FROM meter_points WHERE project_id = ?", [projectId]),
          ]);
          for (const row of [...hardwareRows, ...thresholdRows]) {
            const own = segments.filter((item) => item.meterId === asString(row.meterId));
            const during = (from: string, to: string) =>
              own.filter((item) => (!item.validFrom || to >= item.validFrom) && (!item.validTo || from < item.validTo));
            const created = storedKey(row.createdAt);
            const start = storedKey(row.occurredAt) || created;
            const end = storedKey(row.lastAt) || start;
            // Lần vượt ngưỡng kéo dài qua lúc chuyển đồng hồ: mỗi điểm đo chỉ nhận phần thời gian của mình.
            const spans = row.source === "threshold" ? during(start, end) : [];
            for (const seg of spans.length ? spans : during(created, created).slice(0, 1)) {
              const point = pointRows.find((item) => asString(item.id) === seg.pointId);
              gwRows.push({
                ...row,
                ...(spans.length
                  ? {
                      occurredAt: seg.validFrom && seg.validFrom > start ? seg.validFrom : start,
                      lastAt: seg.validTo && seg.validTo < end ? seg.validTo : end,
                    }
                  : {}),
                meterPointId: seg.pointId,
                projectId,
                pointCode: point?.code ?? null,
                pointName: point?.name ?? null,
                utility: point?.utility ?? null,
              });
            }
          }
        }
      } else {
        gwRows = await queryRows<Row>(
          `SELECT ${alarmColumns},
                  mp.id AS meterPointId, mp.project_id AS projectId, mp.code AS pointCode,
                  mp.name AS pointName, mp.utility
             FROM gateway_alarms ga
             LEFT JOIN devices d ON d.serial_number = ga.meter_id
             LEFT JOIN meter_points mp
               ON (mp.serial_number = ga.meter_id OR (d.id IS NOT NULL AND mp.device_id = d.id))
            ORDER BY ga.id DESC
            LIMIT 200`,
        );
      }

      const alarmConfig = await getAlarmCodeConfig();
      for (const gw of gwRows) {
        const isGatewayHw = asString(gw.source) === "gateway";
        const codeNum = gw.alarmCode == null ? null : asNumber(gw.alarmCode);
        const typeNum = gw.alarmType == null ? null : asNumber(gw.alarmType);
        const codeDef = isGatewayHw ? alarmCodeDef(alarmConfig, codeNum) : undefined;
        const typeDef = isGatewayHw ? alarmTypeDef(alarmConfig, typeNum) : undefined;
        const typeLabel = isGatewayHw && typeNum != null ? alarmTypeName(alarmConfig, typeNum) : null;
        const param = isGatewayHw
          ? codeDef?.name || asString(gw.alarmName) || `Mã cảnh báo #${codeNum}`
          : asString(gw.parameterName) || "Gateway";
        const hwUnit = codeDef?.unit ?? "";
        const val = isGatewayHw ? asNumber(gw.alarmValue) : asNumber(gw.parameterValue);
        const minVal = gw.minValue == null ? null : asNumber(gw.minValue);
        const maxVal = gw.maxValue == null ? null : asNumber(gw.maxValue);
        const direction = gw.alarmName === "Thấp hơn Min" ? "low" : "high";
        const thresh = (direction === "low" ? (minVal ?? maxVal) : (maxVal ?? minVal)) ?? undefined;
        const normalizedTime = storedKey(alarmTimeOr(asString(gw.occurredAt), asString(gw.createdAt)));
        const id = `GW-ALM-${gw.id}`;
        const event = {
          id,
          projectId: asString(gw.projectId) || projectId || "default",
          meterPointId: asString(gw.meterPointId) || undefined,
          occurredAt: normalizedTime,
          parameter: param,
          value: val,
          unit: isGatewayHw ? hwUnit : "",
          severity: isGatewayHw ? "critical" : "warning",
          // Dropout = hết vượt ngưỡng: ghi nhận như cảnh báo đã kết thúc.
          status: typeDef?.kind === "dropout" ? "resolved" : "active",
          cleared: typeDef?.kind === "dropout",
          category: undefined,
          message: isGatewayHw
            ? `Cảnh báo tức thời từ Gateway (${param}${typeLabel ? ` · ${typeLabel}` : ""}): giá trị ${val}${hwUnit ? ` ${hwUnit}` : ""}`
            : `Thông số ${param} = ${val} vượt ngưỡng cài đặt (${minVal != null ? `Min ${minVal}` : ""}${minVal != null && maxVal != null ? " / " : ""}${maxVal != null ? `Max ${maxVal}` : ""})`,
          thresholdValue: thresh,
          pointCode: asString(gw.pointCode) || asString(gw.meterId) || `GW-${gw.gatewayId}`,
          pointName: asString(gw.pointName) || `${asString(gw.meterModel) || "Đồng hồ"} (${asString(gw.meterId)})`,
          utility: asString(gw.utility) || "Điện",
        };
        if (isGatewayHw) {
          mappedEvents.push(event);
          continue;
        }
        exceeded.push({
          id,
          point: asString(gw.meterPointId) || `serial:${asString(gw.meterId)}`,
          parameter: param,
          direction,
          start: normalizedTime,
          end: storedKey(gw.lastAt) || normalizedTime,
          value: val,
          threshold: thresh ?? null,
          evaluated: false,
          event,
        });
      }
    } catch (error) {
      // Bảng gateway_alarms chưa khởi tạo hoặc truy vấn phụ lỗi thì vẫn trả về mappedEvents
      console.error("[alert-events] không đọc được cảnh báo gateway", error);
    }

    // Một lần vượt ngưỡng = một dòng: giờ bắt đầu, giá trị vượt xa ngưỡng nhất, thời gian kéo dài ghi trong nội dung.
    const sourceIds = new Map<string, string[]>();
    for (const { main, records, start, end, value } of mergeExceedances(exceeded, await alertGapOfProject(projectId ?? ""))) {
      const lasted = durationText(start, end);
      const message = asString(main.event.message).replace(
        main.evaluated ? /giá trị đo \S+/ : / = \S+(?= vượt ngưỡng)/,
        main.evaluated ? `giá trị đo ${value}` : ` = ${value}`,
      );
      sourceIds.set(main.id, records.filter((record) => record.evaluated).map((record) => record.id));
      mappedEvents.push({
        ...main.event,
        occurredAt: start,
        lastAt: end,
        value,
        status: records.some((record) => record.event.status === "active") ? "active" : main.event.status,
        message: lasted ? `${message}, kéo dài ${lasted}` : message,
      });
    }
    mappedEvents.sort((a, b) => {
      const [from, to] = [asString(b.occurredAt), asString(a.occurredAt)];
      return from < to ? -1 : from > to ? 1 : 0;
    });

    // Trạng thái gửi thông báo thật (notification_log) thay cho dữ liệu mẫu.
    const idsOf = (event: Record<string, unknown>) => sourceIds.get(asString(event.id)) ?? [asString(event.id)];
    const deliveries = await listDeliveries(mappedEvents.flatMap(idsOf).filter(Boolean)).catch(
      () => new Map() as Awaited<ReturnType<typeof listDeliveries>>,
    );
    return mappedEvents.map((event) => {
      // Dữ liệu cũ có thể gửi nhiều lần cho cùng một lần vượt: mỗi kênh + người nhận một nhãn, gửi được là "đã gửi".
      const sent = new Map<string, { channel: string; recipient: string; delivered: boolean; error?: string }>();
      for (const item of idsOf(event).flatMap((id) => deliveries.get(id) ?? [])) {
        const key = `${item.channel}|${item.recipient}`;
        if (!sent.get(key)?.delivered) sent.set(key, item);
      }
      return { ...event, deliveries: [...sent.values()] };
    });
  }
  if (resource === "meter-readings") {
    const meterPointId = request.nextUrl.searchParams.get("meterPointId") || undefined;
    const metric = request.nextUrl.searchParams.get("metric") || undefined;
    if (!projectId && !meterPointId) throw new Error("projectId or meterPointId is required");
    const filters = [
      projectId ? "m.project_id = ?" : "",
      meterPointId ? "r.meter_point_id = ?" : "",
      metric ? "r.metric = ?" : "",
    ].filter(Boolean);
    const params = [projectId, meterPointId, metric].filter((item): item is string => Boolean(item));
    const rows = await queryRows<Row>(
      `SELECT r.id, r.meter_point_id AS meterPointId,
              DATE_FORMAT(r.recorded_at, '%Y-%m-%d %H:%i:%s') AS recordedAt,
              r.metric, r.value, r.unit, r.quality,
              m.code, m.name, m.utility
         FROM meter_readings r
         JOIN meter_points m ON m.id = r.meter_point_id
        WHERE ${filters.join(" AND ")}
        ORDER BY r.recorded_at ASC, r.id ASC`,
      params,
    );
    return rows.map((row) => ({ ...row, value: asNumber(row.value) }));
  }
  if (resource === "diagram-states") {
    if (!projectId) throw new Error("projectId is required");
    await ensureDiagramDisplaysColumn();
    const utility = request.nextUrl.searchParams.get("utility");
    const rows = await queryRows<Row>(
      `SELECT project_id AS projectId, utility, positions, viewport, displays, updated_at AS updatedAt
         FROM diagram_states WHERE project_id = ? ${utility ? "AND utility = ?" : ""}
        ORDER BY utility`,
      utility ? [projectId, utility] : [projectId],
    );
    return rows.map((row) => ({
      ...row,
      positions: jsonField(row.positions, {}),
      viewport: jsonField(row.viewport, undefined),
      displays: jsonField(row.displays, {}),
    }));
  }
  if (resource === "project-settings") {
    if (!projectId) throw new Error("projectId is required");
    await ensureProjectSettingsTable();
    const rows = await queryRows<Row>(
      `SELECT project_id AS projectId, payload, updated_at AS updatedAt
         FROM project_settings WHERE project_id = ?
         ORDER BY updated_at DESC LIMIT 1`,
      [projectId],
    );
    if (!rows[0]) return [];
    return [{
      projectId: rows[0].projectId,
      payload: withoutLegacyMailLogin(jsonField<Row>(rows[0].payload, {})),
      updatedAt: rows[0].updatedAt,
    }];
  }
  throw new Error(`Unknown resource: ${resource}`);
}

async function transaction<T>(work: (connection: PoolConnection) => Promise<T>) {
  const connection = await emsDb.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function saveResource(resource: string, body: Row) {
  if (resource === "accounts") {
    await ensureAccountProjectsSchema();
    await ensureProjectManagerSchema();
    const items = Array.isArray(body.items) ? body.items : [body];
    const session = await getServerSession();
    // Dự án của từng tài khoản trước khi lưu: để áp quy tắc "mỗi dự án một người quản lý" cho dự án mới giao.
    const previousProjects = new Map<string, Set<string>>();
    for (const item of items as Row[]) {
      const rows = await queryRows<Row>("SELECT project_id AS projectId FROM account_projects WHERE account_id = ?", [
        asString(item.id),
      ]);
      previousProjects.set(asString(item.id), new Set(rows.map((row) => asString(row.projectId))));
    }
    // Tra trước khi mở giao dịch: gọi pool trong lúc đang giữ kết nối của giao dịch có thể làm cạn pool (4 kết nối).
    const roleInfo = new Map<string, { exists: boolean; permissions: Permission[] }>();
    for (const item of items as Row[]) {
      const role = normalizeAccountRole(asString(item.role));
      if (roleInfo.has(role)) continue;
      roleInfo.set(role, { exists: await roleExists(role), permissions: (await resolveRole(role)).permissions });
    }
    // Đổi mật khẩu bằng mật khẩu cũ cũng là một đường dò mật khẩu: dùng chung giới hạn số lần sai.
    const passwordAttempts: { attempt: GuardResult; key: string }[] = [];
    const releaseAll = async (success: boolean) => {
      for (const { attempt, key } of passwordAttempts) await releaseAttempt(attempt, success ? key : null);
    };
    for (const item of items as Row[]) {
      if (!asString(item.password).trim() || item.resetPassword === true || !asString(item.currentPassword)) continue;
      // Lấy id đúng như trong database: id gửi lên khác hoa/thường vẫn khớp, không được tính thành bộ đếm mới.
      const [target] = await queryRows<Row>("SELECT id, username FROM accounts WHERE id = ? LIMIT 1", [asString(item.id)]);
      if (!target) continue;
      const key = `a:${asString(target.id)}`;
      const attempt = await reserveAttempt({
        accounts: [{ key, label: asString(target.username) }],
        identity: `s:${session?.userId ?? ""}`,
        ip: "unknown",
        known: true,
        ipLimit: false,
      });
      if (attempt.blocked) {
        await releaseAll(false);
        throw new UserFacingError(`Nhập sai mật khẩu hiện tại quá nhiều lần. Thử lại sau ${waitText(attempt.retryAfter)}.`);
      }
      passwordAttempts.push({ attempt, key });
    }
    const WRONG_CURRENT_PASSWORD = "Mật khẩu hiện tại không đúng.";
    await transaction(async (connection) => {
      for (const item of items as Row[]) {
        const rawPassword = asString(item.password).trim();
        const insertPassword = rawPassword || "123456";
        const role = normalizeAccountRole(asString(item.role));
        if (!roleInfo.get(role)?.exists) {
          throw new UserFacingError(`Vai trò "${role}" không tồn tại. Tạo vai trò ở Cấu hình phân quyền trước.`);
        }
        const [found] = await connection.execute<RowDataPacket[]>(
          "SELECT password_hash AS passwordHash, role FROM accounts WHERE id = ? LIMIT 1",
          [item.id],
        );
        const existingRole = found[0] ? normalizeAccountRole(asString(found[0].role)) : null;
        // Trùng username / email với tài khoản KHÁC: ON DUPLICATE KEY bên dưới sẽ ghi đè tài khoản đó, phải chặn trước.
        const [clash] = await connection.execute<RowDataPacket[]>(
          "SELECT id FROM accounts WHERE (username = ? OR email = ?) AND id <> ? LIMIT 1",
          [asString(item.username), asString(item.email), item.id],
        );
        if (clash[0]) throw new UserFacingError("Tên đăng nhập hoặc email đã được tài khoản khác sử dụng.");
        if (!isAdminRole(session)) {
          const accountId = asString(item.id);
          const isSelfAccount = session?.userId === accountId;
          if (existingRole && !hasPermission(session, "users.update")) {
            throw new UserFacingError("Vai trò của bạn không có quyền sửa tài khoản.");
          }
          if (!existingRole && !hasPermission(session, "users.create")) {
            throw new UserFacingError("Vai trò của bạn không có quyền thêm tài khoản.");
          }
          if (existingRole === "Admin") throw new UserFacingError("Chỉ Admin được sửa tài khoản Admin.");
          if (item.resetPassword === true) throw new UserFacingError("Chỉ Admin được đặt lại mật khẩu tài khoản khác.");
          // Không cấp cho người khác quyền mà chính mình không có.
          if (!existingRole) {
            const granted = roleInfo.get(role)?.permissions ?? [];
            if (granted.some((permission) => !hasPermission(session, permission))) {
              throw new UserFacingError("Không thể gán vai trò có quyền cao hơn vai trò của bạn.");
            }
          }
          // Chỉ giao được dự án mình đang quản lý, và không tự đổi danh sách dự án của chính mình.
          if (Array.isArray(item.projectIds)) {
            const before = previousProjects.get(accountId) ?? new Set<string>();
            const wanted = (item.projectIds as unknown[]).map((pid) => asString(pid).trim()).filter(Boolean);
            const changed = wanted.length !== before.size || wanted.some((pid) => !before.has(pid));
            if (isSelfAccount && changed) {
              throw new UserFacingError("Bạn không thể tự thay đổi dự án được giao của chính mình.");
            }
            const own = new Set(session?.managedProjectIds ?? []);
            const touched = [
              ...wanted.filter((pid) => !before.has(pid)),
              ...[...before].filter((pid) => !wanted.includes(pid)),
            ];
            if (touched.some((pid) => !own.has(pid))) {
              throw new UserFacingError("Bạn chỉ giao hoặc gỡ được các dự án mình đang quản lý.");
            }
          }
        }
        // Chỉ Admin được gán vai trò Admin (vai trò khác có quyền quản lý người dùng không tự nâng quyền được).
        if (role === "Admin" && existingRole !== "Admin" && !isAdminRole(session)) {
          throw new UserFacingError("Chỉ Admin được gán vai trò Admin.");
        }
        if (existingRole && existingRole !== role) {
          // Đổi vai trò: chỉ người cấp cao hơn tài khoản đó mới được làm, không ai tự đổi vai trò của mình.
          if (session?.userId === asString(item.id)) {
            throw new UserFacingError("Bạn không thể tự thay đổi vai trò của chính mình.");
          }
          if (!canManageAccountRole(session, { id: asString(item.id), role: existingRole })) {
            throw new UserFacingError("Chỉ người có cấp cao hơn mới được thay đổi vai trò của tài khoản này.");
          }
        }
        if (rawPassword) {
          const currentHash = found[0] ? asString(found[0].passwordHash).toLowerCase() : null;
          // "Đặt lại mật khẩu" (chỉ Admin, đã chặn vai trò khác ở trên) thì bỏ qua bước kiểm tra mật khẩu cũ.
          const isReset = item.resetPassword === true;
          if (currentHash && !isReset) {
            // Đổi mật khẩu tài khoản đã có: bắt buộc đúng mật khẩu hiện tại (so sánh hash ở Node, không so chuỗi trong SQL).
            const currentPassword = asString(item.currentPassword);
            if (!currentPassword) throw new UserFacingError("Vui lòng nhập mật khẩu hiện tại.");
            const provided = createHash("sha256").update(currentPassword, "utf8").digest("hex");
            if (provided !== currentHash) throw new UserFacingError(WRONG_CURRENT_PASSWORD);
          }
          // Mật khẩu của tài khoản đã có bị đổi: đăng xuất các phiên cũ của tài khoản đó
          // (trừ khi đang tự đổi cho chính mình, để không tự đăng xuất).
          if (currentHash && session?.userId !== asString(item.id)) {
            await connection.execute("DELETE FROM auth_sessions WHERE portal = 'admin' AND user_id = ?", [item.id]);
          }
        }
        // Đổi mật khẩu khi có nhập: cờ số thay cho `? = ''` (tránh lỗi trộn collation trên MariaDB Hostinger).
        await connection.execute(
          `INSERT INTO accounts (id, username, email, role, password_hash, created_at)
           VALUES (?, ?, ?, ?, SHA2(?, 256), STR_TO_DATE(?, '%d/%m/%Y'))
           ON DUPLICATE KEY UPDATE username=VALUES(username), email=VALUES(email),
             role=VALUES(role), created_at=VALUES(created_at),
             password_hash=IF(? = 1, SHA2(?, 256), password_hash)`,
          [item.id, item.username, item.email, role, insertPassword, item.createdAt, rawPassword ? 1 : 0, rawPassword],
        );
        // Họ tên / SĐT chỉ cập nhật khi client gửi trường đó (lưu hàng loạt từ luồng cũ không làm mất dữ liệu).
        const hasFullName = Object.prototype.hasOwnProperty.call(item, "fullName");
        const hasPhone = Object.prototype.hasOwnProperty.call(item, "phone");
        if (hasFullName || hasPhone) {
          await connection.execute(
            `UPDATE accounts SET full_name = IF(? = 1, ?, full_name), phone = IF(? = 1, ?, phone) WHERE id = ?`,
            [
              hasFullName ? 1 : 0,
              asString(item.fullName).trim() || null,
              hasPhone ? 1 : 0,
              asString(item.phone).trim() || null,
              item.id,
            ],
          );
        }
        if (role === "Admin" || Array.isArray(item.projectIds)) {
          await connection.execute("DELETE FROM account_projects WHERE account_id = ?", [item.id]);
        }
        if (role !== "Admin" && Array.isArray(item.projectIds)) {
          const uniqueProjectIds = Array.from(
            new Set(item.projectIds.map((pid: unknown) => asString(pid).trim()).filter(Boolean)),
          );
          for (const pid of uniqueProjectIds) {
            await connection.execute(
              "INSERT IGNORE INTO account_projects (account_id, project_id) VALUES (?, ?)",
              [item.id, pid],
            );
          }
        }
      }
    }).catch(async (error: unknown) => {
      // Lỗi khác (trùng email, thiếu quyền...) không phải đoán mật khẩu nên hoàn lại lượt đã ghi.
      if (!(error instanceof Error) || error.message !== WRONG_CURRENT_PASSWORD) await releaseAll(false);
      throw error;
    });
    await releaseAll(true);
    // Mỗi dự án một người quản lý: dự án vừa giao cho tài khoản Manage này thì gỡ người cũ;
    // dự án bị bỏ khỏi tài khoản thì cập nhật lại thông tin liên hệ.
    const today = vietnamNow().date;
    for (const item of items as Row[]) {
      const accountId = asString(item.id);
      const role = normalizeAccountRole(asString(item.role));
      const before = previousProjects.get(accountId) ?? new Set<string>();
      const after = new Set(
        role !== "Admin" && Array.isArray(item.projectIds)
          ? (item.projectIds as unknown[]).map((pid) => asString(pid).trim()).filter(Boolean)
          : role === "Admin"
            ? []
            : [...before],
      );
      for (const pid of after) {
        if (!before.has(pid)) await setProjectManager(pid, accountId, today);
        else await syncProjectContact(pid);
      }
      for (const pid of before) {
        if (!after.has(pid)) await syncProjectContact(pid);
      }
    }
    return getAccounts();
  }
  if (resource === "project-managers" && !Array.isArray(body.accountIds)) {
    await ensureAccountProjectsSchema();
    const projectId = asString(body.projectId).trim();
    if (!projectId) throw new UserFacingError("Thiếu mã dự án.");
    return setProjectManager(projectId, asString(body.accountId).trim() || null, asString(body.startDate));
  }
  if (resource === "project-managers") {
    await ensureAccountProjectsSchema();
    const projectId = asString(body.projectId).trim();
    if (!projectId) throw new UserFacingError("Thiếu mã dự án.");
    const requested = new Set(
      (Array.isArray(body.accountIds) ? body.accountIds : []).map((id: unknown) => asString(id).trim()).filter(Boolean),
    );
    const managerIds = (await getProjectManagers(projectId)).map((item) => item.id);
    await transaction(async (connection) => {
      // Chỉ thay phần gán của các tài khoản Manage cho đúng dự án này, không đụng tới dự án khác.
      for (const accountId of managerIds) {
        if (requested.has(accountId)) {
          await connection.execute(
            "INSERT IGNORE INTO account_projects (account_id, project_id) VALUES (?, ?)",
            [accountId, projectId],
          );
        } else {
          await connection.execute(
            "DELETE FROM account_projects WHERE account_id = ? AND project_id = ?",
            [accountId, projectId],
          );
        }
      }
    });
    return getProjectManagers(projectId);
  }
  if (resource === "customer-accounts") {
    await ensureCustomerAccountsSchema();
    // Tạo tài khoản mặc định cho dự án chưa có: đã có thì giữ nguyên, không ghi đè tên đăng nhập / mật khẩu của khách.
    if (body.onlyIfMissing === true) {
      const [existing] = await queryRows<Row>("SELECT id FROM customer_accounts WHERE id = ? LIMIT 1", [asString(body.id)]);
      if (existing) return getResource(resource, new NextRequest("http://localhost/api/ems/customer-accounts"));
    }
    const rawPassword = asString(body.password).trim();
    const insertPassword = rawPassword || DEFAULT_PASSWORD;
    const role = asString(body.role).trim() || "Admin";
    // Trùng username / email với tài khoản khác: ON DUPLICATE KEY bên dưới sẽ ghi đè (chiếm) tài khoản đó.
    const [clash] = await queryRows<Row>(
      "SELECT id FROM customer_accounts WHERE (username = ? OR email = ?) AND id <> ? LIMIT 1",
      [asString(body.username), asString(body.email), asString(body.id)],
    );
    if (clash) throw new UserFacingError("Tên đăng nhập hoặc email đã được tài khoản khác sử dụng.");
    await emsDb.execute(
      `INSERT INTO customer_accounts (id, username, email, display_name, role, project_id, password_hash)
       VALUES (?, ?, ?, ?, ?, ?, SHA2(?, 256))
       ON DUPLICATE KEY UPDATE username=VALUES(username), email=VALUES(email),
         display_name=VALUES(display_name), role=VALUES(role), project_id=VALUES(project_id),
         password_hash=IF(? = 1, SHA2(?, 256), password_hash)`,
      [body.id, body.username, body.email, body.displayName, role, body.projectId, insertPassword, rawPassword ? 1 : 0, rawPassword],
    );
    return getResource(resource, new NextRequest("http://localhost/api/ems/customer-accounts"));
  }
  if (resource === "projects") {
    if (Array.isArray(body.items)) {
      for (const item of body.items as Row[]) await saveResource(resource, item);
      return getProjects();
    }
    const meterTypes = Array.isArray(body.meterTypes) ? body.meterTypes.filter(Boolean) as string[] : [];
    const recipients = Array.isArray(body.recipients) ? body.recipients as Row[] : [];
    await ensureRecipientChannelsColumn();
    await ensureNotifierSchema();
    const startDate = projectDateForDb(body.startDate);
    if (!startDate) throw new Error("startDate must use YYYY-MM-DD or DD/MM/YYYY format");
    const [existingProject] = await queryRows<Row>("SELECT id FROM projects WHERE id = ? LIMIT 1", [body.id]);
    await transaction(async (connection) => {
      await connection.execute(
        `INSERT INTO projects (id, initials, accent, name, customer, status, start_date,
           contact_name, phone, email, address, logo_url)
         VALUES (?, ?, ?, ?, ?, ?, STR_TO_DATE(?, '%Y-%m-%d'),
           ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE initials=VALUES(initials), accent=VALUES(accent),
           name=VALUES(name), customer=VALUES(customer), status=VALUES(status),
           start_date=VALUES(start_date), contact_name=VALUES(contact_name),
           phone=VALUES(phone), email=VALUES(email), address=VALUES(address),
           logo_url=VALUES(logo_url)`,
        [body.id, body.initials, body.accent, body.name, body.customer, body.status,
          startDate, body.contactName || null, body.phone || null,
          body.email || null, body.address || null, body.logoUrl || null],
      );
      await connection.execute("DELETE FROM project_meter_types WHERE project_id = ?", [body.id]);
      for (const meterType of meterTypes) {
        await connection.execute(
          `INSERT IGNORE INTO meter_types (name, description, icon, builtin)
           VALUES (?, 'Loại điểm đo tùy chỉnh', 'generic', 0)`,
          [meterType],
        );
        await connection.execute(
          "INSERT IGNORE INTO project_meter_types (project_id, meter_type_name) VALUES (?, ?)",
          [body.id, meterType],
        );
      }
      await connection.execute("DELETE FROM alert_recipients WHERE project_id = ?", [body.id]);
      for (const recipient of recipients) {
        if (!recipient.name && !recipient.email && !recipient.phone) continue;
        await connection.execute(
          `INSERT INTO alert_recipients (id, project_id, name, email, phone, channels, telegram_chat_id, zalo_user_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            recipientKey(recipient.id),
            body.id,
            recipient.name || "",
            recipient.email || "",
            recipient.phone || "",
            cleanChannels(recipient.channels).join(","),
            asString(recipient.telegramChatId).trim().slice(0, 64) || null,
            asString(recipient.zaloUserId).trim().slice(0, 64) || null,
          ],
        );
      }
    });
    const session = await getServerSession();
    if (session?.portal === "admin" && !isAdminRole(session)) {
      await ensureAccountProjectsSchema();
      if (!existingProject) {
        // Tài khoản Manage tự tạo dự án thì là người quản lý dự án đó.
        await setProjectManager(asString(body.id), session.userId, vietnamNow().date);
      } else {
        await emsDb.execute(
          "INSERT IGNORE INTO account_projects (account_id, project_id) VALUES (?, ?)",
          [session.userId, body.id],
        );
      }
    }
    // Thông tin liên hệ luôn theo người quản lý (nếu dự án đã có người quản lý).
    await ensureAccountProjectsSchema();
    await syncProjectContact(asString(body.id), undefined, { keepIfNone: true });
    if (!existingProject) {
      // Thông báo (chuông) cho các quản trị viên: có dự án mới được khởi tạo.
      await ensureProjectEventsSchema();
      await addProjectEvent(emsDb, {
        type: "project_created",
        projectId: asString(body.id),
        projectName: asString(body.name) || asString(body.id),
        actor: session,
      });
    }
    return getProjects(asString(body.id));
  }
  if (resource === "devices") {
    await ensureDeviceColumns();
    await ensureMeterCatalogSchema();
    if (Array.isArray(body.items)) {
      for (const item of body.items as Row[]) await saveResource(resource, item);
      return getDevices();
    }
    const [previousDevice] = await queryRows<Row>("SELECT serial_number AS sn FROM devices WHERE id = ?", [
      asString(body.id),
    ]);
    // Chỉ sửa "Hàm nhận dữ liệu" (tên, mô tả, đơn vị…): không đụng serial / model nên cho phép cả khi đang gắn dự án.
    if (body.registersOnly === true) {
      if (!previousDevice) throw new UserFacingError("Không tìm thấy đồng hồ.");
      const registers = Array.isArray(body.registers) ? body.registers : [];
      await emsDb.execute("UPDATE devices SET registers = ? WHERE id = ?", [
        registers.length ? JSON.stringify(registers) : null,
        asString(body.id),
      ]);
      return getDevices(asString(body.id));
    }
    if (previousDevice) {
      // Đồng hồ đang gắn vào điểm đo của dự án: khoá chỉnh sửa (đổi serial / model sẽ làm lệch dữ liệu đã đo).
      const linked = (await deviceProjectLinks(asString(body.id))).get(asString(body.id)) ?? [];
      if (linked.length > 0) {
        const where = linked.map((item) => `${item.projectName} (${item.meterName})`).join(", ");
        throw new UserFacingError(
          `Đồng hồ đang được gắn tại: ${where}. Không thể chỉnh sửa khi đồng hồ đang gắn vào dự án — hãy gỡ đồng hồ khỏi điểm đo trước.`,
        );
      }
    }
    await emsDb.execute(
      `INSERT INTO devices
        (id, name, serial_number, brand_model, brand, device_type, category, kind, status,
         last_sync_label, protocol, notes, image, extra_fields, registers, model_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE name=VALUES(name), serial_number=VALUES(serial_number),
         brand_model=VALUES(brand_model), brand=VALUES(brand), device_type=VALUES(device_type),
         category=VALUES(category), kind=VALUES(kind), status=VALUES(status),
         last_sync_label=VALUES(last_sync_label), protocol=VALUES(protocol), notes=VALUES(notes),
         image=VALUES(image), extra_fields=VALUES(extra_fields), registers=VALUES(registers),
         model_id=VALUES(model_id)`,
      [body.id, body.name, body.sn, body.brandModel, body.brand, body.type, body.category || null,
        body.kind, body.status, body.lastSync, body.protocol || null, body.notes || null,
        body.image || null,
        body.extraFields ? JSON.stringify(body.extraFields) : null,
        body.registers ? JSON.stringify(body.registers) : null,
        asString(body.modelId) || null],
    );
    // Điểm đo lưu kèm serial của thiết bị đã chọn: đổi serial ở trang Thiết bị thì cập nhật theo.
    const oldSerial = asString(previousDevice?.sn).trim();
    const newSerial = asString(body.sn).trim();
    if (oldSerial && newSerial && oldSerial !== newSerial) {
      await emsDb.execute(
        "UPDATE meter_points SET serial_number = ? WHERE device_id = ? AND TRIM(serial_number) = ?",
        [newSerial, asString(body.id), oldSerial],
      );
    }
    return getDevices(asString(body.id));
  }
  if (resource === "meter-types") {
    await ensureMeterCatalogSchema();
    const previousName = asString(body.previousName);
    const name = asString(body.name).trim();
    if (!name) throw new Error("Tên loại điểm đo không được để trống.");
    // Chỉ cập nhật mã nhận dạng khi client gửi trường gatewayCode (các luồng cũ không gửi → giữ nguyên).
    const hasGatewayCode = Object.prototype.hasOwnProperty.call(body, "gatewayCode");
    const gatewayCode = hasGatewayCode ? parseTypeCode(body.gatewayCode) : null;
    if (hasGatewayCode) await assertTypeCodeAvailable(previousName || name, gatewayCode);
    if (previousName) await assertTypeEditable(previousName, name, gatewayCode, hasGatewayCode);
    await transaction(async (connection) => {
      if (previousName && previousName !== name) {
        await connection.execute(
          `INSERT INTO meter_types (name, description, icon, builtin)
           SELECT ?, description, icon, builtin FROM meter_types WHERE name = ?
           ON DUPLICATE KEY UPDATE description=VALUES(description)`,
          [name, previousName],
        );
        await connection.execute("UPDATE project_meter_types SET meter_type_name = ? WHERE meter_type_name = ?", [name, previousName]);
        await connection.execute("UPDATE meter_models SET meter_type_name = ? WHERE meter_type_name = ?", [name, previousName]);
        await connection.execute("UPDATE devices SET device_type = ? WHERE device_type = ?", [name, previousName]);
        await connection.execute(
          "UPDATE meter_types SET gateway_code = (SELECT code FROM (SELECT gateway_code AS code FROM meter_types WHERE name = ?) prev) WHERE name = ?",
          [previousName, name],
        );
        await connection.execute("DELETE FROM meter_types WHERE name = ? AND builtin = 0", [previousName]);
      } else {
        await connection.execute(
          `INSERT INTO meter_types (name, description, icon, builtin) VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE description=VALUES(description), icon=VALUES(icon), builtin=VALUES(builtin)`,
          [name, body.description || "Loại điểm đo tùy chỉnh", isMeterTypeIcon(body.icon) ? body.icon : "generic", body.builtin ? 1 : 0],
        );
      }
      if (hasGatewayCode) {
        await connection.execute("UPDATE meter_types SET gateway_code = ? WHERE name = ?", [gatewayCode, name]);
      }
      // Icon / màu do quản trị viên chọn (chỉ nhận giá trị trong danh sách có sẵn).
      if (isMeterTypeIcon(body.icon)) {
        await connection.execute("UPDATE meter_types SET icon = ? WHERE name = ?", [body.icon, name]);
      }
      if (Object.prototype.hasOwnProperty.call(body, "color")) {
        const color = isMeterTypeColor(body.color) ? body.color : null;
        await connection.execute("UPDATE meter_types SET color = ? WHERE name = ?", [color, name]);
      }
    });
    invalidateCatalogCache();
    return getResource(resource, new NextRequest("http://localhost/api/ems/meter-types"));
  }
  if (resource === "client-meters") {
    const projectId = asString(body.projectId);
    const meters = Array.isArray(body.meters) ? body.meters as Row[] : [];
    if (!projectId) throw new Error("projectId is required");
    {
      const serialDevices = await queryRows<Row>("SELECT id, serial_number AS sn FROM devices").catch(() => [] as Row[]);
      const snByDevice = new Map(serialDevices.map((d) => [String(d.id), asString(d.sn)]));
      const effectiveSerial = (serial: unknown, deviceId: unknown) =>
        normalizeSerial(serial) || normalizeSerial(snByDevice.get(asString(deviceId)) ?? "");
      // Chỉ kiểm tra serial mới hoặc vừa đổi: dữ liệu cũ đã trùng không chặn các lần lưu khác của dự án.
      const currentRows = await queryRows<Row>(
        "SELECT id, serial_number AS serialNumber, device_id AS deviceId FROM meter_points WHERE project_id = ?",
        [projectId],
      ).catch(() => [] as Row[]);
      const currentSerial = new Map(
        currentRows.map((row) => [asString(row.id), effectiveSerial(row.serialNumber, row.deviceId).toLowerCase()]),
      );
      const serials = meters
        .map((meter) => effectiveSerial(meter.serialNumber, meter.deviceId))
        .filter((serial, index) => serial && currentSerial.get(asString(meters[index].id)) !== serial.toLowerCase());
      const [conflict] = await findSerialConflicts(projectId, serials);
      if (conflict) throw new UserFacingError(serialConflictMessage(conflict));

      // Gỡ đồng hồ khỏi dự án (điểm đo đang có đồng hồ mà lần lưu này bỏ trống, hoặc bị xoá hẳn) chỉ Admin được làm.
      const nextById = new Map(meters.map((meter) => [asString(meter.id), meter]));
      const removedFrom = currentRows.filter((row) => {
        if (!currentSerial.get(asString(row.id))) return false;
        const next = nextById.get(asString(row.id));
        return !next || !effectiveSerial(next.serialNumber, next.deviceId);
      });
      if (removedFrom.length > 0) {
        const session = await getServerSession();
        if (!isAdminRole(session)) {
          const names = await queryRows<Row>(
            `SELECT name FROM meter_points WHERE project_id = ? AND id IN (${removedFrom.map(() => "?").join(",")})`,
            [projectId, ...removedFrom.map((row) => asString(row.id))],
          ).catch(() => [] as Row[]);
          throw new UserFacingError(
            `Chỉ Admin mới được gỡ đồng hồ khỏi dự án (điểm đo: ${names.map((row) => asString(row.name)).join(", ") || removedFrom.length}).`,
          );
        }
      }

      // Trong cùng dự án: một đồng hồ chỉ được gắn cho MỘT điểm đo (gắn 2 điểm đo thì dữ liệu bị tính 2 lần).
      // Chỉ chặn khi có điểm đo vừa gắn / vừa đổi sang đồng hồ đó, để dữ liệu cũ đã trùng không chặn lần lưu khác.
      const pointsBySerial = new Map<string, { name: string; changed: boolean }[]>();
      meters.forEach((meter) => {
        const serial = effectiveSerial(meter.serialNumber, meter.deviceId);
        if (!serial) return;
        const key = serial.toLowerCase();
        const list = pointsBySerial.get(key) ?? [];
        list.push({
          name: asString(meter.name) || asString(meter.code) || asString(meter.id),
          changed: currentSerial.get(asString(meter.id)) !== key,
        });
        pointsBySerial.set(key, list);
      });
      for (const [serial, points] of pointsBySerial) {
        if (points.length > 1 && points.some((point) => point.changed)) {
          throw new UserFacingError(
            `Đồng hồ serial ${serial} đang được gắn cho ${points.length} điểm đo (${points
              .map((point) => `"${point.name}"`)
              .join(", ")}). Mỗi đồng hồ chỉ được gắn cho một điểm đo.`,
          );
        }
      }
    }
    await emsDb
      .query(
        `CREATE TABLE IF NOT EXISTS meter_point_history (
           id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
           project_id VARCHAR(64) NOT NULL,
           meter_point_id VARCHAR(100) NOT NULL,
           category VARCHAR(100) NULL,
           serial_number VARCHAR(100) NOT NULL,
           valid_from DATETIME NOT NULL DEFAULT '2020-01-01 00:00:00',
           valid_to DATETIME NULL,
           PRIMARY KEY (id),
           KEY idx_mph_point (project_id, meter_point_id, valid_from)
         ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      )
      .catch(() => undefined);

    const existingPoints = await queryRows<Row>(
      `SELECT mp.id, COALESCE(NULLIF(TRIM(mp.serial_number), ''), d.serial_number) AS serialNumber, d.category
         FROM meter_points mp
         LEFT JOIN devices d ON d.id = mp.device_id
        WHERE mp.project_id = ?`,
      [projectId],
    ).catch(() => [] as Row[]);
    const allDevices = await queryRows<Row>(
      `SELECT id, serial_number AS sn, category FROM devices`,
    ).catch(() => [] as Row[]);
    const deviceById = new Map(allDevices.map((d) => [String(d.id), d]));
    const oldByPoint = new Map(existingPoints.map((p) => [String(p.id), p]));

    // Mốc gắn / gỡ đồng hồ làm tròn LÊN đầu khung 15 phút kế tiếp (giờ UTC, trùng khung 15 phút giờ Việt Nam):
    // bảng tổng hợp 15 phút chia đúng tại mốc, dự án cũ nhận dữ liệu tới mốc, dự án mới tính từ mốc (không chồng lấn).
    const cutAt = new Date(Math.ceil(Date.now() / 900_000) * 900_000).toISOString().slice(0, 19).replace("T", " ");
    await transaction(async (connection) => {
      for (const meter of meters) {
        const pointId = asString(meter.id);
        const dev = meter.deviceId ? deviceById.get(asString(meter.deviceId)) : undefined;
        const newSerial = (asString(meter.serialNumber).trim() || asString(dev?.sn).trim()).replace(/^SN:\s*/i, "");
        const newCat = asString(dev?.category).trim() || "PM2230";
        const prev = oldByPoint.get(pointId);
        const oldSerial = prev ? asString(prev.serialNumber).trim().replace(/^SN:\s*/i, "") : "";
        const oldCat = prev ? asString(prev.category).trim() || "PM2230" : "PM2230";

        if (oldSerial && !newSerial) {
          // Gỡ đồng hồ khỏi điểm đo: giữ dữ liệu cũ (tới thời điểm gỡ), dữ liệu mới không tính cho điểm đo này nữa.
          const [closed] = await connection.execute(
            `UPDATE meter_point_history
                SET valid_to = '${cutAt}'
              WHERE project_id = ? AND meter_point_id = ? AND serial_number = ? AND valid_to IS NULL`,
            [projectId, pointId, oldSerial],
          );
          if (((closed as { affectedRows?: number }).affectedRows ?? 0) === 0) {
            const [[lastRow]] = await connection.query<RowDataPacket[]>(
              `SELECT DATE_FORMAT(MAX(valid_to), '%Y-%m-%d %H:%i:%s') AS lastTo
                 FROM meter_point_history WHERE project_id = ? AND meter_point_id = ?`,
              [projectId, pointId],
            );
            await connection.execute(
              `INSERT INTO meter_point_history (project_id, meter_point_id, category, serial_number, valid_from, valid_to)
               VALUES (?, ?, ?, ?, ?, '${cutAt}')`,
              [projectId, pointId, oldCat, oldSerial, asString(lastRow?.lastTo) || "2020-01-01 00:00:00"],
            );
          }
        }
        if (!oldSerial && newSerial) {
          // Gắn đồng hồ vào điểm đo (điểm đo mới hoặc trước đó chưa có đồng hồ).
          // - Đồng hồ từng gắn ở điểm đo khác / dự án khác (có lịch sử): dữ liệu chỉ tính TỪ BÂY GIỜ, dữ liệu
          //   trước đó thuộc nơi gắn cũ.
          // - Đồng hồ chưa từng gắn ở đâu (lắp mới, gateway chạy trước khi khai báo dự án): giữ cả dữ liệu trước đó.
          const [usedBefore] = await connection.query<RowDataPacket[]>(
            "SELECT 1 AS ok FROM meter_point_history WHERE serial_number = ? LIMIT 1",
            [newSerial],
          );
          await connection.execute(
            `UPDATE meter_point_history SET valid_to = '${cutAt}'
              WHERE project_id = ? AND meter_point_id = ? AND valid_to IS NULL`,
            [projectId, pointId],
          );
          if (usedBefore.length) {
            await connection.execute(
              `INSERT INTO meter_point_history (project_id, meter_point_id, category, serial_number, valid_from, valid_to)
               VALUES (?, ?, ?, ?, '${cutAt}', NULL)`,
              [projectId, pointId, newCat, newSerial],
            );
          } else {
            await connection.execute(
              `INSERT INTO meter_point_history (project_id, meter_point_id, category, serial_number, valid_from, valid_to)
               VALUES (?, ?, ?, ?, '2020-01-01 00:00:00', NULL)`,
              [projectId, pointId, newCat, newSerial],
            );
          }
        }
        if (oldSerial && newSerial && oldSerial !== newSerial) {
          // Đóng hiệu lực của đồng hồ cũ tại thời điểm thay thế
          const [updated] = await connection.execute(
            `UPDATE meter_point_history
                SET valid_to = '${cutAt}'
              WHERE project_id = ? AND meter_point_id = ? AND serial_number = ? AND valid_to IS NULL`,
            [projectId, pointId, oldSerial],
          );
          const affected = (updated as { affectedRows?: number }).affectedRows ?? 0;
          if (affected === 0) {
            await connection.execute(
              `INSERT INTO meter_point_history (project_id, meter_point_id, category, serial_number, valid_from, valid_to)
               VALUES (?, ?, ?, ?, '2020-01-01 00:00:00', '${cutAt}')`,
              [projectId, pointId, oldCat, oldSerial],
            );
          }
          // Mở hiệu lực cho đồng hồ mới
          await connection.execute(
            `INSERT INTO meter_point_history (project_id, meter_point_id, category, serial_number, valid_from, valid_to)
             VALUES (?, ?, ?, ?, '${cutAt}', NULL)`,
            [projectId, pointId, newCat, newSerial],
          );
        }
      }

      // Điểm đo bị xoá hẳn khi đang gắn đồng hồ: ghi mốc gỡ (để biết đồng hồ rời dự án lúc nào).
      const keptIds = new Set(meters.map((meter) => asString(meter.id)));
      for (const prev of existingPoints) {
        const pointId = asString(prev.id);
        const serial = asString(prev.serialNumber).trim().replace(/^SN:\s*/i, "");
        if (keptIds.has(pointId) || !serial) continue;
        const [closed] = await connection.execute(
          `UPDATE meter_point_history SET valid_to = '${cutAt}'
            WHERE project_id = ? AND meter_point_id = ? AND valid_to IS NULL`,
          [projectId, pointId],
        );
        if (((closed as { affectedRows?: number }).affectedRows ?? 0) === 0) {
          await connection.execute(
            `INSERT INTO meter_point_history (project_id, meter_point_id, category, serial_number, valid_from, valid_to)
             VALUES (?, ?, ?, ?, '2020-01-01 00:00:00', '${cutAt}')`,
            [projectId, pointId, asString(prev.category).trim() || "PM2230", serial],
          );
        }
      }

      // Điểm đo đang có thì cập nhật tại chỗ, chỉ xoá điểm không còn trong danh sách: xoá hết rồi tạo lại sẽ làm mọi
      // dòng nhật ký cảnh báo mất liên kết với điểm đo (alert_events.meter_point_id, ON DELETE SET NULL).
      const [savedPoints] = await connection.query<RowDataPacket[]>(
        "SELECT id FROM meter_points WHERE project_id = ? FOR UPDATE",
        [projectId],
      );
      const savedIds = new Set(savedPoints.map((row) => asString(row.id)));
      const removedIds = [...savedIds].filter((id) => !keptIds.has(id));
      if (removedIds.length) {
        await connection.query(
          `DELETE FROM meter_points WHERE project_id = ? AND id IN (${removedIds.map(() => "?").join(",")})`,
          [projectId, ...removedIds],
        );
      }
      // Mã tạm: hai điểm đo đổi mã cho nhau không vướng khoá (project_id, code). Điểm cha đặt sau khi đã đủ điểm đo.
      await connection.execute(
        "UPDATE meter_points SET parent_id = NULL, code = CONCAT('~', id) WHERE project_id = ?",
        [projectId],
      );
      for (const meter of meters) {
        const dev = meter.deviceId ? deviceById.get(asString(meter.deviceId)) : undefined;
        const resolvedSerial = asString(meter.serialNumber).trim() || asString(dev?.sn).trim() || null;
        await connection.execute(
          savedIds.has(asString(meter.id))
            ? `UPDATE meter_points
                  SET name = ?, code = ?, device_type = ?, utility = ?, device_id = ?, serial_number = ?
                WHERE project_id = ? AND id = ?`
            : `INSERT INTO meter_points (name, code, device_type, utility, device_id, serial_number, project_id, id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [meter.name, meter.code, meter.type, meter.utility, meter.deviceId || null, resolvedSerial, projectId, meter.id],
        );
      }
      for (const meter of meters) {
        if (!meter.parentId) continue;
        await connection.execute("UPDATE meter_points SET parent_id = ? WHERE project_id = ? AND id = ?", [
          meter.parentId,
          projectId,
          meter.id,
        ]);
      }
    });
    return getResource(resource, new NextRequest(`http://localhost/api/ems/client-meters?projectId=${encodeURIComponent(projectId)}`));
  }
  if (resource === "emission-factors") {
    const group = body;
    const gases = Array.isArray(group.gases) ? group.gases as Row[] : [];
    await ensureEmissionFactorOrdering();
    await transaction(async (connection) => {
      await connection.execute(
        `INSERT INTO emission_factor_groups (id, name, source) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE name=VALUES(name), source=VALUES(source)`,
        [group.id, group.name, group.source || ""],
      );
      await connection.execute("DELETE FROM emission_factor_gases WHERE group_id = ?", [group.id]);
      for (const [index, gas] of gases.entries()) {
        await connection.execute(
          `INSERT INTO emission_factor_gases (group_id, gas_key, gas_label, factor_value, unit, sort_order)
           VALUES (?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE gas_label=VALUES(gas_label), factor_value=VALUES(factor_value), unit=VALUES(unit),
             sort_order=VALUES(sort_order)`,
          [group.id, gas.key, gas.label, asNumber(gas.value), gas.unit || "", index],
        );
      }
    });
    return getResource(resource, new NextRequest("http://localhost/api/ems/emission-factors"));
  }
  if (resource === "ghg-sources") {
    await ensureGhgColumns();
    await ensureEmissionFactorOrdering();
    const projectId = asString(body.projectId);
    const sources = Array.isArray(body.sources) ? body.sources as Row[] : [];
    if (!projectId) throw new Error("projectId is required");
    await transaction(async (connection) => {
      await connection.execute("DELETE FROM ghg_emission_sources WHERE project_id = ?", [projectId]);
      for (const source of sources) {
        const factorId = asString(source.factorId);
        const [rawGroupId, rawGasKey] = factorId.split(":");
        const factorGroupId =
          !rawGroupId || rawGroupId === "none" ? null : rawGroupId;
        const gasKey = !rawGasKey || rawGasKey === "none" ? null : rawGasKey;
        const multipliers = asMultipliers(source.multipliers);
        const manualMonthly = asManualMonthly(source.manualMonthly);
        const variables = asGhgVariables(source.variables);
        const manualEntries = asManualEntries(source.manualEntries);
        const snapshot = factorGroupId ? asFactorSnapshot(source.factorGroupName, source.gases) : null;
        await connection.execute(
          `INSERT INTO ghg_emission_sources
            (id, project_id, scope_id, name, input_method, factor_group_id, gas_key,
             factor_value, formula, multipliers_json, applied_at, meter_point_id,
             manual_value, manual_unit, manual_monthly_json, variables_json, manual_entries_json, tons_co2e,
             factor_snapshot_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [source.id, projectId, asNumber(source.scope), source.name, source.method,
            factorGroupId, gasKey, asNumber(source.factorValue),
            source.formula || "", multipliers.length ? JSON.stringify(multipliers) : null,
            source.appliedAt, asString(source.meterPointId) || null,
            source.manualValue == null ? null : asNumber(source.manualValue),
            asString(source.manualUnit) || null,
            manualMonthly ? JSON.stringify(manualMonthly) : null,
            variables.length ? JSON.stringify(variables) : null,
            manualEntries && Object.keys(manualEntries).length ? JSON.stringify(manualEntries) : null,
            source.tons == null ? null : asNumber(source.tons),
            snapshot ? JSON.stringify(snapshot) : null],
        );
      }
    });
    return getResource(resource, new NextRequest(`http://localhost/api/ems/ghg-sources?projectId=${encodeURIComponent(projectId)}`));
  }
  if (resource === "alert-events") {
    const id = asString(body.id);
    const projectId = asString(body.projectId);
    if (!id || !projectId) throw new Error("id and projectId are required");
    await emsDb.execute(
      `UPDATE alert_events
          SET status = COALESCE(?, status), note = ?, category = COALESCE(?, category),
              message = COALESCE(?, message), threshold_value = COALESCE(?, threshold_value),
              acknowledged_by = ?, acknowledged_at = ?
        WHERE id = ? AND project_id = ?`,
      [body.status || null, body.note ?? null, body.category || null, body.message || null,
        body.thresholdValue == null ? null : asNumber(body.thresholdValue), body.acknowledgedBy || null,
        body.acknowledgedAt || null, id, projectId],
    );
    return getResource(resource, new NextRequest(`http://localhost/api/ems/alert-events?projectId=${encodeURIComponent(projectId)}`));
  }
  if (resource === "diagram-states") {
    const projectId = asString(body.projectId);
    const utility = asString(body.utility);
    if (!projectId || !utility) throw new Error("projectId and utility are required");
    await ensureDiagramDisplaysColumn();
    await emsDb.execute(
      `INSERT INTO diagram_states (project_id, utility, positions, viewport, displays)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         positions=VALUES(positions),
         viewport=VALUES(viewport),
         displays=VALUES(displays)`,
      [
        projectId,
        utility,
        JSON.stringify(body.positions ?? {}),
        body.viewport ? JSON.stringify(body.viewport) : null,
        body.displays ? JSON.stringify(body.displays) : null,
      ],
    );
    return getResource(resource, new NextRequest(`http://localhost/api/ems/diagram-states?projectId=${encodeURIComponent(projectId)}&utility=${encodeURIComponent(utility)}`));
  }
  if (resource === "project-settings") {
    const projectId = asString(body.projectId);
    if (!projectId) throw new Error("projectId is required");
    await ensureProjectSettingsTable();
    const existing = await queryRows<Row>(
      `SELECT payload FROM project_settings WHERE project_id = ? ORDER BY updated_at DESC LIMIT 1`,
      [projectId],
    );
    const current = jsonField<Row>(existing[0]?.payload, {});
    const incoming =
      body.payload && typeof body.payload === "object" && !Array.isArray(body.payload)
        ? (body.payload as Row)
        : jsonField<Row>(body.payload, {});
    // Cấu hình trang chủ: chỉ quản trị viên đặt (Sửa dự án → Cấu hình trang chủ), khách hàng gửi lên thì bỏ qua.
    if ("dashboardConfig" in incoming && (await getServerSession())?.portal !== "admin") delete incoming.dashboardConfig;
    const merged = { ...current, ...incoming };
    const payload = JSON.stringify(merged);
    await emsDb.execute(
      `INSERT INTO project_settings (project_id, payload) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE payload = VALUES(payload), updated_at = CURRENT_TIMESTAMP`,
      [projectId, payload],
    );
    resetAlertEvalThrottle(projectId);
    forgetAlertDelays();
    void evaluateProjectAlerts(projectId);
    return getResource(resource, new NextRequest(`http://localhost/api/ems/project-settings?projectId=${encodeURIComponent(projectId)}`));
  }
  throw new Error(`Unknown resource: ${resource}`);
}

async function deleteResource(resource: string, request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id");
  if (!id) throw new Error("id is required");
  const tables: Record<string, string> = {
    accounts: "accounts",
    devices: "devices",
    "emission-factors": "emission_factor_groups",
    "meter-types": "meter_types",
    "customer-accounts": "customer_accounts",
    "ghg-sources": "ghg_emission_sources",
  };
  if (resource === "diagram-states") {
    const projectId = request.nextUrl.searchParams.get("projectId");
    const utility = request.nextUrl.searchParams.get("utility");
    if (!projectId || !utility) throw new Error("projectId and utility are required");
    await emsDb.execute("DELETE FROM diagram_states WHERE project_id = ? AND utility = ?", [projectId, utility]);
    return { ok: true };
  }
  if (resource === "projects") {
    // Không xoá trực tiếp: DELETE /projects tạo yêu cầu xoá, dự án chỉ bị xoá khi một Admin khác duyệt.
    throw new UserFacingError("Xoá dự án phải qua yêu cầu và được Admin khác duyệt.");
  }
  const table = tables[resource];
  if (!table) throw new Error(`Delete is not supported for ${resource}`);
  const key = resource === "emission-factors" ? "id" : resource === "meter-types" ? "name" : "id";
  if (resource === "meter-types") {
    const [typeRow] = await queryRows<Row>("SELECT builtin FROM meter_types WHERE name = ? LIMIT 1", [id]);
    if (typeRow && Number(typeRow.builtin)) {
      throw new UserFacingError("Không thể xóa loại đồng hồ mặc định (chỉ sửa mô tả và mã nhận dạng).");
    }
    await assertTypeDeletable(id);
    invalidateCatalogCache();
  }
  if (resource === "devices") {
    await ensureDeviceColumns();
    const linked = (await deviceProjectLinks(id)).get(id) ?? [];
    if (linked.length > 0) {
      const names = linked.map((item) => `${item.projectName} (${item.meterName})`).join(", ");
      throw new UserFacingError(
        `Đồng hồ đang được gắn trong dự án: ${names}. Hãy gỡ đồng hồ khỏi điểm đo trong dự án trước khi xóa.`,
      );
    }
  }
  if (resource === "accounts") {
    await ensureAccountProjectsSchema();
    const ownProjects = await queryRows<Row>("SELECT project_id AS projectId FROM account_projects WHERE account_id = ?", [id]);
    await emsDb.execute("DELETE FROM account_projects WHERE account_id = ?", [id]);
    for (const row of ownProjects) await syncProjectContact(asString(row.projectId));
    await emsDb.execute("DELETE FROM auth_sessions WHERE portal = 'admin' AND user_id = ?", [id]);
  }
  if (resource === "customer-accounts") {
    await emsDb.execute("DELETE FROM auth_sessions WHERE portal = 'customer' AND user_id = ?", [id]);
  }
  if (resource === "emission-factors") {
    await emsDb.execute("DELETE FROM emission_factor_gases WHERE group_id = ?", [id]);
  }
  await emsDb.execute(`DELETE FROM ${table} WHERE ${key} = ?`, [id]);
  return { ok: true };
}

/** Giờ lưu dạng ISO hoặc "YYYY-MM-DD HH:MM:SS" → "YYYY-MM-DD HH:MM:SS"; trống → "". */
function storedKey(value: unknown) {
  return asString(value).replace("T", " ").replace(/Z$/, "").slice(0, 19);
}

/** Tên điểm đo trong nội dung cảnh báo: "... tại <tên>" (vượt ngưỡng) hoặc "Node <tên> (SN: ...)" (kết nối). */
function pointNameFromAlertMessage(message: string) {
  const node = /^Node (.+?) \(SN:/.exec(message);
  if (node) return node[1].trim();
  const at = /vượt ngưỡng cài đặt \([^)]*\) tại (.+)$/.exec(message);
  return at ? at[1].trim() : "";
}

/** Tài nguyên ghi trực tiếp vào bảng của một chức năng trong ma trận phân quyền (POST = thêm / sửa, DELETE = xoá). */
const RESOURCE_MODULE: Record<string, { module: PermissionModuleId; table: string; key: "id" | "name" }> = {
  projects: { module: "projects", table: "projects", key: "id" },
  devices: { module: "devices", table: "devices", key: "id" },
  "emission-factors": { module: "emissionFactors", table: "emission_factor_groups", key: "id" },
  // Loại đồng hồ khoá theo tên; đổi tên thì tên cũ nằm ở previousName.
  "meter-types": { module: "meterTypes", table: "meter_types", key: "name" },
};

/**
 * Kiểm tra ma trận phân quyền: chưa đăng nhập / tài khoản khách hàng bị chặn, Admin luôn được phép.
 * POST: mã chưa có trong bảng = Thêm, đã có = Sửa. Trả về Response khi bị chặn, null khi được phép.
 */
async function gateModuleWrite(resource: string, method: "POST" | "DELETE", body?: Row): Promise<Response | null> {
  const target = RESOURCE_MODULE[resource];
  if (!target) return null;
  const session = await getServerSession();
  if (!session) return forbidden("Vui lòng đăng nhập.");
  // "Hàm nhận dữ liệu" của đồng hồ cũng sửa được từ cấu hình trong dự án (cả trang khách hàng).
  const registersOnly = resource === "devices" && method === "POST" && body?.registersOnly === true;
  if (session.portal !== "admin") {
    return registersOnly ? null : forbidden("Tài khoản khách hàng không có quyền thay đổi mục này.");
  }
  if (isAdminRole(session)) return null;
  if (registersOnly && hasPermission(session, "projects.update")) return null;
  const need = (action: "create" | "update" | "delete") => `${target.module}.${action}` as Permission;
  if (method === "DELETE") {
    return hasPermission(session, need("delete")) ? null : forbidden("Vai trò của bạn không có quyền xoá mục này.");
  }
  const items = (Array.isArray(body?.items) ? (body?.items as unknown[]) : [body]).filter(
    (item): item is Row => Boolean(item) && typeof item === "object",
  );
  const keyOf = (item: Row) =>
    target.key === "name"
      ? asString(item.previousName).trim() || asString(item.name).trim()
      : asString(item.id).trim();
  const ids = items.map(keyOf).filter(Boolean);
  const existing = ids.length
    ? new Set(
        (
          await queryRows<Row>(
            `SELECT ${target.key} AS id FROM ${target.table} WHERE ${target.key} IN (${ids.map(() => "?").join(",")})`,
            ids,
          )
        ).map((row) => asString(row.id)),
      )
    : new Set<string>();
  const creating = items.some((item) => !existing.has(keyOf(item)));
  const updating = items.some((item) => existing.has(keyOf(item)));
  if (creating && !hasPermission(session, need("create"))) return forbidden("Vai trò của bạn không có quyền thêm mới mục này.");
  if (updating && !hasPermission(session, need("update"))) return forbidden("Vai trò của bạn không có quyền sửa mục này.");
  return null;
}

export async function GET(request: NextRequest, context: Params) {
  try {
    const resource = await resourceName(context);
    if (!RESOURCE_NAMES.has(resource)) return badRequest("Tài nguyên không hợp lệ.");
    const access = await authorizeEms(resource, "GET", request.nextUrl.searchParams);
    if (access.response) return access.response;
    // Bảo vệ đăng nhập: không khai báo trong server-access nên chỉ Admin gọi được.
    if (resource === "login-guard") return Response.json(await loginGuardState(request.headers));
    if (resource === "site-settings") return Response.json(await readSiteInfo());
    // Lịch sử cập nhật: không khai báo trong server-access nên chỉ Admin đọc được.
    if (resource === "changelog") return Response.json(RELEASES);
    if (resource === "server-resources") {
      // Tài nguyên máy chủ: chỉ Admin (không khai báo trong server-access).
      if (!access.session || !isAdminRole(access.session)) return forbidden();
      return Response.json(await getServerResources());
    }
    if (resource === "roles") {
      // Danh sách vai trò: trang phân quyền (Admin) và ô chọn vai trò khi tạo tài khoản.
      const gate = await requirePermission("users.view");
      if (!gate.ok) return forbidden();
      return Response.json(await listRoles());
    }
    if (resource === "notifications") {
      const gate = await requirePermission("projects.view");
      if (!gate.ok || !gate.session) return forbidden();
      return Response.json(await listNotifications(gate.session));
    }
    if (resource === "data-purges") {
      // Xoá dữ liệu theo khoảng ngày: chỉ Admin (không khai báo trong server-access).
      if (!access.session || !isAdminRole(access.session)) return forbidden();
      const params = request.nextUrl.searchParams;
      if (params.get("estimate") === "1") {
        return Response.json(
          await estimateDataPurge({
            projectId: params.get("projectId") ?? "",
            fromDay: params.get("from") ?? "",
            toDay: params.get("to") ?? "",
            includeAlerts: params.get("alerts") === "1",
          }),
        );
      }
      return Response.json(await listDataPurges(access.session));
    }
    if (resource === "alert-library" || resource === "cost-library") {
      const gate = await requirePermission("projects.view");
      if (!gate.ok) return forbidden();
    }
    if (resource === "alarm-codes") {
      // Bảng mã cảnh báo gateway: trang cấu hình cảnh báo (quản trị + khách) cần tên mã; chỉ cần đã đăng nhập.
      if (!(await getServerSession())) return forbidden();
      return Response.json(await getAlarmCodeConfig());
    }
    if (resource === "report-templates") {
      // Trang Báo cáo của cả tài khoản quản trị lẫn khách hàng đều chọn mẫu: chỉ cần đã đăng nhập.
      if (!(await getServerSession())) return forbidden();
      return Response.json(await listReportTemplates());
    }
    if (resource === "notification-settings" || resource === "telegram-chats" || resource === "notification-test") {
      const gate = await requirePermission("notifications.view");
      if (!gate.ok) return forbidden("Vai trò của bạn không có quyền xem cấu hình thông báo.");
      if (resource === "notification-settings") return Response.json(await getMaskedSettings());
      if (resource === "telegram-chats") {
        try {
          return Response.json(await listTelegramChats());
        } catch (error) {
          return badRequest(error instanceof Error ? error.message : "Không lấy được danh sách Telegram.");
        }
      }
      return badRequest("Dùng POST để gửi thử.");
    }
    if (resource === "project-managers") {
      const gate = await requirePermission("projects.view");
      const projectId = request.nextUrl.searchParams.get("projectId") ?? "";
      if (!gate.ok || !canAccessAdminProject(gate.session, projectId)) return forbidden();
    }
    if (resource === "meter-replacements") {
      const gate = await requirePermission("projects.view");
      const projectId = request.nextUrl.searchParams.get("projectId") ?? "";
      if (!gate.ok || !canAccessAdminProject(gate.session, projectId)) return forbidden();
      return Response.json(await listMeterReplacements(projectId));
    }
    return compressedJson(request, filterForSession(resource, access.session, await getResource(resource, request)));
  } catch (error) {
    return serverError(error);
  }
}

export async function POST(request: NextRequest, context: Params) {
  try {
    const resource = await resourceName(context);
    if (!RESOURCE_NAMES.has(resource)) return badRequest("Tài nguyên không hợp lệ.");
    const body = (await request.json().catch(() => null)) as Row | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) return badRequest("Dữ liệu gửi lên không hợp lệ.");
    const access = await authorizeEms(resource, "POST", request.nextUrl.searchParams, body);
    if (access.response) return access.response;
    if (resource === "changelog" || resource === "server-resources") return badRequest("Thao tác không hợp lệ.");
    if (resource === "site-settings") {
      try {
        return Response.json(await saveSite(body));
      } catch (error) {
        if (error instanceof SiteError) return badRequest(error.message);
        throw error;
      }
    }
    if (resource === "login-guard") {
      try {
        if (body.action === "settings") await saveLoginGuardSettings(body, request.headers);
        else if (body.action === "unblock") await unblockLogin(body);
        else return badRequest("Thao tác không hợp lệ.");
      } catch (error) {
        if (error instanceof LoginGuardError) return badRequest(error.message);
        throw error;
      }
      return Response.json(await loginGuardState(request.headers));
    }
    if (resource === "roles") {
      // Chỉ Admin phân quyền cho các vai trò khác.
      const session = await getServerSession();
      if (!isAdminRole(session)) return forbidden("Chỉ Admin được cấu hình phân quyền.");
      try {
        return Response.json(await saveRole(body));
      } catch (error) {
        if (error instanceof RoleError) return badRequest(error.message);
        throw error;
      }
    }
    if (resource === "accounts" || resource === "project-managers") {
      const session = await getServerSession();
      const allowed =
        resource === "project-managers"
          ? hasPermission(session, "users.update")
          : hasPermission(session, "users.create") || hasPermission(session, "users.update");
      if (!allowed) return forbidden("Vai trò của bạn không có quyền quản lý người dùng.");
    }
    if (resource === "alert-library") {
      const gate = await requirePermission("libraries.update");
      if (!gate.ok) return forbidden("Không có quyền chỉnh sửa thư viện cảnh báo.");
    }
    if (resource === "alarm-codes") {
      const gate = await requirePermission("libraries.update");
      if (!gate.ok) return forbidden("Không có quyền sửa bảng mã cảnh báo gateway.");
      return Response.json(await saveAlarmCodeConfig(body));
    }
    if (resource === "cost-library") {
      const gate = await requirePermission("libraries.update");
      if (!gate.ok) return forbidden("Không có quyền chỉnh sửa thư viện chi phí.");
      await ensureAlertLibrarySchema();
      const templates = (Array.isArray(body.templates) ? (body.templates as unknown[]) : [])
        .filter((item): item is Row => Boolean(item) && typeof item === "object" && !Array.isArray(item))
        .map((item) => ({
          id: asString(item.id).trim().slice(0, 64),
          name: asString(item.name).trim().slice(0, 150),
          meterType: asString(item.meterType).trim().slice(0, 100),
          ...(item.electricity && typeof item.electricity === "object" ? { electricity: item.electricity } : {}),
          ...(Array.isArray(item.bands) ? { bands: item.bands } : {}),
          ...(item.pricingMode === "tiered" ? { pricingMode: "tiered" } : {}),
          ...(Array.isArray(item.tiers) ? { tiers: (item.tiers as unknown[]).slice(0, 50) } : {}),
          ...(asString(item.indexKey).trim() ? { indexKey: asString(item.indexKey).trim().slice(0, 64) } : {}),
        }))
        .filter((item) => item.id && item.name && item.meterType);
      await emsDb.execute(
        `INSERT INTO alert_library (id, payload) VALUES ('cost', ?)
         ON DUPLICATE KEY UPDATE payload = VALUES(payload)`,
        [JSON.stringify({ templates })],
      );
      return Response.json(await getCostLibrary());
    }
    if (resource === "report-templates") {
      const gate = await requirePermission("libraries.update");
      if (!gate.ok) return forbidden("Không có quyền chỉnh sửa thư viện báo cáo.");
      return Response.json(await saveReportTemplate(body));
    }
    const moduleGate = await gateModuleWrite(resource, "POST", body);
    if (moduleGate) return moduleGate;
    if (
      resource === "project-managers" &&
      !canAccessAdminProject(await getServerSession(), asString(body.projectId).trim())
    ) {
      return forbidden("Bạn chỉ đổi được người quản lý của dự án mình đang quản lý.");
    }
    if (resource === "alert-library") {
      await ensureAlertLibrarySchema();
      // Nhiều mẫu có tên theo loại điểm đo; dữ liệu cũ (một bộ ngưỡng) vẫn nhận để tương thích.
      const payload = Array.isArray(body.templates)
        ? {
            templates: (body.templates as unknown[])
              .filter((item): item is Row => Boolean(item) && typeof item === "object" && !Array.isArray(item))
              .map((item) => ({
                id: asString(item.id).trim().slice(0, 64),
                name: asString(item.name).trim().slice(0, 150),
                meterType: asString(item.meterType).trim().slice(0, 100),
                alarmsByCategory:
                  item.alarmsByCategory && typeof item.alarmsByCategory === "object" && !Array.isArray(item.alarmsByCategory)
                    ? item.alarmsByCategory
                    : {},
              }))
              .filter((item) => item.id && item.name && item.meterType),
          }
        : {
            categoriesByUtility:
              body.categoriesByUtility && typeof body.categoriesByUtility === "object" ? body.categoriesByUtility : {},
            alarmsByCategory: body.alarmsByCategory && typeof body.alarmsByCategory === "object" ? body.alarmsByCategory : {},
          };
      await emsDb.execute(
        `INSERT INTO alert_library (id, payload) VALUES ('default', ?)
         ON DUPLICATE KEY UPDATE payload = VALUES(payload)`,
        [JSON.stringify(payload)],
      );
      return Response.json(await getAlertLibrary());
    }
    if (resource === "notification-settings" || resource === "notification-test" || resource === "telegram-chats") {
      const gate = await requirePermission(resource === "notification-settings" ? "notifications.update" : "notifications.view");
      if (!gate.ok) return forbidden("Vai trò của bạn không có quyền cấu hình thông báo.");
      if (resource === "notification-settings") return Response.json(await saveNotificationSettings(body));
      if (resource === "notification-test") {
        const channel = asString(body.channel) as NotificationChannel;
        if (!["Email", "SMS", "Zalo", "Telegram"].includes(channel)) return badRequest("Kênh không hợp lệ.");
        try {
          return Response.json(await sendTestNotification(channel, asString(body.target)));
        } catch (error) {
          return badRequest(error instanceof Error ? error.message : "Gửi thử thất bại.");
        }
      }
      return badRequest("Dùng GET để lấy danh sách Telegram.");
    }
    if (resource === "notifications") {
      const gate = await requirePermission("projects.view");
      if (!gate.ok || !gate.session) return forbidden();
      await markNotificationsSeen(gate.session);
      return Response.json(await listNotifications(gate.session));
    }
    if (resource === "data-purges") {
      if (!access.session || !isAdminRole(access.session)) return forbidden();
      const action = asString(body.action);
      if (action === "create") {
        return Response.json(
          await requestDataPurge(access.session, {
            projectId: asString(body.projectId).trim(),
            fromDay: asString(body.from).trim(),
            toDay: asString(body.to).trim(),
            includeAlerts: body.includeAlerts === true,
            reason: asString(body.reason),
          }),
        );
      }
      if (action === "approve" || action === "reject" || action === "cancel" || action === "retry") {
        const result = await decideDataPurge(access.session, Number(body.id), action, asString(body.confirmProjectId));
        // Bắt đầu xoá ngay (không chờ lượt chạy nền kế tiếp); phần còn lại bộ lập lịch làm tiếp.
        if (action === "approve" || action === "retry") {
          void processDataPurges(10_000).catch((error) => console.error("[data-purge] start failed", error));
        }
        return Response.json(result);
      }
      return badRequest("Thao tác không hợp lệ.");
    }
    if (resource === "project-deletions") {
      const gate = await requirePermission("projects.view");
      if (!gate.ok || !gate.session) return forbidden();
      const decision = asString(body.decision);
      if (decision !== "approve" && decision !== "reject" && decision !== "cancel") {
        return badRequest("Quyết định không hợp lệ.");
      }
      return Response.json(await decideProjectDeletion(gate.session, Number(body.requestId), decision));
    }
    if (resource === "meter-replacements") {
      const gate = await requirePermission("projects.update");
      const projectId = asString(body.projectId).trim();
      if (!gate.ok || !canAccessAdminProject(gate.session, projectId)) {
        return forbidden("Bạn không có quyền ghi biên bản thay đồng hồ cho dự án này.");
      }
      try {
        const action = asString(body.action);
        if (action === "undo") return Response.json(await undoMeterReplacement(projectId, Number(body.id)));
        if (action === "dismiss") return Response.json(await dismissResetSuspect(projectId, Number(body.id)));
        if (action === "replace") return Response.json(await recordMeterReplacement(gate.session, projectId, body));
        return badRequest("Thao tác không hợp lệ.");
      } catch (error) {
        if (error instanceof MeterReplacementError) return badRequest(error.message);
        throw error;
      }
    }
    if (resource === "meter-models") {
      const gate = await requirePermission("libraries.update");
      if (!gate.ok) return forbidden("Bạn không có quyền chỉnh sửa thư viện đồng hồ.");
      return Response.json(await saveMeterModel(body));
    }
    if (resource === "ghg-templates") {
      const gate = await requirePermission("emissionFactors.update");
      if (!gate.ok) return forbidden("Bạn không có quyền cấu hình nguồn phát thải.");
      await ensureGhgTemplatesTable();
      const name = asString(body.name).trim();
      const unit = asString(body.unit).trim();
      const formula = asString(body.formula).trim();
      if (!name || !unit || !formula) return badRequest("Vui lòng nhập tên nguồn, đơn vị và công thức tính.");
      const defaultValue = body.defaultValue == null || body.defaultValue === "" ? null : Number(body.defaultValue);
      if (defaultValue != null && !Number.isFinite(defaultValue)) return badRequest("Giá trị mặc định không hợp lệ.");
      const variables = asGhgVariables(body.variables);
      await emsDb.execute(
        `INSERT INTO ghg_manual_templates (id, name, unit, default_value, factor_group_id, multipliers_json, formula, variables_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE name = VALUES(name), unit = VALUES(unit), default_value = VALUES(default_value),
           factor_group_id = VALUES(factor_group_id), multipliers_json = VALUES(multipliers_json), formula = VALUES(formula),
           variables_json = VALUES(variables_json)`,
        [
          asString(body.id).trim() || `ghgt-${Date.now()}`,
          name.slice(0, 255),
          unit.slice(0, 40),
          defaultValue,
          asString(body.factorGroupId).trim() || null,
          JSON.stringify(Array.isArray(body.multipliers) ? body.multipliers : []),
          formula.slice(0, 500),
          variables.length ? JSON.stringify(variables) : null,
        ],
      );
      return Response.json(await listGhgTemplates());
    }
    const saved = await saveResource(resource, body);
    // Tra lại phiên: tài khoản vừa tạo dự án thì dự án mới đã thuộc phạm vi của họ.
    return compressedJson(request, filterForSession(resource, await getServerSession(), saved));
  } catch (error) {
    return serverError(error);
  } finally {
    // Đồng hồ / điểm đo / trạng thái dự án có thể vừa đổi: bản tin gateway kế tiếp dùng ngay danh sách mới.
    invalidateMeterRegistry();
  }
}

export async function DELETE(request: NextRequest, context: Params) {
  try {
    const resource = await resourceName(context);
    if (!RESOURCE_NAMES.has(resource)) return badRequest("Tài nguyên không hợp lệ.");
    const access = await authorizeEms(resource, "DELETE", request.nextUrl.searchParams);
    if (access.response) return access.response;
    if (resource === "login-guard" || resource === "site-settings" || resource === "changelog" || resource === "server-resources") return badRequest("Thao tác không hợp lệ.");
    if (resource === "roles") {
      const session = await getServerSession();
      if (!isAdminRole(session)) return forbidden("Chỉ Admin được cấu hình phân quyền.");
      try {
        return Response.json(await deleteRole(request.nextUrl.searchParams.get("id") ?? ""));
      } catch (error) {
        if (error instanceof RoleError) return badRequest(error.message);
        throw error;
      }
    }
    const moduleGate = await gateModuleWrite(resource, "DELETE");
    if (moduleGate) return moduleGate;
    if (resource === "accounts") {
      const gate = await requirePermission("users.delete");
      if (!gate.ok) return forbidden("Vai trò của bạn không có quyền xoá tài khoản.");
      const id = request.nextUrl.searchParams.get("id") ?? "";
      if (id === gate.session?.userId) return forbidden("Bạn không thể tự xoá tài khoản của chính mình.");
      const [target] = await queryRows<Row>("SELECT id, role FROM accounts WHERE id = ? LIMIT 1", [id]);
      if (target && !canManageAccountRole(gate.session, { id, role: asString(target.role) })) {
        return forbidden("Chỉ người có cấp cao hơn mới được xoá tài khoản này.");
      }
    }
    if (resource === "report-templates") {
      const gate = await requirePermission("libraries.delete");
      if (!gate.ok) return forbidden("Không có quyền xoá mẫu báo cáo.");
      return Response.json(await deleteReportTemplate(request.nextUrl.searchParams.get("id") ?? ""));
    }
    if (resource === "projects") {
      const gate = await requirePermission("projects.delete");
      const id = request.nextUrl.searchParams.get("id") ?? "";
      if (!gate.ok || !gate.session || !canAccessAdminProject(gate.session, id)) return forbidden();
      return Response.json({ pending: true, ...(await requestProjectDeletion(gate.session, id)) });
    }
    if (resource === "meter-models") {
      const gate = await requirePermission("libraries.delete");
      if (!gate.ok) return forbidden("Bạn không có quyền xoá model trong thư viện đồng hồ.");
      return Response.json(await deleteMeterModel(request.nextUrl.searchParams.get("id") ?? ""));
    }
    if (resource === "ghg-templates") {
      const gate = await requirePermission("emissionFactors.delete");
      if (!gate.ok) return forbidden("Bạn không có quyền xoá mẫu nguồn phát thải.");
      await ensureGhgTemplatesTable();
      await emsDb.execute("DELETE FROM ghg_manual_templates WHERE id = ?", [
        request.nextUrl.searchParams.get("id") ?? "",
      ]);
      return Response.json({ ok: true });
    }
    return Response.json(await deleteResource(resource, request));
  } catch (error) {
    return serverError(error);
  } finally {
    invalidateMeterRegistry();
  }
}
