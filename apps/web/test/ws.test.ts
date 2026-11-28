import { describe, expect, it } from "vitest";
import { SeqTracker } from "../src/lib/ws.ts";

describe("SeqTracker", () => {
  it("applies in-order, drops stale, flags gaps", () => {
    const s = new SeqTracker();
    expect(s.check("f", 5)).toBe("apply");
    expect(s.check("f", 6)).toBe("apply");
    expect(s.check("f", 6)).toBe("stale");
    expect(s.check("f", 4)).toBe("stale");
    expect(s.check("f", 9)).toBe("gap");
    expect(s.get("f")).toBe(9);
  });
});
