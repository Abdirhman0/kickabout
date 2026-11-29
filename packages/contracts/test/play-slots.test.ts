import { describe, expect, it } from "vitest";
import {
  addDays, areaPoint, availabilityLocked, candidateBusinessDays, challengeExpiresAt, computeFieldDaySlots, discounted, formatMoney,
  localDateOf, localTimeOf, parseTime, playersPerSide, reservationExpiresAt, roundDistanceKm, tzOffsetMinutes, weekdayOf,
  zonedWallToUtc, type ScheduleRule,
} from "../src/index.ts";

const everyDay = (open: string, close: string, priceMinor: number, extra: Partial<ScheduleRule> = {}): ScheduleRule[] =>
  [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, openTime: open, closeTime: close, slotMinutes: 60, priceMinor, peak: false, ...extra }));
const LONG_AGO = new Date("2000-01-01T00:00:00Z");
const iso = (d: Date) => d.toISOString();

describe("time-zone helpers", () => {
  it("knows fixed and DST offsets", () => {
    expect(tzOffsetMinutes(Date.parse("2026-07-01T12:00:00Z"), "Asia/Kuwait")).toBe(180);
    expect(tzOffsetMinutes(Date.parse("2026-01-01T12:00:00Z"), "Asia/Kuwait")).toBe(180);
    expect(tzOffsetMinutes(Date.parse("2026-07-01T12:00:00Z"), "Europe/Istanbul")).toBe(180);
    expect(tzOffsetMinutes(Date.parse("2026-01-01T12:00:00Z"), "Europe/Istanbul")).toBe(180);
    expect(tzOffsetMinutes(Date.parse("2026-07-01T12:00:00Z"), "Europe/London")).toBe(60);
    expect(tzOffsetMinutes(Date.parse("2026-01-01T12:00:00Z"), "Europe/London")).toBe(0);
  });
  it("converts wall clock to UTC, incl. past midnight", () => {
    expect(iso(new Date(zonedWallToUtc("2026-12-05", parseTime("16:00"), "Asia/Kuwait")!))).toBe("2026-12-05T13:00:00.000Z");
    expect(iso(new Date(zonedWallToUtc("2026-12-05", parseTime("01:00") + 1440, "Asia/Kuwait")!))).toBe("2026-12-05T22:00:00.000Z");
    expect(iso(new Date(zonedWallToUtc("2026-07-01", parseTime("18:00"), "Europe/London")!))).toBe("2026-07-01T17:00:00.000Z");
  });
  it("returns null in a DST gap and the earlier instant when ambiguous", () => {
    // Europe/London 2026-03-29 01:00 GMT → 02:00 BST
    expect(zonedWallToUtc("2026-03-29", parseTime("01:30"), "Europe/London")).toBeNull();
    // 2026-10-25 01:30 happens twice (BST then GMT) → earlier = 00:30Z
    expect(iso(new Date(zonedWallToUtc("2026-10-25", parseTime("01:30"), "Europe/London")!))).toBe("2026-10-25T00:30:00.000Z");
  });
  it("date arithmetic and weekday", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(weekdayOf("2026-11-27")).toBe(5); // Friday
    expect(weekdayOf("2026-11-28")).toBe(6); // Saturday
    expect(localDateOf(Date.parse("2026-11-27T22:30:00Z"), "Asia/Kuwait")).toBe("2026-11-28");
    expect(localTimeOf(Date.parse("2026-11-27T22:30:00Z"), "Asia/Kuwait")).toBe("01:30");
    expect(candidateBusinessDays(new Date("2026-11-27T22:30:00Z"), "Asia/Kuwait")).toEqual(["2026-11-27", "2026-11-28"]);
    expect(parseTime("24:00")).toBe(1440);
  });
});

