/**
 * Chỉ số điện năng liên tục khi thay đồng hồ / đồng hồ reset về 0.
 *
 * Điện năng tiêu thụ = chỉ số cuối − chỉ số đầu. Khi thay đồng hồ, chỉ số đồng hồ mới bắt đầu lại từ 0
 * (hoặc một số bất kỳ) nên phép trừ đó ra âm / mất phần điện của khung có thay. Module này ghép các
 * đoạn chỉ số của một điểm đo thành MỘT chuỗi liên tục ("chỉ số quy đổi"): mỗi lần thay đồng hồ, đoạn sau
 * được cộng thêm một độ lệch để nối tiếp đúng chỗ đoạn trước dừng lại. Mọi biểu đồ / báo cáo phía client
 * vẫn chỉ lấy "cuối − đầu" như cũ và tự ra đúng.
 *
 * Hai nguồn mốc thay đồng hồ:
 * 1. Biên bản thay đồng hồ (meter_point_history): thời điểm thay, chỉ số chốt đồng hồ cũ, chỉ số ban đầu đồng hồ mới.
 *    Điện năng của khung thay = (chốt cũ − lần đọc cuối của đồng hồ cũ) + (lần đọc đầu của đồng hồ mới − chỉ số ban đầu).
 * 2. Tự phát hiện: chỉ số tụt mạnh mà không phải bản tin nhiễu (xem walkEpaed: nhiễu = quay lại mức cũ ngay).
 *    Không biết chỉ số chốt nên nối tiếp từ lần đọc đầu tiên sau reset (không cộng phần điện chưa đo được).
 *    Bảng tổng hợp 15 phút lưu sẵn "điện năng trong khung" (gain) tính từ từng bản tin nên reset nằm giữa khung
 *    (kể cả nhiều lần) vẫn đúng; khung cũ chưa có gain thì dùng cách đoán theo đầu / cuối khung như trước.
 *
 * Mọi thời gian là giờ tường UTC "YYYY-MM-DD HH:MM:SS" (cùng định dạng với received_at / valid_from).
 */

/** Một khung chỉ số (thường là khung 15 phút của bảng tổng hợp) của một đồng hồ. */
export type RegisterEntry = {
  /** Đầu khung (UTC). */
  at: string;
  /** Khoá gom nhóm kết quả (ngày / khung giờ Việt Nam). */
  key: string;
  first: number;
  last: number;
  meterId: string;
  /** Thứ tự đoạn lịch sử gán đồng hồ của điểm đo (0 = cũ nhất). */
  segment: number;
  /**
   * Điện năng trong khung tính từ từng bản tin (bảng tổng hợp mới). Có giá trị thì first / last đã bỏ bản tin nhiễu
   * và chỉ số chỉ tụt khi reset thật.
   */
  gain?: number;
  /** Lần reset cuối bên trong khung (khi có gain). */
  innerReset?: { before: number; after: number } | null;
};

/** Mốc thay đồng hồ giữa đoạn `toSegment - 1` và `toSegment`. */
export type MeterSwapEvent = {
  at: string;
  toSegment: number;
  /** Đồng hồ mới dùng lại serial cũ: dữ liệu cùng một mã đồng hồ, phải tìm chỗ chỉ số tụt quanh mốc thay. */
  sameMeter: boolean;
  /** Chỉ số chốt đồng hồ cũ (null = lấy lần đọc cuối). */
  finalIndex: number | null;
  /** Chỉ số ban đầu đồng hồ mới (null = lấy lần đọc đầu). */
  initialIndex: number | null;
};

export type NormalizedEntry = RegisterEntry & {
  /** Chỉ số quy đổi (liên tục) — dùng để tính điện năng. */
  vFirst: number;
  vLast: number;
  /** Chỉ số thực trên mặt đồng hồ — dùng để hiển thị (đã áp chỉ số chốt / ban đầu của biên bản). */
  rFirst: number;
  rLast: number;
};

export type DetectedReset = {
  /** Đầu khung có chỉ số tụt (UTC). */
  at: string;
  meterId: string;
  /** Chỉ số trước khi tụt / sau khi tụt. */
  before: number;
  after: number;
};

/** Tụt quá mức này (kWh) mới xét là đổi đồng hồ / reset. */
const DROP_MIN_KWH = 1;
/** Bản tin lệch hẳn (tụt / vọt) mà trong ngần ấy bản tin kế tiếp chỉ số quay về mức cũ: bản tin nhiễu. */
const NOISE_LOOKAHEAD = 3;

