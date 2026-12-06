import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { RowDataPacket } from "mysql2";
import { emsDb, queryRows } from "@/lib/server-db";

/**
 * Mã xác thực bản tin MAC (firmware PV1.0 mới):
 *   MAC = HMAC-SHA256(khoá mạng, toàn bộ JSON đã có trường CRC và dấu } cuối), lấy 16 byte đầu = 32 ký tự hex,
 *   rồi chèn `,"MAC":"…"` ngay trước dấu } cuối.
 * Khoá dùng chung cho mọi gateway, lưu trong database (bảng gateway_settings), KHÔNG ghi trong mã nguồn.
 *
 * Chế độ:
 *  - off: không kiểm (chỉ bỏ trường MAC trước khi tính CRC).
 *  - verify: bản tin có MAC phải đúng; bản tin chưa có MAC (firmware cũ) vẫn nhận.
 *  - required: chỉ nhận bản tin có MAC đúng.
 */
export type MacMode = "off" | "verify" | "required";
export type MacSettings = { key: string | null; mode: MacMode };

const MAC_FIELD_RE = /\s*,\s*"MAC"\s*:\s*"([^"]*)"/g;
const SETTINGS_TTL_MS = 30_000;

let schemaReady: Promise<void> | null = null;
let cache: { value: MacSettings; at: number } | null = null;

/** Bảng cấu hình chung gateway (name → value), dùng cho MAC và giới hạn vùng bản tin lỗi. */
export function ensureGatewaySettingsSchema() {
  return ensureSchema();
}

function ensureSchema() {
  schemaReady ??= emsDb
    .query(
      `CREATE TABLE IF NOT EXISTS gateway_settings (
        name VARCHAR(64) NOT NULL,
        value TEXT NULL,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (name)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    )
    .then(() => undefined)
    .catch((error) => {
      schemaReady = null;
      throw error;
    });
  return schemaReady;
}

function normalizeMode(value: unknown): MacMode {
  return value === "verify" || value === "required" ? value : "off";
}

export async function getMacSettings(): Promise<MacSettings> {
  if (cache && Date.now() - cache.at < SETTINGS_TTL_MS) return cache.value;
  try {
    await ensureSchema();
    const rows = await queryRows<RowDataPacket>(
      "SELECT name, value FROM gateway_settings WHERE name IN ('mac_key', 'mac_mode')",
    );
    const map = new Map(rows.map((row) => [String(row.name), row.value == null ? null : String(row.value)]));
    const key = map.get("mac_key")?.trim() || null;
    const value: MacSettings = { key, mode: key ? normalizeMode(map.get("mac_mode")) : "off" };
    cache = { value, at: Date.now() };
    return value;
  } catch (error) {
    console.error("[gateway-mac] không đọc được cấu hình MAC", error);
    return cache?.value ?? { key: null, mode: "off" };
  }
}

/** key: undefined = giữ khoá cũ, null/"" = xoá khoá. */
export async function saveMacSettings(input: { key?: string | null; mode: MacMode }) {
  await ensureSchema();
  const upsert = "INSERT INTO gateway_settings (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)";
  if (input.key !== undefined) await emsDb.execute(upsert, ["mac_key", input.key?.trim() || null]);
  await emsDb.execute(upsert, ["mac_mode", normalizeMode(input.mode)]);
  cache = null;
  return getMacSettings();
}

/** Lấy giá trị MAC (trường cuối cùng tên "MAC") và chuỗi được ký (JSON gốc bỏ đúng trường MAC đó). */
export function splitMac(rawText: string): { mac: string; payload: string } | null {
  const text = rawText.trim();
  let last: RegExpExecArray | null = null;
  for (const match of text.matchAll(MAC_FIELD_RE)) last = match as RegExpExecArray;
  if (!last || last.index == null) return null;
  return { mac: last[1].trim(), payload: text.slice(0, last.index) + text.slice(last.index + last[0].length) };
}

/** Bỏ trường MAC khỏi bản tin (để tính CRC như firmware: CRC tính trước khi thêm MAC). */
export function stripMac(rawText: string) {
  return rawText.replace(MAC_FIELD_RE, "");
}

export function computeMac(key: string, payload: string) {
  return createHmac("sha256", key).update(payload, "utf8").digest("hex").slice(0, 32);
}

export type MacCheck = { ok: true } | { ok: false; disposition: "mac_missing" | "mac_invalid"; reason: string };

/** Kiểm MAC theo cấu hình. Chế độ off hoặc chưa có khoá: luôn ok. */
export function checkMac(rawText: string, settings: MacSettings): MacCheck {
  if (settings.mode === "off" || !settings.key) return { ok: true };
  const found = splitMac(rawText);
  if (!found) {
    return settings.mode === "required"
      ? { ok: false, disposition: "mac_missing", reason: "Thiếu mã xác thực MAC (đang bắt buộc MAC)." }
      : { ok: true };
  }
  const actual = found.mac.replace(/^0x/i, "").toLowerCase();
  const expected = computeMac(settings.key, found.payload);
  const same =
    actual.length === expected.length &&
    timingSafeEqual(Buffer.from(actual, "utf8"), Buffer.from(expected, "utf8"));
  return same
    ? { ok: true }
    : { ok: false, disposition: "mac_invalid", reason: "MAC không khớp: bản tin bị sửa hoặc sai khoá." };
}
