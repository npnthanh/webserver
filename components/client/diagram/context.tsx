"use client";

import { createContext, useContext } from "react";

type DiagramActions = {
  openSettings: (nodeId: string) => void;
  refreshLive: () => void;
  /** Đổi nhãn nguồn cấp (chuỗi rỗng = về mặc định). */
  renameSource: (label: string) => void;
  /** Đổi nhãn thanh cái (chuỗi rỗng = về mặc định). */
  renameBusbar: (label: string) => void;
};

export const DiagramActionsContext = createContext<DiagramActions>({
  openSettings: () => {},
  refreshLive: () => {},
  renameSource: () => {},
  renameBusbar: () => {},
});

export function useDiagramActions() {
  return useContext(DiagramActionsContext);
}
