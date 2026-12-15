"use client";

/**
 * Nút xoá dòng dùng chung (thùng rác, có viền, đỏ khi rê chuột), giống nút xoá ở Thư viện cảnh báo / Danh sách đồng hồ.
 * `size`: "md" (mặc định, 36 px) cho bảng; "sm" (28 px) cho chỗ chật như thẻ nhóm, danh sách cột.
 */
export function DeleteButton({
  label,
  onClick,
  disabled,
  title,
  size = "md",
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  size?: "md" | "sm";
}) {
  const box = size === "sm" ? "h-7 w-7 rounded-md" : "h-9 w-9 rounded-control";
  const icon = size === "sm" ? "h-3 w-3" : "h-3.5 w-3.5";
  return (
    <button
      type="button"
      aria-label={label}
      title={title ?? label}
      disabled={disabled}
      onClick={onClick}
      data-delete-button
      className={`inline-flex shrink-0 items-center justify-center border border-line-strong bg-surface text-muted transition-colors hover:border-danger/30 hover:bg-danger-soft hover:text-danger disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-line-strong disabled:hover:bg-surface disabled:hover:text-muted ${box}`}
    >
      <svg viewBox="0 0 24 24" className={icon} fill="none" aria-hidden>
        <path
          d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}
