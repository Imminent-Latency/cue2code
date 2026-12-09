"use client";

import type { ReactNode } from "react";

export function WorkbenchToolbar({
  leading,
  title,
  titleTooltip,
  badges,
  center,
  actions,
  trailingActions,
  className = "",
  baseClassName = "wb-toolbar",
}: {
  leading?: ReactNode;
  title: ReactNode;
  titleTooltip?: string;
  badges?: ReactNode;
  center?: ReactNode;
  actions?: ReactNode;
  trailingActions?: ReactNode;
  className?: string;
  baseClassName?: string;
}) {
  return (
    <header
      className={className ? `${baseClassName} ${className}` : baseClassName}
    >
      {leading}
      <div className="workspace-problem-title">
        <h1 title={titleTooltip}>{title}</h1>
        {badges}
      </div>
      {center}
      <div className="workspace-judge-actions">
        {actions}
        {trailingActions}
      </div>
    </header>
  );
}
