import { describe, expect, it } from "vitest";
import i18n, { applyDocumentLocale, intlLocale, weekInfo } from "../src/lib/i18n.ts";

describe("i18n shell", () => {
  it("switches dir for Arabic", async () => {
    await i18n.changeLanguage("ar");
    expect(document.documentElement.dir).toBe("rtl");
    expect(i18n.t("nav.live")).toBe("مباشر");
    await i18n.changeLanguage("tr");
    expect(document.documentElement.dir).toBe("ltr");
    expect(i18n.t("nav.play")).toBe("Oyna");
    applyDocumentLocale("en");
  });
  it("uses Kuwait week conventions for ar", () => {
    expect(intlLocale("ar")).toBe("ar-KW");
    expect(weekInfo("ar")).toEqual({ firstDay: 6, weekend: [5, 6] });
  });
});
