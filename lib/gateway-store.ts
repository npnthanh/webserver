import "server-only";
import { alarmCodeName, alarmTimeOr, alarmTimeToStored, alarmTypeName } from "@/lib/alarm-codes";
import { getAlarmCodeConfig } from "@/lib/server-alarm-codes";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { alertDelayOfMeter, alertGapOfMeter, exceededLongEnough } from "@/lib/server-alert-delay";
import { serverCache } from "@/lib/server-cache";
import { emsDb, jsonField, queryRows } from "@/lib/server-db";
import { isPartitioned } from "@/lib/server-gateway-storage";
import {
  hmacSigningPayload,
  readHmacFromBody,
  readHmacFromHeaders,
  verifyGatewayHmac,
} from "@/lib/gateway-hmac";
import { checkMac, getMacSettings, splitMac } from "@/lib/gateway-mac";
import { recordReject } from "@/lib/gateway-rejects";
import {
  DEFAULT_TIME_UPDATE_SECONDS,
  DISPOSITION_LABEL,
  METER_MODEL_BY_CODE,
  buildAck,
  finiteNumber,
  parseGatewayPacket,
  serverTimeNow,
  type NormalizedPacket,
  type PacketNumber,
} from "@/lib/gateway-protocol";
import { slotStoredAt, walkEnergySlots } from "@/lib/energy-slots";
import type { ProjectGatewaySample } from "@/lib/gateway-series";
import { registerToKwh } from "@/lib/meter-parameters";
import { resolveMeterNames } from "@/lib/server-meter-catalog";
import {
  ROLLUP_SECONDS,
  isRollupReady,
  lastEpaedBucketBefore,
  loadRawEpaedTail,
  loadRollupBuckets,
  loadRollupParams,
  rawRetentionCutoffWall,
  resetRollupTails,
  vietnamParts,
} from "@/lib/server-gateway-rollup";
import {
  aggregateNormalized,
  normalizeRegisterStream,
  type MeterSwapEvent,
  type NormalizedEntry,
  type RegisterEntry,
} from "@/lib/meter-continuity";
import { ensureMeterReplacementSchema, recordResetSuspects } from "@/lib/server-meter-replacement";

type ThresholdRow = {
  gateway_id: string;
  meter_model: string;
  meter_id: string;
  parameter_name: string;
  min_value: number | string | null;
  max_value: number | string | null;
};

export type GatewayConsole = {
  serverTime: string;
  gateways: GatewayDeviceView[];
  stats: GatewayStats;
  packets: GatewayPacketView[];
  packetCount: number;
  alarms: GatewayAlarmView[];
  alarmCount: number;
  logs: GatewayLogView[];
  logCount: number;
  thresholds: GatewayThresholdView[];
  parameters: string[];
};

export type GatewayDeviceView = {
  gatewayId: string;
  protocolVersion: string | null;
  internet: string | null;
  temperature: string | null;
  humidity: string | null;
  /** Cường độ tín hiệu (dBm). */
  rssi: string | null;
  packetNumber: string | null;
  meterType: string | null;
  meterModel: string | null;
  /** Tên loại / model dịch từ mã MT/MM theo trang Thư viện đồng hồ (null nếu chưa cấu hình mã). */
  meterTypeName?: string | null;
  meterModelName?: string | null;
  meterId: string | null;
  /**
   * Các đồng hồ gateway đang đọc (bản tin hợp lệ trong 7 ngày gần nhất). Một gateway có thể đọc nhiều
   * đồng hồ xen kẽ (VD điện + nước); meterId/meterModel ở trên chỉ là đồng hồ của bản tin cuối.
   */
  meters?: Array<{
    meterType: string;
    meterModel: string;
    meterId: string;
    meterTypeName: string | null;
    meterModelName: string | null;
    lastAt: string;
  }>;
  lastReadingTime: string | null;
  lastIsReplay: boolean | null;
  lastError: number | null;
  lastValues: Record<string, unknown> | null;
  lastDisposition: string | null;
  lastSeenAt: string | null;
  wifi: string | null;
  passWifi: string | null;
  timeUpdate: number;
  /** true khi gateway đã được cấp secretKey HMAC. */
  hmacEnabled: boolean;
  hmacSecret: string | null;
};

export type GatewayStats = {
  total: number;
  wifi: number;
  sim: number;
  realtime: number;
  replay: number;
  accepted: number;
  ignored: number;
};

export type GatewayPacketView = {
  id: number;
  receivedAt: string;
  disposition: string;
  protocolVersion: string;
  internet: string;
  packetNumber: string;
  gatewayId: string;
  gatewayTemperature: string | null;
  gatewayHumidity: string | null;
  meterType: string;
  meterModel: string;
  meterId: string;
  readingTime: string;
  isReplay: boolean;
  error: number;
  values: Record<string, unknown>;
  dateTimeAlarm: string | null;
  idAlarm: number | null;
  valueAlarm: number | null;
  checksum: string;
  rawText: string;
};

export type GatewayAlarmView = {
  id: number;
  source: "gateway" | "threshold";
  gatewayId: string;
  meterModel: string | null;
  meterId: string | null;
  occurredAt: string | null;
  alarmCode: number | null;
  alarmName: string | null;
  alarmValue: number | null;
  /** Alarm_T (pickup / dropout); null = bản tin kiểu cũ. */
  alarmType: number | null;
  alarmTypeName: string | null;
  parameterName: string | null;
  parameterValue: number | null;
  minValue: number | null;
  maxValue: number | null;
  packetId: number | null;
  createdAt: string;
};

export type GatewayLogView = {
  id: number;
  receivedAt: string;
  level: string;
  reason: string;
  gatewayId: string | null;
  meterModel: string | null;
  meterId: string | null;
  readingTime: string | null;
  packetNumber: string | null;
  rawText: string | null;
};

