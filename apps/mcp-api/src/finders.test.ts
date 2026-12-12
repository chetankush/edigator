import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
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

// ---- moving footage ------------------------------------------------------------------------------------

test("video licences: Internet Archive licence URLs read as names; NC and ND never pass", () => {
  const cases: [string, string, boolean][] = [
    ["http://creativecommons.org/licenses/publicdomain/", "Public domain", true], ["https://creativecommons.org/publicdomain/mark/1.0/", "Public domain", true],
    ["http://creativecommons.org/publicdomain/zero/1.0/", "CC0 1.0", true], ["http://creativecommons.org/licenses/by/3.0/", "CC BY 3.0", true],
    ["https://creativecommons.org/licenses/by-sa/4.0/", "CC BY-SA 4.0", true], ["http://creativecommons.org/licenses/by-nc/3.0/", "CC BY-NC 3.0", false],
    ["http://creativecommons.org/licenses/by-nd/2.0/", "CC BY-ND 2.0", false], ["", "", false], ["https://example.com/all-rights-reserved", "", false],
  ];
  for (const [url, name, ok] of cases) { assert.equal(find.licenceFromUrl(url), name, url); assert.equal(!!name && find.freeLicence(name), ok, url); }
  assert.ok(find.generated({ title: "OpenAI Sora in action gold rush" }) && find.generated({ title: "Gold", about: "AI-generated videos" }), "generated footage is refused");
  assert.ok(!find.generated({ title: "Gold panning 1920", about: "Videos of mining" }));
});

test("video search: Prelinger items need a free licence on their own record; Commons picks a 720p transcode; NASA a medium MP4", async () => {
  const seen: string[] = [];
  find.net.sleep = async () => {};
  const item = (licenseurl: string | undefined, title: string) => ({ metadata: { title, creator: "Jam Handy", year: "1948", subject: ["Banking", "Money"], ...(licenseurl ? { licenseurl } : {}) },
    files: [{ name: `${title}_512kb.mp4`, format: "512Kb MPEG4", height: "240", width: "320", length: "600.5" }, { name: `${title}.mp4`, format: "h.264", height: "480", width: "640", length: "10:00.5" }, { name: `${title}.ogv`, format: "Ogg Video", height: "304" }] });
  find.net.fetch = async (u: string) => {
    seen.push(u);
    if (u.includes("advancedsearch")) return json({ response: { docs: [{ identifier: "free1" }, { identifier: "nc1" }, { identifier: "none1" }, { identifier: "bad id/../x" }] } });
    if (u.endsWith("/metadata/free1")) return json(item("http://creativecommons.org/licenses/publicdomain/", "Your Bank"));
    if (u.endsWith("/metadata/nc1")) return json(item("http://creativecommons.org/licenses/by-nc/3.0/", "Not free"));
    if (u.endsWith("/metadata/none1")) return json(item(undefined, "Unmarked"));
    if (u.startsWith("https://commons.wikimedia.org/")) return json({ query: { pages: {
      1: { title: "File:Gold panning 1920.webm", index: 1, videoinfo: [{ mime: "video/webm", width: 1920, height: 1080, duration: 42.5, url: "https://upload.wikimedia.org/a/Gold.webm?utm_source=x", descriptionurl: "https://commons.wikimedia.org/wiki/File:Gold.webm",
        extmetadata: { LicenseShortName: { value: "CC BY-SA 4.0" }, Artist: { value: "<a>Jane Doe</a>" } },
        derivatives: [{ src: "https://upload.wikimedia.org/t/Gold.webm.480p.vp9.webm", type: "video/webm; codecs=\"vp9\"", width: 854, height: 480 }, { src: "https://upload.wikimedia.org/t/Gold.webm.720p.vp9.webm", type: "video/webm; codecs=\"vp9\"", width: 1280, height: 720 }, { src: "https://upload.wikimedia.org/t/Gold.webm.1080p.vp9.webm", type: "video/webm", width: 1920, height: 1080 }] }] },
      2: { title: "File:Clip.webm", index: 2, videoinfo: [{ mime: "video/webm", width: 640, height: 360, duration: 30, url: "https://upload.wikimedia.org/a/Clip.webm", extmetadata: { LicenseShortName: { value: "CC BY-NC 2.0" } } }] } } } });
    if (u.startsWith("https://images-api.nasa.gov/")) return json({ collection: { items: [{ data: [{ nasa_id: "launch 1", title: "Launch", center: "KSC" }] }, { data: [{ nasa_id: "x2", title: "Other", description: "© ESA" }] }] } });
    if (u === "https://images-assets.nasa.gov/video/launch%201/collection.json") return json(["http://images-assets.nasa.gov/video/launch%201/launch%201~orig.mp4", "http://images-assets.nasa.gov/video/launch%201/launch%201~medium.mp4"]);
    return new Response("nope", { status: 404 });
  };
  const ia = await find.searchArchive("bank, money!");
  assert.deepEqual(ia.map((x) => [x.title, x.licence, x.url, x.durationSec, x.height]), [["Your Bank", "Public domain", "https://archive.org/download/free1/Your%20Bank.mp4", 600.5, 480]]);
  assert.equal(ia[0].credit, `"Your Bank" (1948) by Jam Handy, Public domain, via Internet Archive (Prelinger Archives)`);
  assert.match(seen[0], /collection%3Aprelinger.+licenseurl%3A\*.+%28title%3Abank\+OR\+subject%3Abank\+OR\+description%3Abank%29\+AND\+%28title%3Amoney/);
  assert.ok(!seen.some((u) => u.includes("bad id")), "identifiers are checked before they go in a URL");
  const wm = await find.searchWikimediaVideo("gold panning");
  assert.deepEqual(wm.map((x) => [x.title, x.url, x.width, x.durationSec]), [["Gold panning 1920", "https://upload.wikimedia.org/t/Gold.webm.720p.vp9.webm", 1280, 42.5]]);
  assert.equal(wm[0].credit, `"Gold panning 1920" by Jane Doe, CC BY-SA 4.0, via Wikimedia Commons`);
  const nasa = await find.searchNasaVideo("launch");
  assert.deepEqual(nasa.map((x) => [x.url, x.licence]), [["https://images-assets.nasa.gov/video/launch%201/launch%201~medium.mp4", "Public domain (NASA)"]]);
  assert.equal((await find.findVideos("bank", { limit: 2 })).results.length, 2);
});

