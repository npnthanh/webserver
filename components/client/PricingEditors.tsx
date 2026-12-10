"use client";

import { DeleteButton } from "@/components/ui/DeleteButton";
import {
  DEFAULT_SLOT_GROUPS,
  GROUP_COLORS,
  defaultTiers,
  tierIssues,
  tierStarts,
  type PriceTier,
  type PricingMode,
  type SlotGroup,
} from "@/lib/price-tiers";

/** Cách tính giá đang sửa: khung giờ (kèm nhóm, chỉ Điện) hoặc bậc thang theo sản lượng tháng. */
export type PricingState = { mode: PricingMode; tiers: PriceTier[]; groups: SlotGroup[] };

export const DEFAULT_PRICING: PricingState = { mode: "tou", tiers: [], groups: DEFAULT_SLOT_GROUPS };

/** Chọn cách tính giá: theo khung giờ / bậc thang theo sản lượng trong tháng. */
export function PricingModeToggle({
  mode,
  onMode,
  unit,
}: {
  mode: PricingMode;
  onMode: (mode: PricingMode) => void;
  unit: string;
}) {
  const options: { id: PricingMode; title: string; hint: string }[] = [
    { id: "tou", title: "Theo khung giờ", hint: "Mỗi khung giờ trong ngày một đơn giá" },
    {
      id: "tiered",
      title: "Bậc thang theo sản lượng tháng",
      hint: `Như giá điện sinh hoạt: VD 0–100 ${unit} một giá, 100–200 ${unit} giá khác…`,
    },
  ];
  return (
    <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Cách tính giá" data-pricing-mode={mode}>
      {options.map((option) => {
        const active = option.id === mode;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={active}
            data-pricing-option={option.id}
            onClick={() => onMode(option.id)}
            className={`rounded-md border px-3 py-2.5 text-left transition ${
              active ? "border-brand bg-brand-soft/60 ring-1 ring-brand" : "border-line hover:border-line-strong"
            }`}
          >
            <span className="flex items-center gap-2 text-sm font-semibold text-ink">
              <span
                className={`inline-flex h-4 w-4 items-center justify-center rounded-full border ${
                  active ? "border-brand" : "border-line-strong"
                }`}
              >
                {active ? <span className="h-2 w-2 rounded-full bg-brand" /> : null}
              </span>
              {option.title}
            </span>
            <span className="mt-0.5 block pl-6 text-xs text-muted">{option.hint}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Bảng bậc thang: Bậc | Từ (tự tính) | Đến (bậc cuối = trở lên) | Đơn giá. */
export function TierEditor({
  tiers,
  onTiers,
  unit,
  priceUnit,
}: {
  tiers: PriceTier[];
  onTiers: (next: PriceTier[]) => void;
  unit: string;
  priceUnit: string;
}) {
  const rows = tiers.length ? tiers : defaultTiers();
  const starts = tierStarts(rows);
  const issues = tierIssues(rows);
  const patch = (index: number, change: Partial<PriceTier>) =>
    onTiers(rows.map((tier, i) => (i === index ? { ...tier, ...change } : tier)));
  return (
    <div className="space-y-2" data-tier-editor>
      <p className="rounded-md bg-canvas px-3 py-2 text-xs leading-relaxed text-muted">
        Sản lượng trong tháng của <strong>từng điểm đo</strong> được chia theo bậc, mỗi bậc một đơn giá; sang tháng mới
        đếm lại từ 0. VD bậc 1 đến 100 {unit}, bậc 2 đến 200 {unit}: điểm đo dùng 150 {unit} thì 100 {unit} tính giá bậc 1,
        50 {unit} tính giá bậc 2. Bậc cuối cùng áp dụng cho phần trở lên.
      </p>
      <div className="overflow-x-auto rounded-md border border-line">
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead className="bg-canvas text-xs font-semibold tracking-wide text-muted">
            <tr>
              <th className="w-24 px-3 py-2">BẬC</th>
              <th className="w-36 px-3 py-2">TỪ ({unit})</th>
              <th className="w-44 px-3 py-2">ĐẾN ({unit})</th>
              <th className="px-3 py-2">ĐƠN GIÁ ({priceUnit})</th>
              <th className="w-12 px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((tier, index) => {
              const last = index === rows.length - 1;
              return (
                <tr key={tier.id} data-tier-row>
                  <td className="px-3 py-2 font-semibold text-ink-2">Bậc {index + 1}</td>
                  <td className="px-3 py-2 tabular-nums text-muted">{starts[index]}</td>
                  <td className="px-3 py-2">
                    {last ? (
                      <span className="text-xs text-muted">Trở lên</span>
                    ) : (
                      <input
                        value={tier.upTo}
                        aria-label={`Bậc ${index + 1} đến`}
                        inputMode="decimal"
                        onChange={(e) => patch(index, { upTo: e.target.value })}
                        placeholder="VD: 100"
                        className="h-9 w-full rounded-md border border-line px-2.5 text-right text-sm text-ink outline-none focus:border-brand"
                      />
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <input
                      value={tier.price}
                      aria-label={`Đơn giá bậc ${index + 1}`}
                      inputMode="decimal"
                      onChange={(e) => patch(index, { price: e.target.value })}
                      placeholder="VD: 1.984"
                      className="h-9 w-full rounded-md border border-line px-2.5 text-right text-sm font-semibold text-ink outline-none placeholder:font-normal placeholder:text-muted focus:border-brand"
                    />
                  </td>
                  <td className="px-3 py-2 text-right">
                    {rows.length > 1 ? (
                      <DeleteButton
                        label="Xóa bậc"
                        onClick={() => onTiers(rows.filter((_, i) => i !== index))}
                      />
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5 text-xs">
          {issues.problems.map((problem) => (
            <p key={problem} className="text-rose-600">
              {problem}
            </p>
          ))}
          {issues.missing ? <p className="text-amber-700">Có {issues.missing} bậc chưa đặt đơn giá (tính 0).</p> : null}
        </div>
        <button
          type="button"
          onClick={() => {
            // Bậc mới chèn trước bậc cuối ("trở lên"): bậc cuối cũ giữ đơn giá, bậc mới cần nhập mức "đến".
            const next = [...rows];
            next.splice(Math.max(0, next.length - 1), 0, { id: `tier-${Date.now()}`, upTo: "", price: "" });
            onTiers(next);
          }}
          className="text-xs font-bold tracking-wide text-brand hover:text-brand hover:underline"
        >
          + THÊM BẬC
        </button>
      </div>
    </div>
  );
}

/** Danh sách nhóm khung giờ (để thống kê): thêm / đổi tên / đổi màu / xoá. */
export function SlotGroupEditor({
  groups,
  onGroups,
  usedIds,
}: {
  groups: SlotGroup[];
  onGroups: (next: SlotGroup[]) => void;
  /** Nhóm đang có khung giờ dùng: không cho xoá. */
  usedIds: string[];
}) {
  const patch = (id: string, change: Partial<SlotGroup>) =>
    onGroups(groups.map((group) => (group.id === id ? { ...group, ...change } : group)));
  return (
    <div className="rounded-md border border-line p-3" data-slot-groups>
      <p className="text-xs font-semibold tracking-wide text-muted">NHÓM KHUNG GIỜ (THỐNG KÊ)</p>
      <p className="mt-0.5 text-xs text-muted">
        Mỗi khung giờ thuộc một nhóm; biểu đồ, Chi phí, Báo cáo và Trang chủ thống kê sản lượng / chi phí theo các nhóm này.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {groups.map((group) => {
          const used = usedIds.includes(group.id);
          return (
            <div
              key={group.id}
              data-group-row={group.id}
              className="flex items-center gap-1.5 rounded-md border border-line bg-surface py-1 pr-1 pl-1.5"
            >
              <input
                type="color"
                value={group.color}
                aria-label="Màu nhóm"
                onChange={(e) => patch(group.id, { color: e.target.value })}
                className="h-7 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
              />
              <input
                value={group.name}
                aria-label="Tên nhóm"
                onChange={(e) => patch(group.id, { name: e.target.value })}
                className="h-7 w-32 rounded border border-line px-2 text-[13px] text-ink outline-none focus:border-brand"
              />
              <DeleteButton
                label="Xóa nhóm"
                onClick={() => onGroups(groups.filter((item) => item.id !== group.id))}
                disabled={used || groups.length <= 1}
                title={used ? "Đang có khung giờ thuộc nhóm này" : undefined}
                size="sm"
              />
            </div>
          );
        })}
        <button
          type="button"
          onClick={() =>
            onGroups([
              ...groups,
              {
                id: `group-${Date.now()}`,
                name: `Nhóm ${groups.length + 1}`,
                color: GROUP_COLORS[groups.length % GROUP_COLORS.length],
              },
            ])
          }
          className="rounded-md border border-dashed border-brand/40 px-3 text-xs font-bold tracking-wide text-brand hover:bg-brand-soft"
        >
          + THÊM NHÓM
        </button>
      </div>
    </div>
  );
}
