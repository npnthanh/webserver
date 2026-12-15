"use client";

import { createContext, useContext } from "react";

type DiagramActions = {
  openSettings: (nodeId: string) => void;
  /** Tải lại số liệu mới nhất; trả true khi thành công (đã tự báo kết quả bằng thông báo). */
  refreshLive: () => Promise<boolean>;
  /** Đổi nhãn nguồn cấp (chuỗi rỗng = về mặc định). */
  renameSource: (label: string) => void;
  /** Đổi nhãn thanh cái (chuỗi rỗng = về mặc định). */
  renameBusbar: (label: string) => void;
};

export const DiagramActionsContext = createContext<DiagramActions>({
  openSettings: () => {},
  refreshLive: async () => false,
  renameSource: () => {},
  renameBusbar: () => {},
});

export function useDiagramActions() {
  return useContext(DiagramActionsContext);
}
