import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.EDIGATOR_HOME = mkdtempSync(join(tmpdir(), "edigator-find-"));
const find = await import("./finders.ts");

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
const page = (title: string, licence: string, mime = "image/jpeg") => ({ title: `File:${title}.jpg`, index: 1, imageinfo: [{ mime, width: 2400, height: 1600, thumburl: `https://upload.wikimedia.org/x/${title}.jpg`, descriptionurl: `https://commons.wikimedia.org/wiki/File:${title}.jpg`,
  extmetadata: { LicenseShortName: { value: licence }, Artist: { value: `<a href="x">Jane Doe</a>` } } }] });

test("only public domain, CC0, CC BY and CC BY-SA licences pass", () => {
  for (const ok of ["Public domain", "CC0", "CC BY 4.0", "CC BY-SA 3.0", "CC BY-SA 2.5", "PD-US", "No restrictions"]) assert.equal(find.freeLicence(ok), true, ok);
  for (const no of ["CC BY-NC 2.0", "CC BY-NC-SA 4.0", "CC BY-ND 4.0", "Fair use", "Copyrighted", "GFDL", "", "All rights reserved"]) assert.equal(find.freeLicence(no), false, no);
});

test("Wikimedia search keeps free photos, drops NC/ND and non-photos, credits the author", async () => {
  const seen: string[] = [];
  find.net.sleep = async () => {};
  find.net.fetch = async (u: string, init?: RequestInit) => {
    seen.push(u);
    assert.match(String((init?.headers as Record<string, string>)["user-agent"]), /^edigator-documentary\//, "a descriptive User-Agent");
    return json({ query: { pages: { 1: page("Bank 1920", "Public domain"), 2: page("Card", "CC BY-NC 2.0"), 3: page("Logo", "CC BY 4.0", "image/svg+xml"), 4: page("Teller", "CC BY-SA 4.0") } } });
  };
  const r = await find.searchWikimedia("bank teller");
  assert.deepEqual(r.map((x) => x.title), ["Bank 1920", "Teller"]);
  assert.equal(r[1].author, "Jane Doe");
  assert.equal(r[1].credit, `"Teller" by Jane Doe, CC BY-SA 4.0, via Wikimedia Commons`);
  assert.match(seen[0], /gsrsearch=filetype%3Abitmap\+bank\+teller/);
});

test("Library of Congress keeps only items with no known restrictions; NASA skips third-party copyright", async () => {
  find.net.fetch = async (u: string) => u.includes("loc.gov")
    ? json({ results: [{ title: "Free one", url: "https://www.loc.gov/item/1/", image_url: ["https://tile.loc.gov/a/1t.gif", "https://tile.loc.gov/a/1v.jpg#h=100&w=200"], rights_advisory: "No known restrictions on publication." },
        { title: "Restricted", url: "https://www.loc.gov/item/2/", image_url: ["https://tile.loc.gov/a/2v.jpg"], rights_advisory: "Rights status not evaluated." }] })
    : json({ collection: { items: [{ data: [{ nasa_id: "as11-40-5903", title: "Aldrin", center: "JSC" }] }, { data: [{ nasa_id: "x1", title: "Hubble", description: "© ESA" }] }] } });
  const loc = await find.searchLoc("bank");
  assert.deepEqual(loc.map((x) => [x.title, x.url]), [["Free one", "https://tile.loc.gov/a/1v.jpg"]]);
  const nasa = await find.searchNasa("moon");
  assert.deepEqual(nasa.map((x) => x.url), ["https://images-assets.nasa.gov/image/as11-40-5903/as11-40-5903~large.jpg"]);
});

test("a rate-limited source is retried after a pause; one that is down is skipped, not fatal", async () => {
  let n = 0;
  const waits: number[] = [];
  find.net.sleep = async (ms: number) => { waits.push(ms); };
  find.net.fetch = async (u: string) => {
    if (u.includes("wikimedia")) return ++n === 1 ? new Response("slow down", { status: 429, headers: { "retry-after": "2" } }) : json({ query: { pages: { 1: page("Vault", "CC0") } } });
    if (u.includes("loc.gov")) return new Response("<html>challenge</html>", { status: 403 });
    return json({ collection: { items: [] } });
  };
  const r = await find.findImages("vault", { limit: 3 });
  assert.equal(n, 2);
  assert.ok(waits.includes(2000), "honours Retry-After");
  assert.deepEqual(r.results.map((x) => x.title), ["Vault"]);
  assert.match(r.skipped.join(), /loc: www.loc.gov answered 403/);
  // a ten-minute refusal is not waited out: the picture is skipped at once
  let calls = 0;
  waits.length = 0;
  find.net.fetch = async () => { calls++; return new Response("later", { status: 429, headers: { "retry-after": "600" } }); };
  assert.equal((await find.politeFetch("https://upload.wikimedia.org/x.jpg")).status, 429);
  assert.equal(calls, 1);
  assert.ok(waits.every((w) => w < 5000), waits.join());
});

test("an error page is never saved as a picture", async () => {
  find.net.fetch = async () => new Response("<!doctype html><title>Not found</title>", { status: 200, headers: { "content-type": "text/html" } });
  await assert.rejects(find.fetchVerified("https://upload.wikimedia.org/x/missing.jpg", "image"), /not an image/);
});

test("satellite plates: widest first, centred on the point, NASA from orbit and USGS up close", () => {
  const p = find.plateUrls(38.9, -77.03, 1920, 1080);
  assert.equal(p.length, find.ZOOM_STACK.length);
  assert.match(p[0].url, /^https:\/\/gibs\.earthdata\.nasa\.gov\/.+LAYERS=BlueMarble_NextGeneration/);
  assert.match(p.at(-1)!.url, /^https:\/\/basemap\.nationalmap\.gov\/.+size=1920,1080/);
  for (const x of p) {
    const box = (x.url.match(/(?:BBOX|bbox)=([-\d.,]+)/)![1]).split(",").map(Number);
    assert.ok(Math.abs((box[0] + box[2]) / 2 + 77.03) < 1e-3 && Math.abs((box[1] + box[3]) / 2 - 38.9) < 1e-3 || x.span > 30, `centred at span ${x.span}`);
  }
  assert.ok(p.every((x, i) => i === 0 || x.span < p[i - 1].span));
  assert.match(find.plateUrls(10, 10, 1080, 1920)[4].url, /size=1080,1920/);
});

test("music: a curated CC BY bed per mood, with the full credit line", () => {
  for (const m of find.MUSIC_MOODS) assert.ok(find.MUSIC.some((x) => x.mood === m), m);
  assert.equal(find.musicUrl("Ossuary 1 - A Beginning"), "https://incompetech.com/music/royalty-free/mp3-royaltyfree/Ossuary%201%20-%20A%20Beginning.mp3");
  assert.match(find.musicCredit("Dark Fog"), /^"Dark Fog" Kevin MacLeod \(incompetech\.com\)\. Licensed under Creative Commons: By Attribution 4\.0/);
});
