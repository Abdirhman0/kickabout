import { expect, test } from "@playwright/test";
import { ACCOUNTS, reseed, userContext } from "./helpers.ts";

/**
 * §17 "owner block creation" (DEMO_SCRIPT step 8): Owner Console → calendar → drag over two free slots → block form
 * (phone booking) → the block appears in the calendar and the slots are no longer bookable for players.
 */
test.describe.configure({ timeout: 120_000 });
test.beforeAll(() => reseed());

type Slot = { startAt: string; status: string };
type Avail = { fields: { field: { id: string; name: string }; days: { slots: Slot[] }[] }[] };

test("owner calendar: drag → create block → shown as block, slot unavailable", async ({ browser }) => {
  const C = await userContext(browser, ACCOUNTS.ownerKw, "en");
  try {
    const pitches = (await (await C.ctx.request.get("/api/owner/pitches")).json()) as { id: string; name: string }[];
    const pitch = pitches.find((p) => p.name === "Night Turf Arena 3")!;
    expect(pitch).toBeTruthy();

    await C.page.goto(`/owner/pitches/${pitch.id}/calendar`);
    const cal = C.page.getByTestId("owner-calendar");
    await expect(cal).toBeVisible({ timeout: 20_000 });
    const fieldName = (await C.page.getByRole("tab", { selected: true }).first().innerText().catch(() => "")).trim();

    // two vertically adjacent free, future cells on the same day (next week if this one is used up)
    const findPair = () =>
      cal.evaluate((root) => {
        const rows = [...root.querySelectorAll("tbody tr")];
        const grid = rows.map((r) => [...r.querySelectorAll("td")].map((td) => td.querySelector<HTMLElement>('[role="gridcell"]')));
        const pairs: [string, string][] = [];
        for (let ri = 0; ri + 1 < grid.length; ri++)
          for (let ci = 0; ci < grid[ri]!.length; ci++) {
            const a = grid[ri]![ci];
            const b = grid[ri + 1]![ci];
            const ok = (c: HTMLElement | null | undefined) => c && c.dataset.kind === "free" && !c.dataset.past;
            if (ok(a) && ok(b)) pairs.push([a!.dataset.start!, b!.dataset.start!]);
          }
        return pairs.at(-1) ?? null; // latest pair: away from the seeded / other tests' slots
      });
    let pair = await findPair();
    if (!pair) {
      await C.page.getByRole("button", { name: "Next week" }).click();
      await expect(cal).toBeVisible();
      pair = await findPair();
    }
    expect(pair, "a free pair of slots").toBeTruthy();
    const [s1, s2] = pair!;
    const cell1 = cal.locator(`[data-start="${s1}"]`);
    const cell2 = cal.locator(`[data-start="${s2}"]`);

    const before = (await (await C.ctx.request.get(`/api/pitches/${pitch.id}/availability?days=14`)).json()) as Avail;
    const statusAt = (a: Avail, start: string) =>
      a.fields.map((f) => ({ field: f.field.name, status: f.days.flatMap((d) => d.slots).find((s) => s.startAt === start)?.status }));

    // drag from the first cell to the one below it
    await cell1.hover();
    await C.page.mouse.down();
    await cell2.hover();
    await C.page.mouse.up();
    const dialog = C.page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("combobox").selectOption("phone_booking");
    await dialog.getByRole("textbox").fill("E2E phone booking");
    await dialog.getByTestId("create-block").click();
    await expect(dialog).toBeHidden();

    await expect(cell1).toHaveAttribute("data-kind", "block", { timeout: 10_000 });
    await expect(cell2).toHaveAttribute("data-kind", "block");

    // players can no longer book it: the field's slots went from free to booked in the public availability
    const after = (await (await C.ctx.request.get(`/api/pitches/${pitch.id}/availability?days=14`)).json()) as Avail;
    for (const s of [s1, s2]) {
      const b = statusAt(before, s);
      const a = statusAt(after, s);
      const changed = a.filter((x, i) => b[i]!.status === "free" && x.status !== "free");
      expect(changed.length, `slot ${s} became unavailable (${JSON.stringify(a)})`).toBe(1);
      if (fieldName) expect(fieldName.startsWith(changed[0]!.field), `${fieldName} vs ${changed[0]!.field}`).toBeTruthy();
    }

    // and the player-facing grid shows it as not bookable
    await C.page.goto(`/play/pitches/${pitch.id}`);
    const tab = fieldName ? C.page.getByRole("tab", { name: fieldName, exact: true }) : null;
    if (tab && (await tab.count())) await tab.first().click();
    const slotBtn = C.page.locator(`[data-testid="slot-grid"] [data-start="${s1}"]`);
    if (await slotBtn.count()) await expect(slotBtn).toBeDisabled();

    expect(C.errors).toEqual([]);
  } finally {
    await C.ctx.close();
  }
});
