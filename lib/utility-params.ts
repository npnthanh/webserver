import { loadAlertTemplates, type AlertTemplate } from "@/lib/alert-library";
import { loadCostTemplates, type CostTemplate } from "@/lib/cost-library";
import { declaredParamsForType, type CatalogDevice } from "@/lib/devices";

/** Thông số đo của một loại điểm đo không phải điện (dùng cho báo cáo). */
export type ConfiguredParam = { key: string; label: string; unit: string; cumulative: boolean };

export type ParamSources = { alerts: AlertTemplate[]; costs: CostTemplate[] };

/** Mẫu cảnh báo / mẫu chi phí trong thư viện (không tải được thì bỏ qua: vẫn còn thông số của đồng hồ). */
export async function loadParamSources(): Promise<ParamSources> {
  const [alerts, costs] = await Promise.all([
    loadAlertTemplates().catch(() => [] as AlertTemplate[]),
    loadCostTemplates().catch(() => [] as CostTemplate[]),
  ]);
  return { alerts, costs };
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Thông số đã cấu hình cho một loại điểm đo, gom từ:
 * - Hàm nhận dữ liệu của đồng hồ cùng loại (tên, mô tả, đơn vị, cờ cộng dồn);
 * - chỉ số tính sản lượng của các mẫu Thư viện chi phí (đánh dấu cộng dồn);
 * - tham số các ngưỡng trong mẫu Thư viện cảnh báo (kèm đơn vị của ngưỡng).
 */
export function configuredParamsForType(
  devices: CatalogDevice[],
  utility: string,
  sources: ParamSources = { alerts: [], costs: [] },
): ConfiguredParam[] {
  const list: ConfiguredParam[] = declaredParamsForType(devices, utility).map((item) => ({ ...item }));
  const find = (key: string) => list.find((item) => item.key === key);

  for (const template of sources.costs) {
    if (template.meterType !== utility || !template.indexKey) continue;
    const found = find(template.indexKey);
    if (found) found.cumulative = true;
    else list.push({ key: template.indexKey, label: template.indexKey, unit: "", cumulative: true });
  }

  for (const template of sources.alerts) {
    if (template.meterType !== utility) continue;
    for (const rows of Object.values(template.alarmsByCategory)) {
      for (const raw of rows) {
        const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
        const key = text(row.parameterKey);
        if (!key || key.startsWith("IDAlarm:")) continue;
        const unit = text(row.unit);
        const found = find(key);
        if (found) {
          if (!found.unit && unit) found.unit = unit;
          continue;
        }
        list.push({ key, label: key, unit, cumulative: false });
      }
    }
  }
  return list;
}
