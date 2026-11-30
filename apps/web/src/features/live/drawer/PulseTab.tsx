import { useEffect, useRef } from "react";
import { useThemeKey } from "../../matches/theme.ts";
import { useTranslation } from "react-i18next";
import type { FixtureDetail, PulseSeries } from "@pw/contracts";
import { EmptyState } from "@pw/ui";

/** Theme token at paint time (light/dark aware; canvases repaint on theme change via the `theme` dep). */
const tok = (name: string, fallback = "#888") => {
  if (typeof document === "undefined") return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim() || fallback;
};

/** A marker on the 2D pitch, in pitch coordinates (x 0..105 from the home goal line, y 0..68). */
export type PulseMarker = {
  kind: "goal" | "corner" | "yellow" | "red";
  x: number;
  y: number;
  minute: number | null;
  side: "home" | "away";
};

/**
 * Canonical zones (§11.4) — home attacks left → right:
 *  goal   → 6-yard box of the conceding side; corner → corner arc of the attacked end; card → midfield band of the team's own half.
 * Nothing here pretends to be a player position; markers are spread deterministically within the zone so they don't overlap.
 */
export function pulseMarkers(d: Pick<FixtureDetail, "events" | "home" | "away" | "pulse">): PulseMarker[] {
  const out: PulseMarker[] = [];
  const goalsBy = { home: 0, away: 0 };
  const cardsBy = { home: 0, away: 0 };
  for (const e of [...d.events].sort((a, b) => a.minute - b.minute)) {
    const side = e.teamId === d.home.id ? "home" : "away";
    if (e.type === "goal") {
      // own goals are attributed to the benefiting team (bundle convention) → still the opponent's box
      const i = goalsBy[side]++;
      const x = side === "home" ? 105 - 2.75 : 2.75;
      out.push({ kind: "goal", x, y: 34 + ((i % 5) - 2) * 3.2, minute: e.minute, side });
    } else if (e.type === "card") {
      const i = cardsBy[side]++;
      const x = side === "home" ? 52.5 - 12 - (i % 3) * 5 : 52.5 + 12 + (i % 3) * 5;
      out.push({
        kind: /red/i.test(e.detail) ? "red" : "yellow",
        x,
        y: 14 + ((i * 11) % 40),
        minute: e.minute,
        side,
      });
    }
  }
  // corners: increments of the `corner_kicks` stat between samples
  const samples = d.pulse?.samples ?? [];
  let prev = { home: 0, away: 0 };
  for (const s of samples) {
    for (const side of ["home", "away"] as const) {
      const v = s[side]["corner_kicks"] ?? prev[side];
      for (let k = prev[side]; k < v; k++) {
        const top = k % 2 === 0;
        out.push({ kind: "corner", x: side === "home" ? 104 : 1, y: top ? 1 : 67, minute: s.minute, side });
      }
      prev = { ...prev, [side]: Math.max(prev[side], v) };
    }
  }
  return out;
}

function drawPitch(ctx: CanvasRenderingContext2D, w: number, h: number, markers: PulseMarker[]) {
  const pad = 8;
  const sx = (w - 2 * pad) / 105;
  const sy = (h - 2 * pad) / 68;
  const X = (x: number) => pad + x * sx;
  const Y = (y: number) => pad + y * sy;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = tok("pitch");
  ctx.fillRect(0, 0, w, h);
  // mown stripes (very subtle surface step, no gradient)
  for (let i = 0; i < 12; i++) {
    if (i % 2) continue;
    ctx.fillStyle = "rgba(255,255,255,0.05)";
    ctx.fillRect(X((105 / 12) * i), Y(0), (105 / 12) * sx, 68 * sy);
  }
  ctx.strokeStyle = tok("pitch-line");
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 1;
  ctx.strokeRect(X(0) + 0.5, Y(0) + 0.5, 105 * sx, 68 * sy);
  ctx.beginPath();
  ctx.moveTo(X(52.5) + 0.5, Y(0));
  ctx.lineTo(X(52.5) + 0.5, Y(68));
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(X(52.5), Y(34), 9.15 * sx, 9.15 * sy, 0, 0, Math.PI * 2);
  ctx.stroke();
  for (const end of [0, 1]) {
    const bx = end ? 105 - 16.5 : 0;
    ctx.strokeRect(X(bx) + 0.5, Y(34 - 20.15) + 0.5, 16.5 * sx, 40.3 * sy);
    const gx = end ? 105 - 5.5 : 0;
    ctx.strokeRect(X(gx) + 0.5, Y(34 - 9.16) + 0.5, 5.5 * sx, 18.32 * sy);
  }
  ctx.globalAlpha = 1;
  for (const m of markers) {
    const x = X(m.x);
    const y = Y(m.y);
    if (m.kind === "goal") {
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();
    } else if (m.kind === "corner") {
      ctx.strokeStyle = tok("pitch-line");
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.fillStyle = m.kind === "red" ? "#FF5A67" : "#F2C230";
      ctx.fillRect(x - 3, y - 4.5, 6, 9);
    }
  }
}

