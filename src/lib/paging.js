"use strict";
// Chat history paging on the wire (SPEC "Phone · Chats"): main numbers every transcript item it keeps (`seq`,
// rising, never reused while the app runs), and a page is the `count` items just before a cursor. The phone asks
// for the newest page when a chat opens and the page before its oldest item when the user scrolls up. Pure.

const PAGE = 80;
const MAX_PAGE = 1000;

// items: main's buffer in order (each with seq); before: a seq (exclusive) or null for the newest page.
// → { items, more: older items remain before this page, before: the cursor for the next older page (null when none) }
function pageItems(items, before, count = PAGE) {
  const list = Array.isArray(items) ? items : [];
  const n = Math.max(1, Math.min(MAX_PAGE, Number.isInteger(count) ? count : PAGE));
  let end = list.length;
  if (before !== null && before !== undefined) {
    const b = Number(before);
    if (!Number.isFinite(b)) return { items: [], more: false, before: null };
    end = 0;
    while (end < list.length && !(list[end].seq >= b)) end++;
  }
  const start = Math.max(0, end - n);
  const page = list.slice(start, end);
  return { items: page, more: start > 0, before: start > 0 && page.length ? page[0].seq : null };
}

module.exports = { PAGE, pageItems };
