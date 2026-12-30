import "server-only";
import type { ResultSetHeader } from "mysql2";
import { alertDelayMinutes } from "@/lib/alert-delay";
import { normalizeAlertConfig, ruleThresholdsForPoint } from "@/lib/alert-config";
import { alertCategory } from "@/lib/alert-events";
import { directionOfMessage } from "@/lib/alert-merge";
import { currentAttachTimes, getProjectGatewayLatest } from "@/lib/gateway-store";
import { METER_PARAMETERS, readMeterValue } from "@/lib/meter-parameters";
import { exceededLongEnough } from "@/lib/server-alert-delay";
import { emsDb, jsonField, queryRows } from "@/lib/server-db";
import { notifyAlertEvent } from "@/lib/server-notifier";

/**
 * Động cơ đánh giá cảnh báo (ngưỡng thông số + mất / có lại kết nối) dùng chung cho
 * route API (khi người dùng mở trang) và bộ lập lịch nền (lib/server-alert-scheduler.ts).
 * Thông báo chỉ gửi khi một sự kiện cảnh báo được TẠO MỚI (INSERT IGNORE thêm được dòng), nên nhiều tiến trình
 * cùng đánh giá cũng không gửi trùng.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

// Giữ nguyên ngữ nghĩa các hàm cùng tên trong route EMS.
function asString(value: unknown, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function asNumber(value: unknown, fallback = 0) {
  const result = Number(value);
  return Number.isFinite(result) ? result : fallback;
}

let projectSettingsReady: Promise<void> | null = null;

/** Đầu giờ liền trước của một thời điểm đang lưu, "YYYY-MM-DD HH:00:00". */
function previousHourStart(at: string) {
  const hour = Math.floor(storedUtcMs(at) / 3600_000) - 1;
  return new Date(hour * 3600_000).toISOString().slice(0, 19).replace("T", " ");
}

function storedUtcMs(value: string) {
  const ms = Date.parse(`${value.replace(" ", "T")}Z`);
  return Number.isFinite(ms) ? ms : 0;
}

/** Phần mã điểm đo nằm trong id của sự kiện: THR-<mã>-<thông số>-<giờ>, OFF-<mã>-<giờ>, ONL-<mã>-<giờ>. */
function shortPointId(pointId: string) {
  return pointId.replace(/[^a-zA-Z0-9]/g, "").slice(-14) || "pt";
}

/** Câu INSERT IGNORE vừa thêm dòng mới (dòng đã có thì affectedRows = 0). */
function isNewRow(result: unknown) {
  const header = Array.isArray(result) ? (result[0] as ResultSetHeader | undefined) : undefined;
  return header?.affectedRows === 1;
}

/**
 * Ghi sự kiện mất / có lại kết nối (giá trị là số phút gián đoạn). Trả về true khi sự kiện vừa được TẠO MỚI.
 * Không dùng ON DUPLICATE KEY UPDATE để biết việc này: dòng đã có mà ghi lại y nguyên thì affectedRows cũng là 1
 * như khi thêm mới, nên thông báo bị gửi lặp.
 */
async function saveConnectivityEvent(event: {
  id: string;
  projectId: string;
  pointId: string;
  at: string;
  parameter: "Mất kết nối" | "Kết nối trở lại";
  minutes: number;
  severity: "critical" | "info";
  status: "active" | "resolved";
  message: string;
  timeoutMinutes: number;
}) {
  try {
    const [updated] = await emsDb.execute<ResultSetHeader>(
      `UPDATE alert_events
          SET value = ?, status = IF(status = 'acknowledged', status, ?), message = ?, threshold_value = ?
        WHERE id = ?`,
      [event.minutes, event.status, event.message, event.timeoutMinutes, event.id],
    );
    if (updated.affectedRows > 0) return false;
    return isNewRow(
      await emsDb.execute<ResultSetHeader>(
        `INSERT IGNORE INTO alert_events
           (id, project_id, meter_point_id, occurred_at, parameter_name, value, unit, severity, status, category, message, threshold_value)
         VALUES (?, ?, ?, ?, ?, ?, 'phút', ?, ?, 'connectivity', ?, ?)`,
        [
          event.id,
          event.projectId,
          event.pointId,
          event.at,
          event.parameter,
          event.minutes,
          event.severity,
          event.status,
          event.message,
          event.timeoutMinutes,
        ],
      ),
    );
  } catch {
    return false;
  }
}