describe("free-slot algorithm (§8.5)", () => {
  it("generates Kuwait evening slots that close after midnight (16:00–02:00 → 10 slots)", () => {
    const slots = computeFieldDaySlots({ date: "2026-12-03", timezone: "Asia/Kuwait", currency: "KWD", rules: everyDay("16:00", "02:00", 12500), now: LONG_AGO });
    expect(slots).toHaveLength(10);
    expect(slots[0]!.localTime).toBe("16:00");
    expect(iso(slots[0]!.startAt)).toBe("2026-12-03T13:00:00.000Z");
    expect(slots.at(-1)!.localTime).toBe("01:00");
    expect(iso(slots.at(-1)!.endAt)).toBe("2026-12-03T23:00:00.000Z");
    expect(slots.every((s) => s.status === "free" && s.currency === "KWD" && s.priceMinor === 12500 && s.localDate === "2026-12-03")).toBe(true);
  });

  it("uses the weekday's rules — Kuwait Fri–Sat weekend priced as peak", () => {
    const rules: ScheduleRule[] = [
      ...[0, 1, 2, 3, 4].map((weekday) => ({ weekday, openTime: "16:00", closeTime: "02:00", slotMinutes: 60, priceMinor: 12000, peak: false })),
      ...[5, 6].map((weekday) => ({ weekday, openTime: "14:00", closeTime: "02:00", slotMinutes: 60, priceMinor: 18500, peak: true })),
    ];
    const thu = computeFieldDaySlots({ date: "2026-11-26", timezone: "Asia/Kuwait", currency: "KWD", rules, now: LONG_AGO });
    const fri = computeFieldDaySlots({ date: "2026-11-27", timezone: "Asia/Kuwait", currency: "KWD", rules, now: LONG_AGO });
    const sat = computeFieldDaySlots({ date: "2026-11-28", timezone: "Asia/Kuwait", currency: "KWD", rules, now: LONG_AGO });
    const sun = computeFieldDaySlots({ date: "2026-11-29", timezone: "Asia/Kuwait", currency: "KWD", rules, now: LONG_AGO });
    expect(thu).toHaveLength(10);
    expect(thu.every((s) => !s.peak && s.priceMinor === 12000)).toBe(true);
    expect(fri).toHaveLength(12);
    expect(fri.every((s) => s.peak && s.priceMinor === 18500 && s.weekday === 5)).toBe(true);
    expect(sat).toHaveLength(12);
    expect(sat[0]!.weekday).toBe(6);
    expect(sun[0]!.peak).toBe(false);
    expect(formatMoney(fri[0]!.priceMinor, "KWD", "en")).toMatch(/18\.500/);
  });

  it("mixes peak and off-peak rules on the same day", () => {
    const rules: ScheduleRule[] = [
      { weekday: 2, openTime: "09:00", closeTime: "18:00", slotMinutes: 60, priceMinor: 6000, peak: false },
      { weekday: 2, openTime: "18:00", closeTime: "24:00", slotMinutes: 60, priceMinor: 8500, peak: true },
    ];
    const s = computeFieldDaySlots({ date: "2026-12-01", timezone: "Europe/London", currency: "GBP", rules, now: LONG_AGO });
    expect(s).toHaveLength(15);
    expect(s.find((x) => x.localTime === "17:00")!.peak).toBe(false);
    expect(s.find((x) => x.localTime === "18:00")!.priceMinor).toBe(8500);
    expect(s.at(-1)!.localTime).toBe("23:00");
  });

  it("90-minute slots never exceed close", () => {
    const s = computeFieldDaySlots({ date: "2026-12-01", timezone: "Europe/Istanbul", currency: "TRY", rules: everyDay("09:00", "24:00", 180000, { slotMinutes: 90 }), now: LONG_AGO });
    expect(s).toHaveLength(10); // 15 h / 1.5 h
    expect(s.at(-1)!.localTime).toBe("22:30");
    expect(iso(s[0]!.startAt)).toBe("2026-12-01T06:00:00.000Z"); // Istanbul = UTC+3 all year
  });

  it("handles the London spring-forward night (no 01:00 slot, real 60-minute slots)", () => {
    // Saturday 2026-03-28 22:00 → 04:00; clocks jump 01:00 GMT → 02:00 BST on the 29th.
    const s = computeFieldDaySlots({ date: "2026-03-28", timezone: "Europe/London", currency: "GBP", rules: everyDay("22:00", "04:00", 7000), now: LONG_AGO });
    expect(s.map((x) => x.localTime)).toEqual(["22:00", "23:00", "00:00", "02:00", "03:00"]);
    expect(s.map((x) => iso(x.startAt))).toEqual([
      "2026-03-28T22:00:00.000Z", "2026-03-28T23:00:00.000Z", "2026-03-29T00:00:00.000Z", "2026-03-29T01:00:00.000Z", "2026-03-29T02:00:00.000Z",
    ]);
    for (const x of s) expect(x.endAt.getTime() - x.startAt.getTime()).toBe(3600e3);
  });

  it("handles the London fall-back night (ambiguous 01:00 → earlier instant, no overlaps)", () => {
    const s = computeFieldDaySlots({ date: "2026-10-24", timezone: "Europe/London", currency: "GBP", rules: everyDay("22:00", "03:00", 7000), now: LONG_AGO });
    expect(s.map((x) => x.localTime)).toEqual(["22:00", "23:00", "00:00", "01:00", "02:00"]);
    for (let i = 1; i < s.length; i++) expect(s[i]!.startAt.getTime()).toBeGreaterThanOrEqual(s[i - 1]!.endAt.getTime());
    expect(iso(s[3]!.startAt)).toBe("2026-10-25T00:00:00.000Z"); // 01:00 BST
    expect(iso(s[4]!.startAt)).toBe("2026-10-25T02:00:00.000Z"); // 02:00 GMT
  });

  it("summer vs winter London slots shift in UTC; Istanbul and Kuwait do not", () => {
    const w = computeFieldDaySlots({ date: "2026-01-15", timezone: "Europe/London", currency: "GBP", rules: everyDay("09:00", "10:00", 1), now: LONG_AGO });
    const su = computeFieldDaySlots({ date: "2026-07-15", timezone: "Europe/London", currency: "GBP", rules: everyDay("09:00", "10:00", 1), now: LONG_AGO });
    expect(iso(w[0]!.startAt)).toBe("2026-01-15T09:00:00.000Z");
    expect(iso(su[0]!.startAt)).toBe("2026-07-15T08:00:00.000Z");
    for (const tz of ["Europe/Istanbul", "Asia/Kuwait"]) {
      const a = computeFieldDaySlots({ date: "2026-01-15", timezone: tz, currency: "TRY", rules: everyDay("09:00", "10:00", 1), now: LONG_AGO });
      const b = computeFieldDaySlots({ date: "2026-07-15", timezone: tz, currency: "TRY", rules: everyDay("09:00", "10:00", 1), now: LONG_AGO });
      expect(iso(a[0]!.startAt).slice(11)).toBe(iso(b[0]!.startAt).slice(11));
    }
  });

  it("subtracts blocks, reservations and recurring; labels free | pending | booked", () => {
    const date = "2026-12-01"; // Tuesday
    const at = (h: number) => new Date(zonedWallToUtc(date, h * 60, "Asia/Kuwait")!);
    const s = computeFieldDaySlots({
      date,
      timezone: "Asia/Kuwait",
      currency: "KWD",
      rules: everyDay("16:00", "02:00", 12000),
      blocks: [{ id: "b1", startAt: at(16), endAt: at(17) }],
      reservations: [
        { id: "r1", startAt: at(18), endAt: at(19), status: "requested" },
        { id: "r2", startAt: at(19), endAt: at(20), status: "confirmed" },
        { id: "r3", startAt: at(20), endAt: at(21), status: "declined" },
        { id: "r4", startAt: at(22), endAt: at(23), status: "expired" },
      ],
      recurring: [{ id: "rc1", weekday: 2, startTime: "21:00", durationMin: 90, fromDate: "2026-01-01", toDate: null, status: "active" }],
      now: LONG_AGO,
    });
    const by = (t: string) => s.find((x) => x.localTime === t)!;
    expect(by("16:00")).toMatchObject({ status: "booked", cause: "block", refId: "b1" });
    expect(by("17:00")).toMatchObject({ status: "free", cause: null });
    expect(by("18:00")).toMatchObject({ status: "pending", cause: "requested", refId: "r1" });
    expect(by("19:00")).toMatchObject({ status: "booked", cause: "confirmed", refId: "r2" });
    expect(by("20:00").status).toBe("free"); // declined frees the slot
    expect(by("21:00")).toMatchObject({ status: "booked", cause: "recurring", refId: "rc1" });
    expect(by("22:00")).toMatchObject({ status: "booked", cause: "recurring" }); // 90-min recurring overlaps 22:00
    expect(by("23:00").status).toBe("free");
  });

  it("ignores paused/ended recurring and respects from/to dates", () => {
    const base = { weekday: 2, startTime: "17:00", durationMin: 60 };
    const run = (rec: Parameters<typeof computeFieldDaySlots>[0]["recurring"]) =>
      computeFieldDaySlots({ date: "2026-12-01", timezone: "Asia/Kuwait", currency: "KWD", rules: everyDay("16:00", "19:00", 1), recurring: rec, now: LONG_AGO }).find((x) => x.localTime === "17:00")!.status;
    expect(run([{ ...base, fromDate: "2026-01-01", toDate: null, status: "paused" }])).toBe("free");
    expect(run([{ ...base, fromDate: "2026-12-02", toDate: null, status: "active" }])).toBe("free");
    expect(run([{ ...base, fromDate: "2026-01-01", toDate: "2026-11-30", status: "active" }])).toBe("free");
    expect(run([{ ...base, fromDate: "2026-01-01", toDate: "2026-12-01", status: "active" }])).toBe("booked");
  });

  it("recurring bookings after midnight hit the previous business day's late slots", () => {
    // Wednesday 00:30 recurring (weekday 3) must block Tuesday's business-day 00:00 slot.
    const s = computeFieldDaySlots({
      date: "2026-12-01",
      timezone: "Asia/Kuwait",
      currency: "KWD",
      rules: everyDay("16:00", "02:00", 1),
      recurring: [{ weekday: 3, startTime: "00:30", durationMin: 60, fromDate: "2026-01-01", toDate: null, status: "active" }],
      now: LONG_AGO,
    });
    expect(s.find((x) => x.localTime === "00:00")!.status).toBe("booked");
    expect(s.find((x) => x.localTime === "01:00")!.status).toBe("booked");
    expect(s.find((x) => x.localTime === "23:00")!.status).toBe("free");
  });

  it("drops past slots unless includePast", () => {
    const now = new Date(zonedWallToUtc("2026-12-01", parseTime("18:30"), "Asia/Kuwait")!);
    const pub = computeFieldDaySlots({ date: "2026-12-01", timezone: "Asia/Kuwait", currency: "KWD", rules: everyDay("16:00", "02:00", 1), now });
    expect(pub[0]!.localTime).toBe("19:00");
    expect(pub).toHaveLength(7);
    const owner = computeFieldDaySlots({ date: "2026-12-01", timezone: "Asia/Kuwait", currency: "KWD", rules: everyDay("16:00", "02:00", 1), now, includePast: true });
    expect(owner).toHaveLength(10);
  });

  it("applies the best overlapping deal discount", () => {
    const date = "2026-12-01";
    const at = (h: number) => new Date(zonedWallToUtc(date, h * 60, "Asia/Kuwait")!);
    const s = computeFieldDaySlots({
      date,
      timezone: "Asia/Kuwait",
      currency: "KWD",
      rules: everyDay("16:00", "20:00", 12500),
      deals: [
        { startAt: at(16), endAt: at(18), discountPct: 20 },
        { startAt: at(17), endAt: at(18), discountPct: 30 },
      ],
      now: LONG_AGO,
    });
    expect(s.map((x) => [x.localTime, x.dealPct, x.priceMinor])).toEqual([
      ["16:00", 20, 10000],
      ["17:00", 30, 8750],
      ["18:00", null, 12500],
      ["19:00", null, 12500],
    ]);
    expect(s[0]!.basePriceMinor).toBe(12500);
    expect(discounted(999, 33)).toBe(669);
  });

  it("returns no slots for a weekday without rules", () => {
    const rules: ScheduleRule[] = [{ weekday: 1, openTime: "09:00", closeTime: "12:00", slotMinutes: 60, priceMinor: 1, peak: false }];
    expect(computeFieldDaySlots({ date: "2026-12-01", timezone: "Europe/London", currency: "GBP", rules, now: LONG_AGO })).toEqual([]);
  });
});