export type EpaedStep =
  | { kind: "skip" }
  | {
      kind: "accepted";
      value: number;
      /** Phần tăng so với bản tin hợp lệ trước (0 khi reset). */
      gain: number;
      /** Vị trí bản tin hợp lệ trước. */
      previousIndex: number | null;
      /** Chỉ số reset tại bản tin này (tụt và không quay lại mức cũ). */
      reset: { before: number; after: number } | null;
    };

/**
 * Đi qua chỉ số điện năng của từng bản tin (theo thời gian) của MỘT đồng hồ:
 * - Tăng: cộng phần tăng.
 * - Tụt nhẹ (≤ 1 kWh): bỏ bản tin đó (sai số / bản tin cũ đến muộn).
 * - Tụt hẳn mà bản tin kế tiếp quay lại mức cũ (hoặc quay lại trong 3 bản tin nhưng không phải đi lên đều từ
 *   chỉ số mới), hay vọt hẳn rồi bản tin kế tiếp tụt về mức cũ: bản tin nhiễu, bỏ.
 * - Tụt hẳn và không quay lại: đồng hồ reset (cùng serial, chưa có biên bản thay) → không trừ, đếm tiếp từ
 *   chỉ số mới; phần điện sau reset vẫn được cộng kể cả khi về sau chỉ số vượt lại mức cũ.
 * `null` = bản tin không có chỉ số điện năng.
 */
export function walkEpaed(values: (number | null)[]): EpaedStep[] {
  const steps: EpaedStep[] = [];
  let previous: number | null = null;
  let previousIndex: number | null = null;
  const nextValues = (from: number) => {
    const out: number[] = [];
    for (let j = from; j < values.length && out.length < NOISE_LOOKAHEAD; j++) {
      const v = values[j];
      if (v != null && Number.isFinite(v)) out.push(v);
    }
    return out;
  };
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (value == null || !Number.isFinite(value)) {
      steps.push({ kind: "skip" });
      continue;
    }
    if (previous == null) {
      steps.push({ kind: "accepted", value, gain: 0, previousIndex: null, reset: null });
      previous = value;
      previousIndex = i;
      continue;
    }
    const prev: number = previous;
    let reset: { before: number; after: number } | null = null;
    if (value < prev) {
      if (value >= prev - DROP_MIN_KWH) {
        steps.push({ kind: "skip" });
        continue;
      }
      // Nhiễu: bản tin kế tiếp quay lại mức cũ ngay, hoặc quay lại sau vài bản tin nhưng không phải đi lên đều
      // từ chỉ số mới (reset thật thì chỉ số chạy lên dần từ mức thấp, có thể vượt lại mức cũ).
      const ahead = nextValues(i + 1);
      const back = ahead.findIndex((v) => v >= prev - DROP_MIN_KWH);
      const climbing = back > 0 && [value, ...ahead.slice(0, back + 1)].every((v, k, list) => k === 0 || v >= list[k - 1]);
      if (back === 0 || (back > 0 && !climbing)) {
        steps.push({ kind: "skip" });
        continue;
      }
      reset = { before: prev, after: value };
    } else if (value > prev + DROP_MIN_KWH) {
      // Vọt lên rồi tụt về quanh mức cũ ngay sau đó: bản tin nhiễu.
      const next = nextValues(i + 1)[0];
      if (next != null && next < value - DROP_MIN_KWH && next >= prev - DROP_MIN_KWH) {
        steps.push({ kind: "skip" });
        continue;
      }
    }
    steps.push({ kind: "accepted", value, gain: reset ? 0 : value - prev, previousIndex, reset });
    previous = value;
    previousIndex = i;
  }
  return steps;
}
/** Sau khi tụt, xét tiếp trong 24 giờ: còn quay lại mức cũ thì chỉ là bản tin nhiễu. */
const CONFIRM_WINDOW_MS = 24 * 3600_000;
/** Biên bản ghi giờ thay lệch với dữ liệu thực tế: tìm chỗ chỉ số tụt trong ±24 giờ quanh mốc. */
const EVENT_SEARCH_MS = 24 * 3600_000;

function wallMs(wall: string) {
  return Date.parse(`${wall.slice(0, 19).replace(" ", "T")}Z`);
}

/**
 * Từ khung `from` trở đi (trong 24 giờ) chỉ số KHÔNG quay lại `level` — tức là chỉ số tụt thật, không phải nhiễu.
 * `minCount`: cần ít nhất ngần ấy khung để khẳng định (khung cuối dòng dữ liệu chưa đủ căn cứ).
 */
