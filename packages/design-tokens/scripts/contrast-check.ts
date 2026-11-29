import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { checkContrast, type TokenFile } from "../src/build.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const t = JSON.parse(readFileSync(join(root, "tokens.json"), "utf8")) as TokenFile;
const results = checkContrast(t);
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"} [${r.theme}] ${r.fg} on ${r.bg}: ${r.ratio.toFixed(2)} (min ${r.min})`);
const failed = results.filter((r) => !r.ok).length;
if (failed) {
  console.error(`${failed} contrast pair(s) below WCAG AA`);
  process.exit(1);
}
console.log(`all ${results.length} pairs pass (light + dark)`);
