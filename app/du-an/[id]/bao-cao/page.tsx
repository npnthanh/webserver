import { ClientReports } from "@/components/client/ClientReports";

export const metadata = { title: "Báo cáo" };

export default function ReportsPage() {
  return <ClientReports initialId="overview" />;
}
