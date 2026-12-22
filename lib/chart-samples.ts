import { unpackSeries, type PackedPoint } from "@/lib/chart-series";
import { notifySessionExpired } from "@/lib/db-client";
import type { ProjectGatewaySample } from "@/lib/gateway-series";

/**
 * Kho mẫu của trang Biểu đồ: chỉ tải điểm đo đang chọn và thông số của tab đang xem, tải thêm khi đổi tab / thêm điểm đo.
 * Kho giữ số liệu của MỘT kỳ xem; đổi kỳ thì bỏ hết.
 */
export type ChartIndex = { points: string[]; keys: Record<string, string[]> };
export type SampleEntry = { keys: Set<string>; rows: ProjectGatewaySample[] };
export type SampleSnapshot = { span: string; points: Map<string, SampleEntry> };
export type SampleSpan = { projectId: string; from: string; to: string; limit: number };

export const EMPTY_SNAPSHOT: SampleSnapshot = { span: "", points: new Map() };

/** Số điểm đo mỗi lượt tải: giữ gói trả về và địa chỉ yêu cầu vừa phải. */
const POINTS_PER_REQUEST = 15;
/** Các điểm đo có bản tin cuối cách nhau dưới mức này thì xin phần mới chung một lượt. */
const TAIL_GROUP_MS = 120_000;

