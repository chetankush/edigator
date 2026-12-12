import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "edigator-doc-"));
process.env.EDIGATOR_HOME = home;
process.env.EDIGATOR_NO_TRANSCRIBE = "1";
const doc = await import("./documentary.ts");
const find = await import("./finders.ts");
const ops = await import("./ops.ts");
const { placeMark, evidenceBoxes } = await import("@editor/cartridges");

const gold = doc.LOOKS["documentary-gold"];

test("sentences come from NARRATOR blocks or paragraphs, one per line", () => {
  assert.deepEqual(doc.sentences("[PICTURE] Black.\n\nNARRATOR\nThis is the debt. It's $40.8 trillion!\n\n[SOUND] Pulse.\n\nNARRATOR\nIs that a lot?"),
    ["This is the debt.", "It's $40.8 trillion!", "Is that a lot?"]);
  assert.deepEqual(doc.sentences("One thing. Mr Smith paid $3.50.\n\nTwo."), ["One thing.", "Mr Smith paid $3.50.", "Two."]);
});

test("beats: long lines split near a comma, short ones join a neighbour, all 1.8 to about 4 seconds", () => {
  const units = [
    { text: "Hi.", start: 0, end: 0.8 },
    { text: "Your credit score is a number between three hundred and eight fifty, and lenders use it, along with your income, to decide what you pay to borrow.", start: 1.1, end: 10.1 },
    { text: "That is all.", start: 10.4, end: 11.6 },
  ];
  const b = doc.splitBeats(units);
  assert.ok(b.length >= 3 && b.length <= 5, `${b.length} beats`);
  for (const x of b) assert.ok(x.end - x.start >= 1.8 && x.end - x.start <= 4.6, `${x.text}: ${(x.end - x.start).toFixed(2)}s`);
  assert.equal(b.map((x) => x.text).join(" "), units.map((u) => u.text).join(" "), "no words lost or repeated");
  assert.ok(b.some((x) => /,$/.test(x.text)), "a cut lands after a comma");
  assert.deepEqual([b[0].start, b.at(-1)!.end], [0, 11.6]);
  // a short sentence joins its shorter neighbour, not a long one, so no beat runs to 9 seconds
  const ends = doc.splitBeats([{ text: "Pay on time, keep balances low.", start: 0, end: 4.4 }, { text: "That is most of it.", start: 4.7, end: 6 }, { text: "No advice.", start: 6.3, end: 7.5 }]);
  assert.deepEqual(ends.map((x) => x.text), ["Pay on time, keep balances low.", "That is most of it. No advice."]);
  // word timings place the cut where the word is actually spoken
  const words = units[1].text.split(" ").map((t, i) => ({ text: t, start: 1.1 + i * 0.3, end: 1.35 + i * 0.3 }));
  const w = doc.splitBeats([units[1]], words);
  const second = w[1].text.split(" ")[0];
  assert.equal(w[1].start, words.find((x, i) => x.text === second && i >= w[0].text.split(" ").length - 1)!.start);
});

