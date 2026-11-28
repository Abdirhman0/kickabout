import { describe, expect, it } from "vitest";
import { ClientMessage, formatMoney, RegisterBody, CHANNELS } from "../src/index.ts";

describe("contracts", () => {
  it("parses ws messages", () => {
    expect(ClientMessage.parse({ op: "sub", room: "live" })).toEqual({ op: "sub", room: "live" });
    expect(() => ClientMessage.parse({ op: "sub", room: "fixture:nope" })).toThrow();
  });
  it("requires consent on register", () => {
    expect(RegisterBody.safeParse({ email: "a@b.co", password: "12345678", displayName: "Ab", consent: false }).success).toBe(false);
  });
  it("formats KWD with 3 decimals", () => {
    expect(formatMoney(12500, "KWD", "en")).toMatch(/12\.500/);
    expect(formatMoney(12500, "TRY", "en")).toMatch(/125\.00/);
  });
  it("builds channel names", () => {
    expect(CHANNELS.fixture("x")).toBe("rt:fixture:x");
  });
});
