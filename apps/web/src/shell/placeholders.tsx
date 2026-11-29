// Finished-looking placeholder screens for v2 routes that later phases fill in (PLAN_V2 §2–§4). Each one says what the
// screen will do in one sentence and offers the closest working thing as the single action.
import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { CalendarPlus, FilmSlate, Graph, MagnifyingGlass, Path, SoccerBall, UsersThree, type Icon } from "@phosphor-icons/react";
import { Badge, buttonClass, Card, cx, EmptyState } from "@pw/ui";
import { usePalette } from "../lib/stores.ts";
import { Page } from "./Page.tsx";

type To = "/play/pitches" | "/play/open-slots" | "/play" | "/play/teams/nearby" | "/discover/graph";

function Placeholder({ k, icon: I, to }: { k: "gamesNew" | "game" | "group" | "people" | "connect"; icon: Icon; to: To }) {
  const { t } = useTranslation();
  return (
    <Page title={t(`placeholder.${k}.title`)} width="sm">
      <Card className="p-6 desk:p-8">
        <Badge tone="action" className="mb-2">
          {t("placeholder.soon")}
        </Badge>
        <EmptyState
          className="py-2"
          icon={<I size={24} weight="duotone" />}
          text={t(`placeholder.${k}.text`)}
          action={
            <Link to={to} className={buttonClass({ variant: "primary" })} data-testid="placeholder-action">
              {t(`placeholder.${k}.action`)}
            </Link>
          }
        />
      </Card>
    </Page>
  );
}

export const NewGamePage = () => <Placeholder k="gamesNew" icon={CalendarPlus} to="/play/pitches" />;
export const GamePage = () => <Placeholder k="game" icon={SoccerBall} to="/play/open-slots" />;
export const GroupPage = () => <Placeholder k="group" icon={UsersThree} to="/play" />;
export const PeoplePage = () => <Placeholder k="people" icon={UsersThree} to="/play/teams/nearby" />;
export const ConnectPage = () => <Placeholder k="connect" icon={Path} to="/discover/graph" />;

function Tool({ icon: I, title, text, action, children, className }: { icon: Icon; title: string; text: string; action: string; children: (inner: ReactNode) => ReactNode; className?: string }) {
  const inner = (
    <>
      <span aria-hidden className="inline-flex size-12 items-center justify-center rounded-full bg-brand-soft text-brand">
        <I size={26} weight="duotone" />
      </span>
      <span className="mt-4 block text-xl font-semibold text-ink">{title}</span>
      <span className="mt-1 block text-base text-ink-muted">{text}</span>
      <span className="mt-5 inline-flex text-base font-semibold text-brand group-hover:underline underline-offset-4">{action}</span>
    </>
  );
  return <Card interactive className={cx("group relative p-6", className)}>{children(inner)}</Card>;
}

export function DiscoverPage() {
  const { t } = useTranslation();
  const openPalette = usePalette((s) => s.setOpen);
  const stretch = "flex h-full flex-col text-start after:absolute after:inset-0 after:rounded-lg after:content-['']";
  return (
    <Page title={t("discover.title")} lead={t("discover.text")} width="lg">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Tool icon={MagnifyingGlass} title={t("discover.profiles.title")} text={t("discover.profiles.text")} action={t("discover.profiles.action")}>
          {(inner) => (
            <button type="button" className={stretch} onClick={() => openPalette(true)} data-testid="discover-search">
              {inner}
            </button>
          )}
        </Tool>
        <Tool icon={Path} title={t("discover.connect.title")} text={t("discover.connect.text")} action={t("discover.connect.action")}>
          {(inner) => (
            <Link to="/discover/connect" className={stretch}>
              {inner}
            </Link>
          )}
        </Tool>
        <Tool icon={FilmSlate} title={t("discover.moments.title")} text={t("discover.moments.text")} action={t("discover.moments.action")}>
          {(inner) => (
            <Link to="/discover/moments" className={stretch} data-testid="discover-moments">
              {inner}
            </Link>
          )}
        </Tool>
        <Tool icon={Graph} title={t("discover.graph.title")} text={t("discover.graph.text")} action={t("discover.graph.action")}>
          {(inner) => (
            <Link to="/discover/graph" className={stretch} data-testid="discover-graph">
              {inner}
            </Link>
          )}
        </Tool>
      </div>
    </Page>
  );
}
