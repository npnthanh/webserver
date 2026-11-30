import { WebsiteTabs } from "@/components/site/WebsiteTabs";

export default function WebsiteConfigLayout({ children }: { children: React.ReactNode }) {
  return <WebsiteTabs>{children}</WebsiteTabs>;
}
