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
const tracker = new SeqTracker();

function signalGoal(g: GoalPayload, source: string) {
  useLive.setState((s) => ({ goals: { ...s.goals, [g.fixtureId]: Date.now() } }));
  // in-app toast: one per goal across both producers (live room here, notify-worker via the user room) — §8.7 dedupe key
  if (!claimToastKey(goalKey(g.fixtureId, g.homeGoals, g.awayGoals))) return;
  const vars = {
    home: g.homeShort, away: g.awayShort, homeGoals: g.homeGoals, awayGoals: g.awayGoals, minute: g.minute ?? "",
    scorer: g.scorer ?? i18n.t("notify:goal.unknownScorer"), assist: g.assist ? ` (${g.assist})` : "",
  };
  useToasts.getState().push({
    tone: "goal",
    title: i18n.t(source === "replay" ? "notify:goal.titleReplay" : "notify:goal.title", vars),
    body: i18n.t("notify:goal.body", vars),
    href: `/live?fixture=${g.fixtureId}`,
  });
}

async function refetchOne(id: string) {
  try {
    const d = await get<FixtureDetail>(`/fixtures/${id}`);
    tracker.set(id, d.seq);
    useLive.setState((s) => ({ fixtures: { ...s.fixtures, [id]: toSummary(d) }, lastUpdated: Date.now() }));
  } catch {
    /* keep last known state */
  }
}

async function poll() {
  try {
    const list = await get<FixtureSummary[]>("/fixtures/live");
    useLive.setState({ fixtures: fromList(list, tracker), loaded: true, lastUpdated: Date.now(), status: realtime.status === "open" ? "realtime" : "polling" });
  } catch {
    useLive.setState({ loaded: true, status: realtime.status === "open" ? "realtime" : "offline" });
  }
}

export function handleLiveMessage(m: { kind: "snapshot"; data: unknown } | { kind: "event"; envelope: EventEnvelope<unknown> }) {
  if (m.kind === "snapshot") {
    useLive.setState({ fixtures: fromList(m.data as FixtureSummary[], tracker), loaded: true, lastUpdated: Date.now(), status: "realtime" });
    return;
  }
  const r = applyEnvelope(useLive.getState().fixtures, m.envelope, tracker);
  if (r.changed) useLive.setState({ fixtures: r.fixtures, lastUpdated: Date.now() });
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
