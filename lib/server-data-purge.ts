import "server-only";
import { resetRollupTails } from "@/lib/server-gateway-rollup";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import type { AuthSession } from "@/lib/auth";
import {
  DATA_PURGE_REASON_MAX,
  type DataPurgeEstimate,
  type DataPurgeRequest,
  type DataPurgeStatus,
} from "@/lib/data-purge";
import { loadProjectMeterSegments, vietnamRangeBounds } from "@/lib/gateway-store";
import { isAdminRole } from "@/lib/permissions";
import { emsDb, queryRows } from "@/lib/server-db";
import { addProjectEvent, ensureProjectEventsSchema, ProjectEventError } from "@/lib/server-project-events";
import { vietnamNow } from "@/lib/vietnam-time";

/**
 * Xoá dữ liệu của một dự án trong khoảng ngày A → B (ngày Việt Nam, tính cả hai đầu).
 *
 * Quy trình hai người: Admin gửi yêu cầu → một Admin KHÁC xác nhận (gõ lại mã dự án) → tiến trình nền xoá
 * dần theo lô 5000 dòng (không làm treo web, tiến trình khởi động lại thì chạy tiếp từ bước đang dở).
 *
 * Phạm vi xoá (chỉ đồng hồ đang gắn với điểm đo của dự án, trong đúng thời gian gắn — xem meter_point_history):
 * - Số liệu đo: mẫu thô, bảng tổng hợp 15 phút, thống kê ngày, nhật ký gói tin / log gateway, nghi thay đồng hồ.
 * - Tuỳ chọn: lịch sử cảnh báo của dự án và cảnh báo gateway của các đồng hồ đó.
 * Không đụng tới cấu hình dự án, điểm đo, biên bản thay đồng hồ, tài khoản.
 */

const BATCH = 5000;
const LOCK_NAME = "ems_data_purge";

