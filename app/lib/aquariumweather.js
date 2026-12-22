"use strict";
// The Aquarium's weather (SPEC "Themes" › Weather): what the sky over the user is doing right now, read from the
// National Weather Service's latest observation at the user's station (config weatherStation; main/weatherwatch.js polls
// it), turned into the few numbers the water uses: how cloudy (sky), how hard it rains, a thunderstorm, the wind.
// Cloud only ever DIMS the light (lightFactor ≤ 1), so the contrast test's light budget holds in any weather.
// Pure: nothing here reads a clock or the network. test/aquarium-weather.test.js checks it.

{
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const STALE_MS = 3 * 60 * 60 * 1000;   // an observation older than this is no reading at all
// cloudLayers[].amount (METAR): clear .. overcast; VV = sky hidden (fog): as dark as overcast.
const AMOUNT = { CLR: 0, SKC: 0, FEW: 0.25, SCT: 0.5, BKN: 0.75, OVC: 1, VV: 1 };

// The sky from the words alone, when no cloud layer says it: null when the words say nothing about cloud.
function skyOfText(s) {
  if (/mostly cloudy/.test(s)) return 0.75;
  if (/partly|mostly sunny|mostly clear/.test(s)) return 0.5;
  if (/overcast|cloudy/.test(s)) return 1;
  if (/clear|sunny|fair/.test(s)) return 0;
  return null;
}

// props: the observation's `properties` (api.weather.gov/stations/<id>/observations/latest). Any field may be absent.
// → { at (ms), sky 0..1, rain 0..1, storm, wind km/h | null } or null (unreadable, or older than 3 h at nowMs).
function weatherOf(props, nowMs) {
  if (!props || typeof props !== "object") return null;
  const at = Date.parse(props.timestamp);
  if (!Number.isFinite(at) || !Number.isFinite(nowMs) || nowMs - at > STALE_MS || at - nowMs > 10 * 60 * 1000) return null;
  const text = String(props.textDescription || "").toLowerCase();
  const pw = Array.isArray(props.presentWeather) ? props.presentWeather : [];
  const words = [text, ...pw.map((w) => `${w?.intensity || ""} ${w?.weather || ""} ${w?.rawString || ""}`.toLowerCase())].join(" | ");
  // Sky: the most of any cloud layer; else the words; fog, mist, haze or smoke hide the sun at least as much as .9.
  const layers = (Array.isArray(props.cloudLayers) ? props.cloudLayers : []).map((l) => AMOUNT[String(l?.amount || "").toUpperCase()]).filter(Number.isFinite);
  let sky = layers.length ? Math.max(...layers) : skyOfText(text);
  const murk = /fog|mist|haze|smoke/.test(words);
  if (murk) sky = Math.max(sky ?? 0, 0.9);
  // Rain: thunder first (a storm rains at least .65), then heavy, plain rain or showers, then drizzle or light.
  const storm = /thunder/.test(words);
  let rain = 0;
  if (/heavy/.test(words) && /rain|shower|drizzle|precip/.test(words)) rain = 1;
  else if (/rain|shower/.test(words)) rain = /light/.test(words) ? 0.35 : 0.65;
  else if (/drizzle/.test(words)) rain = 0.35;
  if (rain === 0 && /snow|sleet|ice pellets|freezing|wintry/.test(words)) rain = /heavy/.test(words) ? 0.5 : /light/.test(words) ? 0.18 : 0.33;
  else if (/snow|sleet|ice pellets|freezing|wintry/.test(words)) rain /= 2;   // frozen: half
  if (storm) rain = Math.max(rain, 0.65);
  if (sky == null) sky = rain > 0 || storm ? 1 : null;
  if (sky == null) return null;   // nothing in it says what the sky is doing
  const ws = props.windSpeed?.value, unit = String(props.windSpeed?.unitCode || "");
  const wind = Number.isFinite(ws) ? Math.max(0, /m_s-1$/.test(unit) ? ws * 3.6 : ws) : null;
  return { at, sky: clamp(sky, 0, 1), rain: clamp(rain, 0, 1), storm, wind };
}

// How much light reaches the water, 0.25..1: the sky dims it (overcast: a quarter left); under a sky that is neither
// clear nor closed (.2 < sky < .8) the old passing-cloud wobble (CRWater.cloud, 0.55..1) still drifts over it.
function lightFactor(cloudNow, sky) {
  const s = clamp(Number(sky) || 0, 0, 1), base = 1 - 0.75 * s;
  const wob = s > 0.2 && s < 0.8 && Number.isFinite(cloudNow) ? clamp(cloudNow, 0, 1) : 1;
  return clamp(base * wob, 0, 1);
}
// The current's strength with the wind (km/h): 1 still .. 1.5 at 40 km/h and over.
const windK = (wind) => 1 + 0.5 * clamp((Number(wind) || 0) / 40, 0, 1);
// The shafts' share in the mail app's window (its lightRule): the sky alone, in quarters so the sheet changes only on a real change.
const skyStep = (sky) => Math.round(clamp(Number(sky) || 0, 0, 1) * 4) / 4;
const dimOf = (w) => (w && Number.isFinite(w.sky) ? 1 - 0.75 * skyStep(w.sky) : 1);

const api = { STALE_MS, weatherOf, lightFactor, windK, dimOf };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRWeather = api;
}
