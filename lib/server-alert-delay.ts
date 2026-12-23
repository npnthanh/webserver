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
let cache: { at: number; byMeter: Map<string, AlertDelay> } | null = null;
let version = 0;

/** Gọi sau khi lưu cấu hình dự án để thời gian chờ mới có hiệu lực ngay. */
export function forgetAlertDelays() {
  cache = null;
  version += 1;
}

/** Thời gian chờ của dự án đang gắn đồng hồ này; null = báo ngay. */
export async function alertDelayOfMeter(meterId: string): Promise<AlertDelay | null> {
  let current = cache;
  if (!current || Date.now() - current.at > TTL_MS) {
    const started = version;
    const rows = await queryRows<{ serial: string | null; payload: unknown } & Record<string, unknown>>(
      `SELECT COALESCE(NULLIF(TRIM(mp.serial_number), ''), TRIM(d.serial_number)) AS serial,
              JSON_OBJECT('projectConfig', JSON_EXTRACT(ps.payload, '$.projectConfig'),
                          'alertConfig', JSON_OBJECT('commLossMinutes', JSON_EXTRACT(ps.payload, '$.alertConfig.commLossMinutes'))) AS payload
         FROM project_settings ps
         JOIN meter_points mp ON mp.project_id = ps.project_id
         LEFT JOIN devices d ON d.id = mp.device_id
        WHERE JSON_EXTRACT(ps.payload, '$.projectConfig.alertDelayMinutes') > 0`,
    ).catch(() => []);
    const byMeter = new Map<string, AlertDelay>();
    for (const row of rows) {
      const serial = bareSerial(row.serial);
      if (serial) byMeter.set(serial, alertDelayMinutes(jsonField<Record<string, unknown>>(row.payload, {})));
    }
    current = { at: Date.now(), byMeter };
    if (started === version) cache = current;
  }
  return current.byMeter.get(bareSerial(meterId)) ?? null;
}
