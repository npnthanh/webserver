"use client";

import { EmissionTabs } from "@/components/EmissionTabs";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { CustomSelect } from "@/components/ui/CustomSelect";
import {
  formatFactorValue,
  hydrateFactorGroups,
  parseFactorNumber,
  type FactorGroup,
  type GasValue,
} from "@/lib/emission-factors";
import {
  DEFAULT_TEMPLATE_FORMULA,
  deleteGhgTemplate,
  hydrateGhgTemplates,
  saveGhgTemplate,
  type GhgManualTemplate,
} from "@/lib/ghg-templates";
import { formatAppNumber, formatAppNumberInput, formatLiveNumberInput, parseAppNumber } from "@/lib/number-format";
import { validateGhgFormula, variableKeyAt } from "@/lib/ghg-sources";

type MultiplierDraft = { id: string; label: string; symbol: string; value: string; unit: string };
/** Biến số liệu (cột A, B, C… khi nhập số liệu). */
type VariableDraft = { key: string; label: string; unit: string; defaultValue: string };

type Draft = {
  id: string;
  name: string;
  variables: VariableDraft[];
  factorGroupId: string;
  multipliers: MultiplierDraft[];
  formula: string;
};

function emptyDraft(): Draft {
  return {
    id: "",
    name: "",
    variables: [{ key: "A", label: "", unit: "lít", defaultValue: "" }],
    factorGroupId: "",
    multipliers: [],
    formula: DEFAULT_TEMPLATE_FORMULA,
  };
}

/** Ký hiệu chữ cái chưa dùng đầu tiên (A, B, C, …). */
function nextVariableKey(variables: VariableDraft[]) {
  for (let index = 0; index < 26; index += 1) {
    const key = variableKeyAt(index);
    if (!variables.some((item) => item.key === key)) return key;
  }
  return "";
}

const OPERATORS: { label: string; insert: string }[] = [
  { label: "+", insert: " + " },
  { label: "−", insert: " - " },
  { label: "×", insert: " * " },
  { label: "÷", insert: " / " },
  { label: "(", insert: "(" },
  { label: ")", insert: ")" },
];

function plainGasLabel(gas: Pick<GasValue, "key" | "label">) {
  const fromLabel = gas.label.replaceAll("₂", "2").replaceAll("₃", "3").replaceAll("₄", "4").replace(/\s+/g, "");
  return fromLabel || gas.key.toUpperCase();
}

function gasToken(gas: Pick<GasValue, "key" | "label">) {
  return `[${plainGasLabel(gas)}]`;
}

