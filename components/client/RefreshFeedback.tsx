"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { toast } from "@/lib/toast";

/** Đang làm mới dữ liệu biểu đồ (do người dùng bấm nút Làm mới): nút Làm mới ở mọi thẻ quay biểu tượng và khoá lại. */
export const RefreshingContext = createContext(false);

export function useRefreshing() {
  return useContext(RefreshingContext);
}

/** Hiệu ứng quay giữ tối thiểu chừng này để người dùng thấy đã bấm, kể cả khi dữ liệu về rất nhanh. */
const MIN_SPIN_MS = 600;
/** Quá thời gian này mà chưa có dữ liệu mới thì báo thất bại. */
const TIMEOUT_MS = 20_000;

/**
 * Phản hồi cho nút "Làm mới" của trang biểu đồ: start() khi bấm (gọi kèm hàm kích tải lại), done() khi lần tải sau
 * đó xong. Kết thúc thì báo "Đã làm mới dữ liệu" kèm giờ, quá lâu thì báo thất bại.
 */
export function useRefreshFeedback(trigger: () => void) {
  const [refreshing, setRefreshing] = useState(false);
  const startedAt = useRef(0);
  const timeout = useRef<number | null>(null);
  const triggerRef = useRef(trigger);
  useEffect(() => {
    triggerRef.current = trigger;
  });

  const clear = () => {
    if (timeout.current !== null) window.clearTimeout(timeout.current);
    timeout.current = null;
  };

  const start = useCallback(() => {
    if (startedAt.current) return;
    startedAt.current = Date.now();
    setRefreshing(true);
    clear();
    timeout.current = window.setTimeout(() => {
      startedAt.current = 0;
      setRefreshing(false);
      toast.error("Làm mới dữ liệu thất bại", "Máy chủ phản hồi quá lâu, vui lòng thử lại.");
    }, TIMEOUT_MS);
    triggerRef.current();
  }, []);

  /**
   * Gọi khi một lần tải dữ liệu vừa xong, kèm thời điểm lần tải đó bắt đầu: chỉ tính lần tải bắt đầu sau khi bấm Làm
   * mới (bỏ qua lượt tự làm mới đang chạy dở từ trước).
   */
  const done = useCallback((requestedAt: number) => {
    if (!startedAt.current || requestedAt < startedAt.current) return;
    const wait = Math.max(0, MIN_SPIN_MS - (Date.now() - startedAt.current));
    startedAt.current = 0;
    clear();
    window.setTimeout(() => {
      setRefreshing(false);
      const at = new Date().toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour12: false });
      toast.success("Đã làm mới dữ liệu", `Cập nhật lúc ${at}`);
    }, wait);
  }, []);

  useEffect(() => clear, []);

  return { refreshing, start, done };
}
