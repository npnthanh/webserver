/**
 * Kiểu nút chính dùng chung (Thêm…, Lưu…): cùng chiều cao 40px, cỡ chữ 14px, bo góc 10px (rounded-control).
 * Đổi ở đây là đổi đồng bộ mọi nút "Thêm" đầu trang.
 */
export const BTN_PRIMARY =
  "inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-control bg-brand px-4 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50";

/** Nút phụ nhỏ "+ Thêm …" trong một khối/bảng (thêm dòng, thêm trường, thêm khung giờ…). */
export const BTN_ADD_SM =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-brand/30 bg-brand-soft px-3 text-xs font-semibold text-brand transition-colors hover:border-brand/60 hover:bg-brand/10";

/** Nút phụ cỡ thường (cao 40px, nền xanh nhạt) đặt cạnh tiêu đề trang: Làm mới, Xuất file… */
export const BTN_SOFT =
  "inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-control border border-brand/30 bg-brand-soft px-4 text-sm font-semibold text-brand shadow-xs transition-colors hover:border-brand/60 hover:bg-brand/10 disabled:cursor-wait disabled:opacity-80";