export function resetAlertEvalThrottle(projectId: string) {
  lastAlertEvalAt.delete(projectId);
}

const lastAlertEvalAt = new Map<string, number>();

const GAP_SCAN_LIMIT = 500;
/** Rà khoảng mất kết nối trong lịch sử: chỉ 3 ngày gần nhất, mỗi đồng hồ tối đa 10 phút/lần (tốn tài nguyên nhất). */
const GAP_SCAN_DAYS = 3;
const GAP_SCAN_EVERY_MS = 10 * 60_000;
const lastGapScanAt = new Map<string, number>();

/** Xóa các cặp sự kiện OFF/ONL của điểm đo không còn ứng với khoảng gián đoạn thực tế nào. */
async function reconcileConnectivityEvents(
  projectId: string,
  pointId: string,
  shortPoint: string,
  validGapKeys: Set<string>,
) {
  const rows = await queryRows<Row>(
    `SELECT id FROM alert_events
      WHERE project_id = ? AND meter_point_id = ?
        AND (id LIKE ? OR id LIKE ?)
        AND occurred_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ${GAP_SCAN_DAYS - 1} DAY)`,
    [projectId, pointId, `OFF-${shortPoint}-%`, `ONL-${shortPoint}-%`],
  ).catch(() => [] as Row[]);
  const stale = rows
    .map((row) => asString(row.id))
    .filter((id) => {
      const key = id.slice(id.lastIndexOf("-") + 1);
      return key && !validGapKeys.has(key);
    });
  if (stale.length === 0) return;
  await emsDb
    .query(`DELETE FROM alert_events WHERE id IN (${stale.map(() => "?").join(",")})`, stale)
    .catch(() => undefined);
}

let alertCategoryFixReady: Promise<void> | null = null;

/** Sửa một lần các cảnh báo ngưỡng (VD: Van) từng bị lưu nhầm category "connectivity". */
function fixMisclassifiedAlertCategories() {
  alertCategoryFixReady ??= (async () => {
    const rows = await queryRows<Row>(
      `SELECT DISTINCT parameter_name AS parameter FROM alert_events
        WHERE category = 'connectivity' AND parameter_name NOT IN ('Mất kết nối', 'Kết nối trở lại')`,
    );
    for (const row of rows) {
      const parameter = asString(row.parameter);
      await emsDb.execute(
        `UPDATE alert_events SET category = ?
          WHERE category = 'connectivity' AND parameter_name = ?`,
        [alertCategory(parameter).slice(0, 40), parameter],
      );
    }
  })().catch((error) => {
    alertCategoryFixReady = null;
    console.error("fixMisclassifiedAlertCategories failed", error);
  });
  return alertCategoryFixReady;
}

/**
 * Trước 3.0.5, mỗi lần lưu danh sách điểm đo là xoá hết rồi tạo lại nên các cảnh báo đã ghi mất liên kết với điểm đo.
 * Nối lại theo mã điểm đo nằm trong id của sự kiện; điểm đo đã xoá hẳn thì vẫn để trống.
 */
async function relinkAlertEvents() {
  const lost = await queryRows<Row>(
    `SELECT DISTINCT project_id AS projectId, SUBSTRING_INDEX(id, '-', 2) AS prefix
       FROM alert_events
      WHERE meter_point_id IS NULL AND (id LIKE 'THR-%' OR id LIKE 'OFF-%' OR id LIKE 'ONL-%')`,
  );
  if (lost.length === 0) return;
  const idsByKey = new Map<string, string[]>();
  for (const point of await queryRows<Row>("SELECT id, project_id AS projectId FROM meter_points")) {
    const key = `${asString(point.projectId)}|${shortPointId(asString(point.id))}`;
    idsByKey.set(key, [...(idsByKey.get(key) ?? []), asString(point.id)]);
  }
  for (const row of lost) {
    const prefix = asString(row.prefix);
    const ids = idsByKey.get(`${asString(row.projectId)}|${prefix.slice(4)}`) ?? [];
    if (ids.length !== 1) continue;
    await emsDb.execute(
      "UPDATE alert_events SET meter_point_id = ? WHERE meter_point_id IS NULL AND project_id = ? AND id LIKE ?",
      [ids[0], row.projectId, `${prefix}-%`],
    );
  }
}

