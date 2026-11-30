import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { CaretLeft, CaretRight, Pause, Play, Tag } from "@phosphor-icons/react";
import { cx } from "../primitives.tsx";
import {
  PITCH,
  fitPitch,
  formatClock,
  sampleAt,
  textOn,
  type DecodedClip,
  type PitchTransform,
} from "./decode.ts";

export type ReplayLabels = {
  play: string;
  pause: string;
  stepBack: string;
  stepForward: string;
  speed: string;
  names: string;
  timeline: string;
  freezeFrame: string;
  canvas: string;
  /** marker type → localized label (shot, goal, chance, highlight, freeze_frame). */
  markers: Record<string, string>;
};

export type ReplayCanvasProps = {
  clip: DecodedClip;
  labels: ReplayLabels;
  autoPlay?: boolean;
  className?: string;
};

const SPEEDS = [0.5, 1, 2] as const;
const DISC_PX = 18;
const BALL_PX = 8;
const TRAIL_S = 0.8;
/** Matchday Paper pitch: deep pitch green with paper-white chalk (fixed in both themes, like a printed programme). */
const C = {
  ground: "#0F5B3A",
  stripe: "rgba(245,242,234,0.05)",
  chalk: "rgba(245,242,234,0.7)",
  chalkHi: "#F5F2EA",
  bg0: "#16181A",
  textMd: "#F5F2EA",
  textLo: "rgba(245,242,234,0.55)",
  goal: "#F2C230",
};

function prefersReducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Pitch markings (IFAB dimensions) drawn once per size into an offscreen canvas. */
function drawPitch(ctx: CanvasRenderingContext2D, w: number, h: number, tf: PitchTransform): void {
  const { toPx, scale } = tf;
  const L = PITCH.length / 2;
  const W = PITCH.width / 2;
  ctx.fillStyle = C.ground;
  ctx.fillRect(0, 0, w, h);
  // 12 mowing stripes across the length
  const stripes = 12;
  for (let i = 0; i < stripes; i += 2) {
    const [x0, y0] = toPx(-L + (i * PITCH.length) / stripes, W);
    ctx.fillStyle = C.stripe;
    ctx.fillRect(x0, y0, (PITCH.length / stripes) * scale, PITCH.width * scale);
  }
  ctx.strokeStyle = C.chalk;
  ctx.lineWidth = 1;
  const rect = (x0: number, y0: number, x1: number, y1: number) => {
    const [a, b] = toPx(x0, y0);
    const [c, d] = toPx(x1, y1);
    ctx.strokeRect(Math.min(a, c) + 0.5, Math.min(b, d) + 0.5, Math.abs(c - a), Math.abs(d - b));
  };
  const circle = (x: number, y: number, r: number, a0 = 0, a1 = Math.PI * 2) => {
    const [cx0, cy0] = toPx(x, y);
    ctx.beginPath();
    ctx.arc(cx0, cy0, r * scale, a0, a1);
    ctx.stroke();
  };
  const dot = (x: number, y: number) => {
    const [px, py] = toPx(x, y);
    ctx.fillStyle = C.chalk;
    ctx.beginPath();
    ctx.arc(px, py, 1.5, 0, Math.PI * 2);
    ctx.fill();
  };
  rect(-L, -W, L, W);
  const [mx0, my0] = toPx(0, W);
  const [, my1] = toPx(0, -W);
  ctx.beginPath();
  ctx.moveTo(Math.round(mx0) + 0.5, my0);
  ctx.lineTo(Math.round(mx0) + 0.5, my1);
  ctx.stroke();
  circle(0, 0, PITCH.circleRadius);
  dot(0, 0);
  for (const s of [-1, 1] as const) {
    const gx = s * L;
    rect(gx, -PITCH.penaltyAreaWidth / 2, gx - s * PITCH.penaltyAreaDepth, PITCH.penaltyAreaWidth / 2);
    rect(gx, -PITCH.goalAreaWidth / 2, gx - s * PITCH.goalAreaDepth, PITCH.goalAreaWidth / 2);
    rect(gx, -PITCH.goalWidth / 2, gx + s * PITCH.goalDepth, PITCH.goalWidth / 2);
    const spot = gx - s * PITCH.penaltySpot;
    dot(spot, 0);
    // penalty arc: the part of the 9.15 m circle outside the penalty area
    const dx = PITCH.penaltyAreaDepth - PITCH.penaltySpot;
    const half = Math.acos(dx / PITCH.circleRadius);
    const base = s < 0 ? 0 : Math.PI; // canvas angles: 0 → +x
    circle(spot, 0, PITCH.circleRadius, base - half, base + half);
    // corner arcs
    for (const cy of [-1, 1] as const) {
      const start = s < 0 ? (cy > 0 ? 0 : -Math.PI / 2) : cy > 0 ? Math.PI / 2 : Math.PI;
      circle(gx, cy * W, PITCH.cornerRadius, start, start + Math.PI / 2);
    }
  }
}

