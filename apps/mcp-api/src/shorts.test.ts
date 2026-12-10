import assert from "node:assert/strict";
import { test } from "node:test";
import { cardText, clipInfo, findMoments, scoreClip, wordsBetween } from "./agents.ts";

/** Words 0.3 s long, 0.08 s apart (about 2.6 words a second); each | is `pause` seconds of silence. */
function say(text: string, at = 0, pause = 1) {
  const out: { text: string; start: number; end: number }[] = [];
  for (const w of text.split(" ")) { if (w === "|") at += pause; else { out.push({ text: w, start: at, end: at + 0.3 }); at += 0.38; } }
  return out;
}
const body = "Most people pay the minimum on their card every month. That keeps the bank happy for years. Pay the biggest rate first and the whole thing shrinks much faster than you think. Then move to the next one and keep the same payment going until it is gone.";
const all = (t: ReturnType<typeof say>) => scoreClip(t, 0, t.length);

test("a clip that opens with a question and a number beats a slow, unfinished one", () => {
  const strong = all(say(`Why do 9 out of 10 people never pay off their debt? ${body}`));
  const weak = all(say(`and the weather was fine I suppose and we walked around the town for a while ${body.replace(/\.$/, "")} and then`));
  assert.ok(strong.score > weak.score + 25, `${strong.score} vs ${weak.score}`);
  assert.ok(strong.score <= 100 && weak.score >= 0);
  assert.match(strong.reason, /opens with a question and a number/i);
  assert.match(strong.reason, /ends on a full sentence/);
  assert.match(weak.reason, /mid-thought/);
  assert.match(weak.reason, /stops mid-sentence/);
});

test("dead air and the wrong length cost points, and the reason says so", () => {
  const tight = all(say(`Why do 9 out of 10 people never pay off their debt? ${body}`));
  const gappy = all(say(`Why do 9 out of 10 people never pay off their debt? | | ${body}`, 0, 1.5));
  assert.ok(gappy.score < tight.score);
  assert.match(gappy.reason, /3\.\d s pause/);
  const tiny = all(say("Why do 9 out of 10 people never pay off their debt? Because nobody shows them how."));
  assert.match(tiny.reason, /outside 20 to 60 s/);
});

test("every clip gets a title, a description and hashtags from its own words", () => {
  const m = all(say(`Why do 9 out of 10 people never pay off their debt? ${body}`));
  assert.equal(m.title, "Why do 9 out of 10 people never pay off their debt?");
  assert.ok(m.description.startsWith("Why do 9 out of 10"));
  assert.ok(m.hashtags.includes("#shorts") && m.hashtags.length >= 2 && m.hashtags.every((h) => /^#[a-z]+$/.test(h)));
  const long = clipInfo([], ["Nobody understood better than Nancy Reagan the importance of pursuing treatments that hold promise, and we know it."]);
  assert.ok(long.title.length <= 70 && !long.title.endsWith("…"), long.title);
  assert.equal(clipInfo([], ["Yeah, well, how do you get to where you are?"]).title, "How do you get to where you are?");
  assert.equal(cardText("Nobody understood better than Nancy Reagan the importance of pursuing treatments"), "Nobody understood better than Nancy Reagan");
  assert.equal(cardText("Why do 9 out of 10 people never pay?"), "Why do 9 out of 10 people never pay?");
});

test("the caller's own picks are snapped to whole words", () => {
  const t = say(`Why do 9 out of 10 people never pay off their debt? ${body}`);
  const [from, to] = wordsBetween(t, 0.5, 6.1)!;
  assert.ok(t[from].start >= 0.25 && t[to - 1].end <= 6.35);
  assert.equal(wordsBetween(t, 500, 600), null);
});

test("the finder keeps clips between 20 and 60 s, best first, never overlapping", () => {
  const talk = [
    ...say(`So anyway that was the intro and we kept talking for a bit about nothing much at all today.`),
    ...say(`Why do 9 out of 10 people never pay off their debt? ${body}`, 10),
    ...say(`and then it went on and on ${body}`, 45),
    ...say(`The biggest mistake is paying the smallest card first. ${body}`, 80),
  ];
  const m = findMoments(talk, { count: 3 });
  assert.ok(m.length >= 2);
  assert.ok(m.every((x) => x.end - x.start >= 19.5 && x.end - x.start <= 60.5 && !/^(and|so) /i.test(x.hook)));
  assert.ok(m.every((x, i) => i === 0 || m[i - 1].end <= x.start));
  assert.ok(m.some((x) => /^Why do 9/.test(x.hook)));
});
