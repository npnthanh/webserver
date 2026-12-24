import { ALARM_FIELDS, ALARM_VALUE_KEYS } from "@/lib/alarm-codes";

export const PROTOCOL_VERSION = "1.0";
export const DEFAULT_TIME_UPDATE_SECONDS = 30;
export const CLOCK_SKEW_MS = 20_000;

export const INTERNET_LABEL: Record<string, string> = {
  W: "Wifi",
  S: "SIM",
  U: "Chưa xác định",
};

export const METER_TYPE_LABEL: Record<string, string> = {
  E: "Điện (Electricity)",
  W: "Nước (Water)",
  P: "Áp suất (Pressure)",
  F: "Lưu lượng (Flow)",
};

/** Mã số firmware gửi trong MT: 1 điện, 2 nước, 3 áp suất, 4 lưu lượng. */
export const METER_TYPE_BY_CODE: Record<number, "E" | "W" | "P" | "F"> = {
  1: "E",
  2: "W",
  3: "P",
  4: "F",
};

/** Mã số firmware gửi trong MM. 0 = PM2230, 1..N = các model mở rộng (Nước, Áp suất, Lưu lượng...). */
export const METER_MODEL_BY_CODE: Record<number, string> = {
  0: "PM2230",
  1: "WATER_METER",
  2: "PRESSURE_METER",
  3: "FLOW_METER",
};

export const DISPOSITION_LABEL: Record<string, string> = {
  accepted: "Đã lưu (CRC hợp lệ)",
  duplicate: "Bỏ qua: trùng meterModel + meterId + readingTime",
  replay: "Đã lưu bù dữ liệu mất mạng (RE=1)",
  clock_replay: "Bỏ qua: bản phát lại (RE=1) có readingTime vượt giờ server quá 20 giây",
  replay_time: "Bỏ qua: bản phát lại (RE=1) có readingTime không chuẩn (0 hoặc chưa đồng bộ)",
  replay_energy: "Bỏ qua: bản phát lại (RE=1) có EPaed không khớp mẫu realtime trước/sau",
  gateway_error: "Bỏ qua: Error khác 0 (chỉ áp dụng bản phát lại RE=1)",
  checksum: "Bỏ qua: lỗi checksum CRC16/CRC32",
  hmac_invalid: "Bỏ qua: HMAC không khớp hoặc thiếu chữ ký",
  mac_invalid: "Bỏ qua: mã xác thực MAC không khớp (bản tin bị sửa hoặc sai khoá)",
  mac_missing: "Bỏ qua: thiếu mã xác thực MAC (đang bắt buộc MAC)",
  pn_repeat: "Bỏ qua: số thứ tự bản tin (PN) trùng bản tin liền trước của cùng gateway",
  crc_mac_repeat: "Bỏ qua: CRC và MAC trùng bản tin đã nhận trước đó (gửi lặp)",
  format: "Bỏ qua: sai định dạng bản tin",
  too_large: "Bỏ qua: bản tin quá lớn",
  unknown_meter: "Bỏ qua: chưa có đồng hồ trùng serial và category",
  project_paused: "Bỏ qua: đồng hồ thuộc dự án đang tạm dừng (không ghi số liệu)",
};

const CHECKSUM_KEYS = new Set(["checksum", "CRC", "crc", "HMAC", "hmac", "SIG", "signature", "MAC"]);

export type PacketNumber = string | number;

export type NormalizedPacket = {
  protocolVersion: string;
  /** IT: 1 = Wifi (W), 2 = SIM (S), 0 = gateway chưa xác định (U, thường ở bản tin đầu sau khi bật nguồn). */
  internet: "W" | "S" | "U";
  packetNumber: PacketNumber;
  gatewayId: string;
  gatewayTemperature: string | null;
  gatewayHumidity: string | null;
  /** RSSI: cường độ tín hiệu Wifi / SIM của gateway (dBm, số âm). Firmware cũ không gửi. */
  gatewayRssi: number | null;
  /** Chữ cái loại cũ (E/W/P/F) cho mã 1–4, hoặc chính mã số (VD "5") cho loại cấu hình thêm. */
  meterType: string;
  meterTypeCode: number | null;
  meterModel: string;
  meterModelCode: number | null;
  meterId: string;
  readingTime: string;
  readingDate: Date;
  /** TIM = 0 khi gateway chưa nhận giờ server. */
  timeSynced: boolean;
  isReplay: boolean;
  error: number;
  values: Record<string, unknown>;
  /** Cảnh báo tức thời: Alarm_D (Unix time) / Alarm_C (mã) / Alarm_V (giá trị) / Alarm_T (pickup / dropout). */
  dateTimeAlarm: string | null;
  idAlarm: number | null;
  valueAlarm: number | null;
  alarmType: number | null;
  checksum: string;
  hmac: string | null;
  shortKeys: boolean;
};

