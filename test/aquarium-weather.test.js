"use strict";
// Local weather in the aquarium (SPEC "Themes" › Weather): the NWS observation read into sky, rain, storm and wind;
// cloud only ever dims; main's poll keeps the last good reading until it is 3 h old; the water's rain, lightning and
// wind; the mail app's window dims its shafts in quarters; every door loads the rules.
const test = require("node:test");
const assert = require("node:assert/strict");
require("../src/lib/aquarium").setAssign(require("./fixtures/fish.json"));   // config fish, as the sample roster has it
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const A = require("../src/lib/aquarium");
const Wt = require("../src/lib/aquariumwater");
const Wx = require("../src/lib/aquariumweather");
const { WeatherWatch, urlOf, HEADERS } = require("../src/main/weatherwatch");

const ROOT = path.join(__dirname, "..", "src");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const NOW = Date.parse("2026-11-14T15:40:00Z");
// The body measured at one station 2026-11-14 15:30Z (trimmed to the fields read; precipitationLastHour was absent).
const CLEAR = { timestamp: "2026-11-14T15:30:00+00:00", textDescription: "Clear", cloudLayers: [{ base: { value: null }, amount: "CLR" }],
  windSpeed: { unitCode: "wmoUnit:km_h-1", value: 11.16 }, presentWeather: [], icon: "https://api.weather.gov/icons/land/day/skc?size=medium" };

// ---------- reading an observation ----------
test("the measured clear morning reads as a clear sky, no rain, its wind in km/h", () => {
  assert.deepEqual(Wx.weatherOf(CLEAR, NOW), { at: Date.parse(CLEAR.timestamp), sky: 0, rain: 0, storm: false, wind: 11.16 });
});

test("cloud layers: the thickest wins; with none, the words say it", () => {
  const sky = (o) => Wx.weatherOf({ timestamp: CLEAR.timestamp, ...o }, NOW).sky;
  assert.equal(sky({ cloudLayers: [{ amount: "FEW" }, { amount: "OVC" }, { amount: "SCT" }] }), 1);
  assert.equal(sky({ cloudLayers: [{ amount: "BKN" }] }), 0.75);
  assert.equal(sky({ textDescription: "Mostly Cloudy" }), 0.75);
  assert.equal(sky({ textDescription: "Partly Cloudy" }), 0.5);
  assert.equal(sky({ textDescription: "Overcast" }), 1);
  assert.equal(sky({ textDescription: "Cloudy" }), 1);
  assert.equal(sky({ textDescription: "Sunny" }), 0);
  assert.equal(sky({ textDescription: "Fog/Mist", cloudLayers: [{ amount: "FEW" }] }), 0.9, "fog hides the sun");
  assert.equal(sky({ textDescription: "Haze", cloudLayers: [{ amount: "VV" }] }), 1);
});

test("rain, a thunderstorm and frozen rain", () => {
  const of = (text, pw = []) => Wx.weatherOf({ timestamp: CLEAR.timestamp, textDescription: text, presentWeather: pw }, NOW);
  const ts = of("Thunderstorms and Rain");
  assert.equal(ts.storm, true); assert.ok(ts.rain >= 0.65); assert.equal(ts.sky, 1, "rain with no cloud word: a closed sky");
  assert.equal(of("Light Rain").rain, 0.35);
  assert.equal(of("Rain").rain, 0.65);
  assert.equal(of("Heavy Rain").rain, 1);
  assert.equal(of("Drizzle").rain, 0.35);
  assert.equal(of("Light Rain and Snow").rain, 0.175, "frozen: half");
  assert.ok(of("Snow").rain > 0 && of("Snow").rain < 0.65);
  assert.equal(of("Cloudy", [{ intensity: "heavy", weather: "rain", rawString: "+RA" }]).rain, 1, "presentWeather counts too");
  assert.equal(of("Thunderstorms in Vicinity").storm, true);
});

