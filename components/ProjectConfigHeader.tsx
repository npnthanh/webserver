"use client";

import { PageHeader } from "@/components/ui/PageHeader";
import { useEffect, useState, type ReactNode } from "react";
import { hydrateProjects, loadProjects, type Project } from "@/lib/projects";

export function ProjectConfigHeader({
  project,
  actions,
}: {
  project: Project;
  actions?: ReactNode;
}) {
  const [resolved, setResolved] = useState(project);

  useEffect(() => {
    let active = true;
    void hydrateProjects().then((projects) => {
      if (active) setResolved(projects.find((item) => item.id === project.id) ?? project);
    });
    return () => {
      active = false;
    };
  }, [project]);

  return (
    <PageHeader title={resolved.name} description="Cấu hình dự án" actions={actions} />
  );
}
