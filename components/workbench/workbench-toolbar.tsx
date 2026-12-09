"use client";

import type { ReactNode } from "react";
import { WorkbenchToolbar as CoreWorkbenchToolbar } from "@cue2code/workbench";
import { ReportProblemButton } from "@/components/report-problem";

export function WorkbenchToolbar({
  leading,
  title,
  titleTooltip,
  badges,
  center,
  actions,
  className = "",
}: {
  leading?: ReactNode;
  title: ReactNode;
  titleTooltip?: string;
  badges?: ReactNode;
  center?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <CoreWorkbenchToolbar
      leading={leading}
      title={title}
      titleTooltip={titleTooltip}
      badges={badges}
      center={center}
      actions={actions}
      trailingActions={<ReportProblemButton compact />}
      baseClassName="assessment-toolbar"
      className={className}
    />
  );
}
