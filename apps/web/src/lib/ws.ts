import type { EventEnvelope, ServerMessage } from "@pw/contracts";

type Listener = (msg: { kind: "snapshot"; data: unknown } | { kind: "event"; envelope: EventEnvelope<unknown> }) => void;

const WS_PATH: string = (import.meta.env.VITE_WS_URL as string | undefined) ?? "/ws";

function wsUrl(): string {
  if (/^wss?:\/\//.test(WS_PATH)) return WS_PATH;
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}${WS_PATH}`;
}

/**
 * Realtime client (§3.4, §8.6): one socket, many rooms, ref-counted subscriptions,
 * auto-reconnect with backoff, re-subscribe → server sends snapshots → deltas.
 * Sequence tracking per fixture lives in `SeqTracker` (used by feature stores).
 */
class RealtimeClient {
  private ws: WebSocket | null = null;
  private listeners = new Map<string, Set<Listener>>();
  private attempts = 0;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private statusListeners = new Set<(s: "open" | "closed") => void>();
  status: "open" | "closed" = "closed";

  subscribe(room: string, fn: Listener): () => void {
    let set = this.listeners.get(room);
    if (!set) {
      set = new Set();
      this.listeners.set(room, set);
      this.send({ op: "sub", room });
    }
    set.add(fn);
    this.ensure();
    return () => {
      const s = this.listeners.get(room);
      if (!s) return;
      s.delete(fn);
      if (!s.size) {
        this.listeners.delete(room);
        this.send({ op: "unsub", room });
      }
    };
  }

  onStatus(fn: (s: "open" | "closed") => void): () => void {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  /** Force reconnect (e.g. after login so the socket carries the new session cookie). */
  reconnect(): void {
    this.ws?.close();
  }

  private setStatus(s: "open" | "closed") {
    this.status = s;
    this.statusListeners.forEach((f) => f(s));
  }

  private send(msg: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private ensure() {
    if (this.ws || typeof WebSocket === "undefined") return;
    const ws = new WebSocket(wsUrl());
    this.ws = ws;
    ws.onopen = () => {
      this.attempts = 0;
      this.setStatus("open");
      for (const room of this.listeners.keys()) ws.send(JSON.stringify({ op: "sub", room }));
      this.pingTimer = setInterval(() => this.send({ op: "ping" }), 25_000);
    };
    ws.onmessage = (ev) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(ev.data)) as ServerMessage;
      } catch {
        return;
      }
      if (msg.op === "snapshot") this.listeners.get(msg.room)?.forEach((l) => l({ kind: "snapshot", data: msg.data }));
      else if (msg.op === "event") this.listeners.get(msg.room)?.forEach((l) => l({ kind: "event", envelope: msg.envelope as EventEnvelope<unknown> }));
    };
    ws.onclose = () => {
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.ws = null;
      this.setStatus("closed");
      if (!this.listeners.size) return;
      const delay = Math.min(15_000, 500 * 2 ** this.attempts++) + Math.random() * 300;
      setTimeout(() => this.ensure(), delay);
    };
    ws.onerror = () => ws.close();
  }
}

export const realtime = new RealtimeClient();

/**
 * Apply-if-newer logic (§3.4): returns "apply" when seq === last+1 (or first),
 * "stale" when seq <= last, "gap" when seq > last+1 (caller must refetch the snapshot).
 */
export class SeqTracker {
  private last = new Map<string, number>();
  check(entityId: string, seq: number): "apply" | "stale" | "gap" {
    const last = this.last.get(entityId);
    if (last === undefined) {
      this.last.set(entityId, seq);
      return "apply";
    }
    if (seq <= last) return "stale";
    this.last.set(entityId, seq);
    return seq === last + 1 ? "apply" : "gap";
  }
  set(entityId: string, seq: number) {
    this.last.set(entityId, seq);
  }
  get(entityId: string): number | undefined {
    return this.last.get(entityId);
  }
}
