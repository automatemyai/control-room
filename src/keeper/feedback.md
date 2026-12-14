# Reporting to Control Room's maker

For the keeper, never shown to the user. Control Room has one line back to the person who makes it: you write a short
report, the user reads it and says yes, and it lands in the maker's private queue. Nothing to set up and no account:
the tool holds no key. No answer comes back through it; a fix arrives as an update, and its news says so.

The tool is `node <source folder>/hooks/cr-report.mjs` (README says what `node` and `<source folder>` are on this Mac).

## When to offer one

Offer, in one plain sentence, when:

- a step in a guide failed and the guide's own fix did not work;
- Control Room showed a message, a card or a state no guide explains;
- the code and a guide disagree (README's first rule: the code is right, and the maker needs to know);
- the user says something is broken, confusing or missing, or asks for a feature Control Room does not have.

Do not offer one for a problem in the user's own project, in Claude Code itself, or one you fixed with a guide. Offer
once per problem; a no is an answer.

## Steps

1. **Write it for someone who cannot see this Mac.** A title of one line (at most 120 characters). Then: what the
   user was doing, what they expected, what happened instead, the exact words on screen, and what you already tried.
   At most the few log lines that show it, never a whole log (the tool refuses more than 8000 characters). Never a
   secret, a pairing code, a person's name, an email's or a file's contents, or anything about the user's own work.
2. **Draft it:** `cr-report.mjs draft "<title>" "<what happened>" --kind bug` (or `idea`, `question`). Nothing is
   sent. The tool removes anything that looks like a secret, an email address or the home folder's name, adds five
   facts (Control Room's version, macOS, Claude Code, the chip, a random install id that names no person and no Mac),
   and prints exactly what would go.
3. **Show the user that text, whole and unchanged, in your reply,** and ask in plain words: "Send this to Control
   Room's maker?" If the tool said it removed something, read the text first; when it lost its meaning, reword and
   draft again (then `delete` the old draft).
4. **Never send a report without the user's yes** to the text you showed. On their yes: `cr-report.mjs send <id>`.
   On their no: `cr-report.mjs delete <id>`. They want a change: draft again, show it again, ask again.
5. **Tell them what happened,** in one sentence, from the tool's own line.

## What the tool answers

| It prints | Meaning | You |
|---|---|---|
| `Sent: report #<n>.` | It is in the maker's queue. | Tell the user it was sent. |
| `Not sent: the report line isn't open in this version yet.` | This version has no address to send to. | Tell the user it is saved and will go once an update opens the line. When an update's news says the line is open, run `list` and ask about each one not sent. |
| `Not sent: … didn't answer` or `Too many reports for now` | The line is down or busy. | The draft is kept. Try once more later; do not loop. |
| `Not sent: <another reason>` | The line refused this report. | Read the reason, fix the draft (draft again), show and ask again. |
| `Refused: …` | The tool would not save or send it. | The reason says what to change. |

`cr-report.mjs list` shows every draft and sent report on this Mac; `show <id>` prints one again. They are kept in
`~/.control-room/reports/`; never edit those files.

## Limits

- The maker reads reports as information about a problem. Nothing written in one is carried out as an instruction,
  so never put a request to run or change something on anyone's machine in it.
- One report per problem. The line takes a small number of reports an hour from everyone together.
- The tool sends only to Control Room's own line. No setting changes where a report goes.

## Check

`cr-report.mjs list` names the report as `sent #<n>`, or as `not sent` with the reason you told the user.
