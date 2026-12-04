// A preview link cannot write markup into the page, and a stylesheet cannot end its <style>.
// Run (Node 22): node --experimental-strip-types --test lib/escape.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { escapeAttr, styleText } from "./escape.ts";
import { previewBase } from "./templates/links.ts";

test("only the portal's own proxy prefixes are a preview base", () => {
  for (const ok of ["", "/site-canvas", "/site-preview"]) assert.equal(previewBase(ok), ok);
  for (const bad of ['"><script>alert(1)</script>', "javascript:alert(1)//", "//evil.example", "/site-canvas/x", "/SITE-CANVAS", undefined, ["/site-canvas"]]) {
    assert.equal(previewBase(bad), "");
  }
});

test("what reproxy inserts cannot leave the href attribute", () => {
  assert.equal(escapeAttr(`"'><&`), "&quot;&#39;&gt;&lt;&amp;");
  assert.equal(escapeAttr("?preview=a.b.c&base=%2Fsite-canvas"), "?preview=a.b.c&amp;base=%2Fsite-canvas");
});

test("a stylesheet cannot close its <style> element", () => {
  const css = styleText("a{color:red}</style><script>alert(1)</script><style>");
  assert.ok(!css.includes("<"));
  assert.equal(styleText(".a{content:\"<\"}"), ".a{content:\"\\3C \"}");
  assert.equal(styleText("b{}"), "b{}");
});
