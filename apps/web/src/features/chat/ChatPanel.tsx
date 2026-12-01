// Game / group chat: text only, newest at the bottom. Polls every 5 s while open and refreshes at once on the
// realtime "chat.message" event. Authors and organizers/coaches/admins delete; anyone else can report a message.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { CaretDown, CaretUp, ChatsCircle, DotsThreeVertical, Flag, PaperPlaneRight, Trash } from "@phosphor-icons/react";
import { CHAT_MAX_LENGTH, type ChatMessageDTO, type ChatPage, type ChatRoomKind } from "@pw/contracts";
import { EVENT_TYPES } from "@pw/contracts/consts";
import { Avatar, Button, Card, cx, Dialog, ErrorState, Field, Menu, MenuContent, MenuItem, MenuTrigger, Skeleton, Textarea, toast } from "@pw/ui";
import { ApiError, del, get, post, qs } from "../../lib/api.ts";
import { relTime } from "../../lib/time.ts";

export const chatKey = (kind: ChatRoomKind, id: string) => ["chat", kind, id] as const;
const base = (kind: ChatRoomKind, id: string) => `/chats/${kind}/${id}/messages`;

function useChat(kind: ChatRoomKind, id: string, open: boolean) {
  return useInfiniteQuery({
    queryKey: chatKey(kind, id),
    queryFn: ({ pageParam }) => get<ChatPage>(`${base(kind, id)}${qs({ limit: 50, before: pageParam ?? undefined })}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.olderBefore,
    enabled: open,
    refetchInterval: open ? 5_000 : false,
    refetchIntervalInBackground: false,
  });
}

function useChatLive(kind: ChatRoomKind, id: string, open: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!open) return;
    let off: (() => void) | undefined;
    let dead = false;
    void import("../../lib/ws.ts").then(({ realtime }) => {
      if (dead) return;
      off = realtime.subscribe("user", (m) => {
        if (m.kind !== "event" || m.envelope.type !== EVENT_TYPES.chatMessage) return;
        const p = m.envelope.payload as { kind?: string; id?: string };
        if (p.kind === kind && p.id === id) void qc.invalidateQueries({ queryKey: chatKey(kind, id) });
      });
    });
    return () => {
      dead = true;
      off?.();
    };
  }, [kind, id, open, qc]);
}

function MessageRow({ m, kind, id, onReport }: { m: ChatMessageDTO; kind: ChatRoomKind; id: string; onReport: (m: ChatMessageDTO) => void }) {
  const { t } = useTranslation("social");
  const qc = useQueryClient();
  const remove = useMutation({
    mutationFn: () => del(`${base(kind, id)}/${m.id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: chatKey(kind, id) }),
    onError: () => toast.error(t("chat.error"), { testId: "toast" }),
  });
  const name = m.author?.displayName ?? t("chat.someone");
  return (
    <li className={cx("flex gap-2.5", m.mine && "flex-row-reverse")} data-testid="chat-message" data-mine={m.mine || undefined}>
      <Avatar name={name} size={32} />
      <div className={cx("flex min-w-0 max-w-[80%] flex-col gap-0.5", m.mine && "items-end")}>
        <p className="flex items-center gap-2 text-xs text-ink-muted">
          {m.author ? (
            <Link to="/play/players/$id" params={{ id: m.author.userId }} className="font-medium text-ink hover:underline">
              {name}
            </Link>
          ) : (
            <span className="font-medium">{name}</span>
          )}
          <time dateTime={m.createdAt}>{relTime(m.createdAt)}</time>
        </p>
        <div className="flex items-start gap-1">
          <p
            dir="auto"
            className={cx(
              "whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-base",
              m.deleted ? "border border-dashed border-line italic text-ink-muted" : m.mine ? "bg-brand text-brand-ink" : "bg-surface-2 text-ink",
            )}
          >
            {m.deleted ? t("chat.deleted") : m.body}
          </p>
          {!m.deleted && (m.canDelete || !m.mine) && (
            <Menu>
              <MenuTrigger aria-label={t("chat.messageMenu")} className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-surface-2" data-testid="chat-message-menu">
                <DotsThreeVertical size={18} aria-hidden />
              </MenuTrigger>
              <MenuContent>
                {m.canDelete && (
                  <MenuItem icon={<Trash size={18} />} tone="danger" onSelect={() => remove.mutate()} data-testid="chat-delete">
                    {t("chat.delete")}
                  </MenuItem>
                )}
                {!m.mine && (
                  <MenuItem icon={<Flag size={18} />} onSelect={() => onReport(m)} data-testid="chat-report">
                    {t("chat.report")}
                  </MenuItem>
                )}
              </MenuContent>
            </Menu>
          )}
        </div>
      </div>
    </li>
  );
}

