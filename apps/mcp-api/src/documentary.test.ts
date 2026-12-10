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
  assert.equal(t.scene, "timeline"); assert.equal(t.props.end, "1946"); assert.deepEqual(t.props.marks, [{ ago: 52, label: "1974" }]);
  const p = pick("The count is kept at the Treasury Building.");
  assert.equal(p.scene, "satellite"); assert.equal(p.place!.lat, 38.8985);
  const r = pick("Scores run from 300 to 850, according to FICO.");
  assert.equal(r.scene, "news"); assert.equal((r.props.a as any).value, 300);
  const rec = pick("According to the Federal Reserve, 46 percent of adults carried a balance in 2023 and 12 percent missed a payment.");
  assert.equal(rec.scene, "record"); assert.equal(rec.props.title, "Federal Reserve"); assert.ok((rec.props.rows as any[]).length >= 2);
  const e = pick("Most lenders look at it before they say yes.");
  assert.equal(e.scene, "evidence"); assert.equal(e.imageQuery, "bank lobby customers"); assert.equal(e.props.heading, "Most lenders look at it before they say yes");
  assert.equal(pick("It is $500.", "counter").scene, "evidence", "never two counters in a row");
  assert.equal(doc.headline("Numbers this big stop meaning anything, so in the next eight minutes we will take this one apart.").length <= 49, true);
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
  assert.ok(ids.slice(2, -1).length >= 1 && ids.slice(2, -1).every((c) => c === "doc-evidence"), ids.join());
  assert.equal(ids.at(-1), "title-card");
  assert.match(r.beats[0].why, /dollar amount/);
  assert.equal(r.beats[0].startSec, 0);
  for (const [i, b] of r.beats.entries()) {
    if (i) assert.equal(b.startSec, r.beats[i - 1].endSec, "shots are back to back");
    if (i < r.beats.length - 1) assert.ok(b.endSec - b.startSec >= 1.6 && b.endSec - b.startSec <= 4.8, `beat ${i}: ${b.endSec - b.startSec}s`);
  }
  const p = await ops.getProject("credit-test");
  const ev = p.tracks.animation.find((c) => c.cartridgeId === "doc-evidence")!;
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
  assert.deepEqual(r.beats.map((b) => b.cartridgeId), ["doc-satellite", "title-card", "doc-counter"]);
  const p = await ops.getProject("plan-test");
  assert.ok((p.tracks.animation[0].props!.plates as string[]).length >= 2, "plates fetched for the plan's place");
  assert.equal(p.tracks.animation.find((c) => c.cartridgeId === "doc-counter")!.props!.label, "TROY OUNCES");
  assert.equal(p.tracks.audio.filter((c) => c.role === "music").length, 0);
});
