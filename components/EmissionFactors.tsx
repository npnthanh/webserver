"use client";

import { BTN_PRIMARY } from "@/components/ui/buttons";
import { CARD, TABLE_HEAD } from "@/components/ui/surfaces";
import { PAGE_CONTAINER, PageHeader } from "@/components/ui/PageHeader";
import { Pagination, usePagination } from "@/components/ui/Pagination";
import { EmissionTabs } from "@/components/EmissionTabs";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { FormModal } from "@/components/ui/FormModal";
import { EmissionFactorForm } from "@/components/AddEmissionFactorForm";
import { useAuth } from "@/components/auth/useAuth";
import { hasPermission } from "@/lib/permissions";
import { useEffect, useMemo, useState } from "react";
import {
  formatFactorValue,
  hydrateFactorGroups,
  loadFactorGroups,
  removeFactorGroup,
  type FactorGroup,
  type GasKey,
} from "@/lib/emission-factors";


const GAS_META: Record<GasKey, { label: string; className: string }> = {
  co2: { label: "CO₂", className: "bg-ok-soft text-ok" },
  ch4: { label: "CH₄", className: "bg-caution-soft text-caution" },
  n2o: { label: "N₂O", className: "bg-info-soft text-info" },
};

/** "CO₂" / "co2" / "CO 2" → "co2" để nhận ra khí chuẩn theo tên. */
function normalizeGasName(value: string) {
  return value
    .replace(/₂/g, "2")
    .replace(/₄/g, "4")
    .replace(/\s+/g, "")
    .toLowerCase();
}

/** Mã cột của một khí: theo tên đang hiển thị (CO₂ → co2), khí lạ theo tên viết thường. */
function gasColumnId(gas: { key: string; label?: string }) {
  return normalizeGasName(gasDisplayLabel(gas));
}

function gasDisplayLabel(gas: { key: string; label?: string }) {
  const metaTable = GAS_META as Record<string, { label: string }>;
  return gas.label?.trim() || metaTable[gas.key]?.label || String(gas.key || "GAS").toUpperCase();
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

  /** Cột khí: luôn có CO₂ / CH₄ / N₂O, khí khác (nếu có nhóm dùng) thêm cột ở sau. */
  const gasColumns = useMemo(() => {
    const cols: { id: string; label: string; className: string }[] = (["co2", "ch4", "n2o"] as GasKey[]).map((key) => ({
      id: key,
      label: GAS_META[key].label,
      className: GAS_META[key].className,
    }));
    for (const group of groups) {
      for (const gas of group.gases) {
        const id = gasColumnId(gas);
        if (!cols.some((col) => col.id === id)) {
          cols.push({ id, label: gasDisplayLabel(gas), className: "bg-surface text-ink-2" });
        }
      }
    }
    return cols;
  }, [groups]);

  return (
    <div className={PAGE_CONTAINER}>
      <PageHeader
        title="Hệ số phát thải"
        actions={
          canCreate ? (
            <button
              type="button"
              onClick={() => setFormTarget({ id: null })}
              className={BTN_PRIMARY}
            >
              <span className="text-base leading-none font-bold">+</span>
              Thêm hệ số
            </button>
          ) : null
        }
      />
      <EmissionTabs
        right={
          <div className="relative w-full sm:w-80">
            <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted">
              <SearchIcon className="h-4 w-4" />
            </span>
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Tìm theo tên nguồn hoặc căn cứ..."
              aria-label="Tìm hệ số phát thải"
              className="input pl-9!"
            />
          </div>
        }
      />

      {/* Bảng gọn: mỗi nhóm hệ số một dòng, mỗi loại khí một cột. */}
      <section className={`overflow-hidden ${CARD}`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-left text-sm">
            <thead>
              <tr className={`h-12 ${TABLE_HEAD}`}>
                <th className="w-12 px-4 py-3 text-right">#</th>
                {/* Cột tên dài nhất: giữ đủ rộng, các cột số chỉ vừa con số (bảng cuộn ngang trên điện thoại). */}
                <th className="min-w-[260px] px-4 py-3">Nguồn / Loại nhiên liệu</th>
                {gasColumns.map((col) => (
                  <th key={col.id} className="w-[120px] px-4 py-3 text-right whitespace-nowrap">
                    <span
                      className={`inline-flex min-w-12 justify-center rounded-full px-2.5 py-1 text-xs font-semibold normal-case tracking-normal ${col.className}`}
                    >
                      {col.label}
                    </span>
                  </th>
                ))}
                <th className="min-w-[220px] px-4 py-3">Căn cứ</th>
                <th className="w-[112px] px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {pageRows.map((group, index) => (
                <tr key={group.id} className="transition-colors hover:bg-subtle/60">
                  <td className="px-4 py-2.5 text-right text-sm text-ink-2 tabular-nums">
                    {(paging.page - 1) * paging.size + index + 1}
                  </td>
                  <td className="px-4 py-2.5 font-semibold text-ink">{group.name}</td>
                  {gasColumns.map((col) => {
                    const gas = group.gases.find((item) => gasColumnId(item) === col.id);
                    return (
                      <td key={col.id} className="px-4 py-2.5 text-right whitespace-nowrap">
                        {gas ? (
                          <>
                            <span className="block text-[15px] font-semibold text-ink tabular-nums">
                              {formatFactorValue(gas.value)}
                            </span>
                            <span className="block text-xs text-ink-2">{gas.unit}</span>
                          </>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="max-w-[320px] px-4 py-2.5 text-[13px] leading-5 text-ink-2">
                    <span className="line-clamp-2" title={group.source}>
                      {group.source}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-right">
                    <div className="flex justify-end gap-2">
                      {canEdit ? (
                        <button
                          type="button"
                          onClick={() => setFormTarget({ id: group.id })}
                          className="flex h-9 w-9 items-center justify-center rounded-control bg-info-soft text-info transition-colors hover:bg-info/20"
                          title={`Chỉnh sửa ${group.name}`}
                        >
                          <EditIcon className="h-4 w-4" />
                        </button>
                      ) : null}
                      {canDelete ? (
                        <button
                          type="button"
                          onClick={() => setGroupToDelete(group)}
                          className="flex h-9 w-9 items-center justify-center rounded-control bg-bad-soft text-bad transition-colors hover:bg-bad/20"
                          title={`Xóa ${group.name}`}
                        >
                          <TrashIcon className="h-4 w-4" />
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
              {pageRows.length === 0 && (
                <tr>
                  <td colSpan={gasColumns.length + 4} className="px-5 py-12 text-center text-sm text-ink-2">
                    Không tìm thấy hệ số phát thải nào phù hợp.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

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
