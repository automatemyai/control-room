"use strict";
// Main's side of the aquarium's weather (SPEC "Themes" › Weather): at start and every 15 min, one GET of the National
// Weather Service's latest observation at the user's station (config weatherStation; unset → never fetches, view()
// null, the tank draws plain). Keyless and free for any use; the request
// names only a generic client, nothing about the user. A failed read keeps the last good one (lib/aquariumweather.js
// drops it once the observation is 3 h old); one line in the app's log per new failure. view() is the snapshot's
// `weather`: { at, sky, rain, storm, wind } or null.

const W = require("../lib/aquariumweather");

const urlOf = (station) => `https://api.weather.gov/stations/${station}/observations/latest`;
const EVERY_MS = 15 * 60 * 1000;
const TIMEOUT_MS = 10 * 1000;
const HEADERS = { "User-Agent": "control-room-aquarium", Accept: "application/geo+json" };

class WeatherWatch {
  // deps: { fetch, log(line), onChange(), now(), fake, station (config.weatherStation(); "" → off) }
  constructor(deps) {
    this.d = deps;
    this.props = null;    // the last good observation's properties
    this.at = 0;
    this.busy = false;
    this.lastErr = "";
    this.shown = "";
  }

  view() { return this.d.fake || !this.d.station ? null : W.weatherOf(this.props, this.d.now()); }

  async poll() {
    if (this.d.fake || !this.d.station || this.busy) return;
    const now = this.d.now();
    if (this.at && now - this.at < EVERY_MS) { this.changed(); return; }   // still tells main when a reading goes stale
    this.at = now;
    this.busy = true;
    try {
      const res = await this.d.fetch(urlOf(this.d.station), { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`weather.gov answered ${res.status}`);
      const body = await res.json();
      const p = body && body.properties;
      if (!W.weatherOf(p, this.d.now())) throw new Error("weather.gov observation unreadable or stale");
      this.props = p; this.err("");
    } catch (e) { this.err(String((e && e.message) || e)); }
    finally { this.busy = false; this.changed(); }
  }

  err(e) {
    if (e && e !== this.lastErr) this.d.log(`weather: ${e}`);
    this.lastErr = e;
  }
  changed() {
    const s = JSON.stringify(this.view());
    if (s === this.shown) return;
    this.shown = s;
    if (this.d.onChange) this.d.onChange();
  }
}

function createWeatherWatch({ onChange, fake }) {
  return new WeatherWatch({ station: require("./config").weatherStation(), fetch: (...a) => fetch(...a), log: (line) => console.error(line), onChange, now: Date.now, fake: !!fake });
}

module.exports = { WeatherWatch, createWeatherWatch, urlOf, EVERY_MS, HEADERS };
