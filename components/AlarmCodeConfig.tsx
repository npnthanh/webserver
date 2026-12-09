"use client";

import { DeleteButton } from "@/components/ui/DeleteButton";
import { useEffect, useMemo, useState } from "react";
import { CustomSelect } from "@/components/ui/CustomSelect";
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

/** Mã trùng / không phải số nguyên trong một bảng. */
function codeProblems(rows: { code: string }[]) {
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const row of rows) {
    const code = row.code.trim();
    if (!code) continue;
    if (!/^-?\d+$/.test(code)) problems.push(`Mã "${code}" phải là số nguyên`);
    else if (seen.has(code)) problems.push(`Mã ${code} bị trùng`);
    seen.add(code);
  }
  return problems;
}

/**
 * Cấu hình → Mã cảnh báo gateway: mapping mã số firmware gửi trong VAL (giống mã MT / MM):
 * Alarm_T → loại (Pickup / Dropout), Alarm_C → tên cảnh báo + đơn vị của Alarm_V.
 */
export function AlarmCodeConfig() {
  const [types, setTypes] = useState<TypeRow[]>([]);
  const [codes, setCodes] = useState<CodeRow[]>([]);
  const [saved, setSaved] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    loadAlarmCodes()
      .then((config) => {
        if (!active) return;
        const rows = toRows(config);
        setTypes(rows.types);
        setCodes(rows.codes);
        setSaved(JSON.stringify(config));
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

  const current = useMemo(() => toConfig(types, codes), [types, codes]);
  const dirty = !loading && JSON.stringify(current) !== saved;
  const problems = [...codeProblems(types).map((p) => `Loại cảnh báo: ${p}`), ...codeProblems(codes).map((p) => `Mã cảnh báo: ${p}`)];

  async function save() {
    if (problems.length) return;
    setSaving(true);
    setMessage(null);
    try {
      const result = await saveAlarmCodes(current);
      const rows = toRows(result);
      setTypes(rows.types);
      setCodes(rows.codes);
      setSaved(JSON.stringify(result));
      setMessage({ ok: true, text: "Đã lưu bảng mã cảnh báo." });
    } catch (error) {
      setMessage({ ok: false, text: error instanceof Error ? error.message : "Không lưu được bảng mã cảnh báo." });
    } finally {
      setSaving(false);
    }
  }

  const input =
    "h-9 w-full rounded-md border border-line bg-surface px-2.5 text-sm text-ink outline-none focus:border-brand";

  return (
    <div className="mx-auto max-w-[1400px] space-y-6 p-4 font-sans sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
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
        <div className="flex items-center gap-2">
          {dirty ? <span className="text-xs font-medium text-amber-700">Có thay đổi chưa lưu</span> : null}
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving || loading || !dirty || problems.length > 0}
            className="h-10 rounded-lg bg-brand px-4 text-sm font-semibold text-white shadow-sm hover:bg-brand-hover disabled:opacity-50"
          >
            {saving ? "Đang lưu..." : "Lưu thay đổi"}
          </button>
        </div>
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
      {problems.length ? (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {problems.map((problem) => (
            <p key={problem}>{problem}</p>
          ))}
        </div>
      ) : null}

      {loading ? <p className="py-10 text-center text-sm text-muted">Đang tải bảng mã cảnh báo...</p> : (
        <>
          <section className="space-y-3 rounded-card border border-line bg-surface p-4 shadow-sm sm:p-5" data-alarm-types>
            <div>
              <h2 className="text-[15px] font-semibold text-ink">Loại cảnh báo (Alarm_T)</h2>
              <p className="mt-0.5 text-xs text-muted">
                Pickup: bắt đầu vượt ngưỡng (cảnh báo đang xảy ra). Dropout: hết vượt ngưỡng (cảnh báo được ghi nhận là đã
                kết thúc).
              </p>
            </div>
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead className="bg-canvas/60 text-xs font-semibold tracking-wider text-muted uppercase">
                  <tr>
                    <th className="w-32 px-3 py-2">Mã (Alarm_T)</th>
                    <th className="px-3 py-2">Tên hiển thị</th>
                    <th className="w-56 px-3 py-2">Ý nghĩa</th>
                    <th className="w-12 px-3 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {types.map((row) => (
                    <tr key={row.key} data-alarm-type-row>
                      <td className="px-3 py-2">
                        <input
                          className={`${input} font-mono`}
                          inputMode="numeric"
                          aria-label="Mã loại cảnh báo"
                          value={row.code}
                          onChange={(e) => setTypes(types.map((r) => (r.key === row.key ? { ...r, code: e.target.value } : r)))}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          className={input}
                          aria-label="Tên loại cảnh báo"
                          value={row.name}
                          placeholder="VD: Pickup"
                          onChange={(e) => setTypes(types.map((r) => (r.key === row.key ? { ...r, name: e.target.value } : r)))}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <CustomSelect
                          className={input}
                          aria-label="Ý nghĩa loại cảnh báo"
                          value={row.kind}
                          onChange={(e) =>
                            setTypes(
                              types.map((r) =>
                                r.key === row.key ? { ...r, kind: e.target.value === "dropout" ? "dropout" : "pickup" } : r,
                              ),
                            )
                          }
                        >
                          <option value="pickup">Bắt đầu cảnh báo (pickup)</option>
                          <option value="dropout">Kết thúc cảnh báo (dropout)</option>
                        </CustomSelect>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <DeleteButton
                          label="Xóa loại cảnh báo"
                          onClick={() => setTypes(types.filter((r) => r.key !== row.key))}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button
              type="button"
              onClick={() => setTypes([...types, { key: nextKey(), code: "", name: "", kind: "pickup" }])}
              className="text-xs font-bold tracking-wide text-brand hover:underline"
            >
              + THÊM LOẠI
            </button>
          </section>

          <section className="space-y-3 rounded-card border border-line bg-surface p-4 shadow-sm sm:p-5" data-alarm-codes>
            <div>
              <h2 className="text-[15px] font-semibold text-ink">Mã cảnh báo (Alarm_C)</h2>
              <p className="mt-0.5 text-xs text-muted">
                Tên cảnh báo theo mã (VD vượt ngưỡng dòng điện, điện áp, công suất…) và đơn vị của giá trị Alarm_V. Mã chưa khai
                báo hiện là &quot;Cảnh báo gateway #mã&quot;.
              </p>
            </div>
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="bg-canvas/60 text-xs font-semibold tracking-wider text-muted uppercase">
                  <tr>
                    <th className="w-32 px-3 py-2">Mã (Alarm_C)</th>
                    <th className="px-3 py-2">Tên cảnh báo</th>
                    <th className="w-28 px-3 py-2">Đơn vị</th>
                    <th className="px-3 py-2">Mô tả</th>
                    <th className="w-12 px-3 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {codes.map((row) => (
                    <tr key={row.key} data-alarm-code-row>
                      <td className="px-3 py-2">
                        <input
                          className={`${input} font-mono`}
                          inputMode="numeric"
                          aria-label="Mã cảnh báo"
                          value={row.code}
                          onChange={(e) => setCodes(codes.map((r) => (r.key === row.key ? { ...r, code: e.target.value } : r)))}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          className={input}
                          aria-label="Tên cảnh báo"
                          value={row.name}
                          placeholder="VD: Quá dòng"
                          onChange={(e) => setCodes(codes.map((r) => (r.key === row.key ? { ...r, name: e.target.value } : r)))}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          className={input}
                          aria-label="Đơn vị"
                          value={row.unit}
                          placeholder="VD: A"
                          onChange={(e) => setCodes(codes.map((r) => (r.key === row.key ? { ...r, unit: e.target.value } : r)))}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          className={input}
                          aria-label="Mô tả"
                          value={row.description}
                          placeholder="VD: Dòng pha vượt ngưỡng cài trên đồng hồ"
                          onChange={(e) =>
                            setCodes(codes.map((r) => (r.key === row.key ? { ...r, description: e.target.value } : r)))
                          }
                        />
                      </td>
                      <td className="px-3 py-2 text-right">
                        <DeleteButton
                          label="Xóa mã cảnh báo"
                          onClick={() => setCodes(codes.filter((r) => r.key !== row.key))}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setCodes([...codes, { key: nextKey(), code: "", name: "", unit: "", description: "" }])}
                className="text-xs font-bold tracking-wide text-brand hover:underline"
              >
                + THÊM MÃ CẢNH BÁO
              </button>
              <button
                type="button"
                onClick={() => {
                  const rows = toRows(DEFAULT_ALARM_CONFIG);
                  setTypes(rows.types);
                  setCodes(rows.codes);
                }}
                className="text-xs font-medium text-muted hover:underline"
              >
                Khôi phục mặc định
              </button>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
