import { PAGE_CONTAINER, PageHeader } from "@/components/ui/PageHeader";

export const metadata = { title: "Hỗ trợ" };

export default function SupportPage() {
  return (
    <div className={PAGE_CONTAINER}>
      <PageHeader title="Hỗ trợ" description="Trung tâm hỗ trợ kỹ thuật cho vận hành hệ thống EMS." />
    </div>
  );
}
