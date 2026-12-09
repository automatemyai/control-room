# What's new

For the keeper: what each version changed, newest first, one `## <version>` heading per release (package.json's
version). Each line starts with the part it touches in brackets: `[everyone]`, `[accounts]`, `[settings]`,
`[self-clear]`, `[lean start]`, `[phone]`, or `[addon:<folder>]` (its folder name under `src/addons/`). A version whose
changes no user sees says `- [everyone] Fixes only.` (`test/whatsnew.test.js` holds this file to that shape.)
New setup steps are not listed here: self-check's "Setup steps from updates" row brings those (README § After an update).

How to brief: README § What's new.

## 0.1.13
- [everyone] After an update, your keeper tells you what changed that touches you, once.

## 0.1.12
- [settings] Settings pages use fewer words.
- [lean start] The files your agents read at every start can each have a size cap; self-check says when one grows past it.

## 0.1.11
- [accounts] The Accounts screen is one list.
- [everyone] Notices on the left rail come as one card.

## 0.1.10
- [settings] Settings opens as its own window on the Mac, with on/off switches.
- [everyone] Fixes to clearing an agent and to relaunching the app.

## 0.1.9
- [accounts] Switching accounts skips agents already ready, and answers Claude's "account moved" prompt for you.

## 0.1.8
- [accounts] Account switch handles large sign-ins; you can add an account.
