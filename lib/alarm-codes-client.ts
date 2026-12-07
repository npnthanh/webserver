import { dbFetch, emitDbChange } from "@/lib/db-client";
import { normalizeAlarmConfig, type AlarmCodeConfig } from "@/lib/alarm-codes";

export async function loadAlarmCodes() {
  return normalizeAlarmConfig(await dbFetch<unknown>("alarm-codes"));
}

export async function saveAlarmCodes(config: AlarmCodeConfig) {
  const saved = await dbFetch<unknown>("alarm-codes", { method: "POST", body: JSON.stringify(config) });
  emitDbChange("alarm-codes");
  return normalizeAlarmConfig(saved);
}
