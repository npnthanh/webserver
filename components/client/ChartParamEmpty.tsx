/** Biểu đồ không còn tham số nào được chọn ở Cấu hình → Tham số biểu đồ. */
export function ChartParamEmpty({ title }: { title: string }) {
  return (
    <div className="rounded-lg border border-dashed border-line bg-surface px-4 py-10 text-center">
      <p className="text-sm font-semibold text-ink-2">{title}</p>
      <p className="mt-1 text-xs text-muted">
        Chưa chọn tham số nào để hiển thị. Chọn tham số ở Cấu hình → Tham số biểu đồ.
      </p>
    </div>
  );
}