export type GatewayParse = {
  ok: boolean;
  code: 1 | 2 | 3;
  reason: string;
  shortKeys: boolean;
  gatewayId: string;
  packetNumber: PacketNumber;
  packet: NormalizedPacket | null;
  raw: unknown;
};

export function gatewayErrorText(code: number) {
  if (code === 0) return "Không lỗi";
  if (code === 1) return "Hết pin CR2032";
  return `Mã lỗi ${code}`;
}

export function alarmName(code: number | null) {
  if (code == null) return null;
  if (code === 1 || code === 3) return "Quá áp";
  if (code === 2) return "Quá dòng";
  return `Cảnh báo gateway #${code}`;
}

/** Gợi ý đơn vị theo mã / nhóm khi cấu hình ngưỡng từ ValueAlarm. */
export function alarmUnitHint(code: number | null, categoryId?: string) {
  if (code === 1 || code === 3) return "V";
  if (code === 2) return "A";
  if (categoryId === "harmonics" || categoryId === "imbalance") return "%";
  if (categoryId === "frequency") return "Hz";
  if (categoryId === "power") return "kW";
  if (categoryId === "energy") return "Wh";
  if (categoryId === "ui") return "V";
  return "";
}

export function replayLabel(isReplay: boolean) {
  return isReplay ? "Phát lại (T / true)" : "Realtime (F / fail)";
}

/** Unix time (giây) — đúng đặc tả SeverTime Uint32 để gateway đồng bộ giờ. */
export function serverTimeNow() {
  return String(Math.floor(Date.now() / 1000));
}

/** CRC16 Modbus — cùng thuật toán bảng `MODBUS_CRC16_v3` trên firmware gateway. */
const MODBUS_CRC16_TABLE = (() => {
  const table = new Uint16Array(256);
  for (let i = 0; i < 256; i += 1) {
    let crc = i;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
    }
    table[i] = crc;
  }
  return table;
})();

export function crc16Modbus(input: string) {
  const bytes = new TextEncoder().encode(input);
  let crc = 0xffff;
  for (const byte of bytes) {
    const xor = (byte ^ crc) & 0xff;
    crc = (crc >>> 8) ^ MODBUS_CRC16_TABLE[xor];
  }
  return (crc & 0xffff).toString(16).toUpperCase().padStart(4, "0");
}

export function crc32(input: string) {
  const bytes = new TextEncoder().encode(input);
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      const lsb = crc & 1;
      crc = (crc >>> 1) >>> 0;
      if (lsb) crc ^= 0xedb88320;
    }
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).toUpperCase().padStart(8, "0");
}

export function canonicalPayload(value: Record<string, unknown>) {
  const copy: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (!CHECKSUM_KEYS.has(key)) copy[key] = item;
  }
  return JSON.stringify(copy);
}

