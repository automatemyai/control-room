# Control Room

A Mac app that shows your Claude Code agents in one sidebar: who is working, who is waiting on you, and each one's
chat. Your iPhone can show the same thing.

## What you need

- A Mac with Apple silicon (M1 or newer), macOS 27 or newer (the tmux inside the app needs it).
- Your own Claude subscription. The app installs Claude Code for you if it is missing.

## Install

1. Download the newest `Control.Room-<version>.dmg` from
   [the latest release](https://github.com/automatemyai/control-room/releases/latest).
2. Open it and drag **Control Room** onto **Applications**.
3. Open Control Room from Applications. The first time, macOS says it cannot check the app (it is not signed with
   an Apple developer account). Open **System Settings › Privacy & Security**, scroll down to the line about
   Control Room, click **Open Anyway**, and type your Mac password.
4. Follow the setup page. It first asks how you use this Mac. Each step waits for your click: install Claude Code, sign in, let Control Room see your
   agents, start your keeper.

Or paste one line into Terminal. It downloads the same release, checks it, puts it in Applications and opens it, and
macOS does not ask for Open Anyway:

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/automatemyai/control-room/main/install.sh)"
```

For a Mac nobody sits at (no window; its agents show on your other Mac), end the line with ` -- no-window`. It then
asks a few yes-or-no questions in that Terminal window.

## Your keeper

The keeper is a Claude Code agent that looks after Control Room for you. Once the setup page finishes, it greets you
in the app and asks what you'd like to set up first. A good start is your projects: name them and it gives each one
its own agent in the sidebar. There is nothing to read and no terminal to open: tell it what you want ("add my other
project", "put it on my phone", "start my agents") and it does each step, asking you only for what only you can do.

## Updates

The app checks for a newer release by itself and shows **Update available**. Nothing restarts without your click.

## Building from source

Only if you want to change the app itself. You need Node 20.11 or newer and Xcode's command line tools.

1. Put this folder somewhere it can stay, inside your home folder and outside iCloud Drive.
2. Open Terminal in this folder and run `claude`.
3. Say: **set up Control Room**.