test("scene picking: numbers, shares, years, places, sourced figures and pictures", () => {
  const pick = (t: string, prev?: any) => doc.pickScene(t, { look: gold, topic: "The Number", prev, year: 2026 });
  const c = pick("This is America's national debt: $40.8 trillion.");
  assert.equal(c.scene, "counter"); assert.equal(c.props.to, 40.8e12); assert.equal(c.props.label, "AMERICA'S NATIONAL DEBT");
  const n = pick("In twelve months it grew from $38.4 trillion to $40.8 trillion.");
  assert.equal(n.scene, "news"); assert.deepEqual([(n.props.a as any).value, (n.props.b as any).value, (n.props.b as any).unit, n.props.delta], [38.4, 40.8, "T", "+ $2.4T"]);
  assert.equal(doc.pickScene("It grew from $38.4 trillion to $40.8 trillion.", { look: doc.LOOKS["vox-explainer"] }).scene, "counter", "the Vox look shows a change as a counter");
  const s = pick("About one dollar in five, the government owes to itself.");
  assert.equal(s.scene, "bars"); assert.equal((s.props.parts as any)[0].pct, 20);
  assert.equal((pick("Payment history counts for 35 percent of your score.").props.parts as any)[0].label, "Payment history");
  const t = pick("Debt peaked in 1946, then fell until 1974.");
  assert.equal(t.scene, "rail"); assert.deepEqual(t.props.items, [{ year: "1946", title: "Debt peaked", sub: "" }, { year: "1974", title: "Then fell", sub: "" }]);
  assert.deepEqual([t.props.from, t.props.focus], [0, 1], "the camera travels from the first year to the second");
  const p = pick("The count is kept at the Treasury Building.");
  assert.equal(p.scene, "satellite"); assert.equal(p.place!.lat, 38.8985);
  const r = pick("Scores run from 300 to 850, according to FICO.");
  assert.equal(r.scene, "news"); assert.equal((r.props.a as any).value, 300);
  const rec = pick("According to the Federal Reserve, 46 percent of adults carried a balance in 2023 and 12 percent missed a payment.");
  assert.equal(rec.scene, "record"); assert.equal(rec.props.title, "Federal Reserve"); assert.ok((rec.props.rows as any[]).length >= 2);
  const e = pick("Most lenders look at it before they say yes.");
  assert.equal(e.scene, "photo"); assert.equal(e.imageQuery, "bank lobby customers"); assert.equal(e.props.caption, "Most lenders look at it before they say yes");
  assert.equal(pick("It is $500.", "counter").scene, "photo", "never two counters in a row");
  assert.equal(doc.headline("Numbers this big stop meaning anything, so in the next eight minutes we will take this one apart.").length <= 49, true);
});

test("spelled-out numbers read as digits", () => {
  assert.equal(doc.spelled("a number between three hundred and eight fifty"), "a number between 300 and 850");
  assert.equal(doc.spelled("One in five Americans, at three cents a day."), "1 in 5 Americans, at $0.03 a day.");
  assert.equal(doc.spelled("twenty-five percent and two million dollars"), "25 percent and $2,000,000");
  assert.equal(doc.spelled("about three hundred thousand people in 1849, 4500 of them; 12345.5 and 250000"), "about 300,000 people in 1849, 4500 of them; 12345.5 and 250,000");
  assert.equal(doc.headline(doc.spelled("Within a year, about three hundred thousand people rushed to California.")), "About 300,000 people rushed to California");
  assert.equal(doc.spelled("one number first, then seven thirty-nine"), "one number first, then 739");
  assert.equal(doc.spelled("$1 trillion in 1981"), "$1 trillion in 1981", "digits and scale words are left alone");
});

test("the cinematic scenes: graph, rail, crowd, versus, route, headline and photo", () => {
  const pick = (t: string, x: object = {}) => doc.pickScene(t, { look: gold, topic: "Credit", year: 2026, ...x });
  const g = pick("Debt was $1 trillion in 1981 and $40 trillion in 2026.");
  assert.equal(g.scene, "graph"); assert.deepEqual(g.props.points, [[1981, 1], [2026, 40]]); assert.equal(g.props.suffix, "T"); assert.equal((g.props.callouts as any)[0].label, "$40 trillion");
  const dates = doc.datesIn(["Bill Fair and Earl Isaac built their first credit scoring system in 1958.", "The general-purpose FICO Score arrived in 1989."]);
  assert.deepEqual(dates.map((x) => x.year), [1958, 1989]);
  const r = pick("The general-purpose FICO Score arrived in 1989.", { dates });
  assert.equal(r.scene, "rail"); assert.equal(r.props.focus, 1); assert.equal((r.props.items as any)[1].title, "The general-purpose FICO Score arrived");
  const c = pick("One in five Americans has an error on a credit report.");
  assert.equal(c.scene, "crowd"); assert.deepEqual([c.props.count, c.props.total, c.props.big], [1, 5, "1 in 5"]); assert.equal(c.props.label, "Americans has an error on a credit report");
  const c2 = pick("About 46 percent of adults carried a balance.");
  assert.deepEqual([c2.scene, c2.props.count, c2.props.total, c2.props.big], ["crowd", 46, 100, "46%"]);
  assert.equal(pick("About one dollar in five, the government owes to itself.").scene, "bars", "a share of dollars is not a crowd");
  const v = pick("A good score pays 6.5% while a fair score pays 8.1%.");
  assert.equal(v.scene, "versus"); assert.deepEqual([(v.props.rows as any)[0].a, (v.props.rows as any)[0].b, (v.props.rows as any)[0].suffix], [6.5, 8.1, "%"]);
  const rt = pick("The file travels from Minneapolis to Atlanta.");
  assert.equal(rt.scene, "route"); assert.deepEqual(rt.places!.map((x) => x.name), ["Minneapolis", "Atlanta"]);
  const f = doc.routeFrame(rt.places!, 1920, 1080);
  for (const st of f.stops) assert.ok(st.x > 0.1 && st.x < 0.9 && st.y > 0.1 && st.y < 0.9, JSON.stringify(st));
  assert.ok(f.stops[0].y < f.stops[1].y, "north is up");
  const h = pick("Newspapers announced the new score in 1989.");
  assert.equal(h.scene, "headline"); assert.deepEqual([h.props.date, h.props.circle], ["1989", "1989"]);
  assert.equal(pick("Most lenders look at it before they say yes.", { index: 0 }).scene, "photo", "archive pictures are given depth");
  assert.equal(pick("Most credit scores run from three hundred to eight fifty.").props.a && (pick("Most credit scores run from three hundred to eight fifty.").props.a as any).value, 300);
});