test("missing fields never throw; unreadable or stale is no reading", () => {
  assert.equal(Wx.weatherOf(null, NOW), null);
  assert.equal(Wx.weatherOf({}, NOW), null, "no time");
  assert.equal(Wx.weatherOf({ timestamp: CLEAR.timestamp }, NOW), null, "nothing about the sky");
  const bare = Wx.weatherOf({ timestamp: CLEAR.timestamp, textDescription: "Clear", cloudLayers: null, windSpeed: null, presentWeather: null }, NOW);
  assert.deepEqual(bare, { at: Date.parse(CLEAR.timestamp), sky: 0, rain: 0, storm: false, wind: null });
  assert.equal(Wx.weatherOf({ ...CLEAR, windSpeed: { unitCode: "wmoUnit:km_h-1", value: null } }, NOW).wind, null);
  assert.equal(Wx.weatherOf({ ...CLEAR, windSpeed: { unitCode: "wmoUnit:m_s-1", value: 5 } }, NOW).wind, 18);
  assert.ok(Wx.weatherOf(CLEAR, Date.parse(CLEAR.timestamp) + Wx.STALE_MS));
  assert.equal(Wx.weatherOf(CLEAR, Date.parse(CLEAR.timestamp) + Wx.STALE_MS + 1), null, "over 3 h old");
});

// ---------- light and wind ----------
test("cloud only dims: the light factor is never over 1 and falls as the sky closes", () => {
  for (const c of [0.55, 0.8, 1]) {
    let was = Infinity;
    for (let s = 0; s <= 1.0001; s += 0.05) {
      const f = Wx.lightFactor(c, s);
      assert.ok(f <= 1 && f >= 0.25 * 0.55 - 1e-9, `${c} ${s} → ${f}`);
      if (c === 1) { assert.ok(f <= was + 1e-12, "monotonic"); was = f; }
    }
  }
  assert.equal(Wx.lightFactor(0.55, 0), 1, "clear: no passing cloud");
  assert.equal(Wx.lightFactor(0.55, 1), 0.25, "overcast: a quarter, no wobble");
  assert.equal(Wx.lightFactor(0.6, 0.5), 0.625 * 0.6, "half cloud: the old wobble drifts over it");
  assert.equal(Wx.lightFactor(2, 0), 1);
});

test("wind strengthens the current by at most half", () => {
  assert.equal(Wx.windK(null), 1); assert.equal(Wx.windK(0), 1); assert.equal(Wx.windK(20), 1.25);
  assert.equal(Wx.windK(40), 1.5); assert.equal(Wx.windK(200), 1.5); assert.equal(Wx.windK(-5), 1);
});

test("the mail app's window: the sky dims its shafts in quarters", () => {
  assert.equal(Wx.dimOf(null), 1);
  assert.equal(Wx.dimOf({ sky: 0.1 }), 1);
  assert.equal(Wx.dimOf({ sky: 0.9 }), 0.25);
  assert.equal(Wx.dimOf({ sky: 0.5 }), 0.625);
});

// ---------- main's poll ----------
function watch(answers, now = { t: NOW }) {
  const logs = [], seen = [];
  let changes = 0, i = 0;
  const w = new WeatherWatch({ station: "KXYZ", now: () => now.t, log: (l) => logs.push(l), onChange: () => changes++,
    fetch: async (url, opts) => { seen.push({ url, opts }); const a = answers[Math.min(i++, answers.length - 1)];
      if (a instanceof Error) throw a; return { ok: a.status === 200, status: a.status, json: async () => a.body }; } });
  return { w, logs, seen, now, changes: () => changes };
}

test("main reads the configured station with a generic client name, every 15 min, and keeps the last good reading", async () => {
  const r = watch([{ status: 200, body: { properties: CLEAR } }, new Error("offline"), { status: 503, body: {} }]);
  await r.w.poll();
  assert.equal(r.seen[0].url, "https://api.weather.gov/stations/KXYZ/observations/latest"); assert.equal(urlOf("KORD"), "https://api.weather.gov/stations/KORD/observations/latest");
  assert.deepEqual(r.seen[0].opts.headers, HEADERS); assert.equal(HEADERS["User-Agent"], "control-room-aquarium");
  assert.equal(r.w.view().sky, 0); assert.equal(r.changes(), 1);
  await r.w.poll(); assert.equal(r.seen.length, 1, "not again within 15 min");
  r.now.t += 15 * 60 * 1000; await r.w.poll();
  assert.equal(r.w.view().sky, 0, "a failed read keeps the last good one"); assert.deepEqual(r.logs, ["weather: offline"]);
  r.now.t += 15 * 60 * 1000; await r.w.poll();
  r.now.t += 15 * 60 * 1000; await r.w.poll();
  assert.deepEqual(r.logs, ["weather: offline", "weather: weather.gov answered 503"], "one line per new failure");
  r.now.t = Date.parse(CLEAR.timestamp) + Wx.STALE_MS + 1; const before = r.changes(); await r.w.poll();
  assert.equal(r.w.view(), null, "3 h old: no reading"); assert.equal(r.changes(), before + 1, "and the windows are told");
});

