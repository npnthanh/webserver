"use client";

import { DeleteButton } from "@/components/ui/DeleteButton";
import { useEffect, useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { FormModal, modalButton } from "@/components/ui/FormModal";
import { DEFAULT_ALARM_CONFIG, type AlarmCodeConfig as Config, type AlarmKind } from "@/lib/alarm-codes";
import { loadAlarmCodes, saveAlarmCodes } from "@/lib/alarm-codes-client";

type TypeRow = { key: string; code: string; name: string; kind: AlarmKind };
type CodeRow = { key: string; code: string; name: string; unit: string; description: string };

let rowSeq = 0;
const nextKey = () => `row-${++rowSeq}`;

function toRows(config: Config) {
  return {
    types: config.types.map((item) => ({ key: nextKey(), code: String(item.code), name: item.name, kind: item.kind })),
    codes: config.codes.map((item) => ({
      key: nextKey(),
      code: String(item.code),
      name: item.name,
      unit: item.unit,
      description: item.description,
    })),
  };
}

function toConfig(types: TypeRow[], codes: CodeRow[]): Config {
  return {
    types: types
      .filter((row) => row.code.trim() !== "")
      .map((row) => ({ code: Number(row.code), name: row.name.trim(), kind: row.kind })),
    codes: codes
      .filter((row) => row.code.trim() !== "")
      .map((row) => ({ code: Number(row.code), name: row.name.trim(), unit: row.unit.trim(), description: row.description.trim() })),
  };
}

/**
 * Cấu hình → Mã cảnh báo gateway: mapping mã số firmware gửi trong VAL (giống mã MT / MM):
 * Alarm_T → loại (Pickup / Dropout), Alarm_C → tên cảnh báo + đơn vị của Alarm_V.
 * Thêm / sửa mở hộp thoại, lưu xong ghi ngay vào server; xoá có hỏi lại.
 */
type Editing =
  | { kind: "type"; row: TypeRow; isNew: boolean }
  | { kind: "code"; row: CodeRow; isNew: boolean };

type PendingRemove = { kind: "type" | "code"; row: TypeRow | CodeRow } | { kind: "reset" };

export function AlarmCodeConfig() {
  const [types, setTypes] = useState<TypeRow[]>([]);
  const [codes, setCodes] = useState<CodeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [formError, setFormError] = useState("");
  const [pendingRemove, setPendingRemove] = useState<PendingRemove | null>(null);

  useEffect(() => {
    let active = true;
    loadAlarmCodes()
      .then((config) => {
        if (!active) return;
        const rows = toRows(config);
        setTypes(rows.types);
        setCodes(rows.codes);
      })
      .catch((error) => {
        if (active) setMessage({ ok: false, text: error instanceof Error ? error.message : "Không tải được bảng mã cảnh báo." });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  /** Ghi cả bảng mã lên server; trả về false nếu lỗi (thông báo lỗi do nơi gọi hiển thị). */
  async function persist(nextTypes: TypeRow[], nextCodes: CodeRow[], notice: string) {
    setSaving(true);
    setMessage(null);
    try {
      const result = await saveAlarmCodes(toConfig(nextTypes, nextCodes));
      const rows = toRows(result);
      setTypes(rows.types);
      setCodes(rows.codes);
      setMessage({ ok: true, text: notice });
      return "";
    } catch (error) {
      return error instanceof Error ? error.message : "Không lưu được bảng mã cảnh báo.";
    } finally {
      setSaving(false);
    }
  }

  function openNewType() {
    setFormError("");
    setEditing({ kind: "type", isNew: true, row: { key: nextKey(), code: "", name: "", kind: "pickup" } });
  }

  function openNewCode() {
    setFormError("");
    setEditing({ kind: "code", isNew: true, row: { key: nextKey(), code: "", name: "", unit: "", description: "" } });
  }

  async function submitEditing() {
    if (!editing) return;
    const code = editing.row.code.trim();
    if (!/^-?\d+$/.test(code)) return setFormError("Mã phải là số nguyên.");
    if (!editing.row.name.trim()) return setFormError("Vui lòng nhập tên.");
    const list: { key: string; code: string }[] = editing.kind === "type" ? types : codes;
    if (list.some((item) => item.key !== editing.row.key && item.code.trim() === code)) {
      return setFormError(`Mã ${code} đã có.`);
    }
    const upsert = <T extends { key: string }>(rows: T[], row: T) =>
      rows.some((item) => item.key === row.key) ? rows.map((item) => (item.key === row.key ? row : item)) : [...rows, row];
    const error =
      editing.kind === "type"
        ? await persist(upsert(types, editing.row), codes, "Đã lưu loại cảnh báo.")
        : await persist(types, upsert(codes, editing.row), "Đã lưu mã cảnh báo.");
    if (error) return setFormError(error);
    setEditing(null);
  }

  async function confirmRemove() {
    if (!pendingRemove) return;
    const target = pendingRemove;
    setPendingRemove(null);
    let error = "";
    if (target.kind === "reset") {
      const rows = toRows(DEFAULT_ALARM_CONFIG);
      error = await persist(rows.types, rows.codes, "Đã khôi phục bảng mã mặc định.");
    } else if (target.kind === "type") {
      error = await persist(types.filter((row) => row.key !== target.row.key), codes, "Đã xoá loại cảnh báo.");
    } else {
      error = await persist(types, codes.filter((row) => row.key !== target.row.key), "Đã xoá mã cảnh báo.");
    }
    if (error) setMessage({ ok: false, text: error });
  }

  const th = "px-4 py-3";
  const td = "px-4 py-3";

  return (
    <div className="mx-auto max-w-[1400px] space-y-6 p-4 font-sans sm:p-6 lg:p-8">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">Mã cảnh báo gateway</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Cảnh báo tức thời firmware gửi trong <code className="rounded bg-subtle px-1 font-mono text-xs">VAL</code>:{" "}
          <code className="rounded bg-subtle px-1 font-mono text-xs">Alarm_T</code> (loại),{" "}
          <code className="rounded bg-subtle px-1 font-mono text-xs">Alarm_C</code> (mã cảnh báo),{" "}
          <code className="rounded bg-subtle px-1 font-mono text-xs">Alarm_V</code> (giá trị),{" "}
          <code className="rounded bg-subtle px-1 font-mono text-xs">Alarm_D</code> (thời điểm). Khai báo mã số tương ứng
          với tên để hệ thống hiển thị cảnh báo, giống mã MT / MM. Đổi tên thì cảnh báo đã ghi cũng hiện theo tên mới.
        </p>
      </div>

      {message ? (
        <p
          className={`rounded-lg border px-3 py-2 text-sm ${
            message.ok ? "border-brand/30 bg-brand-soft text-brand" : "border-rose-200 bg-rose-50 text-rose-700"
          }`}
        >
          {message.text}
        </p>
      ) : null}

      {loading ? <p className="py-10 text-center text-sm text-muted">Đang tải bảng mã cảnh báo...</p> : (
        <>
          <Section
            title="Loại cảnh báo (Alarm_T)"
            hint="Pickup: bắt đầu vượt ngưỡng (cảnh báo đang xảy ra). Dropout: hết vượt ngưỡng (cảnh báo được ghi nhận là đã kết thúc)."
            action={<AddButton label="Thêm loại" onClick={openNewType} />}
            data-alarm-types
          >
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="bg-canvas/60 text-xs font-semibold tracking-wider text-muted uppercase">
                <tr>
                  <th className={`w-32 ${th}`}>Mã (Alarm_T)</th>
                  <th className={th}>Tên hiển thị</th>
                  <th className={`w-64 ${th}`}>Ý nghĩa</th>
                  <th className={`w-24 ${th}`} />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {types.length === 0 ? (
                  <EmptyRow cols={4} text="Chưa có loại cảnh báo nào." />
                ) : (
                  types.map((row) => (
                    <tr key={row.key} data-alarm-type-row className="hover:bg-canvas/80">
                      <td className={td}>
                        <CodeBadge code={row.code} />
                      </td>
                      <td className={`${td} font-semibold text-ink`}>{row.name}</td>
                      <td className={`${td} text-ink-2`}>
                        {row.kind === "dropout" ? "Kết thúc cảnh báo (dropout)" : "Bắt đầu cảnh báo (pickup)"}
                      </td>
                      <td className={td}>
                        <RowActions
                          label="loại cảnh báo"
                          onEdit={() => {
                            setFormError("");
                            setEditing({ kind: "type", isNew: false, row: { ...row } });
                          }}
                          onDelete={() => setPendingRemove({ kind: "type", row })}
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </Section>

          <Section
            title="Mã cảnh báo (Alarm_C)"
            hint='Tên cảnh báo theo mã (VD vượt ngưỡng dòng điện, điện áp, công suất…) và đơn vị của giá trị Alarm_V. Mã chưa khai báo hiện là "Cảnh báo gateway #mã".'
            action={<AddButton label="Thêm mã cảnh báo" onClick={openNewCode} />}
            data-alarm-codes
            footer={
              <button
                type="button"
                onClick={() => setPendingRemove({ kind: "reset" })}
                className="text-xs font-medium text-muted hover:underline"
              >
                Khôi phục mặc định
              </button>
            }
          >
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="bg-canvas/60 text-xs font-semibold tracking-wider text-muted uppercase">
                <tr>
                  <th className={`w-32 ${th}`}>Mã (Alarm_C)</th>
                  <th className={th}>Tên cảnh báo</th>
                  <th className={`w-28 ${th}`}>Đơn vị</th>
                  <th className={th}>Mô tả</th>
                  <th className={`w-24 ${th}`} />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {codes.length === 0 ? (
                  <EmptyRow cols={5} text="Chưa có mã cảnh báo nào." />
                ) : (
                  codes.map((row) => (
                    <tr key={row.key} data-alarm-code-row className="hover:bg-canvas/80">
                      <td className={td}>
                        <CodeBadge code={row.code} />
                      </td>
                      <td className={`${td} font-semibold text-ink`}>{row.name}</td>
                      <td className={`${td} text-ink-2`}>{row.unit || "—"}</td>
                      <td className={`${td} text-ink-2`}>{row.description}</td>
                      <td className={td}>
                        <RowActions
                          label="mã cảnh báo"
                          onEdit={() => {
                            setFormError("");
                            setEditing({ kind: "code", isNew: false, row: { ...row } });
                          }}
                          onDelete={() => setPendingRemove({ kind: "code", row })}
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </Section>
        </>
      )}

      <FormModal
        open={editing !== null}
        title={
          editing?.kind === "type"
            ? editing.isNew
              ? "Thêm loại cảnh báo"
              : "Sửa loại cảnh báo"
            : editing?.isNew
              ? "Thêm mã cảnh báo"
              : "Sửa mã cảnh báo"
        }
        size="md"
        onClose={() => setEditing(null)}
        footer={
          <>
            <button type="button" onClick={() => setEditing(null)} className={modalButton.secondary}>
              Hủy bỏ
            </button>
            <button type="button" onClick={() => void submitEditing()} disabled={saving} className={modalButton.primary}>
              {saving ? "Đang lưu..." : editing?.isNew ? "Thêm" : "Lưu thay đổi"}
            </button>
          </>
        }
      >
        <form
          className="grid gap-4 sm:grid-cols-[9rem_1fr]"
          onSubmit={(e) => {
            e.preventDefault();
            void submitEditing();
          }}
        >
          {editing?.kind === "type" ? (
            <>
              <Field label="Mã (Alarm_T)">
                <input
                  autoFocus
                  className="input font-mono"
                  inputMode="numeric"
                  value={editing.row.code}
                  onChange={(e) => setEditing({ ...editing, row: { ...editing.row, code: e.target.value } })}
                />
              </Field>
              <Field label="Tên hiển thị">
                <input
                  className="input"
                  value={editing.row.name}
                  placeholder="VD: Pickup"
                  onChange={(e) => setEditing({ ...editing, row: { ...editing.row, name: e.target.value } })}
                />
              </Field>
              <Field label="Ý nghĩa" wide>
                <CustomSelect
                  className="input"
                  value={editing.row.kind}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      row: { ...editing.row, kind: e.target.value === "dropout" ? "dropout" : "pickup" },
                    })
                  }
                >
                  <option value="pickup">Bắt đầu cảnh báo (pickup)</option>
                  <option value="dropout">Kết thúc cảnh báo (dropout)</option>
                </CustomSelect>
              </Field>
            </>
          ) : editing?.kind === "code" ? (
            <>
              <Field label="Mã (Alarm_C)">
                <input
                  autoFocus
                  className="input font-mono"
                  inputMode="numeric"
                  value={editing.row.code}
                  onChange={(e) => setEditing({ ...editing, row: { ...editing.row, code: e.target.value } })}
                />
              </Field>
              <Field label="Tên cảnh báo">
                <input
                  className="input"
                  value={editing.row.name}
                  placeholder="VD: Quá dòng"
                  onChange={(e) => setEditing({ ...editing, row: { ...editing.row, name: e.target.value } })}
                />
              </Field>
              <Field label="Đơn vị">
                <input
                  className="input"
                  value={editing.row.unit}
                  placeholder="VD: A"
                  onChange={(e) => setEditing({ ...editing, row: { ...editing.row, unit: e.target.value } })}
                />
              </Field>
              <Field label="Mô tả">
                <input
                  className="input"
                  value={editing.row.description}
                  placeholder="VD: Dòng pha vượt ngưỡng cài trên đồng hồ"
                  onChange={(e) => setEditing({ ...editing, row: { ...editing.row, description: e.target.value } })}
                />
              </Field>
            </>
          ) : null}
          {formError ? (
            <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 sm:col-span-2">{formError}</p>
          ) : null}
          <button type="submit" hidden aria-hidden />
        </form>
      </FormModal>

      <ConfirmDialog
        open={pendingRemove !== null}
        title={pendingRemove?.kind === "reset" ? "Khôi phục mặc định" : "Xác nhận xóa"}
        description={
          pendingRemove?.kind === "reset"
            ? "Thay toàn bộ bảng loại và mã cảnh báo bằng bảng mặc định? Các mã đã tự khai báo sẽ mất."
            : pendingRemove
              ? `Xóa ${pendingRemove.kind === "type" ? "loại" : "mã"} cảnh báo ${pendingRemove.row.code} "${pendingRemove.row.name}"?`
              : ""
        }
        confirmText={pendingRemove?.kind === "reset" ? "Khôi phục" : "Xác nhận xóa"}
        danger={pendingRemove?.kind !== "reset"}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setPendingRemove(null)}
      />
    </div>
  );
}

function Section({
  title,
  hint,
  action,
  footer,
  children,
  ...rest
}: {
  title: string;
  hint: string;
  action: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  [data: `data-${string}`]: boolean | undefined;
}) {
  return (
    <section className="space-y-3 rounded-card border border-line bg-surface p-4 shadow-sm sm:p-5" {...rest}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
          <p className="mt-0.5 max-w-3xl text-xs text-muted">{hint}</p>
        </div>
        {action}
      </div>
      <div className="overflow-x-auto rounded-xl border border-line">{children}</div>
      {footer ? <div className="flex justify-end">{footer}</div> : null}
    </section>
  );
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-brand px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-brand-hover"
    >
      <span className="text-base font-bold leading-none">+</span>
      {label}
    </button>
  );
}

function Field({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={`block min-w-0 ${wide ? "sm:col-span-2" : ""}`}>
      <span className="mb-1.5 block text-xs font-semibold tracking-wide text-muted">{label}</span>
      {children}
    </div>
  );
}

function CodeBadge({ code }: { code: string }) {
  return (
    <span className="inline-flex rounded-md bg-ink px-2 py-0.5 font-mono text-xs font-bold text-surface">{code}</span>
  );
}

function EmptyRow({ cols, text }: { cols: number; text: string }) {
  return (
    <tr>
      <td colSpan={cols} className="px-4 py-10 text-center text-sm text-muted">
        {text}
      </td>
    </tr>
  );
}

function RowActions({ label, onEdit, onDelete }: { label: string; onEdit: () => void; onDelete: () => void }) {
  return (
    <div className="flex justify-end gap-1">
      <button
        type="button"
        onClick={onEdit}
        title={`Sửa ${label}`}
        aria-label={`Sửa ${label}`}
        className="inline-flex h-9 w-9 items-center justify-center rounded-control border border-line-strong bg-surface text-muted transition-colors hover:bg-canvas hover:text-ink"
      >
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
          <path d="m15 5 4 4" />
        </svg>
      </button>
      <DeleteButton label={`Xóa ${label}`} onClick={onDelete} />
    </div>
  );
}