type PlanStep = { label: string; sql: string; params: (string | number)[] };

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDay(value: string) {
  if (!DAY_RE.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

/** "YYYY-MM-DD" → "DD/MM/YYYY". */
export function formatDay(day: string) {
  const [y, m, d] = day.split("-");
  return `${d}/${m}/${y}`;
}

function rangeLabel(fromDay: string, toDay: string) {
  return fromDay === toDay ? `ngày ${formatDay(fromDay)}` : `từ ${formatDay(fromDay)} đến ${formatDay(toDay)}`;
}

/** Giờ tường UTC "YYYY-MM-DD HH:MM:SS[.mmm]" → ngày Việt Nam. */
function vietnamDayOfWall(wall: string, minusMs = 0) {
  const ms = Date.parse(`${wall.slice(0, 19).replace(" ", "T")}Z`) + 7 * 3600_000 - minusMs;
  return new Date(ms).toISOString().slice(0, 10);
}

/** Giờ tường UTC → chuỗi ISO như cột received_at / created_at dạng văn bản của nhật ký gateway. */
function wallToIso(wall: string) {
  return `${wall.slice(0, 19).replace(" ", "T")}.000Z`;
}

/** Đoạn thời gian từng đồng hồ thuộc dự án, cắt theo khoảng xoá. */
async function meterWindows(projectId: string, bounds: { start: string; end: string }) {
  const segments = await loadProjectMeterSegments(projectId);
  const windows: Array<{ pointId: string; model: number; meterId: string; start: string; end: string }> = [];
  for (const seg of segments) {
    if (!seg.meterId) continue;
    const start = seg.validFrom && seg.validFrom > bounds.start ? seg.validFrom.slice(0, 19) : bounds.start;
    const end = seg.validTo && seg.validTo < bounds.end ? seg.validTo.slice(0, 19) : bounds.end;
    if (start >= end) continue;
    windows.push({ pointId: seg.pointId, model: seg.model, meterId: seg.meterId, start, end });
  }
  return windows;
}

function validateInput(input: { projectId: string; fromDay: string; toDay: string }) {
  if (!input.projectId) throw new ProjectEventError("Vui lòng chọn dự án.");
  if (!isValidDay(input.fromDay) || !isValidDay(input.toDay)) throw new ProjectEventError("Ngày không hợp lệ.");
  if (input.fromDay > input.toDay) throw new ProjectEventError("Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.");
  if (input.toDay > vietnamNow().date) throw new ProjectEventError("Không chọn được ngày trong tương lai.");
  const bounds = vietnamRangeBounds(input.fromDay, input.toDay);
  if (!bounds) throw new ProjectEventError("Ngày không hợp lệ.");
  return bounds;
}

async function countRows(sql: string, params: (string | number)[]) {
  const rows = await queryRows<RowDataPacket>(sql, params).catch(() => [] as RowDataPacket[]);
  return Number(rows[0]?.n ?? 0) || 0;
}

/** Ước tính số dữ liệu sẽ bị xoá (dùng bảng tổng hợp 15 phút nên nhanh, không quét mẫu thô). */
export async function estimateDataPurge(input: {
  projectId: string;
  fromDay: string;
  toDay: string;
  includeAlerts: boolean;
}): Promise<DataPurgeEstimate> {
  await ensureProjectEventsSchema();
  const bounds = validateInput(input);
  const windows = await meterWindows(input.projectId, bounds);
  let samples = 0;
  const points = new Set<string>();
  for (const window of windows) {
    const n = await countRows(
      `SELECT COALESCE(SUM(sample_count), 0) AS n FROM gateway_rollup_15m
        WHERE meter_id = ? AND bucket_start >= ? AND bucket_start < ?`,
      [window.meterId, window.start, window.end],
    );
    samples += n;
    if (n > 0) points.add(window.pointId);
  }
  const alerts = input.includeAlerts
    ? await countRows(
        "SELECT COUNT(*) AS n FROM alert_events WHERE project_id = ? AND occurred_at >= ? AND occurred_at < ?",
        [input.projectId, bounds.start, bounds.end],
      )
    : 0;
  return { points: points.size, samples, alerts };
}

/** Các lệnh xoá (mỗi lệnh chạy lặp theo lô cho tới khi hết dòng). */
async function buildPlan(projectId: string, fromDay: string, toDay: string, includeAlerts: boolean) {
  const bounds = vietnamRangeBounds(fromDay, toDay);
  if (!bounds) throw new ProjectEventError("Ngày không hợp lệ.");
  const steps: PlanStep[] = [];
  const seen = new Set<string>();
  const push = (step: PlanStep) => {
    const key = `${step.sql}|${step.params.join("|")}`;
    if (seen.has(key)) return;
    seen.add(key);
    steps.push(step);
  };
  for (const w of await meterWindows(projectId, bounds)) {
    push({
      label: `Mẫu đo ${w.meterId}`,
      // Có meter_model để dùng chỉ mục (meter_model, meter_id, received_at).
      sql: "DELETE FROM gateway_samples WHERE meter_model = ? AND meter_id = ? AND received_at >= ? AND received_at < ?",
      params: [w.model, w.meterId, w.start, w.end],
    });
    push({
      label: `Tổng hợp 15 phút ${w.meterId}`,
      sql: "DELETE FROM gateway_rollup_15m WHERE meter_id = ? AND bucket_start >= ? AND bucket_start < ?",
      params: [w.meterId, w.start, w.end],
    });
    push({
      label: `Thống kê ngày ${w.meterId}`,
      sql: "DELETE FROM gateway_stats_day WHERE meter_id = ? AND day >= ? AND day <= ?",
      params: [w.meterId, vietnamDayOfWall(w.start), vietnamDayOfWall(w.end, 1)],
    });
    push({
      label: `Nhật ký gói tin ${w.meterId}`,
      sql: "DELETE FROM gateway_packets WHERE received_at >= ? AND received_at < ? AND meter_id = ?",
      params: [wallToIso(w.start), wallToIso(w.end), w.meterId],
    });
    push({
      label: `Log gateway ${w.meterId}`,
      sql: "DELETE FROM gateway_logs WHERE received_at >= ? AND received_at < ? AND meter_id = ?",
      params: [wallToIso(w.start), wallToIso(w.end), w.meterId],
    });
    if (includeAlerts) {
      push({
        label: `Cảnh báo gateway ${w.meterId}`,
        sql: "DELETE FROM gateway_alarms WHERE created_at >= ? AND created_at < ? AND meter_id = ?",
        params: [wallToIso(w.start), wallToIso(w.end), w.meterId],
      });
    }
  }
  push({
    label: "Nghi thay đồng hồ",
    sql: "DELETE FROM meter_reset_suspects WHERE project_id = ? AND detected_at >= ? AND detected_at < ?",
    params: [projectId, bounds.start, bounds.end],
  });
  if (includeAlerts) {
    push({
      label: "Lịch sử cảnh báo",
      sql: "DELETE FROM alert_events WHERE project_id = ? AND occurred_at >= ? AND occurred_at < ?",
      params: [projectId, bounds.start, bounds.end],
    });
  }
  return steps;
}

async function inTransaction<T>(work: (connection: PoolConnection) => Promise<T>) {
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

/** Admin gửi yêu cầu xoá; chỉ xoá khi một Admin khác xác nhận. */
export async function requestDataPurge(
  session: AuthSession,
  input: { projectId: string; fromDay: string; toDay: string; includeAlerts: boolean; reason: string },
) {
  if (!isAdminRole(session)) throw new ProjectEventError("Chỉ Admin được gửi yêu cầu xoá dữ liệu.");
  await ensureProjectEventsSchema();
  validateInput(input);
  const reason = input.reason.trim();
  if (reason.length < 5) throw new ProjectEventError("Vui lòng ghi lý do xoá (ít nhất 5 ký tự).");
  const estimate = await estimateDataPurge(input);
  return inTransaction(async (connection) => {
    const [projects] = await connection.execute<RowDataPacket[]>(
      "SELECT id, name FROM projects WHERE id = ? LIMIT 1",
      [input.projectId],
    );
    const project = projects[0];
    if (!project) throw new ProjectEventError("Dự án không tồn tại hoặc đã bị xoá.");
    const [open] = await connection.execute<RowDataPacket[]>(
      `SELECT id FROM data_purge_requests
        WHERE project_id = ? AND status IN ('pending', 'approved', 'running', 'failed') LIMIT 1`,
      [input.projectId],
    );
    if (open[0]) {
      throw new ProjectEventError("Dự án này đang có yêu cầu xoá dữ liệu chưa xong. Xử lý yêu cầu đó trước.");
    }
    const [inserted] = await connection.execute<ResultSetHeader>(
      `INSERT INTO data_purge_requests
         (project_id, project_name, from_day, to_day, include_alerts, reason, estimate_samples, estimate_alerts,
          status, requested_by, requested_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, UTC_TIMESTAMP(3))`,
      [
        input.projectId,
        String(project.name),
        input.fromDay,
        input.toDay,
        input.includeAlerts ? 1 : 0,
        reason.slice(0, DATA_PURGE_REASON_MAX),
        estimate.samples,
        estimate.alerts,
        session.userId,
        session.username,
      ],
    );
    await addProjectEvent(connection, {
      type: "data_purge_requested",
      projectId: input.projectId,
      projectName: String(project.name),
      actor: session,
      requestId: inserted.insertId,
      detail: rangeLabel(input.fromDay, input.toDay),
    });
    return { id: inserted.insertId };
  });
}

/**
 * approve / reject: Admin khác người gửi (approve phải gõ đúng mã dự án).
 * cancel: chính người gửi, khi còn chờ. retry: Admin bất kỳ, khi lần xoá trước lỗi giữa chừng.
 */
export async function decideDataPurge(
  session: AuthSession,
  id: number,
  decision: "approve" | "reject" | "cancel" | "retry",
  confirmProjectId = "",
) {
  if (!isAdminRole(session)) throw new ProjectEventError("Chỉ Admin được xử lý yêu cầu xoá dữ liệu.");
  await ensureProjectEventsSchema();
  return inTransaction(async (connection) => {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, project_id AS projectId, project_name AS projectName, from_day AS fromDay, to_day AS toDay,
              requested_by AS requestedBy, status
         FROM data_purge_requests WHERE id = ? FOR UPDATE`,
      [id],
    );
    const request = rows[0];
    if (!request) throw new ProjectEventError("Không tìm thấy yêu cầu xoá dữ liệu.");
    const isRequester = String(request.requestedBy) === session.userId;
    const projectId = String(request.projectId);
    const detail = rangeLabel(String(request.fromDay), String(request.toDay));

    if (decision === "retry") {
      if (request.status !== "failed") throw new ProjectEventError("Yêu cầu này không ở trạng thái lỗi.");
      await connection.execute("UPDATE data_purge_requests SET status = 'approved', error = NULL WHERE id = ?", [id]);
      return { status: "approved" as DataPurgeStatus };
    }
    if (request.status !== "pending") throw new ProjectEventError("Yêu cầu xoá dữ liệu này đã được xử lý.");
    if (decision === "cancel") {
      if (!isRequester) throw new ProjectEventError("Chỉ người gửi yêu cầu mới được huỷ.");
    } else {
      if (isRequester) {
        throw new ProjectEventError("Bạn không thể tự xác nhận yêu cầu của mình. Cần một Admin khác xác nhận.");
      }
      if (decision === "approve" && confirmProjectId.trim() !== projectId) {
        throw new ProjectEventError(`Gõ đúng mã dự án "${projectId}" để xác nhận xoá.`);
      }
    }
    const status: DataPurgeStatus =
      decision === "approve" ? "approved" : decision === "reject" ? "rejected" : "cancelled";
    await connection.execute(
      `UPDATE data_purge_requests
          SET status = ?, decided_by = ?, decided_by_name = ?, decided_at = UTC_TIMESTAMP(3)
        WHERE id = ?`,
      [status, session.userId, session.username, id],
    );
    await addProjectEvent(connection, {
      type:
        decision === "approve"
          ? "data_purge_approved"
          : decision === "reject"
            ? "data_purge_rejected"
            : "data_purge_cancelled",
      projectId,
      projectName: String(request.projectName),
      actor: session,
      requestId: id,
      detail,
    });
    return { status };
  });
}

function mapRequest(row: RowDataPacket, session: AuthSession): DataPurgeRequest {
  const status = String(row.status) as DataPurgeStatus;
  const isRequester = String(row.requestedBy) === session.userId;
  const admin = isAdminRole(session);
  let progress: number | null = null;
  if (status === "running" || status === "failed") {
    try {
      const total = (JSON.parse(String(row.planJson ?? "[]")) as unknown[]).length;
      progress = total > 0 ? Math.min(1, Number(row.step) / total) : 0;
    } catch {
      progress = null;
    }
  }
  return {
    id: Number(row.id),
    projectId: String(row.projectId),
    projectName: String(row.projectName),
    fromDay: String(row.fromDay),
    toDay: String(row.toDay),
    includeAlerts: Number(row.includeAlerts) === 1,
    reason: String(row.reason ?? ""),
    estimateSamples: Number(row.estimateSamples) || 0,
    estimateAlerts: Number(row.estimateAlerts) || 0,
    status,
    requestedByName: String(row.requestedByName ?? ""),
    decidedByName: row.decidedByName ? String(row.decidedByName) : null,
    createdAt: String(row.createdAt),
    decidedAt: row.decidedAt ? String(row.decidedAt) : null,
    finishedAt: row.finishedAt ? String(row.finishedAt) : null,
    deletedRows: Number(row.deletedRows) || 0,
    progress,
    error: row.error ? String(row.error) : null,
    canDecide: status === "pending" && admin && !isRequester,
    canCancel: status === "pending" && isRequester,
    canRetry: status === "failed" && admin,
  };
}

export async function listDataPurges(session: AuthSession, limit = 50) {
  await ensureProjectEventsSchema();
  const rows = await queryRows<RowDataPacket>(
    `SELECT id, project_id AS projectId, project_name AS projectName, from_day AS fromDay, to_day AS toDay,
            include_alerts AS includeAlerts, reason, estimate_samples AS estimateSamples,
            estimate_alerts AS estimateAlerts, status, requested_by AS requestedBy,
            requested_by_name AS requestedByName, decided_by_name AS decidedByName,
            DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS createdAt,
            DATE_FORMAT(decided_at, '%Y-%m-%d %H:%i:%s') AS decidedAt,
            DATE_FORMAT(finished_at, '%Y-%m-%d %H:%i:%s') AS finishedAt,
            plan_json AS planJson, step, deleted_rows AS deletedRows, error
       FROM data_purge_requests
      ORDER BY id DESC
      LIMIT ${Math.max(1, Math.min(200, Math.floor(limit)))}`,
  );
  return rows.map((row) => mapRequest(row, session));
}

function isMissingTable(error: unknown) {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "ER_NO_SUCH_TABLE";
}

/**
 * Chạy nền (bộ lập lịch mỗi phút, và ngay sau khi xác nhận): xoá dần yêu cầu đã xác nhận.
 * Khoá tên trong MySQL để nhiều tiến trình Node không cùng xoá một lúc.
 */
export async function processDataPurges(budgetMs = 15_000) {
  await ensureProjectEventsSchema();
  const next = await queryRows<RowDataPacket>(
    "SELECT id FROM data_purge_requests WHERE status IN ('approved', 'running') ORDER BY id ASC LIMIT 1",
  );
  if (!next[0]) return;
  const deadline = Date.now() + budgetMs;
  const connection = await emsDb.getConnection();
  try {
    const [lock] = await connection.query<RowDataPacket[]>("SELECT GET_LOCK(?, 0) AS ok", [LOCK_NAME]);
    if (Number(lock[0]?.ok) !== 1) return;
    try {
      while (Date.now() < deadline) {
        const pending = await queryRows<RowDataPacket>(
          `SELECT id, project_id AS projectId, project_name AS projectName, from_day AS fromDay, to_day AS toDay,
                  include_alerts AS includeAlerts, status, plan_json AS planJson, step
             FROM data_purge_requests WHERE status IN ('approved', 'running') ORDER BY id ASC LIMIT 1`,
        );
        const request = pending[0];
        if (!request) return;
        if (!(await runRequest(connection, request, deadline))) return;
      }
    } finally {
      await connection.query("SELECT RELEASE_LOCK(?)", [LOCK_NAME]).catch(() => undefined);
    }
  } finally {
    connection.release();
  }
}

/** Chạy một yêu cầu tới khi xong hoặc hết giờ. true = đã xong (lỗi hoặc thành công). */
async function runRequest(connection: PoolConnection, request: RowDataPacket, deadline: number) {
  const id = Number(request.id);
  const projectId = String(request.projectId);
  const detail = rangeLabel(String(request.fromDay), String(request.toDay));
  try {
    let plan: PlanStep[];
    if (request.planJson) {
      plan = JSON.parse(String(request.planJson)) as PlanStep[];
    } else {
      plan = await buildPlan(projectId, String(request.fromDay), String(request.toDay), Number(request.includeAlerts) === 1);
      await connection.execute(
        "UPDATE data_purge_requests SET plan_json = ?, step = 0, status = 'running' WHERE id = ?",
        [JSON.stringify(plan), id],
      );
    }
    if (request.status !== "running") {
      await connection.execute("UPDATE data_purge_requests SET status = 'running' WHERE id = ?", [id]);
    }
    // Phần đuôi đang giữ trong bộ nhớ để tổng hợp 15 phút không còn đúng khi số đo thô bị xoá.
    resetRollupTails();
    let step = Number(request.step) || 0;
    while (step < plan.length) {
      if (Date.now() >= deadline) {
        resetRollupTails();
        return false;
      }
      const current = plan[step];
      let affected = 0;
      try {
        const [result] = await connection.execute<ResultSetHeader>(`${current.sql} LIMIT ${BATCH}`, current.params);
        affected = Number(result.affectedRows ?? 0);
      } catch (error) {
        if (!isMissingTable(error)) throw error;
      }
      if (affected >= BATCH) {
        await connection.execute("UPDATE data_purge_requests SET deleted_rows = deleted_rows + ? WHERE id = ?", [
          affected,
          id,
        ]);
        continue;
      }
      step += 1;
      await connection.execute(
        "UPDATE data_purge_requests SET deleted_rows = deleted_rows + ?, step = ? WHERE id = ?",
        [affected, step, id],
      );
    }
    resetRollupTails();
    await connection.execute(
      "UPDATE data_purge_requests SET status = 'done', finished_at = UTC_TIMESTAMP(3) WHERE id = ?",
      [id],
    );
    await addProjectEvent(connection, {
      type: "data_purge_done",
      projectId,
      projectName: String(request.projectName),
      actor: null,
      requestId: id,
      detail,
    });
    return true;
  } catch (error) {
    console.error("[data-purge] failed", error);
    await connection
      .execute("UPDATE data_purge_requests SET status = 'failed', error = ? WHERE id = ?", [
        (error instanceof Error ? error.message : String(error)).slice(0, 500),
        id,
      ])
      .catch(() => undefined);
    await addProjectEvent(connection, {
      type: "data_purge_failed",
      projectId,
      projectName: String(request.projectName),
      actor: null,
      requestId: id,
      detail,
    }).catch(() => undefined);
    return true;
  }
}
