"use client";
import type { ReactNode } from "react";
import type { SettingsPageId } from "@/lib/routes";
import { PageHeader, PageTabPanel, PageTabs } from "./ui";

export type SettingsPage = SettingsPageId;
export const SETTINGS_PAGE_LABELS: Record<SettingsPage, string> = {
  profiles: "Profiles",
  ai: "AI",
  ide: "IDE",
  account: "Account",
  connections: "Connections",
  data: "Data & snapshots",
  reports: "Reports",
  library: "Problem library",
};
const ORDER: SettingsPage[] = ["profiles", "account", "ai", "ide", "connections", "data", "reports", "library"];

// Settings hub: one page title plus the second-level tab strip. Workspace
// builds each nested page element (they need its state) and passes them in;
// only the active one is mounted.
export type SettingsViewProps = {
  page: SettingsPage;
  pending?: ReactNode;
  onPageChange: (page: SettingsPage) => void;
  pages: Record<Exclude<SettingsPage, "account" | "library">, ReactNode> & {
    account?: ReactNode;
    library?: ReactNode;
  };
};

export default function SettingsView({
  page,
  onPageChange,
  pages,
  pending,
}: SettingsViewProps) {
  const tabs = ORDER.filter(value => pages[value] != null);
  return (
    <div className="page-content settings-page">
      <PageHeader title="Settings" />
      <PageTabs
        aria-label="Settings sections"
        value={page}
        onChange={onPageChange}
        tabs={tabs.map((value) => ({
          value,
          label: SETTINGS_PAGE_LABELS[value],
        }))}
      >
        {tabs.map((value) => (
          <PageTabPanel key={value} value={value}>
            {pending ?? pages[value]}
          </PageTabPanel>
        ))}
      </PageTabs>
      {!tabs.includes(page) && pending}
    </div>
  );
}
