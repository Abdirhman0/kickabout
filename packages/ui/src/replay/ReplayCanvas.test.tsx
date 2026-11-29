import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ClipDocument } from "@pw/contracts";
import { decodeClip, encodeFrames } from "./decode.ts";
import { ReplayCanvas, type ReplayLabels } from "./ReplayCanvas.tsx";

const labels: ReplayLabels = {
  play: "Play",
  pause: "Pause",
  stepBack: "Back one frame",
  stepForward: "Forward one frame",
  speed: "Speed",
  names: "Names",
  timeline: "Timeline",
  freezeFrame: "Freeze frame (event moment)",
  canvas: "2D replay",
  markers: { shot: "Shot" },
};

function clip(frames: number, freeze = false) {
  const vals: number[] = [];
  for (let f = 0; f < frames; f++) vals.push(f / 10, 0, -10, f / 10);
  const doc: ClipDocument = {
    v: 1,
    fps: 25,
    pitch: { l: 105, w: 68 },
    provider: "test",
    attribution: "Data: Test Open Data",
    teams: { home: { name: "Home FC", color: "#ffffff" }, away: { name: "Away FC", color: "#000000" } },
    entities: [{ k: "ball" }, { k: "p", side: "home", num: 9, name: "Nine" }],
    frames: encodeFrames(vals),
    markers: [{ f: Math.floor(frames / 2), type: "shot", label: "Shot · 9" }],
    freeze,
  };
  return decodeClip(doc);
}

afterEach(cleanup);

describe("ReplayCanvas", () => {
  it("renders attribution, controls and keyboard stepping", () => {
    render(<ReplayCanvas clip={clip(50)} labels={labels} autoPlay={false} />);
    expect(screen.getByTestId("attribution").textContent).toBe("Data: Test Open Data");
    const slider = screen.getByRole("slider", { name: "Timeline" }) as HTMLInputElement;
    expect(slider.max).toBe("49");
    fireEvent.click(screen.getByRole("button", { name: "Forward one frame" }));
    expect(slider.value).toBe("1");
    fireEvent.keyDown(screen.getByRole("group", { name: "2D replay" }), { key: "ArrowRight" });
    expect(slider.value).toBe("2");
    fireEvent.keyDown(screen.getByRole("group", { name: "2D replay" }), { key: "End" });
    expect(slider.value).toBe("49");
    fireEvent.click(screen.getByRole("radio", { name: "2×" }));
    expect(screen.getByRole("radio", { name: "2×" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("button", { name: "Play" })).toBeTruthy();
  });

  it("freeze frames show the label and no timeline", () => {
    render(<ReplayCanvas clip={clip(1, true)} labels={labels} />);
    expect(screen.getByTestId("freeze-label").textContent).toBe("Freeze frame (event moment)");
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.getByTestId("attribution")).toBeTruthy();
  });
});
