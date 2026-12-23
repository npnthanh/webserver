/** Thời gian chờ cảnh báo tối đa (phút). */
export const MAX_ALERT_DELAY_MINUTES = 60;

/** Đọc thời gian chờ cảnh báo và thời gian xác định ngoại tuyến từ cấu hình dự án (project_settings.payload). */
export function alertDelayMinutes(settings: Record<string, unknown>) {
  const project = (settings.projectConfig ?? {}) as { alertDelayMinutes?: unknown; onlineTimeout?: unknown };
  const admin = (settings.alertConfig ?? {}) as { commLossMinutes?: unknown };
  const delay = Number(project.alertDelayMinutes ?? 0);
  return {
    delayMinutes: Number.isFinite(delay) ? Math.min(MAX_ALERT_DELAY_MINUTES, Math.max(0, Math.round(delay))) : 0,
    timeoutMinutes: Math.max(1, Number(project.onlineTimeout ?? admin.commLossMinutes ?? 10) || 10),
  };
}
