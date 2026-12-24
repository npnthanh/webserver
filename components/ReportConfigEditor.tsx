"use client";

import { useEffect, useState } from "react";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { hydrateClientMeters } from "@/lib/client-meters";
import { hydrateDevices, loadDevices, type CatalogDevice } from "@/lib/devices";
import { configuredParamsForType, loadParamSources, type ParamSources } from "@/lib/utility-params";
import { hydrateProjectSettings, saveProjectSettings } from "@/lib/project-settings";
import { hydrateProjects } from "@/lib/projects";
import { loadReportTemplates } from "@/lib/report-templates";
import {
  PARAM_FIELD_PREFIX,
  copyTemplateIntoConfig,
  REPORTS,
  REPORT_FIELDS,
  defaultSelectedFieldsByReport,
  isElectricMeterType,
  isReportFieldAllowed,
  isReportConfigured,
  readReportConfig,
  reportFieldsFor,
  reportsForMeterType,
  type ReportConfig,
  type ReportHeaderFooterConfig,
  type ReportTemplate,
  type ReportTypeId,
} from "@/lib/report-config";

const HEADER_FIELDS: { key: Exclude<keyof ReportHeaderFooterConfig, "formCode" | "footerNote">; label: string }[] = [
  { key: "companyName", label: "Tên đơn vị / hệ thống (dòng đầu báo cáo)" },
  { key: "department", label: "Phòng ban lập báo cáo" },
  { key: "preparedByTitle", label: "Chức danh ô ký 1" },
  { key: "reviewedByTitle", label: "Chức danh ô ký 2" },
  { key: "approvedByTitle", label: "Chức danh ô ký 3" },
];

/**
 * Cấu hình báo cáo của dự án (Quản lý dự án → Cấu hình báo cáo).
 * Lưu vào project_settings.reportConfig; trang Báo cáo của khách hàng dùng làm mặc định.
 */