test("new cartridges validate their props and render both shapes", async () => {
  const { CARTRIDGES, renderCartridge, crowdLit } = await import("@editor/cartridges");
  const ctx = (w: number, h: number) => ({ shotId: "s", width: w, height: h, durationSec: 4, fps: 30, assetSrc: (a: string) => `assets/${a}.jpg` });
  for (const id of ["doc-title", "doc-graph", "doc-rail", "doc-crowd", "doc-versus", "doc-headline", "doc-photo", "doc-object", "doc-route"]) {
    assert.ok(CARTRIDGES[id], id);
    for (const [w, h] of [[1920, 1080], [1080, 1920]]) {
      const html = renderCartridge(id, id === "doc-title" ? { title: "T" } : {}, ctx(w, h)).html;
      assert.match(html, /window\.__timelines\["s"\]/); assert.ok(!/Math\.random|Date\.now/.test(html), `${id} is deterministic`);
      assert.match(html, /id="s-bk"[\s\S]*id="s-mid"[\s\S]*id="s-fr"/, `${id} stands on the cinema stage`);
    }
  }
  assert.throws(() => renderCartridge("doc-crowd", { count: 5, total: 5 }, ctx(1920, 1080)), /less than total/);
  assert.throws(() => renderCartridge("doc-versus", { rows: [] }, ctx(1920, 1080)), /doc-versus/);
  assert.throws(() => renderCartridge("doc-graph", { points: [[1, 2]] }, ctx(1920, 1080)), /doc-graph/);
  assert.throws(() => renderCartridge("doc-route", { stops: [{ x: 2, y: 0, label: "a" }, { x: 0, y: 0, label: "b" }] }, ctx(1920, 1080)), /doc-route/);
  assert.throws(() => renderCartridge("doc-headline", { masthead: "" }, ctx(1920, 1080)), /doc-headline/);
  for (const [n, t] of [[1, 5], [46, 100], [99, 100], [3, 7]]) {
    const lit = crowdLit(n, t, "x");
    assert.equal(new Set(lit).size, n); assert.ok(lit.every((i) => i >= 0 && i < t));
  }
  assert.ok(!renderCartridge("doc-headline", { headline: "<b>x</b>" }, ctx(1920, 1080)).html.includes("<b>x"), "text is escaped");
});