export type GatewayThresholdView = {
  id: number;
  gatewayId: string;
  meterModel: string;
  meterId: string;
  parameterName: string;
  minValue: number | null;
  maxValue: number | null;
};

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS gateway_devices (
    gateway_id VARCHAR(64) NOT NULL,
    protocol_version VARCHAR(20) NULL,
    internet CHAR(1) NULL,
    gateway_temperature VARCHAR(64) NULL,
    gateway_humidity VARCHAR(64) NULL,
    packet_number VARCHAR(64) NULL,
    meter_type CHAR(1) NULL,
    meter_model VARCHAR(191) NULL,
    meter_id VARCHAR(191) NULL,
    last_reading_time VARCHAR(64) NULL,
    last_is_replay TINYINT(1) NULL,
    last_error INT NULL,
    last_values JSON NULL,
    last_disposition VARCHAR(32) NULL,
    last_seen_at VARCHAR(40) NULL,
    wifi_ssid VARCHAR(191) NULL,
    wifi_password VARCHAR(191) NULL,
    hmac_secret VARCHAR(128) NULL,
    time_update_seconds INT NOT NULL DEFAULT 30,
    gateway_rssi VARCHAR(64) NULL,
    PRIMARY KEY (gateway_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS gateway_reading_keys (
    meter_model VARCHAR(191) NOT NULL,
    meter_id VARCHAR(191) NOT NULL,
    reading_time_raw VARCHAR(64) NOT NULL,
    PRIMARY KEY (meter_model, meter_id, reading_time_raw)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS gateway_packet_signatures (
    crc VARCHAR(16) NOT NULL,
    mac VARCHAR(64) NOT NULL,
    gateway_id VARCHAR(191) NULL,
    seen_at DATETIME NOT NULL,
    PRIMARY KEY (crc, mac),
    KEY idx_gateway_packet_signatures_seen (seen_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS gateway_packets (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    received_at VARCHAR(40) NOT NULL,
    disposition VARCHAR(32) NOT NULL,
    protocol_version VARCHAR(20) NOT NULL,
    internet CHAR(1) NOT NULL,
    packet_number VARCHAR(64) NOT NULL,
    gateway_id VARCHAR(64) NOT NULL,
    gateway_temperature VARCHAR(64) NULL,
    gateway_humidity VARCHAR(64) NULL,
    meter_type CHAR(1) NOT NULL,
    meter_model VARCHAR(191) NOT NULL,
    meter_id VARCHAR(191) NOT NULL,
    reading_time_raw VARCHAR(64) NOT NULL,
    is_replay TINYINT(1) NOT NULL,
    error_code INT NOT NULL,
    values_json JSON NOT NULL,
    date_time_alarm VARCHAR(64) NULL,
    id_alarm INT NULL,
    value_alarm DECIMAL(20,6) NULL,
    checksum VARCHAR(64) NOT NULL,
    raw_text MEDIUMTEXT NOT NULL,
    PRIMARY KEY (id),
    KEY idx_gateway_packets_received (received_at),
    KEY idx_gateway_packets_gateway (gateway_id, received_at),
    KEY idx_gateway_packets_identity (meter_model, meter_id, reading_time_raw)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS gateway_logs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    received_at VARCHAR(40) NOT NULL,
    level VARCHAR(20) NOT NULL,
    reason VARCHAR(500) NOT NULL,
    gateway_id VARCHAR(64) NULL,
    meter_model VARCHAR(191) NULL,
    meter_id VARCHAR(191) NULL,
    reading_time_raw VARCHAR(64) NULL,
    packet_number VARCHAR(64) NULL,
    raw_text MEDIUMTEXT NULL,
    PRIMARY KEY (id),
    KEY idx_gateway_logs_received (received_at),
    KEY idx_gateway_logs_gateway (gateway_id, received_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS gateway_alarms (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    source VARCHAR(20) NOT NULL,
    gateway_id VARCHAR(64) NOT NULL,
    meter_model VARCHAR(191) NULL,
    meter_id VARCHAR(191) NULL,
    occurred_at VARCHAR(64) NULL,
    alarm_code INT NULL,
    alarm_name VARCHAR(120) NULL,
    alarm_value DECIMAL(20,6) NULL,
    parameter_name VARCHAR(120) NULL,
    parameter_value DECIMAL(20,6) NULL,
    min_value DECIMAL(20,6) NULL,
    max_value DECIMAL(20,6) NULL,
    packet_id BIGINT UNSIGNED NULL,
    created_at VARCHAR(40) NOT NULL,
    last_at VARCHAR(64) NULL,
    PRIMARY KEY (id),
    KEY idx_gateway_alarms_created (created_at),
    KEY idx_gateway_alarms_gateway (gateway_id, created_at),
    KEY idx_gateway_alarms_source (source, created_at),
    KEY idx_gateway_alarms_meter (meter_id, parameter_name, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS gateway_thresholds (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    gateway_id VARCHAR(64) NOT NULL DEFAULT '',
    meter_model VARCHAR(191) NOT NULL DEFAULT '',
    meter_id VARCHAR(191) NOT NULL DEFAULT '',
    parameter_name VARCHAR(120) NOT NULL,
    min_value DECIMAL(20,6) NULL,
    max_value DECIMAL(20,6) NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_gateway_threshold (gateway_id, meter_model, meter_id, parameter_name)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS gateway_samples (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    gateway_id INT UNSIGNED NOT NULL,
    meter_type TINYINT UNSIGNED NOT NULL,
    meter_model SMALLINT UNSIGNED NOT NULL,
    meter_id BIGINT UNSIGNED NOT NULL,
    packet_number INT UNSIGNED NOT NULL,
    received_at DATETIME(3) NOT NULL,
    sampled_unix INT UNSIGNED NULL,
    is_replay TINYINT(1) NOT NULL,
    error_code SMALLINT NOT NULL,
    crc_ok TINYINT(1) NOT NULL,
    values_json JSON NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_gateway_sample_time (gateway_id, meter_id, received_at, packet_number),
    KEY idx_gateway_sample_meter (meter_model, meter_id, received_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS gateway_meter_latest (
    meter_model SMALLINT UNSIGNED NOT NULL,
    meter_id BIGINT UNSIGNED NOT NULL,
    gateway_id INT UNSIGNED NOT NULL,
    meter_type TINYINT UNSIGNED NOT NULL,
    packet_number INT UNSIGNED NOT NULL,
    received_at DATETIME(3) NOT NULL,
    sampled_unix INT UNSIGNED NULL,
    error_code SMALLINT NOT NULL,
    values_json JSON NOT NULL,
    PRIMARY KEY (meter_model, meter_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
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
];

let schemaReady: Promise<void> | null = null;
/**
 * Gateway nào đang gửi TRỰC TIẾP về server này (theo gatewayId) và lúc nào.
 * Chỉ bỏ qua đồng bộ upstream cho đúng các gateway đó; các gateway còn gửi về server upstream
 * vẫn được đồng bộ bình thường (trước đây một gateway gửi trực tiếp làm dừng đồng bộ của tất cả).
 */
const directIngestAtByGateway = new Map<string, number>();
const DIRECT_INGEST_WINDOW_MS = 60_000;

function isDirectGateway(gatewayId: unknown) {
  const at = directIngestAtByGateway.get(String(gatewayId ?? ""));
  return at != null && Date.now() - at < DIRECT_INGEST_WINDOW_MS;
}
let lastUpstreamSyncAt = 0;
let upstreamSyncInFlight: Promise<void> | null = null;
let upstreamBackfillDone = false;
let upstreamBackfillInFlight: Promise<void> | null = null;
let cachedUpstreamConsole: Partial<GatewayConsole> | null = null;

const syncedUpstreamDays = new Map<string, number>();
const syncedEmptyBuckets = new Set<number>();
const daySyncInFlight = new Map<string, Promise<void>>();

const QUERY_PREFIX = "gw:";
/** Đổi khi số đo cũ bị sửa hàng loạt (đồng bộ upstream): kết quả đệm trước đó coi như hết hạn. */
let queryEpoch = 0;

function getCachedQuery<T>(key: string): T | null {
  return serverCache.get<T>(`${QUERY_PREFIX}${queryEpoch}:${key}`);
}

function setCachedQuery<T>(key: string, data: T, ttlMs = 6000): T {
  return serverCache.set(`${QUERY_PREFIX}${queryEpoch}:${key}`, data, ttlMs);
}

/** Máy chủ khác để kéo số liệu gateway về (GATEWAY_UPSTREAM_URL). Không đặt = không kéo từ đâu cả. */
function upstreamBaseUrl() {
  const raw = (process.env.GATEWAY_UPSTREAM_URL ?? "").trim();
  if (!raw || raw.toLowerCase() === "none" || raw.toLowerCase() === "off") return "";
  return raw.replace(/\/+$/, "");
}

/** Server này có đang kéo số liệu từ một server khác không. */
export function hasUpstream() {
  return upstreamBaseUrl() !== "";
}

/** Mã đồng bộ giữa hai server (GATEWAY_SYNC_TOKEN đặt giống nhau ở cả hai); chưa đặt thì gọi như trước. */
function upstreamHeaders(): Record<string, string> {
  const token = process.env.GATEWAY_SYNC_TOKEN?.trim();
  return token ? { "x-ems-sync-token": token } : {};
}

export function ensureGatewaySchema() {
  schemaReady ??= createSchema().catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

async function createSchema() {
  for (const statement of STATEMENTS) {
    await emsDb.query(statement);
  }
  await emsDb.query(
    "ALTER TABLE gateway_devices ADD COLUMN hmac_secret VARCHAR(128) NULL",
  ).catch(() => undefined);
  await emsDb.query("ALTER TABLE gateway_devices ADD COLUMN gateway_rssi VARCHAR(64) NULL").catch(() => undefined);
  // Cảnh báo tức thời mới (Alarm_T / Alarm_C / Alarm_V / Alarm_D): loại pickup / dropout + khoá chống ghi trùng
  // (firmware gửi lại cùng một cảnh báo trong nhiều bản tin liên tiếp).
  await emsDb.query("ALTER TABLE gateway_alarms ADD COLUMN alarm_type INT NULL").catch(() => undefined);
  await emsDb.query("ALTER TABLE gateway_alarms ADD COLUMN alarm_key VARCHAR(191) NULL").catch(() => undefined);
  await emsDb.query("ALTER TABLE gateway_alarms ADD UNIQUE KEY uq_gateway_alarm_key (alarm_key)").catch(() => undefined);
  // Một lần vượt ngưỡng = một dòng: occurred_at là lúc bắt đầu, last_at là lần đo vượt gần nhất (trống = mới một lần đo).
  await emsDb.query("ALTER TABLE gateway_alarms ADD COLUMN last_at VARCHAR(64) NULL").catch(() => undefined);
  await emsDb.query(
    "ALTER TABLE gateway_alarms ADD KEY idx_gateway_alarms_meter (meter_id, parameter_name, id)",
  ).catch(() => undefined);
  // Bảng đã chia theo ngày dùng khoá chính (đồng hồ, giờ, PN, gateway) để chống trùng, không cần khoá này.
  if (!(await isPartitioned("gateway_samples"))) {
    await emsDb.query(
      "ALTER TABLE gateway_samples ADD UNIQUE KEY uq_gateway_sample_time (gateway_id, meter_id, received_at, packet_number)",
    ).catch(() => undefined);
    await emsDb.query(
      "ALTER TABLE gateway_samples DROP INDEX uq_gateway_sample",
    ).catch(() => undefined);
  }
  // Chuyển dữ liệu cũ (gateway_packets → gateway_samples) và dọn số liệu thử cũ: CHỈ chạy một lần.
  // Trước đây chạy lại mỗi lần tiến trình khởi động (Passenger khởi động lại thường xuyên) và chép mọi bản tin
  // trong nhật ký với giờ server NHẬN, trong khi mẫu gửi thẳng lưu theo giờ đo của gateway → mỗi bản tin thành
  // hai mẫu lệch vài giây (đồ thị lặp giá trị, chỉ số lùi). Phần bản sao đã lưu được dedupeSampleCopies dọn.
  const legacyCopy = await queryRows<RowDataPacket>(
    "SELECT version FROM schema_migrations WHERE version = '2026-10-04-gateway-samples' LIMIT 1",
  ).catch(() => null);
  if (legacyCopy && legacyCopy.length === 0) {
    await emsDb.query(
      `INSERT IGNORE INTO gateway_samples (
         gateway_id, meter_type, meter_model, meter_id, packet_number, received_at,
         sampled_unix, is_replay, error_code, crc_ok, values_json
       )
       SELECT CAST(gateway_id AS UNSIGNED),
              1,
              0,
              CAST(meter_id AS UNSIGNED),
              CAST(packet_number AS UNSIGNED),
              STR_TO_DATE(SUBSTRING(REPLACE(REPLACE(received_at, 'T', ' '), 'Z', ''), 1, 23), '%Y-%m-%d %H:%i:%s.%f'),
              CASE WHEN reading_time_raw REGEXP '^[0-9]+$' AND CAST(reading_time_raw AS UNSIGNED) > 0
                   THEN CAST(reading_time_raw AS UNSIGNED)
                   ELSE NULL END,
              is_replay,
              error_code,
              1,
              values_json
         FROM gateway_packets
        WHERE disposition = 'accepted'
          AND gateway_id REGEXP '^[0-9]+$'
          AND meter_id REGEXP '^[0-9]+$'
          AND packet_number REGEXP '^[0-9]+$'`,
    ).catch(() => undefined);
    await emsDb.query(
      `DELETE FROM gateway_samples
        WHERE meter_id = 250384934
          AND received_at < '2026-11-19 00:00:00'
          AND JSON_EXTRACT(values_json, '$.EPaed') IS NOT NULL
          AND CAST(JSON_UNQUOTE(JSON_EXTRACT(values_json, '$.EPaed')) AS DECIMAL(18,6)) < 500`,
    ).catch(() => undefined);
  }
  await emsDb.query(
    "INSERT IGNORE INTO schema_migrations (version) VALUES ('2026-09-23-gateway-server-1')",
  ).catch(() => undefined);
  await emsDb.query(
    "INSERT IGNORE INTO schema_migrations (version) VALUES ('2026-10-04-gateway-samples')",
  ).catch(() => undefined);
  await emsDb.query(
    "INSERT IGNORE INTO schema_migrations (version) VALUES ('2026-10-17-gateway-hmac')",
  ).catch(() => undefined);

  // Một lần: dọn "giá trị mới nhất" bị ghép sai khi đồng bộ upstream (serial của bản tin bị từ chối + giá trị
  // của bản tin hợp lệ trước đó, VD đồng hồ nước 26250444 mang số điện). Dòng hợp lệ luôn có mẫu cùng model + serial.
  const latestFix = await queryRows<RowDataPacket>(
    "SELECT version FROM schema_migrations WHERE version = '2026-11-27-meter-latest-mismatch' LIMIT 1",
  ).catch(() => null);
  if (latestFix && latestFix.length === 0) {
    await emsDb.query(
      `DELETE l FROM gateway_meter_latest l
        WHERE NOT EXISTS (
          SELECT 1 FROM gateway_samples s
           WHERE s.meter_model = l.meter_model AND s.meter_id = l.meter_id
           LIMIT 1
        )`,
    ).catch(() => undefined);
    await emsDb.query(
      "INSERT IGNORE INTO schema_migrations (version) VALUES ('2026-11-27-meter-latest-mismatch')",
    ).catch(() => undefined);
  }

  // Một lần: ngưỡng do trang Cảnh báo của dự án lưu trước đây là ngưỡng "mọi đồng hồ" (gateway / model / serial
  // để trống) nên ngưỡng của dự án này kiểm cả đồng hồ dự án khác. Chép thành ngưỡng riêng cho từng đồng hồ của
  // đúng dự án (theo cấu hình cảnh báo đã lưu), rồi xoá ngưỡng chung.
  const scoped = await queryRows<RowDataPacket>(
    "SELECT version FROM schema_migrations WHERE version = '2026-12-09-project-thresholds' LIMIT 1",
  ).catch(() => null);
  if (scoped && scoped.length === 0) {
    try {
      const projects = await queryRows<RowDataPacket>("SELECT project_id, payload FROM project_settings");
      for (const row of projects) {
        const payload = jsonField<Record<string, unknown>>(row.payload, {});
        const rules = projectThresholdRules(payload.alertConfig);
        if (!rules.length) continue;
        const meterIds = await projectMeterIds(String(row.project_id));
        for (const meterId of meterIds) {
          for (const rule of rules) {
            await emsDb.execute(
              `INSERT IGNORE INTO gateway_thresholds (gateway_id, meter_model, meter_id, parameter_name, min_value, max_value)
               VALUES ('', '', ?, ?, ?, ?)`,
              [meterId, rule.parameterName, rule.minValue, rule.maxValue],
            );
          }
        }
      }
      await emsDb.query("DELETE FROM gateway_thresholds WHERE gateway_id = '' AND meter_model = '' AND meter_id = ''");
      await emsDb.query("INSERT IGNORE INTO schema_migrations (version) VALUES ('2026-12-09-project-thresholds')");
    } catch (error) {
      console.error("[gateway] chuyển ngưỡng cảnh báo về từng dự án thất bại", error);
    }
  }

  // Một lần: điểm đo đang gắn một đồng hồ mà đồng hồ đó trước đây đã gắn ở điểm đo khác và đã được gỡ ra
  // (có mốc gỡ trong meter_point_history) thì chỉ nhận dữ liệu từ mốc gỡ đó; xoá cảnh báo cũ trước mốc.
  const attachFix = await queryRows<RowDataPacket>(
    "SELECT version FROM schema_migrations WHERE version = '2026-12-09-meter-attach' LIMIT 1",
  ).catch(() => null);
  if (attachFix && attachFix.length === 0) {
    try {
      const points = await queryRows<RowDataPacket>(
        `SELECT mp.project_id AS projectId, mp.id, d.category,
                COALESCE(NULLIF(TRIM(mp.serial_number), ''), d.serial_number) AS serial
           FROM meter_points mp
           LEFT JOIN devices d ON d.id = mp.device_id`,
      );
      for (const point of points) {
        const serial = String(point.serial ?? "").trim().replace(/^SN:\s*/i, "");
        if (!serial) continue;
        const own = await queryRows<RowDataPacket>(
          "SELECT 1 AS ok FROM meter_point_history WHERE project_id = ? AND meter_point_id = ? LIMIT 1",
          [point.projectId, point.id],
        );
        if (own.length) continue;
        const [prior] = await queryRows<RowDataPacket>(
          `SELECT DATE_FORMAT(MAX(valid_to), '%Y-%m-%d %H:%i:%s') AS leftAt
             FROM meter_point_history
            WHERE serial_number = ? AND valid_to IS NOT NULL
              AND NOT (project_id = ? AND meter_point_id = ?)`,
          [serial, point.projectId, point.id],
        );
        const leftAt = prior?.leftAt ? String(prior.leftAt) : "";
        if (!leftAt) continue;
        await emsDb.execute(
          `INSERT INTO meter_point_history (project_id, meter_point_id, category, serial_number, valid_from, valid_to)
           VALUES (?, ?, ?, ?, ?, NULL)`,
          [point.projectId, point.id, String(point.category ?? "").trim() || "PM2230", serial, leftAt],
        );
        await emsDb
          .execute("DELETE FROM alert_events WHERE project_id = ? AND meter_point_id = ? AND occurred_at < ?", [
            point.projectId,
            point.id,
            leftAt,
          ])
          .catch(() => undefined);
      }
      await emsDb.query("INSERT IGNORE INTO schema_migrations (version) VALUES ('2026-12-09-meter-attach')");
    } catch (error) {
      console.error("[gateway] đặt mốc gắn đồng hồ cho điểm đo thất bại", error);
    }
  }
}

/** Ngưỡng Min / Max số trong cấu hình cảnh báo tức thời của dự án (project_settings.alertConfig). */
function projectThresholdRules(alertConfig: unknown) {
  const config = alertConfig && typeof alertConfig === "object" ? (alertConfig as Record<string, unknown>) : {};
  const byCategory =
    config.alarmsByCategory && typeof config.alarmsByCategory === "object"
      ? (config.alarmsByCategory as Record<string, unknown>)
      : {};
  const toNumber = (value: unknown) => {
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value !== "string" || !value.trim()) return null;
    const n = Number(value.trim().replace(",", "."));
    return Number.isFinite(n) ? n : null;
  };
  const rules = new Map<string, { parameterName: string; minValue: number | null; maxValue: number | null }>();
  for (const list of Object.values(byCategory)) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const alarm = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
      const key = typeof alarm.parameterKey === "string" ? alarm.parameterKey.trim() : "";
      if (!key || key.startsWith("IDAlarm:") || rules.has(key)) continue;
      const minValue = toNumber(alarm.minValue);
      const maxValue = toNumber(alarm.threshold);
      if (minValue == null && maxValue == null) continue;
      rules.set(key, { parameterName: key, minValue, maxValue });
    }
  }
  return [...rules.values()];
}

/** Serial (meter_id gateway gửi) của các điểm đo thuộc dự án: serial điểm đo, không có thì serial thiết bị. */
async function projectMeterIds(projectId: string) {
  const rows = await queryRows<RowDataPacket>(
    `SELECT mp.serial_number AS pointSerial, d.serial_number AS deviceSerial
       FROM meter_points mp
       LEFT JOIN devices d ON d.id = mp.device_id
      WHERE mp.project_id = ?`,
    [projectId],
  );
  const ids = new Set<string>();
  for (const row of rows) {
    const id = serialToMeterId(String(row.pointSerial || row.deviceSerial || ""));
    if (id) ids.add(id);
  }
  return [...ids];
}

/** Sai toàn vẹn (CRC / chữ ký): nội dung không tin được. */
const INTEGRITY_FAILURES = new Set([
  "checksum",
  "hmac_invalid",
  "mac_invalid",
  "mac_missing",
  "pn_repeat",
  "crc_mac_repeat",
]);

/**
 * Dấu vân tay CRC + MAC của bản tin (chỉ khi bản tin có MAC): MAC ký trên toàn bộ nội dung nên cặp CRC + MAC
 * trùng nghĩa là gửi lại đúng một bản tin đã nhận. Không có MAC thì không lọc (CRC 16 bit dễ trùng ngẫu nhiên).
 */
function packetSignature(rawText: string, checksum: string) {
  const mac = splitMac(rawText)?.mac.replace(/^0x/i, "").trim().toLowerCase();
  const crc = checksum.replace(/^0x/i, "").trim().toUpperCase();
  if (!mac || !crc) return null;
  return { crc: crc.slice(0, 16), mac: mac.slice(0, 64) };
}

async function signatureSeen(signature: { crc: string; mac: string }) {
  const rows = await queryRows<RowDataPacket>(
    "SELECT 1 AS ok FROM gateway_packet_signatures WHERE crc = ? AND mac = ? LIMIT 1",
    [signature.crc, signature.mac],
  ).catch(() => [] as RowDataPacket[]);
  return rows.length > 0;
}

const CRC_MAC_REPEAT_REASON = "CRC và MAC trùng một bản tin đã nhận trước đó (gửi lặp dữ liệu cũ).";

export async function ingestGateway(rawInput: string, headers?: Headers) {
  // Xuống dòng / khoảng trắng cuối là của đường truyền, không thuộc JSON firmware tính CRC / MAC.
  const rawText = rawInput.trim();
  await ensureGatewaySchema();
  const receivedAt = new Date().toISOString();
  const parsed = parseGatewayPacket(rawText);
  const config = await loadConfig(parsed.gatewayId);

  if (!parsed.packet) {
    // Sai định dạng: vào vùng bản tin lỗi (giới hạn dung lượng), không ghi nhật ký chung.
    await recordReject({
      disposition: "format",
      reason: parsed.reason,
      gatewayId: parsed.gatewayId || null,
      packetNumber: parsed.packetNumber === "" ? null : String(parsed.packetNumber),
      rawText,
      headers,
    });
    return buildAck({
      server: 3,
      packetNumber: parsed.packetNumber,
      gatewayId: parsed.gatewayId,
      serverTime: serverTimeNow(),
      timeUpdate: String(config.timeUpdate),
      wifi: config.wifi,
      passWifi: config.passWifi,
      shortKeys: parsed.shortKeys,
    });
  }

  const packet = parsed.packet;
  let server: 1 | 2 | 4 = parsed.ok ? 1 : 2;
  let disposition = parsed.ok ? "accepted" : "checksum";
  const notes: Array<{ level: string; reason: string }> = [];

  // HMAC chống giả mạo: chỉ bắt buộc khi gateway đã được cấp secretKey.
  if (config.hmacSecret) {
    const provided =
      packet.hmac ||
      readHmacFromBody((parsed.raw as Record<string, unknown>) ?? {}) ||
      readHmacFromHeaders(headers);
    const payload = hmacSigningPayload(rawText);
    const ok = verifyGatewayHmac(config.hmacSecret, payload, provided);
    if (!ok) {
      disposition = "hmac_invalid";
      server = 2;
      notes.push({
        level: "log",
        reason: provided
          ? "HMAC không khớp: dữ liệu có thể bị sửa hoặc secretKey sai."
          : "Thiếu chữ ký HMAC trong body (HMAC) hoặc header X-Gateway-HMAC.",
      });
    }
  }

  // MAC (khoá mạng chung, firmware PV1.0 mới): chỉ bản tin hợp lệ mới được lưu số liệu.
  if (disposition === "accepted") {
    const mac = checkMac(rawText, await getMacSettings());
    if (!mac.ok) {
      disposition = mac.disposition;
      server = 2;
      notes.push({ level: "log", reason: mac.reason });
    }
  }

  // CRC + MAC trùng một bản tin đã nhận (kể cả bản tin cũ từ lâu): gửi lặp, không lưu số liệu lần nữa.
  // Bản tin có giờ đo hợp lệ đã được chặn bằng giờ đo (readingTimeTaken bên dưới) nên không cần lưu dấu riêng;
  // chỉ bản tin không có giờ đo mới cần (nếu lưu dấu mọi bản tin, bảng này lớn gần bằng bảng số đo).
  const needsSignature = disposition === "accepted" && !(storesByReadingTime(packet) && compactSample(packet));
  const signature = disposition === "accepted" ? packetSignature(rawText, packet.checksum) : null;
  const samePn = config.packetNumber !== null && config.packetNumber === String(packet.packetNumber);
  if (signature && (needsSignature || samePn) && (await signatureSeen(signature))) {
    disposition = "crc_mac_repeat";
    server = 4;
    notes.push({ level: "log", reason: CRC_MAC_REPEAT_REASON });
  }

  // PN (số thứ tự bản tin) phải khác bản tin liền trước của cùng gateway: trùng = gửi lặp / phát lại, coi như lỗi.
  if (disposition === "accepted" && samePn) {
    if ((await readingTimeTaken(packet, signature !== null)) === "same-packet") {
      disposition = "crc_mac_repeat";
      server = 4;
      notes.push({ level: "log", reason: CRC_MAC_REPEAT_REASON });
    } else {
      disposition = "pn_repeat";
      server = 2;
      notes.push({
        level: "log",
        reason: `PN=${packet.packetNumber} trùng bản tin liền trước của gateway ${packet.gatewayId}.`,
      });
    }
  }

  // Sai CRC / HMAC / MAC: không tin được nội dung (có thể là bản tin giả), nên không đụng tới dữ liệu thật
  // (danh sách gateway, nhật ký, số liệu): chỉ ghi vào vùng bản tin lỗi rồi trả ACK.
  if (INTEGRITY_FAILURES.has(disposition)) {
    await recordReject({
      disposition,
      reason: notes.map((note) => note.reason).join(" ") || parsed.reason || DISPOSITION_LABEL[disposition] || disposition,
      gatewayId: packet.gatewayId,
      meterModel: packet.meterModel,
      meterId: packet.meterId,
      packetNumber: String(packet.packetNumber),
      rawText,
      headers,
    });
    return buildAck({
      server,
      packetNumber: packet.packetNumber,
      gatewayId: packet.gatewayId,
      serverTime: serverTimeNow(),
      timeUpdate: String(config.timeUpdate),
      wifi: config.wifi,
      passWifi: config.passWifi,
      shortKeys: packet.shortKeys,
    });
  }
  directIngestAtByGateway.set(String(packet.gatewayId), Date.now());

  if (disposition === "accepted") {
    if (packet.isReplay) {
      // RE=1: Bản tin truyền bù sau khi mất mạng. Kiểm tra Error, readingTime và lưu theo đúng mốc giờ đo TIM.
      if (packet.error !== 0) {
        disposition = "gateway_error";
        server = 4;
        notes.push({
          level: "log",
          reason: `Bỏ qua RE=1: Error=${packet.error} khác 0.`,
        });
      } else if (!packet.timeSynced) {
        disposition = "replay_time";
        server = 4;
        notes.push({
          level: "log",
          reason: "Bỏ qua RE=1: readingTime (TIM) bằng 0 hoặc chưa đồng bộ giờ.",
        });
      } else if (packet.readingDate.getTime() > Date.now() + 20_000) {
        disposition = "clock_replay";
        server = 4;
        notes.push({
          level: "log",
          reason: "Bỏ qua RE=1: readingTime vượt quá giờ server hơn 20 giây.",
        });
      } else {
        const duplicate = await readingTimeTaken(packet, signature !== null);
        if (duplicate === "same-packet") {
          disposition = "crc_mac_repeat";
          server = 4;
          notes.push({ level: "log", reason: CRC_MAC_REPEAT_REASON });
        } else if (duplicate) {
          disposition = "duplicate";
          server = 4;
          notes.push({
            level: "log",
            reason: "Bỏ qua RE=1 trùng lặp: đã tồn tại cùng meterModel, meterId và readingTime.",
          });
        } else {
          // Chấp nhận lưu bù dữ liệu mất mạng (RE=1), phản hồi ACK để gateway xóa khỏi bộ nhớ đệm
          disposition = "accepted";
          server = 1;
          notes.push({
            level: "info",
            reason: `Đã lưu bù bản tin mất mạng (RE=1) tại mốc TIM=${packet.readingTime}.`,
          });
        }
      }
    } else if (packet.timeSynced) {
      // RE=0: checksum đúng là lưu, kể cả readingTime=0. Chỉ chặn trùng mốc giờ đã lưu.
      const duplicate = await readingTimeTaken(packet, signature !== null);
      if (duplicate === "same-packet") {
        disposition = "crc_mac_repeat";
        server = 4;
        notes.push({ level: "log", reason: CRC_MAC_REPEAT_REASON });
      } else if (duplicate) {
        disposition = "duplicate";
        server = 4;
        notes.push({
          level: "log",
          reason: "Sai readingTime: đã tồn tại cùng meterModel, meterId và readingTime.",
        });
      }
    }
  }

  let registered = await meterIsRegistered(packet);
  if (!registered) {
    notes.push({
      level: "log",
      reason: `Bỏ qua: chưa có đồng hồ category "${packet.meterModel}" và serial "${packet.meterId}".`,
    });
    if (disposition === "accepted") {
      disposition = "unknown_meter";
      server = 4;
    }
  }
  const hold = registered ? (await serialHolds()).get(bareSerial(packet.meterId)) : undefined;
  if (hold === "paused") {
    // Dự án "Tạm dừng": vẫn trả ACK cho gateway nhưng không ghi số liệu.
    registered = false;
    notes.push({ level: "log", reason: `Bỏ qua: đồng hồ serial "${packet.meterId}" thuộc dự án đang tạm dừng.` });
    if (disposition === "accepted") {
      disposition = "project_paused";
      server = 4;
    }
  }

  // Đọc sẵn trước khi giữ kết nối: trong giao dịch mà xin thêm kết nối thì nhiều bản tin cùng lúc sẽ chờ nhau mãi.
  const alarmRules =
    registered && disposition === "accepted" && hold !== "maintenance"
      ? await loadAlarmRules(packet, storesByReadingTime(packet) ? packet.readingDate.toISOString() : receivedAt)
      : null;

  const connection = await emsDb.getConnection();
  try {
    await connection.beginTransaction();
    // Ghi dấu CRC + MAC cùng giao dịch (lỗi giữa chừng thì gỡ theo, gateway gửi lại vẫn được nhận).
    // Hai bản tin giống hệt tới cùng lúc: khoá chính chặn bản thứ hai.
    if (signature && (needsSignature || !registered)) {
      try {
        await connection.execute(
          "INSERT INTO gateway_packet_signatures (crc, mac, gateway_id, seen_at) VALUES (?, ?, ?, UTC_TIMESTAMP())",
          [signature.crc, signature.mac, String(packet.gatewayId)],
        );
      } catch (error) {
        if (!isDuplicate(error)) throw error;
        disposition = "crc_mac_repeat";
        server = 4;
        notes.push({ level: "log", reason: CRC_MAC_REPEAT_REASON });
      }
    }
    const sample = compactSample(packet);
    if (disposition === "accepted" && !sample && packet.timeSynced) {
      try {
        await connection.execute(
          `INSERT INTO gateway_reading_keys (meter_model, meter_id, reading_time_raw) VALUES (?, ?, ?)`,
          [packet.meterModel, packet.meterId, packet.readingTime],
        );
      } catch (error) {
        if (!isDuplicate(error)) throw error;
        disposition = "duplicate";
        server = 4;
        notes.push({
          level: "log",
          reason: "Sai readingTime: đã tồn tại cùng meterModel, meterId và readingTime.",
        });
      }
    }

    let packetId = 0;
    if (registered && sample && disposition === "accepted") {
      const effectiveIso = storesByReadingTime(packet) ? packet.readingDate.toISOString() : receivedAt;
      const receivedSql = effectiveIso.slice(0, 23).replace("T", " ").replace("Z", "");
      const valuesJson = JSON.stringify(packet.values);
      const crcOk = parsed.ok ? 1 : 0;
      const [stored] = await connection.execute<ResultSetHeader>(
        `INSERT INTO gateway_samples (
          gateway_id, meter_type, meter_model, meter_id, packet_number, received_at,
          sampled_unix, is_replay, error_code, crc_ok, values_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          sample.gatewayId,
          sample.meterType,
          sample.meterModel,
          sample.meterId,
          sample.packetNumber,
          receivedSql,
          packet.timeSynced ? Math.trunc(packet.readingDate.getTime() / 1000) : null,
          packet.isReplay ? 1 : 0,
          packet.error,
          crcOk,
          valuesJson,
        ],
      ).catch((error) => {
        // Hai bản tin giống hệt tới cùng lúc: khoá của bảng chặn bản thứ hai.
        if (!isDuplicate(error)) throw error;
        return [null];
      });
      if (!stored) {
        disposition = signature ? "crc_mac_repeat" : "duplicate";
        server = 4;
        notes.push({
          level: "log",
          reason: signature ? CRC_MAC_REPEAT_REASON : "Trùng lặp: đã tồn tại cùng meterModel, meterId và readingTime.",
        });
      }
      if (stored) await connection.execute(
        `INSERT INTO gateway_meter_latest (
          meter_model, meter_id, gateway_id, meter_type, packet_number, received_at,
          sampled_unix, error_code, values_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          gateway_id = IF(VALUES(received_at) >= received_at, VALUES(gateway_id), gateway_id),
          meter_type = IF(VALUES(received_at) >= received_at, VALUES(meter_type), meter_type),
          packet_number = IF(VALUES(received_at) >= received_at, VALUES(packet_number), packet_number),
          sampled_unix = IF(VALUES(received_at) >= received_at, VALUES(sampled_unix), sampled_unix),
          error_code = IF(VALUES(received_at) >= received_at, VALUES(error_code), error_code),
          values_json = IF(VALUES(received_at) >= received_at, VALUES(values_json), values_json),
          received_at = IF(VALUES(received_at) >= received_at, VALUES(received_at), received_at)`,
        [
          sample.meterModel,
          sample.meterId,
          sample.gatewayId,
          sample.meterType,
          sample.packetNumber,
          receivedSql,
          packet.timeSynced ? Math.trunc(packet.readingDate.getTime() / 1000) : null,
          packet.error,
          valuesJson,
        ],
      );
    }
    // gateway_packets chỉ giữ bản tin hợp lệ đã lưu số liệu; bản tin bị bỏ qua nằm ở vùng bản tin lỗi.
    if (registered && disposition === "accepted") {
    const [inserted] = await connection.execute<ResultSetHeader>(
      `INSERT INTO gateway_packets (
        received_at, disposition, protocol_version, internet, packet_number, gateway_id,
        gateway_temperature, gateway_humidity, meter_type, meter_model, meter_id,
        reading_time_raw, is_replay, error_code, values_json, date_time_alarm,
        id_alarm, value_alarm, checksum, raw_text
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        receivedAt,
        disposition,
        packet.protocolVersion,
        packet.internet,
        String(packet.packetNumber),
        packet.gatewayId,
        packet.gatewayTemperature,
        packet.gatewayHumidity,
        packet.meterType,
        packet.meterModel,
        packet.meterId,
        packet.readingTime,
        packet.isReplay ? 1 : 0,
        packet.error,
        // Số liệu đã nằm trong raw_text (mapPacket đọc lại từ đó), không chép thêm lần nữa.
        "{}",
        packet.dateTimeAlarm,
        packet.idAlarm,
        packet.valueAlarm,
        packet.checksum,
        rawText,
      ],
    );
    packetId = Number(inserted.insertId);
    }

    // Dự án "Bảo trì": vẫn ghi số liệu nhưng không ghi cảnh báo của thiết bị.
    if (alarmRules && disposition === "accepted") {
      await insertAcceptedAlarms(connection, packet, packetId, receivedAt, alarmRules);
    }

    await connection.execute(
      `INSERT INTO gateway_devices (
        gateway_id, protocol_version, internet, gateway_temperature, gateway_humidity,
        packet_number, meter_type, meter_model, meter_id, last_reading_time, last_is_replay,
        last_error, last_values, last_disposition, last_seen_at, time_update_seconds, gateway_rssi
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        protocol_version = VALUES(protocol_version),
        internet = VALUES(internet),
        gateway_temperature = VALUES(gateway_temperature),
        gateway_humidity = VALUES(gateway_humidity),
        gateway_rssi = VALUES(gateway_rssi),
        packet_number = VALUES(packet_number),
        meter_type = VALUES(meter_type),
        meter_model = VALUES(meter_model),
        meter_id = VALUES(meter_id),
        last_reading_time = IF(VALUES(last_disposition) = 'accepted', VALUES(last_reading_time), last_reading_time),
        last_is_replay = IF(VALUES(last_disposition) = 'accepted', VALUES(last_is_replay), last_is_replay),
        last_error = VALUES(last_error),
        last_values = IF(VALUES(last_disposition) = 'accepted', VALUES(last_values), last_values),
        last_disposition = VALUES(last_disposition),
        last_seen_at = VALUES(last_seen_at)`,
      [
        packet.gatewayId,
        packet.protocolVersion,
        packet.internet,
        packet.gatewayTemperature,
        packet.gatewayHumidity,
        String(packet.packetNumber),
        packet.meterType,
        packet.meterModel,
        packet.meterId,
        disposition === "accepted" ? packet.readingTime : null,
        disposition === "accepted" ? (packet.isReplay ? 1 : 0) : null,
        packet.error,
        disposition === "accepted" ? JSON.stringify(packet.values) : null,
        disposition,
        receivedAt,
        DEFAULT_TIME_UPDATE_SECONDS,
        packet.gatewayRssi == null ? null : String(packet.gatewayRssi),
      ],
    );

    for (const note of disposition === "accepted" ? notes : []) {
      await connection.execute(
        `INSERT INTO gateway_logs (
          received_at, level, reason, gateway_id, meter_model, meter_id, reading_time_raw, packet_number, raw_text
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          receivedAt,
          note.level,
          note.reason,
          packet.gatewayId,
          packet.meterModel,
          packet.meterId,
          packet.readingTime,
          String(packet.packetNumber),
          rawText,
        ],
      );
    }

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  if (alarmRules && disposition === "accepted") await extendOpenAlarms(alarmRules);

  if (disposition !== "accepted") {
    await recordReject({
      disposition,
      reason: notes.map((note) => note.reason).join(" ") || DISPOSITION_LABEL[disposition] || disposition,
      gatewayId: packet.gatewayId,
      meterModel: packet.meterModel,
      meterId: packet.meterId,
      packetNumber: String(packet.packetNumber),
      rawText,
      headers,
    });
  }

  return buildAck({
    server,
    packetNumber: packet.packetNumber,
    gatewayId: packet.gatewayId,
    serverTime: serverTimeNow(),
    timeUpdate: String(config.timeUpdate),
    wifi: config.wifi,
    passWifi: config.passWifi,
    shortKeys: packet.shortKeys,
  });
}

async function ensureUpstreamHistoryBackfill(base: string) {
  if (upstreamBackfillDone || !base) return;
  if (upstreamBackfillInFlight) return upstreamBackfillInFlight;

  upstreamBackfillInFlight = (async () => {
    try {
      const countRows = await queryRows<RowDataPacket>(
        "SELECT COUNT(*) AS cnt FROM gateway_samples WHERE received_at >= '2026-11-04 00:00:00'",
      ).catch(() => []);
      const existingCount = Number(countRows[0]?.cnt ?? 0);
      if (existingCount >= 500) {
        upstreamBackfillDone = true;
        return;
      }

      const startDay = new Date("2026-11-03T00:00:00Z");
      const nowVn = new Date(Date.now() + 7 * 60 * 60 * 1000);
      const days: string[] = [];
      for (let d = new Date(startDay); d <= nowVn; d.setUTCDate(d.getUTCDate() + 1)) {
        days.push(d.toISOString().slice(0, 10));
      }

      for (const day of days) {
        const res = await fetch(
          `${base}/api/gateway/series?projectId=PRJ-2401&from=${day}&to=${day}&limit=8000`,
          { cache: "no-store", headers: upstreamHeaders(), signal: AbortSignal.timeout(12000) },
        ).catch(() => null);
        if (!res || !res.ok) continue;
        const samples = (await res.json()) as Array<{
          meterPointId?: string;
          at?: string;
          values?: Record<string, number>;
        }>;
        if (!Array.isArray(samples) || samples.length === 0) continue;

        const chunkSize = 250;
        for (let i = 0; i < samples.length; i += chunkSize) {
          const chunk = samples.slice(i, i + chunkSize);
          const placeholders: string[] = [];
          const params: Array<string | number | null> = [];
          chunk.forEach((item, idx) => {
            if (!item.at || !item.values) return;
            const sqlTime = item.at.replace("T", " ").replace("Z", "").slice(0, 23);
            const unixMs = Date.parse(item.at.endsWith("Z") ? item.at : `${item.at}Z`);
            const sampledUnix = Number.isFinite(unixMs) ? Math.trunc(unixMs / 1000) : null;
            const syntheticPacketNum =
              sampledUnix != null ? sampledUnix : 1700000000 + i + idx;
            placeholders.push("(1, 1, 0, 250384934, ?, ?, ?, 0, 0, 1, ?)");
            params.push(
              syntheticPacketNum,
              sqlTime,
              sampledUnix,
              JSON.stringify(item.values),
            );
          });
          if (placeholders.length > 0) {
            await emsDb
              .execute(
                `INSERT IGNORE INTO gateway_samples (
                  gateway_id, meter_type, meter_model, meter_id, packet_number, received_at,
                  sampled_unix, is_replay, error_code, crc_ok, values_json
                ) VALUES ${placeholders.join(",")}`,
                params,
              )
              .catch(() => undefined);
          }
        }
      }
      upstreamBackfillDone = true;
    } catch (error) {
      console.error("Upstream history backfill error", error);
    } finally {
      upstreamBackfillInFlight = null;
    }
  })();

  return upstreamBackfillInFlight;
}

/** Đồng bộ trạng thái + gói tin mới nhất từ server upstream (dùng cho bộ lập lịch nền). */
export async function runUpstreamSync() {
  await ensureGatewaySchema();
  await syncFromUpstreamGateway();
}

async function syncFromUpstreamGateway() {
  const base = upstreamBaseUrl();
  if (!base) return;

  void ensureUpstreamHistoryBackfill(base);

  if (Date.now() - lastUpstreamSyncAt < 8_000) return;
  if (upstreamSyncInFlight) return upstreamSyncInFlight;

  upstreamSyncInFlight = (async () => {
    try {
      lastUpstreamSyncAt = Date.now();
      const res = await fetch(`${base}/api/gateway/console`, {
        cache: "no-store",
        headers: upstreamHeaders(),
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) return;
      const remote = (await res.json()) as Partial<GatewayConsole>;
      cachedUpstreamConsole = remote;
      const gateways = Array.isArray(remote.gateways) ? remote.gateways : [];
      const packets = Array.isArray(remote.packets) ? remote.packets : [];

      for (const gw of gateways) {
        if (!gw?.gatewayId || isDirectGateway(gw.gatewayId)) continue;
        const valuesJson = gw.lastValues ? JSON.stringify(gw.lastValues) : null;
        const lastSeen = gw.lastSeenAt || new Date().toISOString();
        // Không để bản upstream cũ hơn ghi đè trạng thái mới hơn đã có (VD: gateway vừa chuyển sang gửi trực tiếp).
        const existingSeen = await queryRows<RowDataPacket>(
          "SELECT last_seen_at FROM gateway_devices WHERE gateway_id = ? LIMIT 1",
          [String(gw.gatewayId)],
        ).catch(() => [] as RowDataPacket[]);
        const currentSeenMs = Date.parse(String(existingSeen[0]?.last_seen_at ?? ""));
        if (Number.isFinite(currentSeenMs) && currentSeenMs >= Date.parse(lastSeen)) continue;
        await emsDb
          .execute(
            `INSERT INTO gateway_devices (
              gateway_id, protocol_version, internet, gateway_temperature, gateway_humidity,
              packet_number, meter_type, meter_model, meter_id, last_reading_time, last_is_replay,
              last_error, last_values, last_disposition, last_seen_at, time_update_seconds, gateway_rssi
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
              protocol_version = VALUES(protocol_version),
              internet = VALUES(internet),
              gateway_temperature = VALUES(gateway_temperature),
              gateway_humidity = VALUES(gateway_humidity),
              gateway_rssi = VALUES(gateway_rssi),
              packet_number = VALUES(packet_number),
              meter_type = VALUES(meter_type),
              meter_model = VALUES(meter_model),
              meter_id = VALUES(meter_id),
              last_reading_time = COALESCE(VALUES(last_reading_time), last_reading_time),
              last_is_replay = COALESCE(VALUES(last_is_replay), last_is_replay),
              last_error = VALUES(last_error),
              last_values = COALESCE(VALUES(last_values), last_values),
              last_disposition = VALUES(last_disposition),
              last_seen_at = VALUES(last_seen_at)`,
            [
              String(gw.gatewayId),
              gw.protocolVersion ?? "1.0",
              gw.internet ?? "W",
              gw.temperature ?? null,
              gw.humidity ?? null,
              gw.packetNumber ?? "0",
              gw.meterType ?? "E",
              gw.meterModel ?? "PM2230",
              gw.meterId ?? "250384934",
              gw.lastReadingTime ?? null,
              gw.lastIsReplay ? 1 : 0,
              gw.lastError ?? 0,
              valuesJson,
              gw.lastDisposition ?? "accepted",
              lastSeen,
              gw.timeUpdate || DEFAULT_TIME_UPDATE_SECONDS,
              gw.rssi ?? null,
            ],
          )
          .catch(() => undefined);

        const modelCode = modelCodeForCategory(gw.meterModel ?? "PM2230") ?? 0;
        const meterIdNum = Number(gw.meterId ?? 250384934);
        const gatewayIdNum = Number(gw.gatewayId) || 1;
        const packetNum = Number(gw.packetNumber) || 0;
        const sampledUnix = gw.lastReadingTime && /^\d+$/.test(String(gw.lastReadingTime))
          ? Number(gw.lastReadingTime)
          : null;
        const receivedSql = lastSeen.slice(0, 23).replace("T", " ").replace("Z", "");

        // Chỉ ghi "giá trị mới nhất" khi bản tin cuối của gateway được chấp nhận: upstream cập nhật meterId theo
        // MỌI bản tin nhưng lastValues chỉ theo bản tin hợp lệ, nên bản tin bị từ chối (VD đồng hồ chưa khai báo)
        // sẽ ghép serial mới với giá trị của đồng hồ khác.
        const lastAccepted = (gw.lastDisposition ?? "accepted") === "accepted";
        // Bắt buộc MAC: "giá trị mới nhất" từ upstream không kèm bản tin gốc nên không kiểm được, bỏ qua.
        const latestTrusted = (await getMacSettings()).mode !== "required";
        if (valuesJson && lastAccepted && latestTrusted && Number.isSafeInteger(meterIdNum)) {
          await emsDb
            .execute(
              `INSERT INTO gateway_meter_latest (
                meter_model, meter_id, gateway_id, meter_type, packet_number, received_at,
                sampled_unix, error_code, values_json
              ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)
              ON DUPLICATE KEY UPDATE
                gateway_id = VALUES(gateway_id),
                packet_number = VALUES(packet_number),
                received_at = VALUES(received_at),
                sampled_unix = VALUES(sampled_unix),
                error_code = VALUES(error_code),
                values_json = VALUES(values_json)`,
              [
                modelCode,
                meterIdNum,
                gatewayIdNum,
                packetNum,
                receivedSql,
                sampledUnix,
                gw.lastError ?? 0,
                valuesJson,
              ],
            )
            .catch(() => undefined);
        }
      }

      const recentPackets = packets.slice(0, 100).reverse();
      // Bật kiểm MAC: chỉ lưu số liệu của bản tin upstream có MAC hợp lệ (theo raw_text gốc).
      const macSettings = await getMacSettings();
      const macOk = (rawText: unknown) =>
        macSettings.mode === "off" || (typeof rawText === "string" && rawText !== "" && checkMac(rawText, macSettings).ok);
      const upstreamRows: UpstreamSampleRow[] = [];
      for (const pkt of recentPackets) {
        if (!pkt?.gatewayId || !pkt?.meterId || !pkt?.values) continue;
        if (isDirectGateway(pkt.gatewayId)) continue;
        const { sampledUnix, receivedSql } = upstreamSampleTime(pkt);
        const valuesJson = JSON.stringify(pkt.values);
        const modelCode = modelCodeForCategory(pkt.meterModel ?? "PM2230") ?? 0;
        const meterIdNum = Number(pkt.meterId);
        const gatewayIdNum = Number(pkt.gatewayId) || 1;
        const packetNum = Number(pkt.packetNumber) || 0;

        const canStoreSample =
          (pkt.disposition === "accepted" ||
            (pkt.disposition === "replay" && (pkt.error ?? 0) === 0 && sampledUnix != null && sampledUnix > 0)) &&
          macOk(pkt.rawText);

        if (canStoreSample && Number.isSafeInteger(meterIdNum) && packetNum > 0) {
          upstreamRows.push({
            gatewayId: gatewayIdNum,
            meterModel: modelCode,
            meterId: meterIdNum,
            packetNumber: packetNum,
            receivedSql,
            sampledUnix,
            isReplay: pkt.isReplay ? 1 : 0,
            error: pkt.error ?? 0,
            valuesJson,
          });
        }
      }
      if ((await insertUpstreamSamples(upstreamRows)) > 0) queryEpoch += 1;

      for (const pkt of recentPackets.slice(-25)) {
        if (!pkt?.gatewayId || !pkt?.meterId || !pkt?.values) continue;
        const receivedAt = pkt.receivedAt || new Date().toISOString();
        const valuesJson = JSON.stringify(pkt.values);

        const existingPkt = await queryRows<RowDataPacket>(
          `SELECT 1 AS ok FROM gateway_packets
            WHERE gateway_id = ? AND packet_number = ? AND reading_time_raw = ?
            LIMIT 1`,
          [String(pkt.gatewayId), String(pkt.packetNumber), String(pkt.readingTime)],
        ).catch(() => []);

        if (existingPkt.length === 0 && (pkt.disposition ?? "accepted") === "accepted" && macOk(pkt.rawText)) {
          const [inserted] = await emsDb
            .execute<ResultSetHeader>(
              `INSERT INTO gateway_packets (
                received_at, disposition, protocol_version, internet, packet_number, gateway_id,
                gateway_temperature, gateway_humidity, meter_type, meter_model, meter_id,
                reading_time_raw, is_replay, error_code, values_json, date_time_alarm,
                id_alarm, value_alarm, checksum, raw_text
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                receivedAt,
                pkt.disposition || "accepted",
                pkt.protocolVersion || "1.0",
                pkt.internet || "W",
                String(pkt.packetNumber),
                String(pkt.gatewayId),
                pkt.gatewayTemperature ?? null,
                pkt.gatewayHumidity ?? null,
                pkt.meterType || "E",
                pkt.meterModel || "PM2230",
                String(pkt.meterId),
                String(pkt.readingTime),
                pkt.isReplay ? 1 : 0,
                pkt.error ?? 0,
                valuesJson,
                pkt.dateTimeAlarm ?? null,
                pkt.idAlarm ?? null,
                pkt.valueAlarm ?? null,
                pkt.checksum || "",
                pkt.rawText || "",
              ],
            )
            .catch(() => [{ insertId: 0 } as ResultSetHeader]);

          const packetId = Number(inserted?.insertId ?? 0);
          if (pkt.disposition === "accepted" && pkt.rawText && macOk(pkt.rawText)) {
            const parsed = parseGatewayPacket(pkt.rawText);
            if (parsed.packet) {
              const rules = await loadAlarmRules(parsed.packet, upstreamSampleTime(pkt).receivedSql).catch(() => null);
              const conn = rules ? await emsDb.getConnection().catch(() => null) : null;
              if (conn && rules) {
                try {
                  await insertAcceptedAlarms(conn, parsed.packet, packetId, receivedAt, rules);
                } catch {
                  // Ignore alarm evaluation errors during sync
                } finally {
                  conn.release();
                }
                await extendOpenAlarms(rules);
              }
            }
          }
        }
      }
    } catch (error) {
      console.error("Upstream gateway sync error", error);
    } finally {
      upstreamSyncInFlight = null;
    }
  })();

  return upstreamSyncInFlight;
}

export async function getGatewayConsole(input: {
  from?: string;
  to?: string;
  gatewayId?: string;
  /** Chỉ lấy danh sách gateway và đồng hồ đang đọc; bỏ gói tin, cảnh báo, nhật ký, thống kê (bảng lớn). */
  devicesOnly?: boolean;
}): Promise<GatewayConsole> {
  await ensureGatewaySchema();
  void syncFromUpstreamGateway();
  const filters = ["1=1"];
  const params: string[] = [];
  if (input.from) {
    filters.push("received_at >= ?");
    params.push(input.from);
  }
  if (input.to) {
    filters.push("received_at <= ?");
    params.push(input.to);
  }
  if (input.gatewayId) {
    filters.push("gateway_id = ?");
    params.push(input.gatewayId);
  }
  const where = filters.join(" AND ");

  const alarmFilters = ["1=1"];
  const alarmParams: string[] = [];
  if (input.from) {
    alarmFilters.push("created_at >= ?");
    alarmParams.push(input.from);
  }
  if (input.to) {
    alarmFilters.push("created_at <= ?");
    alarmParams.push(input.to);
  }
  if (input.gatewayId) {
    alarmFilters.push("gateway_id = ?");
    alarmParams.push(input.gatewayId);
  }
  const alarmWhere = alarmFilters.join(" AND ");

  const safeQuery = <T = RowDataPacket>(sql: string, queryParams: unknown[] = []) =>
    queryRows<T>(sql, queryParams).catch((err) => {
      console.error("Gateway console query failed:", err);
      return [] as T[];
    });
  const heavyQuery = (sql: string, queryParams: unknown[] = []) =>
    input.devicesOnly ? Promise.resolve([] as RowDataPacket[]) : safeQuery<RowDataPacket>(sql, queryParams);

  const meterSince = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString().slice(0, 19).replace("T", " ");
  const [gateways, statsRows, packets, alarmCountRows, alarms, logCountRows, logs, thresholds, meterRows] =
    await Promise.all([
      safeQuery<RowDataPacket>("SELECT * FROM gateway_devices ORDER BY gateway_id"),
      heavyQuery(
        `SELECT COUNT(*) AS total,
                SUM(internet = 'W') AS wifi,
                SUM(internet = 'S') AS sim,
                SUM(is_replay = 0) AS realtime,
                SUM(is_replay = 1) AS replay,
                SUM(disposition = 'accepted') AS accepted,
                SUM(disposition <> 'accepted') AS ignored
           FROM gateway_packets WHERE ${where}`,
        params,
      ),
      heavyQuery(
        `SELECT * FROM gateway_packets WHERE ${where} ORDER BY id DESC LIMIT 100`,
        params,
      ),
      heavyQuery(`SELECT COUNT(*) AS total FROM gateway_alarms WHERE ${alarmWhere}`, alarmParams),
      heavyQuery(
        `SELECT * FROM gateway_alarms WHERE ${alarmWhere} ORDER BY id DESC LIMIT 200`,
        alarmParams,
      ),
      heavyQuery(`SELECT COUNT(*) AS total FROM gateway_logs WHERE ${where}`, params),
      heavyQuery(
        `SELECT * FROM gateway_logs WHERE ${where} ORDER BY id DESC LIMIT 100`,
        params,
      ),
      // Không so sánh tham số với chuỗi literal (`? = ''`): trên MariaDB của Hostinger hai vế mang
      // collation khác nhau và báo ER_CANT_AGGREGATE_2COLLATIONS.
      input.gatewayId
        ? safeQuery<RowDataPacket>(
            `SELECT * FROM gateway_thresholds
              WHERE gateway_id = '' OR gateway_id = ?
              ORDER BY id`,
            [input.gatewayId],
          )
        : safeQuery<RowDataPacket>("SELECT * FROM gateway_thresholds ORDER BY id"),
      // Mỗi đồng hồ một dòng (bảng nhỏ): đồng hồ nào gateway nào đang đọc.
      safeQuery<RowDataPacket>(
        `SELECT gateway_id, meter_type, meter_model, meter_id, received_at
           FROM gateway_meter_latest
          WHERE received_at >= ?
          ORDER BY received_at DESC`,
        [meterSince],
      ),
    ]);

  const baseGateways = gateways.length
    ? gateways.map(mapDevice)
    : Array.isArray(cachedUpstreamConsole?.gateways)
      ? cachedUpstreamConsole.gateways
      : [];
  const mappedGateways = await Promise.all(
    baseGateways.map(async (gateway) => {
      // Mỗi serial một dòng (bản mới nhất): bảng khóa theo (meter_model, meter_id) nên có thể còn dòng cũ
      // ghi sai mã model trước đây cho cùng serial.
      const seenMeterIds = new Set<string>();
      const rows = meterRows.filter((row) => {
        if (String(row.gateway_id) !== gateway.gatewayId) return false;
        const meterId = String(row.meter_id);
        if (seenMeterIds.has(meterId)) return false;
        seenMeterIds.add(meterId);
        return true;
      });
      const meters = await Promise.all(
        rows.map(async (row) => {
          const names = await resolveMeterNames(String(row.meter_type), String(row.meter_model));
          return {
            meterType: String(row.meter_type),
            meterModel: String(row.meter_model),
            meterId: String(row.meter_id),
            ...names,
            lastAt: receivedAtText(row.received_at),
          };
        }),
      );
      return {
        ...gateway,
        ...(await resolveMeterNames(gateway.meterType, gateway.meterModel)),
        ...(meters.length ? { meters } : {}),
      };
    }),
  );
  // Chỉ mượn gói tin upstream khi xem tổng quan (không lọc). Khi lọc theo thời gian/gateway mà không có
  // gói nào thì trả rỗng, tránh hiển thị gói của thời điểm khác như thể thuộc khoảng đang xem.
  const isFiltered = Boolean(input.from || input.to || input.gatewayId);
  const packetViews = packets.length
    ? packets.map(mapPacket)
    : !input.devicesOnly && !isFiltered && Array.isArray(cachedUpstreamConsole?.packets)
      ? cachedUpstreamConsole.packets.slice(0, 100)
      : [];
  const parameters = new Set<string>();
  for (const gateway of mappedGateways) {
    collectParameters(gateway.lastValues ?? null, parameters);
  }
  for (const packet of packetViews) collectParameters(packet.values, parameters);

  const stats = statsRows[0] ?? {};
  const totalPackets = asCount(stats.total) || packetViews.length;
  return {
    serverTime: serverTimeNow(),
    gateways: mappedGateways,
    stats: {
      total: totalPackets,
      wifi: asCount(stats.wifi),
      sim: asCount(stats.sim),
      realtime: asCount(stats.realtime),
      replay: asCount(stats.replay),
      accepted: asCount(stats.accepted),
      ignored: asCount(stats.ignored),
    },
    packets: packetViews,
    packetCount: totalPackets,
    alarms: withAlarmNames(alarms.map(mapAlarm), await getAlarmCodeConfig()),
    alarmCount: asCount(alarmCountRows[0]?.total),
    logs: logs.map(mapLog),
    logCount: asCount(logCountRows[0]?.total),
    thresholds: thresholds.map(mapThreshold),
    parameters: [...parameters].sort(),
  };
}

export async function saveGatewayConfig(input: {
  gatewayId: string;
  wifi: string | null;
  passWifi: string | null;
  timeUpdate: number;
  /** undefined = giữ nguyên; null/"" = xóa secret; string = ghi secret mới. */
  hmacSecret?: string | null;
}) {
  await ensureGatewaySchema();
  if (input.hmacSecret !== undefined) {
    const secret = input.hmacSecret?.trim() || null;
    await emsDb.execute(
      `INSERT INTO gateway_devices (gateway_id, wifi_ssid, wifi_password, time_update_seconds, hmac_secret)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         wifi_ssid = VALUES(wifi_ssid),
         wifi_password = VALUES(wifi_password),
         time_update_seconds = VALUES(time_update_seconds),
         hmac_secret = VALUES(hmac_secret)`,
      [input.gatewayId, input.wifi, input.passWifi, input.timeUpdate, secret],
    );
    return;
  }
  await emsDb.execute(
    `INSERT INTO gateway_devices (gateway_id, wifi_ssid, wifi_password, time_update_seconds)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       wifi_ssid = VALUES(wifi_ssid),
       wifi_password = VALUES(wifi_password),
       time_update_seconds = VALUES(time_update_seconds)`,
    [input.gatewayId, input.wifi, input.passWifi, input.timeUpdate],
  );
}

export async function saveGatewayThreshold(input: {
  gatewayId: string;
  meterModel: string;
  meterId: string;
  parameterName: string;
  minValue: number | null;
  maxValue: number | null;
}) {
  await ensureGatewaySchema();
  await emsDb.execute(
    `INSERT INTO gateway_thresholds (gateway_id, meter_model, meter_id, parameter_name, min_value, max_value)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE min_value = VALUES(min_value), max_value = VALUES(max_value)`,
    [input.gatewayId, input.meterModel, input.meterId, input.parameterName, input.minValue, input.maxValue],
  );
  forgetThresholds();
}

export async function deleteGatewayThreshold(id: number) {
  await ensureGatewaySchema();
  await emsDb.execute("DELETE FROM gateway_thresholds WHERE id = ?", [id]);
  forgetThresholds();
}

/** Gỡ ngưỡng riêng của một đồng hồ (do trang Cấu hình → Cảnh báo của dự án đặt) cho một tham số. */
export async function clearMeterThreshold(meterId: string, parameterName: string) {
  await ensureGatewaySchema();
  await emsDb.execute(
    "DELETE FROM gateway_thresholds WHERE gateway_id = '' AND meter_model = '' AND meter_id = ? AND parameter_name = ?",
    [meterId, parameterName],
  );
  forgetThresholds();
}

/** Giá trị tức thời, cảnh báo gateway và ngưỡng Min / Max của RIÊNG các đồng hồ thuộc một dự án. */
export async function getProjectGatewayAlertView(projectId: string) {
  await ensureGatewaySchema();
  const meterIds = await projectMeterIds(projectId).catch(() => [] as string[]);
  if (!meterIds.length) return { meterIds, gateways: [], alarms: [], thresholds: [] };
  // Mốc gắn đồng hồ: dữ liệu / cảnh báo trước mốc là của nơi đồng hồ gắn trước đó (VD dự án cũ).
  const attachByMeter = new Map<string, string>();
  const attach = await currentAttachTimes(projectId);
  for (const seg of await loadProjectMeterSegments(projectId).catch(() => [] as MeterHistorySegment[])) {
    const from = attach.get(seg.pointId);
    if (!seg.validTo && from) attachByMeter.set(seg.meterId, from);
  }
  const afterAttach = (meterId: unknown, at: unknown) => {
    const from = attachByMeter.get(String(meterId));
    return !from || String(at ?? "") >= from;
  };
  const marks = meterIds.map(() => "?").join(", ");
  const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  const [latestRows, alarmRows, thresholdRows] = await Promise.all([
    queryRows<RowDataPacket>(
      `SELECT gateway_id, meter_model, meter_id, received_at, values_json,
              DATE_FORMAT(received_at, '%Y-%m-%d %H:%i:%s') AS receivedKey
         FROM gateway_meter_latest
        WHERE meter_id IN (${marks})
        ORDER BY received_at DESC`,
      meterIds,
    ).catch(() => [] as RowDataPacket[]),
    queryRows<RowDataPacket>(
      `SELECT * FROM gateway_alarms
        WHERE meter_id IN (${marks}) AND created_at >= ?
        ORDER BY id DESC LIMIT 200`,
      [...meterIds, since],
    ).catch(() => [] as RowDataPacket[]),
    queryRows<RowDataPacket>(
      `SELECT * FROM gateway_thresholds
        WHERE gateway_id = '' AND meter_model = '' AND meter_id IN (${marks})
        ORDER BY parameter_name, meter_id`,
      meterIds,
    ).catch(() => [] as RowDataPacket[]),
  ]);
  const seen = new Set<string>();
  const gateways = latestRows
    .filter((row) => {
      if (!afterAttach(row.meter_id, row.receivedKey)) return false;
      const id = String(row.meter_id);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .map((row) => ({
      gatewayId: String(row.gateway_id),
      meterModel: String(row.meter_model),
      meterId: String(row.meter_id),
      lastSeenAt: receivedAtText(row.received_at),
      lastValues: numericValues(row.values_json),
    }));
  return {
    meterIds,
    gateways,
    alarms: withAlarmNames(
      alarmRows.filter((row) => afterAttach(row.meter_id, toUtcKey(row.created_at))).map(mapAlarm),
      await getAlarmCodeConfig(),
    ),
    thresholds: thresholdRows.map(mapThreshold),
  };
}

/** Ghi ngưỡng Min / Max của một tham số cho mọi đồng hồ thuộc dự án (không đụng đồng hồ dự án khác). */
export async function saveProjectThreshold(input: {
  projectId: string;
  parameterName: string;
  minValue: number | null;
  maxValue: number | null;
}) {
  await ensureGatewaySchema();
  const meterIds = await projectMeterIds(input.projectId);
  for (const meterId of meterIds) {
    await saveGatewayThreshold({
      gatewayId: "",
      meterModel: "",
      meterId,
      parameterName: input.parameterName,
      minValue: input.minValue,
      maxValue: input.maxValue,
    });
  }
  return meterIds.length;
}

/** Gỡ ngưỡng một tham số khỏi mọi đồng hồ thuộc dự án. */
export async function clearProjectThreshold(projectId: string, parameterName: string) {
  await ensureGatewaySchema();
  const meterIds = await projectMeterIds(projectId);
  if (!meterIds.length) return;
  await emsDb.execute(
    `DELETE FROM gateway_thresholds
      WHERE gateway_id = '' AND meter_model = '' AND parameter_name = ?
        AND meter_id IN (${meterIds.map(() => "?").join(", ")})`,
    [parameterName, ...meterIds],
  );
  forgetThresholds();
}

function compactSample(packet: NormalizedPacket) {
  if (packet.meterModelCode == null || packet.meterTypeCode == null) return null;
  if (!/^\d+$/.test(packet.gatewayId) || !/^\d+$/.test(packet.meterId)) return null;
  const gatewayId = Number(packet.gatewayId);
  const meterId = Number(packet.meterId);
  const packetNumber = Number(packet.packetNumber);
  if (![gatewayId, meterId, packetNumber].every(Number.isSafeInteger)) return null;
  return {
    gatewayId,
    meterId,
    meterModel: packet.meterModelCode,
    meterType: packet.meterTypeCode,
    packetNumber,
  };
}

/**
 * Mốc thời gian lưu cho mẫu lấy từ server upstream: giống đường gửi trực tiếp (giờ đo TIM của gateway khi hợp lệ,
 * không thì giờ nhận). Trước đây mẫu upstream lấy giờ server upstream NHẬN bản tin (trễ vài giây, có lúc dồn cục),
 * nên cùng một bản tin vừa gửi thẳng vừa đồng bộ từ upstream bị lưu thành hai mẫu lệch giờ: đồ thị có giá trị
 * lặp cách nhau 6–9 giây và có chỗ chỉ số lùi (bản sao trễ nằm sau bản tin mới hơn).
 */
function upstreamSampleTime(pkt: { receivedAt?: string; readingTime?: string }) {
  const raw = pkt.readingTime && /^\d+$/.test(String(pkt.readingTime)) ? Number(pkt.readingTime) : null;
  const sampledUnix = raw != null && raw > 0 ? (raw > 1e12 ? Math.trunc(raw / 1000) : raw) : null;
  const timMs = sampledUnix != null && sampledUnix > 1_000_000_000 ? sampledUnix * 1000 : null;
  const useTim = timMs != null && Math.abs(timMs - Date.now()) < 60 * 24 * 3600 * 1000;
  const iso = useTim ? new Date(timMs).toISOString() : pkt.receivedAt || new Date().toISOString();
  return { sampledUnix, receivedSql: iso.slice(0, 23).replace("T", " ").replace("Z", "") };
}

/**
 * Bỏ các mẫu upstream mà đồng hồ đã có mẫu cùng giờ đo (sampled_unix) — VD bản tin đã nhận thẳng từ gateway.
 * Mỗi phần tử: [meterId, sampledUnix, receivedSql]. Trả về tập khoá "meterId:sampledUnix" đã có.
 */
async function existingReadings(items: Array<[number, number | null, string]>) {
  const known = new Set<string>();
  const byMeter = new Map<number, { units: number[]; min: string; max: string }>();
  for (const [meterId, unix, wall] of items) {
    if (unix == null) continue;
    const entry = byMeter.get(meterId) ?? { units: [], min: wall, max: wall };
    entry.units.push(unix);
    if (wall < entry.min) entry.min = wall;
    if (wall > entry.max) entry.max = wall;
    byMeter.set(meterId, entry);
  }
  for (const [meterId, entry] of byMeter) {
    const pad = 24 * 3600_000;
    const from = new Date(Date.parse(`${entry.min.replace(" ", "T")}Z`) - pad).toISOString().slice(0, 19).replace("T", " ");
    const to = new Date(Date.parse(`${entry.max.replace(" ", "T")}Z`) + pad).toISOString().slice(0, 19).replace("T", " ");
    const units = [...new Set(entry.units)];
    for (let i = 0; i < units.length; i += 500) {
      const chunk = units.slice(i, i + 500);
      const rows = await queryRows<RowDataPacket>(
        `SELECT sampled_unix FROM gateway_samples
          WHERE meter_id = ? AND received_at >= ? AND received_at < ?
            AND sampled_unix IN (${chunk.map(() => "?").join(",")})`,
        [meterId, from, to, ...chunk],
      ).catch(() => [] as RowDataPacket[]);
      for (const row of rows) known.add(`${meterId}:${Number(row.sampled_unix)}`);
    }
  }
  return known;
}

type UpstreamSampleRow = {
  gatewayId: number;
  meterModel: number;
  meterId: number;
  packetNumber: number;
  receivedSql: string;
  sampledUnix: number | null;
  isReplay: number;
  error: number;
  valuesJson: string;
};

/** Lưu mẫu lấy từ upstream, bỏ bản tin đồng hồ đã có cùng giờ đo (kể cả trùng nhau trong cùng lượt). */
async function insertUpstreamSamples(input: UpstreamSampleRow[]) {
  if (input.length === 0) return 0;
  // Dự án "Tạm dừng": không ghi số liệu mới đồng bộ về.
  const holds = await serialHolds();
  const rows = holds.size ? input.filter((row) => holds.get(bareSerial(String(row.meterId))) !== "paused") : input;
  if (rows.length === 0) return 0;
  const known = await existingReadings(rows.map((row) => [row.meterId, row.sampledUnix, row.receivedSql]));
  const fresh: UpstreamSampleRow[] = [];
  for (const row of rows) {
    if (row.sampledUnix != null) {
      const key = `${row.meterId}:${row.sampledUnix}`;
      if (known.has(key)) continue;
      known.add(key);
    }
    fresh.push(row);
  }
  for (let k = 0; k < fresh.length; k += 250) {
    const chunk = fresh.slice(k, k + 250);
    await emsDb
      .execute(
        `INSERT IGNORE INTO gateway_samples (
          gateway_id, meter_type, meter_model, meter_id, packet_number, received_at,
          sampled_unix, is_replay, error_code, crc_ok, values_json
        ) VALUES ${chunk.map(() => "(?, 1, ?, ?, ?, ?, ?, ?, ?, 1, ?)").join(",")}`,
        chunk.flatMap((row) => [
          row.gatewayId,
          row.meterModel,
          row.meterId,
          row.packetNumber,
          row.receivedSql,
          row.sampledUnix,
          row.isReplay,
          row.error,
          row.valuesJson,
        ]),
      )
      .catch(() => undefined);
  }
  return fresh.length;
}

async function readingExists(packet: NormalizedPacket) {
  const rows = await queryRows<RowDataPacket>(
    `SELECT 1 AS ok FROM gateway_reading_keys
      WHERE meter_model = ? AND meter_id = ? AND reading_time_raw = ? LIMIT 1`,
    [packet.meterModel, packet.meterId, packet.readingTime],
  );
  return rows.length > 0;
}

/** Giờ đo hợp lệ: mẫu được lưu theo đúng giờ đo của gateway, không phải giờ server nhận. */
function storesByReadingTime(packet: NormalizedPacket) {
  const ms = packet.readingDate.getTime();
  return packet.timeSynced && ms > 1_000_000_000_000 && Math.abs(ms - Date.now()) < 60 * 24 * 3600 * 1000;
}

/**
 * Đồng hồ đã có bản tin cùng giờ đo chưa. "same-packet": cùng cả gateway lẫn số thứ tự bản tin, và bản tin có MAC
 * (nội dung không sửa được) → là chính bản tin đó gửi lại.
 */
async function readingTimeTaken(packet: NormalizedPacket, hasMac: boolean): Promise<false | "reading" | "same-packet"> {
  const sample = compactSample(packet);
  // Bảng khoá giờ đo chỉ dùng cho bản tin không lưu được vào gateway_samples.
  if (!sample) return (await readingExists(packet)) ? "reading" : false;
  if (!packet.timeSynced) return false;
  const unix = Math.trunc(packet.readingDate.getTime() / 1000);
  if (!Number.isFinite(unix) || unix <= 0) return false;
  // Mẫu lưu đúng theo giờ đo nên chỉ cần nhìn đúng giây đó. Mẫu đồng bộ từ upstream trước đây có thể lệch vài phút.
  const pad = hasUpstream() ? 15 * 60 : 0;
  const wall = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 19).replace("T", " ");
  const rows = await queryRows<RowDataPacket>(
    `SELECT gateway_id, packet_number, is_replay FROM gateway_samples
      WHERE meter_id = ? AND received_at >= ? AND received_at < ? AND meter_model = ? AND sampled_unix = ? LIMIT 5`,
    [sample.meterId, wall(unix - pad), wall(unix + pad + 1), sample.meterModel, unix],
  );
  if (!rows.length) return false;
  const same = rows.some(
    (row) =>
      Number(row.gateway_id) === sample.gatewayId &&
      Number(row.packet_number) === sample.packetNumber &&
      Boolean(Number(row.is_replay)) === Boolean(packet.isReplay),
  );
  return same && hasMac ? "same-packet" : "reading";
}

async function loadConfig(gatewayId: string) {
  if (!gatewayId) {
    return {
      timeUpdate: DEFAULT_TIME_UPDATE_SECONDS,
      wifi: null as string | null,
      passWifi: null as string | null,
      hmacSecret: null as string | null,
      packetNumber: null as string | null,
    };
  }
  const rows = await queryRows<RowDataPacket>(
    `SELECT wifi_ssid, wifi_password, time_update_seconds, hmac_secret, packet_number
       FROM gateway_devices WHERE gateway_id = ? LIMIT 1`,
    [gatewayId],
  );
  const row = rows[0];
  return {
    timeUpdate: row ? asCount(row.time_update_seconds) || DEFAULT_TIME_UPDATE_SECONDS : DEFAULT_TIME_UPDATE_SECONDS,
    wifi: row?.wifi_ssid ? String(row.wifi_ssid) : null,
    passWifi: row?.wifi_password ? String(row.wifi_password) : null,
    hmacSecret: row?.hmac_secret ? String(row.hmac_secret) : null,
    /** PN của bản tin liền trước cùng gateway (chỉ cập nhật khi bản tin qua CRC / MAC). */
    packetNumber: row?.packet_number == null ? null : String(row.packet_number),
  };
}

const THRESHOLD_TTL_MS = 60_000;
type ThresholdCache = { at: number; byMeter: Map<string, ThresholdRow[]> };
let thresholdCache: ThresholdCache | null = null;
let thresholdVersion = 0;

function forgetThresholds() {
  thresholdCache = null;
  thresholdVersion += 1;
}

/** Ngưỡng của mọi đồng hồ, gom theo serial ("" = mọi đồng hồ). Nhớ 60 giây; lưu / xoá ngưỡng thì đọc lại ngay. */
async function thresholdsFor(packet: NormalizedPacket) {
  let current = thresholdCache;
  if (!current || Date.now() - current.at > THRESHOLD_TTL_MS) {
    const version = thresholdVersion;
    const rows = await queryRows<RowDataPacket>(
      "SELECT gateway_id, meter_model, meter_id, parameter_name, min_value, max_value FROM gateway_thresholds",
    );
    const byMeter = new Map<string, ThresholdRow[]>();
    for (const row of rows as ThresholdRow[]) {
      const key = String(row.meter_id ?? "");
      const list = byMeter.get(key);
      if (list) list.push(row);
      else byMeter.set(key, [row]);
    }
    current = { at: Date.now(), byMeter };
    // Ngưỡng vừa được lưu trong lúc đang đọc: không giữ bản đọc cũ.
    if (version === thresholdVersion) thresholdCache = current;
  }
  const { byMeter } = current;
  return [...(byMeter.get("") ?? []), ...(packet.meterId ? (byMeter.get(packet.meterId) ?? []) : [])].filter(
    (row) =>
      (row.gateway_id === "" || row.gateway_id === packet.gatewayId) &&
      (row.meter_model === "" || row.meter_model === packet.meterModel),
  );
}

type AlarmRules = {
  /** Giờ đo của bản tin, "YYYY-MM-DD HH:MM:SS" (UTC). */
  at: string;
  /** Ngưỡng đang bị vượt và đã vượt đủ thời gian chờ cảnh báo của dự án. */
  exceeded: Array<{
    name: string;
    value: number;
    min: number | null;
    max: number | null;
    below: boolean;
    /** Dòng cảnh báo của lần vượt đang kéo dài; null = lần vượt mới. */
    openId: number | null;
  }>;
  /** Bảng tên mã cảnh báo; null = bản tin không kèm cảnh báo của gateway. */
  codes: Awaited<ReturnType<typeof getAlarmCodeConfig>> | null;
};

/** Gọi TRƯỚC khi mở giao dịch (truy vấn qua pool). */
async function loadAlarmRules(packet: NormalizedPacket, sampleAt: string): Promise<AlarmRules> {
  const at = toUtcKey(sampleAt);
  const hasGatewayAlarm = packet.dateTimeAlarm != null || packet.idAlarm != null || packet.valueAlarm != null;
  const best = new Map<string, { score: number; row: ThresholdRow }>();
  for (const row of await thresholdsFor(packet)) {
    const score = (row.gateway_id ? 4 : 0) + (row.meter_id ? 2 : 0) + (row.meter_model ? 1 : 0);
    const current = best.get(row.parameter_name);
    if (!current || score > current.score) best.set(row.parameter_name, { score, row });
  }

  const exceeded: AlarmRules["exceeded"] = [];
  for (const { row } of best.values()) {
    const name = row.parameter_name;
    const value = finiteNumber(packet.values[name]);
    if (value == null) continue;
    const min = finiteNumber(row.min_value) ?? null;
    const max = finiteNumber(row.max_value) ?? null;
    const below = min != null && value < min;
    if (!below && !(max != null && value > max)) continue;
    const delay = await alertDelayOfMeter(packet.meterId);
    // Không kiểm tra được thời gian chờ thì vẫn báo: thà báo sớm còn hơn bỏ sót.
    if (delay && !(await exceededLongEnough(packet.meterId, sampleAt, name, { min, max }, delay).catch(() => true))) continue;
    // Không tra được lần vượt đang kéo dài thì ghi dòng mới: thà thừa một dòng còn hơn mất cảnh báo.
    const openId = await openAlarmId(packet.meterId, name, below, at).catch(() => null);
    exceeded.push({ name, value, min, max, below, openId });
  }
  return { at, exceeded, codes: hasGatewayAlarm ? await getAlarmCodeConfig() : null };
}

const thresholdAlarmName = (below: boolean) => (below ? "Thấp hơn Min" : "Cao hơn Max");

/**
 * Dòng cảnh báo của lần vượt đang kéo dài (cùng đồng hồ, thông số và chiều vượt) mà lần đo này nối vào được.
 * Bản tin gửi bù có giờ đo cũ nên xét cả hai đầu: có thể nối vào trước lúc bắt đầu đã ghi.
 */
async function openAlarmId(meterId: string, name: string, below: boolean, at: string) {
  const rows = await queryRows<RowDataPacket>(
    `SELECT id, occurred_at, last_at FROM gateway_alarms
      WHERE meter_id = ? AND parameter_name = ? AND alarm_name = ? AND source = 'threshold'
      ORDER BY id DESC
      LIMIT 5`,
    [meterId, name, thresholdAlarmName(below)],
  );
  if (!rows.length) return null;
  const ms = (value: unknown) => Date.parse(`${toUtcKey(value).replace(" ", "T")}Z`);
  const gapMs = (await alertGapOfMeter(meterId)) * 60_000;
  const atMs = ms(at);
  const open = rows.find(
    (row) => atMs >= ms(row.occurred_at) - gapMs && atMs <= ms(row.last_at ?? row.occurred_at) + gapMs,
  );
  return open ? Number(open.id) : null;
}

/** Sau khi bản tin đã lưu xong: kéo dài lần vượt đang mở (giờ đầu / cuối, giá trị vượt xa ngưỡng nhất). Lỗi thì bỏ qua. */
async function extendOpenAlarms(rules: AlarmRules) {
  for (const { value, min, max, below, openId } of rules.exceeded) {
    if (openId == null) continue;
    await emsDb
      .execute(
        `UPDATE gateway_alarms
            SET last_at = GREATEST(REPLACE(LEFT(COALESCE(last_at, occurred_at), 19), 'T', ' '), ?),
                occurred_at = LEAST(REPLACE(LEFT(occurred_at, 19), 'T', ' '), ?),
                parameter_value = ${below ? "LEAST" : "GREATEST"}(parameter_value, ?),
                min_value = ?, max_value = ?
          WHERE id = ?`,
        [rules.at, rules.at, value, min, max, openId],
      )
      .catch((error) => console.error("[gateway] không cập nhật được lần vượt ngưỡng đang kéo dài", error));
  }
}

/** Chạy trong giao dịch: chỉ dùng `connection`, không truy vấn qua pool. */
async function insertAcceptedAlarms(
  connection: Awaited<ReturnType<typeof emsDb.getConnection>>,
  packet: NormalizedPacket,
  packetId: number,
  receivedAt: string,
  rules: AlarmRules,
) {
  const readingAt = alarmTimeOr(packet.readingTime, receivedAt);
  if (rules.codes) {
    const alarmConfig = rules.codes;
    const occurredAt = alarmTimeOr(packet.dateTimeAlarm, readingAt);
    // Cùng đồng hồ + loại + mã + thời điểm cảnh báo = một cảnh báo (firmware lặp lại trong các bản tin sau).
    const alarmKey = packet.dateTimeAlarm
      ? [packet.gatewayId, packet.meterId, packet.alarmType ?? "", packet.idAlarm ?? "", packet.dateTimeAlarm].join("|").slice(0, 191)
      : null;
    await connection.execute(
      `INSERT IGNORE INTO gateway_alarms (
        source, gateway_id, meter_model, meter_id, occurred_at, alarm_code, alarm_name,
        alarm_value, alarm_type, alarm_key, packet_id, created_at
      ) VALUES ('gateway', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        packet.gatewayId,
        packet.meterModel,
        packet.meterId,
        occurredAt,
        packet.idAlarm,
        alarmCodeName(alarmConfig, packet.idAlarm),
        packet.valueAlarm,
        packet.alarmType,
        alarmKey,
        packetId,
        receivedAt,
      ],
    );
  }

  for (const { name, value, min, max, below, openId } of rules.exceeded) {
    // Lần vượt đang kéo dài đã có dòng: extendOpenAlarms cập nhật dòng đó sau khi lưu xong bản tin.
    if (openId != null) continue;
    await connection.execute(
      `INSERT INTO gateway_alarms (
        source, gateway_id, meter_model, meter_id, occurred_at, alarm_name,
        parameter_name, parameter_value, min_value, max_value, packet_id, created_at
      ) VALUES ('threshold', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        packet.gatewayId,
        packet.meterModel,
        packet.meterId,
        rules.at,
        thresholdAlarmName(below),
        name,
        value,
        min,
        max,
        packetId,
        receivedAt,
      ],
    );
  }
}

function mapDevice(row: RowDataPacket): GatewayDeviceView {
  return {
    gatewayId: String(row.gateway_id),
    protocolVersion: textOrNull(row.protocol_version),
    internet: textOrNull(row.internet),
    temperature: textOrNull(row.gateway_temperature),
    humidity: textOrNull(row.gateway_humidity),
    rssi: textOrNull(row.gateway_rssi),
    packetNumber: textOrNull(row.packet_number),
    meterType: textOrNull(row.meter_type),
    meterModel: textOrNull(row.meter_model),
    meterId: textOrNull(row.meter_id),
    lastReadingTime: textOrNull(row.last_reading_time),
    lastIsReplay: row.last_is_replay == null ? null : Number(row.last_is_replay) === 1,
    lastError: row.last_error == null ? null : Number(row.last_error),
    lastValues: jsonField<Record<string, unknown> | null>(row.last_values, null),
    lastDisposition: textOrNull(row.last_disposition),
    lastSeenAt: textOrNull(row.last_seen_at),
    wifi: textOrNull(row.wifi_ssid),
    passWifi: textOrNull(row.wifi_password),
    timeUpdate: asCount(row.time_update_seconds) || DEFAULT_TIME_UPDATE_SECONDS,
    hmacEnabled: Boolean(row.hmac_secret),
    hmacSecret: textOrNull(row.hmac_secret),
  };
}

/** Số liệu của bản tin trong nhật ký: bản ghi mới chỉ lưu nguyên văn, đọc số liệu từ đó. */
function packetValues(row: RowDataPacket) {
  const stored = jsonField<Record<string, unknown>>(row.values_json, {});
  if (Object.keys(stored).length || !row.raw_text) return stored;
  return (parseGatewayPacket(String(row.raw_text)).packet?.values ?? {}) as Record<string, unknown>;
}

function mapPacket(row: RowDataPacket): GatewayPacketView {
  return {
    id: Number(row.id),
    receivedAt: String(row.received_at),
    disposition: String(row.disposition),
    protocolVersion: String(row.protocol_version),
    internet: String(row.internet),
    packetNumber: String(row.packet_number),
    gatewayId: String(row.gateway_id),
    gatewayTemperature: textOrNull(row.gateway_temperature),
    gatewayHumidity: textOrNull(row.gateway_humidity),
    meterType: String(row.meter_type),
    meterModel: String(row.meter_model),
    meterId: String(row.meter_id),
    readingTime: String(row.reading_time_raw),
    isReplay: Number(row.is_replay) === 1,
    error: Number(row.error_code),
    values: packetValues(row),
    dateTimeAlarm: textOrNull(row.date_time_alarm),
    idAlarm: row.id_alarm == null ? null : Number(row.id_alarm),
    valueAlarm: row.value_alarm == null ? null : Number(row.value_alarm),
    checksum: String(row.checksum),
    rawText: String(row.raw_text ?? ""),
  };
}

/** Tên cảnh báo theo bảng mã hiện tại (đổi tên mã thì cảnh báo cũ cũng hiện tên mới). */
function withAlarmNames(alarms: GatewayAlarmView[], config: Awaited<ReturnType<typeof getAlarmCodeConfig>>) {
  return alarms.map((alarm) =>
    alarm.source === "gateway"
      ? {
          ...alarm,
          alarmName: alarmCodeName(config, alarm.alarmCode) ?? alarm.alarmName,
          alarmTypeName: alarmTypeName(config, alarm.alarmType),
        }
      : alarm,
  );
}

function mapAlarm(row: RowDataPacket): GatewayAlarmView {
  return {
    id: Number(row.id),
    source: row.source === "threshold" ? "threshold" : "gateway",
    gatewayId: String(row.gateway_id),
    meterModel: textOrNull(row.meter_model),
    meterId: textOrNull(row.meter_id),
    occurredAt: alarmTimeToStored(textOrNull(row.occurred_at)),
    alarmCode: row.alarm_code == null ? null : Number(row.alarm_code),
    alarmName: textOrNull(row.alarm_name),
    alarmValue: row.alarm_value == null ? null : Number(row.alarm_value),
    alarmType: row.alarm_type == null ? null : Number(row.alarm_type),
    alarmTypeName: null,
    parameterName: textOrNull(row.parameter_name),
    parameterValue: row.parameter_value == null ? null : Number(row.parameter_value),
    minValue: row.min_value == null ? null : Number(row.min_value),
    maxValue: row.max_value == null ? null : Number(row.max_value),
    packetId: row.packet_id == null ? null : Number(row.packet_id),
    createdAt: String(row.created_at),
  };
}

function mapLog(row: RowDataPacket): GatewayLogView {
  return {
    id: Number(row.id),
    receivedAt: String(row.received_at),
    level: String(row.level),
    reason: String(row.reason),
    gatewayId: textOrNull(row.gateway_id),
    meterModel: textOrNull(row.meter_model),
    meterId: textOrNull(row.meter_id),
    readingTime: textOrNull(row.reading_time_raw),
    packetNumber: textOrNull(row.packet_number),
    rawText: textOrNull(row.raw_text),
  };
}

function mapThreshold(row: RowDataPacket): GatewayThresholdView {
  return {
    id: Number(row.id),
    gatewayId: String(row.gateway_id ?? ""),
    meterModel: String(row.meter_model ?? ""),
    meterId: String(row.meter_id ?? ""),
    parameterName: String(row.parameter_name),
    minValue: row.min_value == null ? null : Number(row.min_value),
    maxValue: row.max_value == null ? null : Number(row.max_value),
  };
}

function collectParameters(values: Record<string, unknown> | null, target: Set<string>) {
  if (!values) return;
  for (const [key, value] of Object.entries(values)) {
    if (finiteNumber(value) != null) target.add(key);
  }
}

function textOrNull(value: unknown) {
  if (value == null) return null;
  const text = String(value);
  return text === "" ? null : text;
}

function asCount(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function isDuplicate(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "ER_DUP_ENTRY";
}

export type MeterHistorySegment = {
  pointId: string;
  model: number;
  meterId: string;
  validFrom: string | null;
  validTo: string | null;
  /** Biên bản thay đồng hồ: chỉ số chốt khi tháo (đoạn cũ) / chỉ số ban đầu khi lắp (đoạn mới), kWh. */
  finalIndex?: number | null;
  initialIndex?: number | null;
};

function indexOrNull(value: unknown) {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export async function loadProjectMeterSegments(projectId: string): Promise<MeterHistorySegment[]> {
  let points: Array<{
    id: string;
    serialNumber: string | null;
    category: string | null;
    deviceSerial: string | null;
  }> = [];
  let historyRows: Array<{
    meterPointId: string;
    category: string | null;
    serialNumber: string;
    validFrom: string | Date | null;
    validTo: string | Date | null;
    finalIndex: string | number | null;
    initialIndex: string | number | null;
  }> = [];
  await ensureMeterReplacementSchema().catch(() => undefined);
  try {
    [points, historyRows] = await Promise.all([
      queryRows<{
        id: string;
        serialNumber: string | null;
        category: string | null;
        deviceSerial: string | null;
      }>(
        `SELECT mp.id, mp.serial_number AS serialNumber, d.category AS category, d.serial_number AS deviceSerial
           FROM meter_points mp
           LEFT JOIN devices d ON d.id = mp.device_id
          WHERE mp.project_id = ?`,
        [projectId],
      ),
      queryRows<{
        meterPointId: string;
        category: string | null;
        serialNumber: string;
        validFrom: string | Date | null;
        validTo: string | Date | null;
        finalIndex: string | number | null;
        initialIndex: string | number | null;
      }>(
        `SELECT meter_point_id AS meterPointId, category, serial_number AS serialNumber,
                DATE_FORMAT(valid_from, '%Y-%m-%d %H:%i:%s') AS validFrom,
                DATE_FORMAT(valid_to, '%Y-%m-%d %H:%i:%s') AS validTo,
                final_index AS finalIndex, initial_index AS initialIndex
           FROM meter_point_history
          WHERE project_id = ?
          ORDER BY valid_from ASC, id ASC`,
        [projectId],
      ).catch(() => []),
    ]);
  } catch (error) {
    console.error("Project gateway match failed", error);
    return [];
  }

  const historyByPoint = new Map<string, typeof historyRows>();
  for (const row of historyRows) {
    const pid = String(row.meterPointId);
    const list = historyByPoint.get(pid) ?? [];
    list.push(row);
    historyByPoint.set(pid, list);
  }

  const segments: MeterHistorySegment[] = [];
  for (const point of points) {
    const pointId = String(point.id);
    const currentModel = modelCodeForCategory(point.category ?? "") ?? 0;
    const currentMeterId = serialToMeterId(point.serialNumber || point.deviceSerial || "");
    const history = historyByPoint.get(pointId) ?? [];

    if (history.length > 0) {
      let hasCurrentActive = false;
      for (const h of history) {
        const hModel = modelCodeForCategory(h.category ?? point.category ?? "") ?? currentModel;
        const hMeterId = serialToMeterId(String(h.serialNumber ?? ""));
        if (!hMeterId) continue;
        const vFrom = h.validFrom ? String(h.validFrom) : null;
        const vTo = h.validTo ? String(h.validTo) : null;
        if (!vTo && hMeterId === currentMeterId) hasCurrentActive = true;
        segments.push({
          pointId,
          model: hModel,
          meterId: hMeterId,
          validFrom: vFrom && vFrom > "2020-01-02 00:00:00" ? vFrom : null,
          validTo: vTo,
          finalIndex: indexOrNull(h.finalIndex),
          initialIndex: indexOrNull(h.initialIndex),
        });
      }
      if (currentMeterId && !hasCurrentActive) {
        const lastTo = history[history.length - 1]?.validTo;
        segments.push({
          pointId,
          model: currentModel,
          meterId: currentMeterId,
          validFrom: lastTo ? String(lastTo) : null,
          validTo: null,
        });
      }
    } else if (currentMeterId) {
      segments.push({
        pointId,
        model: currentModel,
        meterId: currentMeterId,
        validFrom: null,
        validTo: null,
      });
    }
  }
  return segments;
}

async function syncUpstreamDayIfNeeded(day: string) {
  const base = upstreamBaseUrl();
  if (!base || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return;

  const existingJob = daySyncInFlight.get(day);
  if (existingJob) return existingJob;

  const job = (async () => {
    try {
      const bounds = vietnamRangeBounds(day, day);
      if (!bounds) return;

      const dayStartMs = Date.parse(`${bounds.start.replace(" ", "T")}Z`);
      const dayEndMs = Math.min(Date.now() + 15_000, Date.parse(`${bounds.end.replace(" ", "T")}Z`));
      if (!Number.isFinite(dayStartMs) || !Number.isFinite(dayEndMs) || dayStartMs >= dayEndMs) return;

      const bucketRows = await queryRows<RowDataPacket>(
        `SELECT FLOOR(UNIX_TIMESTAMP(received_at) / 900) AS bucket_id,
                COUNT(*) AS cnt
           FROM gateway_samples
          WHERE received_at >= ? AND received_at < ?
            AND packet_number < 1700000000
          GROUP BY bucket_id`,
        [bounds.start, bounds.end],
      ).catch(() => []);

      const bucketCounts = new Map<number, number>();
      for (const row of bucketRows) {
        bucketCounts.set(Number(row.bucket_id), Number(row.cnt));
      }

      const startBucket = Math.floor(dayStartMs / 900_000);
      const endBucket = Math.floor(dayEndMs / 900_000);
      const nowBucket = Math.floor(Date.now() / 900_000);
      const lastSync = syncedUpstreamDays.get(day) ?? 0;

      const bucketsToFetch: number[] = [];
      for (let b = startBucket; b <= endBucket; b++) {
        const cnt = bucketCounts.get(b) ?? 0;
        if (b >= nowBucket) {
          if (Date.now() - lastSync >= 8_000) {
            bucketsToFetch.push(b);
          }
        } else if (cnt < 60 && !syncedEmptyBuckets.has(b)) {
          bucketsToFetch.push(b);
        }
      }

      if (bucketsToFetch.length === 0) return;
      syncedUpstreamDays.set(day, Date.now());

      const batchSize = 8;
      let insertedAny = false;
      const syncedBuckets: number[] = [];
      for (let i = 0; i < bucketsToFetch.length; i += batchSize) {
        const batch = bucketsToFetch.slice(i, i + batchSize);
        const results = await Promise.all(
          batch.map(async (b) => {
            const wStartIso = new Date(b * 900_000).toISOString();
            const wEndIso = new Date((b + 1) * 900_000 - 1).toISOString();
            const url = `${base}/api/gateway/console?from=${encodeURIComponent(wStartIso)}&to=${encodeURIComponent(wEndIso)}`;
            let res = await fetch(url, {
              cache: "no-store",
              headers: upstreamHeaders(),
              signal: AbortSignal.timeout(8000),
            }).catch(() => null);
            if (!res || !res.ok) {
              res = await fetch(url, {
                cache: "no-store",
                headers: upstreamHeaders(),
                signal: AbortSignal.timeout(8000),
              }).catch(() => null);
            }
            if (!res || !res.ok) return { bucket: b, packets: null };
            const body = (await res.json()) as Partial<GatewayConsole>;
            return {
              bucket: b,
              packets: Array.isArray(body.packets) ? body.packets : [],
            };
          }),
        );

        const dayRows: UpstreamSampleRow[] = [];
        for (const { bucket, packets } of results) {
          if (!packets) continue;
          if (packets.length > 0) {
            syncedBuckets.push(bucket);
          }
          if (bucket < nowBucket && packets.length < 60) {
            syncedEmptyBuckets.add(bucket);
          }
          for (const pkt of packets) {
            if (!pkt?.gatewayId || !pkt?.meterId || !pkt?.values) continue;
            if (isDirectGateway(pkt.gatewayId)) continue;
            const { sampledUnix, receivedSql } = upstreamSampleTime(pkt);
            const modelCode = modelCodeForCategory(pkt.meterModel ?? "PM2230") ?? 0;
            const meterIdNum = Number(pkt.meterId);
            const gatewayIdNum = Number(pkt.gatewayId) || 1;
            const packetNum = Number(pkt.packetNumber) || 0;
            const canStoreSample =
              pkt.disposition === "accepted" ||
              (pkt.disposition === "replay" && (pkt.error ?? 0) === 0 && sampledUnix != null && sampledUnix > 0);
            if (!canStoreSample || !Number.isSafeInteger(meterIdNum) || packetNum <= 0) continue;

            dayRows.push({
              gatewayId: gatewayIdNum,
              meterModel: modelCode,
              meterId: meterIdNum,
              packetNumber: packetNum,
              receivedSql,
              sampledUnix,
              isReplay: pkt.isReplay ? 1 : 0,
              error: pkt.error ?? 0,
              valuesJson: JSON.stringify(pkt.values),
            });
          }
        }

        if (dayRows.length > 0) {
          await insertUpstreamSamples(dayRows);
          insertedAny = true;
        }
      }

      if (insertedAny && syncedBuckets.length > 0) {
        resetRollupTails();
        // Chỉ xóa các mẫu tổng hợp thưa (packet_number >= 1700000000) trong đúng các khung 15 phút đã tải thành công bản tin 10s thực
        for (const b of syncedBuckets) {
          const bStartSql = new Date(b * 900_000).toISOString().slice(0, 19).replace("T", " ");
          const bEndSql = new Date((b + 1) * 900_000).toISOString().slice(0, 19).replace("T", " ");
          await emsDb
            .execute(
              `DELETE FROM gateway_samples
                WHERE received_at >= ? AND received_at < ?
                  AND packet_number >= 1700000000`,
              [bStartSql, bEndSql],
            )
            .catch(() => undefined);
        }
        queryEpoch += 1;
      }
    } catch {
      // Ignore background day sync error
    } finally {
      daySyncInFlight.delete(day);
    }
  })();

  daySyncInFlight.set(day, job);
  return job;
}

async function triggerUpstreamSync() {
  if (lastUpstreamSyncAt > 0 && Date.now() - lastUpstreamSyncAt < 8_000) {
    return;
  }
  // Không chờ: bộ lập lịch nền (lib/server-alert-scheduler.ts) đồng bộ mỗi phút.
  void syncFromUpstreamGateway();
}

/** Kỳ ngắn (≤ 2 ngày): kéo đủ bản tin của ngày đó từ upstream trước khi đọc (không có upstream thì bỏ qua). */
async function ensureDaySynced(from: string, to: string) {
  if (!hasUpstream()) return;
  if (Date.parse(to) - Date.parse(from) > 86_400_000) return;
  for (const day of new Set([from, to])) {
    if (syncedUpstreamDays.has(day)) void syncUpstreamDayIfNeeded(day);
    else await syncUpstreamDayIfNeeded(day);
  }
}

/** Đọc giá trị số của bản tin, chỉ lấy các thông số cần. */
function valuePicker(keys?: string[]) {
  if (!keys) return numericValues;
  return (raw: unknown) => {
    const source = jsonField<Record<string, unknown>>(raw, {});
    const values: Record<string, number> = {};
    for (const key of keys) {
      const value = source[key];
      const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
      if (Number.isFinite(number)) values[key] = number;
    }
    return values;
  };
}

export async function getProjectGatewaySeries(
  projectId: string,
  options?: {
    from?: string;
    to?: string;
    limit?: number;
    resolution?: "auto" | "raw";
    after?: string;
    /** Chỉ các điểm đo này (bỏ trống = mọi điểm đo của dự án). */
    points?: string[];
    /** Chỉ các thông số này (bỏ trống = mọi thông số). */
    keys?: string[];
  },
): Promise<ProjectGatewaySample[]> {
  const id = projectId.trim();
  if (!id) return [];
  await ensureGatewaySchema();
  await triggerUpstreamSync();
  // `after`: biểu đồ đang mở chỉ xin phần mẫu mới (thay vì tải lại cả ngày mỗi lần làm mới).
  const afterSql = options?.after && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(options.after)
    ? options.after.replace("T", " ").replace("Z", "").slice(0, 23)
    : null;

  const bounds = options?.from && options?.to ? vietnamRangeBounds(options.from, options.to) : null;
  const spanDays = bounds
    ? Math.max(
        1,
        Math.round(
          (Date.parse(`${bounds.end.replace(" ", "T")}Z`) -
            Date.parse(`${bounds.start.replace(" ", "T")}Z`)) /
            (24 * 3600 * 1000),
        ),
      )
    : 1;

  if (options?.from && options?.to && spanDays <= 2 && !afterSql) await ensureDaySynced(options.from, options.to);

  const cacheKey = `series:${id}:${options?.from ?? ""}:${options?.to ?? ""}:${options?.limit ?? ""}:${options?.resolution ?? "auto"}:${afterSql ?? ""}:${options?.points?.join(",") ?? "*"}:${options?.keys?.join(",") ?? "*"}`;
  const cached = getCachedQuery<ProjectGatewaySample[]>(cacheKey);
  if (cached) return cached;

  const wantedPoints = options?.points ? new Set(options.points) : null;
  const segments = (await loadProjectMeterSegments(id)).filter((seg) => !wantedPoints || wantedPoints.has(seg.pointId));
  const pick = valuePicker(options?.keys);
  const rollupReady = await isRollupReady();
  // Kỳ có ngày đã quá hạn lưu mẫu thô: ngày đó chỉ còn (đủ) ở bảng tổng hợp 15 phút.
  const beyondRawRetention = Boolean(bounds && bounds.start < rawRetentionCutoffWall());

  // Khi xem theo Ngày (spanDays <= 2): trả về 100% mẫu thời gian thật (10s/lần, tối đa 18,000 mẫu).
  // Khi xem theo Tháng hoặc Năm (spanDays > 2): tự động gom nhóm (downsample) trên Server để tránh treo máy & tăng tốc tải.
  let bucketSeconds = 0;
  if (options?.resolution !== "raw" && spanDays > 2) {
    if (spanDays <= 10) bucketSeconds = 600; // 10 phút/điểm (~1,440 điểm)
    else if (spanDays <= 45) bucketSeconds = 1800; // 30 phút/điểm cho chế độ Tháng (~1,488 điểm)
    else if (spanDays <= 120) bucketSeconds = 7200; // 2 giờ/điểm (~1,440 điểm)
    else bucketSeconds = 14400; // 4 giờ/điểm cho chế độ Năm (~2,190 điểm)
  }

  const defaultLimit = spanDays <= 2 ? 18000 : 3000;
  const limit = Math.min(20000, Math.max(1, Math.floor(options?.limit ?? defaultLimit)));
  const samples: ProjectGatewaySample[] = [];

  for (const seg of segments) {
    const startBound =
      bounds && seg.validFrom
        ? bounds.start > seg.validFrom
          ? bounds.start
          : seg.validFrom
        : bounds?.start ?? seg.validFrom;
    const endBound =
      bounds && seg.validTo
        ? bounds.end < seg.validTo
          ? bounds.end
          : seg.validTo
        : bounds?.end ?? seg.validTo;

    if (startBound && endBound && startBound >= endBound) continue;

    const clauses = ["meter_id = ?"];
    const params: Array<string | number> = [seg.meterId];
    if (startBound) {
      clauses.push("received_at >= ?");
      params.push(startBound);
    }
    if (endBound) {
      clauses.push("received_at < ?");
      params.push(endBound);
    }
    if (afterSql) {
      clauses.push("received_at > ?");
      params.push(afterSql);
    }

    let chronological: RowDataPacket[] = [];
    if (rollupReady && startBound && endBound && !afterSql && (bucketSeconds > 0 || beyondRawRetention)) {
      chronological = await seriesRowsFromRollup(
        seg.meterId,
        startBound,
        endBound,
        Math.max(ROLLUP_SECONDS, bucketSeconds),
        limit,
      );
      for (const row of chronological) {
        samples.push({ meterPointId: seg.pointId, at: String(row.at), values: pick(row.values) });
      }
      continue;
    }
    if (bucketSeconds > 0) {
      const bucketRows = await queryRows<RowDataPacket>(
        `SELECT s.received_at, s.values_json, s.is_replay, s.packet_number
           FROM (
             SELECT MAX(id) AS pick_id
               FROM gateway_samples
              WHERE ${clauses.join(" AND ")}
              GROUP BY FLOOR(UNIX_TIMESTAMP(received_at) / ?)
           ) b
           JOIN gateway_samples s ON s.id = b.pick_id
          ORDER BY s.received_at ASC
          LIMIT ${limit}`,
        [...params, bucketSeconds],
      ).catch(() => null);

      if (bucketRows) {
        chronological = bucketRows;
      }
    }

    if (chronological.length === 0 && bucketSeconds === 0) {
      const rows = await queryRows<RowDataPacket>(
        `SELECT received_at, values_json, is_replay, packet_number
           FROM gateway_samples
          WHERE ${clauses.join(" AND ")}
          ORDER BY received_at DESC
          LIMIT ${limit}`,
        params,
      );
      chronological = [...rows].reverse();
    }

    for (const row of chronological) {
      const values = pick(row.values_json);
      const at = receivedAtText(row.received_at);
      samples.push({
        meterPointId: seg.pointId,
        at,
        values,
        ...(row.is_replay == null ? {} : { re: Number(row.is_replay) ? 1 : 0 }),
        ...(row.packet_number == null || !Number.isFinite(Number(row.packet_number))
          ? {}
          : { pn: Number(row.packet_number) }),
      });
    }
  }
  samples.sort((a, b) => a.at.localeCompare(b.at));
  return setCachedQuery(cacheKey, samples, spanDays <= 2 ? 4000 : 12000);
}

/** Điểm đo nào có số liệu trong kỳ và đồng hồ đang gửi những thông số nào (trang Biểu đồ hỏi trước khi tải số liệu). */
export async function getProjectChartIndex(projectId: string, from: string, to: string) {
  const id = projectId.trim();
  const bounds = vietnamRangeBounds(from, to);
  if (!id || !bounds) return { points: [], keys: {} };
  await ensureGatewaySchema();
  await ensureDaySynced(from, to);
  const cacheKey = `index:${id}:${from}:${to}`;
  const cached = getCachedQuery<{ points: string[]; keys: Record<string, string[]> }>(cacheKey);
  if (cached) return cached;
  const points = new Set<string>();
  const keys: Record<string, string[]> = {};
  for (const seg of await loadProjectMeterSegments(id)) {
    const start = seg.validFrom && seg.validFrom > bounds.start ? seg.validFrom : bounds.start;
    const end = seg.validTo && seg.validTo < bounds.end ? seg.validTo : bounds.end;
    if (start >= end) continue;
    let [row] = await queryRows<RowDataPacket>(
      `SELECT values_json AS payload FROM gateway_samples
        WHERE meter_id = ? AND received_at >= ? AND received_at < ? ORDER BY received_at DESC LIMIT 1`,
      [seg.meterId, start, end],
    );
    if (!row && (await isRollupReady())) {
      [row] = await queryRows<RowDataPacket>(
        `SELECT values_last AS payload FROM gateway_rollup_15m
          WHERE meter_id = ? AND bucket_start >= ? AND bucket_start < ? ORDER BY bucket_start DESC LIMIT 1`,
        [seg.meterId, start, end],
      );
    }
    if (!row) continue;
    points.add(seg.pointId);
    keys[seg.pointId] = [...new Set([...(keys[seg.pointId] ?? []), ...Object.keys(numericValues(row.payload))])];
  }
  return setCachedQuery(cacheKey, { points: [...points], keys }, 8000);
}

/** Bản tin mới nhất theo từng điểm đo (đọc `gateway_meter_latest`, fallback `gateway_samples`). */
export async function getProjectGatewayLatest(projectId: string): Promise<ProjectGatewaySample[]> {
  const id = projectId.trim();
  if (!id) return [];
  await ensureGatewaySchema();
  await triggerUpstreamSync();

  const cacheKey = `latest:${id}`;
  const cached = getCachedQuery<ProjectGatewaySample[]>(cacheKey);
  if (cached) return cached;

  let points: Array<{
    id: string;
    serialNumber: string | null;
    category: string | null;
    deviceSerial: string | null;
  }> = [];
  try {
    points = await queryRows(
      `SELECT mp.id, mp.serial_number AS serialNumber, d.category AS category, d.serial_number AS deviceSerial
         FROM meter_points mp
         LEFT JOIN devices d ON d.id = mp.device_id
        WHERE mp.project_id = ?`,
      [id],
    );
  } catch (error) {
    console.error("Project gateway latest match failed", error);
    return [];
  }

  // Bản tin trước lúc gắn đồng hồ vào điểm đo (VD còn thuộc dự án cũ) không phải của điểm đo này.
  const attachFrom = await currentAttachTimes(id);
  const pairs = new Map<string, { model: number; meterId: string; pointIds: string[] }>();
  for (const point of points) {
    const model = modelCodeForCategory(point.category ?? "");
    const meterId = serialToMeterId(point.serialNumber || point.deviceSerial || "");
    if (model == null || !meterId) continue;
    const key = `${model}:${meterId}`;
    const existing = pairs.get(key);
    if (existing) existing.pointIds.push(String(point.id));
    else pairs.set(key, { model, meterId, pointIds: [String(point.id)] });
  }

  const samples: ProjectGatewaySample[] = [];
  const meterIds = [...new Set([...pairs.values()].map((pair) => pair.meterId))];
  const latestByMeter = new Map<string, RowDataPacket>();
  if (meterIds.length) {
    const rows = await queryRows<RowDataPacket>(
      `SELECT meter_id, received_at, DATE_FORMAT(received_at, '%Y-%m-%d %H:%i:%s') AS receivedKey, values_json
         FROM gateway_meter_latest
        WHERE meter_id IN (${meterIds.map(() => "?").join(",")})
        ORDER BY received_at ASC`,
      meterIds,
    ).catch(() => []);
    for (const row of rows) latestByMeter.set(String(row.meter_id), row);
  }
  await Promise.all(
    [...pairs.values()].map(async (pair) => {
      let row: RowDataPacket | undefined = latestByMeter.get(String(Number(pair.meterId)));
      if (!row) {
        [row] = await queryRows<RowDataPacket>(
          `SELECT received_at, DATE_FORMAT(received_at, '%Y-%m-%d %H:%i:%s') AS receivedKey, values_json
             FROM gateway_samples
            WHERE meter_id = ?
            ORDER BY received_at DESC
            LIMIT 1`,
          [pair.meterId],
        ).catch(() => []);
      }
      if (!row) return;
      const values = numericValues(row.values_json);
      const at = receivedAtText(row.received_at);
      const receivedKey = String(row.receivedKey ?? "");
      for (const meterPointId of pair.pointIds) {
        const from = attachFrom.get(meterPointId);
        if (from && receivedKey && receivedKey < from) continue;
        samples.push({ meterPointId, at, values });
      }
    }),
  );
  return setCachedQuery(cacheKey, samples, 3000);
}

export type GatewayDailyEnergy = {
  meterPointId: string;
  day: string;
  firstWh: number;
  lastWh: number;
};

export type GatewayDailySummary = {
  days: GatewayDailyEnergy[];
  latest: ProjectGatewaySample | null;
};

function sqlDateTime(value: Date) {
  return value.toISOString().slice(0, 19).replace("T", " ");
}

export function vietnamRangeBounds(from: string, to: string) {
  const startMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(from);
  const endMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(to);
  if (!startMatch || !endMatch) return null;
  const startDay = Date.UTC(Number(startMatch[1]), Number(startMatch[2]) - 1, Number(startMatch[3]));
  const endDay = Date.UTC(Number(endMatch[1]), Number(endMatch[2]) - 1, Number(endMatch[3]));
  const first = Math.min(startDay, endDay);
  const last = Math.max(startDay, endDay);
  const offset = 7 * 60 * 60 * 1000;
  return {
    start: sqlDateTime(new Date(first - offset)),
    end: sqlDateTime(new Date(last + 24 * 60 * 60 * 1000 - offset)),
  };
}

function vietnamMonthBounds(year: number, month: number) {
  const from = `${year}-${String(month).padStart(2, "0")}-01`;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const to = `${year}-${String(month).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
  return vietnamRangeBounds(from, to);
}

/** Các đoạn đồng hồ (serial + khoảng hiệu lực) của từng điểm đo trong dự án. */
export function getProjectMeterSegments(projectId: string) {
  return loadProjectMeterSegments(projectId);
}

/**
 * Thời điểm (UTC "YYYY-MM-DD HH:MM:SS") đồng hồ hiện tại được gắn vào từng điểm đo. Dữ liệu trước mốc này
 * không thuộc điểm đo. Điểm đo không có mốc (gắn từ trước khi hệ thống ghi lịch sử) thì không có trong map.
 */
export async function currentAttachTimes(projectId: string) {
  const result = new Map<string, string>();
  for (const seg of await loadProjectMeterSegments(projectId).catch(() => [] as MeterHistorySegment[])) {
    if (!seg.validTo && seg.validFrom) result.set(seg.pointId, seg.validFrom);
  }
  return result;
}

/**
 * Chuỗi giá trị 30 phút của vài thông số theo từng điểm đo. Cùng cách lấy mẫu với getProjectGatewaySeries (chế độ tháng)
 * nhưng chỉ đọc đúng thông số cần dùng, không tải cả bản tin.
 */
export async function getProjectParamSeries(
  projectId: string,
  wanted: { pointId: string; keys: string[] }[],
  from: string,
  to: string,
): Promise<Map<string, { at: string; values: Record<string, number> }[]>> {
  const result = new Map<string, { at: string; values: Record<string, number> }[]>();
  const bounds = vietnamRangeBounds(from, to);
  if (!bounds || !wanted.length) return result;
  await ensureGatewaySchema();
  const keysOf = new Map(wanted.map((item) => [item.pointId, item.keys]));

  if (!(await isRollupReady())) {
    for (const sample of await getProjectGatewaySeries(projectId, { from, to })) {
      const keys = keysOf.get(sample.meterPointId);
      if (!keys) continue;
      const values = Object.fromEntries(keys.filter((key) => key in sample.values).map((key) => [key, sample.values[key]]));
      const list = result.get(sample.meterPointId) ?? [];
      list.push({ at: sample.at, values });
      result.set(sample.meterPointId, list);
    }
    return result;
  }

  for (const seg of await loadProjectMeterSegments(projectId)) {
    const keys = keysOf.get(seg.pointId);
    if (!keys?.length) continue;
    const start = seg.validFrom && seg.validFrom > bounds.start ? seg.validFrom : bounds.start;
    const end = seg.validTo && seg.validTo < bounds.end ? seg.validTo : bounds.end;
    if (start >= end) continue;
    const buckets = await loadRollupParams(seg.meterId, start, end, keys);
    const picked = new Map<number, (typeof buckets)[number]>();
    for (const bucket of buckets) {
      picked.set(Math.floor(Date.parse(`${bucket.bucketStart.replace(" ", "T")}Z`) / 1_800_000), bucket);
    }
    const list = result.get(seg.pointId) ?? [];
    for (const bucket of picked.values()) list.push({ at: bucket.lastAt.slice(0, 19).replace(" ", "T"), values: bucket.values });
    result.set(seg.pointId, list);
  }
  for (const list of result.values()) list.sort((a, b) => a.at.localeCompare(b.at));
  return result;
}

type EnergyMode = "day" | 15 | 30;

function pad2(value: number) {
  return String(value).padStart(2, "0");
}

/** Khoá ngày / khung giờ Việt Nam → giờ tường UTC của đầu khoá (dùng cho dữ liệu không có bảng tổng hợp). */
function vietnamKeyToWall(key: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/.exec(key);
  if (!match) return null;
  const ms = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4] ?? 0),
    Number(match[5] ?? 0),
  ) - 7 * 3600_000;
  return sqlDateTime(new Date(ms));
}

/**
 * Bảng tổng hợp 15 phút chỉ cập nhật mỗi phút: cộng thêm các bản tin mới hơn bản tin cuối đã tổng hợp để tổng điện
 * năng theo kịp số mẫu đang xem (không trễ ~1 phút). Chỉ nối khi chỉ số tăng đều; gặp chỉ số tụt (reset / nhiễu) thì
 * dừng, để lượt tổng hợp kế tiếp xử lý.
 */
async function appendRawTail(
  seg: MeterHistorySegment,
  segment: number,
  buckets: Array<{ bucketStart: string; lastAt: string; epaedLast: number | null }>,
  startBound: string,
  endBound: string,
  mode: EnergyMode,
  entries: RegisterEntry[],
) {
  let lastAt = "";
  for (const bucket of buckets) if (bucket.lastAt > lastAt) lastAt = bucket.lastAt;
  const after = lastAt && lastAt > startBound ? lastAt : startBound;
  if (after >= endBound) return;
  const tail = await loadRawEpaedTail(seg.meterId, after, endBound).catch(() => []);
  if (!tail.length) return;
  const keyOf = (bucketWall: string) => {
    const { day, hour, minute } = vietnamParts(bucketWall);
    return mode === "day" ? day : `${day} ${pad2(hour)}:${pad2(minute - (minute % mode))}`;
  };
  const lastEntry = entries.length ? entries[entries.length - 1] : null;
  let previous = lastEntry ? lastEntry.last : null;
  let current: RegisterEntry | null = null;
  for (const sample of tail) {
    if (previous != null && sample.epaed < previous) break;
    const bucketAt = sample.bucket.slice(0, 19);
    if (lastEntry && !current && lastEntry.at === bucketAt) {
      // Cùng khung với khung tổng hợp cuối: kéo dài khung đó.
      if (lastEntry.gain != null) lastEntry.gain += sample.epaed - lastEntry.last;
      lastEntry.last = sample.epaed;
    } else if (current && current.at === bucketAt) {
      current.last = sample.epaed;
    } else {
      current = { at: bucketAt, key: keyOf(bucketAt), first: sample.epaed, last: sample.epaed, meterId: seg.meterId, segment };
      entries.push(current);
    }
    previous = sample.epaed;
  }
}

/** Các khung chỉ số EPaed của một đoạn đồng hồ: khung 15 phút của bảng tổng hợp, hoặc ngày / khung từ bảng mẫu gốc. */
async function energyEntriesForSegment(
  seg: MeterHistorySegment,
  segment: number,
  startBound: string,
  endBound: string,
  useRollup: boolean,
  mode: EnergyMode,
): Promise<RegisterEntry[]> {
  if (useRollup) {
    const buckets = await loadRollupBuckets(seg.meterId, startBound, endBound);
    const entries: RegisterEntry[] = [];
    for (const bucket of buckets) {
      if (bucket.epaedFirst == null || bucket.epaedLast == null) continue;
      const { day, hour, minute } = vietnamParts(bucket.bucketStart);
      const key = mode === "day" ? day : `${day} ${pad2(hour)}:${pad2(minute - (minute % mode))}`;
      entries.push({
        at: bucket.bucketStart,
        key,
        first: bucket.epaedFirst,
        last: bucket.epaedLast,
        meterId: seg.meterId,
        segment,
        ...(bucket.epaedGain != null ? { gain: bucket.epaedGain, innerReset: bucket.reset } : {}),
      });
    }
    await appendRawTail(seg, segment, buckets, startBound, endBound, mode, entries);
    return entries;
  }

  // Luôn đọc theo khung nhỏ (15 phút khi xem theo ngày): chỉ một cặp đầu / cuối của cả ngày
  // thì không đủ căn cứ nhận ra chỗ thay đồng hồ / reset nằm ở đâu trong ngày.
  const slotMinutes = mode === "day" ? 15 : mode;
  const rows = await queryRows<RowDataPacket>(
    `SELECT slot_vn AS key_vn,
            MAX(CASE WHEN rn_asc = 1 THEN epaed END) AS first_wh,
            MAX(CASE WHEN rn_desc = 1 THEN epaed END) AS last_wh
       FROM (
         SELECT slot_vn,
                epaed,
                ROW_NUMBER() OVER (PARTITION BY slot_vn ORDER BY received_at ASC) AS rn_asc,
                ROW_NUMBER() OVER (PARTITION BY slot_vn ORDER BY received_at DESC) AS rn_desc
           FROM (
             SELECT DATE_FORMAT(
                      DATE_SUB(
                        DATE_ADD(received_at, INTERVAL 7 HOUR),
                        INTERVAL MOD(MINUTE(DATE_ADD(received_at, INTERVAL 7 HOUR)), ${slotMinutes}) MINUTE
                      ),
                      '%Y-%m-%d %H:%i'
                    ) AS slot_vn,
                    CAST(JSON_UNQUOTE(JSON_EXTRACT(values_json, '$.EPaed')) AS DECIMAL(18,6)) AS epaed,
                    received_at,
                    id
               FROM gateway_samples
              WHERE meter_id = ?
                AND received_at >= ? AND received_at < ?
                AND JSON_EXTRACT(values_json, '$.EPaed') IS NOT NULL
                AND CAST(JSON_UNQUOTE(JSON_EXTRACT(values_json, '$.EPaed')) AS DECIMAL(18,6)) > 0
           ) stamped
       ) ranked
      WHERE rn_asc = 1 OR rn_desc = 1
      GROUP BY slot_vn
      ORDER BY slot_vn`,
    [seg.meterId, startBound, endBound],
  );
  const entries: RegisterEntry[] = [];
  for (const row of rows) {
    const slotKey = String(row.key_vn ?? "");
    const at = vietnamKeyToWall(slotKey);
    const key = mode === "day" ? slotKey.slice(0, 10) : slotKey;
    const first = Number(row.first_wh);
    const last = Number(row.last_wh);
    if (!at || !Number.isFinite(first) || !Number.isFinite(last)) continue;
    entries.push({ at, key, first, last, meterId: seg.meterId, segment });
  }
  return entries;
}

/** Một lần thay đồng hồ trong kỳ đang xem (biên bản hoặc tự phát hiện) — báo cáo dùng để ghi chú chỉ số. */
export type GatewayMeterSwap = {
  meterPointId: string;
  /** Giờ tường UTC. */
  at: string;
  oldSerial: string;
  newSerial: string;
  finalIndex: number | null;
  initialIndex: number | null;
  /** true: hệ thống tự phát hiện (chưa có biên bản). */
  auto: boolean;
};

/** Đọc lùi thêm trước số đọc cuối cùng trước kỳ, để bản tin nhiễu đơn lẻ không thành số đầu kỳ. */
const CARRY_CONTEXT_MS = 2 * 3600_000;
/** Chưa có bảng tổng hợp: chỉ tìm số đọc trước kỳ trong ngần ấy ngày của bảng mẫu gốc. */
const CARRY_RAW_DAYS = 90;

/** Vài khung chỉ số cuối cùng của điểm đo ngay trước `start` (từ đoạn đồng hồ gần nhất có số liệu). */
async function energyEntriesBefore(
  segments: MeterHistorySegment[],
  start: string,
  useRollup: boolean,
  mode: EnergyMode,
): Promise<RegisterEntry[]> {
  const shift = (wall: string, ms: number) => sqlDateTime(new Date(Date.parse(`${wall.slice(0, 19).replace(" ", "T")}Z`) - ms));
  for (let index = segments.length - 1; index >= 0; index--) {
    const seg = segments[index];
    if (seg.validFrom && seg.validFrom >= start) continue;
    const end = seg.validTo && seg.validTo < start ? seg.validTo : start;
    let lastAt: string | null;
    if (useRollup) {
      lastAt = await lastEpaedBucketBefore(seg.meterId, end);
    } else {
      const rows = await queryRows<RowDataPacket>(
        `SELECT received_at
           FROM gateway_samples
          WHERE meter_id = ? AND received_at >= ? AND received_at < ?
            AND JSON_EXTRACT(values_json, '$.EPaed') IS NOT NULL
          ORDER BY received_at DESC
          LIMIT 1`,
        [seg.meterId, shift(end, CARRY_RAW_DAYS * 86_400_000), end],
      );
      lastAt = rows[0] ? receivedAtText(rows[0].received_at).slice(0, 19).replace("T", " ") : null;
    }
    if (!lastAt) continue;
    const context = shift(lastAt, CARRY_CONTEXT_MS);
    const from = seg.validFrom && seg.validFrom > context ? seg.validFrom : context;
    if (from >= end) continue;
    const entries = await energyEntriesForSegment(seg, index, from, end, useRollup, mode);
    // Khung chứa mốc bắt đầu đoạn được làm tròn xuống: vẫn là số liệu trước kỳ.
    const before = entries.filter((entry) => entry.at < start);
    if (before.length) return before;
  }
  return [];
}

/**
 * Chỉ số điện năng của từng điểm đo trong kỳ, đã ghép các đồng hồ (thay / reset) thành chuỗi liên tục.
 * Xem lib/meter-continuity.ts.
 */
async function loadProjectEnergyStreams(
  projectId: string,
  bounds: { start: string; end: string },
  mode: EnergyMode,
) {
  const segments = await loadProjectMeterSegments(projectId);
  const useRollup = await isRollupReady();
  const segmentsByPoint = new Map<string, MeterHistorySegment[]>();
  for (const seg of segments) {
    const list = segmentsByPoint.get(seg.pointId) ?? [];
    list.push(seg);
    segmentsByPoint.set(seg.pointId, list);
  }

  const points: Array<{ pointId: string; entries: NormalizedEntry[]; before: NormalizedEntry[] }> = [];
  const swaps: GatewayMeterSwap[] = [];
  let latest: ProjectGatewaySample | null = null;

  for (const [pointId, pointSegments] of segmentsByPoint) {
    const loaded = await Promise.all(
      pointSegments.map(async (seg, index) => {
        const startBound = seg.validFrom && seg.validFrom > bounds.start ? seg.validFrom : bounds.start;
        const endBound = seg.validTo && seg.validTo < bounds.end ? seg.validTo : bounds.end;
        if (startBound >= endBound) return { entries: [] as RegisterEntry[], latestRow: null as RowDataPacket | null };
        const [entries, latestRows] = await Promise.all([
          energyEntriesForSegment(seg, index, startBound, endBound, useRollup, mode),
          !seg.validTo
            ? queryRows<RowDataPacket>(
                `SELECT received_at, values_json
                   FROM gateway_samples
                  WHERE meter_id = ?
                  ORDER BY received_at DESC
                  LIMIT 1`,
                [seg.meterId],
              )
            : Promise.resolve([] as RowDataPacket[]),
        ]);
        return { entries, latestRow: latestRows[0] ?? null };
      }),
    );

    // Đồng hồ dùng lại serial cũ: khung chứa mốc thay thuộc cả hai đoạn — chỉ giữ một lần.
    const seen = new Set<string>();
    const entries: RegisterEntry[] = [];
    for (const item of loaded) {
      for (const entry of item.entries) {
        const key = `${entry.meterId}|${entry.at}`;
        if (seen.has(key)) continue;
        seen.add(key);
        entries.push(entry);
      }
      if (item.latestRow) {
        const sample = {
          meterPointId: pointId,
          at: receivedAtText(item.latestRow.received_at),
          values: numericValues(item.latestRow.values_json),
        };
        if (!latest || sample.at > latest.at) latest = sample;
      }
    }
    entries.sort((a, b) => a.segment - b.segment || a.at.localeCompare(b.at));
    const lead =
      entries.length ? await energyEntriesBefore(pointSegments, bounds.start, useRollup, mode) : [];

    const events: MeterSwapEvent[] = [];
    for (let index = 1; index < pointSegments.length; index++) {
      const previous = pointSegments[index - 1];
      const current = pointSegments[index];
      const at = current.validFrom ?? previous.validTo;
      if (!at) continue;
      events.push({
        at,
        toSegment: index,
        sameMeter: previous.meterId === current.meterId,
        finalIndex: previous.finalIndex ?? null,
        initialIndex: current.initialIndex ?? null,
      });
      if (at >= bounds.start && at < bounds.end) {
        swaps.push({
          meterPointId: pointId,
          at,
          oldSerial: previous.meterId,
          newSerial: current.meterId,
          finalIndex: previous.finalIndex ?? null,
          initialIndex: current.initialIndex ?? null,
          auto: false,
        });
      }
    }

    // Ghép chung với các khung trước kỳ để lần thay đồng hồ / reset nằm giữa hai bên vẫn được nối đúng.
    const stream = normalizeRegisterStream([...lead, ...entries], events, lead[0]?.at ?? bounds.start);
    const normalized = {
      before: stream.entries.slice(0, lead.length),
      entries: stream.entries.slice(lead.length),
      detected: stream.detected.filter((reset) => reset.at >= bounds.start),
    };
    for (const reset of normalized.detected) {
      swaps.push({
        meterPointId: pointId,
        at: reset.at,
        oldSerial: reset.meterId,
        newSerial: reset.meterId,
        finalIndex: reset.before,
        initialIndex: reset.after,
        auto: true,
      });
    }
    if (normalized.detected.length) {
      void recordResetSuspects(projectId, pointId, normalized.detected).catch((error) => {
        console.error("Record meter reset suspects failed", error);
      });
    }
    points.push({ pointId, entries: normalized.entries, before: normalized.before });
  }
  swaps.sort((a, b) => a.at.localeCompare(b.at));
  return { points, latest: latest as ProjectGatewaySample | null, swaps };
}

async function queryProjectGatewayDaily(
  projectId: string,
  bounds: { start: string; end: string },
): Promise<GatewayDailySummary> {
  const empty = { days: [], latest: null };
  const id = projectId.trim();
  if (!id) return empty;
  await ensureGatewaySchema();
  await triggerUpstreamSync();

  const cacheKey = `daily:${id}:${bounds.start}:${bounds.end}`;
  const cached = getCachedQuery<GatewayDailySummary>(cacheKey);
  if (cached) return cached;

  const { points, latest } = await loadProjectEnergyStreams(id, bounds, "day");
  const days: GatewayDailyEnergy[] = [];
  for (const point of points) {
    // Chỉ số đầu ngày nối tiếp chỉ số cuối cùng trước đó (ngày trước / trước kỳ), để phần điện năng dồn lại qua nửa đêm
    // hoặc sau khi mất kết nối được tính vào ngày có số liệu trở lại, như cách tính theo khung giờ.
    let previous: number | null = null;
    for (const [, group] of aggregateNormalized(point.before)) previous = Math.max(group.lastWh, group.firstWh);
    for (const [day, group] of aggregateNormalized(point.entries)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      // Chỉ số đã nối liên tục qua các lần thay đồng hồ; phần tụt chưa đủ căn cứ (nhiễu) không tính âm.
      const lastWh = Math.max(group.lastWh, group.firstWh);
      const firstWh: number = previous != null && previous <= lastWh ? previous : group.firstWh;
      days.push({ meterPointId: point.pointId, day, firstWh, lastWh });
      previous = lastWh;
    }
  }
  days.sort((a, b) => a.day.localeCompare(b.day));
  return setCachedQuery(cacheKey, { days, latest }, 8000);
}

export async function getProjectGatewayDailyEnergy(
  projectId: string,
  year: number,
  month: number,
): Promise<GatewayDailySummary> {
  if (!projectId.trim() || !Number.isInteger(year) || month < 1 || month > 12) {
    return { days: [], latest: null };
  }
  const bounds = vietnamMonthBounds(year, month);
  if (!bounds) return { days: [], latest: null };
  return queryProjectGatewayDaily(projectId, bounds);
}

export async function getProjectGatewayDailyRange(
  projectId: string,
  from: string,
  to: string,
): Promise<GatewayDailySummary> {
  const bounds = vietnamRangeBounds(from, to);
  if (!bounds) return { days: [], latest: null };
  return queryProjectGatewayDaily(projectId, bounds);
}

export type GatewayEnergySlot = {
  meterPointId: string;
  meterId?: string;
  day: string;
  hour: number;
  minute: number;
  /** Chỉ số quy đổi (liên tục qua các lần thay đồng hồ) — dùng để tính điện năng. */
  firstWh: number;
  lastWh: number;
  /** Chỉ số thực trên mặt đồng hồ — dùng để hiển thị trong báo cáo. */
  rawFirstWh: number;
  rawLastWh: number;
  /**
   * Chỉ khung ĐẦU TIÊN của điểm đo trong kỳ: chỉ số cuối cùng ngay trước kỳ (kWh) và khung chứa nó (giờ lưu UTC).
   * Nhờ đó phần điện năng dồn lại qua ranh giới kỳ (mất kết nối qua đêm…) không bị bỏ sót.
   */
  carryKwh?: number;
  /** Như carryKwh nhưng là chỉ số thực trên mặt đồng hồ; không có nếu giữa hai lần đọc đã thay đồng hồ. */
  carryRawKwh?: number;
  carryAt?: string;
};

export type GatewayEnergySlotSummary = {
  slots: GatewayEnergySlot[];
  latest: ProjectGatewaySample | null;
  /** Các lần thay đồng hồ / reset chỉ số trong kỳ. */
  swaps: GatewayMeterSwap[];
};

export async function getProjectGatewayEnergySlots(
  projectId: string,
  from: string,
  to: string,
  slotMinutes: 15 | 30 = 30,
): Promise<GatewayEnergySlotSummary> {
  const empty = { slots: [], latest: null, swaps: [] };
  const bounds = vietnamRangeBounds(from, to);
  const id = projectId.trim();
  if (!id || !bounds) return empty;
  await ensureGatewaySchema();
  await triggerUpstreamSync();

  const cacheKey = `slots:${id}:${bounds.start}:${bounds.end}:${slotMinutes}`;
  const cached = getCachedQuery<GatewayEnergySlotSummary>(cacheKey);
  if (cached) return cached;

  const { points, latest, swaps } = await loadProjectEnergyStreams(id, bounds, slotMinutes);
  const slots: GatewayEnergySlot[] = [];
  const toSlots = (pointId: string, entries: NormalizedEntry[]) => {
    const out: GatewayEnergySlot[] = [];
    for (const [key, group] of aggregateNormalized(entries)) {
      const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2})$/.exec(key);
      if (!match) continue;
      out.push({
        meterPointId: pointId,
        meterId: group.meterId,
        day: match[1],
        hour: Number(match[2]),
        minute: Number(match[3]),
        firstWh: group.firstWh,
        lastWh: group.lastWh,
        rawFirstWh: group.rawFirstWh,
        rawLastWh: group.rawLastWh,
      });
    }
    return out;
  };
  for (const point of points) {
    const own = toSlots(point.pointId, point.entries);
    const before = toSlots(point.pointId, point.before);
    const last = before[before.length - 1];
    if (own.length && last) {
      const walked = walkEnergySlots(before, () => "x", { energy: () => {} });
      const first = own[0];
      const rawLast = registerToKwh(last.rawLastWh);
      own[0] = {
        ...first,
        carryKwh: walked.lastIndexKwh,
        carryAt: slotStoredAt(last.day, last.hour, last.minute),
        ...(first.meterId === last.meterId && registerToKwh(first.rawFirstWh) >= rawLast ? { carryRawKwh: rawLast } : {}),
      };
    }
    // Không dùng push(...own): cả năm có hàng chục nghìn khung.
    for (const slot of own) slots.push(slot);
  }
  return setCachedQuery(cacheKey, { slots, latest, swaps }, 8000);
}

function bareSerial(value: string) {
  return value.trim().replace(/^SN:\s*/i, "").trim();
}

type SerialHold = "paused" | "maintenance";
let serialHoldCache: { at: number; holds: Map<string, SerialHold> } | null = null;

/**
 * Trạng thái dự án áp lên từng serial đồng hồ (lấy mức nhẹ nhất nếu serial gắn ở nhiều dự án):
 * - "paused" (Tạm dừng): không ghi số liệu mới, không cảnh báo.
 * - "maintenance" (Bảo trì): vẫn ghi số liệu, không ghi cảnh báo của thiết bị.
 * Serial còn gắn ở một dự án đang Hoạt động thì không bị giữ. Cache 15 giây để không truy vấn mỗi bản tin.
 */
async function serialHolds(): Promise<Map<string, SerialHold>> {
  if (serialHoldCache && Date.now() - serialHoldCache.at < 15_000) return serialHoldCache.holds;
  const version = registryVersion;
  const rows = await queryRows<RowDataPacket>(
    `SELECT COALESCE(NULLIF(TRIM(mp.serial_number), ''), TRIM(d.serial_number)) AS serial, p.status AS status
       FROM meter_points mp
       JOIN projects p ON p.id = mp.project_id
       LEFT JOIN devices d ON d.id = mp.device_id`,
  ).catch(() => [] as RowDataPacket[]);
  const rank = { active: 0, maintenance: 1, paused: 2 } as const;
  const level = new Map<string, number>();
  for (const row of rows) {
    const serial = bareSerial(String(row.serial ?? ""));
    if (!serial) continue;
    const status = String(row.status ?? "");
    const r = status === "paused" ? rank.paused : status === "maintenance" ? rank.maintenance : rank.active;
    level.set(serial, Math.min(level.get(serial) ?? r, r));
  }
  const holds = new Map<string, SerialHold>();
  for (const [serial, r] of level) {
    if (r === rank.paused) holds.set(serial, "paused");
    else if (r === rank.maintenance) holds.set(serial, "maintenance");
  }
  if (version === registryVersion) serialHoldCache = { at: Date.now(), holds };
  return holds;
}

const REGISTRY_TTL_MS = 15_000;
/** Serial lạ: đọc lại danh sách ngay (có thể vừa khai báo ở tiến trình khác), nhưng không quá mỗi 3 giây một lần. */
const REGISTRY_MISS_MS = 3_000;
let registryCache: { at: number; serials: Set<string> } | null = null;
let registryVersion = 0;

/** Gọi khi thêm / sửa / xoá đồng hồ, điểm đo, dự án: bản tin kế tiếp dùng ngay danh sách mới. */
export function invalidateMeterRegistry() {
  registryVersion += 1;
  registryCache = null;
  serialHoldCache = null;
}

/** Serial đã khai báo ở danh mục đồng hồ hoặc ở điểm đo chưa (danh sách nhớ 15 giây, không hỏi database mỗi bản tin). */
async function meterIsRegistered(packet: NormalizedPacket) {
  const serial = bareSerial(packet.meterId).toLowerCase();
  if (!serial) return false;
  const age = registryCache ? Date.now() - registryCache.at : Number.POSITIVE_INFINITY;
  if (registryCache && age < REGISTRY_TTL_MS && (registryCache.serials.has(serial) || age < REGISTRY_MISS_MS)) {
    return registryCache.serials.has(serial);
  }
  const version = registryVersion;
  const rows = await queryRows<RowDataPacket>(
    `SELECT serial_number AS serial FROM devices WHERE serial_number IS NOT NULL
     UNION
     SELECT serial_number FROM meter_points WHERE serial_number IS NOT NULL`,
  );
  const serials = new Set(rows.map((row) => bareSerial(String(row.serial)).toLowerCase()).filter(Boolean));
  if (version === registryVersion) registryCache = { at: Date.now(), serials };
  return serials.has(serial);
}

function modelCodeForCategory(category: string) {
  const name = category.trim().toLowerCase();
  if (!name) return 0;
  // Upstream cũ gửi meterModel là mã số thô ("1") hoặc "MODEL_1" khi chưa có tên: giữ đúng mã MM,
  // không quy về 0 (= PM2230) để tên model hiển thị theo danh mục.
  if (/^\d+$/.test(name)) return Number(name);
  const prefixed = /^model_(\d+)$/.exec(name);
  if (prefixed) return Number(prefixed[1]);
  for (const [code, label] of Object.entries(METER_MODEL_BY_CODE)) {
    if (label.toLowerCase() === name) return Number(code);
  }
  return 0;
}

/** Điểm đo còn “online” nếu bản tin gần nhất trong cửa sổ này. */
const METER_ONLINE_MS = 15 * 60 * 1000;

export type ProjectListTelemetry = {
  projectId: string;
  loadKw: number;
  co2Day: number;
  meterCount: number;
  onlineCount: number;
  hasGatewayData: boolean;
};

function powerKwFromValues(values: Record<string, number>) {
  if (Number.isFinite(values.Papt)) return Math.max(0, values.Papt);
  const phases = [values.Papa, values.Papb, values.Papc].filter((v) => Number.isFinite(v));
  if (phases.length) return Math.max(0, phases.reduce((sum, v) => sum + v, 0));
  return 0;
}

/** Telemetry cho danh sách dự án: phụ tải (Papt), GHG, trạng thái điểm đo. */
export async function getProjectsListTelemetry(): Promise<ProjectListTelemetry[]> {
  await ensureGatewaySchema();
  void syncFromUpstreamGateway();

  const meterRows = await queryRows<{
    projectId: string;
    pointId: string;
    serialNumber: string | null;
    category: string | null;
    deviceSerial: string | null;
  }>(
    `SELECT mp.project_id AS projectId, mp.id AS pointId,
            mp.serial_number AS serialNumber, d.category AS category,
            d.serial_number AS deviceSerial
       FROM meter_points mp
       LEFT JOIN devices d ON d.id = mp.device_id`,
  ).catch(() => []);

  const ghgRows = await queryRows<{ projectId: string; tons: number | string | null }>(
    `SELECT project_id AS projectId, tons_co2e AS tons
       FROM ghg_emission_sources`,
  ).catch(() => []);

  const byProject = new Map<
    string,
    {
      meterCount: number;
      /** gatewayKey → số điểm đo gắn serial đó trong dự án */
      gatewayKeys: Map<string, { model: number; meterId: string; pointCount: number }>;
    }
  >();

  for (const row of meterRows) {
    const projectId = String(row.projectId);
    let bucket = byProject.get(projectId);
    if (!bucket) {
      bucket = { meterCount: 0, gatewayKeys: new Map() };
      byProject.set(projectId, bucket);
    }
    bucket.meterCount += 1;
    const model = modelCodeForCategory(row.category ?? "");
    const meterId = serialToMeterId(row.serialNumber || row.deviceSerial || "");
    if (model == null || !meterId) continue;
    const key = `${model}:${meterId}`;
    const existing = bucket.gatewayKeys.get(key);
    if (existing) existing.pointCount += 1;
    else bucket.gatewayKeys.set(key, { model, meterId, pointCount: 1 });
  }

  const co2ByProject = new Map<string, number>();
  for (const row of ghgRows) {
    const projectId = String(row.projectId);
    const tons = Number(row.tons);
    if (!Number.isFinite(tons)) continue;
    co2ByProject.set(projectId, (co2ByProject.get(projectId) ?? 0) + tons);
  }

  const latestCache = new Map<string, { values: Record<string, number>; receivedAtMs: number }>();
  const uniqueKeys = new Map<string, { model: number; meterId: string }>();
  for (const bucket of byProject.values()) {
    for (const [key, pair] of bucket.gatewayKeys) {
      uniqueKeys.set(key, { model: pair.model, meterId: pair.meterId });
    }
  }

  await Promise.all(
    [...uniqueKeys.entries()].map(async ([key, pair]) => {
      const rows = await queryRows<RowDataPacket>(
        `SELECT received_at, values_json
           FROM gateway_meter_latest
          WHERE meter_id = ?
          ORDER BY received_at DESC
          LIMIT 1`,
        [pair.meterId],
      ).catch(() => []);
      const row = rows[0];
      if (!row) return;
      const at = receivedAtText(row.received_at);
      const ms = Date.parse(at.endsWith("Z") ? at : `${at}Z`);
      latestCache.set(key, {
        values: numericValues(row.values_json),
        receivedAtMs: Number.isFinite(ms) ? ms : 0,
      });
    }),
  );

  const now = Date.now();
  const projectIds = new Set<string>([
    ...byProject.keys(),
    ...co2ByProject.keys(),
  ]);

  // Đảm bảo mọi dự án trong bảng projects đều có dòng (kể cả chưa có điểm đo).
  const projectIdRows = await queryRows<{ id: string }>(`SELECT id FROM projects`).catch(() => []);
  for (const row of projectIdRows) projectIds.add(String(row.id));

  return [...projectIds].map((projectId) => {
    const bucket = byProject.get(projectId);
    let loadKw = 0;
    let onlineCount = 0;
    let hasGatewayData = false;
    if (bucket) {
      for (const [key, pair] of bucket.gatewayKeys) {
        const latest = latestCache.get(key);
        if (!latest) continue;
        hasGatewayData = true;
        loadKw += powerKwFromValues(latest.values);
        if (latest.receivedAtMs > 0 && now - latest.receivedAtMs <= METER_ONLINE_MS) {
          onlineCount += pair.pointCount;
        }
      }
    }
    return {
      projectId,
      loadKw: Math.round(loadKw * 10) / 10,
      co2Day: Math.round((co2ByProject.get(projectId) ?? 0) * 100) / 100,
      meterCount: bucket?.meterCount ?? 0,
      onlineCount,
      hasGatewayData,
    };
  });
}

function serialToMeterId(serial: string) {
  const text = serial.trim().replace(/^SN:\s*/i, "");
  return /^\d+$/.test(text) ? text : null;
}

function numericValues(raw: unknown) {
  const source = jsonField<Record<string, unknown>>(raw, {});
  const values: Record<string, number> = {};
  for (const [key, value] of Object.entries(source)) {
    const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
    if (Number.isFinite(number)) values[key] = number;
  }
  return values;
}

/** created_at của gateway_alarms (ISO UTC dạng chuỗi) → "YYYY-MM-DD HH:MM:SS" để so với mốc gắn đồng hồ. */
function toUtcKey(value: unknown) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 19).replace("T", " ");
  return String(value ?? "").replace("T", " ").replace(/Z$/, "").slice(0, 19);
}

function receivedAtText(value: unknown) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const pad = (part: number) => String(part).padStart(2, "0");
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}T${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`;
  }
  const text = String(value ?? "");
  return text.includes("T") ? text : text.replace(" ", "T");
}

export type { PacketNumber };

/* ---------------- Đọc từ bảng tổng hợp 15 phút (lib/server-gateway-rollup.ts) ---------------- */

/** Chuỗi mẫu đã gom nhóm cho biểu đồ nhiều ngày: giá trị cuối của mỗi khung bucketSeconds. */
async function seriesRowsFromRollup(
  meterId: string,
  startWall: string,
  endWall: string,
  bucketSeconds: number,
  limit: number,
) {
  const buckets = await loadRollupBuckets(meterId, startWall, endWall, { withValues: true });
  const picked = new Map<number, (typeof buckets)[number]>();
  for (const bucket of buckets) {
    const ms = Date.parse(`${bucket.bucketStart.replace(" ", "T")}Z`);
    picked.set(Math.floor(ms / 1000 / bucketSeconds), bucket);
  }
  return [...picked.values()].slice(-limit).map(
    (bucket) =>
      ({
        at: bucket.lastAt.slice(0, 19).replace(" ", "T"),
        values: bucket.valuesLast,
      }) as unknown as RowDataPacket,
  );
}
