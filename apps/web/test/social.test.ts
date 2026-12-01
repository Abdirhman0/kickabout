// Follow people + clips (web): FollowButton states and optimistic follow, clip link parsing, social i18n.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { parseClipUrl, type Me } from "@pw/contracts";
import i18n from "../src/lib/i18n.ts";
import { FollowButton } from "../src/features/discover/FollowButton.tsx";
import { sk } from "../src/features/social/api.ts";

const me = { id: "me-1", displayName: "Me", role: "player" } as unknown as Me;

function renderButton(opts: { me: Me | null; following: string[]; userId?: string }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(["me"], opts.me);
  if (opts.me) qc.setQueryData(sk.followingIds, opts.following);
  const r = render(createElement(QueryClientProvider, { client: qc }, createElement(FollowButton, { userId: opts.userId ?? "u-1", displayName: "Badr" })));
  return { ...r, qc };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("FollowButton", () => {
  it("renders nothing on your own profile", () => {
    const { container } = renderButton({ me, following: [], userId: me.id });
    expect(container.innerHTML).toBe("");
  });

  it("shows Follow / Following from the shared id list", () => {
    renderButton({ me, following: ["u-1"] });
    expect(screen.getByTestId("follow-button").dataset.following).toBe("true");
    expect(screen.getByTestId("follow-button").textContent).toBe("Following");
    cleanup();
    renderButton({ me, following: [] });
    expect(screen.getByTestId("follow-button").textContent).toBe("Follow");
  });

  it("follows optimistically and calls the API", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/people/u-1/follow")) return new Response(JSON.stringify({ userId: "u-1", isFollowing: true, followers: 1 }), { status: 200 });
      if (url.endsWith("/people/me/following/ids")) return new Response(JSON.stringify(["u-1"]), { status: 200 });
      return new Response("{}", { status: 200 });
    });
    const { qc } = renderButton({ me, following: [] });
    await act(async () => {
      fireEvent.click(screen.getByTestId("follow-button"));
    });
    expect(qc.getQueryData(sk.followingIds)).toEqual(["u-1"]);
    await waitFor(() => expect(fetchMock.mock.calls.some(([u, init]) => String(u).endsWith("/people/u-1/follow") && (init as RequestInit).method === "POST")).toBe(true));
    expect(screen.getByTestId("follow-button").dataset.following).toBe("true");
  });

  it("offers guests a Follow button (it opens the sign-in prompt)", () => {
    renderButton({ me: null, following: [] });
    expect(screen.getByTestId("follow-button").textContent).toBe("Follow");
    expect(screen.getByTestId("follow-button").dataset.following).toBeUndefined();
  });
});

describe("clip links", () => {
  it("recognises providers and builds embeds", () => {
    expect(parseClipUrl("https://youtu.be/dQw4w9WgXcQ")).toEqual({ provider: "youtube", embedUrl: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" });
    expect(parseClipUrl("https://www.youtube.com/shorts/abcDEF12345")?.embedUrl).toBe("https://www.youtube-nocookie.com/embed/abcDEF12345");
    expect(parseClipUrl("https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=10")?.provider).toBe("youtube");
    expect(parseClipUrl("https://www.tiktok.com/@a/video/7234567890123456789")?.embedUrl).toBe("https://www.tiktok.com/embed/v2/7234567890123456789");
    expect(parseClipUrl("https://www.instagram.com/p/Cxyz/")).toEqual({ provider: "instagram", embedUrl: null });
    expect(parseClipUrl("https://vimeo.com/123")).toEqual({ provider: "other", embedUrl: null });
    expect(parseClipUrl("javascript:alert(1)")).toBeNull();
    expect(parseClipUrl("not a url")).toBeNull();
    expect(parseClipUrl("http://localhost/x")).toBeNull();
  });
});

describe("social i18n", () => {
  it("has Arabic plural forms for counted strings", async () => {
    await i18n.changeLanguage("ar");
    expect(i18n.t("social:counts.followers", { count: 2 })).toBe("متابِعان");
    for (const k of ["counts.followers", "clips.like", "clips.pendingBadge", "clips.add.addedPending"]) {
      for (const f of ["zero", "one", "two", "few", "many", "other"]) expect(i18n.exists(`social:${k}_${f}`, { lng: "ar" })).toBe(true);
    }
    await i18n.changeLanguage("en");
    expect(i18n.t("social:counts.followers", { count: 1 })).toBe("follower");
  });
});