test("the evidence ring stays on the photo and off the text, wide and tall", () => {
  for (const [layout, left, W, H] of [["full", false, 1920, 1080], ["full", true, 1920, 1080], ["full", false, 1080, 1920], ["panel", true, 1080, 1920], ["cutout", false, 1920, 1080]] as const) {
    const { photo, col } = evidenceBoxes(layout, left, H > W);
    for (const want of [{ x: 0.9, y: 0.5, r: 0.3 }, { x: 0.1, y: 0.95, r: 0.12 }, { x: 0.5, y: 0.5, r: 0.4 }]) {
      const m = placeMark(want, photo, col, W, H);
      // ring box in frame fractions
      const box = { x0: photo.x + (m.x - m.rx) * photo.w, x1: photo.x + (m.x + m.rx) * photo.w, y0: photo.y + (m.y - m.ry) * photo.h, y1: photo.y + (m.y + m.ry) * photo.h };
      assert.ok(box.x0 >= photo.x && box.x1 <= photo.x + photo.w + 1e-9 && box.y0 >= photo.y && box.y1 <= photo.y + photo.h + 1e-9, `${layout} inside the photo`);
      const overlaps = box.x0 < col.x + col.w && box.x1 > col.x && box.y0 < col.y + col.h && box.y1 > col.y;
      assert.equal(overlaps, false, `${layout} ${left ? "left" : "right"} ${W}x${H}: ring clear of the text`);
      assert.ok(Math.abs(m.rx * photo.w * W - m.ry * photo.h * H) < 2, "a circle on screen");
    }
  }
});

test("chapters: headings start chapters and are never spoken; stamps read like YouTube's", () => {
  const c = doc.chaptersOf("Opening line here.\n\n## The Gold Years\n\nFirst. Second.\n\nThird.\n\nCHAPTER 2: Paper Money\nFourth.\n\n# Empty\n\n## Last one ##\n\nFifth.");
  assert.deepEqual(c.map((x) => x.title), [null, "The Gold Years", "Paper Money", "Empty", "Last one"]);
  assert.deepEqual(c[1].paras, [["First.", "Second."], ["Third."]]);
  assert.deepEqual(c[3].paras, [], "a heading with nothing under it");
  assert.deepEqual(doc.sentences("## Intro\n\nHi there.\n\nChapter one began badly, he said."), ["Hi there.", "Chapter one began badly, he said."], "prose that starts with 'Chapter' is narration");
  assert.deepEqual([doc.clock(0), doc.clock(65.9), doc.clock(3725)], ["0:00", "1:05", "1:02:05"]);
});

test("limits: a 20-minute script fits, longer is refused; Free caps documentary length, Pro allows long-form", async () => {
  const minute = "The dollar changed hands again and again across the country, year after year. ".repeat(12); // about 950 characters
  assert.ok(doc.DocArgs.safeParse({ title: "Long", script: minute.repeat(20) }).success, `${minute.length * 20} characters`);
  assert.ok(!doc.DocArgs.safeParse({ title: "Too long", script: "x".repeat(doc.MAX_CHARS + 1) }).success);
  assert.ok(doc.DocArgs.safeParse({ title: "Plan", beats: Array.from({ length: 300 }, (_, i) => ({ text: `Beat ${i}.` })) }).success, "300 beats");
  const access = await import("./access.ts"), accounts = await import("./accounts.ts");
  const user = (plan: "free" | "pro") => ({ id: "u", email: "u@x.io", plan, created: 0 });
  assert.throws(() => access.assertDocLength(user("free"), 9000), (e: any) => e.status === 402 && /about 6 minutes/.test(e.message));
  access.assertDocLength(user("free"), 5000);
  access.assertDocLength(user("pro"), 27000);
  access.assertDocLength(null, doc.MAX_CHARS); // the local owner: no plan limits
  assert.equal(accounts.PLANS.pro.docMaxChars, doc.MAX_CHARS);
  assert.equal(doc.docChars({ beats: [{ text: "ab" }, { text: "cd" }] }), 5);
});

