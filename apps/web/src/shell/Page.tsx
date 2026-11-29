import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useEffect } from "react";
import { cx } from "@pw/ui";

/** Sets document.title as "Page · Kickabout" (just the app name when no page title). */
export function useDocumentTitle(title?: string) {
  const { t } = useTranslation();
  const app = t("appName");
  useEffect(() => {
    document.title = title ? `${title} – ${app}` : app;
  }, [title, app]);
}

/**
 * Standard page frame for v2 screens: readable width, page title (h1) with an optional one-line lead and a single
 * primary action, then content.
 */
export function Page({
  title,
  lead,
  action,
  children,
  width = "md",
  className,
  back,
}: {
  title: string;
  lead?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  width?: "sm" | "md" | "lg";
  className?: string;
  back?: { to: string; label: string };
}) {
  useDocumentTitle(title);
  return (
    <div
      className={cx(
        "mx-auto w-full px-4 pb-16 pt-6 desk:px-6 desk:pt-10",
        width === "sm" && "max-w-[560px]",
        width === "md" && "max-w-[880px]",
        width === "lg" && "max-w-[1200px]",
        className,
      )}
    >
      {back && (
        <Link to={back.to} className="mb-4 inline-flex min-h-11 items-center text-sm font-medium text-ink-muted hover:text-ink">
          {back.label}
        </Link>
      )}
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4 desk:mb-8">
        <div className="min-w-0 max-w-[60ch]">
          <h1 className="text-3xl font-semibold tracking-[-0.015em] text-ink desk:text-4xl">{title}</h1>
          {lead && <p className="mt-2 text-lg text-ink-muted">{lead}</p>}
        </div>
        {action}
      </header>
      {children}
    </div>
  );
}