/** CRC firmware tính trên đúng byte đã gửi, sau khi bỏ CRC/HMAC/MAC (MAC thêm sau CRC), kể cả `-nan` và dấu phẩy thiếu. */
export function rawChecksumPayload(rawText: string) {
  return rawText.replace(
    /,?\s*"(?:checksum|CRC|crc|HMAC|hmac|SIG|signature|MAC)"\s*:\s*(?:"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|null|true|false)\s*,?/gi,
    "",
  );
}

export function checksumMatches(provided: string, payload: string) {
  const actual = provided.trim().replace(/^0x/i, "").toUpperCase();
  const candidates = [crc16Modbus(payload), crc32(payload)];
  return candidates.some((expected) => {
    if (actual === expected) return true;
    if (actual.length <= expected.length && actual.padStart(expected.length, "0") === expected) return true;
    return false;
  });
}

export function buildAck(input: {
  server: 1 | 2 | 3 | 4;
  packetNumber: PacketNumber;
  gatewayId: string;
  serverTime: string;
  timeUpdate: string;
  wifi: string | null;
  passWifi: string | null;
  shortKeys: boolean;
}) {
  // ACK theo đặc tả (SeverTime = Unix giây). Short keys khi uplink dùng PV/IT/...
  if (input.shortKeys) {
    const body: Record<string, unknown> = {
      Server: input.server,
      PV: Number(PROTOCOL_VERSION) || PROTOCOL_VERSION,
      PN: input.packetNumber,
      GID: /^\d+$/.test(input.gatewayId) ? Number(input.gatewayId) : input.gatewayId,
      SeverTime: Number(input.serverTime) || input.serverTime,
      TimeUpdate: Number(input.timeUpdate) || input.timeUpdate,
      Wifi: input.wifi,
      PassWifi: input.passWifi,
    };
    body.CRC = crc16Modbus(JSON.stringify(body));
    return body;
  }

  const body: Record<string, unknown> = {
    Server: input.server,
    protocolVersion: Number(PROTOCOL_VERSION) || PROTOCOL_VERSION,
    Packetnumber: input.packetNumber,
    gatewayId: input.gatewayId,
    SeverTime: Number(input.serverTime) || input.serverTime,
    TimeUpdate: Number(input.timeUpdate) || input.timeUpdate,
    Wifi: input.wifi,
    PassWifi: input.passWifi,
  };
  body.checksum = crc16Modbus(JSON.stringify(body));
  return body;
}

export function parseGatewayPacket(rawText: string): GatewayParse {
  const empty: GatewayParse = {
    ok: false,
    code: 3,
    reason: "Lỗi format: body không phải JSON.",
    shortKeys: false,
    gatewayId: "",
    packetNumber: "",
    packet: null,
    raw: null,
  };

  let raw: unknown;
  try {
    raw = JSON.parse(sanitizeGatewayJson(repairFirmwareJson(rawText)));
  } catch {
    return empty;
  }

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...empty, reason: "Lỗi format: JSON phải là object.", raw };
  }

  const source = raw as Record<string, unknown>;
  const shortKeys = usesShortKeys(source);
  const gatewayId = idText(readField(source, ["gatewayId", "GID"])) ?? "";
  const packetNumber = packetNumberValue(readField(source, ["Packetnumber", "PN"])) ?? "";
  const base = { ...empty, shortKeys, gatewayId, packetNumber, raw };

  const protocolVersion = parseVersion(readField(source, ["protocolVersion", "PV"]));
  const internet = parseInternet(readField(source, ["Internet", "IT"]));
  const meterTypeField = readField(source, ["meterType", "MT"]);
  const meterModelField = readField(source, ["meterModel", "MM"]);
  const valuesFieldEarly = readField(source, ["values", "VAL"]);
  const valuesRecord =
    valuesFieldEarly && typeof valuesFieldEarly === "object" && !Array.isArray(valuesFieldEarly)
      ? (valuesFieldEarly as Record<string, unknown>)
      : null;
  const meterType = parseMeterType(meterTypeField);
  const meterTypeCode =
    numericCode(meterTypeField) ??
    (meterType === "E" ? 1 : meterType === "W" ? 2 : meterType === "P" ? 3 : meterType === "F" ? 4 : null);
  const rawModelCode = numericCode(meterModelField);
  const meterModel =
    (rawModelCode != null ? METER_MODEL_BY_CODE[rawModelCode] ?? `MODEL_${rawModelCode}` : null) ??
    idText(meterModelField);
  const meterModelCode =
    rawModelCode ??
    (meterModel
      ? Number(
          Object.entries(METER_MODEL_BY_CODE).find(
            ([, label]) => label.toLowerCase() === meterModel.trim().toLowerCase(),
          )?.[0] ?? 0,
        )
      : null);
  const meterId =
    idText(readField(source, ["meterId", "MID"])) ??
    (valuesRecord ? idText(readField(valuesRecord, ["MID", "meterId"])) : null);
  const reading = parseReadingTime(readField(source, ["readingTime", "TIM"]));
  const isReplay = parseReplay(readField(source, ["isReplay", "RE"]));
  const error = parseError(readField(source, ["Error", "ER"]));
  const valuesField = readField(source, ["values", "VAL"]);
  const checksumField = readField(source, ["checksum", "CRC", "crc"]);
  const hmacField = readField(source, ["HMAC", "hmac", "SIG", "signature"]);

  const missing: string[] = [];
  if (!protocolVersion) missing.push("protocolVersion");
  if (!internet) missing.push("Internet");
  if (packetNumber === "") missing.push("Packetnumber");
  if (!gatewayId) missing.push("gatewayId");
  if (!meterType) missing.push("meterType");
  if (!meterModel) missing.push("meterModel");
  if (!meterId) missing.push("meterId");
  if (!reading) missing.push("readingTime");
  if (isReplay == null) missing.push("isReplay");
  if (error == null) missing.push("Error");
  if (!valuesField || typeof valuesField !== "object" || Array.isArray(valuesField)) missing.push("values");
  if (checksumField == null || String(checksumField).trim() === "") missing.push("checksum");

  if (
    missing.length ||
    !protocolVersion ||
    !internet ||
    !meterType ||
    !meterModel ||
    !meterId ||
    !reading ||
    isReplay == null ||
    error == null
  ) {
    return {
      ...base,
      reason: `Lỗi format: thiếu hoặc sai ${missing.join(", ") || "trường bắt buộc"}.`,
    };
  }

  const sourceValues = valuesField as Record<string, unknown>;
  const values = compactMeterValues(sourceValues);
  const packet: NormalizedPacket = {
    protocolVersion,
    internet,
    packetNumber,
    gatewayId,
    gatewayTemperature: asText(readField(source, ["gatewayTemperature", "GT"])),
    gatewayHumidity: asText(readField(source, ["gatewayHumidity", "GH"])),
    gatewayRssi: finiteNumber(readField(source, ["RSSI", "rssi"])),
    meterType,
    meterTypeCode,
    meterModel,
    meterModelCode,
    meterId,
    readingTime: reading.raw,
    readingDate: reading.date,
    timeSynced: reading.synced,
    isReplay,
    error,
    values,
    dateTimeAlarm: asText(readAlarmField(sourceValues, source, ALARM_FIELDS.time)),
    idAlarm: finiteInt(readAlarmField(sourceValues, source, ALARM_FIELDS.code)),
    valueAlarm: finiteNumber(readAlarmField(sourceValues, source, ALARM_FIELDS.value)),
    alarmType: finiteInt(readAlarmField(sourceValues, source, ALARM_FIELDS.type)),
    checksum: String(checksumField).trim(),
    hmac:
      hmacField == null || String(hmacField).trim() === ""
        ? null
        : String(hmacField).trim(),
    shortKeys,
  };

  const payloads = [rawChecksumPayload(rawText), canonicalPayload(source)];
  if (!payloads.some((payload) => checksumMatches(packet.checksum, payload))) {
    return {
      ...base,
      code: 2,
      reason: "Lỗi checksum CRC16/CRC32.",
      packet,
    };
  }

  return { ok: true, code: 1, reason: "", shortKeys, gatewayId, packetNumber, packet, raw };
}