export function GhgTemplateConfig() {
  const [templates, setTemplates] = useState<GhgManualTemplate[]>([]);
  const [groups, setGroups] = useState<FactorGroup[]>([]);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [formOpen, setFormOpen] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [toDelete, setToDelete] = useState<GhgManualTemplate | null>(null);
  const formulaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([hydrateGhgTemplates(), hydrateFactorGroups()]).then(([rows, nextGroups]) => {
      if (!active) return;
      setTemplates(rows);
      setGroups(nextGroups);
    });
    return () => {
      active = false;
    };
  }, []);

  const groupById = useMemo(() => new Map(groups.map((group) => [group.id, group])), [groups]);
  const selectedGroup = groupById.get(draft.factorGroupId);

  function patch(next: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...next }));
    if (error) setError("");
  }

  function openNew() {
    setDraft(emptyDraft());
    setError("");
    setFormOpen(true);
  }

  function openEdit(template: GhgManualTemplate) {
    setDraft({
      id: template.id,
      name: template.name,
      variables: template.variables.map((variable) => ({
        key: variable.key,
        label: variable.label === "Số liệu" ? "" : variable.label,
        unit: variable.unit,
        defaultValue: variable.defaultValue == null ? "" : formatAppNumber(variable.defaultValue, { maxDecimals: 6 }),
      })),
      factorGroupId: template.factorGroupId,
      multipliers: template.multipliers.map((row) => ({ ...row, value: formatFactorValue(row.value) })),
      formula: template.formula,
    });
    setError("");
    setFormOpen(true);
  }

  function selectGroup(groupId: string) {
    const group = groupById.get(groupId);
    setDraft((current) => {
      const trimmed = current.formula.trim();
      const isDefault = !trimmed || trimmed === DEFAULT_TEMPLATE_FORMULA;
      const first = group?.gases[0];
      return {
        ...current,
        factorGroupId: groupId,
        formula: isDefault && first ? `{A} * ${gasToken(first)}` : current.formula,
      };
    });
  }

  function insertToken(token: string) {
    const el = formulaRef.current;
    const start = el?.selectionStart ?? draft.formula.length;
    const end = el?.selectionEnd ?? draft.formula.length;
    const next = `${draft.formula.slice(0, start)}${token}${draft.formula.slice(end)}`;
    patch({ formula: next });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  }

  /** Tham số dùng được trong công thức: biến A, B…, khí của hệ số phát thải, ký hiệu hệ số nhân. */
  const allowedTokens = [
    ...draft.variables.map((item) => item.key),
    ...(selectedGroup?.gases ?? []).flatMap((gas) => [plainGasLabel(gas), gas.key, gas.label]),
    ...draft.multipliers.filter((row) => row.symbol.trim()).map((row) => row.symbol.trim()),
    "Hệ số phát thải",
    "EF",
    // Công thức cũ
    "Giá trị thủ công",
  ];
  const formulaError = validateGhgFormula(draft.formula, allowedTokens);

  function updateVariable(key: string, next: Partial<VariableDraft>) {
    patch({ variables: draft.variables.map((item) => (item.key === key ? { ...item, ...next } : item)) });
  }

  async function submit() {
    const name = draft.name.trim();
    if (!name) return setError("Vui lòng nhập tên nguồn phát thải.");
    if (draft.variables.some((item) => !item.unit.trim())) return setError("Vui lòng nhập đơn vị cho mỗi cột số liệu.");
    const variables = draft.variables.map((item) => ({
      key: item.key,
      label: item.label.trim() || (item.key === "A" ? "Số liệu" : item.key),
      unit: item.unit.trim(),
      defaultValue: item.defaultValue.trim() ? parseAppNumber(item.defaultValue, Number.NaN) : null,
    }));
    if (variables.some((item) => item.defaultValue != null && !Number.isFinite(item.defaultValue))) {
      return setError("Giá trị mặc định không hợp lệ.");
    }
    if (formulaError) return setError(formulaError);
    const filled = draft.multipliers.filter((row) => row.label.trim() || row.symbol.trim() || row.value.trim());
    if (filled.some((row) => !row.label.trim() || !row.symbol.trim() || !row.value.trim())) {
      return setError("Mỗi hệ số nhân cần đủ tên, ký hiệu và giá trị.");
    }
    const symbols = filled.map((row) => row.symbol.trim());
    if (new Set(symbols).size !== symbols.length) return setError("Ký hiệu hệ số nhân không được trùng nhau.");
    if ((!selectedGroup || selectedGroup.gases.length === 0) && filled.length === 0) {
      return setError("Chọn hệ số phát thải hoặc thêm ít nhất một hệ số nhân để tính toán.");
    }
    setSaving(true);
    try {
      setTemplates(
        await saveGhgTemplate({
          id: draft.id,
          name,
          // Đơn vị / giá trị mặc định cũ = biến A (các trang chưa dùng nhiều biến vẫn đọc được).
          unit: variables[0]?.unit ?? "",
          defaultValue: variables[0]?.defaultValue ?? null,
          variables,
          factorGroupId: draft.factorGroupId,
          multipliers: filled.map((row) => ({
            id: row.id,
            label: row.label.trim(),
            symbol: row.symbol.trim(),
            value: parseFactorNumber(row.value),
            unit: row.unit.trim() || "tấn CO2e",
          })),
          formula: draft.formula.trim(),
        }),
      );
      setFormOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không lưu được nguồn phát thải.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-[1400px] space-y-6 p-4 font-sans sm:p-6 lg:p-8">
      <div>
        <EmissionTabs />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">Công thức phát thải</h1>
        {!formOpen ? (
          <button
            type="button"
            onClick={openNew}
            className="h-10 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700"
          >
            + Thêm công thức
          </button>
        ) : null}
      </div>

      {formOpen ? (
        <section className="space-y-5 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-6">
          <h2 className="text-[15px] font-semibold text-slate-800">
            {draft.id ? "Sửa công thức phát thải" : "Thêm công thức phát thải"}
          </h2>
          <Field label="TÊN NGUỒN PHÁT THẢI">
            <input
              className="input"
              value={draft.name}
              onChange={(e) => patch({ name: e.target.value })}
              placeholder="VD: Phát thải từ tiêu thụ dầu FO cho lò hơi"
            />
          </Field>
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-[11px] font-semibold tracking-wide text-slate-500">CỘT SỐ LIỆU NHẬP</span>
                <p className="text-[11px] text-slate-400">
                  Mỗi cột là một số liệu khách hàng nhập theo tháng (có thể nhiều dòng / tháng). Dùng trong công thức bằng
                  ký hiệu {"{A}"}, {"{B}"}… File Excel mẫu tự có các cột này.
                </p>
              </div>
              <button
                type="button"
                disabled={draft.variables.length >= 26}
                onClick={() =>
                  patch({
                    variables: [...draft.variables, { key: nextVariableKey(draft.variables), label: "", unit: "", defaultValue: "" }],
                  })
                }
                className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
              >
                + Thêm cột
              </button>
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead className="bg-slate-50 text-[11px] font-semibold tracking-wide text-slate-400">
                  <tr>
                    <th className="w-16 px-3 py-2">CỘT</th>
                    <th className="px-3 py-2">TÊN SỐ LIỆU</th>
                    <th className="w-44 px-3 py-2">GIÁ TRỊ MẶC ĐỊNH</th>
                    <th className="w-36 px-3 py-2">ĐƠN VỊ</th>
                    <th className="w-12 px-3 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {draft.variables.map((variable) => (
                    <tr key={variable.key}>
                      <td className="px-3 py-2">
                        <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 font-mono text-sm font-bold text-white">
                          {variable.key}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <input
                          className="input h-9"
                          value={variable.label}
                          onChange={(e) => updateVariable(variable.key, { label: e.target.value })}
                          placeholder={variable.key === "A" ? "VD: Lượng dầu tiêu thụ" : "VD: Số giờ chạy máy"}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          className="input h-9"
                          inputMode="decimal"
                          value={variable.defaultValue}
                          onChange={(e) => updateVariable(variable.key, { defaultValue: formatLiveNumberInput(e.target.value) })}
                          onBlur={(e) => updateVariable(variable.key, { defaultValue: formatAppNumberInput(e.target.value) })}
                          placeholder="Tùy chọn"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          className="input h-9"
                          value={variable.unit}
                          onChange={(e) => updateVariable(variable.key, { unit: e.target.value })}
                          placeholder="lít, kg, giờ…"
                        />
                      </td>
                      <td className="px-3 py-2 text-right">
                        {variable.key !== "A" ? (
                          <button
                            type="button"
                            onClick={() => patch({ variables: draft.variables.filter((item) => item.key !== variable.key) })}
                            className="h-8 rounded-lg px-2 text-xs font-semibold text-rose-500 hover:bg-rose-50"
                            aria-label={`Xóa cột ${variable.key}`}
                          >
                            Xóa
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <Field label="HỆ SỐ PHÁT THẢI (TÙY CHỌN)">
            <CustomSelect className="input" value={draft.factorGroupId} onChange={(e) => selectGroup(e.target.value)}>
              <option value="">Không dùng hệ số phát thải</option>
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </CustomSelect>
            {selectedGroup ? (
              <ul className="mt-2 space-y-1 rounded-lg bg-slate-50 px-3 py-2 text-xs">
                {selectedGroup.gases.map((gas) => (
                  <li key={gas.key} className="flex items-center justify-between gap-3">
                    <span className="font-medium text-slate-700">{plainGasLabel(gas)}</span>
                    <strong className="font-mono text-slate-800">
                      {formatFactorValue(gas.value)} {gas.unit}
                    </strong>
                  </li>
                ))}
              </ul>
            ) : null}
          </Field>

          <div>
            <div className="mb-2 flex items-center justify-between gap-3">
              <span className="text-[11px] font-semibold tracking-wide text-slate-500">HỆ SỐ NHÂN</span>
              <button
                type="button"
                onClick={() =>
                  patch({
                    multipliers: [
                      ...draft.multipliers,
                      { id: `mul-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, label: "", symbol: "", value: "", unit: "" },
                    ],
                  })
                }
                className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
              >
                + Thêm hệ số nhân
              </button>
            </div>
            {draft.multipliers.length ? (
              <div className="space-y-2">
                {draft.multipliers.map((row) => {
                  const update = (next: Partial<MultiplierDraft>) =>
                    patch({ multipliers: draft.multipliers.map((item) => (item.id === row.id ? { ...item, ...next } : item)) });
                  return (
                    <div key={row.id} className="grid grid-cols-[1.4fr_0.8fr_1fr_1fr_auto] items-center gap-2">
                      <input className="input h-9" value={row.label} onChange={(e) => update({ label: e.target.value })} placeholder="Tên (VD: Nhiệt trị)" />
                      <input
                        className="input h-9 font-mono"
                        value={row.symbol}
                        onChange={(e) => update({ symbol: e.target.value.replace(/[{}[\]]/g, "") })}
                        placeholder="Q"
                      />
                      <input
                        className="input h-9 font-mono"
                        inputMode="decimal"
                        value={row.value}
                        onChange={(e) => update({ value: formatLiveNumberInput(e.target.value) })}
                        onBlur={(e) => update({ value: formatAppNumberInput(e.target.value) })}
                        placeholder="43 215"
                      />
                      <input className="input h-9" value={row.unit} onChange={(e) => update({ unit: e.target.value })} placeholder="kJ/kg" />
                      <button
                        type="button"
                        onClick={() => patch({ multipliers: draft.multipliers.filter((item) => item.id !== row.id) })}
                        className="h-9 rounded-lg px-2 text-xs font-semibold text-rose-500 hover:bg-rose-50"
                        aria-label="Xóa hệ số nhân"
                      >
                        Xóa
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-slate-400">Chưa có hệ số nhân.</p>
            )}
          </div>

          <Field label="CÔNG THỨC TÍNH (TẤN CO₂E)">
            <div className="overflow-hidden rounded-xl border border-slate-200 focus-within:border-emerald-500">
              <textarea
                ref={formulaRef}
                rows={3}
                value={draft.formula}
                onChange={(e) => patch({ formula: e.target.value })}
                className="w-full resize-none bg-white px-3 pt-3 pb-2 font-mono text-sm text-slate-800 outline-none"
              />
              <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 px-3 py-2">
                <span className="mr-1 text-[11px] font-semibold text-slate-400">Phép tính</span>
                {OPERATORS.map((op) => (
                  <button
                    key={op.label}
                    type="button"
                    onClick={() => insertToken(op.insert)}
                    className="h-8 min-w-8 rounded-lg border border-slate-200 bg-white px-2 font-mono text-sm font-bold text-slate-700 hover:bg-slate-50"
                  >
                    {op.label}
                  </button>
                ))}
                <span className="mr-1 ml-3 text-[11px] font-semibold text-slate-400">Số liệu</span>
                {draft.variables.map((variable) => (
                  <TokenButton key={variable.key} onClick={() => insertToken(`{${variable.key}}`)}>
                    {variable.key}
                    {variable.label ? ` · ${variable.label}` : ""}
                  </TokenButton>
                ))}
              </div>
              <div className="flex flex-wrap justify-end gap-2 px-3 pb-3">
                {(selectedGroup?.gases ?? []).map((gas) => (
                  <TokenButton key={gas.key} onClick={() => insertToken(gasToken(gas))}>
                    {gasToken(gas)}
                  </TokenButton>
                ))}
                {draft.multipliers
                  .filter((row) => row.symbol.trim())
                  .map((row) => (
                    <TokenButton key={row.id} onClick={() => insertToken(`{${row.symbol.trim()}}`)}>
                      [{row.symbol.trim()}]
                    </TokenButton>
                  ))}
              </div>
            </div>
            {formulaError ? (
              <p className="mt-1.5 rounded-lg bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700">⚠ {formulaError}</p>
            ) : (
              <p className="mt-1.5 text-xs font-medium text-emerald-700">✓ Công thức hợp lệ</p>
            )}
          </Field>

          {error ? <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">{error}</p> : null}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void submit()}
              disabled={saving}
              className="h-10 rounded-xl bg-emerald-600 px-5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {saving ? "Đang lưu..." : "Lưu"}
            </button>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-600 hover:bg-slate-50"
            >
              Hủy
            </button>
          </div>
        </section>
      ) : null}

      <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/60 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <th className="px-4 py-3">Nguồn phát thải</th>
                <th className="px-4 py-3">Cột số liệu</th>
                <th className="px-4 py-3">Hệ số phát thải</th>
                <th className="px-4 py-3">Công thức</th>
                <th className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {templates.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                    Chưa có công thức phát thải nào.
                  </td>
                </tr>
              ) : (
                templates.map((template) => (
                  <tr key={template.id} className="hover:bg-slate-50/80">
                    <td className="px-4 py-3 font-semibold text-slate-900">{template.name}</td>
                    <td className="px-4 py-3 text-slate-700">
                      {template.variables.map((variable) => `${variable.key}: ${variable.unit}`).join(" · ")}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {groupById.get(template.factorGroupId)?.name ?? (template.factorGroupId ? template.factorGroupId : "—")}
                    </td>
                    <td className="max-w-[320px] truncate px-4 py-3 font-mono text-[11px] text-slate-600" title={template.formula}>
                      {template.formula}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(template)}
                          className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                        >
                          Sửa
                        </button>
                        <button
                          type="button"
                          onClick={() => setToDelete(template)}
                          className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                        >
                          Xóa
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <ConfirmDialog
        open={Boolean(toDelete)}
        title="Xóa công thức phát thải"
        description={`Xóa "${toDelete?.name}" khỏi danh sách? Các nguồn đã thêm vào dự án vẫn giữ nguyên cấu hình.`}
        onConfirm={() => {
          if (!toDelete) return;
          void deleteGhgTemplate(toDelete.id).then(setTemplates);
          setToDelete(null);
        }}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="block min-w-0">
      <span className="mb-1.5 block text-[11px] font-semibold tracking-wide text-slate-500">{label}</span>
      {children}
    </div>
  );
}

function TokenButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-lg bg-emerald-50 px-2 py-1 font-mono text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
    >
      {children}
    </button>
  );
}
