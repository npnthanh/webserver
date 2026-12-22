import type { ProjectGatewaySample } from "@/lib/gateway-series";

/**
 * Số liệu biểu đồ gửi theo CỘT (mỗi thông số một dãy số) thay vì lặp lại tên thông số ở mọi bản tin.
 * Đủ mọi bản tin, không gộp: nhờ vậy bảng dữ liệu và file Excel vẫn đúng từng bản tin.
 * Dùng chung hai phía: server đóng gói, trình duyệt mở ra.
 */
export type PackedPoint = {
  id: string;
  /** Giây (giờ tường UTC): phần tử đầu là mốc, các phần tử sau là khoảng cách tới bản tin trước. */
  t: number[];
  /** Thông số → giá trị theo từng bản tin (null = bản tin không có). */
  v: Record<string, (number | null)[]>;
  /** Số thứ tự bản tin, vị trí các bản tin gửi bù (RE=1). Không có khi là số liệu gom nhóm. */
  pn?: (number | null)[];
  re?: number[];
};

export function packSeries(id: string, samples: Omit<ProjectGatewaySample, "meterPointId">[], keys: string[]): PackedPoint {
  const packed: PackedPoint = { id, t: [], v: {} };
  const present = keys.filter((key) => samples.some((sample) => key in sample.values));
  for (const key of present) packed.v[key] = samples.map((sample) => sample.values[key] ?? null);
  let previous = 0;
  for (const sample of samples) {
    const seconds = Math.trunc(Date.parse(`${sample.at.slice(0, 19)}Z`) / 1000);
    packed.t.push(seconds - previous);
    previous = seconds;
  }
  if (samples.some((sample) => sample.re !== undefined)) {
    packed.re = samples.flatMap((sample, index) => (sample.re ? [index] : []));
  }
  if (samples.some((sample) => sample.pn !== undefined)) packed.pn = samples.map((sample) => sample.pn ?? null);
  return packed;
}

export function unpackSeries(packed: PackedPoint): ProjectGatewaySample[] {
  const replays = packed.re ? new Set(packed.re) : null;
  const columns = Object.entries(packed.v);
  let seconds = 0;
  return packed.t.map((step, index) => {
    seconds += step;
    const values: Record<string, number> = {};
    for (const [key, column] of columns) {
      const value = column[index];
      if (value !== null && value !== undefined) values[key] = value;
    }
    const pn = packed.pn?.[index];
    return {
      meterPointId: packed.id,
      at: new Date(seconds * 1000).toISOString().slice(0, 19),
      values,
      ...(replays ? { re: replays.has(index) ? 1 : 0 } : {}),
      ...(pn === null || pn === undefined ? {} : { pn }),
    };
  });
}
