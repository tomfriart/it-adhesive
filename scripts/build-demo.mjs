#!/usr/bin/env node
/**
 * Build the single-file static demo from the real React frontend.
 *
 *   node scripts/build-demo.mjs
 *
 * Output: demo/index.html (one self-contained HTML file). The demo runs the
 * actual application components against captured API fixtures (see
 * frontend/src/demo/fixtures.json) and is read-only.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.resolve(here, "..");
const frontend = path.join(root, "frontend");
const dist = path.join(frontend, "demo-dist");
const output = path.join(root, "demo", "index.html");

console.log("Building the real frontend for the demo…");
execFileSync("npx", ["vite", "build", "--config", "vite.demo.config.ts"], {
  cwd: frontend,
  stdio: "inherit",
});

let html = fs.readFileSync(path.join(dist, "demo.html"), "utf8");
const scriptTag = html.match(/<script[^>]*src="([^"]+\.js)"[^>]*><\/script>/);
const styleTag = html.match(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+\.css)"[^>]*>/);
if (!scriptTag || !styleTag) {
  throw new Error("Could not find the built JS/CSS in demo-dist/demo.html");
}

const readDist = (ref) => {
  const clean = ref.replace(/^\.\//, "").replace(/^\//, "");
  return fs.readFileSync(path.join(dist, clean), "utf8");
};

let js = readDist(scriptTag[1]);
let css = readDist(styleTag[1]);

// Inline the public brand assets so the final file works from file:// and from
// any GitHub Pages subpath without a separate asset folder.
const assets = {
  "logo-horizontal-for-dark-bg.svg": "image/svg+xml",
  "logo-horizontal-for-light-bg.svg": "image/svg+xml",
  "icon.svg": "image/svg+xml",
  "icon.png": "image/png",
  "login-background.svg": "image/svg+xml",
  "nav-bg-dots-transparent.svg": "image/svg+xml",
  "nav-bg-dots.svg": "image/svg+xml",
  "nav-waves-transparent.svg": "image/svg+xml",
  "nav-waves.svg": "image/svg+xml",
};
for (const [name, mime] of Object.entries(assets)) {
  const file = path.join(frontend, "public", name);
  if (!fs.existsSync(file)) continue;
  const data = `data:${mime};base64,${fs.readFileSync(file).toString("base64")}`;
  const needle = `/${name}`;
  js = js.split(needle).join(data);
  css = css.split(needle).join(data);
  html = html.split(needle).join(data);
}

// Inline the entry script and stylesheet.
const safeJs = js.replace(/<\/script>/gi, "<\\/script>");
html = html.replace(scriptTag[0], () => `<script type="module">${safeJs}</script>`);
html = html.replace(styleTag[0], () => `<style>${css}</style>`);
html = html.replace(/<link[^>]+rel="modulepreload"[^>]*>/g, "");

// Remove any remaining references to separate build assets.
const leftovers = [...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map((m) => m[1]);
if (leftovers.length) {
  console.warn("Warning: remaining external assets:", leftovers);
}

fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, html);
fs.rmSync(dist, { recursive: true, force: true });

const kb = Math.round(fs.statSync(output).size / 1024);
console.log(`Wrote ${output} (${kb} KB)`);
