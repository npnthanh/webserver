"use client";

import { Pagination, usePagination } from "@/components/ui/Pagination";
import { EmissionTabs } from "@/components/EmissionTabs";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { FormModal } from "@/components/ui/FormModal";
import { EmissionFactorForm } from "@/components/AddEmissionFactorForm";
import { useAuth } from "@/components/auth/useAuth";
import { hasPermission } from "@/lib/permissions";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  formatFactorValue,
  hydrateFactorGroups,
  loadFactorGroups,
  removeFactorGroup,
  type FactorGroup,
  type GasKey,
} from "@/lib/emission-factors";


const GAS_META: Record<GasKey, { label: string; className: string }> = {
  co2: { label: "CO₂", className: "bg-brand-soft text-brand border-brand/30" },
  ch4: { label: "CH₄", className: "bg-amber-50 text-amber-700 border-amber-200/60" },
  n2o: { label: "N₂O", className: "bg-violet-50 text-violet-700 border-violet-200/60" },
};

/** "CO₂" / "co2" / "CO 2" → "co2" để nhận ra khí chuẩn theo tên. */
function normalizeGasName(value: string) {
  return value
    .replace(/₂/g, "2")
    .replace(/₄/g, "4")
    .replace(/\s+/g, "")
    .toLowerCase();
}

