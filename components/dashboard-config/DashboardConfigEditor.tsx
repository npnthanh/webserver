"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { DashboardView } from "@/components/client/dashboard/DashboardView";
import { useDashboardBase, useDashboardContext, type DashboardBase } from "@/components/client/dashboard/useDashboardData";
import {
  Field,
  PickEditor,
  Segment,
  SourceEditor,
  Toggle,
  allowsAll,
  fitSource,
  inputClass,
  suggestTitle,
} from "@/components/dashboard-config/SourceEditor";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { CustomSelect } from "@/components/ui/CustomSelect";
import {
  ALL_UTILITIES,
  MAX_CARDS,
  calcMeta,
  dashCard,
  defaultDashboardConfig,
  newCardId,
  type DashBar,
  type DashCard,
  type DashDonut,
  type DashList,
  type DashPick,
  type DashSource,
  type DashboardConfig,
  type DashTrend,
} from "@/lib/dashboard-config";
import { saveProjectSettings } from "@/lib/project-settings";
import type { Project } from "@/lib/projects";
import { isElectricMeterType } from "@/lib/report-config";
import { formatAppNumberInput, parseAppNumber } from "@/lib/number-format";
import { vietnamFromStored, vietnamNow } from "@/lib/vietnam-time";

const electricOnly = (source: DashSource) => source.kind === "calc" && Boolean(calcMeta(source.id).electric);