test("a stale or unreadable observation is never taken; the dev snapshot never fetches", async () => {
  const r = watch([{ status: 200, body: { properties: { ...CLEAR, timestamp: "2026-11-14T08:00:00Z" } } }]);
  await r.w.poll();
  assert.equal(r.w.view(), null); assert.match(r.logs[0], /unreadable or stale/);
  const f = new WeatherWatch({ fake: true, now: () => NOW, fetch: () => { throw new Error("fetched"); }, log() {} });
  await f.poll(); assert.equal(f.view(), null);
  const off = new WeatherWatch({ station: "", now: () => NOW, fetch: () => { throw new Error("fetched"); }, log() {} });
  await off.poll(); assert.equal(off.view(), null, "no station set: never fetches, the tank draws plain");
});

test("main hands the reading to the snapshot and to the mail app's sheet; both pages load the rules before the scene", () => {
  const main = read("main", "main.js");
  assert.match(main, /weather: weatherWatch \? weatherWatch\.view\(\) : null/);
  assert.match(main, /weather: \(\) => \(weatherWatch \? weatherWatch\.view\(\) : null\)/);
  assert.match(main, /weatherWatch = createWeatherWatch\(\{ onChange: schedulePush, fake: !!devSnapshot\.snapshotMode\(\) \}\)/);
  assert.match(read("renderer", "inboxshim.js"), /aquaWeather = w && \[w\.sky, w\.rain\]/);
  assert.match(read("renderer", "themer.js"), /return \{ flush: f, broadcasts: b, limit, tank, weather, lead \}/);
  for (const [page, tag] of [["renderer", '<script src="../lib/aquariumweather.js"></script>'], ["phone", '<script src="/lib/aquariumweather.js"></script>']]) {
    const html = read(page, "index.html"), at = html.indexOf(tag);
    assert.ok(at > 0, page); assert.ok(at < html.indexOf("themer.js"), `${page}: before the themer loads the scene`);
  }
});

// ---------- the water ----------
function fakeCanvas() {
  const calls = [];
  const g = { globalAlpha: 1, globalCompositeOperation: "source-over", fillStyle: "",
    setTransform() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, putImageData() {},
    clearRect() { calls.push({ op: "clear" }); },
    fill() { calls.push({ op: "fill", a: g.globalAlpha }); },
    fillRect() { calls.push({ op: "rect", a: g.globalAlpha }); },
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    createPattern: () => ({}), createLinearGradient: () => ({ addColorStop() {} }) };
  return { width: 0, height: 0, style: { cssText: "", opacity: "" }, calls, getContext: () => g, remove() {} };
}
function rig({ wx = null, reduced = false, phone = false, W = 1000 } = {}) {
  const inserted = [];
  const sb = { document: { createElement: () => fakeCanvas() }, performance: { now: () => 0 }, CRWeather: Wx };
  sb.globalThis = sb;
  vm.runInNewContext(read("renderer", "themes", "aquarium", "water.js"), sb);
  const S = { Wt, t: 0, W, H: 600, floorY: 570, P: A.PALETTE.dark, reduced, phone, quiet: false, wx,
    insert: (c) => inserted.push(c), light: () => Wt.lightOf(12, 0), muted: () => S.quiet, weather: () => S.wx,
    fish: new Map(), bubbles: [], D: { bubble() {} },
    addBubble: (x, y, r, v, q) => { if (S.bubbles.length < 120) S.bubbles.push({ x, y, r, v, w: 0, burst: !q, span: Math.max(200, y) }); },
    sandLift: () => 0, avoid: () => [], ventOff: () => true, canGulp: () => false, nestSide: () => -1, plants: () => [], personalityOf: A.personalityOf };
  const wat = sb.AquaWater.create(S);
  wat.resize();
  const [shaftCv, netCv] = inserted;
  const tick = (sec, dt = 1 / 30) => { for (let i = 0; i < Math.round(sec / dt); i++) { S.t += dt; wat.step(dt); wat.draw(); } };
  return { S, wat, shaftCv, netCv, tick };
}

