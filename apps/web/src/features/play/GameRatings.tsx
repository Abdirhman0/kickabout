// "Rate this game": after the final whistle every player rates himself and his teammates (1–10, step 0.5).
// Final rating per player = 20% self + 80% teammates (server-computed with @pw/league's formula).
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { GameRatingsDTO } from "@pw/contracts";
import { Avatar, Button, Card } from "@pw/ui";
import { get, put } from "../../lib/api.ts";
import { RatingBadge } from "../league/RatingBadge.tsx";
import { useAction } from "./games-api.ts";

const key = (gameId: string) => ["play", "games", gameId, "ratings"] as const;

function RateRow({ gameId, p, onSaved }: { gameId: string; p: GameRatingsDTO["players"][number]; onSaved: (d: GameRatingsDTO) => void }) {
  const { t } = useTranslation("play");
  const [value, setValue] = useState<number>(p.myValue ?? 7);
  const save = useAction((v: number) => put<GameRatingsDTO>(`/games/${gameId}/ratings/${p.userId}`, { value: v }), { ok: t("v2.ratings.saved"), onSuccess: onSaved });
  return (
    <li className="flex flex-wrap items-center gap-3 py-3" data-testid="rate-row">
      <Avatar name={p.displayName} size={36} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-ink">
          <bdi>{p.displayName}</bdi>
          {p.isMe && <span className="ms-1.5 text-xs text-ink-muted">({t("v2.ratings.you")})</span>}
        </span>
        <span className="flex items-center gap-1.5 text-xs text-ink-muted">
          {p.final ? (
            <>
              <RatingBadge rating={p.final} selfLabel={t("v2.ratings.selfLabel")} />
              {t("v2.ratings.votes", { count: p.final.teammateCount + (p.final.selfValue != null ? 1 : 0) })}
            </>
          ) : (
            t("v2.ratings.noneYet")
          )}
        </span>
      </span>
      {p.canRate && (
        <span className="flex items-center gap-2">
          <input
            type="range"
            min={1}
            max={10}
            step={0.5}
            value={value}
            onChange={(e) => setValue(Number(e.target.value))}
            className="w-32 accent-[var(--color-brand)]"
            aria-label={t("v2.ratings.sliderLabel", { name: p.displayName })}
            data-testid="rate-slider"
          />
          <span className="w-9 text-center font-display text-lg font-bold tabular-nums" dir="ltr">{value.toFixed(1)}</span>
          <Button size="sm" variant={p.myValue == null ? "primary" : "secondary"} loading={save.isPending} onClick={() => save.mutate(value)} data-testid="rate-save">
            {p.myValue == null ? t("v2.ratings.rate") : t("v2.ratings.update")}
          </Button>
        </span>
      )}
    </li>
  );
}

export function GameRatings({ gameId }: { gameId: string }) {
  const { t } = useTranslation("play");
  const qc = useQueryClient();
  const q = useQuery({ queryKey: key(gameId), queryFn: () => get<GameRatingsDTO>(`/games/${gameId}/ratings`), refetchOnWindowFocus: true });
  const d = q.data;
  if (!d || (!d.open && !d.players.some((p) => p.final))) return null; // before the final whistle: nothing to show
  const players = [...d.players].sort((a, b) => Number(b.isMe) - Number(a.isMe) || Number(b.canRate) - Number(a.canRate));
  return (
    <Card className="p-4" data-testid="game-ratings">
      <h2 className="text-lg font-semibold text-ink">{t("v2.ratings.title")}</h2>
      <p className="mt-1 text-sm text-ink-muted">{d.canRate ? t("v2.ratings.lead") : d.open ? t("v2.ratings.leadViewer") : t("v2.ratings.closed")}</p>
      <ul className="mt-2 divide-y divide-line">
        {players.map((p) => (
          <RateRow key={`${p.userId}-${p.myValue ?? "x"}`} gameId={gameId} p={p} onSaved={(nd) => qc.setQueryData(key(gameId), nd)} />
        ))}
      </ul>
    </Card>
  );
}