function usesShortKeys(source: Record<string, unknown>) {
  const short = ["PV", "IT", "PN", "GID", "GT", "GH", "MT", "MM", "MID", "TIM", "RE", "ER", "VAL", "CRC"];
  const long = ["protocolVersion", "Internet", "Packetnumber", "gatewayId", "meterType", "values", "checksum"];
  const hasShort = short.some((key) => Object.prototype.hasOwnProperty.call(source, key));
  const hasLong = long.some((key) => Object.prototype.hasOwnProperty.call(source, key));
  return hasShort && !hasLong;
}

/** Trường cảnh báo: trong VAL (firmware hiện tại), dự phòng ở ngoài VAL. */
function readAlarmField(values: Record<string, unknown>, source: Record<string, unknown>, names: readonly string[]) {
  const inValues = readField(values, [...names]);
  return inValues !== undefined ? inValues : readField(source, [...names]);
}

function readField(source: Record<string, unknown>, names: string[]) {
  for (const name of names) {
    if (Object.prototype.hasOwnProperty.call(source, name)) return source[name];
  }
  return undefined;
}

function parseVersion(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Number.isInteger(value) ? value.toFixed(1) : String(value);
  }
  if (typeof value === "string" && value.trim()) return value.trim();
  return null;
}

function parseInternet(value: unknown): "W" | "S" | "U" | null {
  const text = String(value ?? "").trim().toLowerCase();
  if (text === "w" || text === "wifi" || text === "1") return "W";
  if (text === "s" || text === "sim" || text === "2") return "S";
  if (text === "0") return "U";
  return null;
}

