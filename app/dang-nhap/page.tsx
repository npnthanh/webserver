import { LoginForm } from "@/components/auth/LoginForm";

export const metadata = { title: "Đăng nhập" };

export default function LoginHubPage() {
  return <LoginForm portal="admin" />;
}