/** Sửa dự án → Cấu hình trang chủ: bấm vào một khối trong bản xem trước để chỉnh khối đó. */
export function DashboardConfigEditor({ project }: { project: Project }) {
  const { base, failed, tick } = useDashboardBase(project);
  const [draft, setDraft] = useState<DashboardConfig | null>(null);
  /** Bản đã lưu gần nhất; null = dự án chưa lưu cấu hình. */
  const [saved, setSaved] = useState<string | null>(null);
  const [selected, setSelected] = useState("");
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  // Lần tải đầu: lấy cấu hình đang dùng làm bản nháp (các lần tự làm mới sau không đụng bản nháp).
  if (base && !draft) {
    setDraft(base.config);
    setSaved(base.configured ? JSON.stringify(base.config) : null);
    setSelected(base.config.cards[0] ? `card:${base.config.cards[0].id}` : "bar");
  }

  // Xem trước theo tháng có dữ liệu gần nhất.
  const lastAt = base ? Object.values(base.latest).map((sample) => sample.at).sort().at(-1) : undefined;
  const period = (lastAt ? vietnamFromStored(lastAt) : null) ?? vietnamNow();
  const { context, error } = useDashboardContext(project.id, base, draft, period.year, period.month, tick);
  const dirty = draft !== null && JSON.stringify(draft) !== saved;

  useEffect(() => {
    if (!dirty || saved === null) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, saved]);

  if (!base || !draft) {
    return (
      <p className="py-16 text-center text-sm text-muted">
        {failed ? "Không tải được cấu hình trang chủ. Hệ thống sẽ tự thử lại." : "Đang tải cấu hình trang chủ..."}
      </p>
    );
  }

  const update = (patch: Partial<DashboardConfig>) => setDraft({ ...draft, ...patch });
  const select = (id: string) => {
    setSelected(id);
    // Điện thoại: bảng thiết lập nằm dưới bản xem trước.
    if (window.innerWidth < 1280) window.setTimeout(() => panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
  };
  const problems = findProblems(draft, base);

  async function save() {
    if (!draft || problems.length) return;
    setSaving(true);
    try {
      await saveProjectSettings(project.id, { dashboardConfig: draft });
      setSaved(JSON.stringify(draft));
    } catch {
      // Thông báo lỗi đã hiện ở góc phải.
    } finally {
      setSaving(false);
    }
  }

  function addCard() {
    if (!draft || !base || draft.cards.length >= MAX_CARDS) return;
    const utility = base.utilities.find((item) => isElectricMeterType(item)) ?? base.utilities[0] ?? "Điện";
    const source: DashSource = { kind: "calc", id: "amount" };
    const card = dashCard(newCardId(), suggestTitle(source, utility, base), source, utility);
    update({ cards: [...draft.cards, card] });
    select(`card:${card.id}`);
  }

  const card = draft.cards.find((item) => `card:${item.id}` === selected);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3">
        <p className="text-sm text-ink-2">
          Bấm vào một khối trong bản xem trước để chỉnh.{" "}
          {saved === null ? <b className="text-caution">Đang dùng bố cục mặc định.</b> : dirty ? <b className="text-caution">Có thay đổi chưa lưu.</b> : null}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/du-an/${encodeURIComponent(project.id)}`}
            className="inline-flex h-9 items-center rounded-control border border-line px-3 text-[13px] font-medium text-ink hover:bg-subtle bg-surface shadow-xs"
          >
            Mở trang chủ
          </Link>
          <button
            type="button"
            onClick={() => setResetting(true)}
            className="h-9 rounded-control border border-line px-3 text-[13px] font-medium text-ink hover:bg-subtle bg-surface shadow-xs"
          >
            Về mặc định
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving || !dirty || problems.length > 0}
            className="h-9 rounded-control bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50 shadow-xs transition-colors"
          >
            {saving ? "Đang lưu..." : "Lưu trang chủ"}
          </button>
        </div>
        {problems.length ? (
          <ul className="w-full space-y-0.5 text-xs font-medium text-bad">
            {problems.map((item) => (
              <li key={item.id + item.text}>
                <button type="button" className="text-left hover:underline" onClick={() => select(item.id)}>
                  {item.text}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 rounded-card border border-line bg-subtle p-3 sm:p-5">
          {error ? <p className="mb-3 text-xs text-caution">Chưa tải được số liệu, hệ thống sẽ tự thử lại.</p> : null}
          <p className="mb-3 text-xs text-muted">
            Xem trước bằng số liệu thật tháng {String(period.month).padStart(2, "0")}/{period.year}
          </p>
          <div className="xl:[zoom:0.8]">
            <DashboardView
              projectId={project.id}
              config={draft}
              base={base}
              context={context}
              edit={{
                selected,
                onSelect: select,
                footer:
                  draft.cards.length < MAX_CARDS ? (
                    <button
                      type="button"
                      onClick={addCard}
                      className="min-h-[120px] rounded-card border-2 border-dashed border-line-strong text-sm font-semibold text-muted hover:border-brand/40 hover:text-brand"
                    >
                      + Thêm card
                    </button>
                  ) : null,
              }}
            />
          </div>
        </div>

        <div ref={panelRef} className="space-y-4 xl:sticky xl:top-4 xl:max-h-[calc(100vh-110px)] xl:overflow-y-auto">
          <section className="scroll-mt-4 rounded-card border border-line/70 bg-surface p-4 shadow-card" aria-label="Thiết lập khối đang chọn">
            {card ? (
              <CardPanel
                key={card.id}
                card={card}
                base={base}
                index={draft.cards.indexOf(card)}
                count={draft.cards.length}
                onChange={(next) => update({ cards: draft.cards.map((item) => (item.id === card.id ? next : item)) })}
                onMove={(step) => {
                  const cards = [...draft.cards];
                  const from = cards.indexOf(card);
                  cards.splice(from, 1);
                  cards.splice(from + step, 0, card);
                  update({ cards });
                }}
                onDuplicate={
                  draft.cards.length < MAX_CARDS
                    ? () => {
                        const copy = { ...card, id: newCardId() };
                        const at = draft.cards.indexOf(card) + 1;
                        update({ cards: [...draft.cards.slice(0, at), copy, ...draft.cards.slice(at)] });
                        setSelected(`card:${copy.id}`);
                      }
                    : undefined
                }
                onRemove={() => {
                  const at = draft.cards.indexOf(card);
                  const cards = draft.cards.filter((item) => item.id !== card.id);
                  update({ cards });
                  const next = cards[at] ?? cards[at - 1];
                  setSelected(next ? `card:${next.id}` : "bar");
                }}
              />
            ) : selected === "bar" ? (
              <BarPanel bar={draft.bar} base={base} onChange={(bar) => update({ bar })} />
            ) : selected === "donut" ? (
              <DonutPanel donut={draft.donut} base={base} onChange={(donut) => update({ donut })} />
            ) : selected === "ghg" ? (
              <Panel title="Phát thải khí nhà kính">
                <Visible value={draft.ghg.visible} onChange={(visible) => update({ ghg: { ...draft.ghg, visible } })} />
                <TitleInput value={draft.ghg.title} onChange={(title) => update({ ghg: { ...draft.ghg, title } })} />
                <Toggle
                  checked={draft.ghg.compare}
                  onChange={(compare) => update({ ghg: { ...draft.ghg, compare } })}
                  label="So sánh với tháng trước"
                />
                <Toggle
                  checked={draft.ghg.year}
                  onChange={(year) => update({ ghg: { ...draft.ghg, year } })}
                  label="Hiện tổng từ đầu năm"
                />
                <p className="text-xs leading-relaxed text-muted">Nguồn phát thải lấy từ Cấu hình khí nhà kính của dự án.</p>
              </Panel>
            ) : selected === "devices" ? (
              <ListPanel name="Trạng thái thiết bị" list={draft.devices} base={base} onChange={(devices) => update({ devices })} />
            ) : selected === "alerts" ? (
              <ListPanel name="Nhật ký cảnh báo" list={draft.alerts} base={base} onChange={(alerts) => update({ alerts })} />
            ) : (
              <p className="py-6 text-center text-sm text-muted">Bấm vào một khối để chỉnh.</p>
            )}
          </section>

          <section className="rounded-card border border-line/70 bg-surface p-4 shadow-card">
            <h2 className="mb-3 text-[17px] leading-6 font-semibold text-ink">Chung cho cả trang</h2>
            <Field
              label="Cách so với tháng trước"
              hint={
                draft.compareMode === "same"
                  ? "Đang giữa tháng thì chỉ so với đúng khoảng ngày giờ tương ứng của tháng trước."
                  : "Luôn so với trọn tháng trước (đầu tháng sẽ thấy giảm mạnh vì tháng này chưa hết)."
              }
            >
              <Segment
                label="Cách so với tháng trước"
                value={draft.compareMode}
                options={[
                  { value: "same", label: "Cùng khoảng ngày" },
                  { value: "full", label: "Trọn tháng trước" },
                ]}
                onChange={(compareMode) => update({ compareMode })}
              />
            </Field>
          </section>
        </div>
      </div>

      <ConfirmDialog
        open={resetting}
        title="Về bố cục mặc định"
        description="Thay toàn bộ cấu hình đang sửa bằng bố cục mặc định theo loại điểm đo của dự án? Chỉ áp dụng khi bấm Lưu trang chủ."
        confirmText="Về mặc định"
        danger={false}
        onConfirm={() => {
          const next = defaultDashboardConfig(base.utilities, base.meters);
          setDraft(next);
          setSelected(next.cards[0] ? `card:${next.cards[0].id}` : "bar");
          setResetting(false);
        }}
        onCancel={() => setResetting(false)}
      />
    </div>
  );
}

/** Lỗi phải sửa trước khi lưu. */
function findProblems(config: DashboardConfig, base: DashboardBase) {
  const list: { id: string; text: string }[] = [];
  const none = (pick: DashPick) => pick.points !== null && !pick.points.some((id) => base.meters.some((meter) => meter.id === id));
  const check = (id: string, name: string, item: DashPick & { source?: DashSource }) => {
    if (none(item)) list.push({ id, text: `${name}: chưa chọn điểm đo.` });
    if (item.source?.kind === "raw" && !item.source.key) list.push({ id, text: `${name}: chưa chọn thông số.` });
  };
  config.cards.forEach((card, index) => {
    const name = `Card "${card.title.trim() || index + 1}"`;
    if (!card.title.trim()) list.push({ id: `card:${card.id}`, text: `Card ${index + 1}: chưa đặt tên.` });
    check(`card:${card.id}`, name, card);
  });
  if (config.bar.visible) check("bar", "Biểu đồ tiêu thụ", config.bar);
  if (config.donut.visible) check("donut", "Biểu đồ tròn", config.donut);
  if (config.devices.visible) check("devices", "Trạng thái thiết bị", { utility: ALL_UTILITIES, points: config.devices.points });
  if (config.alerts.visible) check("alerts", "Nhật ký cảnh báo", { utility: ALL_UTILITIES, points: config.alerts.points });
  return list;
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-4">
      <h2 className="text-[17px] leading-6 font-semibold text-ink">{title}</h2>
      {children}
    </div>
  );
}

function TitleInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <Field label="Tên hiển thị">
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        maxLength={120}
        aria-label="Tên hiển thị"
        className={inputClass}
      />
    </Field>
  );
}

function Visible({ value, onChange }: { value: boolean; onChange: (value: boolean) => void }) {
  return <Toggle checked={value} onChange={onChange} label="Hiện khối này trên trang chủ" />;
}

/* ---------------- Card ---------------- */

function CardPanel({
  card,
  base,
  index,
  count,
  onChange,
  onMove,
  onDuplicate,
  onRemove,
}: {
  card: DashCard;
  base: DashboardBase;
  index: number;
  count: number;
  onChange: (card: DashCard) => void;
  onMove: (step: -1 | 1) => void;
  onDuplicate?: () => void;
  onRemove: () => void;
}) {
  const [targetText, setTargetText] = useState(card.target ? formatAppNumberInput(card.target.value) : "");
  const online = card.source.kind === "calc" && card.source.id === "online";
  const ghg = card.source.kind === "calc" && card.source.id === "ghg";

  /** Đổi nguồn dữ liệu / loại năng lượng: tên card đang để mặc định thì đổi theo. */
  function change(patch: Partial<DashCard>) {
    const next = fitSource({ ...card, ...patch }, "card", base.utilities);
    const auto = !card.title.trim() || card.title === suggestTitle(card.source, card.utility, base);
    if (auto) next.title = suggestTitle(next.source, next.utility, base);
    if (patch.source && (patch.source.kind !== card.source.kind || JSON.stringify(patch.source) !== JSON.stringify(card.source))) {
      next.trend = next.source.kind === "calc" ? calcMeta(next.source.id).trend : "none";
    }
    onChange(next);
  }

  const button = "h-8 rounded-lg border border-line px-2.5 text-xs font-medium text-ink hover:bg-subtle disabled:opacity-40 bg-surface";
  return (
    <Panel title={`Card ${index + 1}`}>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={button} disabled={index === 0} onClick={() => onMove(-1)} aria-label="Chuyển sang trái">
          ← Trái
        </button>
        <button type="button" className={button} disabled={index === count - 1} onClick={() => onMove(1)} aria-label="Chuyển sang phải">
          Phải →
        </button>
        <button type="button" className={button} disabled={!onDuplicate} onClick={onDuplicate}>
          Nhân bản
        </button>
        <button
          type="button"
          className="h-8 rounded-lg border border-bad/30 px-2.5 text-xs font-semibold text-bad hover:bg-bad-soft"
          onClick={onRemove}
        >
          Xoá card
        </button>
      </div>
      <TitleInput value={card.title} onChange={(title) => onChange({ ...card, title })} />
      <SourceEditor source={card.source} utility={card.utility} place="card" base={base} onChange={(source) => change({ source })} />
      {ghg ? (
        <p className="text-xs leading-relaxed text-muted">Tính theo mọi nguồn phát thải ở Cấu hình khí nhà kính, không chia theo điểm đo.</p>
      ) : (
        <PickEditor
          pick={card}
          base={base}
          allowAll={allowsAll(card.source, "card")}
          electricOnly={electricOnly(card.source)}
          onChange={(pick) => change(pick)}
        />
      )}
      {online ? null : (
        <>
          <Toggle
            checked={card.compare}
            onChange={(compare) => onChange({ ...card, compare })}
            label="So sánh với tháng trước"
            hint={
              card.source.kind === "raw" && card.source.agg === "latest"
                ? "Giá trị hiện tại so với trung bình tháng trước."
                : undefined
            }
          />
          {card.compare ? (
            <Field label="Màu khi so sánh">
              <CustomSelect
                aria-label="Màu khi so sánh"
                value={card.trend}
                onChange={(event) => onChange({ ...card, trend: event.target.value as DashTrend })}
                className={inputClass}
              >
                <option value="down">Giảm là tốt (xanh), tăng là xấu (cam)</option>
                <option value="up">Tăng là tốt (xanh), giảm là xấu (cam)</option>
                <option value="none">Không tô màu</option>
              </CustomSelect>
            </Field>
          ) : null}
        </>
      )}
      <Field label="Mức yêu cầu (không bắt buộc)" hint='Có mức yêu cầu thì card hiện "Đạt" / "Không đạt".'>
        <div className="flex gap-2">
          <CustomSelect
            aria-label="Kiểu mức yêu cầu"
            value={card.target?.op ?? "gte"}
            disabled={!card.target}
            onChange={(event) =>
              card.target && onChange({ ...card, target: { ...card.target, op: event.target.value as "gte" | "lte" } })
            }
            className="h-9 w-28 shrink-0 rounded-control border border-line bg-surface px-2 text-[13px] text-ink shadow-xs transition-colors hover:bg-subtle"
          >
            <option value="gte">Ít nhất ≥</option>
            <option value="lte">Tối đa ≤</option>
          </CustomSelect>
          <input
            value={targetText}
            inputMode="decimal"
            placeholder="VD: 0,9"
            aria-label="Giá trị mức yêu cầu"
            onChange={(event) => {
              const text = event.target.value.replace(/[^\d.,\s-]/g, "");
              setTargetText(text);
              const value = text.trim() === "" ? Number.NaN : parseAppNumber(text, Number.NaN);
              onChange({ ...card, target: Number.isFinite(value) ? { op: card.target?.op ?? "gte", value } : null });
            }}
            className={inputClass}
          />
        </div>
      </Field>
    </Panel>
  );
}

/* ---------------- Biểu đồ tiêu thụ ---------------- */

function BarPanel({ bar, base, onChange }: { bar: DashBar; base: DashboardBase; onChange: (bar: DashBar) => void }) {
  const place = bar.layout === "column" ? "column" : "rows";
  const change = (patch: Partial<DashBar>) => {
    const next = { ...bar, ...patch };
    onChange(fitSource(next, next.layout === "column" ? "column" : "rows", base.utilities));
  };
  return (
    <Panel title="Biểu đồ tiêu thụ">
      <Visible value={bar.visible} onChange={(visible) => onChange({ ...bar, visible })} />
      <TitleInput value={bar.title} onChange={(title) => onChange({ ...bar, title })} />
      <Field
        label="Kiểu biểu đồ"
        hint={
          bar.layout === "column"
            ? "Mỗi ngày một cột. Hợp với dự án có ít điểm đo."
            : "Mỗi loại / điểm đo một dòng. Hợp với dự án nhiều điểm đo (điện, nước, nhiệt, hơi…)."
        }
      >
        <Segment
          label="Kiểu biểu đồ"
          value={bar.layout}
          options={[
            { value: "column", label: "Cột theo ngày" },
            { value: "horizontal", label: "Ngang" },
          ]}
          onChange={(layout) => change({ layout })}
        />
      </Field>
      {bar.layout === "horizontal" ? (
        <Field label="Mỗi dòng là">
          <Segment
            label="Mỗi dòng là"
            value={bar.rowBy}
            options={[
              { value: "utility", label: "Một loại năng lượng" },
              { value: "point", label: "Một điểm đo" },
            ]}
            onChange={(rowBy) => change({ rowBy })}
          />
        </Field>
      ) : null}
      <SourceEditor source={bar.source} utility={bar.utility} place={place} base={base} onChange={(source) => change({ source })} />
      <PickEditor
        pick={bar}
        base={base}
        allowAll={allowsAll(bar.source, place)}
        electricOnly={electricOnly(bar.source)}
        onChange={(pick) => change(pick)}
      />
      <Toggle checked={bar.compare} onChange={(compare) => onChange({ ...bar, compare })} label="So sánh với tháng trước" />
    </Panel>
  );
}

/* ---------------- Biểu đồ tròn ---------------- */

function DonutPanel({ donut, base, onChange }: { donut: DashDonut; base: DashboardBase; onChange: (donut: DashDonut) => void }) {
  const raw = donut.source.kind === "raw";
  const change = (patch: Partial<DashDonut>) => {
    const next = fitSource({ ...donut, ...patch }, "donut", base.utilities);
    if (next.groupBy === "band" && (next.source.kind === "raw" || next.utility === ALL_UTILITIES)) {
      if (patch.groupBy === "band") {
        // Chia theo khung giờ: cần dữ liệu đã xử lý của một loại năng lượng.
        const utility = next.utility === ALL_UTILITIES ? (base.utilities.find((item) => isElectricMeterType(item)) ?? base.utilities[0] ?? "Điện") : next.utility;
        onChange({ ...next, utility, points: utility === next.utility ? next.points : null, source: raw ? { kind: "calc", id: "cost" } : next.source });
        return;
      }
      next.groupBy = "point";
    }
    onChange(next);
  };
  return (
    <Panel title="Biểu đồ tròn">
      <Visible value={donut.visible} onChange={(visible) => onChange({ ...donut, visible })} />
      <TitleInput value={donut.title} onChange={(title) => onChange({ ...donut, title })} />
      <Field
        label="Chia theo"
        hint={
          donut.groupBy === "band"
            ? "Điện: cao điểm / bình thường / thấp điểm. Loại khác: các khung giờ ở Cấu hình chi phí."
            : undefined
        }
      >
        <Segment
          label="Chia theo"
          value={donut.groupBy}
          options={[
            { value: "band", label: "Khung giờ" },
            { value: "point", label: "Điểm đo" },
            { value: "utility", label: "Loại" },
          ]}
          onChange={(groupBy) => change({ groupBy })}
        />
      </Field>
      <SourceEditor source={donut.source} utility={donut.utility} place="donut" base={base} onChange={(source) => change({ source })} />
      <PickEditor pick={donut} base={base} allowAll={allowsAll(donut.source, "donut")} onChange={(pick) => change(pick)} />
      <Toggle checked={donut.compare} onChange={(compare) => onChange({ ...donut, compare })} label="So sánh với tháng trước" />
      <Toggle
        checked={donut.avgPrice}
        onChange={(avgPrice) => onChange({ ...donut, avgPrice })}
        label="Hiện đơn giá bình quân"
        hint="Chỉ hiện khi chọn một loại năng lượng."
      />
    </Panel>
  );
}

function ListPanel({
  name,
  list,
  base,
  onChange,
}: {
  name: string;
  list: DashList;
  base: DashboardBase;
  onChange: (list: DashList) => void;
}) {
  return (
    <Panel title={name}>
      <Visible value={list.visible} onChange={(visible) => onChange({ ...list, visible })} />
      <TitleInput value={list.title} onChange={(title) => onChange({ ...list, title })} />
      <PickEditor
        pick={{ utility: ALL_UTILITIES, points: list.points }}
        base={base}
        allowAll
        lockUtility
        onChange={(pick) => onChange({ ...list, points: pick.points })}
      />
    </Panel>
  );
}
