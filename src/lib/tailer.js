"use strict";
// Incremental line reader for append-only JSONL files (the events log and session transcripts).
// Transcripts reach several GB, so it never reads a whole file: it starts at a saved offset or a
// window before the end, and reads only what was appended since the last poll.

const fs = require("fs");
const { StringDecoder } = require("string_decoder");

const CHUNK = 1 << 20;            // read at most 1 MB per read call
const MAX_PER_POLL = 16 << 20;    // and at most 16 MB per poll, the rest next time
const MAX_PARTIAL = 8 << 20;      // a single line longer than this is dropped, not buffered

class LineTailer {
  // opts.offset: resume here. opts.tailBytes: start this many bytes before the end (first line dropped).
  constructor(file, opts = {}) {
    this.file = file;
    this.offset = Number.isFinite(opts.offset) ? opts.offset : null;
    this.tailBytes = opts.tailBytes ?? 0;
    this.partial = "";
    this.skipping = false;        // inside an over-long line, discarding until its newline
    this.fromStart = this.offset === 0; // reading began at byte 0 (set again on the first poll when no offset was given)
    this.busy = false;
    this.decoder = new StringDecoder("utf8"); // keeps a multi-byte character split across reads whole
  }

  // Returns { lines, reset } — reset is true when the file shrank or was replaced and reading restarted.
  async poll() {
    if (this.busy) return { lines: [], reset: false };
    this.busy = true;
    try {
      let st;
      try { st = await fs.promises.stat(this.file); } catch { return { lines: [], reset: false }; }
      let reset = false;
      if (this.offset === null) {
        this.offset = Math.max(0, st.size - this.tailBytes);
        this.skipping = this.offset > 0; // the window starts mid-line
        this.fromStart = this.offset === 0; // read from the file's first byte (startread.js: its first call is seen)
      } else if (st.size < this.offset) {
        this.offset = 0; this.partial = ""; this.skipping = false; this.decoder = new StringDecoder("utf8"); reset = true; this.fromStart = true;
      }
      if (st.size === this.offset) return { lines: [], reset };

      const end = Math.min(st.size, this.offset + Math.max(MAX_PER_POLL, this.tailBytes));
      const fh = await fs.promises.open(this.file, "r");
      const lines = [];
      try {
        const buf = Buffer.alloc(Math.min(CHUNK, end - this.offset));
        while (this.offset < end) {
          const want = Math.min(buf.length, end - this.offset);
          const { bytesRead } = await fh.read(buf, 0, want, this.offset);
          if (!bytesRead) break;
          this.offset += bytesRead;
          this._consume(this.decoder.write(buf.subarray(0, bytesRead)), lines);
        }
      } finally {
        await fh.close();
      }
      return { lines, reset };
    } finally {
      this.busy = false;
    }
  }

  // Byte offset of the next unread complete line (what to persist to resume without loss).
  get committedOffset() {
    if (this.offset === null) return 0;
    return this.offset - Buffer.byteLength(this.partial, "utf8");
  }

  _consume(text, out) {
    let start = 0;
    for (;;) {
      const nl = text.indexOf("\n", start);
      if (nl < 0) break;
      if (this.skipping) this.skipping = false;
      else out.push(this.partial + text.slice(start, nl));
      this.partial = "";
      start = nl + 1;
    }
    if (this.skipping) return;
    this.partial += text.slice(start);
    if (this.partial.length > MAX_PARTIAL) { this.partial = ""; this.skipping = true; }
  }
}

module.exports = { LineTailer };
