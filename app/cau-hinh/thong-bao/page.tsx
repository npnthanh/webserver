import { redirect } from "next/navigation";

/** Đường dẫn cũ: đã gộp vào Cấu hình website. */
export default function OldConfigPage() {
  redirect("/cau-hinh/website/thong-bao");
}