export function ReportConfigEditor({ projectId }: { projectId: string }) {
  const [config, setConfig] = useState<ReportConfig | null>(null);
  const [fieldTab, setFieldTab] = useState<ReportTypeId>("overview");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  // Loại điểm đo đang xem ở mục "Trường dữ liệu" (Điện / Nước / …) — trường hiển thị theo loại.
  const [meterTypes, setMeterTypes] = useState<string[]>([]);
  const [fieldUtility, setFieldUtility] = useState("Điện");
  const [devices, setDevices] = useState<CatalogDevice[]>(loadDevices);
  /** Mẫu cảnh báo / chi phí trong thư viện: gom thêm thông số đã cấu hình ở đó (VD Vm3). */
  const [paramSources, setParamSources] = useState<ParamSources>({ alerts: [], costs: [] });
  /** Mẫu Thư viện báo cáo (chọn để CHÉP vào cấu hình dự án). */
  const [templates, setTemplates] = useState<ReportTemplate[]>([]);
  const [pickedTemplate, setPickedTemplate] = useState("");

  useEffect(() => {
    void loadParamSources().then(setParamSources);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([
      hydrateProjects().catch(() => []),
      hydrateClientMeters(projectId).catch(() => []),
      hydrateDevices().catch(() => loadDevices()),
    ]).then(([projects, meters, deviceList]) => {
      if (!active) return;
      const project = projects.find((item) => item.id === projectId);
      const types = Array.from(
        new Set([...(project?.meterTypes ?? []), ...meters.map((m) => m.utility)].filter(Boolean) as string[]),
      );
      setMeterTypes(types);
      setDevices(deviceList);
      setFieldUtility((current) =>
        types.includes(current) ? current : types.find((type) => isElectricMeterType(type)) ?? types[0] ?? "Điện",
      );
    });
    return () => {
      active = false;
    };
  }, [projectId]);

  useEffect(() => {
    let active = true;
    void Promise.all([
      hydrateProjectSettings(projectId, { force: true }).catch(() => null),
      loadReportTemplates().catch(() => [] as ReportTemplate[]),
    ]).then(([settings, list]) => {
      if (!active) return;
      setTemplates(list);
      const loaded = readReportConfig(settings as Record<string, unknown> | null);
      // Dự án cũ đang liên kết trực tiếp với mẫu (sửa mẫu là dự án đổi theo): chuyển thành bản chép riêng.
      const linked = loaded.templateId ? list.find((item) => item.id === loaded.templateId) : undefined;
      if (linked) {
        setConfig(copyTemplateIntoConfig(loaded, linked));
        setNotice({
          ok: true,
          text: `Dự án đang liên kết trực tiếp với mẫu "${linked.name}". Đã chép mẫu vào cấu hình riêng của dự án — bấm Lưu cấu hình báo cáo để cố định.`,
        });
      } else if (!isReportConfigured(settings as Record<string, unknown> | null)) {
        // Dự án mới: chưa có loại báo cáo nào cho đến khi chọn mẫu (hoặc tự tích) và lưu.
        setConfig({ ...loaded, enabledReports: [] });
        setNotice({
          ok: true,
          text: "Dự án chưa cấu hình báo cáo: khách hàng chưa thấy báo cáo nào. Chọn mẫu từ Thư viện báo cáo (hoặc tích loại báo cáo) rồi bấm Lưu cấu hình báo cáo.",
        });
      } else {
        setConfig(loaded.templateId ? { ...loaded, templateId: undefined } : loaded);
      }
    });
    return () => {
      active = false;
    };
  }, [projectId]);

  if (!config) {
    return <p className="py-16 text-center text-sm text-muted">Đang tải cấu hình báo cáo...</p>;
  }

  const update = (patch: Partial<ReportConfig>) => setConfig({ ...config, ...patch });

  function toggleReport(id: ReportTypeId) {
    if (!config) return;
    const enabled = config.enabledReports.includes(id);
    // Luôn giữ ít nhất một loại báo cáo cho khách hàng.
    if (enabled && config.enabledReports.length === 1) return;
    const next = enabled ? config.enabledReports.filter((item) => item !== id) : [...config.enabledReports, id];
    update({ enabledReports: REPORTS.map((item) => item.id).filter((item) => next.includes(item)) });
  }

  /** Bật / tắt trường khách hàng được xem; trường đang tích ở trang khách cũng bỏ theo nếu bị tắt. */
  function toggleField(id: ReportTypeId, key: string) {
    if (!config) return;
    const current = config.allowedFields[id] ?? [];
    if (current.includes(key) && current.length <= 1) return;
    const next = current.includes(key) ? current.filter((item) => item !== key) : [...current, key];
    const allowed = REPORT_FIELDS[id].map((field) => field.key).filter((item) => next.includes(item));
    const selected = (config.fieldsByReport[id] ?? []).filter((item) => allowed.includes(item));
    update({
      allowedFields: { ...config.allowedFields, [id]: allowed },
      fieldsByReport: { ...config.fieldsByReport, [id]: selected.length ? selected : allowed },
    });
  }

  /** Trường theo thông số đo (param:…): mặc định được xem, bỏ tích thì ghi vào danh sách ẩn. */
  function toggleParamField(id: ReportTypeId, key: string) {
    if (!config) return;
    const hidden = config.hiddenParamFields?.[id] ?? [];
    const next = hidden.includes(key) ? hidden.filter((item) => item !== key) : [...hidden, key];
    update({ hiddenParamFields: { ...config.hiddenParamFields, [id]: next } });
  }

  /** Chép mẫu đang chọn vào form (bấm Lưu cấu hình báo cáo để ghi vào dự án). */
  function applyTemplate() {
    const tpl = templates.find((item) => item.id === pickedTemplate);
    if (!config || !tpl) return;
    setConfig(copyTemplateIntoConfig(config, tpl));
    setNotice({ ok: true, text: `Đã điền theo mẫu "${tpl.name}". Bấm Lưu cấu hình báo cáo để áp dụng cho dự án.` });
  }

  async function save() {
    if (!config) return;
    if (!config.enabledReports.length) {
      setNotice({ ok: false, text: "Chọn mẫu từ Thư viện báo cáo hoặc tích ít nhất một loại báo cáo trước khi lưu." });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      // Cấu hình dự án là bản riêng: bỏ liên kết trực tiếp với mẫu thư viện (nếu có từ trước).
      await saveProjectSettings(projectId, { reportConfig: { ...config, templateId: undefined } });
      setNotice({ ok: true, text: "Đã lưu cấu hình báo cáo." });
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : "Không lưu được cấu hình báo cáo." });
    } finally {
      setSaving(false);
    }
  }

  const cardClass = "rounded-card border border-line/70 bg-surface p-5 shadow-card";
  const inputClass =
    "h-9 w-full rounded-control border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-brand";
  const electricFields = isElectricMeterType(fieldUtility);
  const declaredParams = electricFields ? [] : configuredParamsForType(devices, fieldUtility, paramSources);
  const fieldReports = REPORTS.filter((item) => reportsForMeterType(fieldUtility).includes(item.id));
  const activeFieldTab = fieldReports.some((item) => item.id === fieldTab) ? fieldTab : fieldReports[0]?.id ?? "overview";
  const fieldsOf = (id: ReportTypeId) => reportFieldsFor(id, fieldUtility, declaredParams);
  const allowedCount = (id: ReportTypeId) =>
    fieldsOf(id).filter((field) => isReportFieldAllowed(config, id, field.key)).length;

  return (
    <div className="space-y-5">
      {/* 0. Mẫu từ Thư viện báo cáo (chép vào dự án) */}
      <section className={cardClass}>
        <h2 className="text-[17px] leading-6 font-semibold text-ink">Mẫu từ Thư viện báo cáo</h2>
        <p className="mt-0.5 text-sm text-muted">
          Chọn mẫu để điền sẵn loại báo cáo, tiêu đề, trường dữ liệu, header / footer và bố cục. Mẫu được chép vào dự án:
          khách hàng sửa trong dự án không ảnh hưởng mẫu, sửa mẫu trong thư viện cũng không ảnh hưởng dự án.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="w-full sm:w-96">
            <CustomSelect
              value={pickedTemplate}
              onChange={(event) => setPickedTemplate(event.target.value)}
              className="h-10 w-full rounded-control border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-brand"
            >
              <option value="">
                {templates.length ? "-- Chọn mẫu báo cáo --" : "Thư viện báo cáo chưa có mẫu"}
              </option>
              {templates
                .filter((item) => !meterTypes.length || meterTypes.includes(item.meterType))
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {item.meterType}
                  </option>
                ))}
            </CustomSelect>
          </div>
          <button
            type="button"
            onClick={applyTemplate}
            disabled={!pickedTemplate}
            className="h-10 rounded-control bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50 shadow-xs transition-colors"
          >
            Điền theo mẫu
          </button>
          <span className="text-xs text-muted">
            Mẫu đã chép: <strong className="text-ink-2">{config.sourceTemplateName || "Chưa chọn"}</strong>
          </span>
        </div>
      </section>

      {/* 1. Loại báo cáo + tiêu đề */}
      <section className={cardClass}>
        <h2 className="text-[17px] leading-6 font-semibold text-ink">Loại báo cáo khách hàng được xem</h2>
        <p className="mt-0.5 text-sm text-muted">
          Loại báo cáo bỏ tích sẽ không hiện ở trang Báo cáo của khách. Đặt tiêu đề in trên báo cáo (bỏ trống = tiêu đề
          chuẩn).
        </p>
        <div className="mt-4 divide-y divide-line rounded-lg border border-line">
          {REPORTS.map((item, index) => {
            const enabled = config.enabledReports.includes(item.id);
            return (
              <div key={item.id} className="grid gap-2 px-4 py-3 sm:grid-cols-[minmax(220px,1fr)_2fr] sm:items-center">
                <label className="inline-flex cursor-pointer items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={() => toggleReport(item.id)}
                    className="check-box"
                  />
                  <span>
                    <span className={`block text-sm font-semibold ${enabled ? "text-ink" : "text-muted"}`}>
                      {index + 1}. {item.name}
                    </span>
                    <span className="block tabular-nums text-xs text-muted">{item.formCode}</span>
                  </span>
                </label>
                <input
                  value={config.titles[item.id] ?? ""}
                  disabled={!enabled}
                  onChange={(event) => update({ titles: { ...config.titles, [item.id]: event.target.value } })}
                  placeholder={item.title}
                  className={`${inputClass} font-semibold tracking-wide disabled:bg-subtle disabled:text-muted`}
                />
              </div>
            );
          })}
        </div>
      </section>

      {/* 2. Bố cục mặc định */}
      <section className={cardClass}>
        <h2 className="text-[17px] leading-6 font-semibold text-ink">Bố cục mặc định</h2>
        <p className="mt-0.5 text-sm text-muted">Khách hàng vẫn đổi được khi xuất từng báo cáo.</p>
        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3">
          {(
            [
              ["chart", "Hiển thị biểu đồ"],
              ["summary", "Bảng dữ liệu tổng hợp"],
              ["detail", "Bảng dữ liệu chi tiết"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-2">
              <input
                type="checkbox"
                checked={config.layout[key]}
                onChange={() => update({ layout: { ...config.layout, [key]: !config.layout[key] } })}
                className="check-box"
              />
              {label}
            </label>
          ))}
          <div className="inline-flex items-center gap-2 text-sm font-medium text-ink-2">
            Định dạng xuất mặc định
            <CustomSelect
              value={config.layout.format}
              onChange={(event) =>
                update({ layout: { ...config.layout, format: event.target.value === ".xlsx" ? ".xlsx" : ".pdf" } })
              }
              className="h-9 min-w-[170px] rounded-control border border-line bg-surface px-3 text-sm text-ink-2 outline-none focus:border-brand"
            >
              <option value=".pdf">.pdf (Bản in chuẩn A4)</option>
              <option value=".xlsx">.xlsx (Bảng tính Excel)</option>
            </CustomSelect>
          </div>
        </div>
      </section>

      {/* 3. Header & Footer */}
      <section className={cardClass}>
        <h2 className="text-[17px] leading-6 font-semibold text-ink">Header & Footer</h2>
        <p className="mt-0.5 text-sm text-muted">In ở đầu và cuối mọi báo cáo của dự án (bản xem trước, PDF, Excel).</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {HEADER_FIELDS.map((field) => (
            <label key={field.key} className="block">
              <span className="mb-1 block text-[13px] font-medium text-ink-2">{field.label}</span>
              <input
                value={config.headerFooter[field.key]}
                onChange={(event) =>
                  update({ headerFooter: { ...config.headerFooter, [field.key]: event.target.value } })
                }
                className={inputClass}
              />
            </label>
          ))}
          <label className="block sm:col-span-2">
            <span className="mb-1 block text-[13px] font-medium text-ink-2">Ghi chú cuối trang</span>
            <textarea
              value={config.headerFooter.footerNote}
              onChange={(event) => update({ headerFooter: { ...config.headerFooter, footerNote: event.target.value } })}
              rows={2}
              className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-brand"
            />
          </label>
        </div>
      </section>

      {/* 4. Trường dữ liệu mặc định */}
      <section className={cardClass}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-[17px] leading-6 font-semibold text-ink">Trường dữ liệu khách hàng được xem</h2>
            <p className="mt-0.5 text-sm text-muted">
              Trường bỏ tích sẽ ẩn hẳn ở trang Báo cáo của khách (cả bản xem trước và file xuất). Khách chỉ chọn trong các
              trường được tích ở đây.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              const all = REPORT_FIELDS[activeFieldTab].map((field) => field.key);
              update({
                allowedFields: { ...config.allowedFields, [activeFieldTab]: all },
                fieldsByReport: {
                  ...config.fieldsByReport,
                  [activeFieldTab]: defaultSelectedFieldsByReport()[activeFieldTab],
                },
                hiddenParamFields: { ...config.hiddenParamFields, [activeFieldTab]: [] },
              });
            }}
            className="text-xs font-semibold text-muted hover:underline"
          >
            Cho xem tất cả
          </button>
        </div>
        {meterTypes.length > 1 ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-muted">Loại điểm đo:</span>
            {meterTypes.map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => setFieldUtility(type)}
                className={`h-8 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                  type === fieldUtility
                    ? "border-brand bg-brand-soft text-brand"
                    : "border-line bg-surface text-ink-2 hover:bg-subtle"
                }`}
              >
                {type}
              </button>
            ))}
          </div>
        ) : null}
        {electricFields ? null : (
          <p className="mt-2 rounded-xl border border-caution/30 bg-caution-soft px-3 py-2 text-[13px] leading-relaxed text-caution">
            Loại {fieldUtility} không có báo cáo chi phí 3 giá / khí nhà kính và các trường riêng của điện. Trường cùng tên
            (điểm đo, tổng tiêu thụ, chỉ số đầu / cuối kỳ…) dùng chung quyền xem với Điện; trường thông số đo (VD Qm3s) chỉ
            áp cho loại này.
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {fieldReports.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFieldTab(item.id)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors ${
                activeFieldTab === item.id
                  ? "bg-ok-soft font-semibold text-brand"
                  : "bg-subtle text-ink-2 hover:text-ink"
              }`}
            >
              {item.name}
              <span className={activeFieldTab === item.id ? "text-white/80" : "text-muted"}>
                {allowedCount(item.id)}/{fieldsOf(item.id).length}
              </span>
            </button>
          ))}
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {fieldsOf(activeFieldTab).map((field) => {
            const isParam = field.key.startsWith(PARAM_FIELD_PREFIX);
            const checked = isReportFieldAllowed(config, activeFieldTab, field.key);
            return (
              <label
                key={field.key}
                className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs transition-colors ${
                  checked
                    ? "border-brand/30 bg-brand-soft/70 font-semibold text-brand-deep"
                    : "border-line bg-surface text-ink-2 hover:bg-subtle"
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() =>
                    isParam ? toggleParamField(activeFieldTab, field.key) : toggleField(activeFieldTab, field.key)
                  }
                  className="check-box"
                />
                <span className="truncate">{field.label}</span>
              </label>
            );
          })}
        </div>
      </section>

      <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center justify-end gap-3 border-t border-line bg-canvas/95 px-1 py-3 backdrop-blur">
        {notice ? (
          <span className={`text-sm font-medium ${notice.ok ? "text-brand" : "text-bad"}`}>{notice.text}</span>
        ) : null}
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="inline-flex h-10 items-center rounded-control bg-brand px-5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover disabled:opacity-50 transition-colors"
        >
          {saving ? "Đang lưu..." : "Lưu cấu hình báo cáo"}
        </button>
      </div>
    </div>
  );
}
