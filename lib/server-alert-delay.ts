import "server-only";
import { alertDelayMinutes } from "@/lib/alert-delay";
import { jsonField, queryRows } from "@/lib/server-db";

/**
 * "Thời gian chờ cảnh báo" của dự án: thông số phải vượt ngưỡng LIÊN TỤC chừng này phút mới ghi nhận cảnh báo,
 * để giá trị vọt lên trong chốc lát (VD động cơ khởi động) không báo. 0 = báo ngay.
 */
export type AlertDelay = {
  delayMinutes: number;
  /** Hai bản tin cách nhau quá số phút này = mất kết nối, không coi là vượt ngưỡng liên tục. */
  timeoutMinutes: number;
};

type SampleRow = { at: string; valuesJson: unknown };

const storedMs = (value: string) => Date.parse(`${value.replace(" ", "T").replace(/Z$/, "")}Z`);
const storedText = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
const bareSerial = (value: unknown) =>
  String(value ?? "")
    .replace(/^\s*SN:\s*/i, "")
    .trim()
    .replace(/^0+(?=\d)/, "");

/** Vi phạm tại `at` đã kéo dài liên tục đủ thời gian chờ chưa (đọc các bản tin trước đó). */
export async function exceededLongEnough(
  meterId: string,
  at: string,
  parameterKey: string,
  limits: { min: number | null; max: number | null },
  { delayMinutes, timeoutMinutes }: AlertDelay,
  /** Bản tin trước mốc này không thuộc điểm đo hiện tại. */
  notBefore?: string,
): Promise<boolean> {
  if (delayMinutes <= 0) return true;
  const atMs = storedMs(at);
  if (!Number.isFinite(atMs)) return true;
  const startMs = atMs - delayMinutes * 60_000;
  const gapMs = timeoutMinutes * 60_000;
  const from = storedText(startMs - gapMs);
  const rows = await queryRows<SampleRow & Record<string, unknown>>(
    `SELECT DATE_FORMAT(received_at, '%Y-%m-%d %H:%i:%s') AS at, values_json AS valuesJson
       FROM gateway_samples
      WHERE meter_id = ? AND received_at >= ? AND received_at < ?
      ORDER BY received_at DESC
      LIMIT 5000`,
    [bareSerial(meterId), notBefore && notBefore > from ? notBefore : from, storedText(atMs)],
  );
  let newerMs = atMs;
  for (const row of rows) {
    const rowMs = storedMs(row.at);
    if (newerMs - rowMs > gapMs) return false;
    const raw = jsonField<Record<string, unknown>>(row.valuesJson, {})[parameterKey];
    const value = raw == null || raw === "" ? Number.NaN : Number(raw);
    newerMs = rowMs;
    if (!Number.isFinite(value)) continue;
    const exceeded = (limits.min !== null && value < limits.min) || (limits.max !== null && value > limits.max);
    if (!exceeded) return false;
    if (rowMs <= startMs) return true;
  }
  return false;
}

const TTL_MS = 60_000;
type DelayCache = { at: number; byProject: Map<string, AlertDelay>; byMeter: Map<string, AlertDelay> };
let cache: DelayCache | null = null;
let version = 0;

/** Gọi sau khi lưu cấu hình dự án để thời gian chờ mới có hiệu lực ngay. */
export function forgetAlertDelays() {
  cache = null;
  version += 1;
}

/** Thời gian chờ và thời gian xác định ngoại tuyến của mọi dự án, tra được theo dự án hoặc theo đồng hồ. Nhớ 60 giây. */
async function loadDelays(): Promise<DelayCache> {
  if (cache && Date.now() - cache.at <= TTL_MS) return cache;
  const started = version;
  const [settings, points] = await Promise.all([
    queryRows<{ projectId: string; payload: unknown } & Record<string, unknown>>(
      `SELECT project_id AS projectId,
              JSON_OBJECT('projectConfig', JSON_EXTRACT(payload, '$.projectConfig'),
                          'alertConfig', JSON_OBJECT('commLossMinutes', JSON_EXTRACT(payload, '$.alertConfig.commLossMinutes'))) AS payload
         FROM project_settings`,
    ).catch(() => []),
    queryRows<{ projectId: string; serial: string | null } & Record<string, unknown>>(
      `SELECT mp.project_id AS projectId, COALESCE(NULLIF(TRIM(mp.serial_number), ''), TRIM(d.serial_number)) AS serial
         FROM meter_points mp
         LEFT JOIN devices d ON d.id = mp.device_id`,
    ).catch(() => []),
  ]);
  const byProject = new Map(
    settings.map((row) => [row.projectId, alertDelayMinutes(jsonField<Record<string, unknown>>(row.payload, {}))]),
  );
  const byMeter = new Map<string, AlertDelay>();
  for (const { projectId, serial } of points) {
    const delay = byProject.get(projectId);
    const key = bareSerial(serial);
    if (key && delay) byMeter.set(key, delay);
  }
  const current = { at: Date.now(), byProject, byMeter };
  if (started === version) cache = current;
  return current;
}

/** Thời gian chờ của dự án đang gắn đồng hồ này; null = báo ngay. */
export async function alertDelayOfMeter(meterId: string): Promise<AlertDelay | null> {
  const delay = (await loadDelays()).byMeter.get(bareSerial(meterId));
  return delay && delay.delayMinutes > 0 ? delay : null;
}

/**
 * Hai lần đo vượt ngưỡng cách nhau không quá chừng này phút thì là cùng một lần vượt
 * ("Thời gian xác định ngoại tuyến" của dự án: thưa hơn nữa thì không biết ở giữa có còn vượt không).
 */
export async function alertGapOfMeter(meterId: string) {
  return ((await loadDelays()).byMeter.get(bareSerial(meterId)) ?? alertDelayMinutes({})).timeoutMinutes;
}

/** Như alertGapOfMeter, theo mã dự án. */
export async function alertGapOfProject(projectId: string) {
  return ((await loadDelays()).byProject.get(projectId) ?? alertDelayMinutes({})).timeoutMinutes;
}
