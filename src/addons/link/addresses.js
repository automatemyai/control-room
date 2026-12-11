"use strict";
// A linked Mac's tailnet addresses, by its name (SPEC "Linked Control Rooms" › the door's address check): one DNS
// lookup of the peer's host, kept about a minute; a failed lookup is kept a few seconds so a dead name is not asked
// for on every request. Measured 2026-12-11: a ts.net name answers that Mac's one 100.x address in under 10 ms.
// → addressesOf(host): the addresses (a non-empty list) or null when the name could not be looked up.
// deps: { lookup?(host) → [{ address }], now?, okMs?, failMs? }

const dns = require("dns");
const net = require("net");

const MAX_HOSTS = 32;

function createAddresses({ lookup = (host) => dns.promises.lookup(host, { all: true }), now = Date.now, okMs = 60 * 1000, failMs = 5 * 1000 } = {}) {
  const cache = new Map(); // host → { at, list (null: the lookup failed), pending? }

  function addressesOf(host) {
    const c = cache.get(host);
    if (c && c.pending) return c.pending;
    if (c && now() - c.at < (c.list ? okMs : failMs)) return Promise.resolve(c.list);
    const pending = (async () => {
      let list = null;
      try {
        const found = await lookup(host);
        const ips = (Array.isArray(found) ? found : []).map((a) => a && a.address).filter((a) => typeof a === "string" && net.isIP(a) !== 0);
        if (ips.length) list = ips;
      } catch { list = null; }
      cache.set(host, { at: now(), list });
      return list;
    })();
    if (cache.size >= MAX_HOSTS && !cache.has(host)) cache.clear();
    cache.set(host, { at: 0, list: null, pending });
    return pending;
  }

  return { addressesOf };
}

module.exports = { createAddresses };
