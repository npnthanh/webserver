import { formatAppNumber } from "@/lib/number-format";

/** Bước chia "tròn" (1, 2, 2,5, 5 × 10ⁿ) gần nhất với `rough`. */
function niceStep(rough: number) {
  if (!Number.isFinite(rough) || rough <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(rough));
  const fraction = rough / power;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return nice * power;
}

/**
 * Vạch chia trục tung khoảng `target` vạch cho giá trị lớn nhất `rawMax` (số lớn tới hàng tỷ vẫn chỉ ~5 vạch,
 * không vẽ hàng trăm nhãn chồng lên nhau). Trả về giá trị đỉnh trục, các vạch và hàm định dạng nhãn.
 */
export function niceAxis(rawMax: number, target = 5) {
  const step = niceStep((rawMax > 0 ? rawMax : 1) / target);
  const max = Math.max(step, Math.ceil((rawMax > 0 ? rawMax : 1) / step - 1e-9) * step);
  const count = Math.round(max / step);
  const ticks = Array.from({ length: count + 1 }, (_, index) => Number((index * step).toFixed(10)));
  // Số chữ số thập phân vừa đủ cho bước chia (VD bước 2,5 → 1 chữ số; 0,25 → 2 chữ số).
  let decimals = 0;
  while (decimals < 6 && Math.abs(Math.round(step * 10 ** decimals) - step * 10 ** decimals) > 1e-6) decimals += 1;
  const format = (value: number) =>
    value === 0 ? "0" : formatAppNumber(value, { minDecimals: decimals, maxDecimals: decimals });
  return { max, step, ticks, format };
}

/** Lề trái đủ chỗ cho nhãn trục tung dài nhất (cỡ chữ 11px), tối thiểu `min`. */
export function axisLabelPad(labels: string[], min = 40) {
  const longest = labels.reduce((width, label) => Math.max(width, label.length), 0);
  return Math.max(min, Math.ceil(longest * 6.6) + 14);
}

/** Bề ngang ước tính của một con số in đậm, tính theo cỡ chữ (em), tối thiểu 1. */
export function textEm(text: string) {
  return Math.max(1, [...text].reduce((sum, ch) => sum + (/\d/.test(ch) ? 0.62 : /[\s.,]/.test(ch) ? 0.3 : 0.68), 0));
}

/**
 * Cỡ chữ (px) để số nằm gọn trong lỗ biểu đồ tròn rộng `width` px: số càng dài (hàng trăm triệu, tỷ) chữ càng nhỏ,
 * không tràn ra ngoài vòng tròn. Tối đa `maxSize`, tối thiểu 11px.
 */
export function fitTextSize(text: string, maxSize: number, width: number) {
  return Math.max(11, Math.min(maxSize, Math.floor(width / textEm(text))));
}