export function ReplayCanvas({ clip, labels, autoPlay = true, className }: ReplayCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pitchRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
  const tRef = useRef(0); // fractional frame
  const dirtyRef = useRef(true);
  const reduced = useMemo(prefersReducedMotion, []);
  const [playing, setPlaying] = useState(autoPlay && !clip.freeze && !reduced);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [names, setNames] = useState(false);
  const [uiFrame, setUiFrame] = useState(0);
  const playingRef = useRef(playing);
  const speedRef = useRef(speed);
  const namesRef = useRef(names);
  playingRef.current = playing;
  speedRef.current = speed;
  namesRef.current = names;

  const last = Math.max(0, clip.frameCount - 1);
  const scratch = useMemo(() => new Float32Array(clip.entityCount * 2), [clip]);
  const ballScratch = useMemo(() => new Float32Array(clip.entityCount * 2), [clip]);

  useEffect(() => {
    tRef.current = 0;
    setUiFrame(0);
    dirtyRef.current = true;
    setPlaying(autoPlay && !clip.freeze && !reduced);
  }, [clip, autoPlay, reduced]);

  const draw = useCallback(
    (t: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const { w, h, dpr } = sizeRef.current;
      if (!w || !h) return;
      const tf = fitPitch(w, h);
      const key = `${w}x${h}@${dpr}`;
      if (pitchRef.current?.key !== key) {
        const off = document.createElement("canvas");
        off.width = Math.round(w * dpr);
        off.height = Math.round(h * dpr);
        const octx = off.getContext("2d");
        if (octx) {
          octx.scale(dpr, dpr);
          drawPitch(octx, w, h, tf);
        }
        pitchRef.current = { key, canvas: off };
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(pitchRef.current.canvas, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const doc = clip.doc;

      // StatsBomb 360: camera-visible area + shot line
      if (doc.visibleArea && doc.visibleArea.length > 2) {
        ctx.beginPath();
        doc.visibleArea.forEach(([x, y], i) => {
          const [px, py] = tf.toPx(x, y);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
        ctx.fillStyle = "rgba(238,242,236,0.04)";
        ctx.fill();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = C.textLo;
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (doc.shot) {
        const [ax, ay] = tf.toPx(doc.shot.from[0], doc.shot.from[1]);
        const [bx, by] = tf.toPx(doc.shot.to[0], doc.shot.to[1]);
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = doc.shot.outcome === "Goal" ? C.goal : C.chalkHi;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineWidth = 1;
      }

      const pos = sampleAt(clip, t, scratch);
      const ballIdx = clip.entities.findIndex((e) => e.k === "ball");

      // ball trail: last 0.8 s, fading
      if (ballIdx >= 0 && !clip.freeze) {
        const n = Math.round(TRAIL_S * clip.fps);
        let prev: [number, number] | null = null;
        for (let k = 0; k <= n; k++) {
          const tk = t - k;
          if (tk < 0) break;
          const p = sampleAt(clip, tk, ballScratch);
          const x = p[ballIdx * 2]!;
          const y = p[ballIdx * 2 + 1]!;
          if (!Number.isFinite(x)) {
            prev = null;
            continue;
          }
          const cur = tf.toPx(x, y);
          if (prev) {
            ctx.strokeStyle = `rgba(238,242,236,${(0.7 * (1 - k / n)).toFixed(3)})`;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(prev[0], prev[1]);
            ctx.lineTo(cur[0], cur[1]);
            ctx.stroke();
          }
          prev = cur;
        }
        ctx.lineWidth = 1;
      }

      // players
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const r = DISC_PX / 2;
      for (let i = 0; i < clip.entityCount; i++) {
        const e = clip.entities[i]!;
        if (e.k !== "p") continue;
        const x = pos[i * 2]!;
        const y = pos[i * 2 + 1]!;
        if (!Number.isFinite(x)) continue;
        const [px, py] = tf.toPx(x, y);
        const color = doc.teams[e.side]?.color ?? (e.side === "home" ? "#7AB8FF" : "#F2A93B");
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = textOn(color) === C.bg0 ? C.bg0 : "rgba(238,242,236,0.85)";
        ctx.lineWidth = 1;
        ctx.stroke();
        if (e.num !== undefined) {
          ctx.fillStyle = textOn(color);
          ctx.font = "700 11px 'Big Shoulders Display', 'Readex Pro', system-ui, sans-serif";
          ctx.fillText(String(e.num), px, py + 0.5);
        }
        if (namesRef.current && e.name) {
          ctx.fillStyle = C.textMd;
          ctx.font = "500 11px 'Readex Pro', system-ui, sans-serif";
          ctx.fillText(e.name, px, py + r + 8);
        }
      }

      // ball on top
      if (ballIdx >= 0) {
        const x = pos[ballIdx * 2]!;
        const y = pos[ballIdx * 2 + 1]!;
        if (Number.isFinite(x)) {
          const [px, py] = tf.toPx(x, y);
          ctx.beginPath();
          ctx.arc(px, py, BALL_PX / 2, 0, Math.PI * 2);
          ctx.fillStyle = C.chalkHi;
          ctx.fill();
          ctx.strokeStyle = C.bg0;
          ctx.stroke();
        }
      }
    },
    [clip, scratch, ballScratch],
  );

  // size: fill container width, keep pitch aspect; devicePixelRatio aware
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const apply = () => {
      const w = Math.max(240, Math.floor(wrap.clientWidth));
      const h = Math.round((w * (PITCH.width + 6)) / (PITCH.length + 6));
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      sizeRef.current = { w, h, dpr };
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      dirtyRef.current = true;
    };
    apply();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(apply) : null;
    ro?.observe(wrap);
    const mq =
      typeof matchMedia === "function"
        ? matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
        : null;
    mq?.addEventListener?.("change", apply);
    return () => {
      ro?.disconnect();
      mq?.removeEventListener?.("change", apply);
    };
  }, []);

  // render loop: advance time while playing; interpolate between frames at rAF rate
  useEffect(() => {
    let raf = 0;
    let prev = performance.now();
    let lastUi = 0;
    let frames = 0;
    let meterStart = prev;
    const tick = (now: number) => {
      const dt = Math.min(0.25, (now - prev) / 1000);
      prev = now;
      if (playingRef.current && !clip.freeze) {
        tRef.current += dt * clip.fps * speedRef.current;
        if (tRef.current >= last) {
          tRef.current = last;
          setPlaying(false);
        }
        dirtyRef.current = true;
      }
      if (dirtyRef.current) {
        dirtyRef.current = false;
        draw(tRef.current);
        frames++;
        if (now - lastUi > 100 || !playingRef.current) {
          lastUi = now;
          setUiFrame(Math.round(tRef.current));
        }
      }
      if (now - meterStart >= 1000) {
        // measured draw rate (exposed for performance checks)
        canvasRef.current?.setAttribute("data-fps", String(Math.round((frames * 1000) / (now - meterStart))));
        frames = 0;
        meterStart = now;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [clip, draw, last]);

  useEffect(() => {
    dirtyRef.current = true;
  }, [names]);

  const seek = (f: number) => {
    tRef.current = Math.max(0, Math.min(last, f));
    dirtyRef.current = true;
    setUiFrame(Math.round(tRef.current));
  };
  const step = (d: number) => {
    setPlaying(false);
    seek(Math.round(tRef.current) + d);
  };
  const toggle = () => {
    if (clip.freeze) return;
    if (!playing && tRef.current >= last) seek(0);
    setPlaying((p) => !p);
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).tagName === "INPUT" && e.key.startsWith("Arrow")) return;
    if (e.key === " " || e.key === "k" || e.key === "K") {
      e.preventDefault();
      toggle();
    } else if (e.key === "ArrowLeft" || e.key === ",") {
      e.preventDefault();
      step(-1);
    } else if (e.key === "ArrowRight" || e.key === ".") {
      e.preventDefault();
      step(1);
    } else if (e.key === "n" || e.key === "N") {
      setNames((v) => !v);
    } else if (e.key === "Home") {
      seek(0);
    } else if (e.key === "End") {
      seek(last);
    }
  };

  const doc = clip.doc;
  const btn =
    "inline-flex items-center justify-center h-11 min-w-11 px-3 rounded-md border border-line bg-surface text-ink text-sm font-medium transition-colors duration-[var(--dur-quick)] hover:border-line-strong disabled:opacity-40 disabled:pointer-events-none";
  const on = "border-brand bg-brand-soft text-brand";

  return (
    <div className={cx("flex flex-col gap-2", className)} onKeyDown={onKey} data-testid="replay">
      <div className="flex flex-wrap items-center gap-4 text-sm text-ink-muted">
        {(["home", "away"] as const).map((side) => (
          <span key={side} className="inline-flex items-center gap-2">
            <span
              aria-hidden
              className="inline-block size-3.5 rounded-full ring-1 ring-line-strong/50"
              style={{ backgroundColor: doc.teams[side].color }}
            />
            <bdi className="font-medium text-ink">{doc.teams[side].name}</bdi>
          </span>
        ))}
        {clip.freeze && (
          <span
            className="ms-auto inline-flex h-6 items-center rounded-full bg-surface-2 px-2.5 text-xs font-medium text-ink-muted"
            data-testid="freeze-label"
          >
            {labels.freezeFrame}
          </span>
        )}
      </div>
      <div
        ref={wrapRef}
        className="w-full overflow-hidden rounded-lg bg-[#0F5B3A] shadow-sm"
        tabIndex={0}
        role="group"
        aria-label={labels.canvas}
      >
        <canvas ref={canvasRef} role="img" aria-label={doc.title ?? labels.canvas} className="block" />
      </div>
      {!clip.freeze && (
        <div className="flex flex-wrap items-center gap-2" dir="ltr">
          <button
            type="button"
            className={btn}
            onClick={toggle}
            aria-label={playing ? labels.pause : labels.play}
            aria-pressed={playing}
          >
            {playing ? <Pause size={20} weight="fill" /> : <Play size={20} weight="fill" />}
          </button>
          <button
            type="button"
            className={btn}
            onClick={() => step(-1)}
            aria-label={labels.stepBack}
            disabled={uiFrame <= 0}
          >
            <CaretLeft size={18} />
          </button>
          <button
            type="button"
            className={btn}
            onClick={() => step(1)}
            aria-label={labels.stepForward}
            disabled={uiFrame >= last}
          >
            <CaretRight size={18} />
          </button>
          <div className="relative flex h-11 min-w-40 flex-1 items-center">
            <input
              type="range"
              min={0}
              max={last}
              step={1}
              value={uiFrame}
              aria-label={labels.timeline}
              aria-valuetext={`${formatClock(uiFrame / clip.fps)} / ${formatClock(clip.durationS)}`}
              onChange={(e) => {
                setPlaying(false);
                seek(Number(e.target.value));
              }}
              className="w-full cursor-pointer accent-[var(--brand)]"
            />
            {doc.markers.map((m, i) => (
              <span
                key={i}
                aria-hidden
                title={labels.markers[m.type] ?? m.label}
                className={cx(
                  "absolute top-1.5 h-2 w-0.5 pointer-events-none rounded-full",
                  m.type === "goal" ? "bg-action" : "bg-ink-muted",
                )}
                style={{ insetInlineStart: `calc(${(last ? m.f / last : 0) * 100}% - 1px)` }}
              />
            ))}
          </div>
          <span className="w-28 text-end font-score text-base font-bold text-ink tabular">
            {formatClock(uiFrame / clip.fps)} / {formatClock(clip.durationS)}
          </span>
          <div role="radiogroup" aria-label={labels.speed} className="inline-flex">
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={speed === s}
                onClick={() => setSpeed(s)}
                className={cx(
                  btn,
                  "rounded-none first:rounded-s-md last:rounded-e-md -ms-px first:ms-0 tabular",
                  speed === s && on,
                )}
              >
                {s}×
              </button>
            ))}
          </div>
          <button
            type="button"
            className={cx(btn, names && on)}
            onClick={() => setNames((v) => !v)}
            aria-pressed={names}
          >
            <Tag size={18} />
            <span className="ms-1.5">{labels.names}</span>
          </button>
        </div>
      )}
      {clip.freeze && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={cx(btn, names && on)}
            onClick={() => setNames((v) => !v)}
            aria-pressed={names}
          >
            <Tag size={18} />
            <span className="ms-1.5">{labels.names}</span>
          </button>
        </div>
      )}
      <p className="text-sm text-ink-muted" data-testid="attribution">
        {doc.attribution}
      </p>
    </div>
  );
}
