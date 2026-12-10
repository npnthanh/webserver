import { AccountList } from "@/components/AccountList";
import { UserAdminTabs } from "@/components/site/WebsiteTabs";

export const metadata = { title: "Quản trị người dùng" };

export default function AccountsPage() {
  return (
    <UserAdminTabs>
      <AccountList />
    </UserAdminTabs>
  );
}
