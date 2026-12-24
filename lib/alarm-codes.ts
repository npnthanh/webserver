/**
 * Cảnh báo tức thời firmware gateway gửi trong VAL:
 *   "Alarm_T": loại (pickup = bắt đầu vượt ngưỡng / dropout = hết vượt ngưỡng),
 *   "Alarm_C": mã cảnh báo (vượt ngưỡng dòng, áp, công suất, …),
 *   "Alarm_V": giá trị lúc cảnh báo, "Alarm_D": thời điểm (Unix time, giây).
 * Bảng mapping mã → tên (giống mã MT / MM) do Admin cấu hình ở Cấu hình → Mã cảnh báo gateway.
 */
export type AlarmKind = "pickup" | "dropout";
export type AlarmTypeDef = { code: number; name: string; kind: AlarmKind };
export type AlarmCodeDef = { code: number; name: string; unit: string; description: string };
export type AlarmCodeConfig = { types: AlarmTypeDef[]; codes: AlarmCodeDef[] };

export const DEFAULT_ALARM_CONFIG: AlarmCodeConfig = {
  types: [
    { code: 1, name: "Pickup", kind: "pickup" },
    { code: 0, name: "Dropout", kind: "dropout" },
  ],
  codes: [
    { code: 1, name: "Quá áp", unit: "V", description: "" },
    { code: 2, name: "Quá dòng", unit: "A", description: "" },
    { code: 3, name: "Quá áp", unit: "V", description: "" },
  ],
};

/** Tên trường trong VAL (bản tin mới) và tên cũ vẫn nhận. */
export const ALARM_FIELDS = {
  type: ["Alarm_T"],
  code: ["Alarm_C", "IDAlarm", "IDA"],
  value: ["Alarm_V", "ValueAlarm", "VALA"],
  time: ["Alarm_D", "DateTimeAlarm", "DTA"],
} as const;

/** Các khoá cảnh báo không phải thông số đo (không lưu vào số liệu / biểu đồ). */
export const ALARM_VALUE_KEYS = new Set<string>([
  ...ALARM_FIELDS.type,
  ...ALARM_FIELDS.code,
  ...ALARM_FIELDS.value,
  ...ALARM_FIELDS.time,
]);

function intOrNull(value: unknown) {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isInteger(n) ? n : null;
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export function normalizeAlarmConfig(raw: unknown): AlarmCodeConfig {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!source) return { types: DEFAULT_ALARM_CONFIG.types.map((t) => ({ ...t })), codes: DEFAULT_ALARM_CONFIG.codes.map((c) => ({ ...c })) };
  const seenTypes = new Set<number>();
  const types: AlarmTypeDef[] = [];
  for (const item of Array.isArray(source.types) ? source.types : []) {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const code = intOrNull(row.code);
    if (code == null || seenTypes.has(code)) continue;
    seenTypes.add(code);
    types.push({ code, name: text(row.name).slice(0, 80) || `Loại ${code}`, kind: row.kind === "dropout" ? "dropout" : "pickup" });
  }
  const seenCodes = new Set<number>();
  const codes: AlarmCodeDef[] = [];
  for (const item of Array.isArray(source.codes) ? source.codes : []) {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const code = intOrNull(row.code);
    if (code == null || seenCodes.has(code)) continue;
    seenCodes.add(code);
    codes.push({
      code,
      name: text(row.name).slice(0, 100) || `Cảnh báo #${code}`,
      unit: text(row.unit).slice(0, 20),
      description: text(row.description).slice(0, 200),
    });
  }
  return { types, codes };
}

export function alarmCodeDef(config: AlarmCodeConfig, code: number | null | undefined) {
  return code == null ? undefined : config.codes.find((item) => item.code === code);
}

export function alarmTypeDef(config: AlarmCodeConfig, code: number | null | undefined) {
  return code == null ? undefined : config.types.find((item) => item.code === code);
}

/** Tên cảnh báo theo mã; chưa khai báo thì "Cảnh báo gateway #mã". */
export function alarmCodeName(config: AlarmCodeConfig, code: number | null | undefined) {
  if (code == null) return null;
  return alarmCodeDef(config, code)?.name ?? `Cảnh báo gateway #${code}`;
}

/** Tên loại (Pickup / Dropout) theo mã; chưa khai báo thì "Loại #mã". */
export function alarmTypeName(config: AlarmCodeConfig, code: number | null | undefined) {
  if (code == null) return null;
  return alarmTypeDef(config, code)?.name ?? `Loại #${code}`;
}

/** Thời điểm cảnh báo: Unix time (giây) → "YYYY-MM-DD HH:MM:SS" (UTC, cách lưu thời gian của hệ thống). */
export function alarmTimeToStored(raw: string | null | undefined) {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^\d{9,11}$/.test(trimmed)) {
    const date = new Date(Number(trimmed) * 1000);
    return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 19).replace("T", " ");
  }
  return trimmed || null;
}

/** Thời điểm cảnh báo để lưu / hiển thị: không phải ngày giờ hợp lệ (đồng hồ gateway chưa đồng bộ) thì lấy giờ máy chủ. */
export function alarmTimeOr(raw: string | null | undefined, fallback: string) {
  const stored = alarmTimeToStored(raw);
  return stored && /^\d{4}-\d{2}-\d{2}/.test(stored) ? stored : fallback;
}
