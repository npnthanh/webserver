import { GreenhouseCharts } from "@/components/client/GreenhouseCharts";

export const metadata = { title: "Khí nhà kính" };

export default async function GreenhousePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <GreenhouseCharts projectId={id} />;
}
