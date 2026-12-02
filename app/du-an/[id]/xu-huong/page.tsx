import { redirect } from "next/navigation";

export const metadata = { title: "Xu hướng" };

export default async function TrendsRedirectPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/du-an/${id}/bieu-do`);
}
