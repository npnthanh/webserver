"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { modalButton, modalStickyFooter } from "@/components/ui/FormModal";
import {
  formatFactorValue,
  hydrateFactorGroups,
  parseFactorNumber,
  upsertFactorGroup,
  type FactorGroup,
} from "@/lib/emission-factors";
import { formatAppNumberInput, formatLiveNumberInput } from "@/lib/number-format";

type GasRow = {
  id: string;
  key: string;
  label: string;
  value: string;
  unit: string;
};

/** Một dòng trống: người dùng nhập gì thì lưu đúng như vậy, thêm dòng bằng nút "Thêm thành phần". */
function emptyRow(): GasRow {
  return {
    id: `row-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    key: "",
    label: "",
    value: "",
    unit: "",
  };
}

function rowsFromGroup(group: FactorGroup): GasRow[] {
  return group.gases.map((gas, index) => ({
    id: `row-${gas.key || "gas"}-${index}-${Date.now()}`,
    key: gas.key,
    label:
      gas.label ||
      (gas.key === "co2"
        ? "CO2"
        : gas.key === "ch4"
          ? "CH4"
          : gas.key === "n2o"
            ? "N2O"
            : gas.key),
    value: formatFactorValue(gas.value),
    unit: gas.unit.replaceAll("₂", "2").replaceAll("₄", "4"),
  }));
}

/** Trang /he-so-phat-thai/them-moi (đường dẫn cũ): đọc ?id= để sửa. */
export function AddEmissionFactorForm() {
  const searchParams = useSearchParams();
  return <EmissionFactorForm editId={searchParams.get("id")} />;
}

/** Form thêm / sửa nhóm hệ số phát thải. Có `onClose` thì chạy trong hộp thoại (FormModal). */
export function EmissionFactorForm({ editId, onClose }: { editId?: string | null; onClose?: (saved: boolean) => void }) {
  const router = useRouter();
  const editingId = editId ?? null;
  const inModal = Boolean(onClose);
  const finish = (saved: boolean) => (onClose ? onClose(saved) : router.push("/he-so-phat-thai"));

  const [name, setName] = useState("");
  const [source, setSource] = useState("");
  const [rows, setRows] = useState<GasRow[]>(() => [emptyRow()]);
  const [isEdit, setIsEdit] = useState(false);
  const [rowToDelete, setRowToDelete] = useState<GasRow | null>(null);

  useEffect(() => {
    if (!editingId) {
      setIsEdit(false);
      return;
    }
    let active = true;
    void hydrateFactorGroups().then((groups) => {
      if (!active) return;
      const existing = groups.find((item) => item.id === editingId);
      if (!existing) {
        setIsEdit(false);
        return;
      }
      setIsEdit(true);
      setName(existing.name);
      setSource(existing.source);
      const existingRows = rowsFromGroup(existing);
      setRows(existingRows.length ? existingRows : [emptyRow()]);
    });
    return () => {
      active = false;
    };
  }, [editingId]);

  function updateRow(id: string, patch: Partial<Omit<GasRow, "id">>) {
    setRows((current) =>
      current.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    );
  }

  function addRow() {
    setRows((current) => [...current, emptyRow()]);
  }

  function removeRow(id: string) {
    setRows((current) => current.filter((row) => row.id !== id));
  }

  function handleSubmit() {
    const trimmed = name.trim();
    if (!trimmed) return;

    const validRows = rows.filter((r) => r.label.trim() !== "");
    if (validRows.length === 0) {
      alert("Vui lòng nhập ít nhất một thành phần phát thải.");
      return;
    }

    const usedKeys = new Set<string>();
    upsertFactorGroup({
      id: editingId && isEdit ? editingId : `ef-${Date.now()}`,
      name: trimmed,
      source: source.trim(),
      gases: validRows.map((row, idx) => {
        const cleanLabel = row.label.trim().slice(0, 20);
        // Mã khí: tối đa 10 ký tự (cột gas_key) và không trùng giữa các dòng, nếu trùng thì thêm số thứ tự.
        let cleanKey = (
          (row.key && row.key.trim()) ||
          cleanLabel.toLowerCase().replace(/[^a-z0-9]/g, "") ||
          `gas${idx + 1}`
        ).slice(0, 10);
        if (usedKeys.has(cleanKey)) cleanKey = `${cleanKey.slice(0, 7)}_${idx + 1}`;
        usedKeys.add(cleanKey);
        return {
          key: cleanKey,
          label: cleanLabel,
          value: parseFactorNumber(row.value),
          unit: row.unit.trim(),
        };
      }),
    });
    finish(true);
  }

  return (
    <div className={inModal ? "font-sans" : "mx-auto max-w-[980px] p-6 lg:p-8 font-sans"}>
      {inModal ? null : (
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink">
          {isEdit ? "Cập nhật hệ số phát thải" : "Thêm hệ số phát thải"}
        </h1>
      </div>
      )}

      <form
        className={inModal ? "" : "rounded-xl border border-line bg-surface p-6 shadow-[0_1px_2px_rgba(16,24,40,0.04)] lg:p-8"}
        onSubmit={(e) => {
          e.preventDefault();
          handleSubmit();
        }}
      >
        {inModal ? null : (
        <div className="mb-6">
          <h2 className="text-[15px] font-semibold text-ink">
            {isEdit ? "Cập nhật hệ số phát thải" : "Thêm hệ số phát thải mới"}
          </h2>
        </div>
        )}

        <div className="space-y-4">
          <Field label="TÊN HỆ SỐ PHÁT THẢI">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ví dụ: Hệ số phát thải của than antraxit*"
              className="input"
              required
            />
          </Field>
          <Field label="TÀI LIỆU VIỆN DẪN (NGUỒN)">
            <input
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder="Ví dụ: Quyết định số 2626/QĐ-BTNMT ngày 10/10/2022, Phụ lục I"
              className="input"
            />
          </Field>
        </div>

        {/* Dynamic Emission Components Configuration */}
        <div className="mt-8">
          <div className="mb-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-[15px] font-semibold text-ink">
                Cấu hình thành phần phát thải
              </h3>
            </div>
            <button
              type="button"
              onClick={addRow}
              className="inline-flex items-center gap-1.5 self-start sm:self-auto rounded-xl border border-brand/30 bg-brand-soft px-3.5 py-2 text-xs font-semibold text-brand hover:bg-emerald-100 hover:border-brand/40 transition-colors shadow-xs"
            >
              <span className="text-sm font-bold leading-none">+</span>
              Thêm thành phần
            </button>
          </div>

          <div className="overflow-hidden rounded-xl border border-line bg-surface">
            <div className="hidden grid-cols-[1.3fr_1fr_1fr_48px] items-center gap-3 border-b border-line bg-canvas px-4 py-2.5 text-xs font-semibold tracking-wide text-muted uppercase sm:grid">
              <span>THÀNH PHẦN (KHÍ)</span>
              <span>GIÁ TRỊ</span>
              <span>ĐƠN VỊ</span>
              <span className="text-center">XÓA</span>
            </div>

            {rows.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-muted">
                <p className="font-medium text-ink-2">Chưa có thành phần phát thải nào trong danh sách.</p>
                <p className="mt-1 text-muted">Nhấn nút bên dưới để thêm thành phần khí phát thải mới.</p>
                <button
                  type="button"
                  onClick={addRow}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover transition-colors shadow-xs"
                >
                  <span className="text-sm font-bold leading-none">+</span>
                  Thêm thành phần đầu tiên
                </button>
              </div>
            ) : (
              rows.map((row) => (
                // Điện thoại: thẻ 2 hàng (tên khí + nút xoá / giá trị + đơn vị). Từ sm: một hàng 4 cột như bảng.
                <div
                  key={row.id}
                  className="grid grid-cols-[1fr_auto] items-center gap-2 border-b border-line px-3 py-3 last:border-0 transition-colors hover:bg-canvas/50 sm:grid-cols-[1.3fr_1fr_1fr_48px] sm:gap-3 sm:px-4"
                >
                  <div>
                    <span className="mb-1 block text-xs font-semibold tracking-wide text-muted uppercase sm:hidden">
                      Thành phần (khí)
                    </span>
                    <input
                      value={row.label}
                      onChange={(e) => updateRow(row.id, { label: e.target.value })}
                      placeholder="VD: CO2, CH4, N2O, SF6..."
                      maxLength={20}
                      className="input font-semibold text-ink"
                      required
                    />
                  </div>
                  <div className="flex justify-center self-end sm:order-last sm:self-auto">
                    <button
                      type="button"
                      onClick={() => setRowToDelete(row)}
                      className="flex h-10 w-10 items-center justify-center rounded-lg text-muted hover:text-red-600 hover:bg-red-50 transition-colors sm:h-9 sm:w-9"
                      title="Xóa thành phần này"
                      aria-label="Xóa thành phần này"
                    >
                      <TrashIcon className="h-4 w-4" />
                    </button>
                  </div>
                  {/* sm:contents: từ sm hai ô này nằm thẳng trong lưới 4 cột của hàng */}
                  <div className="col-span-2 grid grid-cols-2 gap-2 sm:contents">
                    <div>
                      <span className="mb-1 block text-xs font-semibold tracking-wide text-muted uppercase sm:hidden">
                        Giá trị
                      </span>
                      <input
                        value={row.value}
                        onChange={(e) => updateRow(row.id, { value: formatLiveNumberInput(e.target.value) })}
                        onBlur={(e) => updateRow(row.id, { value: formatAppNumberInput(e.target.value) })}
                        inputMode="decimal"
                        placeholder="0"
                        className="input"
                      />
                    </div>
                    <div>
                      <span className="mb-1 block text-xs font-semibold tracking-wide text-muted uppercase sm:hidden">
                        Đơn vị
                      </span>
                      <input
                        value={row.unit}
                        onChange={(e) => updateRow(row.id, { unit: e.target.value })}
                        placeholder="kg/TJ"
                        className="input"
                      />
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

        </div>

        {inModal ? (
          <div className={modalStickyFooter}>
            <button type="button" onClick={() => finish(false)} className={modalButton.secondary}>
              Hủy bỏ
            </button>
            <button type="submit" className={modalButton.primary}>
              {isEdit ? "Cập nhật hệ số" : "Lưu hệ số"}
            </button>
          </div>
        ) : (
        <div className="mt-8 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Link
            href="/he-so-phat-thai"
            className="inline-flex h-10 items-center justify-center rounded-xl border border-line bg-surface px-4 text-sm font-semibold text-ink-2 hover:bg-canvas transition-colors shadow-xs"
          >
            Quay lại thư viện
          </Link>
          <button
            type="submit"
            className="h-10 rounded-xl bg-brand px-5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover transition-colors"
          >
            {isEdit ? "Cập nhật hệ số" : "Lưu hệ số"}
          </button>
        </div>
        )}
      </form>

      <ConfirmDialog
        open={Boolean(rowToDelete)}
        title="Xác nhận xóa thành phần phát thải"
        description={`Bạn có chắc chắn muốn xóa thành phần "${rowToDelete?.label || "này"}" khỏi hệ số phát thải không?`}
        confirmText="Xác nhận xóa"
        onConfirm={() => {
          if (rowToDelete) {
            removeRow(rowToDelete.id);
            setRowToDelete(null);
          }
        }}
        onCancel={() => setRowToDelete(null)}
      />
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-semibold tracking-wide text-muted">
        {label}
      </span>
      {children}
    </label>
  );
}

function TrashIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 6h18" />
      <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
      <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
      <line x1="10" y1="11" x2="10" y2="17" />
      <line x1="14" y1="11" x2="14" y2="17" />
    </svg>
  );
}
