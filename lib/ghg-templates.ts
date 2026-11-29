import { dbFetch, emitDbChange } from "@/lib/db-client";
import { modernizeFormula, type GhgMultiplier, type GhgVariable } from "@/lib/ghg-sources";

/**
 * Mẫu nguồn phát thải "Nhập thủ công" (trang Cấu hình → Nguồn phát thải thủ công).
 * Trong cấu hình khí nhà kính của dự án chỉ cần chọn mẫu, các thông số tính toán lấy từ đây.
 */
export type GhgManualTemplate = {
  id: string;
  name: string;
  unit: string;
  defaultValue: number | null;
  /** Nhóm hệ số phát thải (thư viện hệ số); "" nếu chỉ dùng hệ số nhân. */
  factorGroupId: string;
  multipliers: GhgMultiplier[];
  formula: string;
  /** Biến số liệu (cột A, B, C… khi nhập số liệu). unit / defaultValue ở trên = biến A (tương thích dữ liệu cũ). */
  variables: GhgVariable[];
};

export const DEFAULT_TEMPLATE_FORMULA = "{A} * {Hệ số phát thải}";

/** Mẫu cũ chưa có danh sách biến: một biến A theo đơn vị / giá trị mặc định đã lưu; công thức đổi {Giá trị thủ công} → {A}. */
export function normalizeGhgTemplate(raw: GhgManualTemplate): GhgManualTemplate {
  const variables =
    Array.isArray(raw.variables) && raw.variables.length
      ? raw.variables
      : [{ key: "A", label: "Số liệu", unit: raw.unit || "lít", defaultValue: raw.defaultValue ?? null }];
  return { ...raw, variables, formula: modernizeFormula(raw.formula || DEFAULT_TEMPLATE_FORMULA) };
}

let cache: GhgManualTemplate[] = [];

export function loadGhgTemplates() {
  return cache;
}

export async function hydrateGhgTemplates() {
  if (typeof window === "undefined") return cache;
  try {
    cache = (await dbFetch<GhgManualTemplate[]>("ghg-templates")).map(normalizeGhgTemplate);
  } catch {
    // giữ cache cũ
  }
  return cache;
}

export async function saveGhgTemplate(template: GhgManualTemplate) {
  cache = (
    await dbFetch<GhgManualTemplate[]>("ghg-templates", {
      method: "POST",
      body: JSON.stringify(template),
    })
  ).map(normalizeGhgTemplate);
  emitDbChange("ghg-templates");
  return cache;
}

export async function deleteGhgTemplate(id: string) {
  await dbFetch("ghg-templates", { method: "DELETE", query: { id } });
  cache = cache.filter((item) => item.id !== id);
  emitDbChange("ghg-templates");
  return cache;
}