test("footage must clearly fit its beat: topic and beat words, and old enough for a historical beat", () => {
  const o = { topic: "The California Gold Rush", years: [1848, 1855] };
  const fit = (f: { title: string; about?: string; year?: number }, beat: string, years = o.years) => find.footageFit(f, { topic: o.topic, beat, years });
  // what the first live build used, and why each one is now refused
  assert.equal(fit({ title: "South Fork of the American River (27603657000)", about: "Rivers of California, kayaking", year: 2016 }, "They worked the rivers from dawn to dusk"), "filmed in 2016, too late for 1855");
  assert.equal(fit({ title: "South Fork of the American River", about: "Rivers of California" }, "They worked the rivers from dawn to dusk"), "undated, for a historical beat");
  assert.equal(fit({ title: "Astronomical Clock MVI 2994", about: "Clocks in Prague", year: 2008 }, "Within a year, about 300,000 people rushed to California"), "not about the film's topic");
  assert.equal(fit({ title: "What happens with damaged U.S. dollars - VOA Connect", about: "Money", year: 2019 }, "But the real money went to the people selling to the miners"), "not about the film's topic");
  assert.equal(fit({ title: "Gold Rush Daze (1939)", about: "Videos of cartoons", year: 1939 }, "Most of them were miners"), "generated or animated");
  assert.equal(fit({ title: "Gold in California", about: "Panning for gold in a river", year: 1947 }, "Shopkeepers charged a dollar for a single egg"), "not about this beat");
  // a 1940s Prelinger film about gold mining fits a miners beat: "miners" and "mining" share a stem
  assert.equal(fit({ title: "Gold Mining in California", about: "Mining; history", year: 1949 }, "Most of them were miners with a pan, a shovel and a dream"), null);
  assert.equal(fit({ title: "Gold Mining in California", about: "Mining" }, "Most of them were miners", []), null, "a modern topic needs no date");
  assert.equal(fit({ title: "Crows and Sparrows (1949)", about: "Feature films of China", description: "a merchant sells gold", year: 1949 }, "In a gold rush, sell the shovels."), "fiction");
  assert.equal(fit({ title: "Tennis lessons", about: "Tennis", description: "gold medal; banks of the river", year: 1946 }, "Banks sprang up to weigh the gold dust"), "not about this beat", "a beat word only in a long description is not enough");
  assert.equal(fit({ title: "One Hundred Crowded Years (1941)", about: "Gold", year: 1941 }, "Within a year, about 300,000 people rushed to California"), "not about this beat", "number words never count");
  assert.deepEqual(find.footageQueries("The California Gold Rush", "Most of them were miners with a pan, a shovel and a dream.", "Gold in California. The gold ran out. Gold rush towns."),
    ["gold miners", "gold shovel", "The California Gold Rush"]);
});

