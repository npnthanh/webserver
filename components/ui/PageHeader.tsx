import type { ReactNode } from "react";

/**
 * Khung chung cho mọi trang quản trị: cùng độ rộng tối đa và lề, để tiêu đề trang
 * luôn nằm đúng một chỗ dù là trang danh sách, trang form hay trang thông tin.
 * Trang có nội dung hẹp (form, About) thì giới hạn độ rộng ở khối bên trong, không căn giữa.
 */
export const PAGE_CONTAINER = "mx-auto w-full max-w-[1600px] p-4 font-sans sm:p-6";

/**
 * Tiêu đề đầu trang dùng chung: cùng font, cỡ chữ, chiều cao hàng (40px = chiều cao nút)
 * và khoảng cách tới nội dung bên dưới. Nút thao tác (nếu có) nằm bên phải cùng hàng.
 */
export function PageHeader({
  title,
  description,
  actions,
  spacing = "mb-6",
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Khoảng cách tới nội dung bên dưới; trong khung flex có gap thì giảm đi để tổng vẫn là 24px. */
  spacing?: string;
}) {
  return (
    <div className={`${spacing} flex flex-wrap items-start justify-between gap-x-4 gap-y-3`}>
      <div className="min-w-0">
        <h1 className="text-xl leading-10 font-semibold tracking-[-0.015em] text-ink sm:text-2xl sm:leading-10">{title}</h1>
        {description ? <div className="max-w-3xl text-sm text-muted">{description}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2.5">{actions}</div> : null}
    </div>
  );
}