test("a long film stays varied: no shot like the one before, scenes spread out, searches and places not worn out", () => {
  const rows = [
    (i: number) => `In ${1800 + i * 3}, the bank in town printed a new kind of note.`,
    () => "Dollars passed from hand to hand, and nobody asked where they came from.",
    (i: number) => `The debt reached $${20 + i} billion that year.`,
    () => "The Treasury Building in Washington kept the records.",
    () => "Money changed what people could build.",
    (i: number) => `About ${10 + (i % 60)} percent of Americans paid in cash.`,
    () => "Families saved what they could, and the banks lent the rest.",
  ];
  const script = Array.from({ length: 40 }, (_, i) => rows.map((r) => r(i)).join(" ")).join("\n\n");
  let t = 0;
  const units = doc.sentences(script).map((s) => { const d = Math.max(1.5, s.split(" ").length * 0.33); const u = { text: s, start: t, end: t + d }; t += d + 0.3; return u; });
  const beats = doc.splitBeats(units);
  const plans = doc.planFilm(beats, { look: gold, title: "Money in America" });
  assert.ok(plans.length > 250, `${plans.length} shots`);
  for (let i = 1; i < plans.length; i++) {
    const cont = (plans[i].scene === "rail" || plans[i].scene === "bars") && plans[i - 2]?.scene !== plans[i].scene;
    if (!cont) assert.notEqual(doc.lookOf(plans[i]), doc.lookOf(plans[i - 1]), `shots ${i - 1} and ${i} look alike: ${doc.lookOf(plans[i])}`);
    const win = plans.slice(Math.max(0, i - 5), i + 1);
    if (!["photo", "evidence"].includes(plans[i].scene)) assert.ok(win.filter((q) => q.scene === plans[i].scene).length <= 2, `${plans[i].scene} three times in six shots at ${i}`);
  }
  const kinds = new Set(plans.map((p) => p.scene));
  for (const k of ["counter", "rail", "crowd", "satellite", "photo", "evidence"]) assert.ok(kinds.has(k as any), `the film uses ${k}`);
  const dives = plans.filter((p) => p.scene === "satellite").length;
  assert.ok(dives <= 2, `${dives} dives onto the Treasury Building`);
  const queries = plans.flatMap((p) => (p.imageQuery ? [p.imageQuery] : []));
  const most = Math.max(...Object.values(Object.groupBy(queries, (q) => q)).map((x) => x!.length));
  assert.ok(most <= queries.length / 6, `one search runs ${most} times of ${queries.length}`);
  const pics = plans.filter((p) => p.scene === "photo");
  assert.ok(new Set(pics.map((p) => `${p.props.focusX},${p.props.focusY}`)).size >= 4 && pics.some((p) => p.props.print) && pics.some((p) => p.props.grade), "photo camera moves and grades rotate");
  assert.ok(new Set(plans.filter((p) => p.scene === "evidence").map((p) => p.props.pan)).size >= 4, "evidence pans rotate");
});

// ---- a whole build with no network, no voice model ---------------------------------------------------

function stubFile(kind: "jpg" | "mp3" | "wav", out: string, seconds = 5) {
  const args = kind === "jpg" ? ["-f", "lavfi", "-i", "testsrc2=size=1600x900", "-frames:v", "1"] : ["-f", "lavfi", "-i", kind === "mp3" ? `sine=frequency=220:duration=${seconds}` : `anullsrc=r=24000:cl=mono`, ...(kind === "wav" ? ["-t", String(seconds)] : [])];
  execFileSync("ffmpeg", ["-v", "error", "-y", ...args, out]);
  return readFileSync(out);
}

