// WEBS-021: a nav link clicked inside a template preview stays in the preview.
// Run (Node 22): node --experimental-strip-types --test lib/templates/webs-021-preview-links.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { previewLinks, sitePath } from "./links.ts";

test("WEBS-021 the published site links a page by its path", () => {
  assert.equal(sitePath("about-us"), "/about-us");
  assert.equal(sitePath(""), "/");
});

test("WEBS-021 a preview link stays under the proxy and keeps its query", () => {
  const href = previewLinks("/site-preview", "preview=tok&bare=1&base=%2Fsite-preview&template=heritage");
  assert.equal(href("about-us"), "/site-preview/about-us?preview=tok&bare=1&base=%2Fsite-preview&template=heritage");
  assert.equal(href(""), "/site-preview?preview=tok&bare=1&base=%2Fsite-preview&template=heritage");
});

test("WEBS-021 a preview served from the school's own origin keeps the token", () => {
  const href = previewLinks("", "preview=tok");
  assert.equal(href("about-us/fees"), "/about-us/fees?preview=tok");
  assert.equal(href(""), "/?preview=tok");
});
