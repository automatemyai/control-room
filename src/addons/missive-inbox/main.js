"use strict";
// The inbox add-on's main half as core loads it (manifest role "inbox"; src/main/addons.js mainOf): the user's own API
// token, the Inbox read with it, the Drafts tab's read, and Clear and Snooze. Core fills its Inbox slots from start().
const { createMissiveKey } = require("./key");
const { createMissiveWatch } = require("./watch");
const { createMissiveDrafts } = require("./drafts");
const { createMissiveRules } = require("./rules");

// deps: { dir (the app's data dir), config() (the user's config: its `missiveRules` names the rules that exist,
//         its `missiveRuleName` the username those rules match on),
//         fetch, onChange(), fake (dev snapshot), visible() (the Mac window is looked at), phone() (a phone is watching) }
// → { desk (the token's Settings calls; its view also lists the set-up Clear and Snooze actions, never a code word),
//     inbox (the watch: the snapshot's `inbox`), list() (its rows), drafts() (the Drafts tab's read, at most every
//     2 min), rules (Clear and Snooze: the user's own mail rules, fired by a code word, then the Inbox is read again) }
function start({ dir, config, fetch, onChange, fake, visible, phone }) {
  let watch = null, drafts = null, rules = null;
  const key = createMissiveKey({ dir,
    onChange: () => { onChange(); if (watch) watch.changed(); if (drafts) drafts.changed(); if (rules) rules.tokenChanged(); } });
  const desk = { ...key.desk, view: () => ({ ...key.desk.view(), rules: rules ? rules.ready() : [] }) };
  key.tokens.warm();
  watch = createMissiveWatch({ tokens: key.tokens, fetch, onChange, fake, visible, phone });
  drafts = createMissiveDrafts({ tokens: key.tokens, fetch, fake });
  rules = createMissiveRules({ dir, token: key.tokens, names: () => config().missiveRules, name: () => config().missiveRuleName, fetch, onChange, fake,
    reread: () => watch.tick({ force: true }), inInbox: (id) => watch.items().some((x) => x.id === id) });
  return { desk, inbox: watch, list: () => watch.items(), drafts: () => drafts.read(), rules };
}

module.exports = { start };