test("make_documentary builds a checked, credited film from a 3-sentence script with stub assets", { timeout: 240_000 }, async () => {
  const jpg = stubFile("jpg", join(home, "stub.jpg")), mp3 = stubFile("mp3", join(home, "stub.mp3"), 30);
  const asked: string[] = [];
  find.net.sleep = async () => {};
  find.net.fetch = async (u: string) => {
    asked.push(u);
    if (u.startsWith("https://commons.wikimedia.org/")) return new Response(JSON.stringify({ query: { pages: {
      1: { title: "File:Lender desk 1950.jpg", index: 1, imageinfo: [{ mime: "image/jpeg", width: 2400, height: 1600, thumburl: "https://upload.wikimedia.org/a/1.jpg", descriptionurl: "https://commons.wikimedia.org/wiki/File:1", extmetadata: { LicenseShortName: { value: "Public domain" }, Artist: { value: "Unknown" } } }] },
      2: { title: "File:Not free.jpg", index: 2, imageinfo: [{ mime: "image/jpeg", width: 2400, height: 1600, thumburl: "https://upload.wikimedia.org/a/2.jpg", descriptionurl: "x", extmetadata: { LicenseShortName: { value: "CC BY-NC 2.0" } } }] },
      3: { title: "File:Bank lobby.jpg", index: 3, imageinfo: [{ mime: "image/jpeg", width: 2000, height: 1300, thumburl: "https://upload.wikimedia.org/a/3.jpg", descriptionurl: "https://commons.wikimedia.org/wiki/File:3", extmetadata: { LicenseShortName: { value: "CC BY-SA 4.0" }, Artist: { value: "A. Person" } } }] } } } }));
    if (u.includes("loc.gov/photos")) return new Response("blocked", { status: 403 });
    if (u.startsWith("https://images-api.nasa.gov/")) return new Response(JSON.stringify({ collection: { items: [] } }));
    if (u.includes("incompetech.com")) return new Response(mp3);
    if (u.startsWith("https://upload.wikimedia.org/") || u.includes("gibs.earthdata") || u.includes("nationalmap.gov")) return new Response(jpg);
    return new Response("not found", { status: 404 });
  };
  doc.voice.speak = async (lines, out) => {
    const spans: [number, number][] = [];
    let t = 0;
    for (const l of lines) { const d = Math.max(1.5, l.split(" ").length * 0.33); spans.push([t, t + d]); t += d + 0.3; }
    stubFile("wav", out, t);
    return { durationSec: t, lines: spans };
  };
  const a = doc.DocArgs.parse({ title: "Credit, explained", look: "documentary-gold", channel: "Coin Lessons",
    script: "The average balance on an American credit card is $6,500.\n\nAbout one dollar in five of that is interest you never had to pay.\n\nEvery lender in the country checks the same three numbers before they say yes to you." });
  await ops.createProject(doc.docProjectArgs("credit-test", a));
  const r = await doc.makeDocumentary("credit-test", a);

  // the longer sentences are split, so the bars and the picture beats come in more than one shot
  const ids = r.beats.map((b) => b.cartridgeId);
  assert.deepEqual(ids.slice(0, 2), ["doc-counter", "doc-bars"]);
  assert.ok(ids.slice(2, -1).length >= 1 && ids.slice(2, -1).every((c) => c === "doc-evidence" || c === "doc-photo"), ids.join());
  assert.ok(ids.includes("doc-photo"), "archive photos are given depth");
  assert.equal(ids.at(-1), "doc-title");
  assert.match(r.beats[0].why, /dollar amount/);
  assert.equal(r.beats[0].startSec, 0);
  for (const [i, b] of r.beats.entries()) {
    if (i) assert.equal(b.startSec, r.beats[i - 1].endSec, "shots are back to back");
    if (i < r.beats.length - 1) assert.ok(b.endSec - b.startSec >= 1.6 && b.endSec - b.startSec <= 4.8, `beat ${i}: ${b.endSec - b.startSec}s`);
  }
  const p = await ops.getProject("credit-test");
  const ev = p.tracks.animation.find((c) => c.cartridgeId === "doc-evidence" || c.cartridgeId === "doc-photo")!;
  assert.match(String(ev.props!.assetId), /^img-bank-lobby-/, "the free picture whose title matches the search");
  assert.equal(ev.props!.tag, "PHOTO · WIKIMEDIA COMMONS");
  assert.ok(!asked.includes("https://upload.wikimedia.org/a/2.jpg"), "the NC picture is never downloaded");
  const roles = p.tracks.audio.map((c) => c.role).sort();
  assert.deepEqual([...new Set(roles)], ["music", "voice"]);
  assert.equal(p.tracks.audio.find((c) => c.role === "voice")!.startFrame, 15, "the voice starts half a second in");
  assert.equal(r.check.errors.length, 0, r.check.errors.join("\n"));
  assert.equal(r.selfCheck.length, r.beats.length);
  assert.ok(r.selfCheck.every((s) => s.ok), JSON.stringify(r.selfCheck));
  assert.ok(existsSync(r.stills));
  const credits = readFileSync(r.credits, "utf8");
  assert.match(credits, /"Bank lobby" by A\. Person, CC BY-SA 4\.0, via Wikimedia Commons/);
  assert.match(credits, /Kevin MacLeod \(incompetech\.com\)\. Licensed under Creative Commons: By Attribution 4\.0/);
  assert.match(credits, /Narration: Kokoro text-to-speech, voice am_michael/);
  assert.ok(r.durationSec > 8 && r.durationSec < 20, `${r.durationSec}s`);
});

