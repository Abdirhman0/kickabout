// "How are they connected?" chain: player → club (shared years) → player … Horizontal on desktop, vertical on phones.
// Flex order follows the document direction, so the chain reads right-to-left in Arabic without extra code.
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { m, type Variants } from "motion/react";
import type { ConnectClubNode, ConnectNode, ConnectPath, ConnectPlayerNode } from "@pw/contracts";
import { cx, useIsMobile } from "@pw/ui";
import { displayName } from "./api.ts";
import { ClubMark, Flag, PlayerMark, Years, usePosition } from "./ui.tsx";

const list: Variants = { hidden: {}, show: { transition: { staggerChildren: 0.11, delayChildren: 0.05 } } };
const pop: Variants = {
  hidden: { opacity: 0, scale: 0.85, y: 6 },
  show: { opacity: 1, scale: 1, y: 0, transition: { type: "spring", stiffness: 420, damping: 30 } },
};
const tagIn: Variants = { hidden: { opacity: 0, y: 4 }, show: { opacity: 1, y: 0, transition: { duration: 0.22, delay: 0.12 } } };
const drawX: Variants = { hidden: { scaleX: 0 }, show: { scaleX: 1, transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] } } };
const drawY: Variants = { hidden: { scaleY: 0 }, show: { scaleY: 1, transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] } } };

const AVATAR = 56;

function PlayerNode({ n, endpoint }: { n: ConnectPlayerNode; endpoint: boolean }) {
  const pos = usePosition();
  const name = displayName(n.name);
  return (
    <m.li variants={pop} className="relative z-[1] flex shrink-0 desk:w-36 desk:flex-col desk:items-center desk:text-center" data-testid="chain-node" data-type="player">
      <Link
        to="/discover/player/$id"
        params={{ id: n.id }}
        className="group flex min-h-14 items-center gap-3 rounded-lg desk:flex-col desk:gap-2"
      >
        <span className={cx("inline-flex rounded-full", endpoint ? "ring-[3px] ring-brand ring-offset-2 ring-offset-surface" : "ring-1 ring-line")}>
          <PlayerMark id={n.id} name={n.name} size={AVATAR} />
        </span>
        <span className="min-w-0">
          <span className="block text-base font-semibold leading-snug text-ink group-hover:underline underline-offset-4 desk:line-clamp-2">
            <bdi>{name}</bdi>
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 text-sm text-ink-muted desk:justify-center">
            <Flag iso2={n.nationalityIso2} />
            {n.position !== "UNK" && <span>{pos(n.position)}</span>}
          </span>
        </span>
      </Link>
    </m.li>
  );
}

/** The link between two players: a chalk line with the club "ticket" on it. */
function ClubLink({ n, endpoint, vertical }: { n: ConnectClubNode; endpoint: boolean; vertical: boolean }) {
  const { t } = useTranslation("discover");
  const ticket = (
    <m.span variants={tagIn} className="relative inline-flex max-w-full">
      <Link
        to="/discover/team/$id"
        params={{ id: n.id }}
        className={cx(
          "inline-flex min-h-11 max-w-full items-center gap-2.5 rounded-md border bg-surface px-3 py-1.5 shadow-sm transition-colors hover:border-line-strong",
          endpoint ? "border-brand" : "border-line",
        )}
      >
        <ClubMark id={n.id} name={n.name} shortName={n.shortName} logoUrl={n.logoUrl} size={28} />
        <span className="min-w-0 text-start">
          <span className="line-clamp-2 block max-w-[13rem] text-sm font-semibold leading-snug text-ink">
            <bdi>{n.name}</bdi>
          </span>
          <span className="block font-score text-base font-bold leading-tight text-brand" aria-label={n.years ? t("connect.together", { years: n.years }) : undefined}>
            <Years label={n.years} />
          </span>
        </span>
      </Link>
    </m.span>
  );
  if (vertical) {
    return (
      <li className="relative flex items-center py-3 ps-[68px]" data-testid="chain-node" data-type="club">
        <m.span
          variants={drawY}
          aria-hidden
          className="absolute inset-y-0 start-[27px] w-0.5 origin-top rounded-full bg-brand"
        />
        {ticket}
      </li>
    );
  }
  return (
    <li className="relative flex min-w-48 flex-1 flex-col items-center px-2" style={{ paddingTop: AVATAR / 2 - 22 }} data-testid="chain-node" data-type="club">
      <m.span
        variants={drawX}
        aria-hidden
        className="absolute -inset-x-16 h-0.5 rounded-full bg-brand ltr:origin-left rtl:origin-right"
        style={{ top: AVATAR / 2 - 1 }}
      />
      {ticket}
    </li>
  );
}

/** Endpoint that is a club (club ↔ player searches): shown like a player node, with a crest. */
function ClubEndpoint({ n }: { n: ConnectClubNode }) {
  return (
    <m.li variants={pop} className="relative z-[1] flex shrink-0 desk:w-36 desk:flex-col desk:items-center desk:text-center" data-testid="chain-node" data-type="club-endpoint">
      <Link to="/discover/team/$id" params={{ id: n.id }} className="group flex min-h-14 items-center gap-3 desk:flex-col desk:gap-2">
        <span className="inline-flex size-14 items-center justify-center rounded-full bg-surface ring-[3px] ring-brand ring-offset-2 ring-offset-surface">
          <ClubMark id={n.id} name={n.name} shortName={n.shortName} logoUrl={n.logoUrl} size={36} />
        </span>
        <span className="min-w-0">
          <span className="block text-base font-semibold leading-snug text-ink group-hover:underline underline-offset-4">
            <bdi>{n.name}</bdi>
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 text-sm text-ink-muted desk:justify-center">
            <Flag iso2={n.countryIso2} />
            <Years label={n.years} />
          </span>
        </span>
      </Link>
    </m.li>
  );
}

export function Chain({ path, label }: { path: ConnectPath; label: string }) {
  const mobile = useIsMobile();
  const nodes = path.nodes;
  const last = nodes.length - 1;
  const render = (n: ConnectNode, i: number) => {
    const endpoint = i === 0 || i === last;
    if (n.type === "player") return <PlayerNode key={`${i}-${n.id}`} n={n} endpoint={endpoint} />;
    if (endpoint) return <ClubEndpoint key={`${i}-${n.id}`} n={n} />;
    return <ClubLink key={`${i}-${n.id}`} n={n} endpoint={false} vertical={mobile} />;
  };
  return (
    <div className={cx(!mobile && "overflow-x-auto pb-2 [scrollbar-width:thin]")}>
      <m.ol
        key={nodes.map((n) => n.id).join("|") + (mobile ? "v" : "h")}
        variants={list}
        initial="hidden"
        animate="show"
        aria-label={label}
        data-testid="chain"
        className={cx("relative flex", mobile ? "flex-col" : "min-w-max flex-row items-start px-2 py-2 desk:min-w-0")}
      >
        {nodes.map(render)}
      </m.ol>
    </div>
  );
}