function staysBelow(entries: RegisterEntry[], from: number, level: number, minCount: number) {
  const startMs = wallMs(entries[Math.max(0, from - 1)]?.at ?? entries[from]?.at ?? "");
  let count = 0;
  for (let i = from; i < entries.length; i++) {
    const entry = entries[i];
    if (Number.isFinite(startMs) && wallMs(entry.at) - startMs > CONFIRM_WINDOW_MS) break;
    if (entry.first >= level - DROP_MIN_KWH || entry.last >= level - DROP_MIN_KWH) return false;
    count += 1;
  }
  return count >= minCount;
}

type Placement = { kind: "between" | "intra"; event: MeterSwapEvent };

/** Gắn mỗi mốc thay đồng hồ vào đúng khung dữ liệu: giữa hai khung ("between") hay bên trong một khung ("intra"). */
function placeEvents(entries: RegisterEntry[], events: MeterSwapEvent[], windowStart: string) {
  const placements = new Map<number, Placement>();
  for (const event of events) {
    const eventMs = wallMs(event.at);
    if (!Number.isFinite(eventMs)) continue;
    let index = -1;
    let kind: Placement["kind"] = "between";
    if (event.sameMeter) {
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let i = 0; i < entries.length; i++) {
        const distance = Math.abs(wallMs(entries[i].at) - eventMs);
        if (distance > EVENT_SEARCH_MS || distance >= bestDistance) continue;
        const previous = entries[i - 1];
        if (
          previous &&
          entries[i].first < previous.last - DROP_MIN_KWH &&
          (entries[i].gain != null || staysBelow(entries, i, previous.last, 1))
        ) {
          index = i;
          kind = "between";
          bestDistance = distance;
        } else if (
          entries[i].gain != null
            ? !!entries[i].innerReset && entries[i].innerReset!.after < entries[i].innerReset!.before - DROP_MIN_KWH
            : entries[i].last < entries[i].first - DROP_MIN_KWH && staysBelow(entries, i + 1, entries[i].first, 0)
        ) {
          // Bảng tổng hợp đã ghi lại lần tụt thật bên trong khung (bản tin nhiễu đã bị bỏ) → tin luôn, kể cả khi về
          // sau đồng hồ mới chạy vượt lại chỉ số cũ.
          index = i;
          kind = "intra";
          bestDistance = distance;
        }
      }
    }
    if (index < 0) {
      // Đồng hồ khác serial (hoặc không thấy chỗ tụt): mốc thay là khung đầu tiên của đoạn mới.
      index = entries.findIndex((entry) => entry.segment >= event.toSegment);
      kind = "between";
      // Mốc thay nằm trước cửa sổ đang xem: khung đầu cửa sổ không phải lần đọc đầu của đồng hồ mới.
      if (index === 0 && event.at < windowStart) index = -1;
    }
    if (index >= 0 && !placements.has(index)) placements.set(index, { kind, event });
  }
  return placements;
}

/**
 * Ghép các khung chỉ số của MỘT điểm đo (đã sắp theo đoạn rồi theo thời gian) thành chuỗi liên tục.
 * `windowStart`: đầu cửa sổ truy vấn (UTC) — mốc thay trước đó không áp chỉ số ban đầu.
 * `tailAsGap`: phần từ số đọc cuối của đồng hồ cũ tới chỉ số chốt trong biên bản được để thành khoảng trống trước
 *   khung đầu của đồng hồ mới (nơi tính theo khung giờ sẽ xử lý như mất dữ liệu), thay vì dồn vào khung cuối của đồng hồ cũ.
 */
