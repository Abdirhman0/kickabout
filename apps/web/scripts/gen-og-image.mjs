// Renders public/og-image.png (1200×630, the link-preview image for /i/:code invite links) from the brand mark with
// headless Chromium. Run once after a brand change: `node apps/web/scripts/gen-og-image.mjs` (needs `npx playwright install chromium`, or PW_CHANNEL=msedge|chrome).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const pub = (f) => fileURLToPath(new URL(`../public/${f}`, import.meta.url));
const mark = readFileSync(pub("favicon.svg"), "utf8");
const html = `<!doctype html><html><body style="margin:0">
<div style="width:1200px;height:630px;display:flex;align-items:center;justify-content:center;gap:56px;background:#0F5B3A;font-family:system-ui,sans-serif">
  <div style="width:260px;height:260px">${mark.replace("<svg ", '<svg width="260" height="260" ')}</div>
  <div style="color:#F5F2EA">
    <div style="font-size:112px;font-weight:800;letter-spacing:-2px">Kickabout</div>
    <div style="font-size:40px;opacity:.85;margin-top:8px">Pickup football near you</div>
  </div>
</div></body></html>`;
const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(html);
await page.screenshot({ path: pub("og-image.png") });
await browser.close();
console.log("wrote", pub("og-image.png"));
