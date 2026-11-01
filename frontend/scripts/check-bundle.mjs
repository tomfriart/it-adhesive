import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const budgetKb = Number(process.env.BUNDLE_BUDGET_KB || 250);

const html = readFileSync(join(root, "dist", "index.html"), "utf8");
const assets = [
  ...new Set(
    [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)].map((match) => match[1])
  ),
];

if (assets.length === 0) {
  console.error("No entry assets found in dist/index.html — run `npm run build` first.");
  process.exit(1);
}

let total = 0;
for (const asset of assets) {
  const bytes = readFileSync(join(root, "dist", asset));
  const gzip = gzipSync(bytes).length;
  total += gzip;
  console.log(`${(gzip / 1024).toFixed(1).padStart(7)} KB gzip  ${asset}`);
}

const totalKb = total / 1024;
console.log(`\nInitial payload: ${totalKb.toFixed(1)} KB gzip (budget ${budgetKb} KB)`);
if (totalKb > budgetKb) {
  console.error("Bundle budget exceeded. Code-split the new dependency or raise BUNDLE_BUDGET_KB.");
  process.exit(1);
}
