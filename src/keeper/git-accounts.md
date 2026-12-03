# Git accounts: one GitHub account per project folder

For the keeper, never shown to the user. Offer this when the user has more than one project in Control Room and the
projects belong to different GitHub accounts (work and personal, say). Without it, every push from every folder goes
out as whichever account `gh` has active, so a personal project can push as the work account, or fail.

**Ask first.** A sign-in is the user's: they run `gh auth login` themselves, in their own terminal. Never ask for a
password, a code or a token, and never print one.

## What happens without a lock

- `gh auth status` lists every account signed in on this Mac and marks one **active**.
- With `gh` as git's credential helper (`gh auth setup-git`), a push gets the ACTIVE account's token, whatever the
  folder.
- A username in the remote URL (`https://<name>@github.com/...`) does NOT pick the account: `gh`'s helper answers
  only for the active account and returns nothing for another name (measured with gh 2.96).

## The lock

In each project folder's OWN git config (local, not global), clear the inherited helper, then add one that always
hands over that account's token:

```
git -C "<project folder>" config --local --replace-all credential.https://github.com.helper ''
git -C "<project folder>" config --local --add credential.https://github.com.helper '!f(){ test "$1" = get && echo username=<account> && echo "password=$(gh auth token -u <account>)"; }; f'
```

The empty first entry stops the global `gh` helper for this folder only; other folders keep theirs. `gh auth token
-u <account>` reads that account's token from the keychain, so nothing secret is written to the config.

## Steps

1. Ask which GitHub account owns each project. Run `gh auth status`; any missing account, they sign in with
   `gh auth login` (it adds an account; it does not sign the other one out).
2. Test before saving, read-only: in the folder, run `git ls-remote origin HEAD` with the two helper lines passed as
   `git -c credential.helper= -c 'credential.helper=<the line>'`. Exit 0 = that account can reach the repo. A
   failure usually means the repo lives under an account or organization that account cannot see: tell them, and
   ask whether to move the repo or pick the other account. Never move a repo without their yes.
3. With their yes, write the two lines. Read back with `git -C "<folder>" config --local --get-all
   credential.https://github.com.helper` and repeat step 2's test without the `-c` flags.
4. Tell them, in one line per folder, which account that folder now pushes as, and that switching `gh`'s active
   account no longer changes it.

If the project has its own push rules (a team that pushes through one agent, say), ask that agent's owner before
changing how its folder signs in.
