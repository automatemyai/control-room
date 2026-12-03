"use strict";
// Where he is (lib/presence.js; ruled 2026-11-05 10:45 PM CST: the away card fired while he was on the phone).
const test = require("node:test");
const assert = require("node:assert/strict");
const { notePhone, phoneLooking, presence, PHONE_IDLE_MS, PHONE_STALE_MS, MAC_IDLE_MS } = require("../src/lib/presence");

const NOW = 1_800_000_000_000;
const MIN = 60 * 1000;

test("phone in use + Mac idle 30 minutes = present, since = now", () => {
  const phone = notePhone(null, { visible: true, ago: 20 * 1000 }, NOW);
  const p = presence({ macIdleMs: 30 * MIN, phone, now: NOW });
  assert.equal(p.macAway, true);
  assert.equal(p.phone, true);
  assert.equal(p.away, false);
  assert.equal(p.since, NOW);
});

test("both idle past the threshold = away, since = the later of the two last inputs", () => {
  const phone = notePhone(null, { visible: true, ago: 12 * MIN }, NOW);
  const p = presence({ macIdleMs: 30 * MIN, phone, now: NOW });
  assert.equal(p.away, true);
  assert.equal(p.since, NOW - 12 * MIN, "the phone's last touch, not the Mac's idle start");
  const q = presence({ macIdleMs: 8 * MIN, phone, now: NOW });
  assert.equal(q.since, NOW - 8 * MIN, "the Mac's last input when it is later");
  assert.equal(presence({ macIdleMs: 30 * MIN, phone, appAt: NOW - 6 * MIN, now: NOW }).since, NOW - 6 * MIN, "a tap in the app counts");
});

test("Mac in use = present whatever the phone does; locked = away from the Mac", () => {
  assert.equal(presence({ macIdleMs: 10_000, now: NOW }).away, false);
  assert.equal(presence({ macIdleMs: MAC_IDLE_MS - 1, now: NOW }).macAway, false);
  assert.equal(presence({ macIdleMs: 0, locked: true, now: NOW }).away, true);
  const phone = notePhone(null, { visible: true, ago: 0 }, NOW);
  assert.equal(presence({ macIdleMs: 0, locked: true, phone, now: NOW }).away, false, "locked Mac, phone in hand");
});

test("a hidden phone page is not looking, however recent the touch", () => {
  let phone = notePhone(null, { visible: true, ago: 0 }, NOW);
  phone = notePhone(phone, { visible: false, ago: 1000 }, NOW + 1000);
  assert.equal(phoneLooking(phone, NOW + 1000), false);
  const p = presence({ macIdleMs: 20 * MIN, phone, now: NOW + 1000 });
  assert.equal(p.away, true);
  assert.equal(p.since, NOW, "gone since his last touch");
});

test("a visible page with no touch for 5 minutes, or no report for 100 s, is not looking", () => {
  const phone = notePhone(null, { visible: true, ago: PHONE_IDLE_MS }, NOW);
  assert.equal(phoneLooking(phone, NOW), false, "lying on the table, screen on");
  const fresh = notePhone(null, { visible: true, ago: 0 }, NOW);
  assert.equal(phoneLooking(fresh, NOW + PHONE_STALE_MS - 1), true);
  assert.equal(phoneLooking(fresh, NOW + PHONE_STALE_MS), false, "the page went away without saying so");
  assert.equal(phoneLooking(notePhone(null, { visible: true, ago: null }, NOW), NOW), false, "no input known");
});

test("a reload or reconnect keeps presence: input never moves backward, a short gap in reports is fine", () => {
  let phone = notePhone(null, { visible: true, ago: 0 }, NOW);
  // The page reloads (or the Mac restarts and the page reports again): it knows its last input from the phone.
  phone = notePhone(phone, { visible: true, ago: 60_000 }, NOW + 60_000);
  assert.equal(phone.inputAt, NOW, "kept: the later report knows the same touch");
  phone = notePhone(phone, { visible: true, ago: null }, NOW + 70_000);
  assert.equal(phone.inputAt, NOW, "a report that knows less never makes him older");
  assert.equal(phoneLooking(phone, NOW + 70_000 + 90_000), true, "a 90 s drop in reports keeps him present");
  // A Mac restart: no phone state at all until the page's first report, which restores it.
  const restored = notePhone(null, { visible: true, ago: 30_000 }, NOW);
  assert.equal(presence({ macIdleMs: 40 * MIN, phone: restored, now: NOW }).away, false);
  assert.equal(notePhone(null, { visible: true, ago: -5 }, NOW).inputAt, 0, "a bad ago is ignored");
});
