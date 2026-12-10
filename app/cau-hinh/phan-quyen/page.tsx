import { redirect } from "next/navigation";

/** Đường dẫn cũ: phân quyền đã chuyển sang Quản trị người dùng. */
export default function OldConfigPage() {
  redirect("/tai-khoan/phan-quyen");
}
