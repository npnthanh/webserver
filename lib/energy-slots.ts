/**
 * Cách đi qua chỉ số điện / chỉ số cộng dồn để ra sản lượng, dùng chung cho trang Chi phí và trang chủ dự án
 * (hai trang luôn ra cùng một con số).
 */
import { bandForGap, inferSlotMs, type VietnamClockParts } from "@/lib/industrial-electricity";
import type { GatewayEnergySlot } from "@/lib/gateway-series";
import { registerToKwh } from "@/lib/meter-parameters";

/** Giờ lưu (UTC) của một khung giờ Việt Nam. */
export function slotStoredAt(day: string, hour: number, minute: number) {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date, hour, minute) - 7 * 60 * 60 * 1000).toISOString().slice(0, 19);
}

/**
 * Các khung của MỘT điểm đo nằm trong [from, until) (giờ lưu UTC). Khung đầu tiên nối tiếp từ số đọc ngay trước kỳ;
 * các khung trước kỳ trả riêng ở `before` (bậc thang cần để đếm sản lượng đã dùng trong tháng).
 */
export function clipEnergySlots(slots: GatewayEnergySlot[], from: string, until: string) {
  const ordered = [...slots].sort((a, b) => a.day.localeCompare(b.day) || a.hour - b.hour || a.minute - b.minute);
  const at = (slot: GatewayEnergySlot) => slotStoredAt(slot.day, slot.hour, slot.minute);
  const before = ordered.filter((slot) => at(slot) < from);
  const inside = ordered.filter((slot) => at(slot) >= from && at(slot) < until);
  const last = before[before.length - 1];
  const first = inside[0];
  if (last && first) {
    const lastRawWh = last.rawLastWh ?? last.lastWh;
    const sameMeter = last.meterId === first.meterId && lastRawWh <= (first.rawFirstWh ?? first.firstWh);
    inside[0] = {
      ...first,
      carryKwh: registerToKwh(last.lastWh),
      carryRawKwh: sameMeter ? registerToKwh(lastRawWh) : undefined,
      carryAt: at(last),
    };
  }
  return { before, inside };
}

/**
 * Điện: ΔkWh của từng khung của MỘT điểm đo (xử lý thay đồng hồ, chỉ số tụt, khoảng mất dữ liệu).
 * - `slot`: mỗi khung có dữ liệu.
 * - `energy`: phần điện năng của khung; `unknownBand` = không xác định được khung giờ.
 * - `power`: điện năng dùng trong đúng khung đó (không gồm phần dồn lại sau khi mất dữ liệu) để tính công suất.
 */
export function walkEnergySlots<B extends string>(
  slots: GatewayEnergySlot[],
  bandAt: (parts: VietnamClockParts) => B,
  visit: {
    slot?: (at: string) => void;
    energy: (at: string, kwh: number, unknownBand: boolean) => void;
    power?: (at: string, kwh: number, slotMs: number) => void;
  },
) {
  const ordered = [...slots].sort((a, b) => a.day.localeCompare(b.day) || a.hour - b.hour || a.minute - b.minute);
  // Chỉ tính ΔkWh (chỉ số tăng thêm). Xử lý cả trường hợp thay đồng hồ mới (meterId đổi hoặc chỉ số mới < chỉ số cũ).
  let previous: number | null = null;
  let lastIndexKwh = 0;
  let prevAt: string | null = null;
  const slotMs = inferSlotMs(ordered.map((slot) => slotStoredAt(slot.day, slot.hour, slot.minute)));
  for (let i = 0; i < ordered.length; i++) {
    const slot = ordered[i];
    const startKwh = registerToKwh(slot.firstWh);
    const rawEndKwh = registerToKwh(slot.lastWh);
    const nextSlot = ordered[i + 1];
    const nextStartKwh = nextSlot ? registerToKwh(nextSlot.firstWh) : NaN;
    const endKwh =
      rawEndKwh < startKwh - 1 &&
      ordered
        .slice(i + 1, i + 4)
        .some((s) => registerToKwh(s.firstWh) >= startKwh - 1 || registerToKwh(s.lastWh) >= startKwh - 1)
        ? Number.isFinite(nextStartKwh) && nextStartKwh >= startKwh && nextStartKwh - startKwh < 100
          ? nextStartKwh
          : startKwh
        : rawEndKwh;
    const at = slotStoredAt(slot.day, slot.hour, slot.minute);
    visit.slot?.(at);
    // Khung đầu kỳ: nối tiếp từ số đọc cuối cùng trước kỳ.
    if (previous == null && slot.carryKwh != null && slot.carryAt) {
      previous = slot.carryKwh;
      prevAt = slot.carryAt;
    }
    if (previous != null && startKwh < previous - 1) {
      const prevVal: number = previous;
      const returnsToPrev =
        endKwh >= prevVal - 1 || ordered.slice(i + 1, i + 4).some((s) => registerToKwh(s.lastWh) >= prevVal - 1);
      if (returnsToPrev) {
        const clampedStart = Math.max(prevVal, startKwh);
        const clampedEnd = Math.max(clampedStart, endKwh);
        const delta = Math.max(0, clampedEnd - prevVal);
        if (delta > 0 && delta < 500) visit.energy(at, delta, false);
        previous = Math.max(prevVal, endKwh);
        lastIndexKwh = previous;
        prevAt = at;
        continue;
      }
    }
    // Chỉ số đã được máy chủ nối liên tục qua lần thay đồng hồ, nên đổi serial không phải là lý do bỏ khoảng trống.
    if (previous != null && startKwh < previous) previous = startKwh;
    const within = Math.max(0, endKwh - startKwh);
    const gap = previous == null ? 0 : Math.max(0, startKwh - previous);
    // Phần tích lại sau khoảng mất dữ liệu vắt qua nhiều khung giờ → Không xác định (tính theo đơn giá riêng).
    const gapUnknown = gap > 0 && bandForGap(prevAt, at, slotMs, bandAt) === "none";
    visit.energy(at, gapUnknown ? within : within + gap, false);
    if (gapUnknown) visit.energy(at, gap, true);
    const contiguous = prevAt !== null && Date.parse(`${at}Z`) - Date.parse(`${prevAt}Z`) <= slotMs + 1000;
    visit.power?.(at, within + (contiguous ? gap : 0), slotMs);
    previous = endKwh;
    prevAt = at;
    lastIndexKwh = endKwh;
  }
  return { ordered, lastIndexKwh };
}

/** Chỉ số cộng dồn: phần tăng giữa hai mẫu liên tiếp; chỉ số giảm (thay / reset) thì bắt đầu lại, không trừ ra âm. */
export function walkIndexSamples(
  samples: { at: string; value: number | undefined }[],
  visit: { sample?: (at: string, value: number) => void; increase: (at: string, delta: number) => void },
) {
  let previous: number | null = null;
  for (const { at, value } of samples) {
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    visit.sample?.(at, value);
    if (previous !== null && value > previous) visit.increase(at, value - previous);
    previous = value;
  }
  return previous;
}
