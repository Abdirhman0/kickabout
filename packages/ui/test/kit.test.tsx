import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { contrastRatio } from "@pw/design-tokens/contrast";
import { Button, IconButton } from "../src/button.tsx";
import { Combobox, Field, Input, Toggle } from "../src/field.tsx";
import { SegmentedControl } from "../src/segmented.tsx";
import { AvatarStack, KIT_COLOURS, TeamCrest } from "../src/crest.tsx";
import { MatchRow, ProgressMeter, Stepper } from "../src/sport.tsx";
import { EmptyState, Chip } from "../src/primitives.tsx";
import { Calendar, timeSlots } from "../src/date.tsx";
import { initials, weekStartFor } from "../src/util.ts";
import { LanguageSwitcher } from "../src/switchers.tsx";

afterEach(cleanup);

describe("Button", () => {
  it("loading → busy, disabled, swallows clicks, keeps label", () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    );
    const b = screen.getByRole("button", { name: "Save" });
    expect(b.getAttribute("aria-busy")).toBe("true");
    expect((b as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
  });
  it("IconButton is always named", () => {
    render(<IconButton label="Close" icon={<span>x</span>} />);
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
  });
});

describe("Field", () => {
  it("links label, hint and error to the control", () => {
    render(
      <Field label="Email" hint="We never share it" error="Enter an email">
        <Input />
      </Field>,
    );
    const input = screen.getByLabelText("Email");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const describedBy = input.getAttribute("aria-describedby")!;
    expect(document.getElementById(describedBy)?.textContent).toBe("Enter an email");
  });
  it("Toggle is a switch reflecting state", () => {
    function T() {
      const [on, set] = useState(false);
      return <Toggle checked={on} onChange={set} label="Goals" />;
    }
    render(<T />);
    const sw = screen.getByRole("switch", { name: "Goals" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(sw);
    expect(sw.getAttribute("aria-checked")).toBe("true");
  });
});

describe("Combobox", () => {
  const opts = [
    { value: "kw", label: "Kuwait City" },
    { value: "sa", label: "Salmiya" },
    { value: "ha", label: "Hawalli" },
  ];
  it("filters as you type and picks with the keyboard", () => {
    const onChange = vi.fn();
    render(
      <Field label="Area">
        <Combobox options={opts} value={null} onChange={onChange} emptyText="No match" />
      </Field>,
    );
    const input = screen.getByRole("combobox", { name: "Area" });
    fireEvent.change(input, { target: { value: "sal" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Salmiya"]);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("sa", opts[1]);
  });
  it("shows the empty text", () => {
    render(<Combobox options={opts} value={null} onChange={() => {}} emptyText="No match" />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "zzz" } });
    expect(screen.getByText("No match")).toBeTruthy();
  });
});

describe("SegmentedControl", () => {
  function S({ dir = "ltr" }: { dir?: "ltr" | "rtl" }) {
    const [v, set] = useState<"a" | "b" | "c">("a");
    return (
      <div dir={dir}>
        <SegmentedControl label="View" value={v} onChange={set} options={[{ value: "a", label: "List" }, { value: "b", label: "Time" }, { value: "c", label: "Globe" }]} />
      </div>
    );
  }
  it("is a radiogroup with roving focus; arrows move selection", () => {
    render(<S />);
    const radios = screen.getAllByRole("radio");
    expect(radios.map((r) => r.getAttribute("tabindex"))).toEqual(["0", "-1", "-1"]);
    fireEvent.keyDown(radios[0]!, { key: "ArrowRight" });
    expect(screen.getByRole("radio", { name: "Time" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.keyDown(radios[0]!, { key: "End" });
    expect(screen.getByRole("radio", { name: "Globe" }).getAttribute("aria-checked")).toBe("true");
  });
  it("mirrors arrow keys in RTL", () => {
    render(<S dir="rtl" />);
    fireEvent.keyDown(screen.getAllByRole("radio")[0]!, { key: "ArrowLeft" });
    expect(screen.getByRole("radio", { name: "Time" }).getAttribute("aria-checked")).toBe("true");
  });
});

describe("Avatars & crests", () => {
  it("initials handle Latin and Arabic names", () => {
    expect(initials("ada lovelace")).toBe("AL");
    expect(initials("سالم العلي")).toBe("سا".slice(0, 1) + "ا");
    expect(initials("  ")).toBe("?");
  });
  it("AvatarStack shows +N beyond max and labels the group", () => {
    render(<AvatarStack label="6 players" max={4} people={["A B", "C D", "E F", "G H", "I J", "K L"].map((name) => ({ name }))} />);
    expect(screen.getByRole("group", { name: "6 players" })).toBeTruthy();
    expect(screen.getByTestId("avatar-extra").textContent).toBe("+2");
  });
  it("TeamCrest falls back to a generated crest when the logo fails", () => {
    render(<TeamCrest name="Salmiya Sunsets" shortName="SAL" logoUrl="/broken.png" />);
    const img = document.querySelector("img")!;
    fireEvent.error(img);
    expect(screen.getByRole("img", { name: "SAL" })).toBeTruthy();
  });
  it("kit colour pairs are readable (≥ 4.5:1)", () => {
    for (const [bg, fg] of KIT_COLOURS) expect(contrastRatio(bg, fg)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("Sport", () => {
  it("ProgressMeter exposes a meter with value text", () => {
    render(<ProgressMeter value={8} max={10} unit="in" label="8 of 10 players in" />);
    const m = screen.getByRole("meter", { name: "8 of 10 players in" });
    expect(m.getAttribute("aria-valuenow")).toBe("8");
    expect(m.getAttribute("aria-valuemax")).toBe("10");
    expect(m.textContent).toContain("8");
  });
  it("ProgressMeter clamps overflow", () => {
    render(<ProgressMeter value={14} max={10} unit="in" label="full" />);
    expect(screen.getByRole("meter").getAttribute("aria-valuenow")).toBe("10");
  });
  it("Stepper marks the current step", () => {
    render(<Stepper label="Create game" steps={["When", "Where", "Who"]} current={1} />);
    expect(screen.getByText("Where").closest("li")?.getAttribute("aria-current")).toBe("step");
    expect(screen.getByText("When").closest("li")?.getAttribute("aria-current")).toBeNull();
  });
  it("MatchRow shows kick-off before the game and the score when live", () => {
    const base = { home: { name: "Arsenal", shortName: "ARS" }, away: { name: "Chelsea", shortName: "CHE" } };
    const { rerender } = render(<MatchRow {...base} homeGoals={null} awayGoals={null} state="scheduled" status="Today" kickoff="20:00" />);
    expect(screen.getByText("20:00")).toBeTruthy();
    rerender(<MatchRow {...base} homeGoals={2} awayGoals={1} state="live" status="67'" />);
    expect(screen.getByTestId("match-row").getAttribute("data-state")).toBe("live");
    expect(screen.getByText("67'")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
  });
});

describe("Primitives", () => {
  it("EmptyState renders one sentence and one action", () => {
    render(<EmptyState title="No games yet" text="Create the first one." action={<button>Create game</button>} />);
    expect(screen.getByRole("status").textContent).toContain("Create the first one.");
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });
  it("Chip toggles expose aria-pressed", () => {
    render(<Chip selected onClick={() => {}}>Free spots</Chip>);
    expect(screen.getByRole("button", { name: "Free spots" }).getAttribute("aria-pressed")).toBe("true");
  });
  it("LanguageSwitcher list is a radiogroup", () => {
    const onChange = vi.fn();
    render(<LanguageSwitcher variant="list" label="Language" value="en" onChange={onChange} options={[{ code: "en", label: "English" }, { code: "ar", label: "العربية" }]} />);
    fireEvent.click(screen.getByRole("radio", { name: "العربية" }));
    expect(onChange).toHaveBeenCalledWith("ar");
  });
});

describe("Dates", () => {
  it("week starts Saturday in Arabic, Monday in Turkish/British English, Sunday in US English", () => {
    expect(weekStartFor("ar")).toBe(6);
    expect(weekStartFor("ar-KW")).toBe(6);
    expect(weekStartFor("tr")).toBe(1);
    expect(weekStartFor("en")).toBe(1);
    expect(weekStartFor("en-US")).toBe(0);
  });
  it("Calendar renders Saturday as the first column for ar", async () => {
    await act(async () => {
      render(<Calendar value={new Date(2026, 11, 5)} onChange={() => {}} locale="ar" />);
    });
    const heads = document.querySelectorAll("th[aria-label], th");
    const first = heads[0]?.getAttribute("aria-label") ?? heads[0]?.textContent ?? "";
    expect(first).toMatch(/السبت|س/);
  });
  it("Calendar renders Monday first for en", async () => {
    await act(async () => {
      render(<Calendar value={new Date(2026, 11, 5)} onChange={() => {}} locale="en" />);
    });
    const th = document.querySelectorAll("th")[0]!;
    expect(th.getAttribute("aria-label") ?? th.textContent).toMatch(/Mo/);
  });
  it("timeSlots builds 24 h Latin slots", () => {
    expect(timeSlots(30, "18:00", "19:30")).toEqual(["18:00", "18:30", "19:00", "19:30"]);
  });
});