test("an agent's own beat plan is followed, with the heuristic filling the gaps", { timeout: 240_000 }, async () => {
  const a = doc.DocArgs.parse({ title: "Plan test", music: "none", endCard: false, beats: [
    { text: "Here is the vault.", place: { name: "Fort Knox", lat: 37.8833, lon: -85.9653 } },
    { text: "It holds about 147 million ounces of gold.", scene: "title" },
    { text: "Nobody outside has seen inside since 1974.", cartridgeId: "doc-counter", props: { from: 0, to: 147300000, prefix: "", label: "TROY OUNCES" } },
  ] });
  await ops.createProject(doc.docProjectArgs("plan-test", a));
  const r = await doc.makeDocumentary("plan-test", a, { selfCheck: false });
  assert.deepEqual(r.beats.map((b) => b.cartridgeId), ["doc-satellite", "doc-title", "doc-counter"]);
  const p = await ops.getProject("plan-test");
  assert.ok((p.tracks.animation[0].props!.plates as string[]).length >= 2, "plates fetched for the plan's place");
  assert.equal(p.tracks.animation.find((c) => c.cartridgeId === "doc-counter")!.props!.label, "TROY OUNCES");
  assert.equal(p.tracks.audio.filter((c) => c.role === "music").length, 0);
});