export function EmissionFactors() {
  // Nút Thêm / Sửa / Xoá theo Cấu hình phân quyền (server cũng chặn).
  const { session } = useAuth();
  const canCreate = hasPermission(session, "emissionFactors.create");
  const canEdit = hasPermission(session, "emissionFactors.update");
  const canDelete = hasPermission(session, "emissionFactors.delete");
  const [groups, setGroups] = useState<FactorGroup[]>([]);
  const [query, setQuery] = useState("");
  const [groupToDelete, setGroupToDelete] = useState<FactorGroup | null>(null);
  /** Hộp thoại Thêm (id = null) / Sửa nhóm hệ số. */
  const [formTarget, setFormTarget] = useState<{ id: string | null } | null>(null);

  useEffect(() => {
    void hydrateFactorGroups().then(setGroups).catch(() => setGroups(loadFactorGroups()));
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.source.toLowerCase().includes(q),
    );
  }, [groups, query]);

  const paging = usePagination(filtered, "emission-factors", 10);
  const { rows: pageRows, setPage } = paging;

  return (
    <div className="mx-auto max-w-[1400px] p-4 sm:p-6 lg:p-8 font-sans">
      <EmissionTabs />
      {/* Header */}
      <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-ink">
          Quản lý hệ số phát thải
        </h1>
        {canCreate ? (
        <button
          type="button"
          onClick={() => setFormTarget({ id: null })}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-brand px-4 text-xs font-semibold text-white shadow-sm hover:bg-brand-hover transition-colors shrink-0"
        >
          <span className="text-base leading-none font-bold">+</span>
          Thêm hệ số
        </button>
        ) : null}
      </div>

      {/* Search Bar */}
      <div className="relative mb-6 max-w-md">
        <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted">
          <SearchIcon className="h-4 w-4" />
        </span>
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(1);
          }}
          placeholder="Tìm kiếm theo tên nguồn hoặc xuất xứ..."
          className="h-10 w-full rounded-xl border border-line bg-surface pr-3 pl-9 text-xs text-ink outline-none placeholder:text-muted focus:border-brand focus:ring-1 focus:ring-brand transition-all shadow-xs"
        />
      </div>

      {/* Main Table */}
      <section className="rounded-card border border-line bg-surface shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-left text-xs">
            <thead>
              <tr className="border-b border-line bg-canvas/60 text-xs font-semibold tracking-wider text-muted uppercase">
                <th className="px-5 py-3">Nguồn / Loại nhiên liệu</th>
                <th className="px-5 py-3">Loại khí & Giá trị</th>
                <th className="px-5 py-3">Đơn vị đo</th>
                <th className="px-5 py-3">Nguồn tham chiếu / Căn cứ</th>
                <th className="px-5 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {pageRows.map((group) =>
                group.gases.map((gas, index) => {
                  const first = index === 0;
                  const last = index === group.gases.length - 1;
                  // Hiển thị đúng tên khí đã lưu (VD đổi CO2 → H2O); mã khí (gas.key) giữ nguyên vì nguồn phát thải tham chiếu theo mã.
                  // Màu chip chọn theo tên đang hiển thị, khí lạ dùng màu trung tính.
                  const metaTable = GAS_META as Record<string, { label: string; className: string }>;
                  const savedLabel = gas.label?.trim() || metaTable[gas.key]?.label || String(gas.key || "GAS").toUpperCase();
                  const knownMeta = metaTable[normalizeGasName(savedLabel)];
                  const gasMeta = {
                    label: knownMeta?.label ?? savedLabel,
                    className: knownMeta?.className ?? "bg-canvas text-ink-2 border-line",
                  };
                  return (
                    <tr
                      key={`${group.id}-${gas.key}`}
                      className={`hover:bg-canvas/80 transition-colors ${
                        last ? "border-b border-line" : ""
                      }`}
                    >
                      {first && (
                        <td
                          rowSpan={group.gases.length}
                          className="max-w-[320px] px-5 py-4 align-middle font-semibold text-ink border-r border-line"
                        >
                          {group.name}
                        </td>
                      )}
                      <td className="px-5 py-3">
                        <div className="inline-flex items-center gap-3">
                          <span
                            className={`inline-flex min-w-11 justify-center rounded-full border px-2 py-0.5 text-xs font-bold ${gasMeta.className}`}
                          >
                            {gasMeta.label}
                          </span>
                          <span className="font-mono font-semibold text-ink text-xs">
                            {formatFactorValue(gas.value)}
                          </span>
                        </div>
                      </td>
                      <td className="px-5 py-3 text-ink-2 font-mono text-xs">{gas.unit}</td>
                      {first && (
                        <>
                          <td
                            rowSpan={group.gases.length}
                            className="max-w-[280px] px-5 py-4 align-middle text-xs leading-relaxed text-muted border-l border-line"
                          >
                            {group.source}
                          </td>
                          <td rowSpan={group.gases.length} className="px-5 py-4 align-middle text-right">
                            <div className="flex justify-end gap-1">
                              {canEdit ? (
                              <button
                                type="button"
                                onClick={() => setFormTarget({ id: group.id })}
                                className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:bg-canvas hover:text-ink transition-colors"
                                title={`Chỉnh sửa ${group.name}`}
                              >
                                <EditIcon className="h-3.5 w-3.5" />
                              </button>
                              ) : null}
                              {canDelete ? (
                              <button
                                type="button"
                                onClick={() => setGroupToDelete(group)}
                                className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 transition-colors"
                                title={`Xóa ${group.name}`}
                              >
                                <TrashIcon className="h-3.5 w-3.5" />
                              </button>
                              ) : null}
                            </div>
                          </td>
                        </>
                      )}
                    </tr>
                  );
                }),
              )}
              {pageRows.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-12 text-center text-xs text-muted">
                    Không tìm thấy hệ số phát thải nào phù hợp.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <Pagination
            page={paging.page}
            total={paging.total}
            size={paging.size}
            onPage={paging.setPage}
            onSize={paging.setSize}
            unit="nhóm hệ số"
            className="border-t border-line bg-surface px-5 py-3.5"
          />
      </section>

      <FormModal
        open={formTarget !== null}
        title={formTarget?.id ? "Cập nhật hệ số phát thải" : "Thêm hệ số phát thải"}
        size="lg"
        onClose={() => setFormTarget(null)}
      >
        {formTarget ? (
          <EmissionFactorForm
            key={formTarget.id ?? "new"}
            editId={formTarget.id}
            onClose={(saved) => {
              setFormTarget(null);
              if (saved) setGroups(loadFactorGroups());
            }}
          />
        ) : null}
      </FormModal>

      <ConfirmDialog
        open={Boolean(groupToDelete)}
        title="Xóa hệ số phát thải"
        description={`Bạn có chắc chắn muốn xóa nhóm hệ số "${groupToDelete?.name ?? ""}" không? Dữ liệu đã xóa sẽ không thể hoàn tác.`}
        onConfirm={() => {
          if (groupToDelete) setGroups(removeFactorGroup(groupToDelete.id));
          setGroupToDelete(null);
        }}
        onCancel={() => setGroupToDelete(null)}
      />
    </div>
  );
}


function SearchIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

function EditIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
      <path d="m15 5 4 4" />
    </svg>
  );
}

function TrashIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
    </svg>
  );
}