function parseMeterType(value: unknown): string | null {
  const code = numericCode(value);
  if (code != null && METER_TYPE_BY_CODE[code]) return METER_TYPE_BY_CODE[code];
  // Mã loại do người dùng cấu hình thêm (trang Thư viện đồng hồ): giữ nguyên chữ số, tên được dịch khi hiển thị.
  // Giới hạn 1–9 vì cột gateway_*.meter_type là CHAR(1).
  if (code != null && Number.isInteger(code) && code >= 1 && code <= 9) return String(code);
  const text = String(value ?? "").trim().toLowerCase();
  if (text === "e" || text === "electric" || text === "electricity" || text === "electricity meter") return "E";
  if (text === "w" || text === "water" || text === "water meter") return "W";
  if (text === "p" || text === "pressure" || text === "pressure meter" || text === "pressure metter") return "P";
  if (text === "f" || text === "flow" || text === "flow meter") return "F";
  return null;
}

function parseReplay(value: unknown) {
  if (typeof value === "boolean") return value;
  if (value === 0 || value === "0") return false;
  if (value === 1 || value === "1") return true;
  const text = String(value ?? "").trim().toLowerCase();
  if (text === "t" || text === "true") return true;
  if (text === "f" || text === "fail" || text === "false") return false;
  return null;
}

function parseError(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
    return Math.trunc(Number(value));
  }
  return null;
}

function parseReadingTime(value: unknown) {
  if (value === 0 || value === "0") return { raw: "0", date: new Date(0), synced: false };
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const date = new Date(value > 1e12 ? value : value * 1000);
    if (Number.isNaN(date.getTime())) return null;
    return { raw: String(Math.trunc(value)), date, synced: true };
  }
  if (typeof value !== "string" || !value.trim()) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return { raw: value.trim(), date, synced: true };
}

function numericCode(value: unknown) {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) return value;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number(value.trim());
  return null;
}

function sanitizeGatewayJson(rawText: string) {
  return rawText.replace(/:\s*-?nan\b/gi, ":null").replace(/:\s*[+-]?infinity\b/gi, ":null");
}

/** Firmware PM2230 gửi `"MT":1"MM":0` — thiếu dấu phẩy, CRC vẫn tính trên chuỗi lỗi đó. */
function repairFirmwareJson(rawText: string) {
  return rawText.replace(/("MT"\s*:\s*-?\d+(?:\.\d+)?)(\s*"MM"\s*:)/g, "$1,$2");
}

function compactMeterValues(values: Record<string, unknown>) {
  const compact: Record<string, number | null> = {};
  for (const [key, value] of Object.entries(values)) {
    if (key === "MID" || key === "meterId") continue;
    // Trường cảnh báo tức thời không phải thông số đo.
    if (ALARM_VALUE_KEYS.has(key)) continue;
    if (value == null) {
      compact[key] = null;
      continue;
    }
    const parsed = finiteNumber(value);
    if (parsed != null) compact[key] = parsed;
  }
  return compact;
}

function idText(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string" && value.trim()) return value.trim();
  return null;
}

function packetNumberValue(value: unknown): PacketNumber | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) return value.trim();
  return null;
}

function asText(value: unknown) {
  if (value == null) return null;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

export function finiteNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function finiteInt(value: unknown) {
  const parsed = finiteNumber(value);
  return parsed == null ? null : Math.trunc(parsed);
}