test("overcast dims the net to a quarter of a clear sky's; no reading keeps the old passing cloud", () => {
  const clear = rig({ wx: { sky: 0, rain: 0, storm: false, wind: null } }), grey = rig({ wx: { sky: 1, rain: 0, storm: false, wind: null } }), none = rig();
  for (const r of [clear, grey, none]) r.wat.draw();
  const op = (r) => Number(r.netCv.style.opacity), cap = Number(A.PALETTE.dark.caustic.match(/[\d.]+/g)[3]);
  assert.equal(op(clear), Number(cap.toFixed(3)));
  assert.ok(Math.abs(op(grey) - cap * 0.25) < 0.001);
  assert.ok(Math.abs(op(none) - cap * Wt.cloud(0)) < 0.001);
});

test("rain fizzes in as quiet bubbles that dive below the surface and rise back; capped; none when still or limited", () => {
  const r = rig({ wx: { sky: 1, rain: 1, storm: false, wind: 0 } });
  let one = null;
  while (!one) { r.tick(1 / 30); one = r.S.bubbles.find((q) => q.rain); }
  const y0 = one.y;
  let deepest = 0, popped = false;
  for (let i = 0; i < 30 * 20 && !popped; i++) { r.tick(1 / 30); deepest = Math.max(deepest, one.y); popped = !r.S.bubbles.includes(one); }
  assert.ok(y0 <= 14 && deepest > 35 && deepest - y0 > 25 && deepest < 140, `from ${y0} dives to ${deepest}`);
  assert.ok(popped, "and rises back to pop at the surface");
  const r2 = rig({ wx: { sky: 1, rain: 1, storm: false, wind: 0 } });
  r2.tick(1);
  const drops = r2.S.bubbles.filter((q) => q.rain);
  assert.ok(drops.length >= 8 && drops.length <= 16, `${drops.length} in a second on a 1000 px tank`);
  assert.ok(drops.every((q) => !q.burst), "never a burst");
  r.tick(20);
  assert.ok(r.S.bubbles.filter((q) => q.rain).length <= 60, "at most 60 at once");
  for (const opt of [{ reduced: true }, { quiet: true }]) {
    const s = rig({ reduced: !!opt.reduced, wx: { sky: 1, rain: 1, storm: false, wind: 0 } });
    s.S.quiet = !!opt.quiet; s.tick(2);
    assert.equal(s.S.bubbles.length, 0, JSON.stringify(opt));
  }
  const phone = rig({ phone: true, W: 400, wx: { sky: 1, rain: 1, storm: false, wind: 0 } }); phone.tick(2);
  assert.ok(phone.S.bubbles.length <= 8, "the phone: half the rate on a narrow tank");
});

test("a thunderstorm flickers: a flash draws one wash at 0.8 of a ray and no shafts", () => {
  const r = rig({ wx: { sky: 1, rain: 0.65, storm: true, wind: 0 } });
  let washes = 0;
  for (let i = 0; i < 30 * 80; i++) {
    r.S.t += 1 / 30; r.wat.draw();
    const c = r.shaftCv.calls; if (!c.length) continue;
    const last = c.slice(c.lastIndexOf(c.findLast((x) => x.op === "clear")));
    const rects = last.filter((x) => x.op === "rect");
    if (rects.length) { washes++; assert.equal(rects.length, 1); assert.ok(rects[0].a <= 0.8 + 1e-9); assert.equal(last.filter((x) => x.op === "fill").length, 0); }
    c.length = 0;
  }
  assert.ok(washes >= 2, `${washes} flash frames in 80 s`);
  assert.ok(r.wat.stats().flashes >= 1);
  const calm = rig({ wx: { sky: 1, rain: 0.65, storm: false, wind: 0 } });
  for (let i = 0; i < 30 * 80; i++) { calm.S.t += 1 / 30; calm.wat.draw(); }
  assert.equal(calm.wat.stats().flashes, 0);
});

test("wind strengthens the current, eased in over about 20 s", () => {
  const r = rig({ wx: { sky: 0, rain: 0, storm: false, wind: 40 } });
  r.tick(1); const early = r.wat.weather().windK;
  r.tick(60); const late = r.wat.weather().windK;
  assert.ok(early > 1 && early < 1.1, `${early}`); assert.ok(late > 1.45 && late <= 1.5, `${late}`);
  const c = Wt.water(r.S.t), cur = r.wat.current();
  assert.ok(Math.abs(cur.cx - c.cx * late) < 0.05 * Math.abs(c.cx) + 1e-6);
});
