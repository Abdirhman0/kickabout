import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { contrastRatio } from "../src/contrast.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const t = JSON.parse(readFileSync(join(root, "tokens.json"), "utf8")) as {
  color: Record<string, string>;
  contrastPairs: [string, string][];
  largeTextPairs: [string, string][];
};
let failed = 0;
const check = (pairs: [string, string][], min: number) => {
  for (const [fg, bg] of pairs) {
    const r = contrastRatio(t.color[fg]!, t.color[bg]!);
    const ok = r >= min;
    if (!ok) failed++;
    console.log(`${ok ? "PASS" : "FAIL"} ${fg} on ${bg}: ${r.toFixed(2)} (min ${min})`);
  }
};
check(t.contrastPairs, 4.5);
check(t.largeTextPairs, 3);
if (failed) {
  console.error(`${failed} contrast pair(s) below WCAG AA`);
  process.exit(1);
}