describe("deterministic rules", () => {
  it("challenge and reservation expiry", () => {
    const created = new Date("2026-12-01T10:00:00Z");
    expect(iso(challengeExpiresAt(created, new Date("2026-12-05T18:00:00Z")))).toBe("2026-12-02T10:00:00.000Z");
    expect(iso(challengeExpiresAt(created, new Date("2026-12-01T15:00:00Z")))).toBe("2026-12-01T13:00:00.000Z");
    expect(iso(reservationExpiresAt(created, new Date("2026-12-05T18:00:00Z")))).toBe("2026-12-01T12:00:00.000Z");
    expect(iso(reservationExpiresAt(created, new Date("2026-12-01T12:30:00Z")))).toBe("2026-12-01T11:30:00.000Z");
  });
  it("availability lock, players per side, privacy rounding", () => {
    const kick = new Date("2026-12-01T18:00:00Z");
    expect(availabilityLocked(kick, new Date("2026-12-01T17:29:00Z"))).toBe(false);
    expect(availabilityLocked(kick, new Date("2026-12-01T17:30:00Z"))).toBe(true);
    expect([playersPerSide("F5"), playersPerSide("F6"), playersPerSide("F7"), playersPerSide("F8"), playersPerSide("F11")]).toEqual([5, 6, 7, 8, 11]);
    expect(roundDistanceKm(2.24)).toBe(2);
    expect(roundDistanceKm(2.26)).toBe(2.5);
    expect(areaPoint({ lat: 29.3391, lng: 48.0765 })).toEqual({ lat: 29.34, lng: 48.08 });
  });
  it("formats KWD with 3 decimals in en and ar-KW", () => {
    expect(formatMoney(12500, "KWD", "en")).toMatch(/^KWD\s12\.500$/);
    const ar = formatMoney(12500, "KWD", "ar-KW");
    const digits = ar.replace(/[^0-9٠-٩]/g, "");
    expect(digits.length).toBe(5); // 12 + 3 decimals
    expect(formatMoney(180000, "TRY", "tr-TR")).toMatch(/1\.800,00/);
    expect(formatMoney(6000, "GBP", "en-GB")).toBe("£60.00");
  });
});