function ChatBody({ kind, id }: { kind: ChatRoomKind; id: string }) {
  const { t } = useTranslation(["social", "common"]);
  const qc = useQueryClient();
  const q = useChat(kind, id, true);
  useChatLive(kind, id, true);
  const [text, setText] = useState("");
  const [reporting, setReporting] = useState<ChatMessageDTO | null>(null);
  const [reason, setReason] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const send = useMutation({
    mutationFn: (body: string) => post<ChatMessageDTO>(base(kind, id), { body }),
    onSuccess: () => {
      setText("");
      void qc.invalidateQueries({ queryKey: chatKey(kind, id) });
    },
    onError: (e) => toast.error(e instanceof ApiError && e.code === "RATE_LIMITED" ? t("social:chat.tooFast") : t("social:chat.error"), { testId: "toast" }),
  });
  const report = useMutation({
    mutationFn: () => post("/reports", { targetType: "message", targetId: reporting!.id, reason: reason.trim() }),
    onSuccess: () => {
      setReporting(null);
      setReason("");
      toast.success(t("social:chat.reported"), { testId: "toast" });
    },
    onError: () => toast.error(t("social:chat.error"), { testId: "toast" }),
  });
  const pages = q.data?.pages ?? [];
  const items = [...pages].reverse().flatMap((p) => p.items);
  const latest = pages[0];
  const lastId = items[items.length - 1]?.id;
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [lastId]);
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const body = text.trim();
    if (body && !send.isPending) send.mutate(body);
  };

  if (q.isLoading)
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-12 w-3/4" />
        ))}
      </div>
    );
  if (q.isError) return <ErrorState text={t("social:chat.loadError")} retryLabel={t("social:chat.retry")} onRetry={() => void q.refetch()} />;
  return (
    <div className="flex flex-col gap-3">
      {q.hasNextPage && (
        <Button variant="ghost" size="sm" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
          {t("social:chat.older")}
        </Button>
      )}
      <div className="max-h-[420px] overflow-y-auto pe-1" aria-live="polite" aria-relevant="additions">
        {items.length === 0 ? (
          <p className="py-6 text-center text-base text-ink-muted">{t("social:chat.empty")}</p>
        ) : (
          <ul className="flex flex-col gap-3" data-testid="chat-messages">
            {items.map((m) => (
              <MessageRow key={m.id} m={m} kind={kind} id={id} onReport={setReporting} />
            ))}
          </ul>
        )}
        <div ref={endRef} />
      </div>
      {latest?.canPost && (
        <form onSubmit={submit} className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <label htmlFor={`chat-${id}`} className="sr-only">
              {t("social:chat.placeholder")}
            </label>
            <Textarea
              id={`chat-${id}`}
              rows={2}
              dir="auto"
              value={text}
              maxLength={CHAT_MAX_LENGTH}
              placeholder={t("social:chat.placeholder")}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
              data-testid="chat-input"
            />
            {text.length > CHAT_MAX_LENGTH - 100 && (
              <p className="mt-1 text-xs text-ink-muted" dir="ltr">
                {text.length}/{CHAT_MAX_LENGTH}
              </p>
            )}
          </div>
          <Button type="submit" variant="brand" loading={send.isPending} disabled={!text.trim()} iconStart={<PaperPlaneRight size={18} className="rtl:-scale-x-100" />} data-testid="chat-send">
            {t("social:chat.send")}
          </Button>
        </form>
      )}
      <Dialog
        open={!!reporting}
        onOpenChange={(o) => !o && setReporting(null)}
        size="sm"
        title={t("social:chat.reportTitle")}
        description={t("social:chat.reportText")}
        closeLabel={t("common:actions.close")}
        footer={
          <Button variant="danger" loading={report.isPending} disabled={reason.trim().length < 3} onClick={() => report.mutate()} data-testid="chat-report-send">
            {t("social:chat.report")}
          </Button>
        }
      >
        <Field label={t("social:chat.reason")}>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        </Field>
      </Dialog>
    </div>
  );
}

/** Collapsible chat card; nothing is fetched (or polled) until it is opened. */
export function ChatPanel({ kind, id, defaultOpen = false }: { kind: ChatRoomKind; id: string; defaultOpen?: boolean }) {
  const { t } = useTranslation("social");
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Card className="p-4" data-testid="chat-panel">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex min-h-11 w-full items-center gap-2 text-start"
        data-testid="chat-toggle"
      >
        <ChatsCircle size={22} aria-hidden className="text-brand" />
        <span className="flex-1 text-lg font-semibold text-ink">{t(kind === "game" ? "chat.gameTitle" : "chat.groupTitle")}</span>
        {open ? <CaretUp size={18} aria-hidden /> : <CaretDown size={18} aria-hidden />}
      </button>
      {open && (
        <div className="mt-3">
          <ChatBody kind={kind} id={id} />
        </div>
      )}
    </Card>
  );
}
