import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WWW_DIR = path.resolve(__dirname, "../app/src/main/assets/www");

test("index.html uses only relative asset paths and zero external CDNs", () => {
  const html = fs.readFileSync(path.join(WWW_DIR, "index.html"), "utf-8");
  assert.ok(!/https?:\/\/cdn/i.test(html), "Must not reference external CDNs");
  assert.ok(!/["']\/static\//.test(html), "Must not use root-relative /static/ paths");
  assert.ok(html.includes('href="./vendor/katex/katex.min.css"'));
  assert.ok(html.includes('href="./css/app.css"'));
  assert.ok(html.includes('src="./vendor/katex/katex.min.js"'));
  assert.ok(html.includes('src="./vendor/marked.min.js"'));
  assert.ok(html.includes('src="./vendor/purify.min.js"'));
  assert.ok(html.includes('type="module" src="./js/app.js"'));
});

test("all bundled vendor files exist for 100% offline rendering", () => {
  const requiredFiles = [
    "vendor/icon.svg",
    "vendor/marked.min.js",
    "vendor/purify.min.js",
    "vendor/mermaid.min.js",
    "vendor/katex/katex.min.css",
    "vendor/katex/katex.min.js",
    "vendor/katex/fonts/KaTeX_Main-Regular.woff2",
    "vendor/katex/fonts/KaTeX_Math-Italic.woff2",
  ];
  for (const rel of requiredFiles) {
    assert.ok(fs.existsSync(path.join(WWW_DIR, rel)), `Missing vendor file: ${rel}`);
  }
});

test("mobile drawer z-index discipline: #drawer-backdrop follows #sidebar and .app-shell has no z-index", () => {
  const html = fs.readFileSync(path.join(WWW_DIR, "index.html"), "utf-8");
  const sidebarCloseIdx = html.indexOf("</aside>");
  const backdropIdx = html.indexOf('id="drawer-backdrop"');
  const mainIdx = html.indexOf('<main id="main-pane"');
  assert.ok(sidebarCloseIdx > 0 && backdropIdx > sidebarCloseIdx && mainIdx > backdropIdx);

  const css = fs.readFileSync(path.join(WWW_DIR, "css/app.css"), "utf-8");
  const shellBlocks = [...css.matchAll(/\.app-shell\s*\{([^}]*)\}/g)].map((m) => m[1]);
  assert.ok(shellBlocks.length >= 1);
  for (const blk of shellBlocks) {
    assert.ok(!/z-index\s*:/i.test(blk), ".app-shell must NOT define z-index");
  }
});

test("every $('id') referenced in js/app.js exists in index.html", () => {
  const html = fs.readFileSync(path.join(WWW_DIR, "index.html"), "utf-8");
  const js = fs.readFileSync(path.join(WWW_DIR, "js/app.js"), "utf-8");

  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const referencedIds = new Set([...js.matchAll(/\$\("([^"]+)"\)/g)].map((m) => m[1]));

  const missing = [...referencedIds].filter((id) => !htmlIds.has(id));
  assert.deepEqual(missing, [], `IDs referenced in app.js missing from index.html: ${missing.join(", ")}`);
});
