"use client";

import { useEffect, useState } from "react";
import { paperSize, type ReportDesign } from "@/lib/report-design";

const PX_PER_MM = 96 / 25.4;

/** Tờ giấy xem trước: trang HTML của mẫu trong khung cách ly (không chạy được mã), tự cao theo nội dung. */
export function ReportPaper({
  html,
  design,
  zoom,
}: {
  html: string;
  design: Pick<ReportDesign, "paper" | "orientation">;
  zoom: number;
}) {
  const { w, h } = paperSize(design);
  const width = Math.round(w * PX_PER_MM);
  const minHeight = Math.round(h * PX_PER_MM);
  const [height, setHeight] = useState(minHeight);
  // Chờ ngừng gõ một chút rồi mới dựng lại, tránh nháy khung theo từng phím.
  const [shown, setShown] = useState(html);
  useEffect(() => {
    const timer = window.setTimeout(() => setShown(html), 150);
    return () => window.clearTimeout(timer);
  }, [html]);
  const scale = zoom / 100;
  const fullHeight = Math.max(minHeight, height);
  return (
    <div className="mx-auto" style={{ width: width * scale, height: fullHeight * scale }}>
      <iframe
        title="Xem trước mẫu in"
        sandbox="allow-same-origin"
        srcDoc={shown}
        onLoad={(event) => {
          const doc = event.currentTarget.contentDocument;
          if (doc?.body) setHeight(Math.ceil(doc.body.getBoundingClientRect().height));
        }}
        className="origin-top-left border-0 bg-white shadow-md"
        style={{ width, height: fullHeight, transform: `scale(${scale})` }}
      />
    </div>
  );
}
