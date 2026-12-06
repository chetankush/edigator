import { test } from "node:test";
import assert from "node:assert/strict";
import { patchElement } from "./patch.ts";

const html = `<template><div id="root" data-composition-id="s">
<h1 id="s-title" class="clip" data-start="0" data-duration="2" style="color: red; font-size: 40px">Hi</h1>
<img id="s-img" src="assets/a.png"/>
<p id="s-title-2">Other</p>
</div></template>`;

test("merges style, keeps other properties and the rest of the file", () => {
  const out = patchElement(html, "s-title", { style: { color: "#00ff00", left: "20px", "font-size": null } });
  assert.match(out, /<h1 class="clip" data-start="0" data-duration="2" style="color: #00ff00; left: 20px" id="s-title">Hi<\/h1>|id="s-title" class="clip" data-start="0" data-duration="2" style="color: #00ff00; left: 20px">Hi/);
  assert.ok(out.includes(`<p id="s-title-2">Other</p>`), "an id that shares a prefix is untouched");
  assert.equal(out.replace(/<h1[^>]*>/, ""), html.replace(/<h1[^>]*>/, ""));
});

test("sets timing and text; adds a style to a self-closing tag", () => {
  let out = patchElement(html, "s-title", { start: 0.5, duration: 1.25, text: "Hello <world>" });
  assert.match(out, /data-start="0.5" data-duration="1.25"/);
  assert.ok(out.includes(">Hello &lt;world&gt;</h1>"));
  out = patchElement(out, "s-img", { style: { opacity: "0.5" } });
  assert.match(out, /<img id="s-img" src="assets\/a.png" style="opacity: 0.5"\/>/);
});

test("refuses unknown ids and values that could escape the attribute", () => {
  assert.throws(() => patchElement(html, "nope", { start: 1 }), /no element/);
  assert.throws(() => patchElement(html, "s-title", { style: { color: 'red" onload="x' } }), /unsafe/);
  assert.throws(() => patchElement(html, "s-title", { style: { color: "red; } body {" } }), /unsafe/);
  assert.throws(() => patchElement(html, "s-title", { style: { "bad prop": "1" } }), /bad CSS property/);
  assert.throws(() => patchElement(html, "root", { text: "x" }), /child elements/);
});
