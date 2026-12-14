# Files and pictures in chat: how an agent shows one

For the keeper, never shown to the user. Any agent can put a file or a picture under its reply as a card the user
opens in Control Room, on the Mac and on the phone. **No agent has to be told how** (ruled 2026-12-14: Control Room
reads what an agent does on its own, so add nothing to a project's or the user's `CLAUDE.md` for this). Your part is
only to remove an old workaround (below) and to check it.

## What Control Room reads, each on its own

1. **The file tool** (`SendUserFile`): the files it names, with or without a caption. A path written from the project
   folder (`build/mockA.png`) is read from the folder the agent runs in.
2. **A picture written the usual markdown way**, `![mock](build/mockA.png)`.
3. **A line at the very end of the reply**, one per file, nothing after them:
   `[file:/Users/<name>/<project>/build/mockA.png]`. The path is whole, from `/`, with no `~`.

## What draws and what does not

- A regular file under the user's home folder, 200 MB at most, 20 per reply. Pictures show as a thumbnail; a PDF, a
  sheet, text and HTML open in the viewer; anything else is a card to open or save.
- Never drawn: a file outside the home folder; a path with a `~`; anything that looks secret by its folder or name
  (`.ssh`, `.env`, a name holding `token`, `secret`, `password`, `credential`, `.pem`, `.key`). The card says why.
- A file that does not exist yet shows as missing and draws itself when it appears.
- A web address is never loaded as a picture: the chat shows "Image: …" as words.

## An old workaround to remove

Before 2026-12-08 a picture in a reply drew as nothing, and some agents were told to open it in Preview or copy it
into the Screenshots folder instead. That is fixed. Look for such a note in each project's `CLAUDE.md` and in each
agent's memory folder (`~/.claude/projects/<project>/memory/`), and remove it, telling the user which you removed.

## Check

Ask one agent to send any small picture from its project. A card with the picture appears under its reply within a
few seconds, in the Mac's window and on the phone. A card that reads "This link has expired": the reply is over a
day old; ask again.

**Another Mac's agent** (the link add-on): its cards open on the Mac it runs on and on the phone. In the window of
a linked Mac they do not open yet.
