import "server-only";
import type { RowDataPacket } from "mysql2";
import { normalizeAlarmConfig, type AlarmCodeConfig } from "@/lib/alarm-codes";
import { ensureGatewaySettingsSchema } from "@/lib/gateway-mac";
import { emsDb, queryRows } from "@/lib/server-db";

/** Bảng mã cảnh báo gateway (Alarm_T / Alarm_C), lưu trong gateway_settings (name = 'alarm_codes'). */
const TTL_MS = 30_000;
let cache: { value: AlarmCodeConfig; at: number } | null = null;

export async function getAlarmCodeConfig(): Promise<AlarmCodeConfig> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  try {
    await ensureGatewaySettingsSchema();
    const [row] = await queryRows<RowDataPacket>("SELECT value FROM gateway_settings WHERE name = 'alarm_codes' LIMIT 1");
    let parsed: unknown = null;
    if (row?.value) {
      try {
        parsed = JSON.parse(String(row.value));
      } catch {
        parsed = null;
      }
    }
    const value = normalizeAlarmConfig(parsed);
    cache = { value, at: Date.now() };
    return value;
  } catch (error) {
    console.error("[alarm-codes] không đọc được bảng mã cảnh báo", error);
    return cache?.value ?? normalizeAlarmConfig(null);
  }
}

export async function saveAlarmCodeConfig(raw: unknown) {
  const value = normalizeAlarmConfig(raw);
  await ensureGatewaySettingsSchema();
  await emsDb.execute(
    "INSERT INTO gateway_settings (name, value) VALUES ('alarm_codes', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)",
    [JSON.stringify(value)],
  );
  cache = null;
  return getAlarmCodeConfig();
}
