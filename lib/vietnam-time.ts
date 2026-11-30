export const VIETNAM_TIME_ZONE = "Asia/Ho_Chi_Minh";
const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;

export type VietnamParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  date: string;
  monthKey: string;
  stamp: string;
  label: string;
};

function pad(value: number) {
  return String(value).padStart(2, "0");
}

/** Việt Nam dùng cố định UTC+7 (không đổi giờ mùa) nên cộng thẳng: nhanh hơn Intl hàng chục lần khi đi qua cả tháng dữ liệu. */
export function vietnamFromDate(date: Date): VietnamParts {
  const local = new Date(date.getTime() + VIETNAM_OFFSET_MS);
  if (Number.isNaN(local.getTime())) throw new RangeError("Invalid time value");
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth() + 1;
  const day = local.getUTCDate();
  const hour = local.getUTCHours();
  const minute = local.getUTCMinutes();
  const second = local.getUTCSeconds();
  const monthKey = `${year}-${pad(month)}`;
  const dateText = `${monthKey}-${pad(day)}`;
  const clock = `${pad(hour)}:${pad(minute)}:${pad(second)}`;
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    date: dateText,
    monthKey,
    stamp: `${dateText}T${clock}`,
    label: `${pad(day)}/${pad(month)}/${year} ${clock}`,
  };
}

export function vietnamNow() {
  return vietnamFromDate(new Date());
}

/** Gateway clocks are stored from UTC `toISOString()` without a zone suffix. */
export function vietnamFromStored(at: string | null | undefined): VietnamParts | null {
  if (!at) return null;
  const match = at.match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})/);
  if (!match) return null;
  const date = new Date(Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6]),
  ));
  if (Number.isNaN(date.getTime())) return null;
  return vietnamFromDate(date);
}

export function formatStoredVietnam(value: string | null | undefined) {
  return vietnamFromStored(value)?.label ?? null;
}

export function formatCivilDate(iso: string) {
  const date = iso.slice(0, 10);
  const [year, month, day] = date.split("-");
  if (year && month && day) return `${day}/${month}/${year}`;
  return iso;
}

/** Hiển thị ngày + giờ từ `YYYY-MM-DD` hoặc `YYYY-MM-DDTHH:mm`. */
export function formatCivilDateTime(iso: string) {
  const date = formatCivilDate(iso);
  const match = iso.match(/[T ](\d{2}):(\d{2})/);
  if (!match) return date;
  return `${date} ${match[1]}:${match[2]}`;
}

export function civilDatePart(value: string) {
  return value.slice(0, 10);
}

export function civilTimePart(value: string, fallback = "00:00") {
  const match = value.match(/[T ](\d{2}):(\d{2})/);
  return match ? `${match[1]}:${match[2]}` : fallback;
}

export function toCivilDateTime(dateOrDateTime: string, time = "00:00") {
  const date = civilDatePart(dateOrDateTime);
  const clock = civilTimePart(`${dateOrDateTime.includes("T") ? dateOrDateTime : `${date}T${time}`}`, time);
  return `${date}T${clock}`;
}

export function vietnamNowLabel() {
  return vietnamNow().label;
}

export function vietnamTodayLabel() {
  return formatCivilDate(vietnamNow().date);
}

/** Treat a `datetime-local` value as Vietnam civil time and return a UTC ISO string. */
export function vietnamInputToUtcIso(value: string) {
  const match = value.match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!match) return null;
  const utc = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
  ) - VIETNAM_OFFSET_MS;
  return new Date(utc).toISOString();
}

export function vietnamInputValue(date: Date) {
  const parts = vietnamFromDate(date);
  return `${parts.date}T${pad(parts.hour)}:${pad(parts.minute)}`;
}