test("burned-in subtitles and logos are found; plain footage passes", { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "edigator-ovl-"));
  const make = (name: string, extra: string) => { const out = join(dir, name); execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25", "-t", "4", "-vf", `hue=s=0,gblur=sigma=6${extra}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", out]); return out; };
  // a subtitle line: dark band with dense white glyph strokes; a channel bug: a fixed high-contrast mark in a corner
  const strokes = Array.from({ length: 40 }, (_, k) => `,drawbox=x=${120 + k * 10}:y=290:w=4:h=22:color=white:t=fill`).join("");
  const plain = make("plain.mp4", ""), subs = make("subs.mp4", `,drawbox=x=100:y=284:w=440:h=34:color=black:t=fill${strokes}`);
  const logo = make("logo.mp4", Array.from({ length: 6 }, (_, k) => `,drawbox=x=${560 + k * 10}:y=12:w=4:h=30:color=white:t=fill,drawbox=x=${565 + k * 10}:y=12:w=5:h=30:color=black:t=fill`).join(""));
  assert.equal(await find.overlayIn(plain, 4), null);
  assert.equal(await find.overlayIn(subs, 4), "text burned in");
  assert.equal(await find.overlayIn(logo, 4), "a logo burned in");
});

test("a found video becomes a short, silent, moving, credited clip in the frame's shape; stills and wrong hosts are refused", { timeout: 120_000 }, async () => {
  const ops = await import("./ops.ts");
  const { probe } = await import("@editor/ingest");
  const dir = mkdtempSync(join(tmpdir(), "edigator-vid-"));
  const moving = join(dir, "moving.mp4"), still = join(dir, "still.mp4");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=640x480:rate=25", "-f", "lavfi", "-i", "sine", "-t", "20", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", moving]);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "smptebars=size=640x480:rate=25", "-t", "20", "-c:v", "libx264", "-pix_fmt", "yuv420p", still]);
  await ops.createProject({ projectId: "vid-test" });
  let reads = 0;
  find.net.sleep = async () => {};
  find.net.media = (u: string) => { reads++; return u.includes("still") ? still : moving; };
  const f = { source: "archive" as const, title: "Your Bank", url: "https://archive.org/download/free1/Your%20Bank.mp4", page: "https://archive.org/details/free1", licence: "Public domain", author: "Jam Handy", credit: `"Your Bank" (1948) by Jam Handy, Public domain, via Internet Archive (Prelinger Archives)` };
  await assert.rejects(find.addFoundVideo("vid-test", { ...f, url: "https://example.com/x.mp4" }), /not from the Internet Archive/);
  await assert.rejects(find.addFoundVideo("vid-test", { ...f, licence: "CC BY-NC 4.0" }), /not a licence we can use/);
  await assert.rejects(find.addFoundVideo("vid-test", { ...f, url: "https://archive.org/download/s/still.mp4" }), /does not move/);
  const r = await find.addFoundVideo("vid-test", f);
  assert.match(r.assetId, /^vid-your-bank-/);
  const a = (await ops.getProject("vid-test")).assets[r.assetId];
  assert.equal(a.kind, "video");
  const p = await probe(a.path);
  assert.deepEqual([p.width, p.height, p.hasAudio], [1920, 1080, false]);
  assert.ok(Math.abs(p.durationSec - find.CLIP_SEC) < 0.2, `${p.durationSec}s`);
  assert.match(readFileSync(join(process.env.EDIGATOR_HOME!, "vid-test", "CREDITS.md"), "utf8"), /## Video footage\n- "Your Bank" \(1948\) by Jam Handy, Public domain, via Internet Archive \(Prelinger Archives\)\n  Source: https:\/\/archive\.org\/details\/free1/);
  const n = reads;
  await find.fetchVideoClip(f.url, { width: 1920, height: 1080 });
  assert.equal(reads, n, "the second time comes from the cache");
  find.net.media = (u: string) => u;
});