test("b-roll: a picture beat plays a credited archive film clip, graded in the evidence frame; with no film left, a still", { timeout: 240_000 }, async () => {
  const jpg = stubFile("jpg", join(home, "stub2.jpg")), film = join(home, "film.mp4");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=640x480:rate=25", "-t", "30", "-c:v", "libx264", "-pix_fmt", "yuv420p", film]);
  find.net.sleep = async () => {};
  find.net.media = () => film;
  find.net.fetch = async (u: string) => {
    const j = (v: unknown) => new Response(JSON.stringify(v));
    if (u.includes("archive.org/advancedsearch")) return j({ response: { docs: [{ identifier: "goldfilm" }] } });
    if (u.endsWith("/metadata/goldfilm")) return j({ metadata: { title: "Gold Mining in California", year: "1949", creator: "Unknown", subject: "gold; mining", licenseurl: "http://creativecommons.org/licenses/publicdomain/" },
      files: [{ name: "goldfilm.mp4", format: "h.264", width: "640", height: "480", length: "600" }] });
    if (u.startsWith("https://commons.wikimedia.org/")) return j(u.includes("filetype%3Avideo") ? { query: { pages: {} } } : { query: { pages: { 1: { title: "File:Bank vault 1930.jpg", index: 1, imageinfo: [{ mime: "image/jpeg", width: 2400, height: 1600, thumburl: "https://upload.wikimedia.org/b/1.jpg", descriptionurl: "https://commons.wikimedia.org/wiki/File:B", extmetadata: { LicenseShortName: { value: "Public domain" } } }] } } } });
    if (u.startsWith("https://upload.wikimedia.org/")) return new Response(jpg);
    if (u.startsWith("https://images-api.nasa.gov/")) return j({ collection: { items: [] } });
    return new Response("not found", { status: 404 });
  };
  const a = doc.DocArgs.parse({ title: "Gold", music: "none", endCard: false, broll: "video", beats: [
    { text: "Miners rushed west for gold.", imageQuery: "gold mining" },
    { text: "The banks followed them into the hills.", imageQuery: "bank vault" },
  ] });
  await ops.createProject(doc.docProjectArgs("broll-test", a));
  const r = await doc.makeDocumentary("broll-test", a, { selfCheck: false });
  find.net.media = (u: string) => u;
  const shots = (await ops.getProject("broll-test")).tracks.animation;
  assert.deepEqual(shots.map((s) => s.cartridgeId), ["doc-evidence", "doc-evidence"], "the photo scene becomes the evidence frame for footage");
  assert.match(String(shots[0].props!.assetId), /^vid-gold-mining-in-california-/);
  assert.equal(shots[0].props!.tag, "FILM · PRELINGER ARCHIVES");
  assert.equal(shots[0].props!.layout, "full");
  assert.match(String(shots[1].props!.assetId), /^img-bank-vault-1930-/, "the same film is not used twice: the next beat falls back to a still");
  assert.equal(r.check.errors.length, 0, r.check.errors.join("\n"));
  const html = readFileSync(join(home, "broll-test", "hf", "compositions", "doc-01.html"), "utf8");
  assert.match(html, /<div id="[\w-]+-img"><video id="[\w-]+-vid" class="clip" src="assets\/vid-[\w-]+\.mp4" data-start="0" data-duration="[\d.]+" muted playsinline><\/video><\/div>/);
  assert.match(html, /-img \{[^}]*grayscale\(1\)/, "the look's grade applies to the footage");
  assert.match(readFileSync(r.credits, "utf8"), /## Video footage\n- "Gold Mining in California" \(1949\) by Unknown, Public domain, via Internet Archive \(Prelinger Archives\)/);
  // stills only: no video search at all
  const b = doc.DocArgs.parse({ ...a, broll: "stills" });
  await ops.createProject(doc.docProjectArgs("stills-test", b));
  let searched = false;
  const was = find.net.fetch;
  find.net.fetch = async (u: string, i?: RequestInit) => { if (u.includes("archive.org") || u.includes("filetype%3Avideo")) searched = true; return was(u, i); };
  await doc.makeDocumentary("stills-test", b, { selfCheck: false });
  assert.equal(searched, false);
});

test("chapters become title cards in pauses of the voice, YouTube stamps and music that changes at each chapter", { timeout: 240_000 }, async () => {
  const said: { lines: string[]; gaps: number[] }[] = [];
  doc.voice.speak = async (lines, out, o: any) => {
    said.push({ lines, gaps: o.gaps });
    const spans: [number, number][] = [];
    let t = 0;
    for (const [i, l] of lines.entries()) { const d = Math.max(2, l.split(" ").length * 0.33); spans.push([t, t + d]); t += d + o.gaps[i]; }
    stubFile("wav", join(home, "v.wav"), t); execFileSync("cp", [join(home, "v.wav"), out]);
    return { durationSec: t, lines: spans };
  };
  const a = doc.DocArgs.parse({ title: "Money, in chapters", script: "Money is older than writing, and it has changed shape many times.\n\n## Paper\n\nPaper money began as a receipt for coins kept somewhere safe.\n\n## Plastic\n\nThen came cards, and the money stopped being something you could hold." });
  await ops.createProject(doc.docProjectArgs("chapters-test", a));
  const r = await doc.makeDocumentary("chapters-test", a, { selfCheck: false });
  assert.ok(!said[0].lines.some((l) => /Paper$|Plastic$|##/.test(l)), "headings are not read out");
  assert.equal(said[0].lines.length, 3);
  assert.deepEqual(said[0].gaps, [3.2, 3.2, 0.6], "a long pause before each chapter");
  const cards = r.beats.filter((b) => b.why === "chapter title");
  assert.deepEqual(cards.map((b) => b.text), ["Paper", "Plastic"]);
  const p = await ops.getProject("chapters-test");
  assert.deepEqual(cards.map((b) => p.tracks.animation.find((c) => c.id === b.shotId)!.props!.kicker), ["CHAPTER 1", "CHAPTER 2"]);
  for (const c of cards) assert.ok(c.endSec - c.startSec >= 2.5, `card ${c.text}: ${c.endSec - c.startSec}s`);
  assert.deepEqual(r.chapters.map((c) => c.title), ["Intro", "Paper", "Plastic"]);
  assert.equal(r.chapters[0].startSec, 0);
  assert.deepEqual(r.chapters.slice(1).map((c) => c.startSec), cards.map((c) => c.startSec));
  assert.equal(r.youtubeChapters.split("\n")[0], "0:00 Intro");
  assert.match(r.youtubeChapters, /^0:0\d Paper$/m);
  // the voice is silent under each card: the card starts after the line before it ends
  const vStart = p.tracks.audio.find((c) => c.role === "voice")!.startFrame / 30;
  assert.equal(vStart, 0.5);
  const music = p.tracks.audio.filter((c) => c.role === "music");
  assert.ok(music.length >= 3, "a bed per chapter");
  assert.ok(cards.every((c) => music.some((m) => Math.abs(m.startFrame / 30 - c.startSec) < 0.05)), "a new bed starts with each chapter card");
});