function drawMomentum(ctx: CanvasRenderingContext2D, w: number, h: number, series: PulseSeries["momentum"]) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = tok("surface-2");
  ctx.fillRect(0, 0, w, h);
  const mid = h / 2;
  ctx.fillStyle = tok("line-strong");
  ctx.fillRect(0, Math.round(mid), w, 1);
  if (!series.length) return;
  const maxMin = Math.max(90, ...series.map((s) => s.minute ?? 0));
  const maxAbs = Math.max(1, ...series.map((s) => Math.abs(s.value)));
  const bw = Math.max(2, (w / maxMin) * 4);
  for (const s of series) {
    const x = ((s.minute ?? 0) / maxMin) * (w - bw);
    const v = (s.value / maxAbs) * (mid - 2);
    ctx.fillStyle = s.value >= 0 ? tok("brand") : tok("action");
    if (v >= 0) ctx.fillRect(x, mid - v, bw - 1, v);
    else ctx.fillRect(x, mid + 1, bw - 1, -v);
  }
}

function useCanvas(draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, deps: unknown[]) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const paint = () => {
      const dpr = window.devicePixelRatio || 1;
      const { width, height } = c.getBoundingClientRect();
      if (!width || !height) return;
      c.width = Math.round(width * dpr);
      c.height = Math.round(height * dpr);
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw(ctx, width, height);
    };
    paint();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(paint) : null;
    ro?.observe(c);
    return () => ro?.disconnect();
  }, deps);
  return ref;
}

/** Match Pulse (§11.4): event-driven, labelled "Approximate"; never animates fake player movement. */
export function PulseTab({ d }: { d: FixtureDetail }) {
  const { t } = useTranslation("live");
  const theme = useThemeKey();
  const markers = pulseMarkers(d);
  const momentum = d.pulse?.momentum ?? [];
  const pitchRef = useCanvas((ctx, w, h) => drawPitch(ctx, w, h, markers), [JSON.stringify(markers), theme]);
  const momRef = useCanvas((ctx, w, h) => drawMomentum(ctx, w, h, momentum), [JSON.stringify(momentum), theme]);
  const pos = d.pulse?.possession;
  if (!d.pulse && !d.events.length) return <EmptyState text={t("pulse.empty")} />;
  return (
    <div className="flex flex-col gap-4" data-testid="pulse">
      <div className="flex items-center justify-between">
        <span
          className="inline-flex h-6 items-center rounded-full bg-surface-2 px-2.5 text-xs font-medium text-ink-muted"
          data-testid="pulse-approx"
        >
          {t("pulse.approximate")}
        </span>
        <span className="text-xs text-ink-muted">{t("pulse.note")}</span>
      </div>
      {pos && (
        <section aria-label={t("pulse.possession")}>
          <div className="flex justify-between text-sm mb-1" dir="ltr">
            <span className="tabular-nums text-ink">
              {d.home.shortName} {pos.home}%
            </span>
            <span className="text-ink-muted" dir="auto">
              {t("pulse.possession")}
            </span>
            <span className="tabular-nums text-ink">
              {pos.away}% {d.away.shortName}
            </span>
          </div>
          <div
            className="flex h-1.5 gap-0.5"
            dir="ltr"
            role="img"
            aria-label={`${d.home.shortName} ${pos.home}% · ${d.away.shortName} ${pos.away}%`}
          >
            <div className="bg-brand" style={{ width: `${pos.home}%` }} />
            <div className="bg-action flex-1" />
          </div>
        </section>
      )}
      <section aria-label={t("pulse.pitch")}>
        <div className="flex justify-between text-xs text-ink-muted mb-1" dir="ltr">
          <span>{d.home.shortName} →</span>
          <span>← {d.away.shortName}</span>
        </div>
        <canvas
          ref={pitchRef}
          className="w-full aspect-[105/68] block rounded-md"
          role="img"
          aria-label={t("pulse.pitchAria", { n: markers.length })}
          data-testid="pulse-pitch"
        />
        <ul className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs text-ink-muted">
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="size-2 rounded-full bg-ink" />
            {t("event.goal")}
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="size-2 rounded-full border border-ink-muted" />
            {t("pulse.corner")}
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="w-1.5 h-2 bg-warning-fill" />
            {t("event.yellowCard")}
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="w-1.5 h-2 bg-live" />
            {t("event.redCard")}
          </li>
        </ul>
      </section>
      <section aria-label={t("pulse.momentum")}>
        <div className="flex justify-between text-xs mb-1">
          <span className="text-ink-muted">{t("pulse.momentum")}</span>
          <span className="text-ink-muted" dir="ltr">
            {d.home.shortName} + / − {d.away.shortName}
          </span>
        </div>
        <canvas
          ref={momRef}
          className="w-full h-16 block rounded-md"
          role="img"
          aria-label={t("pulse.momentumAria")}
          data-testid="pulse-momentum"
        />
        <div className="flex justify-between tabular-nums text-xs text-ink-muted mt-0.5" dir="ltr">
          <span>0'</span>
          <span>45'</span>
          <span>90'</span>
        </div>
      </section>
    </div>
  );
}
