/**
 * Mũi tên xổ xuống dùng chung cho mọi ô chọn (CustomSelect, bộ lọc, ô chọn trong form).
 * Mặc định 18px, nét 2.2 để dễ nhìn; đổi màu/vị trí qua className.
 */
export function SelectChevron({ className = "" }: { className?: string }) {
  return (
    <svg
      className={`h-[18px] w-[18px] shrink-0 ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}
