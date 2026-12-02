import { ProjectList } from "@/components/ProjectList";
import { siteTitle } from "@/lib/server-titles";

export function generateMetadata() {
  return siteTitle("Danh sách dự án");
}

export default function Home() {
  return <ProjectList />;
}
