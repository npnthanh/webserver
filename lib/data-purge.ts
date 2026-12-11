/**
 * Xoá dữ liệu đo của một dự án theo khoảng ngày (Cấu hình website → Xoá dữ liệu, chỉ Admin).
 * Thao tác nhạy cảm: một Admin gửi yêu cầu, một Admin KHÁC xác nhận thì hệ thống mới xoá (chạy nền theo lô).
 * Kiểu dùng chung cho client và server.
 */

export type DataPurgeStatus = "pending" | "approved" | "running" | "done" | "failed" | "rejected" | "cancelled";

export type DataPurgeRequest = {
  id: number;
  projectId: string;
  projectName: string;
  /** Ngày Việt Nam "YYYY-MM-DD", tính cả hai đầu. */
  fromDay: string;
  toDay: string;
  includeAlerts: boolean;
  reason: string;
  /** Ước tính lúc gửi yêu cầu. */
  estimateSamples: number;
  estimateAlerts: number;
  status: DataPurgeStatus;
  requestedByName: string;
  decidedByName: string | null;
  /** "YYYY-MM-DD HH:MM:SS" UTC. */
  createdAt: string;
  decidedAt: string | null;
  finishedAt: string | null;
  /** Số dòng đã xoá (mọi bảng). */
  deletedRows: number;
  /** Tiến độ 0–1 khi đang xoá. */
  progress: number | null;
  error: string | null;
  /** Người đang xem được xác nhận / từ chối (Admin khác người gửi, yêu cầu còn chờ). */
  canDecide: boolean;
  /** Người đang xem là người gửi và yêu cầu còn chờ: được huỷ. */
  canCancel: boolean;
  /** Lần xoá trước bị lỗi giữa chừng: Admin cho chạy tiếp. */
  canRetry: boolean;
};

export type DataPurgeEstimate = {
  /** Số điểm đo có dữ liệu trong khoảng. */
  points: number;
  /** Số bản ghi số liệu đo (mẫu 15 giây) ước tính. */
  samples: number;
  /** Số cảnh báo trong khoảng (khi chọn xoá cả lịch sử cảnh báo). */
  alerts: number;
};

export const DATA_PURGE_STATUS_LABEL: Record<DataPurgeStatus, string> = {
  pending: "Chờ Admin khác xác nhận",
  approved: "Đã xác nhận, chờ xoá",
  running: "Đang xoá",
  done: "Đã xoá xong",
  failed: "Lỗi giữa chừng",
  rejected: "Bị từ chối",
  cancelled: "Đã huỷ",
};

export const DATA_PURGE_REASON_MAX = 500;