let alertEventsReady: Promise<void> | null = null;

/** alert_events.last_at: lần đo vượt ngưỡng gần nhất của một lần vượt (occurred_at là lúc bắt đầu); trống = mới một lần đo. */
export function ensureAlertEventsSchema() {
  alertEventsReady ??= (async () => {
    const check = () => queryRows<Row>("SELECT last_at FROM alert_events LIMIT 1");
    if (!(await check().then(() => true, () => false))) {
      await emsDb.query("ALTER TABLE alert_events ADD COLUMN last_at DATETIME NULL").catch(() => undefined);
      await emsDb
        .query("ALTER TABLE alert_events ADD KEY idx_alert_events_point (meter_point_id, parameter_name, occurred_at)")
        .catch(() => undefined);
      await check();
    }
    await relinkAlertEvents().catch((error) => console.error("[alert-engine] không nối lại được cảnh báo cũ", error));
  })().catch((error) => {
    alertEventsReady = null;
    throw error;
  });
  return alertEventsReady;
}

export async function evaluateProjectAlerts(targetProjectId?: string) {
  try {
    await ensureProjectSettingsTable();
    await ensureAlertEventsSchema();
    await fixMisclassifiedAlertCategories();
    // Dự án "Bảo trì" hoặc "Tạm dừng": không sinh cảnh báo mới. Bật lại "Hoạt động" là đánh giá tiếp.
    const projRows = await (targetProjectId
      ? queryRows<Row>("SELECT id, status FROM projects WHERE id = ? LIMIT 1", [targetProjectId])
      : queryRows<Row>("SELECT id, status FROM projects ORDER BY id LIMIT 500")
    ).catch(() => [] as Row[]);
    const projectIds = projRows
      .filter((r) => !["paused", "maintenance"].includes(asString(r.status)))
      .map((r) => asString(r.id))
      .filter(Boolean);

    const nowMs = Date.now();
    for (const pid of projectIds) {
      const lastEval = lastAlertEvalAt.get(pid) ?? 0;
      if (nowMs - lastEval < 4000) continue;
      lastAlertEvalAt.set(pid, nowMs);

      const [settingsRows, meterRows, latestSamples] = await Promise.all([
        queryRows<Row>(
          "SELECT payload FROM project_settings WHERE project_id = ? ORDER BY updated_at DESC LIMIT 1",
          [pid],
        ).catch(() => [] as Row[]),
        queryRows<Row>(
          `SELECT mp.id, mp.name, mp.code, mp.utility,
                  COALESCE(NULLIF(TRIM(mp.serial_number), ''), TRIM(d.serial_number)) AS serialNumber,
                  d.id AS deviceId, d.status AS deviceStatus
             FROM meter_points mp
             LEFT JOIN devices d ON d.id = mp.device_id
            WHERE mp.project_id = ?`,
          [pid],
        ).catch(() => [] as Row[]),
        getProjectGatewayLatest(pid).catch(() => []),
      ]);

      const payload = jsonField<Record<string, unknown>>(settingsRows[0]?.payload, {});
      const alertDelay = alertDelayMinutes(payload);
      const { timeoutMinutes } = alertDelay;
      const timeoutSeconds = Math.round(timeoutMinutes * 60);

      const alertCfg = normalizeAlertConfig(payload.alertsConfig, payload.alertConfig);
      const allRules = Object.values(alertCfg.rulesByGroup ?? {})
        .flat()
        .filter((r) => r.enabled && r.parameterKey);
      const attachFrom = await currentAttachTimes(pid).catch(() => new Map<string, string>());

      // 1. Đánh giá ngưỡng thông số đo từ mẫu mới nhất của các điểm đo thuộc dự án
      for (const sample of latestSamples) {
        const meter = meterRows.find((m) => asString(m.id) === sample.meterPointId);
        const pointName = asString(meter?.name) || sample.meterPointId;
        const sampleAt = sample.at.replace("T", " ").slice(0, 19);
        const shortPoint = shortPointId(sample.meterPointId);

        for (const rule of allRules) {
          // Ngưỡng riêng của điểm đo (hoặc ngưỡng mặc định); null = ngưỡng không áp cho điểm đo này.
          const limits = ruleThresholdsForPoint(rule, sample.meterPointId);
          if (!limits) continue;
          const actual = readMeterValue(sample.values, rule.parameterKey);
          if (actual === null || !Number.isFinite(actual)) continue;

          const minNum = limits.minValue.trim() !== "" ? Number(limits.minValue) : null;
          const maxNum = limits.maxValue.trim() !== "" ? Number(limits.maxValue) : null;
          const belowMin = minNum !== null && Number.isFinite(minNum) && actual < minNum;
          const aboveMax = maxNum !== null && Number.isFinite(maxNum) && actual > maxNum;
          if (!belowMin && !aboveMax) continue;
          // Chưa vượt ngưỡng liên tục đủ "Thời gian chờ cảnh báo" thì chưa ghi nhận (không kiểm tra được thì vẫn báo).
          if (alertDelay.delayMinutes > 0) {
            const serial = asString(meter?.serialNumber);
            const limitNums = {
              min: minNum !== null && Number.isFinite(minNum) ? minNum : null,
              max: maxNum !== null && Number.isFinite(maxNum) ? maxNum : null,
            };
            const longEnough = await exceededLongEnough(
              serial,
              sample.at,
              rule.parameterKey,
              limitNums,
              alertDelay,
              attachFrom.get(sample.meterPointId),
            ).catch(() => true);
            if (!longEnough) continue;
          }

          // Các lần vượt gần đây của đúng điểm đo + thông số này. Lần đo này cách lần vượt cùng chiều không quá
          // "Thời gian xác định ngoại tuyến" thì vẫn là lần vượt đó: kéo dài dòng đã ghi, không thêm dòng mới.
          const recent = await queryRows<Row>(
            `SELECT id, value, message,
                    DATE_FORMAT(occurred_at, '%Y-%m-%d %H:%i:%s') AS startAt,
                    DATE_FORMAT(COALESCE(last_at, occurred_at), '%Y-%m-%d %H:%i:%s') AS endAt
               FROM alert_events
              WHERE meter_point_id = ? AND parameter_name = ? AND id LIKE 'THR-%'
              ORDER BY occurred_at DESC
              LIMIT 5`,
            [sample.meterPointId, rule.parameterKey],
          ).catch(() => [] as Row[]);
          const sampleMs = storedUtcMs(sampleAt);
          const gapMs = timeoutMinutes * 60_000;
          const open = recent.find(
            (row) =>
              directionOfMessage(asString(row.message)) === (belowMin ? "low" : "high") &&
              sampleMs >= storedUtcMs(asString(row.startAt)) - gapMs &&
              sampleMs <= storedUtcMs(asString(row.endAt)) + gapMs,
          );
          // Bản tin này đã xét rồi (đồng hồ chưa gửi bản tin mới).
          if (open && sampleAt <= asString(open.endAt)) continue;

          const shortParam = rule.parameterKey.replace(/[^a-zA-Z0-9_]/g, "").slice(0, 16) || "param";
          const eventId = `THR-${shortPoint}-${shortParam}-${sampleAt.replace(/\D/g, "")}`.slice(0, 64);
          const thresholdVal = belowMin ? minNum : maxNum;
          // Giá trị vượt xa ngưỡng nhất kể từ lúc bắt đầu.
          const peak = !open
            ? actual
            : belowMin
              ? Math.min(actual, asNumber(open.value, actual))
              : Math.max(actual, asNumber(open.value, actual));
          const paramMeta = METER_PARAMETERS.find((p) => p.key === rule.parameterKey);
          const unit = (rule.unit || paramMeta?.unit || "").slice(0, 40);
          const category = alertCategory(
            rule.parameterKey,
            rule.groupId === "imbalance"
              ? "unbalance"
              : rule.groupId === "harmonics"
                ? "harmonics"
                : undefined,
          ).slice(0, 40);
          const boundText = belowMin ? `< Min ${minNum}` : `> Max ${maxNum}`;
          const message = `${rule.name || paramMeta?.name || rule.parameterKey}: giá trị đo ${peak}${unit ? ` ${unit}` : ""} vượt ngưỡng cài đặt (${boundText}${unit ? ` ${unit}` : ""}) tại ${pointName}`.slice(
            0,
            500,
          );

          if (open) {
            await emsDb
              .execute(
                `UPDATE alert_events
                    SET last_at = ?, value = ?, unit = ?, severity = ?, category = ?, message = ?, threshold_value = ?
                  WHERE id = ?`,
                [sampleAt, peak, unit, rule.severity || "warning", category, message, thresholdVal, open.id],
              )
              .catch((error) => console.error("[alert-engine] không cập nhật được cảnh báo đang kéo dài", error));
            continue;
          }

          const thrResult = await emsDb
            .execute<ResultSetHeader>(
              `INSERT IGNORE INTO alert_events
                 (id, project_id, meter_point_id, occurred_at, parameter_name, value, unit, severity, status, category, message, threshold_value)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
              [
                eventId,
                pid,
                sample.meterPointId,
                sampleAt,
                rule.parameterKey,
                actual,
                unit,
                rule.severity || "warning",
                category,
                message,
                thresholdVal,
              ],
            )
            .catch(() => null);
          // Chỉ báo khi cảnh báo BẮT ĐẦU: lần vượt mới, và từ đầu giờ liền trước tới nay chưa có cảnh báo cùng thông số
          // (giá trị dao động quanh ngưỡng thì không gửi lặp lại).
          if (isNewRow(thrResult)) {
            const since = previousHourStart(sampleAt);
            const ongoing = recent.some((row) => asString(row.endAt) >= since && asString(row.startAt) < sampleAt);
            if (!ongoing) {
              void notifyAlertEvent({
                eventId,
                projectId: pid,
                pointName,
                parameter: rule.name || paramMeta?.name || rule.parameterKey,
                severity: rule.severity || "warning",
                message,
                occurredAt: sampleAt,
              });
            }
          }
        }
      }

      // 2. Đánh giá cảnh báo Mất kết nối (quá timeout cài đặt) & Kết nối trở lại cho từng node.
      // Chỉ xét bản tin từ lúc đồng hồ được gắn vào điểm đo (trước đó đồng hồ thuộc nơi khác, VD dự án cũ).
      for (const meter of meterRows) {
        const pointId = asString(meter.id);
        const attachedAt = attachFrom.get(pointId) ?? "2000-01-01 00:00:00";
        const pointName = asString(meter.name) || pointId;
        const rawSerial = asString(meter.serialNumber).replace(/^SN:\s*/i, "").trim();
        if (!rawSerial) continue;
        const shortPoint = shortPointId(pointId);

        // 2a. Rà soát các khoảng gián đoạn lịch sử (GAP_SCAN_DAYS ngày gần nhất) vượt quá timeoutSeconds.
        const gapScanKey = `${pid}:${pointId}`;
        const gapScanDue = Date.now() - (lastGapScanAt.get(gapScanKey) ?? 0) >= GAP_SCAN_EVERY_MS;
        if (gapScanDue) lastGapScanAt.set(gapScanKey, Date.now());
        const gapRows = !gapScanDue ? null : await queryRows<Row>(
          `SELECT DATE_FORMAT(DATE_ADD(prev_at, INTERVAL ? SECOND), '%Y-%m-%d %H:%i:%s') AS offlineAt,
                  DATE_FORMAT(received_at, '%Y-%m-%d %H:%i:%s') AS onlineAt,
                  TIMESTAMPDIFF(SECOND, prev_at, received_at) AS gapSec,
                  DATE_FORMAT(prev_at, '%Y%m%d%H%i%s') AS stampKey
             FROM (
               SELECT received_at,
                      LAG(received_at) OVER (ORDER BY received_at ASC) AS prev_at
                 FROM gateway_samples
                WHERE meter_id = ?
                  AND received_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ${GAP_SCAN_DAYS} DAY)
                  AND received_at >= ?
             ) seq
            WHERE prev_at IS NOT NULL
              AND TIMESTAMPDIFF(SECOND, prev_at, received_at) > ?
            ORDER BY received_at DESC
            LIMIT ${GAP_SCAN_LIMIT}`,
          [timeoutSeconds, rawSerial, attachedAt, timeoutSeconds],
        ).catch(() => null);

        const validGapKeys = new Set<string>();
        for (const gap of gapRows ?? []) {
          const stampKey = asString(gap.stampKey);
          const offlineAt = asString(gap.offlineAt);
          const onlineAt = asString(gap.onlineAt);
          if (!stampKey || !offlineAt || !onlineAt) continue;
          validGapKeys.add(stampKey);

          const gapMinutes = Math.max(1, Math.round((asNumber(gap.gapSec) / 60) * 10) / 10);
          const offId = `OFF-${shortPoint}-${stampKey}`.slice(0, 64);
          const onlId = `ONL-${shortPoint}-${stampKey}`.slice(0, 64);
          const offMsg = `Node ${pointName} (SN: ${rawSerial}) mất kết nối quá timeout cài đặt ${timeoutMinutes} phút (không có dữ liệu từ Gateway trong ${gapMinutes} phút)`.slice(
            0,
            500,
          );
          const onlMsg = `Node ${pointName} (SN: ${rawSerial}) đã kết nối trở lại sau ${gapMinutes} phút mất kết nối`.slice(
            0,
            500,
          );

          const gapEvent = { projectId: pid, pointId, minutes: gapMinutes, status: "resolved", timeoutMinutes } as const;
          await saveConnectivityEvent({
            ...gapEvent,
            id: offId,
            at: offlineAt,
            parameter: "Mất kết nối",
            severity: "critical",
            message: offMsg,
          });
          const reconnected = await saveConnectivityEvent({
            ...gapEvent,
            id: onlId,
            at: onlineAt,
            parameter: "Kết nối trở lại",
            severity: "info",
            message: onlMsg,
          });
          // Chỉ báo "kết nối trở lại" vừa xảy ra; khoảng gián đoạn cũ phát hiện khi rà lịch sử thì không gửi.
          if (reconnected && Date.now() - storedUtcMs(onlineAt) < 30 * 60_000) {
            void notifyAlertEvent({
              eventId: onlId,
              projectId: pid,
              pointName,
              parameter: "Kết nối trở lại",
              severity: "info",
              message: onlMsg,
              occurredAt: onlineAt,
            });
          }
        }

        // 2b. Kiểm tra trạng thái hiện tại so với bản tin cuối cùng từ Gateway
        const latestRows = await queryRows<Row>(
          `SELECT DATE_FORMAT(received_at, '%Y-%m-%d %H:%i:%s') AS lastAt,
                  DATE_FORMAT(DATE_ADD(received_at, INTERVAL ? SECOND), '%Y-%m-%d %H:%i:%s') AS offlineAt,
                  TIMESTAMPDIFF(SECOND, received_at, UTC_TIMESTAMP()) AS idleSec,
                  DATE_FORMAT(received_at, '%Y%m%d%H%i%s') AS stampKey
             FROM gateway_samples
            WHERE meter_id = ?
            ORDER BY received_at DESC
            LIMIT 1`,
          [timeoutSeconds, rawSerial],
        ).catch(() => [] as Row[]);

        const latestRow = latestRows[0];
        if (!latestRow) continue;
        // Chưa có bản tin nào kể từ lúc gắn: chưa đánh giá mất kết nối theo bản tin của nơi gắn trước.
        if (asString(latestRow.lastAt) < attachedAt) continue;
        const idleSec = asNumber(latestRow.idleSec);
        const stampKey = asString(latestRow.stampKey);
        const offlineAt = asString(latestRow.offlineAt);

        // 2c. Dọn cảnh báo kết nối "ma": dữ liệu của khoảng gián đoạn đã được gateway gửi bù (RE=1)
        //     hoặc đồng bộ từ server upstream, nên khoảng mất kết nối đó thực tế không còn tồn tại.
        if (gapRows && gapRows.length < GAP_SCAN_LIMIT) {
          if (idleSec > timeoutSeconds && stampKey) validGapKeys.add(stampKey);
          await reconcileConnectivityEvents(pid, pointId, shortPoint, validGapKeys);
        }
        const deviceId = asString(meter.deviceId);
        const deviceStatus = asString(meter.deviceStatus);

        if (idleSec > timeoutSeconds && stampKey && offlineAt) {
          const idleMinutes = Math.max(1, Math.round((idleSec / 60) * 10) / 10);
          const offId = `OFF-${shortPoint}-${stampKey}`.slice(0, 64);
          const offMsg = `Node ${pointName} (SN: ${rawSerial}) đang mất kết nối quá timeout cài đặt ${timeoutMinutes} phút (${idleMinutes} phút chưa có dữ liệu từ Gateway)`.slice(
            0,
            500,
          );
          const disconnected = await saveConnectivityEvent({
            id: offId,
            projectId: pid,
            pointId,
            at: offlineAt,
            parameter: "Mất kết nối",
            minutes: idleMinutes,
            severity: "critical",
            status: "active",
            message: offMsg,
            timeoutMinutes,
          });
          if (disconnected) {
            void notifyAlertEvent({
              eventId: offId,
              projectId: pid,
              pointName,
              parameter: "Mất kết nối",
              severity: "critical",
              message: offMsg,
              occurredAt: offlineAt,
            });
          }

          if (deviceId && deviceStatus !== "offline") {
            await emsDb
              .execute("UPDATE devices SET status = 'offline' WHERE id = ?", [deviceId])
              .catch(() => undefined);
          }
        } else if (idleSec >= 0 && idleSec <= timeoutSeconds) {
          if (deviceId && deviceStatus === "offline") {
            await emsDb
              .execute("UPDATE devices SET status = 'online' WHERE id = ?", [deviceId])
              .catch(() => undefined);
          }
        }
      }
    }
  } catch (error) {
    console.error("evaluateProjectAlerts failed", error);
  }
}

export function ensureProjectSettingsTable() {
  if (!projectSettingsReady) {
    projectSettingsReady = migrateProjectSettings().catch((error) => {
      projectSettingsReady = null;
      console.error("project_settings migrate failed", error);
      throw error;
    });
  }
  return projectSettingsReady;
}

async function migrateProjectSettings() {
  await emsDb.query(
    `CREATE TABLE IF NOT EXISTS project_settings (
       project_id VARCHAR(64) NOT NULL,
       payload JSON NOT NULL,
       updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
       PRIMARY KEY (project_id)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  );
  await emsDb
    .query(
      `ALTER TABLE project_settings
         ADD COLUMN updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`,
    )
    .catch(() => undefined);
  await emsDb.query("ALTER TABLE project_settings ADD PRIMARY KEY (project_id)").catch(() => undefined);
  // Ô Gmail / Mật khẩu trong cấu hình dự án đã bỏ (v2.19.0): xoá hẳn giá trị cũ còn lưu.
  await emsDb
    .query(
      `UPDATE project_settings
          SET payload = JSON_REMOVE(payload, '$.projectConfig.gmail', '$.projectConfig.password'), updated_at = updated_at
        WHERE JSON_CONTAINS_PATH(payload, 'one', '$.projectConfig.gmail', '$.projectConfig.password')`,
    )
    .catch((error) => console.error("project_settings: không xoá được Gmail / mật khẩu cũ", error));
  await emsDb
    .query(
      `UPDATE project_settings
          SET payload = JSON_SET(
                payload,
                '$.costConfig.electricity.prices.normal', '1.833',
                '$.costConfig.electricity.prices.off', '1.190',
                '$.costConfig.electricity.prices.peak', '3.398'
              )
        WHERE JSON_UNQUOTE(JSON_EXTRACT(payload, '$.costConfig.electricity.prices.normal')) = '1'
          AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$.costConfig.electricity.prices.off')) = '1'
          AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$.costConfig.electricity.prices.peak')) = '1'`,
    )
    .catch(() => undefined);
}