async function getJson<T>(params: URLSearchParams): Promise<T | null> {
  try {
    const response = await fetch(`/api/gateway/series?${params}`, { cache: "no-store" });
    if (response.status === 401) notifySessionExpired();
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

export function loadChartIndex(projectId: string, from: string, to: string) {
  return getJson<ChartIndex>(new URLSearchParams({ projectId, from, to, summary: "index" }));
}

type Request = { points: string[]; keys: string[]; after?: string };

function chunked(request: Request): Request[] {
  const parts: Request[] = [];
  for (let at = 0; at < request.points.length; at += POINTS_PER_REQUEST) {
    parts.push({ ...request, points: request.points.slice(at, at + POINTS_PER_REQUEST) });
  }
  return parts;
}

const rowKey = (row: ProjectGatewaySample) => `${row.at}|${row.pn ?? ""}`;
const timeOf = (at: string) => Date.parse(`${at.slice(0, 19)}Z`);

export class ChartSampleStore {
  private span: SampleSpan | null = null;
  private spanKey = "";
  private points = new Map<string, SampleEntry>();
  private pending = new Map<string, Promise<boolean>>();

  constructor(private readonly onChange: (snapshot: SampleSnapshot) => void) {}

  /** Đổi kỳ xem. Biểu đồ giữ hình cũ tới khi có lượt số liệu đầu tiên của kỳ mới. */
  open(span: SampleSpan) {
    const key = `${span.projectId}:${span.from}:${span.to}:${span.limit}`;
    if (key === this.spanKey) return;
    this.span = span;
    this.spanKey = key;
    this.points = new Map();
    this.pending = new Map();
  }

  private publish() {
    this.onChange({ span: this.spanKey, points: new Map(this.points) });
  }

  /** Tải phần còn thiếu (điểm đo mới chọn, thông số của tab vừa mở). Trả về false nếu có lượt tải lỗi. */
  async ensure(points: string[], keys: string[]): Promise<boolean> {
    if (!points.length) this.publish();
    const groups = new Map<string, Request>();
    for (const id of points) {
      const entry = this.points.get(id);
      // Điểm đo chưa có bản tin nào: hỏi lại trọn kỳ khi cần thêm thông số.
      const missing = entry?.rows.length ? keys.filter((key) => !entry.keys.has(key)) : keys;
      if (entry && keys.every((key) => entry.keys.has(key))) continue;
      const signature = missing.join(",");
      const group = groups.get(signature) ?? { points: [], keys: missing };
      group.points.push(id);
      groups.set(signature, group);
    }
    return this.run([...groups.values()].flatMap(chunked), "more");
  }

  /** Tải lại trọn kỳ cho các điểm đo đang xem (bấm Làm mới, định kỳ nhận bản tin gửi bù). */
  reload(points: string[], keys: string[]) {
    return this.run(chunked({ points, keys }), "replace");
  }

  /** Chỉ xin các bản tin mới hơn bản tin cuối đang có. */
  async tail(points: string[]): Promise<boolean> {
    const known = points
      .map((id) => ({ id, entry: this.points.get(id) }))
      .filter((item): item is { id: string; entry: SampleEntry } => Boolean(item.entry));
    const withRows = known
      .filter((item) => item.entry.rows.length)
      .map((item) => ({ ...item, last: item.entry.rows[item.entry.rows.length - 1].at }))
      .sort((a, b) => a.last.localeCompare(b.last));
    const groups: (Request & { start: number })[] = [];
    const add = (id: string, entry: SampleEntry, last: string | undefined) => {
      const at = last ? timeOf(last) : Number.NaN;
      let group = groups[groups.length - 1];
      if (!group || (last && at - group.start > TAIL_GROUP_MS) || (!last && group.after)) {
        group = { points: [], keys: [], after: last, start: at };
        groups.push(group);
      }
      group.points.push(id);
      group.keys = [...new Set([...group.keys, ...entry.keys])];
    };
    for (const item of withRows) add(item.id, item.entry, item.last);
    for (const item of known) if (!item.entry.rows.length) add(item.id, item.entry, undefined);
    return this.run(
      groups.flatMap(({ points: ids, keys, after }) => chunked({ points: ids, keys, after })),
      "tail",
    );
  }

  private async run(requests: Request[], mode: "more" | "replace" | "tail") {
    let ok = true;
    const queue = [...requests];
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const request = next;
        const signature = `${mode}|${request.after ?? ""}|${request.points.join(",")}|${request.keys.join(",")}`;
        let job = this.pending.get(signature);
        if (!job) {
          const pending = this.pending;
          job = this.fetch(request, mode).finally(() => pending.delete(signature));
          pending.set(signature, job);
        }
        if (!(await job)) ok = false;
      }
    };
    await Promise.all([worker(), worker()]);
    return ok;
  }

  private async fetch(request: Request, mode: "more" | "replace" | "tail") {
    const { span, spanKey } = this;
    if (!span) return false;
    const params = new URLSearchParams({
      projectId: span.projectId,
      from: span.from,
      to: span.to,
      limit: String(span.limit),
      points: request.points.join(","),
      keys: request.keys.join(","),
      format: "columns",
    });
    if (request.after) params.set("after", request.after);
    const body = await getJson<PackedPoint[]>(params);
    if (spanKey !== this.spanKey) return true;
    if (!Array.isArray(body)) {
      // Lỗi mạng: điểm đo chưa có gì thì coi như trống (không treo ở "Đang tải"), lượt làm mới sau sẽ hỏi lại.
      let changed = false;
      for (const id of request.points) {
        if (this.points.has(id)) continue;
        this.points.set(id, { keys: new Set(), rows: [] });
        changed = true;
      }
      if (changed) this.publish();
      return false;
    }
    const received = new Map(body.map((packed) => [packed.id, unpackSeries(packed)]));
    for (const id of request.points) this.merge(id, received.get(id) ?? [], request, mode);
    this.publish();
    return true;
  }

  private merge(id: string, rows: ProjectGatewaySample[], request: Request, mode: "more" | "replace" | "tail") {
    const entry = this.points.get(id);
    if (!entry || mode === "replace" || !entry.rows.length) {
      // Mất số liệu tạm thời khi tải lại: giữ hình đang có.
      if (entry?.rows.length && !rows.length) return;
      this.points.set(id, { keys: new Set(request.keys), rows });
      return;
    }
    if (mode === "tail") {
      if (!rows.length) return;
      const seen = new Set(entry.rows.map(rowKey));
      const fresh = rows.filter((row) => !seen.has(rowKey(row)));
      if (!fresh.length) return;
      const merged = [...entry.rows, ...fresh].sort((a, b) => a.at.localeCompare(b.at));
      this.points.set(id, { keys: entry.keys, rows: merged });
      return;
    }
    // Thêm thông số cho các bản tin đang có; bản tin mới hơn để lượt xin phần mới lấy về đủ thông số.
    const extra = new Map(rows.map((row) => [rowKey(row), row.values]));
    this.points.set(id, {
      keys: new Set([...entry.keys, ...request.keys]),
      rows: entry.rows.map((row) => {
        const values = extra.get(rowKey(row));
        return values ? { ...row, values: { ...row.values, ...values } } : row;
      }),
    });
  }
}
