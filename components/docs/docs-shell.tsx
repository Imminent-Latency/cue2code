"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowUpRight,
  BookOpen,
  FlaskConical,
  SlidersHorizontal,
  Trophy,
} from "lucide-react";
import styles from "./docs.module.css";

const DOC_NAV = [
  { href: "/docs", label: "Overview", icon: BookOpen },
  { href: "/docs/leaderboards", label: "Model Leaderboards", icon: Trophy },
  { href: "/docs/evals", label: "Eval Methodology", icon: FlaskConical },
  { href: "/docs/usage", label: "Platform Usage & BYOK", icon: SlidersHorizontal },
] as const;

export default function DocsShell({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname() ?? "/docs";

  const isActive = (href: string) => {
    if (href === "/docs") return pathname === "/docs";
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <div className={styles.headerLeft}>
            <Link href="/" className={styles.brand} aria-label="Cue2Code home">
              cue2<span className={styles.brandLight}>code</span>
            </Link>
            <span className={styles.docsBadge}>Docs</span>
          </div>
          <Link href="/" className={styles.appLink}>
            Open Workspace <ArrowUpRight size={14} />
          </Link>
        </div>
      </header>

      <div className={styles.body}>
        <aside className={styles.sidebar} aria-label="Documentation navigation">
          <div className={styles.sidebarLabel}>Documentation</div>
          {DOC_NAV.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={`${styles.navItem} ${isActive(href) ? styles.navItemActive : ""}`}
            >
              <Icon size={15} />
              <span>{label}</span>
            </Link>
          ))}
        </aside>

        <nav className={styles.mobileNav} aria-label="Documentation sections">
          {DOC_NAV.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={`${styles.navItem} ${isActive(href) ? styles.navItemActive : ""}`}
            >
              <Icon size={15} />
              <span>{label}</span>
            </Link>
          ))}
        </nav>

        <main className={styles.main}>{children}</main>
      </div>
    </div>
  );
}
