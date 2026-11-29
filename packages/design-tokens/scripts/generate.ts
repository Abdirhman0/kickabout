import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { buildCss, buildTs, type TokenFile } from "../src/build.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tokens = JSON.parse(readFileSync(join(root, "tokens.json"), "utf8")) as TokenFile;
writeFileSync(join(root, "src/tokens.css"), buildCss(tokens));
writeFileSync(join(root, "src/tokens.ts"), buildTs(tokens));
console.log("tokens generated");
