import { RolePermissionConfig } from "@/components/RolePermissionConfig";
import { UserAdminTabs } from "@/components/site/WebsiteTabs";

export const metadata = { title: "Phân quyền" };

export default function RolePermissionPage() {
  return (
    <UserAdminTabs>
      <RolePermissionConfig />
    </UserAdminTabs>
  );
}
