import { useCallback, useEffect, useRef, useState } from "react";
import {
  EVENT_TYPES,
  type SimBuildResponse,
  type SimClipResponse,
  type SimClipStatus,
  type SimClipUpdatedPayload,
  type SimMoment,
} from "@pw/contracts";
import { fetchClip, type DecodedClip } from "@pw/ui";
import { get, post } from "../../lib/api.ts";
import { realtime } from "../../lib/ws.ts";

export const POLL_MS = 1500;
export const FIRST_POLL_MS = 500;

export type LoadState =
  | { status: "idle" }
  | { status: "queued" | "processing"; clipId: string }
  | { status: "fetching"; clipId: string }
  | { status: "failed"; clipId?: string; error?: string };

export type OpenReplay = { moment: SimMoment; clip: DecodedClip; loadMs: number };

/**
 * Decoded clips by moment id for the page session. A clip is immutable once ready, and its presigned URL changes on
 * every request (so the HTTP cache never hits): re-opening a moment is served from here without any request
 * (DEMO_SCRIPT "second open < 100 ms").
 */
const decoded = new Map<string, DecodedClip>();

/**
 * Button-triggered clip builds (PLAN §9.3): POST build → progress via WS room `user`
 * (`sim.clip.updated`), with GET /sim/clips/:id polling every 1.5 s as the fallback → player opens.
 */
export function useReplayLoader() {
  const [states, setStates] = useState<Record<string, LoadState>>({});
  const [open, setOpen] = useState<OpenReplay | null>(null);
  const moments = useRef(new Map<string, { moment: SimMoment; startedAt: number }>());
  const statesRef = useRef(states);
  statesRef.current = states;
  const fetching = useRef(new Set<string>());

  const setState = useCallback(
    (momentId: string, s: LoadState) => setStates((prev) => ({ ...prev, [momentId]: s })),
    [],
  );

  const openClip = useCallback(
    async (momentId: string, clipId: string, known?: SimClipResponse) => {
      if (fetching.current.has(clipId)) return;
      fetching.current.add(clipId);
      setState(momentId, { status: "fetching", clipId });
      try {
        const info = known?.url ? known : await get<SimClipResponse>(`/sim/clips/${clipId}`);
        if (info.status !== "ready" || !info.url) {
          setState(momentId, {
            status: info.status === "failed" ? "failed" : (info.status as "queued"),
            clipId,
            ...(info.error ? { error: info.error } : {}),
          });
          return;
        }
        const clip = await fetchClip(info.url);
        decoded.set(momentId, clip);
        const entry = moments.current.get(momentId);
        if (entry)
          setOpen({ moment: entry.moment, clip, loadMs: Math.round(performance.now() - entry.startedAt) });
        setState(momentId, { status: "idle" });
      } catch (e) {
        setState(momentId, { status: "failed", clipId, error: e instanceof Error ? e.message : String(e) });
      } finally {
        fetching.current.delete(clipId);
      }
    },
    [setState],
  );

  const apply = useCallback(
    (momentId: string, clipId: string, status: SimClipStatus, error?: string | null) => {
      const cur = statesRef.current[momentId];
      if (!cur || cur.status === "idle" || cur.status === "fetching") return; // not waiting on this one
      if (status === "ready") void openClip(momentId, clipId);
      else if (status === "failed")
        setState(momentId, { status: "failed", clipId, ...(error ? { error } : {}) });
      else setState(momentId, { status, clipId });
    },
    [openClip, setState],
  );

  const load = useCallback(
    async (moment: SimMoment) => {
      const startedAt = performance.now();
      const cached = decoded.get(moment.id);
      if (cached) {
        setOpen({ moment, clip: cached, loadMs: Math.round(performance.now() - startedAt) });
        return;
      }
      moments.current.set(moment.id, { moment, startedAt });
      setState(moment.id, { status: "queued", clipId: moment.clip?.id ?? "" });
      try {
        const r = await post<SimBuildResponse>(`/sim/moments/${moment.id}/build`);
        if (r.status === "ready") await openClip(moment.id, r.clipId);
        else if (r.status === "failed") setState(moment.id, { status: "failed", clipId: r.clipId });
        else setState(moment.id, { status: r.status, clipId: r.clipId });
      } catch (e) {
        setState(moment.id, { status: "failed", error: e instanceof Error ? e.message : String(e) });
      }
    },
    [openClip, setState],
  );

  // realtime progress (room `user`, requires login; anonymous users rely on polling)
  useEffect(
    () =>
      realtime.subscribe("user", (msg) => {
        if (msg.kind !== "event" || msg.envelope.type !== EVENT_TYPES.simClipUpdated) return;
        const p = msg.envelope.payload as SimClipUpdatedPayload;
        apply(p.momentId, p.clipId, p.status);
      }),
    [apply],
  );

  // polling fallback while anything is queued / processing
  const waiting = Object.entries(states).filter(
    ([, s]) => (s.status === "queued" || s.status === "processing") && s.clipId,
  );
  const waitingKey = waiting.map(([id]) => id).join(",");
  useEffect(() => {
    if (!waitingKey) return;
    const poll = () => {
      for (const [momentId, s] of Object.entries(statesRef.current)) {
        if ((s.status !== "queued" && s.status !== "processing") || !s.clipId) continue;
        const clipId = s.clipId;
        get<SimClipResponse>(`/sim/clips/${clipId}`)
          .then((c) =>
            c.status === "ready"
              ? void openClip(momentId, clipId, c)
              : apply(momentId, clipId, c.status, c.error),
          )
          .catch(() => undefined);
      }
    };
    // one early check (most builds finish in well under a second), then every 1.5 s
    const early = setTimeout(poll, FIRST_POLL_MS);
    const timer = setInterval(poll, POLL_MS);
    return () => {
      clearTimeout(early);
      clearInterval(timer);
    };
  }, [waitingKey, apply, openClip]);

  return { states, load, open, close: () => setOpen(null) };
}
