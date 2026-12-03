"use strict";
// Where the user is (SPEC "Phone · Lock-screen alerts", "While you were away"; ruled 2026-11-05 10:45 PM CST: the card
// fired while the user had been on the phone the whole time). The user has two doors: the Mac and the phone app. The user is AWAY only
// when neither shows the user: the Mac locked or 5 minutes without keyboard or mouse input, AND the phone app not in use.
// The phone is in use while its page is visible, still beating (the page reports every 30 s and on the user's input), and
// The user's last touch, key or send there was under 5 minutes ago. A hidden page is not looking.
// "Gone since" is the later of the user's last input on either door, never the Mac's idle start while the phone was busy.
// Pure; main's alertwatch.js keeps the phone's reports and asks this once a second.

const MAC_IDLE_MS = 5 * 60 * 1000;    // the Mac: no input this long (or locked) = not there
const PHONE_IDLE_MS = 5 * 60 * 1000;  // the phone: no touch, key or send this long = not there
const PHONE_STALE_MS = 100 * 1000;    // no report this long (closed, killed, out of signal) = the page is gone (the visible page
                                      // reports every 30 s: phone/away.js BEAT_MS)

// A report from the phone page → the phone's kept state. visible: the page is in front. ago: ms since the user's last input
// on the phone (its own clock, so no clock skew), or null when it has none. Input only ever moves forward: a reload
// or a reconnect that knows less never makes the user look older.
function notePhone(prev, { visible, ago } = {}, now) {
  const p = prev || { visible: false, beatAt: 0, inputAt: 0 };
  const at = Number.isFinite(ago) && ago >= 0 ? now - ago : null;
  return { visible: !!visible, beatAt: now, inputAt: at !== null ? Math.max(p.inputAt || 0, Math.min(at, now)) : p.inputAt || 0 };
}

// The phone app is in use now.
function phoneLooking(phone, now) {
  return !!phone && phone.visible && now - (phone.beatAt || 0) < PHONE_STALE_MS && now - (phone.inputAt || 0) < PHONE_IDLE_MS;
}

// macIdleMs: ms since the Mac's last keyboard or mouse input; locked: its screen is locked; phone: notePhone's state;
// appAt: the user's last click or tap in the app (cr:activity, either door). → { macAway, phone, away, since }
// since: when the user was last seen on either door (the away card's "since").
function presence({ macIdleMs = 0, locked = false, phone = null, appAt = 0, now }) {
  const macAway = !!locked || (Number.isFinite(macIdleMs) && macIdleMs >= MAC_IDLE_MS);
  const looking = phoneLooking(phone, now);
  const macAt = now - (Number.isFinite(macIdleMs) ? Math.max(0, macIdleMs) : 0);
  const since = Math.max(macAt, (phone && phone.inputAt) || 0, appAt || 0);
  return { macAway, phone: looking, away: macAway && !looking, since: looking ? now : since };
}

module.exports = { MAC_IDLE_MS, PHONE_IDLE_MS, PHONE_STALE_MS, notePhone, phoneLooking, presence };