export function normalizeRegisterStream(
  entries: RegisterEntry[],
  events: MeterSwapEvent[],
  windowStart: string,
  tailAsGap = false,
): { entries: NormalizedEntry[]; detected: DetectedReset[] } {
  const placements = placeEvents(entries, events, windowStart);
  const detected: DetectedReset[] = [];
  const out: NormalizedEntry[] = [];
  let offset = 0;
  let previousRaw: number | null = null;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const placement = placements.get(i);
    let vFirst: number;
    let vLast: number;
    let rFirst = entry.first;

    if (placement?.kind === "between") {
      const { finalIndex, initialIndex } = placement.event;
      const startNew = initialIndex != null && initialIndex <= entry.first ? initialIndex : entry.first;
      if (previousRaw != null) {
        const endOld = finalIndex != null && finalIndex >= previousRaw ? finalIndex : previousRaw;
        if (!tailAsGap) {
          const previousOut = out[out.length - 1];
          previousOut.vLast = endOld + offset;
          previousOut.rLast = endOld;
        }
        offset = endOld + offset - startNew;
      }
      rFirst = startNew;
      vFirst = startNew + offset;
      if (entry.gain != null) {
        vLast = entry.first + offset + Math.max(0, entry.gain);
        offset = vLast - entry.last;
      } else {
        vLast = entry.last + offset;
      }
    } else if (placement?.kind === "intra") {
      // Thay đồng hồ ngay trong khung: phần đầu khung là đồng hồ cũ, phần sau là đồng hồ mới.
      const { finalIndex, initialIndex } = placement.event;
      vFirst = entry.first + offset;
      if (entry.gain != null && entry.innerReset) {
        // Bảng tổng hợp biết chính xác lần đọc cuối của đồng hồ cũ (before) và lần đọc đầu của đồng hồ mới (after);
        // gain đã gồm phần chạy của cả hai đồng hồ trong khung, chỉ cộng thêm phần chênh với biên bản.
        const { before, after } = entry.innerReset;
        const endOld = finalIndex != null && finalIndex >= before ? finalIndex : before;
        const startNew = initialIndex != null && initialIndex <= after ? initialIndex : after;
        vLast = vFirst + Math.max(0, entry.gain) + (endOld - before) + (after - startNew);
        offset = vLast - entry.last;
        out.push({ ...entry, vFirst, vLast, rFirst, rLast: entry.last });
        previousRaw = entry.last;
        continue;
      }
      const endOld = finalIndex != null && finalIndex >= entry.first ? finalIndex : entry.first;
      const startNew = initialIndex != null && initialIndex <= entry.last ? initialIndex : entry.last;
      offset = endOld + offset - startNew;
      vLast = entry.last + offset;
    } else if (entry.gain != null) {
      // Bảng tổng hợp mới: bản tin nhiễu đã bị bỏ, chỉ số tụt giữa hai khung là reset thật.
      if (previousRaw != null && entry.first < previousRaw) {
        if (entry.first < previousRaw - DROP_MIN_KWH) {
          detected.push({ at: entry.at, meterId: entry.meterId, before: previousRaw, after: entry.first });
        }
        offset = previousRaw + offset - entry.first;
      }
      vFirst = entry.first + offset;
      vLast = vFirst + Math.max(0, entry.gain);
      if (entry.innerReset && entry.innerReset.after < entry.innerReset.before - DROP_MIN_KWH) {
        detected.push({ at: entry.at, meterId: entry.meterId, ...entry.innerReset });
      }
      offset = vLast - entry.last;
    } else {
      if (
        previousRaw != null &&
        entry.first < previousRaw - DROP_MIN_KWH &&
        staysBelow(entries, i, previousRaw, 2)
      ) {
        detected.push({ at: entry.at, meterId: entry.meterId, before: previousRaw, after: entry.first });
        offset = previousRaw + offset - entry.first;
      }
      vFirst = entry.first + offset;
      if (entry.last < entry.first - DROP_MIN_KWH && staysBelow(entries, i + 1, entry.first, 1)) {
        detected.push({ at: entry.at, meterId: entry.meterId, before: entry.first, after: entry.last });
        offset = entry.first + offset - entry.last;
      }
      vLast = entry.last + offset;
    }

    out.push({ ...entry, vFirst, vLast, rFirst, rLast: entry.last });
    previousRaw = entry.last;
  }
  return { entries: out, detected };
}

/** Gom các khung đã chuẩn hoá theo `key` (ngày / khung giờ), giữ thứ tự xuất hiện. */
export function aggregateNormalized(entries: NormalizedEntry[]) {
  const groups = new Map<
    string,
    { firstWh: number; lastWh: number; rawFirstWh: number; rawLastWh: number; meterId: string }
  >();
  for (const entry of entries) {
    const group = groups.get(entry.key);
    if (!group) {
      groups.set(entry.key, {
        firstWh: entry.vFirst,
        lastWh: entry.vLast,
        rawFirstWh: entry.rFirst,
        rawLastWh: entry.rLast,
        meterId: entry.meterId,
      });
    } else {
      group.lastWh = entry.vLast;
      group.rawLastWh = entry.rLast;
      group.meterId = entry.meterId;
    }
  }
  return groups;
}
