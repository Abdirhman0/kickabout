import { useEffect } from "react";
import { create } from "zustand";
import type { EventEnvelope, FixtureDetail, FixtureSummary, GoalPayload } from "@pw/contracts";
import { get } from "../../lib/api.ts";
import i18n from "../../lib/i18n.ts";
import { claimToastKey, useToasts } from "../../lib/stores.ts";
import { realtime, SeqTracker } from "../../lib/ws.ts";
import { applyEnvelope, fromList, goalKey, toSummary, type FixtureMap } from "./liveState.ts";

export type SyncStatus = "connecting" | "realtime" | "polling" | "offline";

type LiveStore = {
  fixtures: FixtureMap;
  loaded: boolean;
  status: SyncStatus;
  lastUpdated: number | null;
  /** fixtureId → time (ms) of the latest goal → glow (globe) + flash (list) */
  goals: Record<string, number>;
};

export const useLive = create<LiveStore>(() => ({
  fixtures: {},
  loaded: false,
  status: "connecting",
  lastUpdated: null,
  goals: {},
}));

export const POLL_MS = 30_000;
/** Deltas are coalesced and committed at most every FLUSH_MS (≈ 13 summaries/s at 60× replay → one render). Goals signal immediately. */
export const FLUSH_MS = 250;
const tracker = new SeqTracker();

let pending: FixtureMap | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
const current = () => pending ?? useLive.getState().fixtures;
function schedule(next: FixtureMap) {
  pending = next;
  flushTimer ??= setTimeout(flush, FLUSH_MS);
}
function flush() {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  if (!pending) return;
  const fixtures = pending;
  pending = null;
  useLive.setState({ fixtures, lastUpdated: Date.now() });
}
function replaceAll(fixtures: FixtureMap, extra: Partial<LiveStore>) {
  pending = null;
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  useLive.setState({ fixtures, loaded: true, lastUpdated: Date.now(), ...extra });
}

function signalGoal(g: GoalPayload, source: string) {
  useLive.setState((s) => ({ goals: { ...s.goals, [g.fixtureId]: Date.now() } }));
  // in-app toast: one per goal across both producers (live room here, notify-worker via the user room) — §8.7 dedupe key
  if (!claimToastKey(goalKey(g.fixtureId, g.homeGoals, g.awayGoals))) return;
  const vars = {
    home: g.homeShort,
    away: g.awayShort,
    homeGoals: g.homeGoals,
    awayGoals: g.awayGoals,
    minute: g.minute ?? "",
    scorer: g.scorer ?? i18n.t("notify:goal.unknownScorer"),
    assist: g.assist ? ` (${g.assist})` : "",
  };
  useToasts.getState().push({
    tone: "goal",
    title: i18n.t(source === "replay" ? "notify:goal.titleReplay" : "notify:goal.title", vars),
    body: i18n.t("notify:goal.body", vars),
    href: `/matches/${g.fixtureId}`,
  });
}

async function refetchOne(id: string) {
  try {
    const d = await get<FixtureDetail>(`/fixtures/${id}`);
    tracker.set(id, d.seq);
    schedule({ ...current(), [id]: toSummary(d) });
  } catch {
    /* keep last known state */
  }
}

async function poll() {
  try {
    // v2 keeps replay rows out of the default list (`replay=1` returns only them); v1 ignores the flag → merged by id
    const [real, replay] = await Promise.all([
      get<FixtureSummary[]>("/fixtures/live"),
      get<FixtureSummary[]>("/fixtures/live?replay=1").catch(() => [] as FixtureSummary[]),
    ]);
    const list = [...new Map([...real, ...replay].map((f) => [f.id, f])).values()];
    replaceAll(fromList(list, tracker), { status: realtime.status === "open" ? "realtime" : "polling" });
  } catch {
    useLive.setState({ loaded: true, status: realtime.status === "open" ? "realtime" : "offline" });
  }
}

export function handleLiveMessage(
  m: { kind: "snapshot"; data: unknown } | { kind: "event"; envelope: EventEnvelope<unknown> },
) {
  if (m.kind === "snapshot") {
    replaceAll(fromList(m.data as FixtureSummary[], tracker), { status: "realtime" });
    return;
  }
  const r = applyEnvelope(current(), m.envelope, tracker);
  if (r.changed) schedule(r.fixtures);
  for (const id of r.gaps) void refetchOne(id);
  for (const g of r.goals) signalGoal(g, m.envelope.source);
}

let refs = 0;
let teardown: (() => void) | null = null;

/** Ref-counted live sync: WS `live` room with SeqTracker; REST polling every 30 s while the socket is closed. */
function start() {
  if (refs++ > 0) return;
  void poll();
  let timer: ReturnType<typeof setInterval> | null = null;
  const onStatus = (st: "open" | "closed") => {
    if (st === "open") {
      if (timer) clearInterval(timer);
      timer = null;
      useLive.setState({ status: "realtime" });
    } else {
      useLive.setState((s) => ({ status: s.status === "offline" ? "offline" : "polling" }));
      if (!timer) timer = setInterval(() => void poll(), POLL_MS);
    }
  };
  const offStatus = realtime.onStatus(onStatus);
  const unsub = realtime.subscribe("live", handleLiveMessage);
  if (realtime.status === "closed") onStatus("closed");
  teardown = () => {
    offStatus();
    unsub();
    if (timer) clearInterval(timer);
  };
}

function stop() {
  if (--refs > 0) return;
  teardown?.();
  teardown = null;
}

export function useLiveSync(): void {
  useEffect(() => {
    start();
    return stop;
  }, []);
}
