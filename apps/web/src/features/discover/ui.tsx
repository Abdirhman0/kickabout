// Small shared pieces for the Discover screens.
import "flag-icons/css/flag-icons.min.css";
import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { m } from "motion/react";
import { ArrowClockwise, MagnifyingGlass } from "@phosphor-icons/react";
import type { PlayerPosition } from "@pw/contracts";
import { Button, EmptyState, Monogram, TeamCrest, cx } from "@pw/ui";
import { ApiError } from "../../lib/api.ts";
import { displayName } from "./api.ts";

/** SVG flag (flag-icons, MIT); decorative unless `label` is given. */
export function Flag({ iso2, label, className }: { iso2: string | null | undefined; label?: string; className?: string }) {
  if (!iso2 || !/^[a-z]{2}$/i.test(iso2)) return null;
  const code = iso2.toLowerCase() === "uk" ? "gb" : iso2.toLowerCase();
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cx(`fi fi-${code} shrink-0 rounded-[3px] shadow-[0_0_0_1px_rgb(0_0_0/0.08)]`, className)}
      style={{ width: "1.33em", lineHeight: "1em" }}
    />
  );
}

/** Player avatar: generated monogram (no photos); `layoutId` lets the header morph from the card that opened it. */
export function PlayerMark({ id, name, size = 40, shared }: { id: string; name: string; size?: number; shared?: boolean }) {
  if (!shared) return <Monogram name={displayName(name)} size={size} />;
  return (
    <m.span layoutId={`player-mark-${id}`} className="inline-flex shrink-0 rounded-full" transition={{ type: "spring", stiffness: 380, damping: 34 }}>
      <Monogram name={displayName(name)} size={size} />
    </m.span>
  );
}

export function ClubMark({ id, name, shortName, logoUrl, size = 32, shared }: { id: string; name: string; shortName?: string; logoUrl?: string | null; size?: number; shared?: boolean }) {
  const crest = <TeamCrest name={name} shortName={shortName} logoUrl={logoUrl} size={size} />;
  if (!shared) return crest;
  return (
    <m.span layoutId={`club-mark-${id}`} className="inline-flex shrink-0" transition={{ type: "spring", stiffness: 380, damping: 34 }}>
      {crest}
    </m.span>
  );
}

export function usePosition() {
  const { t } = useTranslation("entities");
  return (p: PlayerPosition, plural = false) => t(plural ? `positions.${p}` : `position.${p}`);
}

/** Years label from the API ("2014–2021", "2023–") rendered LTR; open end → "2023–now". */
export function Years({ label, className }: { label: string | null; className?: string }) {
  const { t } = useTranslation("discover");
  if (!label) return <span className={cx("text-ink-muted", className)}>{t("common.undated")}</span>;
  if (label.endsWith("–")) {
    const year = label.slice(0, -1);
    return <span className={cx("tabular", className)}>{t("common.since", { year })}</span>;
  }
  return (
    <bdi dir="ltr" className={cx("tabular", className)}>
      {label}
    </bdi>
  );
}

/** Loading → skeleton, 404 → "not found" with a search action, other errors → retry. */
export function QueryGate({
  q,
  skeleton,
  children,
}: {
  q: { isPending: boolean; error: unknown; refetch: () => unknown; isFetching?: boolean };
  skeleton: ReactNode;
  children: () => ReactNode;
}) {
  const { t } = useTranslation("discover");
  if (q.isPending) return <>{skeleton}</>;
  if (q.error) {
    if (q.error instanceof ApiError && (q.error.status === 404 || q.error.status === 400))
      return (
        <EmptyState
          title={t("common.notFoundTitle")}
          text={t("common.notFound")}
          icon={<MagnifyingGlass size={22} weight="duotone" />}
          action={
            <Link to="/discover" className="inline-flex min-h-11 items-center font-semibold text-brand underline-offset-4 hover:underline">
              {t("common.backToSearch")}
            </Link>
          }
        />
      );
    return (
      <div role="alert" className="flex flex-col items-start gap-3 py-10">
        <p className="text-lg font-semibold text-ink">{t("common.errorTitle")}</p>
        <p className="text-base text-ink-muted">{t("common.error")}</p>
        <Button onClick={() => void q.refetch()} loading={q.isFetching} iconStart={<ArrowClockwise size={18} />}>
          {t("common.retry")}
        </Button>
      </div>
    );
  }
  return <>{children()}</>;
}

/** Fact cell: small muted label above a value (used in profile headers). */
export function Fact({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return (
    <div className="min-w-0" data-testid={testId}>
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className="mt-0.5 truncate text-base font-medium text-ink">{children}</dd>
    </div>
  );
}

export const sourceNote = "Wikidata (CC0)";
