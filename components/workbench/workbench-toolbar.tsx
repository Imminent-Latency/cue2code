"use client";

import type { ReactNode } from "react";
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
    <header
      className={
        className ? `assessment-toolbar ${className}` : "assessment-toolbar"
      }
    >
      {leading}
      <div className="workspace-problem-title">
        <h1 title={titleTooltip}>{title}</h1>
        {badges}
      </div>
      {center}
      <div className="workspace-judge-actions">
        {actions}
        <ReportProblemButton compact />
      </div>
    </header>
  );
}
