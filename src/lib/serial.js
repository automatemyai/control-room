"use strict";
// One run of a poll at a time. A timer tick that lands while a run is going is skipped (the next tick comes soon);
// a request (something changed: a hook card arrived, an answer was typed) that lands mid-run is kept and runs once
// right after, so the change is never read by a pass that started before it.
function serial(fn, onError = () => {}) {
  let busy = false, again = false;
  const go = () => {
    busy = true; again = false;
    let p;
    try { p = Promise.resolve(fn()); } catch (e) { p = Promise.reject(e); }
    return p.catch(onError).finally(() => { busy = false; if (again) go(); });
  };
  return {
    tick() { if (!busy) go(); },
    request() { if (busy) again = true; else go(); },
    get busy() { return busy; },
  };
}

module.exports = { serial };
