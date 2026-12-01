// Invite links: short /i/:code links (the API serves a link preview for chat apps, then opens the right page).
import { useEffect } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ShareNetwork } from "@phosphor-icons/react";
import type { InviteDTO, ShareKind, ShareLinkDTO } from "@pw/contracts";
import { Button, ErrorState, toast } from "@pw/ui";
import { get, post } from "../../lib/api.ts";
import { useMe } from "../../lib/auth.ts";

/** The short link for a game/group (created on first use; a member's group link also joins the group). */
export function useShareLink(kind: ShareKind, id: string, enabled = true) {
  const { data: me } = useMe();
  return useQuery({
    queryKey: ["share", kind, id, me?.id ?? "guest"],
    queryFn: () => post<ShareLinkDTO>(`/share/${kind}/${id}`),
    enabled,
    staleTime: Infinity,
    retry: false,
  });
}

/** Native share sheet when the device has one, otherwise copy the link. */
export async function shareOrCopy(url: string, title: string, copied: string): Promise<void> {
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({ title, url });
      return;
    } catch (e) {
      if ((e as { name?: string }).name === "AbortError") return; // the user closed the sheet
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast.success(copied, { testId: "toast" });
  } catch {
    toast(url, { testId: "toast" });
  }
}

export function ShareButton({ kind, id, title, size = "sm" }: { kind: ShareKind; id: string; title: string; size?: "sm" | "md" }) {
  const { t } = useTranslation("play");
  const link = useShareLink(kind, id);
  return (
    <Button
      variant="secondary"
      size={size}
      iconStart={<ShareNetwork size={18} />}
      disabled={!link.data}
      loading={link.isLoading}
      onClick={() => link.data && void shareOrCopy(link.data.url, title, t("v2.share.copied"))}
      data-testid="share-button"
    >
      {t("share.button")}
    </Button>
  );
}

/** /i/$code — the SPA fallback when the link was not answered by the API: resolve the code and go. */
export function InvitePage() {
  const { code } = useParams({ from: "/i/$code" });
  const { t } = useTranslation("play");
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ["invite", code], queryFn: () => get<InviteDTO>(`/invites/${code}`), retry: false });
  useEffect(() => {
    if (q.data) void navigate({ to: q.data.path, replace: true });
  }, [q.data, navigate]);
  if (q.isError)
    return (
      <div className="mx-auto max-w-[560px] px-4 pt-10">
        <ErrorState text={t("share.goneText")} retryLabel={t("share.home")} onRetry={() => void navigate({ to: "/play" })} />
      </div>
    );
  return <div className="p-6" aria-busy="true" />;
}
