import { Suspense } from "react";
import { AddAccountForm } from "@/components/AddAccountForm";

export const metadata = { title: "Thêm tài khoản" };

export default function AddAccountPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-muted">Đang tải biểu mẫu...</div>}>
      <AddAccountForm />
    </Suspense>
  );
}
