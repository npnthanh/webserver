/**
 * Thông báo nhanh góc trên bên phải (thêm / sửa / xoá thành công hay thất bại).
 * Gọi `toast.success("...")` / `toast.error("...")` ở bất kỳ đâu phía trình duyệt; <Toaster/> trong layout hiển thị.
 * Mọi thao tác ghi qua dbFetch (POST / PUT / DELETE) tự báo, trừ khi truyền `silent: true`.
 */
export type ToastKind = "success" | "error" | "info";

export type ToastItem = {
  id: number;
  kind: ToastKind;
  title: string;
  message?: string;
};

export const TOAST_EVENT = "ems-toast";

let nextId = 1;

function emit(kind: ToastKind, title: string, message?: string) {
  if (typeof window === "undefined") return;
  const detail: ToastItem = { id: nextId++, kind, title, ...(message ? { message } : {}) };
  window.dispatchEvent(new CustomEvent<ToastItem>(TOAST_EVENT, { detail }));
}

export const toast = {
  success: (title: string, message?: string) => emit("success", title, message),
  error: (title: string, message?: string) => emit("error", title, message),
  info: (title: string, message?: string) => emit("info", title, message),
};

/** Tên đối tượng theo tài nguyên API (để thông báo "Đã lưu đồng hồ", "Xoá vai trò thất bại"...). */
const RESOURCE_LABELS: Record<string, string> = {
  accounts: "tài khoản",
  roles: "vai trò",
  "site-settings": "cấu hình website",
  "customer-accounts": "tài khoản khách hàng",
  projects: "dự án",
  devices: "đồng hồ",
  "client-meters": "điểm đo",
  "meter-types": "loại đồng hồ",
  "meter-models": "model đồng hồ",
  "emission-factors": "hệ số phát thải",
  "ghg-sources": "nguồn phát thải",
  "ghg-templates": "mẫu nguồn phát thải",
  "alert-library": "thư viện cảnh báo",
  "cost-library": "thư viện chi phí",
  "report-templates": "mẫu báo cáo",
  "project-settings": "cấu hình dự án",
  "notification-settings": "cấu hình thông báo",
  "project-managers": "người quản lý dự án",
  "meter-replacements": "biên bản thay đồng hồ",
};

/** Tài nguyên ghi ngầm (tự lưu, đánh dấu đã đọc): không báo khi thành công. */
const SILENT_RESOURCES = new Set(["notifications", "diagram-states"]);

export function shouldToastRequest(resource: string, method: string) {
  return method !== "GET" && !SILENT_RESOURCES.has(resource);
}

export function requestToastText(resource: string, method: string, ok: boolean) {
  const label = RESOURCE_LABELS[resource];
  if (resource === "notification-test") return ok ? "Đã gửi thử thành công" : "Gửi thử thất bại";
  if (resource === "login-guard") return ok ? "Đã cập nhật bảo vệ đăng nhập" : "Cập nhật bảo vệ đăng nhập thất bại";
  if (resource === "project-deletions") return ok ? "Đã cập nhật yêu cầu xoá dự án" : "Xử lý yêu cầu xoá dự án thất bại";
  if (resource === "projects" && method === "DELETE") {
    return ok ? "Đã gửi yêu cầu xoá dự án" : "Gửi yêu cầu xoá dự án thất bại";
  }
  const verb = method === "DELETE" ? "Xoá" : "Lưu";
  if (ok) return label ? `Đã ${verb.toLowerCase()} ${label}` : `Đã ${verb.toLowerCase()} thành công`;
  return label ? `${verb} ${label} thất bại` : `${verb} thất bại`;
}
