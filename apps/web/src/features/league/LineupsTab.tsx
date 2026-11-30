import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowUp } from "@phosphor-icons/react";
import { matchRating, playerMatchFlags, type Match } from "@pw/league";
import { Avatar, Card, SegmentedControl } from "@pw/ui";
import { playerById, teamById, useLeague } from "./data.ts";
import { LineupPitch, PitchSpot } from "./LineupPitch.tsx";
import { PlayerBubble } from "./PlayerBubble.tsx";
import { RatingBadge } from "./RatingBadge.tsx";

/** Team toggle → pitch with the starters (formation from the line-up) → substitutes row. */
export function LineupsTab({ match }: { match: Match }) {
  const { t } = useTranslation("league");
  const d = useLeague();
  const [teamId, setTeamId] = useState(match.homeTeamId);
  const lineup = d.lineups.find((l) => l.matchId === match.id && l.teamId === teamId);
  const team = teamById(d, teamId);
  if (!lineup) return <p className="py-8 text-center text-sm text-ink-muted">{t("lineups.none")}</p>;
  return (
    <div className="flex flex-col gap-4">
      <SegmentedControl
        label={t("lineups.team")}
        value={teamId}
        onChange={setTeamId}
        block
        options={[match.homeTeamId, match.awayTeamId].map((id) => ({ value: id, label: teamById(d, id).name }))}
      />
      <LineupPitch formation={lineup.formation} label={t("lineups.pitchLabel", { team: team.name, formation: lineup.formation })}>
        {lineup.starters.map((s) => {
          const p = playerById(d, s.playerId)!;
          return (
            <PitchSpot key={s.playerId} x={s.x} y={s.y}>
              <PlayerBubble player={p} rating={matchRating(d, match.id, p.id)} flags={playerMatchFlags(d, match.id, p.id)} />
            </PitchSpot>
          );
        })}
      </LineupPitch>
      <Card className="p-4">
        <h3 className="mb-2 text-base font-semibold">{t("lineups.subs")}</h3>
        <ul className="divide-y divide-line" data-testid="subs">
          {lineup.subs.map((s) => {
            const p = playerById(d, s.playerId)!;
            const off = playerById(d, s.replacedPlayerId);
            const r = matchRating(d, match.id, p.id);
            return (
              <li key={s.playerId} className="flex items-center gap-3 py-2.5">
                <Avatar name={p.name} src={p.photo} size={36} />
                <span className="w-7 font-display font-bold tabular-nums text-ink-muted">{p.number}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-ink"><bdi>{p.name}</bdi></span>
                  {off && <span className="block truncate text-xs text-ink-muted">{t("lineups.for")} <bdi>{off.name}</bdi></span>}
                </span>
                <span className="flex items-center gap-1 text-sm text-success" aria-label={t("lineups.cameOn", { minute: s.minuteIn })}>
                  <ArrowUp aria-hidden size={16} weight="bold" />
                  <span className="font-display tabular-nums" dir="ltr">{s.minuteIn}'</span>
                </span>
                {r && <RatingBadge rating={r} selfLabel={t("lineups.self")} />}
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
