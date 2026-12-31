import { AGENCIES, SOURCES, fetchSource, creditOf, advanceEstimated, detailUrl, fetchDetail, applyDetail } from "./sources.js?v=dev";
import { loadStations, mergeStations, trainsDue, mbtaPredictions, mbtaFacilities, amtrakAddress, meters, norm, fold, stopKey } from "./stations.js?v=dev";
import { RailIndex, snapToTrack } from "./estimate.js?v=dev";
import { RAIL_REGIONS, DATA_REGIONS } from "./railroads/index.js?v=dev";
import { watchRegions } from "./railregions.js?v=dev";
import { NETWORKS, networkColor } from "./networks.js?v=dev";
import { trainNotices, stationNotices } from "./notices.js?v=dev";
import { loadDisruptions, aboutLine, loadWorks } from "./disruptions.js?v=dev";
import { inferDelay } from "./delays.js?v=dev";
import { estimateRide } from "./rideeta.js?v=dev";
import { consistOf, consistHtml, carSvg, modelIds, fleetSamples, onCars, loadCars, pluginFacts, carLengths } from "./consist.js?v=dev";
import { TrainCars } from "./traincars.js?v=dev";
import { stationLifts } from "./lifts.js?v=dev";
import { railroadMark, hasMark, railroadTile } from "./marks.js?v=dev";
import { t as T, tn as Tn, lang, langPref, locale, dateFormat, translatePage } from "./i18n.js?v=dev";

// localStorage "tt-relay" overrides config.js, handy when testing a relay locally.
const RELAY = ((() => { try { return localStorage.getItem("tt-relay"); } catch { return null; } })() ||
  window.TRAINSHEET_RELAY || "").trim();
const STYLES = {
  light: "https://tiles.openfreemap.org/styles/positron",
  dark: "https://tiles.openfreemap.org/styles/dark",
};
const STALE_MS = 10 * 60 * 1000;
const ANIM_MS = 1200;

const $ = (id) => document.getElementById(id);
// Attach a listener if the element exists. A missing element (say, a stale
// cached page) must never stop the trains from loading.
const on = (id, type, fn) => $(id)?.addEventListener(type, fn);
// The back button's label: where it goes.
const setBack = (label) => { const el = $("back-btn")?.querySelector("span"); if (el) el.textContent = label; };
const setChecked = (id, value) => { const el = $(id); if (el) el.checked = value; };
// Number plate: a train's number on a white sign, railroad color on top.
const plate = (text, color, size = "") => `<span class="plate ${size}" style="--c:${color}"><span>${esc(text)}</span></span>`;
const resultPlate = (text, color) => plate(text, color, String(text).length > 4 ? "sm long" : "sm");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// A title that may break after a slash ("Framingham/Worcester Line"), which
// browsers otherwise treat as one unbreakable word.
const escTitle = (s) => esc(s).replace(/\//g, "/<wbr>");
// A railroad's name wherever it's written, opening the railroad's page. A
// span, not a button, as many sit inside a row that's a button itself (whose
// own page links the railroad, for the keyboard); on its own in the text of a
// page (own: true) it's a button.
const rrLink = (id, text = AGENCIES[id]?.short || id, { own = false } = {}) => (!AGENCIES[id] ? esc(text)
  : own ? `<button type="button" class="rr-link" data-railroad="${esc(id)}">${esc(text)}</button>`
  : `<span class="rr-link" data-railroad="${esc(id)}">${esc(text)}</span>`);
// A translated sentence naming a railroad at {key}, its name a link.
const rrText = (id, key, text, vars = {}) => esc(T(text, { ...vars, [key]: "\u0001" }))
  .replace("\u0001", () => rrLink(id, AGENCIES[id].short || AGENCIES[id].name, { own: true }));
// The parts of a row's small print, already HTML, the empty ones left out.
const dots = (...parts) => parts.filter(Boolean).join(" · ");
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

translatePage(); // index.html's own text, in French when that's the language
document.documentElement.classList.remove("i18n-wait"); // ...shown once it is (index.html)

// ---------- State ----------

let shownCountry = null; // the country whose page is open: only its trains show (setOpenCountry)
const state = {
  bySource: {},          // source id -> train[]
  sourceStatus: {},      // source id -> { status, error, at }
  trains: new Map(),     // id -> train (merged)
  display: new Map(),    // id -> { lat, lon } currently drawn
  hidden: new Set(store.get("tt-hidden", [])),
  selected: null,        // selected train id
  stations: new Map(),   // merged station id -> station
  station: null,         // selected station id
  railroad: null,        // railroad whose page is open
  pastTrip: null,        // the past trip whose page is open (one of its trains' ids)
  work: null,            // construction whose page is open (its id from loadWorks)
  trackSheet: null,      // { id, step, key, from, riding, confirmed }: the track sheet, open for a train: the step showing ("board": where the rider got on, then "off": where they get off), the stop to get off (or track to), where the rider got on, whether they're riding it, and whether their location already said so
  rideAsks: store.get("tt-ride-asks", []), // rides that ended without the rider's location matching the train: "Were you on it?"
  line: null,            // ...and the line, on a line's page
  predictions: null,     // live MBTA predictions for the selected station
  showStations: store.get("tt-stations", true),
  // (Not settings any more, but how the map works: a train is marked late
  // when GPS shows a delay its railroad hasn't reported (js/delays.js); one
  // whose feed has no heading points toward its next stop; trains placed
  // from timetables show with the rest; and while a train is tracked, the
  // tracked ones show alone.)
  // What each train's plate on the map says: "number", "line" or "none"
  // (plates only on the selected and tracked trains).
  labels: store.get("tt-labels", "number"),
  // The car tapped in the selected train's drawing: { id (train), i (car),
  // page (its full model page instead of the train) }, or null.
  car: null,
  // A station's page lists departures or arrivals.
  stationView: "dep",
  // The open station's notices and (NJ Transit) its departure board's tracks:
  // { id, notices: [...], tracks: Map(train number -> track) }.
  stationExtras: null,
  // Times as 18:05 instead of 6:05 PM.
  clock24: store.get("tt-clock24", false),
  // Times shown in: "" the viewer's own zone, or "station" each stop's local
  // time. (A zone picked from the list this once was reads as the viewer's.)
  timeZone: store.get("tt-tz", "") === "station" ? "station" : "",
  // Miles or kilometers. The default follows the browser's language: miles in
  // the few countries that still use them, kilometers everywhere else.
  units: store.get("tt-units", /-(US|GB|LR|MM)\b/i.test(navigator.language || "en-US") ? "mi" : "km"),
  // Trains the viewer is following (saved in the browser):
  // [{ id, agency, number, route, stopKey, stopName, eta, lastSeen }]
  tracked: store.get("tt-tracked", []),
  recents: store.get("tt-recents", []), // [{ kind: train|station|railroad|line, id, agency?, name, number? }]
  // Service notices folded down to their heading until opened (remembered
  // across trains).
  noticesCollapsed: store.get("tt-notices-collapsed", true),
  // Railroad page sections folded to their heading (remembered).
  rrCollapsed: new Set(store.get("tt-rr-collapsed", [])),
  servedOpen: new Set(),  // railroads whose lines are unfolded on station pages
  worksOpen: null,       // the station whose several pieces of construction are unfolded
  liftsOpen: false,      // a station's working elevators and escalators unfolded
  notices: { id: null, list: [], at: 0 }, // official notices for the selected train
  crowd: null,           // { id, at, data }: the selected NJ Transit train's crowding (relay /njt-crowd)
  est: new Map(),        // train id -> position on the track { lat, lon, bearing }
  rail: null,            // RailIndex (routing and snapping; uses every track)
  railGeo: null,         // rail.geojson as loaded; drawn filtered by railCollection()
  stopPos: new Map(),    // station member key -> { lat, lon }
  stopByName: new Map(), // "agency:normalized name" -> { lat, lon }
  follow: false,
  query: "",
  filters: { kind: "", country: "", region: "", agency: "" }, // search's: type, country, network, railroad
  upcomingOpen: null,    // a train later today whose stops are shown in search ("railroad|number|day|departure")
  relayFeeds: null,      // feeds the relay can serve (null = no relay)
  // The train a rider pressing locate seems to be on: { id, mph, at }.
  rideGuess: null,
  // Ride location (below): the ride the rider's own location is placing,
  // { trainId, watchId, fix }, fix being { lat, lon, snappedLat, snappedLon,
  // alongM, at, accM, speedMps }; and that train's route traced stop to stop,
  // { trainId, key, path, stopAlong } (stopAlong: meters along path at each
  // of t.stops, null where a stop couldn't be placed). In memory only.
  rideMode: null,
  rideRoute: null,
  // And how late that ride is by the rider's location (rideeta.js), worked
  // out with each fix and every half minute: { trainId, at, destIndex, est }.
  rideEstimate: null,
  // Statuses told apart by shape as well as color, in colors that work
  // with red-green colorblindness (css/design.css).
  colorblind: store.get("tt-colorblind", false),
  // The panel's page: "trips" (My trips), "browse" or "history" (Pages,
  // below). Signed in, it opens on My trips; otherwise on Browse.
  tab: "browse",
  historyYear: "",       // History's year ("" for every year)
  routeDay: null,        // Browse's day for the trains from one station to another (YYYY-MM-DD; null for today)
};
const pastOpen = new Set(); // trains whose passed stops are unfolded
let goingBack = false; // going back doesn't count as opening something (for Recents)
// On phones the tracked trains sit at the top of the sheet, as they used to:
// floating over the map, they'd cover the expanded sheet's top.
// The tracking bar sits at the panel's foot: in the sheet on a phone (above
// the tab bar, by its order in the stylesheet), a card of its own under the
// panel on a computer, where it stays when the panel is put away.
if (matchMedia("(max-width: 720px)").matches) document.getElementById("panel")?.append(document.getElementById("tracked"));

// ---------- Theme ----------

const prefersDark = matchMedia("(prefers-color-scheme: dark)");
// "auto" follows the device's light/dark setting.
let themePref = store.get("tt-theme", "auto");
const resolveTheme = () => (themePref === "auto" ? (prefersDark.matches ? "dark" : "light") : themePref);
let theme = resolveTheme();
document.documentElement.dataset.theme = theme;
document.documentElement.toggleAttribute("data-colorblind", state.colorblind);

// ---------- Map ----------

// Phone layout (the sheet, the tab bar at its foot) or computer layout (the
// panel, the rail beside it): followed as the window is resized or a tablet
// turned (the pages section, below), not read once at opening.
const phoneQuery = matchMedia("(max-width: 720px)");
let isPhone = phoneQuery.matches;
const map = new maplibregl.Map({
  container: "map",
  style: STYLES[theme],
  center: [-96.5, 38.6],
  zoom: isPhone ? 2.6 : 3.7,
  minZoom: 2,
  maxZoom: 17,
  hash: "map",
  attributionControl: { compact: true },
  dragRotate: false,
  pitchWithRotate: false,
});
map.touchZoomRotate.disableRotation();
// The map's credits are folded into their ⓘ from the start (MapLibre opens
// them in full until the map has loaded, which on a phone is a banner across
// the top of an empty map for as long as the map takes to arrive).
const foldCredits = () => {
  const el = document.querySelector(".maplibregl-ctrl-attrib");
  el?.classList.add("maplibregl-compact"); // marked folded already, MapLibre doesn't open them when the map's sources name their credits
  el?.classList.remove("maplibregl-compact-show");
  el?.removeAttribute("open");
};
foldCredits();
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
const geolocate = new maplibregl.GeolocateControl({ fitBoundsOptions: { maxZoom: 10 } });
map.addControl(geolocate, "bottom-right");
geolocate.on("geolocate", () => watchRide()); // Which train am I on?
// A scale bar in the chosen units, beside the panel (see design.css).
const scaleBar = new maplibregl.ScaleControl({ maxWidth: 88, unit: state.units === "km" ? "metric" : "imperial" });
map.addControl(scaleBar, "bottom-left");
// It shows while the map is being zoomed and for a moment after, as in
// Maps: the scale matters when it changes, and the rest of the time it was
// a ruler in the corner of the map (on a phone, across the top of it, over
// the trains' plates).
{
  let hide;
  const el = () => map.getContainer().querySelector(".maplibregl-ctrl-scale");
  map.on("zoomstart", () => {
    clearTimeout(hide);
    el()?.classList.add("on");
  });
  map.on("zoomend", () => {
    clearTimeout(hide);
    hide = setTimeout(() => el()?.classList.remove("on"), 1500);
  });
}

// Marker images are drawn on a canvas once per agency color: an arrow for
// trains heading a known way, and a dot for the rare train whose direction
// can't be worked out at all.
function markerImage(color, withArrow) {
  const ratio = 2, size = 44, c = document.createElement("canvas");
  c.width = c.height = size * ratio;
  const g = c.getContext("2d");
  g.scale(ratio, ratio);
  const cx = size / 2, cy = size / 2, r = 7.5;
  g.lineJoin = "round";
  g.shadowColor = "rgba(0,0,0,0.42)"; // enough to lift the white rim off a light map
  g.shadowBlur = 3.5;
  g.shadowOffsetY = 0.5;
  if (withArrow) {
    // Arrowhead centered on the train, pointing north; MapLibre rotates it.
    g.beginPath();
    g.moveTo(cx, cy - 10);
    g.lineTo(cx + 7.5, cy + 8);
    g.lineTo(cx, cy + 4);
    g.lineTo(cx - 7.5, cy + 8);
    g.closePath();
    g.lineWidth = 3;
    g.strokeStyle = "#fff";
    g.stroke();
    g.shadowColor = "transparent";
    g.fillStyle = color;
    g.fill();
    return { image: g.getImageData(0, 0, c.width, c.height), ratio };
  }
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fillStyle = "#fff";
  g.fill();
  g.shadowColor = "transparent";
  g.beginPath();
  g.arc(cx, cy, r - 2, 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();
  return { image: g.getImageData(0, 0, c.width, c.height), ratio };
}

// A rounded tag that stretches around a label: the callout for whatever is
// selected. One per railroad color, plus one for stations.
function tagImage(fill) {
  const ratio = 2, w = 48, h = 36, c = document.createElement("canvas");
  c.width = w * ratio;
  c.height = h * ratio;
  const g = c.getContext("2d");
  g.scale(ratio, ratio);
  g.shadowColor = "rgba(0,0,0,0.28)";
  g.shadowBlur = 4;
  g.shadowOffsetY = 1;
  g.beginPath();
  g.roundRect(4, 3, w - 8, h - 8, 9);
  g.fillStyle = fill;
  g.fill();
  return {
    image: g.getImageData(0, 0, c.width, c.height),
    options: {
      pixelRatio: ratio,
      stretchX: [[14 * ratio, 34 * ratio]],
      stretchY: [[13 * ratio, 18 * ratio]],
      content: [11 * ratio, 6 * ratio, 37 * ratio, 25 * ratio],
    },
  };
}

// Each train's label on the map: a small number plate like the one in the
// panel, white with a black outline and the railroad's color across the top.
// It stretches sideways to fit the number.
function plateImage(color) {
  const ratio = 2, w = 32, h = 30, c = document.createElement("canvas");
  c.width = w * ratio;
  c.height = h * ratio;
  const g = c.getContext("2d");
  g.scale(ratio, ratio);
  const x = 2, y = 1, pw = 28, ph = 26, band = 4, r = 4;
  g.save();
  g.shadowColor = "rgba(0,0,0,0.25)";
  g.shadowBlur = 3;
  g.shadowOffsetY = 1;
  g.beginPath();
  g.roundRect(x, y, pw, ph, r);
  g.fillStyle = "#fff";
  g.fill();
  g.restore();
  g.save();
  g.beginPath();
  g.roundRect(x, y, pw, ph, r);
  g.clip();
  g.fillStyle = color;
  g.fillRect(x, y, pw, band);
  g.restore();
  g.beginPath();
  g.roundRect(x + 0.6, y + 0.6, pw - 1.2, ph - 1.2, r - 0.6);
  g.lineWidth = 1.2;
  g.strokeStyle = "#121417";
  g.stroke();
  return {
    image: g.getImageData(0, 0, c.width, c.height),
    options: {
      pixelRatio: ratio,
      stretchX: [[8 * ratio, 24 * ratio]],
      stretchY: [[10 * ratio, 21 * ratio]],
      content: [6 * ratio, (y + band + 1) * ratio, 26 * ratio, (y + ph - 3) * ratio],
    },
  };
}

function addImages() {
  for (const [id, a] of Object.entries(AGENCIES)) {
    const name = `tt-plate-${id}`;
    if (!map.hasImage(name)) {
      const { image, options } = plateImage(a.color);
      map.addImage(name, image, options);
    }
  }
  if (!map.hasImage("tt-tag-station")) {
    const { image, options } = tagImage(theme === "dark" ? "#eceef1" : "#1b1d21");
    map.addImage("tt-tag-station", image, options);
  }
  for (const [id, a] of Object.entries(AGENCIES)) {
    for (const arrow of [true, false]) {
      const name = `tt-${id}-${arrow ? "arrow" : "dot"}`;
      if (map.hasImage(name)) continue;
      const { image, ratio } = markerImage(a.color, arrow);
      map.addImage(name, image, { pixelRatio: ratio });
    }
  }
}

function themeColors() {
  return theme === "dark"
    ? { text: "#eceef1", halo: "rgba(21,23,27,0.92)", rail: "#8d9ab0", railCommuter: "#66728a", railCasing: "rgba(0,0,0,0.5)",
        stationFill: "#1c1f24", stationText: "#b9bfc8", railOpacity: 0.85, footprintOpacity: 0.18, stateBorder: "rgba(160,170,185,0.35)" }
    : { text: "#1b1d21", halo: "rgba(255,255,255,0.95)", rail: "#5d6675", railCommuter: "#8d95a3", railCasing: "rgba(255,255,255,0.9)",
        stationFill: "#ffffff", stationText: "#363b43", railOpacity: 0.95, footprintOpacity: 0.1, stateBorder: "rgba(90,100,115,0.35)" };
}

// Train markers by zoom, the same for every railroad. The selected and tracked
// trains draw larger: the whole marker grows rather than gaining a halo. Their
// plates sit a little further out to clear it.
const SELECTED_SCALE = 1.4;
// The selected station's ping: a filled circle in its color, animated by ping() below.
// Their paint is set every frame, so MapLibre's own easing between values is
// off (it would show the snap back to the small size as a shrink).
const NO_EASING = { duration: 0, delay: 0 };
const PING_PAINT = {
  "circle-radius": 12, "circle-color": ["get", "color"], "circle-opacity": 0,
  "circle-radius-transition": NO_EASING, "circle-opacity-transition": NO_EASING,
};
// (A notch larger zoomed out than they were, 0.5 and 0.68: on a railroad's
// page its trains sit on its own track lit up in the same color, and at half
// size they couldn't be told from it.)
const MARKER_SCALE = [[2, 0.6], [5, 0.78], [8, 0.9], [12, 1]]; // [zoom, size]
function trainIconSize(highlighted = false) {
  const sized = (v) => ["*", ["case", highlighted, SELECTED_SCALE, 1], v];
  return ["interpolate", ["linear"], ["zoom"], ...MARKER_SCALE.flatMap(([z, k]) => [z, sized(k)])];
}
const PLATE_OFFSET = ["left", [1.55, 0], "right", [-1.55, 0], "top", [0, 1.7], "bottom", [0, -1.45]];
const PLATE_OFFSET_SELECTED = ["left", [1.95, 0], "right", [-1.95, 0], "top", [0, 2.1], "bottom", [0, -1.85]];
function plateOffset(highlighted = false) {
  return ["case", highlighted, ["literal", PLATE_OFFSET_SELECTED], ["literal", PLATE_OFFSET]];
}

// A marker's radius by zoom, for the station ping and the selected station's disc.
const DISC_STOPS = MARKER_SCALE.map(([z, k]) => [z, 7.5 * k * 1.12 + 1.5]);
function discRadius(extra = 0) {
  return ["interpolate", ["linear"], ["zoom"], ...DISC_STOPS.flatMap(([z, r]) => [z, r + extra])];
}
function discRadiusAt(z) {
  const s = DISC_STOPS;
  if (z <= s[0][0]) return s[0][1];
  for (let i = 1; i < s.length; i++) {
    if (z <= s[i][0]) return s[i - 1][1] + ((z - s[i - 1][0]) / (s[i][0] - s[i - 1][0])) * (s[i][1] - s[i - 1][1]);
  }
  return s[s.length - 1][1];
}

// ---------- Fading in ----------
// Track, stations and trains fade in as they arrive instead of popping in.
// Each feature names its group ("g", a railroad), and a group that wasn't
// drawn a moment ago is drawn at its feature-state "f", eased from 0 to 1.
// None fades in before the basemap has drawn, and while a region's track or
// stations, or a railroad's first trains, are still on the way (a move that
// brings several countries in) they wait for one another, up to FADE_HOLD_MS.
const FADE_MS = 450, FADE_HOLD_MS = 1500;
const FADE = ["coalesce", ["feature-state", "f"], 1];
let drawnGroups = {}; // source -> the groups drawn in it
let fadeWaiting = new Map(); // "source|group" -> [source, group], at 0
let fadeWaitingSince = 0, fadeTimer = 0, fadeTurn = 0;
const fadeTurns = new Map(); // "source|group" -> the fade easing it
let arriving = 0; // region files and first feeds on their way
let basemapDrawn = false;
map.once("load", () => (basemapDrawn = true));
setTimeout(() => (basemapDrawn = true), 5000); // a slow basemap holds nothing up for long
// Counts a fetch the fades wait on while it's out.
function arrival(promise) {
  arriving++;
  const done = () => {
    arriving--;
    startFades();
  };
  promise.then(done, done);
  return promise;
}
const groupsOf = (collection) => new Set(collection.features.map((f) => f.properties.g));
// A source added with what it holds drawn as it is (a theme change redraws
// the map without fading it back in).
function addFadedSource(id, collection, opts = {}) {
  map.addSource(id, { type: "geojson", data: collection, promoteId: "g", ...opts });
  drawnGroups[id] = groupsOf(collection);
}
function setFaded(id, collection) {
  const src = map.getSource(id);
  if (!src) return;
  const groups = groupsOf(collection), drawn = drawnGroups[id] || new Set();
  for (const g of groups) {
    if (drawn.has(g) || fadeWaiting.has(`${id}|${g}`)) continue;
    map.setFeatureState({ source: id, id: g }, { f: 0 });
    fadeWaiting.set(`${id}|${g}`, [id, g]);
    fadeTurns.delete(`${id}|${g}`); // a fade still easing it stops
  }
  drawnGroups[id] = groups;
  src.setData(collection);
  startFades();
}
function startFades() {
  clearTimeout(fadeTimer);
  if (!fadeWaiting.size) return;
  fadeWaitingSince ||= performance.now();
  if (!basemapDrawn || (arriving > 0 && performance.now() - fadeWaitingSince < FADE_HOLD_MS)) {
    fadeTimer = setTimeout(startFades, 100);
    return;
  }
  const batch = [...fadeWaiting], turn = ++fadeTurn;
  fadeWaiting = new Map();
  fadeWaitingSince = 0;
  for (const [k] of batch) fadeTurns.set(k, turn);
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const t0 = performance.now();
  const step = () => {
    const k = still ? 1 : Math.min(1, (performance.now() - t0) / FADE_MS);
    for (const [key, [source, id]] of batch) {
      if (fadeTurns.get(key) !== turn || !map.getSource(source)) continue;
      if (k < 1) map.setFeatureState({ source, id }, { f: 1 - (1 - k) ** 3 });
      else {
        map.removeFeatureState({ source, id }, "f");
        fadeTurns.delete(key);
      }
    }
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
// A station's or train's opacity (base, at most): one spread out to a later
// zoom (its "z") is drawn from a zoom before it, fading in to be whole there
// (the zoom buttons land on whole zooms). Too faint to see, it isn't hovered
// or tapped (shownAt).
function zoomFade(from, base = 1) {
  const stops = [];
  for (let k = Math.floor(from) - 1; k <= ALL_SHOWN; k++) stops.push(k, ["*", base, ["case", [">", ["get", "z"], k], 0, 1], FADE]);
  return ["interpolate", ["linear"], ["zoom"], ...stops];
}
const shownAt = (f) => !(f.properties.z > map.getZoom() + 0.5);
// A station or train shown from the zoom before its own, fading in (zoomFade).
const SHOWN_FROM_Z = [">=", ["zoom"], ["-", ["get", "z"], 1]];
// Not a train drawn car by car, its plate with it (trainCars).
const NOT_CARS = ["!", ["get", "cars"]];

const MUTED_LAYERS = /^(transportation|building|landuse|landcover|park|aeroway)$/;
// The light map's colours, by the basemap's layer (addLayers), and the zoom
// its roads show from.
const DAYLIGHT = {
  background: "#eef1f5", road_area_pier: "#eef1f5", road_pier: "#eef1f5",
  water: "#c9d9ea", waterway: "#c9d9ea",
  park: "#dfe9e4", landcover_wood: "#dce7e1", landuse_residential: "#e7ebf1", building: "#e2e7ee",
  highway_path: "#dde2e9", highway_minor: "#dde2e9", highway_major_casing: "#d2d8e1", highway_motorway_casing: "#d2d8e1",
  tunnel_motorway_casing: "#d2d8e1", highway_motorway_bridge_casing: "#d2d8e1",
  highway_major_subtle: "rgba(200, 208, 219, 0.7)", highway_motorway_subtle: "rgba(200, 208, 219, 0.55)",
  boundary_2: "#aeb8c6", boundary_disputed: "#aeb8c6",
};
const DAYLIGHT_FROM = { highway_motorway_subtle: 5, highway_major_subtle: 9, highway_minor: 13, highway_path: 14 };
function addLayers() {
  drawnGroups = {};
  fadeWaiting = new Map();
  fadeTurns.clear();
  addImages();
  const colors = themeColors();
  // Our layers go above every basemap shape (roads, buildings, water) but below
  // its remaining labels. Styles differ: the dark one puts a label early and
  // draws roads after it, so "before the first label" would bury the rails.
  const baseLayers = map.getStyle().layers;
  let lastShape = -1;
  baseLayers.forEach((l, i) => { if (l.type !== "symbol") lastShape = i; });
  const firstSymbol = baseLayers[lastShape + 1]?.id; // undefined = top of the stack
  // Keep the basemap quiet: of its labels only state names stay (countries
  // have their pins, station names are the rest of the text); none of its rail layers (ours
  // replace them; its own draw every yard and siding up close); and its
  // sub-national borders give way to our state borders below (the light
  // style mixes in county lines and only starts at zoom 8).
  for (const l of map.getStyle().layers) {
    const keepLabel = l.type === "symbol" && /^(label|place)_state/.test(l.id);
    if ((l.type === "symbol" && !keepLabel) || /^railway/.test(l.id) || /^boundary_(3|state)$/.test(l.id)) {
      map.setLayoutProperty(l.id, "visibility", "none");
    } else if (MUTED_LAYERS.test(l["source-layer"] || "")) {
      // Roads, buildings and land use stay in the background, so the rail
      // lines carry the color.
      if (l.type === "line") map.setPaintProperty(l.id, "line-opacity", 0.4);
      else if (l.type === "fill") map.setPaintProperty(l.id, "fill-opacity", 0.35);
    }
  }
  // The light map is Trainsheet's own ("Daylight"): cool mist-grey land and
  // steel-blue water in place of the basemap's grey on grey, its roads in
  // the same cool greys, and fewer of them: the web of main roads that lay
  // over every state zoomed out waits for city scale, side streets for
  // street scale. The railroads' colours are the only colour on it.
  if (theme !== "dark") {
    for (const l of baseLayers) {
      const color = DAYLIGHT[l.id];
      if (color) map.setPaintProperty(l.id, l.type === "background" ? "background-color" : l.type === "fill" ? "fill-color" : "line-color", color);
      const from = DAYLIGHT_FROM[l.id];
      if (from) map.setLayerZoomRange(l.id, Math.max(from, l.minzoom ?? 0), l.maxzoom ?? 24);
    }
  }
  map.addLayer({
    id: "tt-state-borders",
    type: "line",
    source: "openmaptiles",
    "source-layer": "boundary",
    filter: ["all", ["==", ["get", "admin_level"], 4], ["!=", ["get", "maritime"], 1]],
    layout: { "line-join": "round" },
    paint: {
      "line-color": colors.stateBorder,
      "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.6, 8, 1.1, 12, 1.6],
      "line-dasharray": [3, 2],
    },
  }, firstSymbol);

  // Passenger rail network (USDOT NTAD), colored by the railroads that run on
  // each stretch. Track shared by several railroads (up to three) is drawn as
  // parallel strands, one color each, centered on the real alignment.
  addFadedSource("rail", railCollection(), { tolerance: 0.6 });
  const STRAND = [[3, 1], [6, 1.6], [9, 2.4], [12, 3.4], [15, 5]]; // [zoom, strand width px]
  const byZoom = (f) => ["interpolate", ["linear"], ["zoom"], ...STRAND.flatMap(([z, w]) => [z, f(w)])];
  map.addLayer({
    id: "tt-rail-casing",
    type: "line",
    source: "rail",
    minzoom: 6,
    filter: ["!", ["has", "h"]], // hidden pieces are parallel duplicates kept for routing
    layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": colors.railCasing, "line-width": byZoom((w) => ["+", ["*", ["get", "n"], w], 2]), "line-opacity": FADE },
  }, firstSymbol);
  ["a", "b", "c"].forEach((prop, slot) => {
    map.addLayer({
      id: `tt-rail-${slot}`,
      type: "line",
      source: "rail",
      filter: ["all", [">", ["get", "n"], slot], ["!", ["has", "h"]]],
      layout: { "line-join": "round", "line-cap": "butt" },
      paint: {
        "line-color": networkColor(prop),
        "line-opacity": ["*", colors.railOpacity, FADE],
        "line-width": byZoom((w) => w),
        // Strand i of n sits (i - (n-1)/2) strand-widths off the centerline.
        "line-offset": byZoom((w) => ["*", ["-", slot, ["/", ["-", ["get", "n"], 1], 2]], w]),
      },
    }, firstSymbol);
  });
  // Where a European country's trains run on past its track, in its
  // railroads' colors under the track itself, left out in a region whose
  // own track is drawn (see loadAbroad).
  map.addSource("rail-abroad", { type: "geojson", data: abroadGeo, tolerance: 0.6 });
  map.addLayer({
    id: "tt-rail-abroad",
    type: "line",
    source: "rail-abroad",
    filter: abroadFilter(),
    layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": networkColor("a"), "line-opacity": colors.railOpacity, "line-width": byZoom((w) => w) },
  }, "tt-rail-casing");
  // A railroad's or a line's track while its page is open (applyFocus): a
  // thick solid line in its color, over the strands. (It was a thinner, part-transparent line
  // inside a wide soft glow, which read as a smear along every branch.)
  const boldLine = byZoom((w) => w * 2.2 + 1.5);
  map.addSource("focus", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({
    id: "tt-focus-line",
    type: "line",
    source: "focus",
    layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": ["get", "color"], "line-width": boldLine },
  }, firstSymbol);
  // Disruptions: where a railroad says no trains are running right now, the
  // track's colored strands give way to a thin broken line in the
  // railroad's color, as a line with no service is drawn on transit maps. A
  // strip in the map's own background color covers the strands first, so
  // nothing shows between the dashes; from city zoom a label says what's
  // happening ("Buses replace trains").
  const land = theme === "dark" ? baseLayers.find((l) => l.type === "background")?.paint?.["background-color"] || "#0c0c0c" : DAYLIGHT.background;
  map.addSource("disruptions", { type: "geojson", data: { type: "FeatureCollection", features: disruptionFeatures() } });
  map.addLayer({
    id: "tt-disruption-gap",
    type: "line",
    source: "disruptions",
    layout: { "line-join": "round", "line-cap": "butt" },
    paint: { "line-color": land, "line-width": byZoom((w) => w * 3 + 3) },
  }, firstSymbol);
  map.addLayer({
    id: "tt-disruption-line",
    type: "line",
    source: "disruptions",
    layout: { "line-join": "round", "line-cap": "butt" },
    paint: { "line-color": ["get", "color"], "line-opacity": 0.7, "line-width": byZoom((w) => w * 0.8 + 0.5), "line-dasharray": [2, 1.6] },
  }, firstSymbol);
  map.addLayer({
    id: "tt-disruption-label",
    type: "symbol",
    source: "disruptions",
    minzoom: 9,
    layout: {
      "symbol-placement": "line",
      "symbol-spacing": 320,
      "text-field": ["get", "label"],
      "text-font": ["Noto Sans Regular"],
      "text-size": 11,
      "text-offset": [0, -1.1],
      "text-max-angle": 30,
    },
    paint: { "text-color": colors.stationText, "text-halo-color": colors.halo, "text-halo-width": 1.5 },
  });
  // Construction that leaves trains running (js/disruptions.js loadWorks):
  // amber stripes along the stretch, under the track's own strands so they
  // show on both sides of it. From city zoom a label says what it is. (A
  // station being worked on gets a ring, with the stations below.)
  if (!map.hasImage("work-ring")) map.addImage("work-ring", workRingImage(), { pixelRatio: 2 });
  map.addSource("works", { type: "geojson", data: { type: "FeatureCollection", features: workFeatures() } });
  map.addLayer({
    id: "tt-work-stripes",
    type: "line",
    source: "works",
    filter: ["==", ["geometry-type"], "LineString"],
    layout: { "line-join": "round", "line-cap": "butt" },
    paint: { "line-color": WORK_AMBER, "line-width": byZoom((w) => w * 2.6 + 5), "line-dasharray": [0.5, 0.5] },
  }, "tt-rail-casing");
  map.addLayer({
    id: "tt-work-label",
    type: "symbol",
    source: "works",
    minzoom: 10,
    filter: ["==", ["geometry-type"], "LineString"],
    layout: {
      "symbol-placement": "line",
      "symbol-spacing": 320,
      "text-field": ["get", "label"],
      "text-font": ["Noto Sans Regular"],
      "text-size": 11,
      "text-offset": [0, -1.4],
      "text-max-angle": 30,
    },
    paint: { "text-color": colors.stationText, "text-halo-color": colors.halo, "text-halo-width": 1.5 },
  });
  // Other main-line track (freight) from the basemap, faintly, when zoomed in.
  // Yards, sidings and spurs are left out; they turn terminals into a tangle.
  map.addLayer({
    id: "tt-rail-other",
    type: "line",
    source: "openmaptiles",
    "source-layer": "transportation",
    minzoom: 10,
    filter: ["all", ["==", ["get", "class"], "rail"], ["!", ["has", "service"]]],
    paint: { "line-color": colors.railCommuter, "line-opacity": 0.45, "line-width": 1 },
  }, "tt-rail-casing");

  // Outlines of major terminals (platforms and building), from city zoom.
  map.addSource("footprints", { type: "geojson", data: footprintCollection() });
  map.addLayer({
    id: "tt-footprint-fill",
    type: "fill",
    source: "footprints",
    minzoom: 11.5,
    layout: { visibility: state.showStations ? "visible" : "none" },
    paint: { "fill-color": ["get", "color"], "fill-opacity": ["interpolate", ["linear"], ["zoom"], 11.5, 0, 12.5, colors.footprintOpacity] },
  }, "tt-rail-casing");
  map.addLayer({
    id: "tt-footprint-line",
    type: "line",
    source: "footprints",
    minzoom: 11.5,
    layout: { visibility: state.showStations ? "visible" : "none", "line-join": "round" },
    paint: {
      "line-color": ["get", "color"],
      "line-width": ["interpolate", ["linear"], ["zoom"], 12, 1, 16, 2],
      "line-opacity": ["interpolate", ["linear"], ["zoom"], 11.5, 0, 12.5, 0.75],
    },
  }, firstSymbol);

  // Stations sit under the trains. Intercity stops appear from regional zoom,
  // commuter stops once you're looking at a metro area.
  addFadedSource("stations", stationCollection());
  const stationPaint = (r, from) => ({
    "circle-radius": r,
    "circle-color": colors.stationFill,
    "circle-stroke-color": ["get", "color"],
    "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 5, 1.3, 12, 2.2],
    "circle-opacity": zoomFade(from),
    "circle-stroke-opacity": zoomFade(from),
  });
  // Each station from the zoom before the one stationCollection() spreads it
  // out to (fading in, see zoomFade), and its name from that zoom.
  const spreadTo = (prop) => (prop === "z" ? SHOWN_FROM_Z : [">=", ["zoom"], ["get", prop]]);
  // A dashed amber ring round a station being worked on (its "work"), shown
  // exactly when its dot is: from the same zoom, spread out the same way,
  // and put away with the stations.
  map.addLayer({
    id: "tt-work-rings",
    layout: {
      visibility: state.showStations ? "visible" : "none",
      "icon-image": "work-ring",
      "icon-size": ["interpolate", ["linear"], ["zoom"], 4.5, 0.4, 8, 0.6, 10, 0.75, 14, 1],
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
    },
    type: "symbol",
    source: "stations",
    minzoom: DOT_FLOOR.major,
    filter: ["all", ["!=", ["coalesce", ["get", "work"], ""], ""], spreadTo("z"),
      ["any", ["get", "major"], [">=", ["zoom"], DOT_FLOOR.minor]]],
    paint: { "icon-opacity": zoomFade(DOT_FLOOR.major) },
  });
  map.addLayer({
    id: "tt-stations-minor",
    layout: { visibility: state.showStations ? "visible" : "none" },
    type: "circle",
    source: "stations",
    minzoom: DOT_FLOOR.minor,
    filter: ["all", ["!", ["get", "major"]], spreadTo("z")],
    paint: stationPaint(["interpolate", ["linear"], ["zoom"], 8, 2.2, 12, 5, 15, 7], DOT_FLOOR.minor),
  });
  map.addLayer({
    id: "tt-stations-major",
    layout: { visibility: state.showStations ? "visible" : "none" },
    type: "circle",
    source: "stations",
    minzoom: DOT_FLOOR.major,
    filter: ["all", ["get", "major"], spreadTo("z")],
    paint: stationPaint(["interpolate", ["linear"], ["zoom"], 4.5, 1.8, 8, 3.6, 12, 6, 15, 8], DOT_FLOOR.major),
  });
  // Selected station: a ping, a soft shadow, then a white disc ringed in the
  // station's color, lifted above the map.
  const stationSel = ["==", ["get", "id"], ""];
  map.addLayer({
    id: "tt-station-ping",
    type: "circle",
    source: "stations",
    filter: stationSel,
    paint: PING_PAINT,
  });
  map.addLayer({
    id: "tt-station-shadow",
    type: "circle",
    source: "stations",
    filter: stationSel,
    paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 4, 9, 12, 14], "circle-color": "#000", "circle-opacity": 0.22, "circle-blur": 0.9, "circle-translate": [0, 1] },
  });
  map.addLayer({
    id: "tt-station-selected",
    type: "circle",
    source: "stations",
    filter: stationSel,
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 4, 6, 12, 10],
      "circle-color": colors.stationFill,
      "circle-stroke-color": ["get", "color"],
      "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 4, 2.5, 12, 3.5],
    },
  });
  // Station names (most of the basemap's place names are hidden), spread
  // out as stationCollection() does: the busiest stations' from 4.5,
  // intercity stations' from 7 and the rest from 9 where there's room. Labels
  // that would collide are dropped, busiest stations first in line.
  map.addLayer({
    id: "tt-station-labels",
    type: "symbol",
    source: "stations",
    minzoom: LABEL_FLOOR.top,
    filter: spreadTo("lz"),
    layout: {
      "text-field": ["get", "name"],
      "text-font": ["case", ["get", "top"], ["literal", ["Noto Sans Bold"]], ["literal", ["Noto Sans Regular"]]],
      "text-size": ["interpolate", ["linear"], ["zoom"], 4.5, 10, 9, 11, 15, 13],
      "text-max-width": 8,
      "text-variable-anchor": ["top", "bottom", "right", "left"],
      "text-radial-offset": ["interpolate", ["linear"], ["zoom"], 4.5, 0.6, 12, 0.9],
      "text-padding": 3,
      "symbol-sort-key": ["-", ["get", "rank"]],
      visibility: state.showStations ? "visible" : "none",
    },
    paint: {
      "text-color": ["case", ["get", "major"], colors.text, colors.stationText],
      "text-halo-color": colors.halo,
      "text-halo-width": 1.5,
      "text-opacity": FADE, // and MapLibre's own fade as a name comes in
    },
  });


  // A selected terminal's outline is drawn bolder.
  map.addLayer({
    id: "tt-footprint-selected",
    type: "line",
    source: "footprints",
    filter: stationSel,
    layout: { "line-join": "round" },
    paint: { "line-color": ["get", "color"], "line-width": ["interpolate", ["linear"], ["zoom"], 11, 2, 16, 3.5] },
  }, "tt-station-ping");

  addFadedSource("trains", featureCollection());

  map.addLayer({
    id: "tt-trains",
    type: "symbol",
    source: "trains",
    layout: {
      "icon-image": ["concat", "tt-", ["get", "agency"], ["case", ["get", "hasBearing"], "-arrow", "-dot"]],
      "icon-size": trainIconSize(),
      "icon-rotate": ["get", "bearing"],
      "icon-rotation-alignment": "map",
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
      "symbol-sort-key": ["get", "drawOrder"],
    },
    filter: ["all", SHOWN_FROM_Z, NOT_CARS], // spread out by importance (spreadTrains)
    paint: { "icon-opacity": zoomFade(TRAIN_FLOOR, ["case", ["get", "stale"], 0.45, 1]) },
  });
  // Zoomed in, each train car by car (traincars.js) in place of its arrow.
  map.addLayer(trainCars.layer("tt-cars"));

  // Ride location: the rider, a white-ringed blue dot on their train's
  // route, over its arrow. Faded once their last fix is too old to place
  // the train (rideModeCollection).
  map.addSource("tt-you", { type: "geojson", data: rideModeCollection() });
  map.addLayer({
    id: "tt-you",
    type: "circle",
    source: "tt-you",
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 5, 4, 12, 6],
      "circle-color": "#1a73e8",
      "circle-stroke-color": "#fff",
      "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 5, 1.5, 12, 2.5],
      "circle-opacity": ["case", ["get", "stale"], 0.4, 1],
      "circle-stroke-opacity": ["case", ["get", "stale"], 0.4, 1],
    },
  });

  // Each train is labeled with its plate once there's room for it. Plates
  // collide with each other instead of piling up, and intercity trains win
  // ties. The selected and tracked trains' plates are placed first and shown
  // at every zoom (see applySelectionFilter); they stay in this layer so
  // selecting a train never makes its plate blink.
  map.addLayer({
    id: "tt-labels",
    type: "symbol",
    source: "trains",
    filter: ["all", NOT_CARS, [">=", ["zoom"], 8], [">=", ["zoom"], ["get", "z"]]], // zoomed further out, trains are unlabeled arrows
    layout: {
      "text-field": ["get", "plate"],
      "text-font": ["Noto Sans Bold"],
      "text-size": ["interpolate", ["linear"], ["zoom"], 8, 11, 12, 12],
      // Beside the marker, clear of the white rim; the first one that fits wins.
      "text-variable-anchor-offset": plateOffset(),
      "icon-image": ["concat", "tt-plate-", ["get", "agency"]], // fitted around the number
      "icon-text-fit": "both",
      "icon-text-fit-padding": [0.5, 3, 0.5, 3],
      "text-padding": 2,
      "symbol-sort-key": ["get", "labelOrder"],
    },
    paint: { "text-color": "#121417", "text-opacity": FADE, "icon-opacity": FADE },
  });

  map.addLayer({
    id: "tt-station-selected-label",
    type: "symbol",
    source: "stations",
    filter: stationSel,
    layout: {
      "text-field": ["get", "name"],
      "text-font": ["Noto Sans Bold"],
      "text-size": 13,
      "text-anchor": "bottom",
      "text-offset": [0, -2.2],
      "icon-image": "tt-tag-station", // fitted around the text, so it moves with it
      "icon-text-fit": "both",
      "icon-text-fit-padding": [3, 8, 3, 8],
      "text-allow-overlap": true,
      "icon-allow-overlap": true,
      // Always shown, and other labels placed after it move out of its way.
      "text-ignore-placement": false,
      "icon-ignore-placement": false,
    },
    paint: { "text-color": theme === "dark" ? "#16181c" : "#ffffff" },
  });


  applySelectionFilter();
}

map.on("style.load", () => {
  // Zoomed out, the map is a globe; MapLibre flattens it as it zooms in.
  map.setProjection({ type: "globe" });
  addLayers();
  applyFocus();
  ovBase = {}; // the layers just added have their own filters again
  applyOverview();
});

map.once("load", foldCredits);

// ---------- Train features ----------

// Trains in lists (search, a station's trains): every train of the railroads
// switched on, whichever of them the map is showing (visible(), below).
const inLists = (t) => !state.hidden.has(t.agency);

// Trains drawn on the map.
function visible(t) {
  // A train's page (opened from the map, a list or a tracked train) shows
  // that train alone; closing it brings the others back.
  if (state.selected) return t.id === state.selected;
  if (state.hidden.has(t.agency)) return false;
  // A railroad's page (and its lines') shows only its trains.
  if (state.railroad && t.agency !== state.railroad) return false;
  // The selected and tracked trains always show.
  if (t.id === state.selected || state.tracked.some((r) => r.id === t.id)) return true;
  // With the pins up, only a tracked train's country's trains show; on a
  // country's page, only its railroads' (and a tracked train's country's).
  const country = AGENCIES[t.agency]?.country;
  if (ovHidden) return trackedCountries.has(country) || t.agency === state.railroad;
  // A country picked and the map still out at its scale: its trains alone,
  // not those of a neighbor picked before it, whose feed has stopped.
  if (ovNarrowed() && country !== ovFocus && !trackedCountries.has(country)) return false;
  if (shownCountry && country !== shownCountry && !trackedCountries.has(country)) return false;
  // While a train is tracked, the tracked ones show alone.
  return !state.tracked.length;
}

// A train's line, shortened for its plate ("Northeast Corridor",
// "Fall River/New Bedford"); its number when it has no line.
const shortLine = (t) => (t.route || "").replace(/\s+(Line|Branch)$/i, "").trim() || t.number || AGENCIES[t.agency].short;

// How much a train matters on a map zoomed out, from its run rather than its
// railroad's kind: how far it goes (its stops joined up) and how far apart it
// stops. An AVE (550 km, a stop every 110) or the California Zephyr comes
// first, then an Ex across Czechia (360 km, every 23), a regional (130 km,
// every 15), and last a local stopping every couple of kilometers, whichever
// railroad runs it. Feeds drop the stops a train has passed, so a train
// keeps the best score its run has had. A train placed from the timetable,
// or whose fix is old, counts a little less; one calling at a station the
// rider has looked up a little more.
const runScores = new Map(); // train id -> { n: stops it was scored from, score }
const clamp01 = (v) => Math.max(0, Math.min(1, v));
function runScore(t) {
  const had = runScores.get(t.id);
  if (had && had.n === t.stops?.length) return had.score;
  const pts = (t.stops || []).map((s) => s.key && state.stopPos.get(s.key)).filter(Boolean);
  // Without stops placed (a feed naming only the next stop): by its railroad's kind.
  if (pts.length < 2) return had?.score ?? (AGENCIES[t.agency].kind === "intercity" ? 0.55 : 0.3);
  let path = 0;
  for (let i = 1; i < pts.length; i++) path += meters(pts[i - 1], pts[i]) / 1000;
  const every = path / (pts.length - 1);
  // 8 km to 1,000 km, and a stop every 2 km to every 90.
  const score = 0.45 * clamp01((Math.log2(Math.max(1, path)) - 3) / 7) + 0.55 * clamp01((Math.log2(Math.max(0.1, every)) - 1) / 5.5);
  runScores.set(t.id, { n: t.stops.length, score: Math.max(score, had?.score ?? 0) });
  return runScores.get(t.id).score;
}
function riderStopKeys() {
  const keys = new Set();
  for (const r of state.recents) if (r.kind === "station") for (const k of state.stations.get(r.id)?.keys || []) keys.add(k);
  return keys;
}
function importance(t, riders) {
  return runScore(t) - (t.estimated ? 0.1 : 0) - (Date.now() - t.updated > STALE_MS && !t.estimated ? 0.1 : 0) +
    (riders.size && t.stops?.some((s) => riders.has(s.key)) ? 0.25 : 0);
}

// Trains are spread out as stations are (see spreadOut): most important
// first, each from the zoom at which it's TRAIN_GAP px from every more
// important train showing by then, and every one by TRAIN_ALL. The selected
// and tracked trains show at every zoom. A train on screen keeps its place
// until another comes well inside its room, so trains passing each other
// don't blink. Worked out when the trains or which are shown change, from
// where each is heading, not on every frame of their slide.
const TRAIN_GAP = 26, TRAIN_ALL = 11, TRAIN_FLOOR = 2; // (26: the markers are a notch larger zoomed out than when this was 22)
let trainZooms = new Map(), trainRanks = new Map(), trainZoomsOf = null, trainZoomsKey = "";
function spreadTrains(shown) {
  const key = [shown.length, state.selected, state.railroad, [...state.hidden].join(), state.tracked.map((r) => r.id).join()].join("|");
  if (trainZoomsOf === state.trains && trainZoomsKey === key) return trainZooms;
  for (const id of runScores.keys()) if (!state.trains.has(id)) runScores.delete(id);
  const riders = riderStopKeys(), pinned = new Set([state.selected, ...state.tracked.map((r) => r.id)]);
  const items = shown.map((t) => {
    const p = targetOf(t);
    return { t, pinned: pinned.has(t.id), rank: importance(t, riders), x: mercX(p.lon), y: mercY(p.lat), z: 0, clear2: 0 };
  });
  items.sort((a, b) => b.pinned - a.pinned || b.rank - a.rank || (a.t.id < b.t.id ? -1 : 1));
  const now = map.getZoom(), before = trainZooms;
  spreadOut(items, TRAIN_GAP, "z", () => TRAIN_FLOOR, {
    cap: TRAIN_ALL,
    keep: (it) => it.pinned,
    slack: (it) => ((before.get(it.t.id) ?? Infinity) <= now ? 0.7 : 1),
  });
  trainZooms = new Map(items.map((it) => [it.t.id, it.z > TRAIN_FLOOR ? it.z : 0]));
  trainRanks = new Map(items.map((it) => [it.t.id, it.rank]));
  trainZoomsOf = state.trains;
  trainZoomsKey = key;
  return trainZooms;
}

function featureCollection() {
  const features = [];
  const shown = [...state.trains.values()].filter(visible), zooms = spreadTrains(shown);
  for (const t of shown) {
    const pos = state.display.get(t.id) || targetOf(t), rank = trainRanks.get(t.id) || 0;
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [pos.lon, pos.lat] },
      properties: {
        id: t.id,
        agency: t.agency,
        color: AGENCIES[t.agency].color,
        plate: plateText(t),
        cars: trainCars.own.has(t.id), // drawn car by car instead
        bearing: targetOf(t).bearing ?? 0,
        hasBearing: targetOf(t).bearing != null,
        stale: isStale(t),
        drawOrder: rank, // the more important on top
        labelOrder: -rank, // and its plate placed first
        z: zooms.get(t.id) || 0, // shown from (see spreadTrains)
        g: t.agency,
      },
    });
  }
  return { type: "FeatureCollection", features };
}

function redraw() {
  setFaded("trains", featureCollection());
  if (map.getLayer("tt-cars")) map.triggerRepaint();
}

// Trains at their true length, zoomed in (traincars.js).
const plateText = (t) => (state.labels === "line" ? shortLine(t) : t.number || AGENCIES[t.agency].short);
const isStale = (t) => Date.now() - t.updated > STALE_MS && !t.estimated;
const carsOfTrain = new WeakMap(); // train -> { from: its feed's cars, cars }
const trainCars = new TrainCars({
  map,
  rail: () => state.rail,
  list: () => [...state.trains.values()].filter(visible),
  place(t) {
    const p = targetOf(t), at = state.display.get(t.id) || p;
    return { lon: at.lon, lat: at.lat, bearing: p.bearing };
  },
  cars(t) {
    const had = carsOfTrain.get(t);
    if (had && had.from === t.cars) return had.cars;
    const c = consistOf(t); // null too while a plug-in railroad's cars load: asked again then
    if (!c) return null;
    const cars = carLengths(c);
    carsOfTrain.set(t, { from: t.cars, cars });
    return cars;
  },
  look(t) {
    const selected = t.id === state.selected, pinned = selected || state.tracked.some((r) => r.id === t.id);
    return {
      selected, pinned, color: AGENCIES[t.agency].color, country: AGENCIES[t.agency].country, rank: trainRanks.get(t.id) || 0, faded: isStale(t),
      plate: state.labels === "none" && !pinned ? null : plateText(t),
    };
  },
  station(lon, lat, t) {
    for (const [key, p] of state.stopPos) {
      if (Math.abs(p.lat - lat) < 0.005 && Math.abs(p.lon - lon) < 0.008 && key.startsWith(stopKey(t.agency, "")) && meters(p, { lat, lon }) < 450) return true;
    }
    return false;
  },
  ink: () => (theme === "dark" ? ["#eceef1", "#16181c"] : ["#1b1d21", "#ffffff"]),
  changed: () => setTimeout(redraw), // after the frame being drawn
});

// The track from one point to the next, or a straight line where the track
// doesn't join them within reason.
function traceLeg(a, b, agency) {
  const path = state.rail.route(state.rail.snap([a.lon, a.lat], 1500, agency), state.rail.snap([b.lon, b.lat], 1500, agency), agency);
  return path && path.length < meters(a, b) * 2.5 + 2000 ? path.coords : [[a.lon, a.lat], [b.lon, b.lat]];
}

function agencyShown(agency) {
  if (state.hidden.has(agency)) return false;
  const src = SOURCES.find((s) => s.agencies.includes(agency));
  return src && sourceAvailability(src).ok;
}

// Draw each station on its railroad's track: the nearest point on the track
// of its first (highest-priority) railroad within STATION_SNAP_M.
const STATION_SNAP_M = 400;
function snapStations() {
  if (!state.rail) return;
  for (const st of state.stations.values()) {
    st.draw = null;
    for (const m of st.members) {
      const s = state.rail.snap([st.lon, st.lat], STATION_SNAP_M, m.agency);
      if (s && state.rail.lines[s.line].nets.includes(m.agency)) {
        const [lon, lat] = state.rail.at(s.line, s.along).point;
        st.draw = { lon, lat };
        break;
      }
    }
  }
  redrawStations();
}
const stationPos = (st) => st.draw || st;

// A station's railroads on the map: those switched on, and on a railroad's
// or line's page only that railroad.
const stationAgencies = (st) => st.agencies.filter((a) => agencyShown(a) && (!state.railroad || a === state.railroad));

// The lines a station is on ("Kitchener line · Lakeshore West line"), for
// search: its railroads' lines, or the railroad's name where
// its stations don't name lines (Amtrak). Main lines (most stations) first;
// two, then how many more.
let lineSizes = null; // "railroad|line" -> stations on it
function lineSize(agency, line) {
  if (!lineSizes) {
    lineSizes = new Map();
    for (const s of state.stations.values()) {
      for (const m of s.members) for (const l of m.lines || []) lineSizes.set(`${m.agency}|${l}`, (lineSizes.get(`${m.agency}|${l}`) || 0) + 1);
    }
  }
  return lineSizes.get(`${agency}|${line}`) || 0;
}
function stationLinesText(st, agencies = st.agencies) {
  const out = [];
  for (const m of st.members) {
    if (!agencies.includes(m.agency)) continue;
    const named = (m.lines || []).filter((l) => l && l !== "City Terminal Zone").sort((x, y) => lineSize(m.agency, y) - lineSize(m.agency, x));
    for (const l of named.length ? named : [AGENCIES[m.agency].short]) if (!out.includes(l)) out.push(l);
  }
  return out.length > 2 ? `${out.slice(0, 2).join(" · ")} +${out.length - 2} more` : out.join(" · ");
}

// Stations are spread out so the map stays readable where a railroad stops
// everywhere (Czechia's 1,800 intercity stops), the way a basemap thins its
// place names: busiest first, each station shows from the zoom at which it
// sits STATION_GAP px from every busier one showing by then, and its name
// LABEL_GAP px from every busier name. Never before its layer's own zoom
// (intercity stations from 4.5, the rest from 8; names from 7 and 9, the
// busiest from 4.5), and every one by ALL_SHOWN. Whole zooms, as the layers'
// filters see them.
const STATION_GAP = 26, LABEL_GAP = 60, ALL_SHOWN = 13;
const DOT_FLOOR = { major: 4.5, minor: 8 }, LABEL_FLOOR = { top: 4.5, major: 7, minor: 9 };
const mercX = (lon) => (lon + 180) / 360;
const mercY = (lat) => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
};
// Sets item[key] for each item, in order of priority: floorOf(item), or the
// first whole zoom it's gap px from every earlier item showing by then (and
// by cap, at the latest). An item kept (keep(item)) is never pushed later;
// one given slack (slack(item), below 1) can sit closer, so what's on screen
// stays there until it's well inside another's room.
function spreadOut(items, gap, key, floorOf, { cap = ALL_SHOWN, keep = () => false, slack = () => 1 } = {}) {
  // Two items further apart than this (in world widths) are gap px apart by
  // the lowest floor: a grid of it finds the rest.
  const floors = items.map(floorOf);
  const reach = gap / (512 * 2 ** floors.reduce((a, b) => Math.min(a, b), 4.5));
  // Squared, the distance two items must be apart to be gap px apart at zoom z.
  const clear2 = (z) => (gap / (512 * 2 ** z)) ** 2;
  const grid = new Map(); // cell -> items placed in it
  items.forEach((it, i) => {
    let z = floors[i];
    const room = slack(it) ** 2;
    let mine = clear2(z) * room;
    const cx = Math.floor(it.x / reach), cy = Math.floor(it.y / reach);
    for (let dx = -1; dx <= 1 && !keep(it); dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const o of grid.get((cx + dx) * 65536 + cy + dy) || []) {
          // Too close at both their zooms: it waits until they're gap px apart.
          const d2 = (o.x - it.x) ** 2 + (o.y - it.y) ** 2;
          if (d2 >= mine || d2 >= o.clear2) continue;
          z = d2 ? Math.min(cap, Math.ceil(Math.log2(gap * Math.sqrt(room) / (512 * Math.sqrt(d2))))) : cap;
          mine = clear2(z) * room;
        }
      }
    }
    it[key] = z;
    it.clear2 = mine;
    const c = cx * 65536 + cy;
    if (!grid.has(c)) grid.set(c, []);
    grid.get(c).push(it);
  });
}

function stationCollection() {
  const items = [], atWork = stationWorks();
  for (const st of state.stations.values()) {
    const shown = stationAgencies(st);
    if (!shown.length) continue;
    const pos = stationPos(st);
    const major = st.major && shown.some((a) => AGENCIES[a].kind === "intercity");
    items.push({ st, shown, pos, major, top: !!st.top, x: mercX(pos.lon), y: mercY(pos.lat), dot: 0, label: 0, clear2: 0 });
  }
  items.sort((a, b) => b.top - a.top || b.st.rank - a.st.rank || (a.st.id < b.st.id ? -1 : 1));
  const dotFloor = (it) => (it.major ? DOT_FLOOR.major : DOT_FLOOR.minor);
  spreadOut(items, STATION_GAP, "dot", dotFloor);
  // A name never shows before its station, except the busiest commuter
  // stations', named before their railroads' stations show at all.
  spreadOut(items, LABEL_GAP, "label", (it) => Math.max(it.top ? LABEL_FLOOR.top : it.major ? LABEL_FLOOR.major : LABEL_FLOOR.minor, it.top && !it.major ? 0 : it.dot));
  // Drawn least busy first, so a busier station sits on top where they meet.
  const features = items.reverse().map(({ st, shown, pos, major, top, dot, label }) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [pos.lon, pos.lat] },
    properties: {
      id: st.id,
      name: st.name,
      major,
      color: AGENCIES[shown[0]].color,
      rank: st.rank,
      top,
      z: dot > dotFloor({ major }) ? dot : 0, // 0: from its layer's own zoom
      lz: label > LABEL_FLOOR.top ? label : 0,
      g: shown[0], // fades in with its railroad (see setFaded)
      cs: countriesOf(shown), // its railroads' countries (applyOverview)
      work: atWork.get(st.id) || "", // construction here (tt-work-rings)
    },
  }));
  return { type: "FeatureCollection", features };
}
const countriesOf = (ids) => [...new Set(ids.map((id) => AGENCIES[id]?.country).filter(Boolean))].join(",");

function footprintCollection() {
  const features = [];
  for (const st of state.stations.values()) {
    if (!st.footprint) continue;
    const shown = stationAgencies(st);
    if (!shown.length) continue;
    features.push({
      type: "Feature",
      geometry: { type: "Polygon", coordinates: [st.footprint] },
      properties: { id: st.id, color: AGENCIES[shown[0]].color },
    });
  }
  return { type: "FeatureCollection", features };
}

// Rail lines drawn for the railroads currently shown. Hiding a railroad in the
// list removes its strands; shared track redraws with the railroads that
// remain, side by side. Railroads drawn but not tracked live (MARC, VRE, ...)
// always show.
function networkShown(net) {
  return !(AGENCIES[net] && state.hidden.has(net));
}

function railCollection() {
  const src = state.railGeo;
  if (!src) return { type: "FeatureCollection", features: [] };
  const features = [];
  for (const f of src.features) {
    const p = f.properties;
    const nets = [p.a, p.b, p.c].filter((n) => n && networkShown(n));
    if (!nets.length) continue;
    // cs: the countries of the railroads on it ("IT,CH"), for showing a
    // picked country's alone (applyOverview).
    const props = { n: nets.length, a: nets[0], b: nets[1], c: nets[2], g: nets[0], cs: countriesOf(nets) };
    if (p.h) props.h = 1;
    features.push({ type: "Feature", geometry: f.geometry, properties: props });
  }
  return { type: "FeatureCollection", features };
}

function redrawRail() {
  setFaded("rail", railCollection());
  redrawDisruptions();
  redrawWorks();
  applyFocus();
}
// Only the disruptions' own small source: redrawing the rail source would
// re-send every track to the map (and, during startup, hold up its load).
function redrawDisruptions() {
  map.getSource("disruptions")?.setData({ type: "FeatureCollection", features: disruptionFeatures() });
}

// ---------- Disruptions ----------
// Stretches where a railroad says no trains are running right now
// (js/disruptions.js), traced along its track: between the two stations its
// notice names, else the two furthest apart of the stations it lists, else
// (a whole MBTA line) the line's two ends. Then trimmed to the stations that
// only the lines it's about serve, so track other trains still run on isn't
// marked: "between Bridgeport and Waterbury" starts at Derby-Shelton, the
// first station on the Waterbury Branch alone. Refreshed every five minutes.
let disruptions = [];      // from loadDisruptions()
let disruptionGeo = null;  // their features, traced once the track and stations are in
async function refreshDisruptions() {
  disruptions = await loadDisruptions(RELAY).catch(() => disruptions);
  disruptionGeo = null;
  redrawDisruptions();
  if (state.station) renderDetail(); // its "No trains here" note
}
setInterval(() => !document.hidden && refreshDisruptions(), 5 * 60 * 1000);
setInterval(() => !document.hidden && refreshWorks(), 10 * 60 * 1000);

function disruptionEnds(d) {
  const named = (name) => {
    for (const n of [name, name.split("/")[0]]) {
      const p = state.stopByName.get(`${d.agency}:${norm(n)}`);
      if (p) return p;
    }
    return null;
  };
  const between = d.between?.map(named);
  if (between?.[0] && between[1]) return between;
  let pts = d.stops.map((id) => state.stopPos.get(stopKey(d.agency, id))).filter(Boolean);
  if (pts.length < 2 && d.line) {
    pts = [...state.stations.values()].flatMap((st) => st.members)
      .filter((m) => m.agency === d.agency && (m.lines || []).some((l) => l.startsWith(d.line)));
  }
  let best = null;
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const m = meters(pts[i], pts[j]);
      if (!best || m > best[2]) best = [pts[i], pts[j], m];
    }
  }
  return best && best[2] > 300 ? [best[0], best[1]] : null;
}

const unservedAt = new Map(); // station id -> disruptions that leave it with no trains of their railroad
function disruptionFeatures() {
  if (!state.rail || !state.stations.size) return [];
  if (!disruptionGeo) unservedAt.clear();
  disruptionGeo ??= disruptions.flatMap((d) => {
    const ends = disruptionEnds(d);
    if (!ends) return [];
    const [p, q] = ends;
    const path = state.rail.route(state.rail.snap([p.lon, p.lat], 1500, d.agency), state.rail.snap([q.lon, q.lat], 1500, d.agency), d.agency, stopLines(d));
    // A route far longer than the gap went some other way: better not drawn.
    if (!path || path.coords.length < 2 || path.length > meters(p, q) * 2.5 + 5000) return [];
    const coords = d.routes.length ? ownStretch(d, path) : path.coords;
    if (coords) markUnserved(d, coords, ends);
    return coords ? [{ type: "Feature", geometry: { type: "LineString", coordinates: coords }, properties: { id: d.id, agency: d.agency, color: AGENCIES[d.agency].color, label: T(d.buses ? "Buses replace trains" : "No trains") } }] : [];
  });
  return disruptionGeo.filter((f) => agencyShown(f.properties.agency));
}

// The stations along a disruption's stretch that no train of its railroad
// reaches right now: all of them, except an end the notice names that the
// line carries on past, with another of its stops just beyond, off the
// stretch. "Buses replace trains between Southeast and Wassaic": trains
// still come up to Southeast from the south; every stop from Patterson to
// Wassaic has none. A stretch trimmed to the stations only its lines serve
// ("between Bridgeport and Waterbury" starts at Derby-Shelton) has none at
// either end.
function markUnserved(d, coords, ends) {
  const lons = coords.map((c) => c[0]), lats = coords.map((c) => c[1]);
  const box = { w: Math.min(...lons) - 0.02, e: Math.max(...lons) + 0.02, s: Math.min(...lats) - 0.02, n: Math.max(...lats) + 0.02 };
  const kx = Math.cos((lats[0] * Math.PI) / 180);
  const gap = (c, m) => Math.hypot((c[0] - m.lon) * kx, c[1] - m.lat) * 111320;
  const on = [];
  for (const st of state.stations.values()) {
    const m = st.members.find((x) => x.agency === d.agency);
    if (!m || m.lon < box.w || m.lon > box.e || m.lat < box.s || m.lat > box.n) continue;
    if (coords.some((c) => gap(c, m) < 400)) on.push({ st, m });
  }
  const ids = new Set(on.map((x) => x.st.id));
  const onItsLine = (x) => x.agency === d.agency && (!d.routes.length || (x.lines || []).some((l) => aboutLine(d, l)));
  for (const { st, m } of on) {
    const atEnd = gap(coords[0], m) < 600 || gap(coords[coords.length - 1], m) < 600;
    if (atEnd && ends.some((e) => meters(e, m) < 600)) {
      const beyond = [...state.stations.values()].some((o) => !ids.has(o.id) && o.members.some((x) => onItsLine(x) && meters(x, m) < 15000));
      if (beyond) continue;
    }
    if (!unservedAt.has(st.id)) unservedAt.set(st.id, []);
    unservedAt.get(st.id).push(d);
  }
}
// The disruptions leaving a station with no trains of a railroad shown.
function unservedHere(st) {
  disruptionFeatures(); // traced, and the stations marked, if they weren't yet
  return (unservedAt.get(st.id) || []).filter((d) => agencyShown(d.agency));
}

// The part of a disruption's path between the first and last stations along
// it served only by the lines it's about; none such, nothing drawn.
function ownStretch(d, path) {
  const kx = Math.cos((path.coords[0][1] * Math.PI) / 180);
  const along = [];
  for (const st of state.stations.values()) {
    const m = st.members.find((x) => x.agency === d.agency);
    if (!m?.lines?.length) continue;
    let best = Infinity, at = 0;
    path.coords.forEach((c, i) => {
      const dd = Math.hypot((c[0] - m.lon) * kx, c[1] - m.lat) * 111320;
      if (dd < best) { best = dd; at = path.cum[i]; }
    });
    if (best < 400) along.push({ at, own: m.lines.every((l) => aboutLine(d, l)) });
  }
  const own = along.filter((x) => x.own).sort((a, b) => a.at - b.at);
  if (!own.length) return null;
  const from = own[0].at, to = own[own.length - 1].at;
  if (to - from < 300) return null;
  const out = [path.at(from).point];
  path.coords.forEach((c, i) => { if (path.cum[i] > from && path.cum[i] < to) out.push(c); });
  out.push(path.at(to).point);
  return out;
}

// ---------- Construction ----------
// Work that leaves trains running (js/disruptions.js loadWorks), drawn as
// amber stripes along its stretch or a dashed amber ring round its station,
// each opening a page of its own (renderWork). Refreshed every ten minutes.
const WORK_AMBER = "#f5a524";
let works = [];          // from loadWorks()
let workGeo = null;      // their features, traced once the track and stations are in
const workPlaces = new Map(); // work id -> { kind: "line", coords, stations } | { kind: "station", st, stations }
let wantedWork = new URL(location.href).searchParams.get("work"); // a shared link's, opened once they're in
async function refreshWorks() {
  works = await loadWorks(RELAY).catch(() => works);
  workGeo = null;
  redrawWorks();
  if (wantedWork && works.some((w) => w.id === wantedWork)) openWork(wantedWork);
  wantedWork = null;
  if (state.work || state.station) renderDetail();
}
let workToFrame = null; // a work opened before the track was in: framed once it's traced
let ringsDrawn = ""; // the stations ringed when the stations were last drawn
function redrawWorks() {
  map.getSource("works")?.setData({ type: "FeatureCollection", features: workFeatures() });
  const rings = [...stationWorks()].join();
  if (rings !== ringsDrawn && map.getSource("stations")) redrawStations();
  if (state.work && workPlaces.has(state.work) && workToFrame === state.work) {
    workToFrame = null;
    frameWork(works.find((w) => w.id === state.work));
    renderDetail(); // its lines, and the trains due through it
  }
}

// A dashed amber ring, for a station being worked on (drawn at twice size).
function workRingImage() {
  const size = 64, c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d");
  g.strokeStyle = WORK_AMBER;
  g.lineWidth = 5;
  g.setLineDash([9, 6]);
  g.beginPath();
  g.arc(size / 2, size / 2, size / 2 - 5, 0, Math.PI * 2);
  g.stroke();
  return g.getImageData(0, 0, size, size);
}

// Where a piece of work is: the stretch between the two stations its notice
// names (or the two furthest apart of those it lists), traced along the
// railroad's track, with the stations along it in order; else the station
// it lists.
function workPlace(w) {
  const ends = disruptionEnds(w);
  if (ends && !state.rail) return null; // a stretch: traced once the track is in
  if (ends) {
    const [p, q] = ends;
    const path = state.rail.route(state.rail.snap([p.lon, p.lat], 1500, w.agency), state.rail.snap([q.lon, q.lat], 1500, w.agency), w.agency, stopLines(w));
    if (path && path.coords.length >= 2 && path.length <= meters(p, q) * 2.5 + 5000) {
      return { kind: "line", coords: path.coords, stations: stationsAlong(w.agency, path.coords) };
    }
  }
  const ids = [...new Set(w.stops.map((id) => state.stationOfKey?.get(stopKey(w.agency, id))).filter(Boolean))];
  const named = w.at && norm(w.at); // NS's and Norway's name their station
  const st = ids.map((id) => state.stations.get(id)).find(Boolean)
    || (named ? [...state.stations.values()].find((x) => x.members.some((m) => m.agency === w.agency && m.norm === named)) : null);
  return st ? { kind: "station", st, stations: [st] } : null;
}
function stationsAlong(agency, coords) {
  const lons = coords.map((c) => c[0]), lats = coords.map((c) => c[1]);
  const box = { w: Math.min(...lons) - 0.02, e: Math.max(...lons) + 0.02, s: Math.min(...lats) - 0.02, n: Math.max(...lats) + 0.02 };
  const kx = Math.cos((lats[0] * Math.PI) / 180);
  const out = [];
  for (const st of state.stations.values()) {
    const m = st.members.find((x) => x.agency === agency);
    if (!m || m.lon < box.w || m.lon > box.e || m.lat < box.s || m.lat > box.n) continue;
    let best = Infinity, at = 0;
    coords.forEach((c, i) => {
      const d = Math.hypot((c[0] - m.lon) * kx, c[1] - m.lat) * 111320;
      if (d < best) { best = d; at = i; }
    });
    if (best < 400) out.push({ st, at });
  }
  return out.sort((x, y) => x.at - y.at).map((x) => x.st);
}
function workFeatures() {
  if (!state.stations.size) return [];
  if (!workGeo) {
    workPlaces.clear();
    workGeo = works.flatMap((w) => {
      const place = workPlace(w);
      if (!place) return [];
      workPlaces.set(w.id, place);
      const properties = { id: w.id, agency: w.agency, label: T("Construction · trains running") };
      if (place.kind === "line") return [{ type: "Feature", geometry: { type: "LineString", coordinates: place.coords }, properties }];
      return []; // a station's: its ring is drawn with the stations (stationWorks)
    });
  }
  return workGeo.filter((f) => agencyShown(f.properties.agency));
}
// Each station being worked on, by its id: the first of its works shown.
function stationWorks() {
  workFeatures();
  const out = new Map();
  for (const w of works) {
    const place = workPlaces.get(w.id);
    if (place?.kind === "station" && agencyShown(w.agency) && !out.has(place.st.id)) out.set(place.st.id, w.id);
  }
  return out;
}
// The work drawn under a box on the map, if any.
function workAt(box) {
  const layers = ["tt-work-stripes", "tt-work-rings"].filter((l) => map.getLayer(l));
  const f = layers.length ? map.queryRenderedFeatures(box, { layers }).find(shownAt) : null;
  return f ? (f.layer.id === "tt-work-rings" ? f.properties.work : f.properties.id) || null : null;
}
// The works at a station, or along a stretch it's on.
function worksAt(st) {
  workFeatures();
  return works.filter((w) => agencyShown(w.agency) && workPlaces.get(w.id)?.stations.includes(st));
}

// What a piece of work is called: the stretch's two ends, or its station.
function workTitle(w) {
  const place = workPlaces.get(w.id);
  if (place?.kind === "station") return place.st.name;
  const sts = place?.stations || [];
  if (sts.length >= 2) return `${sts[0].name} → ${sts[sts.length - 1].name}`;
  if (w.between) return `${w.between[0]} → ${w.between[1]}`;
  return w.header;
}
const CONE_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M10.3 3.5h3.4l4.9 15H5.4zM8.4 9.5h7.2l.8 2.5H7.6zm-1.6 5h10.4l.8 2.5H6z" fill-rule="evenodd"/><rect x="3" y="18.5" width="18" height="2.5" rx="1" fill="currentColor"/></svg>';

// Its card on hover: the railroad, what it is, where.
function workCard(id) {
  const w = works.find((x) => x.id === id);
  if (!w) return "";
  const a = AGENCIES[w.agency];
  return `<div class="rail-net"><span class="dot" style="background:${WORK_AMBER}"></span>${esc(a.name)} · ${esc(T("Construction"))}</div>
    <div class="disruption-note">${esc(workTitle(w))}</div><div class="work-card-sub">${esc(T("Trains running"))} · ${esc(T(canHover ? "Click for details" : "Tap for details"))}</div>`;
}

function openWork(id, { fly = true } = {}) {
  const w = works.find((x) => x.id === id);
  if (!w) return;
  leavePage({ work: id });
  clearInterval(predictionTimer);
  closeTrackSheet();
  Object.assign(state, { selected: null, station: null, railroad: null, line: null, car: null, predictions: null, work: id });
  syncBack();
  setFollow(false);
  setUrlSelection();
  applySelectionFilter();
  showDetailView(true);
  renderAll();
  if (fly) frameWork(w);
  if (isPhone) setSheet("");
}
function frameWork(w) {
  workFeatures();
  const place = workPlaces.get(w.id);
  const b = new maplibregl.LngLatBounds();
  if (!place) {
    // Not traced yet (its track loads as the map nears it): the stations it
    // names, for now, and again once it's traced.
    workToFrame = w.id;
    const pts = disruptionEnds(w) || w.stops.map((id) => state.stopPos.get(stopKey(w.agency, id))).filter(Boolean);
    for (const p of pts) b.extend([p.lon, p.lat]);
    if (pts.length > 1) frameBounds(b, 13);
    else if (pts.length) map.flyTo({ center: [pts[0].lon, pts[0].lat], zoom: 12.5, padding: panelPadding(), duration: 900 });
    return;
  }
  if (place.kind === "station") {
    const at = stationPos(place.st);
    return void map.flyTo({ center: [at.lon, at.lat], zoom: Math.max(Math.min(map.getZoom(), 14), 12.5), padding: panelPadding(), duration: 900 });
  }
  for (const c of place.coords) b.extend(c);
  frameBounds(b, 13);
}

// When it's on: one stretch of time ("Since Jul 15, 2026", "until May
// 2027"), or its windows ahead, one a row, the one on now marked.
function workWhen(w) {
  const a = AGENCIES[w.agency], now = Date.now();
  const day = (ms, opts) => {
    try { return dateFormat({ timeZone: a.tz || undefined, ...opts }).format(ms); } catch { return dateFormat(opts).format(ms); }
  };
  const date = (ms) => day(ms, { month: "short", day: "numeric", year: new Date(ms).getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
  const time = (ms) => fmtTime(new Date(ms).toISOString(), a.tz);
  const ahead = w.periods.filter((p) => p.end == null || p.end >= now).sort((x, y) => (x.start ?? 0) - (y.start ?? 0));
  const until = w.until ? `<p class="sub">${esc(w.until)}</p>` : "";
  if (ahead.length <= 1) {
    const p = ahead[0];
    if (!p) return until || `<p>${esc(T("On now"))}</p>`;
    const from = p.start && p.start > now ? T("From {date}", { date: `${date(p.start)}, ${time(p.start)}` }) : p.start ? T("Since {date}", { date: date(p.start) }) : T("On now");
    const to = p.end ? ` · ${T("until {date}", { date: `${date(p.end)}, ${time(p.end)}` })}` : "";
    return `<p>${esc(from + to)}</p>${w.until && !p.end ? until : ""}`;
  }
  const label = (ms) => {
    const d = localDay(ms, a.tz), today = localDay(now, a.tz), tomorrow = localDay(now + 864e5, a.tz);
    return d === today ? T("Today") : d === tomorrow ? T("Tomorrow") : day(ms, { weekday: "short", month: "short", day: "numeric" });
  };
  const shown = ahead.slice(0, 4);
  const more = ahead.length - shown.length;
  return `<ul class="work-windows">${shown.map((p) => {
    const on = (p.start ?? 0) <= now;
    return `<li${on ? ' class="on"' : ""}><span>${esc(label(p.start ?? now))}</span><span>${esc(`${time(p.start ?? now)} – ${p.end ? time(p.end) : ""}`)}</span>${on ? `<span class="work-now">${esc(T("now"))}</span>` : ""}</li>`;
  }).join("")}</ul>${more > 0 ? `<p class="sub">${esc(Tn(more, "and {n} more window, until {date}", "and {n} more windows, until {date}", { date: date(ahead[ahead.length - 1].end ?? ahead[ahead.length - 1].start) }))}</p>` : until}`;
}

// A piece of work's own page: where it is and what it is, the lines it's
// on, what it changes for trains, when, the trains due through it now, and
// the railroad's own notice.
function renderWork() {
  const el = $("train-detail");
  const w = works.find((x) => x.id === state.work);
  if (!w) {
    el.innerHTML = `<p class="empty">${esc(T("The railroad no longer lists this work."))}</p>`;
    return;
  }
  const a = AGENCIES[w.agency];
  workFeatures();
  const place = workPlaces.get(w.id);
  const sts = place?.stations || [];
  // Its lines, by the names its stations' timetables give them.
  const lines = new Set();
  for (const st of sts) for (const m of st.members) if (m.agency === w.agency) for (const l of m.lines || []) if (!w.routes.length || aboutLine(w, l)) lines.add(l);
  // (A busy station's work names its first few: Boston South has a dozen.)
  const lineLinks = [...lines].sort().slice(0, 4).map((l) => `<button type="button" class="hero-link work-line" data-open-line="${esc(l)}" data-line-railroad="${w.agency}" style="--hc:${lineColorOf(w.agency, l)}">${lineMark(w.agency, l)}<span>${esc(l)}</span><span class="hero-go" aria-hidden="true">›</span></button>`).join("");
  const delay = w.delay && (w.delay[0] ? T("{a}–{b} min late", { a: w.delay[0], b: w.delay[1] }) : T("Up to {n} min late", { n: w.delay[1] }));
  const chips = [`<span class="work-chip good">${esc(T("Trains running"))}</span>`,
    w.oneTrack ? `<span class="work-chip">${esc(T("One track"))}</span>` : "",
    delay ? `<span class="work-chip warn">${esc(delay)}</span>` : "",
    w.skips ? `<span class="work-chip">${esc(T("Some stops skipped"))}</span>` : ""].join("");
  const kind = place?.kind === "station" ? T("Station work") : T("Construction");
  const hero = `<div class="hero work-hero">
      <button type="button" class="agency-name hero-link" data-railroad="${w.agency}" style="--agency:${a.color}"><span class="rr-named">${railroadMark(w.agency)}${esc(a.name)}</span></button>
      <div class="work-kind">${CONE_ICON}<span>${esc(kind)}${w.cause && fold(w.cause) !== fold(kind) && fold(w.cause) !== "construction" ? ` · ${esc(w.cause)}` : ""}</span></div>
      <h2>${escTitle(workTitle(w))}</h2>
      ${lineLinks ? `<div class="work-lines">${lineLinks}</div>` : ""}
      <div class="work-chips">${chips}</div>
    </div>`;
  const when = `<section class="rr-sec"><h3 class="section-title">${esc(T("When"))}</h3><div class="work-when">${workWhen(w)}</div></section>`;
  // Due through it: its railroad's trains with a stop on it still ahead.
  const keys = new Set(sts.flatMap((st) => [...st.keys]));
  const theirs = [...state.trains.values()].filter((t) => t.agency === w.agency);
  const through = theirs.filter((t) => t.stops?.some((s) => s.status !== "past" && keys.has(s.key)));
  // Left out for a railroad whose trains on the map don't list their stops
  // (NS's, Norway's): none would ever be due through it.
  const trains = !theirs.some((t) => t.stops?.length) ? "" : `<section class="rr-sec"><h3 class="section-title">${esc(T("Trains through it now"))} <span class="rr-count">${through.length}</span></h3>
    ${through.length ? runningList(a, through) : `<p class="empty">${esc(T("None of its trains are due through it right now."))}</p>`}</section>`;
  const body = String(w.description || "").trim().replace(/\r/g, "");
  const notice = `<section class="rr-sec"><h3 class="section-title">${rrText(w.agency, "railroad", "From {railroad}")}</h3>
    <div class="work-notice"><p><strong>${esc(w.header)}</strong></p>${body && body !== w.header ? `<p>${esc(body.length > 900 ? `${body.slice(0, 900)}…` : body).replace(/\n+/g, "<br>")}</p>` : ""}
    ${w.url ? `<a href="${esc(w.url)}" target="_blank" rel="noopener">${esc(T("The railroad’s notice"))} ›</a>` : ""}
    ${w.posted ? `<p class="work-posted">${rrText(w.agency, "railroad", "As posted by {railroad} on {date}", { date: dateFormat({ month: "short", day: "numeric", year: "numeric" }).format(Date.parse(`${w.posted}T12:00:00`)) })}</p>` : ""}</div></section>`;
  renderParts(el, `work:${w.id}`, [hero, when, trains, notice]);
}

const BUS_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="3.5" width="15" height="14" rx="3"/><path d="M4.5 10.5h15M8 20.5v-3M16 20.5v-3"/><circle cx="8.5" cy="14" r="0.9" fill="currentColor"/><circle cx="15.5" cy="14" r="0.9" fill="currentColor"/></svg>';
const NO_SERVICE_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/></svg>';

// A disruption's card, on hover or tap: its railroad and its notice.
function disruptionCard(id) {
  const d = disruptions.find((x) => x.id === id);
  if (!d) return "";
  const a = AGENCIES[d.agency];
  return `<div class="rail-net"><span class="dot" style="background:${a.color}"></span>${esc(a.name)} · ${esc(T(d.buses ? "Buses replace trains" : "No trains"))}</div>
    <div class="disruption-note">${esc(d.header)}</div>`;
}

function redrawStations() {
  const stations = stationCollection();
  ringsDrawn = [...stationWorks()].join();
  setFaded("stations", stations);
  map.getSource("footprints")?.setData(footprintCollection());
}

// Where to draw a train: on the nearest track. Falls back to exactly what the
// feed reported (e.g., trains beyond the rail data).
// Ride location: the ride whose rider turned on "Use my location" is drawn
// where they are instead, moved onto its route, while their fix is fresh
// (rideModeTarget). Only in this browser; everything that places, slides or
// points a train reads it from here.
function targetOf(t) {
  if (state.rideMode?.trainId === t.id) {
    const you = rideModeTarget(t);
    if (you) return you;
  }
  return feedTargetOf(t);
}
// Where the feed alone puts it, for whatever compares the train with the
// rider's location (checkRiding): the rider's own fix would always match.
const feedTargetOf = (t) => state.est.get(t.id) || t;

// Snapping depends only on the reported position, so cache it per train.
const snapCache = new Map(); // id -> { lat, lon, result }
function snapped(t) {
  const towards = t.bearing == null ? headingTarget(t) : null;
  const c = snapCache.get(t.id);
  if (c && c.lat === t.lat && c.lon === t.lon && c.towards?.lat === towards?.lat && c.towards?.lon === towards?.lon) return c.result;
  const result = snapToTrack(t, state.rail, towards);
  snapCache.set(t.id, { lat: t.lat, lon: t.lon, towards, result });
  return result;
}

// Where a train is headed next, for pointing it when its feed gives no
// heading: its next stop, or the one after if it's standing at the next.
// Feeds that only name the next stop and the destination (the MBTA's): that
// stop, or the destination once the train is standing at it.
function headingTarget(t) {
  for (const s of t.stops || []) {
    if (s.status === "past") continue;
    const p = state.stopPos.get(s.key);
    if (p && meters(p, t) > 400) return p;
  }
  if (t.stops?.length) return null;
  for (const name of [t.nextStop, t.destination]) {
    const p = name && state.stopByName.get(`${t.agency}:${norm(name)}`);
    if (p && meters(p, t) > 400) return p;
  }
  return null;
}

function computePositions() {
  state.est.clear();
  for (const t of state.trains.values()) {
    const p = snapped(t);
    if (p) state.est.set(t.id, p);
  }
  for (const id of snapCache.keys()) if (!state.trains.has(id)) snapCache.delete(id);
}

// The track: North America's (data/rail.geojson) and each region's abroad
// (js/railregions.js), each joining the drawn rail and the index the first
// time the map shows it, so a view of Europe neither fetches North America's
// nor waits for it. Until a file is in, trains there stay at their reported
// positions. North America's is also loaded when something off the map needs
// it (needTrack: a ride followed there, History's distances).
const NA_TRACK = { region: "na", file: "data/rail.geojson", bbox: [-150.2, 25.7, -63.2, 65] }; // index.html's preload has the same extent
let trackWatch = null;   // watchRegions()'s handle
let naTrackIn = false;   // North America's track is indexed
let railSettled = false; // the opening view's track is in (or none was wanted)
function loadRail() {
  trackWatch = watchRegions(map, [NA_TRACK, ...RAIL_REGIONS], (geojson, r) => {
    // North America's first, as it always was, so it draws below the rest.
    const had = state.railGeo?.features || [];
    state.railGeo = { type: "FeatureCollection", features: r === NA_TRACK ? geojson.features.concat(had) : had.concat(geojson.features) };
    focusCache.key = null; // an open railroad's track may run on into this region
    for (const c of countriesOfRegion(r.region)) railIn.add(c);
    applyOverview(); // the track abroad's filter, with what it leaves out
    if (r !== NA_TRACK) loadAbroad(r.region);
    redrawRail();
    if (state.rail) state.rail.add(geojson);
    else state.rail = new RailIndex(geojson);
    resnap();
    if (r === NA_TRACK) {
      naTrackIn = true;
      if (state.tab === "history") renderAgencies(), state.pastTrip && renderDetail(); // their distances, along the track now
    }
  }, (p, r) => (r === NA_TRACK ? p : arrival(p)), regionOpen); // the fades wait for track abroad only, as before
  trackWatch.first.then(() => (railSettled = true));
}
// ---------- The overview: a pin per country ----------
// Zoomed out, the map loads no country's track, stations or feeds (all of
// Europe's at once froze the page for seconds) and shows a pin per country
// instead (js/overview.js), its track, stations and trains put away. A
// country loads once it's picked: its pin tapped (which opens its page, see
// countryPageHtml), or the map centered on it from OV_PICK_ZOOM in; while
// one is picked, centering on another (or tapping its dot) picks that one.
// Leaving its page (a tap on the map, its back button) or zooming out past
// it goes back to the pins as if it had never been picked. From
// OV_VIEW_ZOOM in, regions load as the map shows them, and a railroad's
// page or an open or tracked train loads its own wherever the map is.
const OV_PICK_ZOOM = 6, OV_VIEW_ZOOM = 8, OV_OUT_ZOOM = 4;
const countryOfRegion = new Map(DATA_REGIONS.map((r) => [r.region, AGENCIES[r.agencies[0]]?.country]));
// North America's track and stations are the US's and Canada's both.
const countriesOfRegion = (region) => (region === NA_TRACK.region ? ["US", "CA"] : [countryOfRegion.get(region)].filter(Boolean));
const regionOfAgency = new Map(DATA_REGIONS.flatMap((r) => r.agencies.map((a) => [a, r.region])));
const railroadsOf = (country) => Object.keys(AGENCIES).filter((id) => AGENCIES[id].country === country);
let ovFocus = null;         // the country picked ("DE")
let ovFloor = OV_OUT_ZOOM;  // zooming out past this leaves it (lower for a country framed below it: the US on a phone)
let ovHidden = false;       // the pins are up: track, stations and trains put away
// The pins up, or a country picked with the map still out at its scale: only
// what's picked, tracked or open shows (applyOverview, visible()).
const ovNarrowed = () => ovHidden || Boolean(ovFocus && map.getZoom() < OV_VIEW_ZOOM);
let ovPicking = false;      // a pick's framing is under way: the moves on the way don't pick or leave
let ovHeld = false;         // a picked country holds, wherever its framing ends, until the map moves again
let ov = null, ovLoading = null;
// A railroad's page, an open train or a tracked one of these railroads.
const ovNeeded = (ours) => ours(state.railroad) || ours(state.trains.get(state.selected)?.agency) || state.tracked.some((r) => ours(r.agency));
// Whether a region the map shows may load now.
function regionOpen(region) {
  const countries = countriesOfRegion(region);
  if (!countries.length || countries.includes(ovFocus) || countries.some((c) => trackedCountries.has(c)) || map.getZoom() >= OV_VIEW_ZOOM) return true;
  return ovNeeded((a) => Boolean(a) && (region === NA_TRACK.region ? inNA(a) : regionOfAgency.get(a) === region));
}
// Whether a railroad's feed may be polled for the map: its country picked,
// or (one polled by view) zoomed in where it runs.
const railroadOpen = (id, scoped) => !AGENCIES[id]?.country || AGENCIES[id].country === ovFocus ||
  trackedCountries.has(AGENCIES[id].country) || (scoped && map.getZoom() >= OV_VIEW_ZOOM);
function setFocus(country) {
  if (country === ovFocus) return;
  ovFocus = country;
  trackWatch?.check();
  regionData?.then((m) => m?.recheck());
  wakeSources();
  // An open country page follows the map to the country it's centered on,
  // and closes as the map zooms out past it to the pins.
  if (country && openCountry && openCountry !== "*" && openCountry !== country) {
    setOpenCountry(country);
    renderAgencies();
  } else if (!country && openCountry && openCountry !== "*") closeCountryPage();
}
// The railroad the panel is about: the one whose page (or line) is open, or
// the open train's. With the pins up, the map shows what the panel does: its
// track, stations and trains stay on the map, and its country's pin (which
// would sit on them) is left out, as a tracked train's country's is.
const panelRailroad = () => state.railroad || state.trains.get(state.selected)?.agency || null;
let ovPanelRailroad = null;
function overviewPanelChanged() {
  const open = panelRailroad();
  if (open === ovPanelRailroad) return;
  ovPanelRailroad = open;
  ov?.update({});
  applyOverview();
}
// The map's track, stations and trains, put away while the pins are up
// (the open and tracked trains stay).
// With the pins up, a tracked train's country stays on the map: its track
// and stations narrowed to its railroads ("a" on the track, "g" on the
// stations, their first railroad), the rest put away.
const OV_RAIL = ["tt-rail-casing", "tt-rail-0", "tt-rail-1", "tt-rail-2", "tt-rail-abroad"];
const OV_STATIONS = ["tt-stations-minor", "tt-stations-major", "tt-station-labels", "tt-work-rings"];
// Where a railroad says no trains are running (the broken line, its gap and
// its label): put away with the track they stand in for. They stayed on the
// map over the pins and beside another country's, dashes with no line.
const OV_DISRUPTIONS = ["tt-disruption-gap", "tt-disruption-line", "tt-disruption-label", "tt-work-stripes", "tt-work-label"];
let ovBase = {}; // layer -> its own filter, before the overview narrows it (reset when the style is)
// While a country is picked and the map is still out at its scale (short of
// OV_VIEW_ZOOM), the map shows that country's alone: its track, its
// stations, its trains, and where its trains run on past its borders. A
// country picked before it stays loaded, and without this stayed drawn:
// picking Italy after passing over Germany and France showed all three
// networks, two of them with no trains on them. Zoomed in, whatever the
// map shows loads and draws, as before.
let ovApplied = ""; // what the layers were last narrowed for (overviewMoved)
function applyOverview() {
  const open = panelRailroad();
  const countries = new Set(trackedCountries);
  if (!ovHidden && ovFocus) countries.add(ovFocus);
  const narrowed = ovNarrowed() && Boolean(countries.size || open);
  ovApplied = `${ovHidden}|${ovNarrowed() ? ovFocus : ""}`;
  const agencies = narrowed ? Object.keys(AGENCIES).filter((id) => id === open || countries.has(AGENCIES[id].country)) : [];
  const cs = ["coalesce", ["get", "cs"], ""], is = (prop) => ["==", ["coalesce", ["get", prop], ""], open];
  for (const id of [...OV_RAIL, ...OV_STATIONS, ...OV_DISRUPTIONS]) {
    if (!map.getLayer(id)) continue;
    if (!(id in ovBase)) ovBase[id] = map.getFilter(id) ?? null;
    const abroad = id === "tt-rail-abroad";
    // Track abroad gives way to a country's own only where that's drawn.
    const base = abroad ? abroadFilter(narrowed ? countries : null) : ovBase[id];
    const narrow = !narrowed ? null
      : abroad ? ["in", ["get", "a"], ["literal", agencies]]
      : OV_DISRUPTIONS.includes(id) ? ["in", ["get", "agency"], ["literal", agencies]]
      : ["any", ...[...countries].map((c) => ["in", c, cs]), ...(open ? (OV_RAIL.includes(id) ? ["a", "b", "c"] : ["g"]).map(is) : [])];
    map.setLayoutProperty(id, "visibility", ovHidden && !narrowed ? "none" : "visible");
    map.setFilter(id, narrow ? (base ? ["all", base, narrow] : narrow) : base);
  }
}
// The countries of the trains being tracked: each loads and shows as if
// picked (its track, stations and every railroad's trains), wherever the
// map is and whichever country's page is open.
let trackedCountries = new Set();
function trackedChanged() {
  const next = new Set(state.tracked.map((r) => AGENCIES[r.agency]?.country).filter(Boolean));
  if (next.size === trackedCountries.size && [...next].every((c) => trackedCountries.has(c))) return;
  trackedCountries = next;
  ov?.update({}); // its pin out (or back)
  trackWatch?.check();
  regionData?.then((m) => m?.recheck());
  wakeSources();
  applyOverview();
  redraw();
}
// After the map moves: which country is picked, and the pins or the way back.
function overviewMoved() {
  if (!ov) return startOverview();
  const z = map.getZoom(), c = map.getCenter();
  // (While a pick is framed, its own moves neither pick nor leave.)
  if (!ovPicking && z < ovFloor) setFocus(null);
  else if (!ovPicking && !ovHeld) {
    const under = ov.countryAt(c.lng, c.lat);
    if (under && (ovFocus || z >= OV_PICK_ZOOM)) setFocus(under);
  }
  if (!ovFocus) ovFloor = OV_OUT_ZOOM;
  const hide = !ovFocus && z < OV_VIEW_ZOOM;
  // The pins up or down, another country picked, or the map zoomed across
  // the scale at which a picked country shows alone.
  if (hide !== ovHidden || ovApplied !== `${hide}|${hide || (ovFocus && z < OV_VIEW_ZOOM) ? ovFocus : ""}`) {
    ovHidden = hide;
    applyOverview();
    redraw();
  }
  ov.update({ shown: hide, focus: ovFocus, dots: z < OV_VIEW_ZOOM });
}
function startOverview() {
  ovLoading ??= import("./overview.js?v=dev").then(({ overview }) => {
    ov = overview({
      map, agencies: AGENCIES, T, lang, pad: panelPadding,
      name: countryName,
      railroads: railroadsOf,
      railroadCount: (n) => Tn(n, "{n} railroad", "{n} railroads"),
      skip: (country) => trackedCountries.has(country) || AGENCIES[panelRailroad()]?.country === country, // its map shows under the pins instead
      live: countryLive,
      onPick: (country) => pickCountry(country, { page: true }),
    });
    return ov.ready.then(overviewMoved);
  }).catch((err) => console.warn("overview", err));
}
// Any of a country's railroads tracked live rather than placed from its timetable.
const countryLive = (country) => SOURCES.some((src) => src.format !== "timetable" && src.agencies.some((a) => AGENCIES[a]?.country === country) &&
  sourceAvailability(src).ok && !sourceAvailability(src).timetable);
// Picks a country: loads it, frames it, and (page) opens its page.
let ovBefore = null; // the view the pins were in when a country was picked from them
function pickCountry(country, { page = false } = {}) {
  if (!ovFocus) ovBefore = { center: map.getCenter().toArray(), zoom: map.getZoom() };
  setFocus(country);
  ovHidden = false;
  applyOverview();
  redraw();
  ov?.update({ shown: false, focus: country });
  ovPicking = true; // the panel opening shifts the map: not a move of the reader's
  if (page) openCountryPage(country); // the panel first: the map's padding follows it
  const b = ov?.bbox(country);
  if (!b) {
    ovPicking = false;
    return frameCountry(country);
  }
  // The map's own padding already leaves the panel out.
  const frame = { padding: { top: 56, right: 40, bottom: 40, left: 40 }, maxZoom: 9 };
  ovFloor = Math.min(OV_OUT_ZOOM, (map.cameraForBounds([[b[0], b[1]], [b[2], b[3]]], frame)?.zoom ?? OV_OUT_ZOOM) - 1.5);
  map.stop();
  map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { ...frame, duration: 900 });
  map.once("moveend", () => {
    ovPicking = false;
    ovHeld = true;
    overviewMoved();
  });
}
// Leaves the picked country as if it had never been picked: its page closes,
// its track, stations and trains are put away, and the map goes back to the
// pins as they were before it (away: the panel too, for a tap on the map).
function leaveCountry({ away = false } = {}) {
  const before = ovBefore || { center: ov?.pin(ovFocus) || map.getCenter().toArray(), zoom: OV_PICK_ZOOM - 2 };
  ovBefore = null;
  ovHeld = false;
  setFocus(null); // closes its page
  if (away) putPanelAway(true);
  ovHidden = true;
  applyOverview();
  redraw();
  ov?.update({ shown: true, focus: null });
  map.stop();
  map.easeTo({ center: before.center, zoom: Math.min(before.zoom, OV_PICK_ZOOM - 1.5), duration: 900 });
}
// A country's page on screen: what a tap on the map, or its back button, leaves.
const countryPageShown = () => Boolean(ovFocus && openCountry && openCountry !== "*" && !isAway() &&
  !(state.selected || state.station || state.railroad || state.work || state.pastTrip) && (!accountsOn() || state.tab === "browse"));
map.on("moveend", overviewMoved);
map.on("movestart", (e) => { if (!e.padding) ovHeld = false; }); // any move but the panel's: the country under the middle is picked again
map.once("load", overviewMoved); // the opening view

// A European region's track past its border (scripts/build_abroad.py), once
// its own is in: drawn where no loaded country's own track is, and
// indexed, so its trains running abroad stay on track.
let abroadGeo = { type: "FeatureCollection", features: [] };
const railIn = new Set(); // countries whose own track is drawn
// (only: the countries whose own track is showing, where the rest is put away.)
const abroadFilter = (only = null) => ["!", ["in", ["coalesce", ["get", "in"], ""], ["literal", [...railIn].filter((c) => !only || only.has(c))]]];
let abroadIndex = null;  // the regions with track abroad (data/rail/abroad/index.json)
function loadAbroad(region) {
  (abroadIndex ??= fetch("data/rail/abroad/index.json?v=dev").then((r) => (r.ok ? r.json() : [])).catch(() => []))
    .then((have) => (have.includes(region) ? fetch(`data/rail/abroad/${region}.geojson?v=dev`).then((res) => (res.ok ? res.json() : null)) : null))
    .then((geojson) => {
      if (!geojson?.features.length) return;
      abroadGeo = { type: "FeatureCollection", features: abroadGeo.features.concat(geojson.features) };
      map.getSource("rail-abroad")?.setData(abroadGeo);
      state.rail.add(geojson);
      resnap();
    })
    .catch(() => {}); // its trains stay home
}
// Whether a railroad's track can be used; North America's is asked for if it isn't in yet.
const inNA = (agency) => !DATA_REGIONS.some((r) => r.agencies.includes(agency));
function needTrack(agency) {
  if (naTrackIn || !inNA(agency)) return true;
  trackWatch?.load(NA_TRACK);
  return false;
}

// The track a railroad's stations are on (RailIndex.route's stops), so a
// closure or a work between two stations is traced along the line its
// trains call along, not a faster line with no stations (Leiden to
// Rotterdam via The Hague, not the HSL). None for one about the fast trains
// themselves ("Intercity direct", the high-speed line: its "fast").
const tripPaths = new Map();   // a rider's trips along the track (tripPath)
const stopLinesOf = new Map(); // agency -> Set of track lines (cleared when the track or stations change)
function stopLines(d) {
  if (d.fast || !state.rail) return null;
  if (!stopLinesOf.has(d.agency)) {
    const pts = [...state.stations.values()].flatMap((st) => st.members.filter((m) => m.agency === d.agency).map((m) => [m.lon, m.lat]));
    stopLinesOf.set(d.agency, state.rail.stopLines(pts, d.agency));
  }
  return stopLinesOf.get(d.agency);
}

// The track just indexed (or grown): everything placed on it goes back on.
function resnap() {
  disruptionGeo = null;
  workGeo = null;
  stopLinesOf.clear();
  tripPaths.clear();
  histMapSoon();
  redrawDisruptions(); // traced along the track, now it's indexed
  redrawWorks();
  snapCache.clear();
  snapStations();
  computePositions();
  animateTo();
  applyFocus(); // a line's track is traced along the rails
}

// Stations and timetables outside the US and Canada (js/regiondata.js): a
// region's join the station list, "Later today", first trains and line
// colors the first time the map shows it, or a search, a link or a page
// needs them. With no such railroads, the module isn't loaded at all.
let regionData = null;
function dataRegions() {
  if (!DATA_REGIONS.length) return null;
  return (regionData ??= import("./regiondata.js?v=dev").then((m) => {
    m.watchData(map, addRegion, arrival, regionOpen);
    return m;
  }).catch((err) => {
    console.warn("data regions", err);
    regionData = null;
  }));
}
// A railroad's region loaded (a promise of it), or null for one in the US or Canada.
const needData = (agency) => (DATA_REGIONS.some((r) => r.agencies.includes(agency)) ? dataRegions().then((m) => m?.loadFor(agency)) : null);
// fn() once a railroad's data is in: at once for one in the US or Canada.
const withData = (agency, fn) => (needData(agency)?.then(fn) ?? fn());
let stationsLoaded;
const stationsReady = new Promise((done) => (stationsLoaded = done));
// The railroads whose region's stations and timetables have loaded, which
// renderCredits() names whether or not their feed answers.
const regionAgencies = new Set();
function addRegion({ region, stations, departures: runs, firsts: first, linecolors }) {
  for (const id of region.agencies) regionAgencies.add(id);
  if (runs) departuresData = { ...departuresData, ...decodeDepartures(runs) };
  // Each railroad's first trains count from its own file's start.
  if (first) firstsData = { ...firstsData, ...Object.fromEntries(Object.entries(first).filter(([k]) => k !== "start").map(([k, v]) => [k, { ...v, start: first.start }])) };
  if (linecolors) lineColorsData = { ...lineColorsData, ...linecolors };
  return stationsReady.then(() => {
    const added = mergeStations(stations, { region: true });
    state.stations = new Map([...state.stations, ...added]);
    lineSizes = null;
    for (const st of added.values()) {
      for (const k of st.keys) state.stationOfKey.set(k, st.id);
      for (const m of st.members) {
        state.stopPos.set(m.key, { lat: m.lat, lon: m.lon });
        state.stopByName.set(`${m.agency}:${m.norm}`, { lat: m.lat, lon: m.lon });
        lineCounts.delete(m.agency);
      }
    }
    snapStations();
    applyInference();
    computePositions();
    // Closures and works named by these stations (NS's, Norway's) go on now.
    disruptionGeo = null;
    workGeo = null;
    stopLinesOf.clear();
    redrawDisruptions();
    redrawWorks();
    renderAll();
  });
}

// Slides markers from where they're drawn to where they should be.
let anim = null;
// Approximate on-screen distance in pixels between two positions at the
// current zoom (Web Mercator: 512 px per world at zoom 0).
function pixelGap(a, b) {
  const scale = (512 * 2 ** map.getZoom()) / 360;
  const k = 1 / Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot((b.lon - a.lon) * scale, (b.lat - a.lat) * scale * k);
}

// Longer slides follow the track between the old and new spot, so a train
// never cuts across a curve. Short hops just slide straight.
function glidePath(t, from, to) {
  if (!state.rail || !t) return null;
  const straight = meters(from, to);
  if (straight < 150) return null;
  const a = state.rail.snap([from.lon, from.lat], 60, t.agency);
  const b = state.rail.snap([to.lon, to.lat], 60, t.agency);
  const path = state.rail.route(a, b, t.agency);
  return path && path.length < straight * 2.5 + 300 ? path : null;
}

function animateTo(duration = ANIM_MS) {
  cancelAnimationFrame(anim);
  const targets = new Map();
  for (const t of state.trains.values()) targets.set(t.id, targetOf(t));
  for (const id of [...state.display.keys()]) if (!targets.has(id)) state.display.delete(id);

  // Only animate trains that are on screen and would visibly move; everything
  // else jumps straight to its new spot in the same single redraw.
  const view = map.getBounds();
  const pad = 0.2 * Math.max(view.getNorth() - view.getSouth(), view.getEast() - view.getWest());
  const inView = (p) => p.lat > view.getSouth() - pad && p.lat < view.getNorth() + pad &&
    p.lon > view.getWest() - pad && p.lon < view.getEast() + pad;
  const still = document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches;
  const movers = [];
  for (const [id, p] of targets) {
    const f = state.display.get(id);
    if (still || !f || Math.abs(f.lat - p.lat) + Math.abs(f.lon - p.lon) > 1 ||
        !(inView(f) || inView(p)) || pixelGap(f, p) < 1) {
      state.display.set(id, { lat: p.lat, lon: p.lon });
    } else {
      movers.push([id, f, p, glidePath(state.trains.get(id), f, p)]);
    }
  }
  redraw();
  if (!movers.length) return;

  // Rebuilding the marker layer is the expensive part, so cap it at ~30 fps.
  const frameMs = 33;
  const start = performance.now();
  let last = 0;
  const step = (now) => {
    const k = Math.min(1, (now - start) / duration);
    if (now - last >= frameMs || k === 1) {
      last = now;
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      for (const [id, f, p, path] of movers) {
        if (path) {
          const [lon, lat] = path.at(path.length * e).point;
          state.display.set(id, { lat, lon });
        } else {
          state.display.set(id, { lat: f.lat + (p.lat - f.lat) * e, lon: f.lon + (p.lon - f.lon) * e });
        }
      }
      redraw();
    }
    if (k < 1) anim = requestAnimationFrame(step);
  };
  anim = requestAnimationFrame(step);
}

function mergeTrains() {
  state.trains = new Map();
  for (const list of Object.values(state.bySource)) for (const t of list) state.trains.set(t.id, t);
  applyMtaConsists();
  applyInference();
  applyDetails();
  computePositions();
  animateTo();
  checkTracked();
  trackPlanned();
  checkRiding();
  rideModeCheck();
  renderAll();
  if (state.follow && state.selected) {
    const t = state.trains.get(state.selected);
    if (t) map.easeTo({ center: [targetOf(t).lon, targetOf(t).lat], duration: ANIM_MS });
  }
}

// The LIRR's and Metro-North's real trains, car by car (TrainTime's data,
// through the relay, read every minute), drawn in place of the typical ones.
let mtaConsists = new Map(); // "lirr:1068" -> { numbers, types }
const MTA_MODELS = { M7: "m7", M9: "m9", M3: "m3", M3A: "m3", M7A: "m7a", M8: "m8", C3: "c3", SL: "shoreliner", SC: "charger", P32: "p32", BL20: "bl20", DEDM: "dedm" };
function loadMtaConsists() {
  if (!RELAY || !(agencyShown("lirr") || agencyShown("mnr"))) return;
  fetch(`${RELAY.replace(/\/$/, "")}/mta-consists`).then((r) => (r.ok ? r.json() : null)).then((d) => {
    if (!d?.trains) return;
    mtaConsists = new Map(Object.entries(d.trains).map(([k, cars]) => {
      const types = cars.map(([, type, loco]) => MTA_MODELS[type] || (loco ? "loco" : null));
      // A Shoreliner set's cab car: the end opposite its locomotive.
      if (types.includes("shoreliner")) {
        if (cars[0][2] && types[types.length - 1] === "shoreliner") types[types.length - 1] = "shorelinerCab";
        else if (cars[cars.length - 1][2] && types[0] === "shoreliner") types[0] = "shorelinerCab";
      }
      return [k.replace(/^LIRR:/, "lirr:").replace(/^MNR:/, "mnr:"), { numbers: cars.map(([no]) => no), types }];
    }));
    if (applyMtaConsists()) renderAll();
  }).catch(() => {});
}
function applyMtaConsists() {
  let changed = false;
  for (const t of state.trains.values()) {
    if (t.agency !== "lirr" && t.agency !== "mnr") continue;
    const c = mtaConsists.get(`${t.agency}:${t.number}`);
    if (c && t.cars?.numbers?.join() !== c.numbers.join()) {
      t.cars = { numbers: c.numbers, types: c.types, complete: true };
      changed = true;
    }
  }
  return changed;
}
setInterval(() => !document.hidden && loadMtaConsists(), 60 * 1000);
setTimeout(loadMtaConsists, 3000);

// Delays the GPS proves but the railroad hasn't posted yet.
function applyInference() {
  for (const t of state.trains.values()) inferDelay(t, state.stopPos);
}

// ---------- One train's details, on request ----------
// A railroad whose plug-in names a detail source (AGENCIES[a].detail, e.g.
// ViaggiaTreno for Trenitalia's) has each train asked for through the relay
// on its own, only while a viewer has it open or tracks it: once when it's
// opened or tracked, then every two minutes while it stays so (and not in a
// background tab, after the first). Nothing is asked for a train nobody
// opens. The answer (delay, last report, platforms, stop times) is merged
// into the train at every refresh of its feed (sources.js applyDetail), and
// kept ten minutes after the train is closed; a train placed from its
// timetable is placed from the delayed times, and stays on the map while
// it runs late past its timetabled arrival.
const DETAIL_MS = 2 * 60 * 1000, DETAIL_KEEP_MS = 10 * 60 * 1000;
const details = new Map(); // train id -> { tried, at, data, train, busy }
function refreshDetails() {
  if (!RELAY || !details.size && !state.selected && !state.tracked.length) return;
  const wanted = new Set([state.selected, ...state.tracked.map((r) => r.id)].filter(Boolean));
  for (const id of wanted) {
    const t = state.trains.get(id) || details.get(id)?.train;
    const src = t && AGENCIES[t.agency]?.detail;
    if (!src || !state.relayFeeds?.[src]) continue;
    const d = details.get(id) || {};
    if (d.busy || Date.now() - (d.tried || 0) < DETAIL_MS || (document.hidden && d.at)) continue;
    const url = detailUrl(t, RELAY);
    if (!url) continue;
    Object.assign(d, { busy: true, tried: Date.now(), train: d.train || t });
    details.set(id, d);
    fetchDetail(url)
      .then((data) => {
        Object.assign(d, { data, at: Date.now() });
        mergeTrains();
      })
      .catch((err) => console.warn(`[${src}]`, err.message))
      .finally(() => (d.busy = false));
  }
  for (const [id, d] of details) if (!wanted.has(id) && Date.now() - (d.at || d.tried) > DETAIL_KEEP_MS) details.delete(id);
}
setInterval(refreshDetails, 15 * 1000);
function applyDetails() {
  for (const [id, d] of details) {
    if (!d.data?.found || Date.now() - d.at > DETAIL_KEEP_MS) continue;
    const t = state.trains.get(id);
    if (t) {
      applyDetail(t, d.data);
      d.train = t;
    } else if (d.train && !d.data.arrived && !d.data.cancelled && applyDetail(d.train, d.data)) {
      state.trains.set(id, d.train); // running late past its timetable
    }
  }
}

// ---------- Feeds ----------

// Whether a source's trains can be shown ({ ok }), and if not, why. A
// source whose feed waits on a key (untilKey "timetable") shows its
// railroads' trains from their timetables meanwhile ({ ok, timetable,
// reason }): with no relay, a relay that can't be reached, or one that
// reports its feed off. Once the relay has the key, the feed is read.
function sourceAvailability(src) {
  if (!src.relay || (window.TRAINSHEET_FEEDS || {})[src.id]) return { ok: true };
  const off = !RELAY ? T("Needs the relay (see README)")
    : state.relayFeeds && !state.relayFeeds[src.id] ? (src.needsKey ? T("Needs a free API key") : T("Not enabled on relay"))
    : null;
  // A feed waiting on its key isn't asked for before the relay says it has
  // the key: until then its trains come from the timetable too.
  if (!off && !(src.untilKey === "timetable" && !state.relayFeeds)) return { ok: true };
  if (src.untilKey === "timetable") return { ok: true, timetable: true, reason: T("Placed from the timetable until its API key is set") };
  return { ok: false, reason: off };
}
// A source's trains, from its feed or (waiting on its key) its timetables.
const fetchTrains = (src) => fetchSource(src, RELAY, Boolean(sourceAvailability(src).timetable));

// A source is polled only while one of its railroads is wanted: its
// country picked on the map (see the overview) and, for a plug-in source
// scoped to the view (scope "view"), its stations' area (padded by a
// quarter) meeting the map; or one of its trains is open or tracked, its
// page is open, or "Near you" is looking where it runs.
const viewScoped = (src) => src.scope === "view";
function meetsView(bbox, bounds) {
  if (!bbox) return true; // nowhere to place it: as if always
  const [w, s, e, n] = bbox, px = (e - w) / 4, py = (n - s) / 4;
  // The map's longitudes aren't wrapped to ±180 once it is dragged across the antimeridian.
  return s - py <= bounds.getNorth() && n + py >= bounds.getSouth() &&
    [-360, 0, 360].some((k) => w - px + k <= bounds.getEast() && e + px + k >= bounds.getWest());
}
function sourceWanted(src) {
  const bounds = map.getBounds(), scoped = viewScoped(src);
  const ours = (agency) => src.agencies.includes(agency);
  // Its country picked (see the overview), and where it runs in view if it's polled by view.
  return src.agencies.some((id) => railroadOpen(id, scoped) && (!scoped || meetsView(AGENCIES[id].bbox, bounds))) ||
    ours(state.trains.get(state.selected)?.agency) || ours(state.railroad) || state.tracked.some((r) => ours(r.agency)) ||
    Boolean(nearFix && src.agencies.some((id) => {
      const b = AGENCIES[id].bbox;
      return !b || (nearFix.lon >= b[0] - 1.5 && nearFix.lon <= b[2] + 1.5 && nearFix.lat >= b[1] - 1.5 && nearFix.lat <= b[3] + 1.5); // about NEAR_MAX_M
    }));
}
const pollTimers = {}; // source id -> its next poll
const polling = new Set(); // sources being fetched right now
const backoff = {}; // source id -> when a failed source may be tried again
// A view-scoped source that has just become wanted (the map moved onto it, a
// train of it was opened) is polled at once, unless it was a moment ago;
// with `all`, every one is fetched once whether wanted or not (a search, or
// a shared link to a train, may be for any railroad).
function wakeSources(all = false) {
  for (const src of SOURCES) {
    if (polling.has(src.id) || Date.now() < (backoff[src.id] || 0) || !sourceAvailability(src).ok || !(all || sourceWanted(src))) continue;
    const at = state.sourceStatus[src.id]?.at;
    if (!at || Date.now() - at > src.interval * 1000) poll(src, 0, all);
  }
}

async function poll(src, attempt = 0, once = false) {
  clearTimeout(pollTimers[src.id]);
  let delay = src.interval;
  // Background tabs skip refreshes, but always load once.
  if ((once || sourceWanted(src)) && (!document.hidden || !state.sourceStatus[src.id]?.at)) {
    polling.add(src.id);
    try {
      // A railroad's first trains are waited for by the fades (see arrival()).
      const fetching = fetchTrains(src);
      state.bySource[src.id] = await (state.sourceStatus[src.id]?.at ? fetching : arrival(fetching));
      state.sourceStatus[src.id] = { status: "ok", at: Date.now() };
      attempt = 0;
    } catch (err) {
      console.warn(`[${src.id}]`, err);
      const prev = state.sourceStatus[src.id];
      state.sourceStatus[src.id] = { status: "error", error: err.message, at: prev?.at };
      // Keep showing the last good positions for a few minutes.
      if (!prev?.at || Date.now() - prev.at > 5 * 60 * 1000) state.bySource[src.id] = [];
      attempt++;
      delay = Math.min(300, src.interval * 2 ** attempt);
      // Rate limited (the MBTA without a key): its window is a minute.
      if (/HTTP 429/.test(err.message)) delay = Math.max(delay, 60);
    }
    backoff[src.id] = attempt ? Date.now() + delay * 1000 : 0;
    polling.delete(src.id);
    mergeTrains();
  } else if (state.sourceStatus[src.id]?.status === "loading") {
    state.sourceStatus[src.id] = { status: "idle" }; // not on screen: not fetched yet
  } else if (!once && !sourceWanted(src) && state.bySource[src.id]?.length && Date.now() - (state.sourceStatus[src.id]?.at || 0) > 5 * 60 * 1000) {
    // Off screen a while: its last trains are too old to show or count.
    state.bySource[src.id] = [];
    state.sourceStatus[src.id] = { status: "idle" };
    mergeTrains();
  }
  pollTimers[src.id] = setTimeout(() => poll(src, attempt), delay * 1000);
}

async function start() {
  trackedChanged(); // the trains tracked on the last visit: their countries load with the map
  loadRail();
  dataRegions();
  for (const r of state.tracked) needData(r.agency), needTrack(r.agency); // a ride followed elsewhere
  loadStations()
    .then((stations) => {
      state.stations = stations;
      // Each stop key (as trains list them) to its station on the map.
      state.stationOfKey = new Map([...stations.values()].flatMap((st) => [...st.keys].map((k) => [k, st.id])));
      // Optional: outlines for major terminals (scripts/build_footprints.py).
      fetch("data/footprints.json?v=dev")
        .then((r) => (r.ok ? r.json() : {}))
        .then((outlines) => {
          for (const st of stations.values()) st.footprint = st.members.map((m) => outlines[m.key]).find(Boolean) || null;
          redrawStations();
        })
        .catch(() => {});
      for (const st of stations.values()) {
        for (const m of st.members) {
          state.stopPos.set(m.key, { lat: m.lat, lon: m.lon });
          state.stopByName.set(`${m.agency}:${m.norm}`, { lat: m.lat, lon: m.lon });
        }
      }
      snapStations();
      applyInference();
      computePositions();
      redrawStations();
      refreshDisruptions();
      refreshWorks();
      stationsLoaded();
      if (wantedStation) selectStation(wantedStation); // abroad, once its region is in
      else if (AGENCIES[wantedRailroad]) {
        // Framed once the map is ready (a shared link may open before it is),
        // and a railroad abroad once its stations are in.
        openRailroad(wantedRailroad, { fly: false, line: new URL(location.href).searchParams.get("line") });
        const frame = () => frameFocus();
        withData(wantedRailroad, () => (mapLoaded ? frame() : map.once("load", frame)));
      }
      renderResults();
    })
    .catch((err) => console.warn("stations", err));
  // Feeds read directly (Amtrak, VIA and Brightline among them) start at
  // once; the relay's wait for its list of what it serves. Until then its
  // railroads shimmer in the list as loading.
  const direct = (src) => !src.relay || (window.TRAINSHEET_FEEDS || {})[src.id];
  const startPolls = (which) => {
    for (const src of SOURCES) {
      if (which(src) && sourceAvailability(src).ok) {
        state.sourceStatus[src.id] = { status: "loading" };
        poll(src);
      }
    }
  };
  startPolls(direct);
  if (RELAY) {
    for (const src of SOURCES) if (!direct(src)) state.sourceStatus[src.id] = { status: "loading" };
    renderAll();
    try {
      // Fresh every load, so a railroad just switched on in the relay shows at once.
      const res = await fetch(`${RELAY.replace(/\/$/, "")}/status`, { cache: "no-cache" });
      state.relayFeeds = (await res.json()).feeds;
      redrawStations();
    } catch {
      state.relayFeeds = {};
      toast(T("Couldn't reach the relay — showing directly available railroads only."));
    }
    for (const src of SOURCES) if (!direct(src) && !sourceAvailability(src).ok) delete state.sourceStatus[src.id];
    startPolls((src) => !direct(src));
    refreshDetails(); // a train opened from a link before the relay answered
  } else {
    // No relay: the railroads whose feeds wait on a key, from their timetables.
    startPolls((src) => !direct(src));
  }
  // A shared link to a train: its railroad may be anywhere.
  if (wanted) wakeSources(true);
  renderAll();
}
map.on("moveend", () => wakeSources());

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    // Refresh soon after returning to the tab; regular polling resumes itself.
    for (const src of SOURCES) if (sourceAvailability(src).ok && sourceWanted(src)) fetchTrains(src).then((l) => {
      state.bySource[src.id] = l;
      state.sourceStatus[src.id] = { status: "ok", at: Date.now() };
      mergeTrains();
    }).catch(() => {});
  }
});

// Trains placed from the timetable (Metro-North) advance between refreshes.
let lastTimetable = 0;
function tick() {
  setTimeout(tick, 2000);
  if (document.hidden || map.isMoving()) return;
  const now = Date.now();
  if (now - lastTimetable < 6000) return;
  lastTimetable = now;
  let moved = false;
  for (const t of state.trains.values()) moved = advanceEstimated(t) || moved;
  if (moved) {
    computePositions(); // re-snap the timetable-placed trains that moved
    animateTo();
  }
}
setTimeout(tick, 2000);
// The selected train's panel (its last GPS report, "3 min ago") ages too.
setInterval(() => !document.hidden && state.selected && renderDetail(), 10000);



// ---------- Rendering: only what changed ----------
// The panes are drawn as HTML strings, and every feed refresh draws them all
// again (renderAll), though most of the time nothing in them has changed:
// the home list says the same, and the open page differs in one time at
// most. So a pane's HTML is set only when it isn't what the pane already
// shows; and a page is built as a list of top-level pieces (the hero with
// the cars' drawing, the live card, the stops...), each one element or
// nothing, of which only the pieces whose HTML changed are put in again.
// The drawings stay as they are, the strips and lists keep their scroll,
// and the browser has far less to rebuild.
const paneHtml = new WeakMap(); // element -> the HTML it was last given
function setPane(el, html) {
  if (paneHtml.get(el) === html) return;
  paneHtml.set(el, html);
  el.innerHTML = html;
}
const pageParts = new WeakMap(); // element -> { key, parts, nodes }: the page it shows, piece by piece
const elementOf = (html) => {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  return tpl.content.firstElementChild;
};
// A page newly opened comes in with a short rise and fade, as a pushed view
// does (design.css); the same page drawn again doesn't.
const pageKeys = new WeakMap(); // element -> the page it shows
function pageIn(el) {
  el.classList.remove("page-in");
  void el.offsetWidth;
  el.classList.add("page-in");
}
function renderParts(el, key, parts) {
  if (pageKeys.get(el) !== key) {
    pageKeys.set(el, key);
    pageIn(el);
  }
  const prev = pageParts.get(el);
  // The same page as before, its pieces still where they were put: swap
  // just the ones that changed. Anything else (another page, or something
  // drawn over this one since) starts over.
  if (prev?.key === key && el.children.length === prev.nodes.filter(Boolean).length && prev.nodes.every((n) => !n || n.parentNode === el)) {
    const nodes = prev.nodes.slice();
    parts.forEach((html, i) => {
      if (html === prev.parts[i]) return;
      const node = html ? elementOf(html) : null;
      if (nodes[i] && node) nodes[i].replaceWith(node);
      else if (nodes[i]) nodes[i].remove();
      else if (node) el.insertBefore(node, nodes.slice(i + 1).find(Boolean) || null);
      nodes[i] = node;
    });
    pageParts.set(el, { key, parts, nodes });
    return;
  }
  el.innerHTML = `\n    ${parts.join("\n    ")}`;
  let k = 0;
  const nodes = parts.map((html) => (html ? el.children[k++] : null));
  // (A piece that isn't one element can't be told from its neighbors: then
  // the page is drawn whole again next time, as before.)
  pageParts.set(el, k === el.children.length && nodes.every((n, i) => Boolean(n) === Boolean(parts[i])) ? { key, parts, nodes } : null);
}

// ---------- Rendering: list ----------

const CHECK = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path fill="#fff" d="m9.5 16.2-4.2-4.2-1.4 1.4 5.6 5.6 11-11-1.4-1.4z"/></svg>';

function agencyCounts() {
  const counts = {};
  for (const t of state.trains.values()) counts[t.agency] = (counts[t.agency] || 0) + 1;
  return counts;
}

// A country's name in the reader's language ("US" -> "United States").
let countryNames = null;
function countryName(code) {
  try {
    countryNames ??= new Intl.DisplayNames([lang], { type: "region" });
    return countryNames.of(code) || code;
  } catch {
    return code;
  }
}

// The home list, all about the reader: signed in, their next trip, the
// ones planned after it, and what they've ridden; signed out, a card to sign
// in. Then the trains near them, and every railroad. "All railroads" opens
// them in one list, by country (alphabetical, as are the railroads in each).
let openCountry = null; // "*" while the list shows every railroad, a country's code on its page, else null (home)
// Set openCountry; a country's page also leaves only its trains on the map.
function setOpenCountry(value) {
  openCountry = value;
  const country = value && value !== "*" ? value : null;
  // A country's page is a page like a railroad's: no search field over it
  // (design.css).
  $("view-list").toggleAttribute("data-country-page", Boolean(country));
  renderRecents(); // the recents are the home list's alone
  if (country === shownCountry) return;
  shownCountry = country;
  redraw();
}
// A list page's bar (every railroad, a country): Back, the same button in the
// same place as a detail page's (index.html's #back-btn), and the page's name
// once its title has scrolled away.
const listBar = (label, title) => `<button type="button" class="back" data-country-back><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="m14.7 5.3 1.4 1.4L10.8 12l5.3 5.3-1.4 1.4L8 12z"/></svg><span>${esc(label)}</span></button><div class="page-bar" aria-hidden="true"><strong>${esc(title)}</strong></div>`;
let countryFrom = null; // where a country's page goes back to: "*" (every railroad) or null (home)

// A railroad's region where it says more than its country ("New York", not
// "United States").
const regionOf = (a) => (a.region && T(a.region) !== countryName(a.country) ? T(a.region) : "");

function agencyRows() {
  const counts = agencyCounts();
  const countries = new Map(); // country code -> { rows: [{ name, html }], agencies, running, idle, off }
  const of = (c) => {
    if (!countries.has(c)) countries.set(c, { rows: [], agencies: [], running: 0, idle: true, off: false });
    return countries.get(c);
  };
  for (const src of SOURCES) {
    const avail = sourceAvailability(src);
    const st = state.sourceStatus[src.id];
    for (const id of src.agencies) {
      const a = AGENCIES[id], g = of(a.country);
      // A railroad waiting on its key says its trains are the timetable's.
      const region = [regionOf(a), avail.timetable ? T("scheduled") : ""].filter(Boolean).join(" · ");
      g.agencies.push(id);
      const name = `<span class="name"${avail.timetable ? ` title="${esc(avail.reason)}"` : ""}>${esc(a.name)}${region ? ` <span class="rgn">${esc(region)}</span>` : ""}</span>`;
      if (!avail.ok) {
        g.off = true;
        g.rows.push({ name: a.name, html: `
          <div class="agency compact unavailable" style="--swatch:${a.color}" title="${esc(avail.reason)}">
            <span class="check-hit"><span class="check"></span></span>
            <span class="agency-open">${name}<span class="count">${esc(T("Not connected"))}</span></span>
          </div>` });
        continue;
      }
      g.running += counts[id] || 0;
      if (st?.status !== "idle") g.idle = false;
      // The checkbox shows or hides its trains; the rest of the row opens its page.
      const off = state.hidden.has(id);
      let count = `<span class="count">${counts[id] || 0} ›</span>`;
      if (st?.status === "loading") count = `<span class="count"><span class="sk sk-count" aria-label="${T("Loading")}"></span></span>`;
      else if (st?.status === "error" && !counts[id]) count = `<span class="count err" title="${esc(st.error)}">${T("offline")} ›</span>`;
      // Not fetched yet (its area hasn't been in view): no count.
      else if (st?.status === "idle") count = `<span class="count">›</span>`;
      g.rows.push({ name: a.name, html: `
        <div class="agency compact ${off ? "off" : ""}" style="--swatch:${a.color}">
          <button type="button" class="check-hit" data-toggle="${id}" aria-pressed="${!off}" aria-label="${esc(T(off ? "Show {name} trains" : "Hide {name} trains", { name: a.name }))}" title="${T(off ? "Show its trains" : "Hide its trains")}"><span class="check">${CHECK}</span></button>
          <button type="button" class="agency-open" data-railroad="${id}" aria-label="${esc(T("{name}: its lines and fleet", { name: a.name }))}">
            ${name}${count}
          </button>
        </div>` });
    }
  }
  return countries;
}

const byName = (x, y) => x.localeCompare(y, lang, { sensitivity: "base" });

function renderAgencies() {
  histMapSoon();
  const el = $("agencies"), top = $("list-top");
  const page = openCountry && state.tab !== "trips" && state.tab !== "history";
  top.hidden = !page;
  if (page) {
    const home = T(accountsOn() ? "Browse" : "Home"), all = T("All railroads");
    setPane(top, openCountry === "*" ? listBar(home, all) : listBar(countryFrom === "*" ? all : home, countryName(openCountry)));
    setPane(el, openCountry === "*" ? allRailroadsHtml() : countryPageHtml(openCountry));
    return syncListBar();
  }
  if (state.tab === "trips") return setPane(el, myTripsHtml());
  if (state.tab === "history") return setPane(el, historyHtml());
  setPane(el, nearbyHtml() + `<div class="group-title">${T("Railroads")}</div>
    <button type="button" class="home-row" data-all-railroads>
      <span class="home-row-icon" aria-hidden="true">${TRAIN_ICON}</span>
      <span class="home-row-text">${T("All railroads")}</span>
      <span class="count">${esc(Tn(Object.keys(AGENCIES).length, "{n} railroad", "{n} railroads"))} ›</span>
    </button>`);
}

function allRailroadsHtml() {
  const countries = agencyRows();
  // The viewer's own country first (from the browser's language, en-US's
  // US), then the rest by name.
  const home = ((navigator.language || "").match(/-([a-z]{2})\b/i)?.[1] || "US").toUpperCase();
  const order = [...countries.keys()].sort((x, y) => (y === home) - (x === home) || byName(countryName(x), countryName(y)));
  const anyOff = order.some((c) => countries.get(c).off);
  return `<div class="group-title country-title page-title">${T("All railroads")}</div>` +
    order.map((c) => {
      const g = countries.get(c);
      const count = g.idle && !g.running ? "" : T("{n} running", { n: g.running });
      return `<button type="button" class="group-title country-head" data-country="${c}" title="${esc(T("Show {country} on the map", { country: countryName(c) }))}">
          <span>${esc(countryName(c))}</span><span>${esc(count)}</span></button>` +
        g.rows.sort((x, y) => byName(x.name, y.name)).map((r) => r.html).join("");
    }).join("") +
    (anyOff ? `<p class="note">${T(RELAY ? "Railroads marked Not connected publish live data, but it has to be fetched through a small relay server or with a free developer key. See the README to switch them on." : "Railroads marked Not connected publish live data, but it has to be fetched through a small relay server. See the README to switch them on.")}</p>` : "");
}

// A country's page (opened from its pin or its heading in every railroad's
// list): how many of its trains are running, its trains through the day
// (from its timetables, data/overview.json), its railroads, and its
// busiest stations.
function openCountryPage(country) {
  if (state.selected || state.station || state.railroad || state.work || state.pastTrip) goHome();
  if (accountsOn() && state.tab !== "browse") setTab("browse");
  else putPanelAway(false);
  if (openCountry !== country) countryFrom = openCountry === "*" ? "*" : countryFrom && openCountry ? countryFrom : null;
  // Its page has no search field: a search under way ends here (its results
  // would otherwise stay in the page's place, with nothing to clear them).
  if (state.query || filtersOn()) {
    $("search").value = "";
    state.query = "";
    state.filters = { kind: "", country: "", region: "", agency: "" };
    renderResults();
  }
  setOpenCountry(country);
  renderAgencies();
  renderRecents();
  $("agencies").scrollTop = 0;
  pageIn($("agencies"));
  if (isPhone && sheetMode() === "collapsed") setSheet("");
}
function closeCountryPage() {
  setOpenCountry(countryFrom);
  countryFrom = null;
  renderAgencies();
  renderRecents();
}
// How many trains a list's railroad or line has running: the number in a
// circle, and nothing for none.
function runningCount(n) {
  if (!n) return "";
  const label = esc(T("{n} running", { n: n.toLocaleString(lang) }));
  return `<span class="run-count" role="img" aria-label="${label}" title="${label}">${n.toLocaleString(lang)}</span>`;
}
function countryPageHtml(country) {
  const ids = railroadsOf(country), mine = new Set(ids), counts = agencyCounts();
  const running = countryRunning(country), est = ov?.runningNow(country);
  const stations = [...state.stations.values()].filter((st) => st.agencies.some((a) => mine.has(a)));
  const hero = `<div class="hero"><h2>${esc(countryName(country))}</h2></div>`;
  const tiles = `<div class="rr-stats">
      ${statTile((running ?? est)?.toLocaleString(lang) ?? "—", T(running == null ? "scheduled this hour" : "trains on map"))}
      ${statTile(ids.length, T("railroads"))}
      ${statTile(stations.length ? stations.length.toLocaleString(lang) : "—", T("stations"))}
    </div>`;
  // Its railroads, busiest first, each opening its page.
  const status = (id) => {
    const src = SOURCES.find((x) => x.agencies.includes(id)), avail = src ? sourceAvailability(src) : { ok: false };
    if (!avail.ok) return T("Not connected");
    if (state.sourceStatus[src.id]?.status === "loading") return T("Loading");
    return "";
  };
  const rows = ids.sort((x, y) => (counts[y] || 0) - (counts[x] || 0) || byName(AGENCIES[x].name, AGENCIES[y].name)).map((id) => {
    const a = AGENCIES[id], region = regionOf(a);
    return `<li><button type="button" class="rr-line" data-railroad="${id}" aria-label="${esc(T("{name}: its lines and fleet", { name: a.name }))}">
      <span class="served-name"><span class="country-swatch" style="background:${a.color}"></span><span>${esc(a.name)}${region ? ` <span class="rgn">${esc(region)}</span>` : ""}</span></span>
      <span class="sub">${esc(status(id)) || (running == null ? "" : runningCount(counts[id]))}›</span></button></li>`;
  }).join("");
  // Busiest by the trains its railroads run there on a weekday, added up. (A
  // station's rank is for the map's labels: how busy it is for its own
  // railroad, so the hub of a one-line railway outranked Milano Centrale:
  // Trento, on the Trento–Malè line, led Italy's.)
  const weekday = (st) => st.members.reduce((n, m) => n + (mine.has(m.agency) ? m.daily || 0 : 0), 0);
  const busiest = stations.sort((a, b) => weekday(b) - weekday(a) || b.rank - a.rank).slice(0, 6).map((st) => `<li><button type="button" class="rr-line" data-station="${esc(st.id)}">
      <span class="served-name"><span class="country-swatch round" style="background:${AGENCIES[st.agencies[0]].color}"></span><span>${esc(st.name)}<br><span class="sub">${esc(stationLinesText(st))}</span></span></span>
      <span class="sub">›</span></button></li>`).join("");
  // Its trains through today, by the hour, from its timetables.
  const day = ov?.day(country);
  let chart = "";
  if (day) {
    const W = 300, H = 56, max = Math.max(1, ...day.hours);
    const x = (h) => ((h + 0.5) * W) / 24, y = (n) => H - 4 - (n / max) * (H - 10);
    const line = day.hours.map((n, h) => `${x(h).toFixed(1)},${y(n).toFixed(1)}`).join(" ");
    chart = `<div class="country-day"><svg viewBox="0 0 ${W} ${H}" aria-hidden="true">
        <polyline points="${x(0)},${H} ${line} ${x(23)},${H}" class="area"/>
        <polyline points="${line}" class="line"/>
        <line x1="${x(day.now)}" x2="${x(day.now)}" y1="0" y2="${H}" class="now-line"/>
        <circle cx="${x(day.now)}" cy="${y(day.hours[day.now])}" r="3.5" class="now"/>
      </svg>
      <div class="hours"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div></div>`;
  }
  return `<div class="country-page">${hero}${tiles}
      ${rrSection("country-railroads", T("Railroads"), ids.length, `<ul class="rr-lines">${rows}</ul>`)}
      ${busiest ? rrSection("country-stations", T("Busiest stations"), null, `<ul class="rr-lines">${busiest}</ul>`) : ""}
      ${chart ? rrSection("country-day", T("Trains through the day"), null, chart) : ""}
    </div>`;
}
// A country's trains on the map now, once any of its feeds has answered
// (until it's picked none has: null).
function countryRunning(country) {
  const ids = railroadsOf(country);
  if (!SOURCES.some((src) => state.sourceStatus[src.id]?.at && src.agencies.some((a) => ids.includes(a)))) return null;
  const counts = agencyCounts();
  return ids.reduce((n, id) => n + (counts[id] || 0), 0);
}

// Frames a country's railroads on the map: its regional track where it has
// some (cut at the border, unlike the railroads' own boxes, which reach as
// far as their trains run abroad), else its railroads' boxes, else their
// stations.
function frameCountry(code) {
  const ids = new Set(Object.keys(AGENCIES).filter((id) => AGENCIES[id].country === code));
  const b = new maplibregl.LngLatBounds();
  const region = RAIL_REGIONS.find((r) => r.region === code.toLowerCase());
  for (const box of region ? [region.bbox] : [...ids].map((id) => AGENCIES[id].bbox).filter(Boolean)) {
    b.extend([box[0], box[1]]);
    b.extend([box[2], box[3]]);
  }
  if (b.isEmpty()) for (const st of state.stations.values()) if (st.agencies.some((a) => ids.has(a))) b.extend([stationPos(st).lon, stationPos(st).lat]);
  if (b.isEmpty()) return;
  if (isPhone) setSheet("");
  frameBounds(b, 9);
}

// ---------- Home: your trips ----------

const ACCOUNTS = window.TRAINSHEET_ACCOUNTS || {};
let account = null;        // js/account.js once loaded (Account, below)
let accountLoading = null;

const TRAIN_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><rect x="6" y="3.5" width="12" height="13" rx="3"/><path d="M6 10.5h12M9.5 13.5h.01M14.5 13.5h.01M9 16.5l-2 4M15 16.5l2 4"/></g></svg>';
const signedInHere = () => Boolean(account?.user || (!account && store.get("tt-auth", null)));
const accountsOn = () => Boolean(ACCOUNTS.url && ACCOUNTS.key);
const tripDate = (day, opts = { weekday: "short", month: "short", day: "numeric" }) => {
  const d = new Date(`${day}T12:00:00Z`);
  const year = day.slice(0, 4) !== String(new Date().getFullYear()) ? { year: "numeric" } : {};
  return dateFormat({ ...opts, ...year, timeZone: "UTC" }).format(d);
};
// How far off a trip's day is: "today", "tomorrow", "in 5 days", "in 3 months".
function tripWhen(day) {
  const n = Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${account.today()}T12:00:00Z`)) / 86400000);
  if (n <= 0) return T("today");
  if (n === 1) return T("tomorrow");
  if (n < 45) return T("in {n} days", { n });
  return Tn(Math.round(n / 30.4), "in 1 month", "in {n} months");
}
const tripTrain = (r) => (r.number ? [...state.trains.values()].find((t) => t.agency === r.agency && String(t.number) === String(r.number)) : null);
const stopTzOf = (key) => {
  const s = key && state.stations.get(state.stationOfKey?.get(key));
  return s ? s.members.find((m) => m.key === key)?.tz || s.tz : null;
};
const stationNameOf = (key) => {
  const s = key && state.stations.get(state.stationOfKey?.get(key));
  return s ? s.members.find((m) => m.key === key)?.name || s.name : null;
};
const tripTime = (iso, key, agency) => (iso ? fmtTime(iso, stopTzOf(key) || AGENCIES[agency]?.tz) : "");
function fmtSpan(ms) {
  const m = Math.round(ms / 60000), h = Math.floor(m / 60);
  return h ? (m % 60 ? `${h} h ${m % 60} min` : `${h} h`) : `${m} min`;
}

// ---------- Pages: My trips, Browse, History ----------
// Three pages, switched by a tab bar at the foot of the sheet on phones and
// an icon rail beside the panel on computers (index.html, design.css). Browse
// is search, trains near you and every railroad, for everyone; My trips and
// History are the rider's trips (js/account.js), and ask them to sign in
// when they haven't. A train's, station's or line's page opens over any of
// them, and Back (or the page's tab again) returns to it.

const PLUS_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
const TICK_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const TICKET_ICON = $("tabbar")?.querySelector('[data-tab="trips"] svg')?.outerHTML || "";
const CAL_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5.5" width="16" height="14" rx="3"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4M12 12.5v5M9.5 15h5"/></g></svg>';
const CHART_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M5 19.5V13M10 19.5V6.5M15 19.5V10M20 19.5V4.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
const PROVIDER_NAMES = { google: "Google", facebook: "Facebook", apple: "Apple", github: "GitHub", azure: "Microsoft", discord: "Discord" };
// (Its formatters are kept, dateFormat's: making one is slow, and search asks for many.)
const localDay = (ms = Date.now(), tz) => { try { return dateFormat({ timeZone: tz || undefined }, "en-CA").format(ms); } catch { return dateFormat({}, "en-CA").format(ms); } };
const addDaysIso = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// The panel put away: the page you're on chosen again, or a tap on the map
// itself, leaves just the map and the rail (on a computer; on a phone the
// sheet folds down). Any page, train or station opened brings it back.
let panelAway = false;
const isAway = () => (isPhone ? sheetMode() === "collapsed" : panelAway);
function putPanelAway(away = true, { boot = false } = {}) {
  if (!document.body.classList.contains("has-tabs")) return; // no rail to bring it back
  if (isPhone) {
    if (away) setSheet("collapsed");
    else if (sheetMode() === "collapsed") setSheet("");
    return syncMapPadding(!boot);
  }
  if (panelAway === away) return;
  panelAway = away;
  histMapSoon();
  document.body.classList.toggle("panel-away", away);
  $("panel").inert = away;
  if (away) toggleMenu(false);
  syncLivePanel();
  syncMapPadding(!boot);
}
// The map's padding (the part of it the panel leaves free, where zooming
// with the buttons centers and pages frame what they show) follows the
// panel as it comes and goes, without moving what's on screen.
// On opening, the padding is set without holding the view: the address's
// map position was saved with it, and holding the view would move the map
// a little further at every visit.
function syncMapPadding(keepView = true) {
  const pad = panelPadding(), cur = map.getPadding();
  if (["top", "bottom", "left", "right"].every((k) => Math.abs((cur[k] || 0) - (pad[k] || 0)) < 1)) return;
  if (!keepView) return map.setPadding(pad);
  if (map.isMoving()) return map.once("moveend", () => syncMapPadding());
  const { clientWidth: w, clientHeight: h } = map.getContainer();
  const center = map.unproject([pad.left + (w - pad.left - pad.right) / 2, pad.top + (h - pad.top - pad.bottom) / 2]);
  map.jumpTo({ center, padding: pad }, { padding: true }); // (the same view: a picked country holds)
}

function setTab(tab) {
  if (!["trips", "browse", "history"].includes(tab)) return;
  const again = state.tab === tab;
  if (again && !isAway()) {
    if (state.selected || state.station || state.railroad || state.work || state.pastTrip) goHome();
    return putPanelAway(true);
  }
  putPanelAway(false);
  if (state.selected || state.station || state.railroad || state.work || state.pastTrip) goHome();
  state.tab = tab;
  $("view-list").dataset.tab = tab;
  for (const b of $("tabbar").querySelectorAll("[data-tab]")) {
    if (b.dataset.tab === tab) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
  if (again) return;
  $("agencies").scrollTop = 0;
  renderAgencies();
  renderResults();
  pageIn($("agencies"));
}
on("tabbar", "click", (e) => {
  const b = e.target.closest("[data-tab]");
  if (b) return setTab(b.dataset.tab);
  if (e.target.closest("#rail-settings")) {
    e.stopPropagation();
    toggleMenu();
  }
});

// A page's large title, with its buttons (and, on a phone, Settings).
const pageHead = (title, actions = "") => `<div class="page-head"><h1>${esc(title)}</h1><span class="page-actions">${actions}<button type="button" class="icon-btn page-gear avatar-btn" data-settings aria-label="${esc(T("Account and settings"))}" title="${esc(T("Account and settings"))}">${avatarHtml()}</button></span></div>`;

// My trips and History, signed out: what an account gives, and the ways in.
function signedOutHtml(tab) {
  const providers = (ACCOUNTS.providers || []).filter((p) => PROVIDER_NAMES[p]);
  return `<div class="so">
    <div class="so-hero"><span class="so-icon">${TICKET_ICON}</span>
      <h2>${T("Your trips, on every device")}</h2>
      <p>${T(tab === "history" ? "Keep a log of every ride: how many trips, how long on board, how far, and where." : "Plan the trains you'll take and keep a log of every ride.")}</p></div>
    <div class="so-list">
      <div class="so-row">${CAL_ICON}<span><strong>${T("Plan ahead")}</strong><span>${T("Add trains from Browse in one tap")}</span></span></div>
      <div class="so-row">${BELL_ICON}<span><strong>${T("Tracked on the day")}</strong><span>${T("Live status and track, with nothing to set up")}</span></span></div>
      <div class="so-row">${CHART_ICON}<span><strong>${T("Your history")}</strong><span>${T("Trips, time on board, distance and stations")}</span></span></div>
    </div>
    <div class="so-actions">
      ${providers.map((p) => `<button type="button" class="btn primary so-btn" data-signin-provider="${p}">${esc(T("Continue with {provider}", { provider: PROVIDER_NAMES[p] }))}</button>`).join("")}
      <button type="button" class="btn so-btn${providers.length ? "" : " primary"}" data-signin-email>${T("Continue with email")}</button>
      <button type="button" class="link-btn so-skip" data-tab-go="browse">${T("Browse trains without an account")}</button>
    </div>
  </div>`;
}

// A count of minutes or hours ahead, large: "42 min", "3 h 10 min".
function countdown(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 1) return `<strong>${esc(T("now"))}</strong>`;
  if (m < 60) return `<strong>${m}</strong><small>${T("min")}</small>`;
  const h = Math.floor(m / 60), r = m % 60;
  return `<strong>${h}</strong><small>${T("h")}</small>${r ? `<strong>${r}</strong><small>${T("min")}</small>` : ""}`;
}

// The next trip, large: when it leaves (a countdown on the day), from where
// and on which track, where it gets in, and its train once it's out.
function nextTripCard(legs) {
  const r = legs[0], last = legs[legs.length - 1], now = Date.now();
  // The train being ridden, or the next to be: its live train, once it's out.
  const cur = legs.find((l) => !(Date.parse(l.arrive_at) < now)) || last;
  const a = AGENCIES[r.agency] || { short: r.agency, name: r.agency, color: "#888" };
  const live = cur.service_date === account.today() ? tripTrain(cur) : null;
  const tracked = live && state.tracked.some((x) => x.id === live.id);
  const from = live && cur === r && stopOfTrip(live, r.from_key, r.from_name), to = live && cur === last && stopOfTrip(live, last.to_key, last.to_name);
  const depMs = Date.parse(from?.dep || from?.time || r.depart_at), arrMs = Date.parse(to?.time || last.arrive_at);
  const onWay = from?.status === "past" || (depMs && now >= depMs);
  const when = tripWhen(r.service_date);
  let label, big;
  if (onWay && arrMs > now) {
    label = last.to_name ? T("On its way · gets to {place} in", { place: last.to_name }) : T("On its way · arrives in");
    big = countdown(arrMs - now);
  } else if (depMs && depMs > now && depMs - now < 24 * 3600000) {
    label = `${when[0].toUpperCase()}${when.slice(1)} · ${r.from_name ? T("leaves {place} in", { place: r.from_name }) : T("leaves in")}`;
    big = countdown(depMs - now);
  } else {
    label = r.from_name ? T("Leaves {place}", { place: r.from_name }) : T("Leaves");
    big = `<span class="tk-day">${esc(tripDate(r.service_date, { weekday: "long", month: "long", day: "numeric" }))}</span>`;
  }
  const dep = tripTime(r.depart_at, r.from_key, r.agency), arr = tripTime(last.arrive_at, last.to_key, last.agency);
  const span = r.depart_at && last.arrive_at ? fmtSpan(Date.parse(last.arrive_at) - Date.parse(r.depart_at)) : "";
  const track = from?.track ? T("Track {track}", { track: from.track }) : "";
  const toKey = legs.length === 1 && (r.to_key || (r.to_name && [...(loadDelays(r.agency, r.number)?.stops.keys() || [])].find((k) => stationNameOf(k) && fold(stationNameOf(k)) === fold(r.to_name))));
  const usual = toKey && !live ? usualDelay(r.agency, r.number, toKey) : null;
  const status = live ? statusSpan(live, "status") : usual ? `<span class="nt-usual ${lateText(usual.median).cls}">${esc(lateText(usual.median).cls === "good" ? T("Usually on time") : T("Usually {late}", { late: lateText(usual.median).text.toLowerCase() }))}</span>` : "";
  const train = legs.length > 1
    ? `${legs.map((l) => { const la = AGENCIES[l.agency] || a; return plate(l.number || la.short, la.color, "xs"); }).join('<span class="tk-then" aria-hidden="true">›</span>')}<span>${esc(T("{n} trains", { n: legs.length }))}</span>`
    : `${plate(r.number || a.short, a.color, "xs")}<span>${r.route ? esc(r.route) : rrLink(r.agency, a.name)}</span>`;
  return `<div class="trip-card">
    <div class="tk-top"><span class="tk-train">${train}</span>${status}</div>
    <div class="tk-label">${esc(label)}</div>
    <div class="tk-big">${big}</div>
    ${r.from_name || last.to_name ? `<div class="tk-leg">
      <span class="nt-end"><strong>${esc(dep || "—")}</strong><span>${esc([r.from_name, track].filter(Boolean).join(" · "))}</span></span>
      <span class="nt-span">${esc(span)}</span>
      <span class="nt-end right"><strong>${esc(arr || "—")}</strong><span>${esc(last.to_name || "")}</span></span></div>` : ""}
    ${legs.length > 1 ? journeyLegs(legs, cur) : ""}
    ${r.notes ? `<div class="nt-notes">${esc(r.notes)}</div>` : ""}
    <div class="tk-actions">${live
      ? (tracked ? `<button type="button" class="btn small tracking-btn" data-select="${esc(live.id)}">${BELL_ICON}${T("Tracking")}</button>`
        : `<button type="button" class="btn primary small track-btn" data-near-track="${esc(live.id)}">${BELL_ICON}${T("Track")}</button>`) +
        `<button type="button" class="btn small" data-select="${esc(live.id)}">${T("On the map")}</button>`
      : `<span class="tk-note">${BELL_ICON}${T("Tracked for you on the day")}</span><button type="button" class="btn small" data-trip="${esc(r.id)}">${T("Details")}</button>`}</div>
  </div>`;
}

// ---------- Trips with connections ----------
// A trip on more than one train: each train is a row of its own, the rows
// sharing a journey id (js/account.js). Shown as one trip, its trains in
// order, with where the change is and how long it leaves between them.
function journeysOf(rows) {
  const out = [], by = new Map();
  for (const r of rows) {
    if (!r.journey) { out.push([r]); continue; }
    let j = by.get(r.journey);
    if (!j) { by.set(r.journey, (j = [])); out.push(j); }
    j.push(r);
  }
  const at = (r) => r.service_date + (r.depart_at || "");
  for (const j of out) j.sort((x, y) => at(x).localeCompare(at(y)));
  return out;
}
const legsAt = (legs) => legs[0].service_date + (legs[0].depart_at || "");
// The changes between a trip's trains: where, and how long between them.
const changesOf = (legs) => legs.slice(1).map((r, i) => {
  const wait = Date.parse(r.depart_at) - Date.parse(legs[i].arrive_at);
  return { place: legs[i].to_name || r.from_name || "", wait: wait >= 0 && wait < 86400000 ? wait : null };
});
const changeText = (c) => (c.wait != null ? T("Change at {place} · {wait}", { place: c.place, wait: fmtSpan(c.wait) }) : T("Change at {place}", { place: c.place }));
const tripNameHtml = (legs) => legs.map((l) => (l.route ? esc(l.route) : rrLink(l.agency, AGENCIES[l.agency]?.name || l.agency))).join(" → ");
// The trains, one under the other, and each change between them: on the
// next trip's card, and History's.
function journeyLegs(legs, cur = null) {
  const changes = changesOf(legs);
  return `<ol class="jl">${legs.map((l, i) => {
    const la = AGENCIES[l.agency] || { short: l.agency, name: l.agency, color: "#888" };
    const times = [tripTime(l.depart_at, l.from_key, l.agency), tripTime(l.arrive_at, l.to_key, l.agency)].filter(Boolean).join(" – ");
    return (i ? `<li class="jl-change">${esc(changeText(changes[i - 1]))}</li>` : "") +
      `<li class="jl-leg${l === cur ? " now" : ""}" style="--c:${la.color}">${plate(l.number || la.short, la.color, "xs")}
        <span class="jl-text"><span class="title">${l.route ? esc(l.route) : rrLink(l.agency, la.name)}</span><span class="sub">${esc([[l.from_name, l.to_name].filter(Boolean).join(" → "), times].filter(Boolean).join(" · "))}</span></span></li>`;
  }).join("")}</ol>`;
}
// Time on each train, and waiting between them, end to end.
function journeyBar(legs) {
  const t0 = Date.parse(legs[0].depart_at), t1 = Date.parse(legs[legs.length - 1].arrive_at);
  if (!(t1 > t0) || legs.some((l) => !(Date.parse(l.arrive_at) > Date.parse(l.depart_at)))) return "";
  const pct = (ms) => `${((ms / (t1 - t0)) * 100).toFixed(2)}%`;
  let at = t0, html = "";
  for (const l of legs) {
    const a = Date.parse(l.depart_at), b = Date.parse(l.arrive_at);
    if (a > at) html += `<span class="jb-wait" style="width:${pct(a - at)}"></span>`;
    html += `<span class="jb-ride" style="width:${pct(b - Math.max(a, at))};--c:${AGENCIES[l.agency]?.color || "#888"}"></span>`;
    at = b;
  }
  return `<span class="jbar" aria-hidden="true">${html}</span>`;
}
// A trip with connections in a list (My trips): its day, its trains' names,
// from and to, how many changes and when it leaves, and the bar.
function journeyRow(legs) {
  const r = legs[0], last = legs[legs.length - 1];
  const d = new Date(`${r.service_date}T12:00:00Z`);
  const month = dateFormat({ month: "short", timeZone: "UTC" }).format(d), day = d.getUTCDate();
  const sub = [[r.from_name, last.to_name].filter(Boolean).join(" → "), Tn(legs.length - 1, "1 change", "{n} changes"), tripTime(r.depart_at, r.from_key, r.agency)].filter(Boolean).join(" · ");
  return `<button type="button" class="home-row trip-row journey-row" data-trip="${esc(r.id)}">
      <span class="tr-date"><span>${esc(month)}</span><strong>${day}</strong></span>
      <span class="home-row-text"><span class="title">${tripNameHtml(legs)}</span><span class="sub">${esc(sub)}</span>${journeyBar(legs)}</span>
      <span class="tr-bell" title="${T("Tracked on the day")}">${BELL_ICON}</span>
    </button>`;
}
// A planned trip that has gone by: did the rider take it?
const confirmRow = (legs) => {
  const r = legs[0], last = legs[legs.length - 1];
  const a = AGENCIES[r.agency] || { short: r.agency, name: r.agency, color: "#888" };
  const leg = [r.from_name, last.to_name].filter(Boolean).join(" → ");
  return `<div class="home-row trip-row confirm-row">
    <button type="button" class="confirm-open" data-trip="${esc(r.id)}">${plate(r.number || a.short, a.color, "xs")}
      <span class="home-row-text"><span class="title">${tripNameHtml(legs)}</span><span class="sub">${esc([leg, tripDate(r.service_date)].filter(Boolean).join(" · "))}</span></span></button>
    <button type="button" class="btn small" data-trip-taken="${esc(r.id)}">${T("I took it")}</button>
  </div>`;
};

function myTripsHtml() {
  const head = pageHead(T("My trips"), signedInHere()
    ? `<button type="button" class="icon-btn page-add" data-trip-add aria-label="${esc(T("Add a train"))}" title="${esc(T("Add a train"))}">${PLUS_ICON}</button>` : "");
  if (!signedInHere()) return head + signedOutHtml("trips");
  const all = account?.trips?.();
  if (!all) return head + `<div class="trip-card"><span class="sk sk-line"></span><span class="sk sk-line short"></span></div>`;
  const day = account.today();
  // By trip: a trip with connections is upcoming until its last train is in.
  const trips = journeysOf(all).filter((j) => j.every((r) => r.status === "planned")).sort((x, y) => legsAt(x).localeCompare(legsAt(y)));
  const [next, ...rest] = trips.filter((j) => account.isUpcoming(j[j.length - 1]));
  const unsure = trips.filter((j) => !account.isUpcoming(j[j.length - 1]) && j[0].service_date >= addDaysIso(day, -3));
  let html = head;
  html += next ? nextTripCard(next) : `<div class="trips-empty"><p>${T("No trips planned. Tap + to add the trains you'll take: they're tracked for you on the day.")}</p></div>`;
  if (unsure.length) html += `<div class="group-title">${T("Did you take these?")}</div>` + unsure.map(confirmRow).join("");
  const week = addDaysIso(day, 6);
  const soon = rest.filter((j) => j[0].service_date <= week), later = rest.filter((j) => j[0].service_date > week);
  const row = (j) => (j.length > 1 ? journeyRow(j) : tripRowHome(j[0]));
  if (soon.length) html += `<div class="group-title">${T("This week")}</div>` + soon.map(row).join("");
  if (later.length) html += `<div class="group-title">${T("Later")}</div>` + later.map(row).join("");
  return html;
}

// ---------- History ----------
// Trips taken: how many, how far (along the track where Trainsheet has it),
// how long on board, the time lost to delays where it's known, the line
// ridden most, the top railroad and station, and every trip, sorted and
// searched. The rides are on the map while it's open, and each trip has a
// page of its own, a train's page as that day was.

const tripPlace = (key, name, agency) => (key && state.stopPos.get(key)) || (name && state.stopByName.get(`${agency}:${norm(name)}`)) || null;
// A ride's way along the track, and its length: { coords, m }, null where a
// station isn't known. A straight line until the track is in. Kept in
// tripPaths, cleared when the track grows.
function tripPath(r) {
  const a = tripPlace(r.from_key, r.from_name, r.agency), b = tripPlace(r.to_key, r.to_name, r.agency);
  if (!a || !b) return null;
  if (!needTrack(r.agency) || !state.rail) return { coords: [[a.lon, a.lat], [b.lon, b.lat]], m: meters(a, b) };
  const key = `${r.agency}|${a.lat},${a.lon}|${b.lat},${b.lon}`;
  if (tripPaths.has(key)) return tripPaths.get(key);
  const coords = traceLeg(a, b, r.agency);
  let m = 0;
  for (let i = 1; i < coords.length; i++) m += meters({ lon: coords[i - 1][0], lat: coords[i - 1][1] }, { lon: coords[i][0], lat: coords[i][1] });
  const path = { coords, m };
  tripPaths.set(key, path);
  return path;
}
const tripMeters = (r) => tripPath(r)?.m || 0;
const stationOfTrip = (key, name, agency) => (key && state.stationOfKey?.get(key)) || (name ? `${agency}:${fold(name)}` : null);
const stationLabel = (id) => state.stations.get(id)?.name || null;

const hist = { open: new Set(), sort: "date", dir: 1, detail: false, search: false, q: "" };
const HIST_SEARCH = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M10.5 17a6.5 6.5 0 1 1 0-13 6.5 6.5 0 0 1 0 13Zm5-1.5L20 20" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/></svg>';
const histRr = (id) => AGENCIES[id] || { short: id, name: id, color: "#888888" };
// "New York Penn Station" is "New York Penn"; "Penn Station" keeps its name.
const histName = (s) => String(s || "").replace(/^(\S+ .*\S) Station$/, "$1");
const histCode = (key) => {
  const s = key && state.stations.get(state.stationOfKey?.get(key));
  return s?.members.find((m) => m.key === key)?.code || "";
};
const histMs = (r) => { const ms = Date.parse(r.arrive_at) - Date.parse(r.depart_at); return ms > 0 && ms < 4 * 86400000 ? ms : 0; };
// How late a ride left ("from") or got in ("to"), in minutes: for the rides
// tracked on trains whose railroad says when they were due (js/account.js,
// logRide). Null for the rest.
function rideLate(r, end) {
  const min = Math.round((Date.parse(end === "from" ? r.depart_at : r.arrive_at) - Date.parse(r.ride?.[end]?.due)) / 60000);
  return Number.isFinite(min) ? min : null;
}
const histLate = (legs) => rideLate(legs[legs.length - 1], "to"); // a trip's: how late it got to where it was going
const histTrain = (r) => ({ id: `past:${r.id}`, agency: r.agency, route: r.route || undefined, number: r.number || undefined });
function histLong(ms) {
  const m = Math.round(ms / 60000), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
  return d ? `${d}${T("d")} ${h}${T("h")}` : h ? `${h}${T("h")} ${m % 60}m` : `${m}m`;
}
const histDist = (m) => { const km = state.units === "km"; return `${Math.round(m / (km ? 1000 : 1609.344)).toLocaleString(locale)} ${km ? "km" : "mi"}`; };
const histRank = (keys) => { const m = new Map(); for (const k of keys) if (k) m.set(k, (m.get(k) || 0) + 1); return [...m].sort((x, y) => y[1] - x[1]); };
function histTitle(legs) {
  const from = histName(legs[0].from_name), to = histName(legs[legs.length - 1].to_name);
  return from && to ? T("{from} to {to}", { from, to }) : from || to || [legs[0].route || histRr(legs[0].agency).name, legs[0].number].filter(Boolean).join(" ");
}
// A trip's own days and times are its stations', wherever the rider is now.
const histTz = (r, end) => stopTzOf(r[`${end}_key`]) || AGENCIES[r.agency]?.tz;
function histClock(ms, tz) {
  if (!Number.isFinite(ms)) return "";
  try { return dateFormat({ ...clockOptions(), timeZone: tz || undefined }).format(ms); } catch { return dateFormat(clockOptions()).format(ms); }
}
const histDay = (iso, opts = { month: "short", day: "numeric", year: "numeric" }) => dateFormat({ ...opts, timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));

// Lines by rides, then by miles where they tie: [{ r: a ride on it, n, m }].
function histLines(list) {
  const by = new Map();
  for (const r of list) {
    if (!r.route) continue;
    const k = `${r.agency}|${r.route}`, e = by.get(k) || { r, n: 0, m: 0 };
    e.n++;
    e.m += tripMeters(r);
    by.set(k, e);
  }
  return [...by.values()].sort((x, y) => y.n - x.n || y.m - x.m);
}
function histStats(list) {
  const trips = journeysOf(list);
  const stops = list.flatMap((r) => [[stationOfTrip(r.from_key, r.from_name, r.agency), r.from_name], [stationOfTrip(r.to_key, r.to_name, r.agency), r.to_name]]);
  const known = trips.filter((j) => histLate(j) != null), late = known.filter((j) => histLate(j) >= LATE_MIN);
  const length = (j) => j.reduce((m, r) => m + tripMeters(r), 0);
  return {
    trips, list, known, late,
    lost: late.reduce((m, j) => m + histLate(j), 0),
    meters: list.reduce((m, r) => m + tripMeters(r), 0),
    byLength: trips.map((j) => [j, length(j)]).filter(([, m]) => m).sort((x, y) => y[1] - x[1]),
    time: list.reduce((m, r) => m + histMs(r), 0),
    timed: trips.filter((j) => j.some(histMs)).length,
    visits: histRank(stops.map(([id]) => id)),
    railroads: histRank(list.map((r) => r.agency)),
    lines: histLines(list),
    stationName: (id) => histName(stationLabel(id) || stops.find(([x]) => x === id)?.[1]),
  };
}
const histMore = (id, label) => `<button type="button" class="hist-more" data-hist-open="${id}" aria-expanded="${hist.open.has(id)}"><span>${esc(label)}</span><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="m9 5 7 7-7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;
const histFact = (label, value) => `<div class="hist-fact"><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`;
const histItem = (label, value, sub) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}<small>${esc(sub)}</small></dd></div>`;
const histBars = (rows) => { const max = Math.max(...rows.map((r) => r[1]), 1); return `<ul class="hist-bars">${rows.map(([name, n, text]) => `<li><span>${esc(name)}</span><span>${esc(text ?? n)}</span><i style="width:${((n / max) * 100).toFixed(1)}%"></i></li>`).join("")}</ul>`; };

function histPassCard(s, since) {
  const who = account?.user?.user_metadata?.full_name || "";
  const months = Array(12).fill(0);
  for (const j of s.trips) months[Number(j[0].service_date.slice(5, 7)) - 1]++;
  const top = Math.max(...months, 1), longest = s.byLength[0], shortest = s.byLength[s.byLength.length - 1];
  const facts = [longest && histItem(T("Longest trip"), histTitle(longest[0]), histDist(longest[1])),
    s.byLength.length > 1 && histItem(T("Shortest trip"), histTitle(shortest[0]), histDist(shortest[1])),
    s.byLength.length > 1 && histItem(T("Average trip"), histDist(s.meters / s.byLength.length), s.timed ? histLong(s.time / s.timed) : "")].filter(Boolean);
  const more = hist.open.has("trips") ? `<div class="hist-extra">
      ${facts.length ? `<dl class="hist-list">${facts.join("")}</dl>` : ""}
      <h4>${T("Trips by month")}</h4>
      <div class="hist-months">${months.map((n, i) => `<span title="${esc(Tn(n, "1 trip", "{n} trips"))}"><b>${n || ""}</b><i style="height:${Math.round((n / top) * 44)}px"></i>${esc(dateFormat({ month: "narrow", timeZone: "UTC" }).format(new Date(Date.UTC(2026, i, 15))))}</span>`).join("")}</div>
      <h4>${T("Trains by railroad")}</h4>${histBars(s.railroads.map(([id, n]) => [histRr(id).name, n]))}
    </div>` : "";
  return `<section class="hist-card hist-pass">
    <h2>${esc(state.historyYear ? T("{year} rail pass", { year: state.historyYear }) : T("All-time rail pass"))}</h2>
    <p class="hist-who">${esc([who, since].filter(Boolean).join(" · "))}</p>
    <dl class="hist-facts">${histFact(T("Trips"), s.trips.length.toLocaleString(locale))}${histFact(T("Distance"), s.meters ? histDist(s.meters) : "—")}</dl>
    <dl class="hist-facts three">${histFact(T("Time on board"), s.time ? histLong(s.time) : "—")}${histFact(T("Stations"), s.visits.length)}${histFact(T("Railroads"), s.railroads.length)}</dl>
    <div class="hist-tear" aria-hidden="true"></div>
    ${histMore("trips", T("All trip stats"))}${more}
  </section>`;
}
// Only of the trips whose lateness is known: no card without any.
function histDelayCard(s) {
  const n = s.known.length, onTime = n - s.late.length;
  if (!n) return "";
  if (!s.lost) return `<section class="hist-card hist-ontime"><div class="hist-huge">${n}</div><p class="hist-big">${esc(Tn(n, "tracked trip, on time", "tracked trips, all on time"))}</p></section>`;
  const hours = s.lost >= 60, num = hours ? Math.round(s.lost / 60) : s.lost;
  const more = hist.open.has("delays") ? `<div class="hist-extra">
      <dl class="hist-list">${histItem(T("On time"), `${Math.round((onTime / n) * 100)}%`, T("{k} of {n} tracked trips", { k: onTime, n }))}</dl>
      <h4>${T("Longest delays")}</h4>${histBars([...s.late].sort((x, y) => histLate(y) - histLate(x)).slice(0, 5).map((j) => [histTitle(j), histLate(j), fmtSpan(histLate(j) * 60000)]))}
    </div>` : "";
  return `<section class="hist-card hist-late">
    <div class="hist-huge">${num}</div>
    <p class="hist-big">${esc(hours ? Tn(num, "hour lost to delays", "hours lost to delays") : Tn(num, "minute lost to delays", "minutes lost to delays"))}</p>
    <p class="hist-sub">${esc(T("Late trains averaged {n} min late", { n: Math.round(s.lost / s.late.length) }))}</p>
    ${histMore("delays", T("All delay stats"))}${more}
  </section>`;
}
function histLineCard(s) {
  const top = s.lines[0];
  if (!top) return "";
  const { r, n } = top, c = consistOf(histTrain(r)); // drawn with the line's usual train
  const more = hist.open.has("lines") ? `<div class="hist-extra">${histBars(s.lines.slice(0, 20).map((l) => [l.r.route, l.n]))}</div>` : "";
  return `<section class="hist-card hist-line">
    <p class="hist-big">${T("Most ridden line")}</p>
    <div class="hist-name-big">${esc(r.route)}</div>
    <p class="hist-sub">${esc([histRr(r.agency).name, Tn(n, "1 ride", "{n} rides")].join(" · "))}</p>
    ${c?.cars?.length ? `<div class="hm-cars">${consistHtml(c, histRr(r.agency).color, "histline")}</div>` : ""}
    ${s.lines.length > 1 ? histMore("lines", T("All lines")) + more : ""}
  </section>`;
}
function histTops(s) {
  const [rr, rn] = s.railroads[0], [st, sn] = s.visits[0] || [];
  return `<div class="hist-pair">
    <button type="button" class="hist-card hist-mini" data-railroad="${esc(rr)}"><span>${T("Top railroad")}</span><strong>${esc(histRr(rr).name)}</strong><span>${esc(Tn(rn, "1 train", "{n} trains"))}</span></button>
    ${st ? `<button type="button" class="hist-card hist-mini"${state.stations.has(st) ? ` data-station="${esc(st)}"` : " disabled"}><span>${T("Top station")}</span><strong>${esc(s.stationName(st))}</strong><span>${esc(Tn(sn, "1 visit", "{n} visits"))}</span></button>` : ""}
  </div>`;
}

const HIST_SORTS = { date: "Date", from: "From", to: "To", railroad: "Railroad", train: "Train" };
const histValue = {
  date: (j) => j[0].service_date.slice(0, 4),
  from: (j) => histName(j[0].from_name) || "—",
  to: (j) => histName(j[j.length - 1].to_name) || "—",
  railroad: (j) => histRr(j[0].agency).name,
  train: (j) => j[0].route || histRr(j[0].agency).name,
};
function histRow(legs) {
  const r = legs[0], last = legs[legs.length - 1], a = histRr(r.agency);
  const codes = [r.from_key, ...legs.map((l) => l.to_key)].map(histCode), coded = codes.every(Boolean);
  const line = legs.length > 1 ? Tn(legs.length, "1 train", "{n} trains") : `${a.short || a.name} ${r.number || ""}`.trim();
  let detail = "";
  if (hist.detail) {
    const dep = Date.parse(r.depart_at), arr = Date.parse(last.arrive_at), late = histLate(legs);
    const when = [[histClock(dep, histTz(r, "from")), histClock(arr, histTz(last, "to"))].filter(Boolean).join(" – "), arr > dep ? fmtSpan(arr - dep) : ""].filter(Boolean).map(esc);
    if (late != null) when.push(`<b class="${late >= LATE_MIN ? "late" : "ok"}">${esc(lateText(late).text)}</b>`);
    const notes = [...new Set(legs.map((l) => l.notes).filter(Boolean))].join(" · ");
    const trains = coded ? legs.map((l) => [l.route, legs.length > 1 ? l.number : ""].filter(Boolean).join(" ")).filter(Boolean).join(" → ") : "";
    detail = `<span class="hist-detail">${when.length ? `<span>${when.join(" · ")}</span>` : ""}${trains ? `<span>${esc(trains)}</span>` : ""}${notes ? `<span class="hist-note">${esc(notes)}</span>` : ""}</span>`;
  }
  return `<button type="button" class="hist-row" data-past-trip="${esc(r.id)}">
    <span class="hist-logo">${railroadTile(r.agency, a.color, a.short)}</span>
    <span class="hist-text"><span class="hist-meta"><span class="hist-num">${esc(line)}</span><span class="hist-codes">${esc(coded ? codes.join(" → ") : r.route || "")}</span><time>${esc(histDay(r.service_date))}</time></span>
      <span class="hist-name">${esc(histTitle(legs))}</span>${detail}</span>
  </button>`;
}
function histListHtml(trips) {
  const words = fold(hist.q).split(/\s+/).filter(Boolean);
  const hay = (j) => fold(j.flatMap((r) => [r.from_name, r.to_name, r.route, r.number, histRr(r.agency).name, histCode(r.from_key), histCode(r.to_key), r.notes, r.service_date]).filter(Boolean).join(" "));
  const shown = trips.filter((j) => { const h = words.length && hay(j); return words.every((w) => h.includes(w)); });
  if (!shown.length) return `<p class="hist-none">${esc(T("No past trips match “{q}”.", { q: hist.q }))}</p>`;
  const of = histValue[hist.sort], groups = new Map(), date = hist.sort === "date";
  for (const j of shown.sort((x, y) => legsAt(y).localeCompare(legsAt(x)))) groups.set(of(j), [...(groups.get(of(j)) || []), j]);
  const order = [...groups].sort((x, y) => (date ? y[0].localeCompare(x[0]) : byName(x[0], y[0])) * hist.dir);
  return order.map(([name, js]) => `<div class="hist-group"><h3>${esc(name)}</h3><span>${esc(Tn(js.length, "1 trip", "{n} trips"))}</span></div>
    ${(date && hist.dir < 0 ? js.slice().reverse() : js).map(histRow).join("")}`).join("");
}
const histYearList = () => (account?.taken?.() || []).filter((r) => !state.historyYear || r.service_date.startsWith(state.historyYear));

const histAsked = new Set(); // railroads whose stations were asked for (abroad)
function historyHtml() {
  if (!signedInHere()) return pageHead(T("History")) + signedOutHtml("history");
  const all = account?.taken?.();
  if (!all) return pageHead(T("History")) + `<div class="trip-card"><span class="sk sk-line"></span><span class="sk sk-line short"></span></div>`;
  const years = [...new Set(all.map((r) => r.service_date.slice(0, 4)))].sort().reverse();
  if (state.historyYear && !years.includes(state.historyYear)) state.historyYear = "";
  const list = histYearList(), head = pageHead(T("History"));
  if (!list.length) return head + `<div class="trips-empty"><p>${T("No trips yet. Trains you track to your stop while riding are added here when you arrive, and trips you planned once you say you took them.")}</p></div>`;
  for (const { agency } of all) {
    if (histAsked.has(agency)) continue;
    histAsked.add(agency);
    needData(agency)?.then(() => { if (state.tab === "history") renderAgencies(); });
  }
  const s = histStats(list), first = list.reduce((d, r) => (r.service_date < d ? r.service_date : d), "9999");
  const since = state.historyYear ? "" : T("riding since {month}", { month: histDay(first, { month: "long", year: "numeric" }) });
  const chips = Object.entries(HIST_SORTS).map(([k, label]) => `<button type="button" class="hist-chip" data-hist-sort="${k}" aria-pressed="${hist.sort === k}">${T(label)}${hist.sort === k ? `<span aria-hidden="true">${hist.dir > 0 ? "↓" : "↑"}</span>` : ""}</button>`).join("");
  return `<div class="hist">${head}
    ${years.length > 1 ? `<div class="hist-years" role="group" aria-label="${T("Year")}">${["", ...years].map((y) => `<button type="button" class="hist-chip" data-hist-year="${y}" aria-pressed="${state.historyYear === y}">${y || T("All time")}</button>`).join("")}</div>` : ""}
    ${histPassCard(s, since)}${histDelayCard(s)}${histLineCard(s)}${histTops(s)}
    <div class="hist-past"><h2>${T("Past trips")}</h2><div class="hist-view" role="group" aria-label="${T("List")}">
      ${[[false, T("Compact"), "M5 9h14M5 15h14"], [true, T("Detailed"), "M5 6.5h14M5 12h14M5 17.5h14"]].map(([d, label, path]) => `<button type="button" data-hist-detail="${d ? 1 : 0}" aria-pressed="${hist.detail === d}" aria-label="${label}" title="${label}"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="${path}" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>`).join("")}</div></div>
    <div class="hist-tools"><button type="button" class="hist-find" data-hist-search aria-pressed="${hist.search}" aria-label="${T("Search past trips")}" title="${T("Search past trips")}">${HIST_SEARCH}</button><div class="hist-sorts" role="group" aria-label="${T("Sort by")}">${chips}</div></div>
    ${hist.search ? `<input type="search" class="hist-input" id="hist-q" placeholder="${T("Station, train, railroad or note")}" aria-label="${T("Search past trips")}" value="${esc(hist.q)}" autocomplete="off" spellcheck="false">` : ""}
    <div id="hist-list">${histListHtml(s.trips)}</div></div>`;
}
on("agencies", "click", (e) => {
  const b = e.target.closest("button");
  if (!b || state.tab !== "history") return;
  const d = b.dataset;
  if (d.pastTrip) return openPastTrip(d.pastTrip);
  if (d.histYear != null) state.historyYear = d.histYear;
  else if (d.histOpen) { if (!hist.open.delete(d.histOpen)) hist.open.add(d.histOpen); }
  else if (d.histDetail) hist.detail = d.histDetail === "1";
  else if (d.histSort) { hist.dir = hist.sort === d.histSort ? -hist.dir : 1; hist.sort = d.histSort; }
  else if (d.histSearch != null) { hist.search = !hist.search; hist.q = ""; }
  else return;
  // Drawn again: the same button keeps the keyboard's focus.
  const key = Object.keys(d).find((k) => k.startsWith("hist")), attr = `data-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
  renderAgencies();
  if (d.histSearch != null && hist.search) $("hist-q")?.focus();
  else $("agencies").querySelector(`[${attr}="${CSS.escape(d[key])}"]`)?.focus({ preventScroll: true });
});
on("agencies", "input", (e) => {
  if (e.target.id !== "hist-q") return;
  hist.q = e.target.value;
  // Only the list, so the field keeps its focus; the page is then as drawn.
  $("hist-list").innerHTML = histListHtml(journeysOf(histYearList()));
  paneHtml.set($("agencies"), historyHtml());
});

// ---------- History on the map ----------
// The rides along the track, in each railroad's color, while History is open:
// all of them, or the one trip whose page it is. The map is then the
// rider's own, at every zoom: the trains, stations, track, work and the rest
// of the live map are put away, and come back as they were when it closes.
let histOnly = false;   // the live map is put away
let histTimer = 0, histDrawn = null, histFramed = null; // what's drawn, and what was framed
const histHid = new Map(); // layer -> its visibility on the live map
const liveLayer = (id) => id.startsWith("tt-") && id !== "tt-state-borders";
// What the rest of the page shows or hides meanwhile is kept for then.
const setLayout = map.setLayoutProperty.bind(map);
map.setLayoutProperty = (id, prop, value, ...rest) => {
  if (!histOnly || prop !== "visibility" || !liveLayer(id)) return setLayout(id, prop, value, ...rest);
  histHid.set(id, value);
  return map;
};
// Trains drawn car by car are put away with their layer: nothing to tap.
const carsHit = trainCars.hit.bind(trainCars);
trainCars.hit = (...args) => (histOnly ? null : carsHit(...args));
function putLiveMapAway(away) {
  document.body.classList.toggle("hist-map", away);
  if (away) {
    for (const id of map.getLayersOrder()) {
      if (!liveLayer(id)) continue;
      const now = map.getLayoutProperty(id, "visibility") ?? "visible";
      if (!histHid.has(id)) histHid.set(id, now);
      if (now !== "none") setLayout(id, "visibility", "none");
    }
    if (!histOnly) { popup.remove(); map.getCanvas().style.cursor = ""; }
  } else if (histOnly) {
    for (const [id, was] of histHid) if (map.getLayer(id)) setLayout(id, "visibility", was);
    histHid.clear();
  }
  histOnly = away;
}
function histMapSoon() { clearTimeout(histTimer); histTimer = setTimeout(drawHistMap, 60); }
function drawHistMap() {
  const open = state.tab === "history" && !(state.selected || state.station || state.railroad || state.work) && (isPhone || !panelAway) && signedInHere();
  const list = open ? pastTripLegs(state.pastTrip) || histYearList() : [];
  const show = list.length > 0, scope = `${state.pastTrip || ""}|${state.historyYear}`;
  if (!show) histFramed = null;
  if (!show && !histOnly && !map.getSource("hist")) return;
  if (!map.getLayer("tt-trains")) return void (histTimer = setTimeout(drawHistMap, 400)); // the map is still loading
  putLiveMapAway(show);
  const rides = list.map((r) => [r, tripPath(r)?.coords]).filter(([, p]) => p);
  const sig = rides.map(([r, p]) => `${r.id}:${p.length}`).join();
  if (sig !== histDrawn || !map.getSource("hist")) {
    const features = rides.map(([r, coordinates]) => ({ type: "Feature", properties: { color: histRr(r.agency).color }, geometry: { type: "LineString", coordinates } }));
    // Each station once, named as the zoom allows.
    const stops = new Map();
    for (const [r, p] of rides) {
      for (const [key, name, coordinates] of [[r.from_key, r.from_name, p[0]], [r.to_key, r.to_name, p[p.length - 1]]]) {
        const id = stationOfTrip(key, name, r.agency), had = stops.get(id);
        if (had) had.properties.n++;
        else stops.set(id, { type: "Feature", properties: { name: histName(stationLabel(id) || name), n: 1, color: histRr(r.agency).color }, geometry: { type: "Point", coordinates } });
      }
    }
    const data = { type: "FeatureCollection", features: [...features, ...stops.values()] };
    if (map.getSource("hist")) map.getSource("hist").setData(data);
    else addHistLayers(data);
    histDrawn = sig;
  }
  if (show && histFramed !== scope && rides.length && !isAway()) {
    histFramed = scope;
    const box = new maplibregl.LngLatBounds();
    for (const [, p] of rides) for (const c of p) box.extend(c);
    map.fitBounds(box, { padding: isPhone ? 24 : 70, maxZoom: 11, duration: 900 });
  }
}
function addHistLayers(data) {
  const dark = document.documentElement.dataset.theme === "dark";
  const line = { type: "line", source: "hist", filter: ["==", ["geometry-type"], "LineString"], layout: { "line-cap": "round", "line-join": "round" } };
  const point = { source: "hist", filter: ["==", ["geometry-type"], "Point"] };
  map.addSource("hist", { type: "geojson", data });
  map.addLayer({ id: "hist-glow", ...line, paint: { "line-color": ["get", "color"], "line-width": 9, "line-opacity": 0.22, "line-blur": 5 } });
  map.addLayer({ id: "hist-line", ...line, paint: { "line-color": ["get", "color"], "line-width": 2.5 } });
  map.addLayer({ id: "hist-dot", type: "circle", ...point, paint: { "circle-radius": 3.5, "circle-color": "#fff", "circle-stroke-width": 2, "circle-stroke-color": ["get", "color"] } });
  map.addLayer({ id: "hist-name", type: "symbol", ...point, minzoom: 4,
    layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 12, "text-variable-anchor": ["bottom", "top", "left", "right"], "text-radial-offset": 0.8, "symbol-sort-key": ["-", 0, ["get", "n"]] },
    paint: { "text-color": dark ? "#fff" : "#1c1c1e", "text-halo-color": dark ? "#0c0c0d" : "#fff", "text-halo-width": 1.6 } });
}
map.on("style.load", histMapSoon); // light to dark: the layers are new

// ---------- A past trip's page ----------
// A train's page, as that day was: the same header, status row and stops,
// with the track and the weather at the rider's two stations, their notes,
// and their other rides on the line.
const pastTripLegs = (id) => (id && journeysOf(account?.taken?.() || []).find((j) => j.some((r) => r.id === id))) || null;

// The weather at a place at a time: what it was, or what's forecast, from
// Open-Meteo, which is sent the station's coordinates and the day. Left out
// unless config.js turns it on.
const WEATHER = Boolean(window.TRAINSHEET_WEATHER);
const WEATHER_CREDIT = `${T("Weather by")} <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>.`;
// WMO weather codes, in words.
function skyWords(code) {
  if (code <= 3) return T(["clear", "mostly clear", "partly cloudy", "cloudy"][code]);
  if (code <= 48) return T("fog");
  if (code <= 57) return T("drizzle");
  if (code <= 67 || (code >= 80 && code <= 82)) return T([61, 80].includes(code) ? "light rain" : [65, 82].includes(code) ? "heavy rain" : "rain");
  if (code <= 77 || code === 85 || code === 86) return T([71, 85].includes(code) ? "light snow" : [75, 86].includes(code) ? "heavy snow" : "snow");
  return T("thunderstorms");
}
const skies = new Map(); // "lat,lon|day" -> its hours, null until they're in
function weatherAt(place, ms) {
  if (!WEATHER || !place || !Number.isFinite(ms)) return "";
  const hour = new Date(Math.round(ms / 3600000) * 3600000), day = hour.toISOString().slice(0, 10);
  const lat = place.lat.toFixed(2), lon = place.lon.toFixed(2), key = `${lat},${lon}|${day}`;
  if (!skies.has(key)) {
    skies.set(key, null);
    const past = ms < Date.now() - 6 * 86400000; // the archive runs a few days behind
    fetch(`https://${past ? "archive-api.open-meteo.com/v1/archive" : "api.open-meteo.com/v1/forecast"}?latitude=${lat}&longitude=${lon}&start_date=${day}&end_date=${day}&hourly=temperature_2m,weather_code&timezone=GMT`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.hourly) { skies.set(key, d.hourly); renderDetail(); } })
      .catch(() => {});
  }
  const h = skies.get(key), c = h?.temperature_2m?.[hour.getUTCHours()];
  if (c == null) return "";
  const km = state.units === "km";
  return `${Math.round(km ? c : c * 1.8 + 32)}°${km ? "C" : "F"}, ${skyWords(h.weather_code[hour.getUTCHours()])}`;
}
// Under a stop's name: its track, on the sign departures have, and the weather.
const stopUnder = (track, sky) => (track || sky ? `<span class="stop-under">${track ? `<span class="trk">${esc(T("Track {n}", { n: track }))}</span>` : ""}${sky ? `<span>${esc(sky)}</span>` : ""}</span>` : "");

// A tracked train's stops: where the rider got on, kept in the list when the
// stops before the train fold away, and what's under it and their own stop.
function boardedAt(t, rec, dest) {
  const i = rec?.fromKey ? t.stops.findIndex((s) => s.key === rec.fromKey) : -1;
  return i < dest ? i : -1;
}
const trackOf = (s) => String(s?.track ?? "").trim() || null; // (Amtrak's may be a space)
const riderStop = (t, s, leaving) => stopUnder(trackOf(s), weatherAt(tripPlace(s.key, s.name, t.agency), Date.parse((leaving && s.dep) || s.time || s.scheduled)));

function openPastTrip(id) {
  if (!pastTripLegs(id)) return;
  clearInterval(predictionTimer);
  leavePage({ trip: id });
  Object.assign(state, { selected: null, station: null, predictions: null, car: null, railroad: null, line: null, work: null, pastTrip: id });
  syncBack();
  setFollow(false);
  setUrlSelection();
  applySelectionFilter();
  showDetailView(true);
  renderAll(); // (its page too)
  if (isPhone) setSheet("");
}
function rideBoard(r) {
  const known = ["from", "to"].some((end) => rideLate(r, end) != null);
  const row = (end) => {
    const from = end === "from", key = r[`${end}_key`], name = r[`${end}_name`], at = Date.parse(from ? r.depart_at : r.arrive_at);
    if (!name) return "";
    const late = rideLate(r, end), sid = stationOfTrip(key, name, r.agency), tz = histTz(r, end);
    const link = state.stations.has(sid) ? ` data-stop-station="${esc(sid)}" role="button" tabindex="0" title="${esc(T("{name} station", { name: histName(name) }))}"` : "";
    return `<li class="${from ? "ride-from" : "dest"}${late >= LATE_MIN ? " delayed" : ""}${link ? " link" : ""}"${link}><span class="stop-dot" aria-hidden="true"></span><span>${esc(histName(name))}${stopUnder(r.ride?.[end]?.track, weatherAt(tripPlace(key, name, r.agency), at))}</span><span class="time current">${esc(histClock(at, tz)) || "—"}</span>${known ? `<span class="time estimated">${late == null ? "" : esc(histClock(Date.parse(r.ride[end].due), tz))}</span>` : ""}</li>`;
  };
  const rows = row("from") + row("to");
  return rows && `<div class="stops-scroll train-board${known ? " two-times" : ""}">
    <div class="board-head"><span>${T("Station")}</span><span>${T(known ? "Actual" : "Time")}</span>${known ? `<span>${T("Scheduled")}</span>` : ""}</div>
    <ol class="stops tracked-leg" style="--line-color:${histRr(r.agency).color}">${rows}</ol></div>`;
}
// The rider's rides on a line, as a train's track record is.
function lineRides(r) {
  const rides = r.route ? account.taken().filter((x) => x.agency === r.agency && x.route === r.route) : [];
  if (rides.length < 2) return "";
  const known = rides.map((x) => [x, rideLate(x, "to")]).filter(([, m]) => m != null), on = known.filter(([, m]) => m <= ON_TIME_MIN).length;
  const worst = known.reduce((w, k) => (!w || k[1] > w[1] ? k : w), null), far = rides.reduce((m, x) => m + tripMeters(x), 0);
  const tiles = [worst && statTile(`${on}/${known.length}`, esc(T("within {n} min", { n: ON_TIME_MIN })), on >= known.length * 0.8 ? "good" : "warn"),
    far && statTile(histDist(far), esc(T("ridden"))),
    worst && statTile(Math.max(0, worst[1]), esc(T("worst, {day}", { day: histDay(worst[0].service_date, { month: "short", day: "numeric" }) })), worst[1] > 30 ? "bad" : worst[1] > ON_TIME_MIN ? "warn" : "good")].filter(Boolean);
  return tiles.length ? rrSection("line-rides", T("Your {line} rides", { line: r.route }), rides.length, `<div class="history"><div class="rr-stats">${tiles.join("")}</div></div>`) : "";
}
function renderPastTrip() {
  const legs = pastTripLegs(state.pastTrip), el = $("train-detail");
  if (!legs) return;
  const r = legs[0], last = legs[legs.length - 1], a = histRr(r.agency), t = histTrain(r), one = legs.length === 1;
  if (state.car?.page && state.car.id === t.id) return renderModelPage(t, el);
  const top = el.scrollTop, shown = el.querySelector(".train-hero .consist-strip"), left = shown?.scrollLeft || 0;
  const line = r.route && !singleLine(r.agency) ? `data-open-line="${esc(r.route)}" data-line-railroad="${esc(r.agency)}"` : `data-railroad="${esc(r.agency)}"`;
  const title = one ? `${r.number ? plate(r.number, a.color) : ""} <h2><button type="button" class="hero-link" ${line}>${escTitle(r.route || a.name)}</button></h2>`
    : `${legs.map((x) => plate(x.number || histRr(x.agency).short, histRr(x.agency).color)).join(" ")} <h2>${esc(Tn(legs.length, "1 train", "{n} trains"))}</h2>`;
  const from = histName(r.from_name), to = histName(last.to_name);
  const hero = `<div class="hero train-hero">
      <div class="train-id">
        ${!one || r.route ? `<button type="button" class="agency-name hero-link" data-railroad="${esc(r.agency)}"><span>${railroadMark(r.agency)}${esc(a.short || a.name)}</span></button>` : ""}
        <div class="hero-title">${title}</div>
      </div>
      ${from || to ? `<p class="od">${esc(from)}${from && to ? `<span class="arrow">→</span>` : ""}${to ? `<strong>${esc(to)}</strong>` : ""}</p>` : ""}
      ${one ? consistSection(t) : ""}
    </div>`;
  const far = legs.reduce((m, x) => m + tripMeters(x), 0), took = Date.parse(last.arrive_at) - Date.parse(r.depart_at);
  const day = histDay(r.service_date, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const sums = [took > 0 ? fmtSpan(took) : "", far ? histDist(far) : ""].filter(Boolean).join(" · ");
  const facts = `<div class="train-next hero-actions">
      <div class="next-place">${sums ? `<span>${esc(day)}</span><strong>${esc(sums)}</strong>` : `<strong>${esc(day)}</strong>`}</div>
      <button type="button" class="btn primary small" data-trip-edit="${esc(r.id)}">${T("Edit")}</button>
    </div>`;
  const arrived = histClock(Date.parse(last.arrive_at), histTz(last, "to")), late = lateText(histLate(legs));
  const status = arrived ? `<div class="train-status"><div class="train-report"><span class="ft-note">${esc(T("Arrived {time}", { time: arrived }))}</span>${late.text ? `<span class="pill ${late.cls}">${esc(late.text)}</span>` : ""}</div></div>` : "";
  const boards = legs.map((x, i) => {
    const board = rideBoard(x);
    if (one) return board && rrSection("stops", T("Your ride"), null, board);
    const wait = i ? Date.parse(x.depart_at) - Date.parse(legs[i - 1].arrive_at) : 0;
    return `<section class="rr-sec trip-train">${wait > 0 ? `<p class="stops-hint">${esc(T("{time} between trains", { time: fmtSpan(wait) }))}</p>` : ""}<h3 class="section-title">${x.number ? plate(x.number, histRr(x.agency).color, "xs") : ""} ${esc(x.route || histRr(x.agency).name)}</h3>${board}</section>`;
  });
  const notes = [...new Set(legs.map((x) => x.notes).filter(Boolean))];
  renderParts(el, `trip:${r.id}`, [hero, facts, status, ...boards,
    notes.length ? rrSection("trip-notes", T("Notes"), null, notes.map((n) => `<p class="trip-notes">${esc(n)}</p>`).join("")) : "",
    one ? onBoardFor(t) : "", one ? lineRides(r) : "",
    arrived ? `<p class="history-note">${T("Times are local to each station.")}${WEATHER ? ` ${WEATHER_CREDIT}` : ""}</p>` : ""]);
  el.scrollTop = top;
  const strip = el.querySelector(".consist-strip");
  if (strip && strip !== shown) {
    strip.scrollLeft = left;
    bindConsistIndicator(strip);
  }
}

function tripRowHome(r) {
  const a = AGENCIES[r.agency] || { short: r.agency, name: r.agency, color: "#888" };
  const d = new Date(`${r.service_date}T12:00:00Z`);
  const month = dateFormat({ month: "short", timeZone: "UTC" }).format(d), day = d.getUTCDate();
  const leg = [r.from_name, r.to_name].filter(Boolean).join(" → ");
  const past = r.status !== "planned";
  const took = Date.parse(r.arrive_at) - Date.parse(r.depart_at);
  const when = past ? [tripDate(r.service_date), took > 0 && took < 4 * 86400000 ? fmtSpan(took) : ""].filter(Boolean).join(" · ")
    : [tripTime(r.depart_at, r.from_key, r.agency), r.service_date.slice(0, 4) !== String(new Date().getFullYear()) ? r.service_date.slice(0, 4) : ""].filter(Boolean).join(" · ");
  return `<button type="button" class="home-row trip-row" data-trip="${esc(r.id)}">
      ${past ? plate(r.number || a.short, a.color, "xs") : `<span class="tr-date"><span>${esc(month)}</span><strong>${day}</strong></span>`}
      <span class="home-row-text"><span class="title">${[past ? "" : rrLink(r.agency, a.short), r.route ? esc(r.route) : past ? rrLink(r.agency, a.name) : "", past ? "" : esc(r.number || "")].filter(Boolean).join(" ")}</span>
        <span class="sub">${esc([leg, when].filter(Boolean).join(" · "))}</span></span>
      ${past ? "" : `<span class="tr-bell" title="${T("Tracked on the day")}">${BELL_ICON}</span>`}
    </button>`;
}

// Trips planned for today are tracked by themselves, to the stop they're
// planned to, once their train is out and reporting: each once (untracking
// one leaves it be).
function trackPlanned() {
  const list = account?.upcoming?.();
  if (!list?.length) return;
  const today = account.today();
  let done = store.get("tt-autotracked", []);
  for (const r of list) {
    if (r.service_date !== today) break;
    if (done.includes(r.id) || state.tracked.length >= MAX_TRACKED) continue;
    const t = tripTrain(r);
    if (!t || state.tracked.some((x) => x.id === t.id)) continue;
    const stop = stopOfTrip(t, r.to_key, r.to_name);
    done = [r.id, ...done].slice(0, 50);
    store.set("tt-autotracked", done);
    if (stop?.status === "past") continue;
    startTracking(t, stop?.key || null, { fromKey: stopOfTrip(t, r.from_key, r.from_name)?.key || null, riding: true });
    toast(T("Tracking {train}, your trip today.", { train: trainLabel({ agency: t.agency, number: t.number }) }));
  }
}

// ---------- Near you ----------
// The trains closest to the reader, on the home list: each opens its page,
// and its Track button asks where they're getting off. The position is asked
// for only when they press "Find trains near me" (and, once they've allowed
// it, on their next visits), kept in memory for the visit and never sent
// anywhere; it's checked again every couple of minutes while the list shows.
const NEAR_COUNT = 5;
const NEAR_MAX_M = 160934;            // 100 miles
const NEAR_REFRESH_MS = 2 * 60 * 1000;
const PIN_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="10" r="2.4" fill="currentColor"/></svg>';
const REFRESH_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4v4.5H15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
let nearFix = null;                   // { lat, lon, at }
let nearState = "idle";               // idle | locating | ok | denied | unavailable
let nearAsking = false;
function locateNear({ quiet = false } = {}) {
  if (!navigator.geolocation) {
    nearState = "unavailable";
    return renderNearby();
  }
  if (nearAsking) return;
  nearAsking = true;
  if (!quiet) {
    nearState = "locating";
    renderNearby();
  }
  navigator.geolocation.getCurrentPosition((pos) => {
    nearAsking = false;
    nearFix = { lat: pos.coords.latitude, lon: pos.coords.longitude, at: Date.now() };
    nearState = "ok";
    store.set("tt-near", true);
    wakeSources(); // railroads near the reader, though off screen
    renderNearby();
  }, (err) => {
    nearAsking = false;
    if (quiet && nearFix) return;     // keep the last place
    nearState = err.code === 1 ? "denied" : "unavailable";
    if (err.code === 1) store.set("tt-near", false);
    renderNearby();
  }, { enableHighAccuracy: false, maximumAge: 60000, timeout: 15000 });
}
// Allowed on an earlier visit: find them again without asking.
if (store.get("tt-near", false)) {
  navigator.permissions?.query({ name: "geolocation" }).then((p) => { if (p.state === "granted") locateNear(); }).catch(() => {});
}
function fmtDist(m) {
  if (state.units === "km") return m < 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 1000)} km`;
  const mi = m / 1609.344;
  return mi < 10 ? `${mi.toFixed(1)} mi` : `${Math.round(mi)} mi`;
}
// The nearest trains, nearest first, and whether each is coming toward the
// reader (its heading within 60° of the way to them).
function nearestTrains() {
  const out = [];
  for (const t of state.trains.values()) {
    if (!inLists(t)) continue;
    const p = state.display.get(t.id) || targetOf(t);
    if (!p) continue;
    const d = meters(nearFix, p);
    if (d > NEAR_MAX_M) continue;
    const b = t.bearing ?? state.est.get(t.id)?.bearing;
    const toward = b == null || d < 300 ? null : Math.abs(((compassBearing(p, nearFix) - b) % 360 + 540) % 360 - 180) < 60;
    out.push({ t, d, toward });
  }
  return out.sort((x, y) => x.d - y.d).slice(0, NEAR_COUNT);
}
// Near you, at the top of the home list (renderAgencies).
function renderNearby() {
  if (!state.query.trim()) renderAgencies();
}
function nearbyHtml() {
  if (nearState === "ok" && Date.now() - nearFix.at > NEAR_REFRESH_MS && !document.hidden) locateNear({ quiet: true });
  const head = `<div class="group-title near-title"><span>${T("Near you")}</span>${nearState === "ok"
    ? `<button type="button" class="near-refresh" data-near-locate aria-label="${T("Update my location")}" title="${T("Update my location")}">${REFRESH_ICON}</button>` : ""}</div>`;
  if (nearState !== "ok") {
    const sub = {
      locating: T("Finding you…"),
      denied: T("Location is off for Trainsheet. Allow it in your browser's settings to see trains near you."),
      unavailable: T("Your location isn't available right now."),
    }[nearState] || T("The closest trains, ready to track. Your location stays on this device.");
    return head + `<div class="near-row"><button type="button" class="result near-btn" data-near-locate${nearState === "locating" ? " disabled" : ""}>
      <span class="near-pin">${PIN_ICON}</span>
      <span><span class="title">${T("Find trains near me")}</span><br><span class="sub">${esc(sub)}</span></span>
    </button></div>`;
  }
  const list = nearestTrains();
  if (!list.length) return head + `<div class="near-row"><p class="near-note">${esc(T("No trains within {d} right now.", { d: fmtDist(NEAR_MAX_M) }))}</p></div>`;
  return head + list.map(({ t, d, toward }) => {
    const a = AGENCIES[t.agency], tracked = state.tracked.some((r) => r.id === t.id);
    const next = t.stops?.find((s) => s.status === "next")?.name || t.nextStop;
    const away = fmtDist(d) + (toward === true ? ` · ${T("coming your way")}` : toward === false ? ` · ${T("heading away")}` : "");
    // Its status names the stop already ("At Hoboken"): not twice.
    const status = trainStatus(t).text;
    const where = next && !(status && status.includes(next)) ? T("next {place}", { place: next })
      : !next && t.destination ? T("to {place}", { place: t.destination }) : "";
    // One line each, the plate in a column of its own, as in the home's other
    // lists; its status first on its line, so a long stop name is what's cut.
    return `<div class="near-row">
      <button type="button" class="result near-train" data-select="${esc(t.id)}">
        <span class="near-plate">${plate(t.number || a.short, a.color, "xs")}</span>
        <span class="near-text"><span class="title">${esc(trainTitle(t))}</span><span class="sub">${dots(rrLink(t.agency), esc(away))}</span>${where || status
          ? `<span class="sub">${statusSpan(t, "status")}${where && status ? " · " : ""}${esc(where)}</span>` : ""}</span>
      </button>
      ${tracked ? `<span class="near-tracking">${BELL_ICON}${T("Tracking")}</span>`
        : `<button type="button" class="btn primary small track-btn" data-near-track="${esc(t.id)}">${BELL_ICON}${T("Track")}</button>`}
    </div>`;
  }).join("");
}

// The open licenses some plug-in railroads publish under, which ask for
// attribution: named, and linked, beside their credit.
const LICENSES = {
  "CC BY 4.0": "https://creativecommons.org/licenses/by/4.0/",
  "CC BY 3.0 AU": "https://creativecommons.org/licenses/by/3.0/au/",
  "CC BY 2.5 AR": "https://creativecommons.org/licenses/by/2.5/ar/",
  "CC BY 1.0": "https://creativecommons.org/licenses/by/1.0/",
  "CC0": "https://creativecommons.org/publicdomain/zero/1.0/",
  "ODbL": "https://opendatacommons.org/licenses/odbl/1-0/",
  "NLOD": "https://data.norge.no/nlod/en/2.0",
};
// A license as given ("CC BY 4.0", or "CC BY 4.0 (timetable)"), linked to its text.
const licenseHtml = (license) => {
  const k = Object.keys(LICENSES).find((k) => license === k || license.startsWith(`${k} `));
  return k ? `<a href="${LICENSES[k]}" target="_blank" rel="noopener">${esc(license)}</a>` : esc(license);
};
const creditHtml = ({ label, href, license }) => `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(label)}</a>` +
  (license ? ` (${licenseHtml(license)})` : "");
function renderCredits() {
  const seen = new Map();
  // A view-scoped source is credited once its data has been shown.
  for (const s of SOURCES) {
    const avail = sourceAvailability(s), credit = creditOf(s, avail.timetable);
    if (avail.ok && (!viewScoped(s) || state.sourceStatus[s.id]?.at)) seen.set(credit.label, credit);
  }
  // A railroad abroad, once its region's stations and timetables are in,
  // though its feed may be off or down.
  for (const id of regionAgencies) {
    const a = AGENCIES[id];
    if (a?.credit && !seen.has(a.credit.label)) seen.set(a.credit.label, { ...a.credit, license: a.license });
  }
  setPane($("credits"), T("Data:") + " " + [...seen.values()].map(creditHtml).join(", ") +
    `. ${T("Map")} © <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>, <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>.`);
}

// A train's status, said the same way everywhere (lists, its page, the
// map's card): how late it is, by lateText(); without a delay, what its
// railroad says if that isn't about lateness ("Held at New Haven", in
// orange; "At Yonkers"), else nothing.
function trainStatus(t) {
  if (t.cancelled) return { text: T("Cancelled"), cls: "warn" };
  if (t.delayMin != null && !Number.isNaN(t.delayMin)) return lateText(t.delayMin);
  if (!t.statusText || /^On time$|late$/.test(t.statusText)) return { text: "", cls: "neutral" };
  return { text: statusLabel(t.statusText), cls: /^Held /.test(t.statusText) ? "warn" : "neutral" };
}
// As a span: "status" in lists, "pill" on a train's page, "status-t" on
// the map's card. A delay Trainsheet worked out from GPS is underlined.
function statusSpan(t, kind) {
  const st = trainStatus(t);
  if (!st.text) return "";
  const inferred = Boolean(t.inferred) && t.delayMin != null;
  return `<span class="${kind} ${st.cls}${inferred ? " inferred" : ""}"${inferred ? ` title="${INFERRED_TITLE}"` : ""}>${esc(st.text)}</span>`;
}

// The countdown and tracking controls share the railroad header. Keep the
// changing facts separate from the drawing so a refresh doesn't move it.
function trainFacts(t) {
  const next = t.stops?.find((s) => s.status === "next") || t.stops?.find((s) => s.status === "future");
  const nextName = next?.name || t.nextStop;
  const at = next && Date.parse(next.time);
  const eta = at && !t.cancelled ? fmtIn(at) : "";
  const label = next?.here || eta === T("now") ? T("Now") : eta ? T("Next in {time}", { time: eta }) : T("Next stop");
  const arrival = at && state.rrCollapsed.has("stops") ? fmtTime(next.time, next.tz) : "";
  const summary = `<div class="train-next hero-actions">
    ${nextName ? `<div class="next-place"><span>${esc(label)}${arrival ? " · " + esc(arrival) : ""}</span><strong>${esc(nextName)}</strong></div>` : ""}
    ${trackButton(t)}
  </div>`;
  let speed = "";
  if (t.speedMph != null && !t.estimated) {
    const km = unitsOf(t.agency) === "km", v = Math.round(km ? t.speedMph * KM_PER_MI : t.speedMph);
    speed = `<span class="ft-speed"><svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-label="${T("Speed")}"><path d="M2.8 15a8 8 0 1 1 14.4 0M10 11l4-5"/></svg>${v} ${km ? "km/h" : T("mph")}</span>`;
  }
  const note = t.estimated ? `${T("No GPS")} · ${fmtAgo(t.updated)}` : `${T("GPS")} · ${fmtAgo(t.updated)}`;
  const seen = t.reported ? T("Last reported at {station}, {time}", { station: t.reported.station, time: fmtTime(new Date(t.reported.at).toISOString(), AGENCIES[t.agency]?.tz) }) : "";
  return [summary, `<div class="train-status">
    <div class="train-report">${speed}<span class="ft-note">${t.estimated ? "" : SIGNAL_ICON}${esc(note)}</span>${statusSpan(t, "pill")}</div>
    ${seen ? `<div class="last-report">${esc(seen)}</div>` : ""}</div>`];
}

function trainTitle(t) {
  const a = AGENCIES[t.agency];
  return t.route ? `${t.route}` : a.name;
}

// What was opened lately, newest first: chips under the search box that
// open it again. Trains no longer running drop out of view.
const MAX_RECENTS = 8;
function remember(item) {
  if (goingBack) return;
  state.recents = [item, ...state.recents.filter((r) => !(r.kind === item.kind && r.id === item.id))].slice(0, MAX_RECENTS * 2);
  store.set("tt-recents", state.recents);
}

function renderRecents() {
  const el = $("recents");
  const shown = state.recents.filter((r) => AGENCIES[r.agency] && (r.kind !== "train" ? true : state.trains.has(r.id))
    && (r.kind !== "station" || state.stations.has(r.id))).slice(0, MAX_RECENTS);
  // A country's page, or every railroad's, is a page of its own: no chips
  // over it (they sat between the search field and its Back).
  el.hidden = !shown.length || Boolean(openCountry);
  if (el.hidden) return;
  setPane(el, `<div class="recents-head"><span class="group-title">${T("Recent")}</span><button type="button" class="link-btn" data-recents-clear>${T("Clear")}</button></div>
    <div class="recents-row">${shown.map((r) => {
      const a = AGENCIES[r.agency];
      // A railroad: its logo in its color, set in the name's line, or a square.
      const logo = !["train", "station", "line"].includes(r.kind) && hasMark(r.agency) ? railroadMark(r.agency, a.color) : "";
      const icon = r.kind === "train" ? plate(r.number || a.short, a.color, "xs")
        : r.kind === "station" ? `<span class="rc-station" style="--c:${a.color}"></span>`
        : r.kind === "line" ? lineMark(r.agency, r.name)
        : logo ? "" : `<span class="rc-rr" style="--c:${a.color}"></span>`;
      return `<button type="button" class="recent" data-recent-kind="${r.kind}" data-recent-id="${esc(r.id)}">${icon}<span>${logo}${esc(r.name)}</span></button>`;
    }).join("")}</div>`);
}

// Search's filters: a type (intercity, or commuter and regional), a
// country, a network (a railroad's region: New York, Toronto, Madrid...),
// and a railroad. Each one's choices are those the others leave.
const FILTER_KINDS = { intercity: "Intercity", commuter: "Commuter & regional" };
const filtersOn = () => Object.values(state.filters).some(Boolean);
function agencyFiltered(id, skip = null) {
  const f = state.filters, a = AGENCIES[id];
  return Boolean(a) && (skip === "kind" || !f.kind || a.kind === f.kind) && (skip === "country" || !f.country || a.country === f.country)
    && (skip === "region" || !f.region || regionOf(a) === f.region) && (skip === "agency" || !f.agency || id === f.agency);
}
function filterChoices(key) {
  const ids = Object.keys(AGENCIES).filter((id) => agencyFiltered(id, key));
  const pairs = key === "kind" ? Object.entries(FILTER_KINDS).filter(([k]) => ids.some((id) => AGENCIES[id].kind === k)).map(([k, label]) => [k, T(label)])
    : key === "country" ? [...new Set(ids.map((id) => AGENCIES[id].country))].map((c) => [c, countryName(c)])
    : key === "region" ? [...new Set(ids.map((id) => regionOf(AGENCIES[id])).filter(Boolean))].map((r) => [r, r])
    : ids.map((id) => [id, AGENCIES[id].name]);
  return key === "kind" ? pairs : pairs.sort((x, y) => byName(x[1], y[1]));
}
const FILTERS = [["kind", "Type"], ["country", "Country"], ["region", "Network"], ["agency", "Railroad"]];
function renderFilters() {
  const el = $("filters");
  if (!el) return;
  // A choice the others no longer leave is let go.
  for (const [key] of FILTERS) if (state.filters[key] && !filterChoices(key).some(([v]) => v === state.filters[key])) state.filters[key] = "";
  el.closest(".search-area")?.classList.toggle("active", Boolean(state.query.trim()) || filtersOn());
  setPane(el, FILTERS.map(([key, label]) => {
    const v = state.filters[key], choices = filterChoices(key);
    const shown = v ? choices.find(([k]) => k === v)?.[1] : T(label);
    return `<label class="filter${v ? " on" : ""}"><span>${esc(shown)}</span><svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M7 9.5 12 14.5 17 9.5Z"/></svg>
      <select data-filter="${key}" aria-label="${esc(T(label))}"><option value="">${esc(T(key === "kind" ? "Any type" : key === "country" ? "Any country" : key === "region" ? "Any network" : "Any railroad"))}</option>${choices.map(([k, name]) =>
        `<option value="${esc(k)}"${k === v ? " selected" : ""}>${esc(name)}</option>`).join("")}</select></label>`;
  }).join("") + (filtersOn() ? `<button type="button" class="link-btn filter-clear" data-filters-clear>${T("Clear")}</button>` : ""));
}

// Browse: a train's add button, or its tick once it's in My trips (where
// accounts are on; signed out, it asks to sign in).
const addBtn = (added, attrs, name) => !accountsOn() ? ""
  : added ? `<span class="add-btn added" role="img" title="${esc(T("In My trips"))}" aria-label="${esc(T("In My trips"))}">${TICK_ICON}</span>`
  : `<button type="button" class="add-btn" ${attrs} title="${esc(T("Add to My trips"))}" aria-label="${esc(T("Add {train} to My trips", { train: name }))}">${PLUS_ICON}</button>`;
const hasTrip = (agency, number, day) => Boolean(account?.has?.(agency, number, day));

// Browse, from one station to another: "penn to philadelphia", "Boston →
// New York": the trains between them on the day picked (today, tomorrow or
// any date), from the railroads' timetables, each added in one tap.
function routeQuery(text) {
  const parts = text.split(/\s*(?:→|->|⇒|>)\s*|\s+(?:to|à|vers)\s+/i).map((x) => x.trim()).filter(Boolean);
  if (parts.length !== 2 || parts.some((x) => x.length < 3)) return null;
  const [from] = searchStations(parts[0], 1), [to] = searchStations(parts[1], 1);
  return from && to && from.id !== to.id ? { from, to } : null;
}
const routeTrains = new Map(); // "from|to|day" -> { trains, exact }, or "loading"
let routeShown = null;          // { day, trains } as Browse lists them
function routeHtml({ from, to }) {
  const day = state.routeDay || localDay(), t0 = localDay(), t1 = addDaysIso(t0, 1);
  const key = `${from.id}|${to.id}|${day}`;
  if (!routeTrains.has(key)) {
    routeTrains.set(key, "loading");
    findTrains(from.id, to.id, day).catch(() => ({ trains: [], exact: true }))
      .then((r) => { routeTrains.set(key, r); scheduleResults(); });
  }
  const got = routeTrains.get(key);
  const other = day !== t0 && day !== t1;
  const chip = (d, label) => `<button type="button" class="filter${day === d ? " on" : ""}" data-route-day="${d}" aria-pressed="${day === d}">${label}</button>`;
  const head = `<div class="group-title route-title">${esc(from.name)} → ${esc(to.name)}</div>
    <div class="route-days">${chip(t0, T("Today"))}${chip(t1, T("Tomorrow"))}<label class="filter${other ? " on" : ""}"><span>${esc(other ? tripDate(day) : T("Pick a date"))}</span><input type="date" data-route-date value="${esc(day)}" aria-label="${esc(T("Another day"))}"></label></div>`;
  if (got === "loading") return head + skeletonRows(3);
  // Today's from a quarter of an hour ago on.
  const trains = got.trains.filter((r) => day !== t0 || Date.parse(r.departAt) > Date.now() - 15 * 60000);
  routeShown = { day, trains };
  if (!trains.length) return head + `<p class="empty">${T("No trains between these stations that day.")}</p>`;
  return head + trains.slice(0, 40).map((r, i) => {
    const a = AGENCIES[r.agency] || { color: "#888", short: r.agency };
    const live = day === t0 && r.number ? [...state.trains.values()].find((t) => t.agency === r.agency && String(t.number) === String(r.number)) : null;
    const name = [a.short, r.number].filter(Boolean).join(" ");
    return `<div class="result-row">
      <button type="button" class="result" ${live ? `data-select="${esc(live.id)}"` : `data-route-pick="${i}"`}>
        ${resultPlate(r.number || a.short, a.color)}
        <span><span class="title">${esc(fmtTime(r.departAt, r.fromTz))} – ${esc(fmtTime(r.arriveAt, r.toTz))}</span><br><span class="sub">${dots(esc(r.route), rrLink(r.agency, a.short), esc(fmtSpan(Date.parse(r.arriveAt) - Date.parse(r.departAt))))}</span></span>
        ${live ? statusSpan(live, "status") : "<span></span>"}
      </button>${addBtn(hasTrip(r.agency, r.number, day), `data-add-route="${i}"`, name)}</div>`;
  }).join("") + (got.exact ? "" : `<p class="results-more">${T("Trains on that weekday, as the timetable runs now.")}</p>`);
}
let laterShown = new Map(); // a train later today's key -> the train, as Browse lists them

// Search folds names (accents dropped, lower case) to match them, and folding
// is the slow part: done afresh for every timetable run on every keystroke,
// it's hundreds of thousands of names, a second or more a letter on a phone.
// The same names (stops, lines, railroads, stations) come up again and
// again, so each is folded once and kept.
const foldedNames = new Map();
function foldOnce(s) {
  s = s == null ? "" : String(s);
  let f = foldedNames.get(s);
  if (f === undefined) foldedNames.set(s, (f = fold(s)));
  return f;
}
// Whether every term is in one of the names. Terms have no spaces, so this
// is the same as looking in the names joined by spaces. A train number is
// only lower-cased: folding it changes nothing and there are a great many.
const termsIn = (terms, number, names) => {
  const n = number == null ? "" : String(number).toLowerCase();
  return terms.every((w) => n.includes(w) || names.some((x) => foldOnce(x).includes(w)));
};
// A railroad's own names, folded; and the terms they don't already match,
// left for each of its trains to (none: every one of its trains matches).
const railroadHay = (a) => foldOnce(`${a.name} ${a.short} ${a.region}`);
const termsLeft = (terms, a) => { const hay = railroadHay(a); return terms.filter((w) => !hay.includes(w)); };
// A station's names, folded, kept with the station (a region's arriving
// replaces the map of stations but not the stations already in it).
const stationHays = new WeakMap();
function stationHay(st) {
  let h = stationHays.get(st);
  if (h === undefined) {
    h = [st.name, st.place, ...st.members.flatMap((m) => [m.name, ...(m.lines || []), AGENCIES[m.agency]?.short])].map(foldOnce).join(" ");
    stationHays.set(st, h);
  }
  return h;
}
// The results drawn again once, at the next frame, however many keystrokes,
// timetables and regions have come in since: each would otherwise search
// everything again in turn while the rider is typing.
let resultsFrame = 0;
function scheduleResults() {
  if (resultsFrame) return;
  resultsFrame = requestAnimationFrame(() => {
    resultsFrame = 0;
    renderResults();
  });
}

function renderResults() {
  if (resultsFrame) {
    cancelAnimationFrame(resultsFrame);
    resultsFrame = 0;
  }
  // Matched with accents dropped, in any script: "hameenlinna" finds Hämeenlinna.
  const q = fold(state.query.trim());
  const el = $("results");
  // Search is Browse's: the other pages show their own.
  if (state.tab !== "browse") {
    el.hidden = true;
    $("agencies").hidden = false;
    return;
  }
  renderFilters();
  if (!q && !filtersOn()) {
    el.hidden = true;
    $("agencies").hidden = false;
    renderRecents();
    return;
  }
  el.hidden = false;
  $("agencies").hidden = true;
  $("recents").hidden = true;
  const terms = q.split(/\s+/);
  const matches = [];
  for (const t of state.trains.values()) {
    if (!inLists(t) || !agencyFiltered(t.agency)) continue;
    const a = AGENCIES[t.agency];
    const left = termsLeft(terms, a);
    if (left.length && !termsIn(left, t.number, [t.route, t.origin, t.destination, t.nextStop])) continue;
    const exact = Boolean(t.number) && terms.includes(String(t.number).toLowerCase());
    matches.push({ t, score: (exact ? 0 : 1) + (a.kind === "intercity" ? 0 : 0.5) });
  }
  matches.sort((x, y) => x.score - y.score || String(x.t.number).localeCompare(String(y.t.number), undefined, { numeric: true }));
  const stationHits = [];
  for (const st of state.stations.values()) {
    if (!st.agencies.some((id) => agencyShown(id) && agencyFiltered(id))) continue;
    const hay = stationHay(st);
    if (!terms.every((w) => hay.includes(w))) continue;
    // A station's own names come before matches in its lines or operators.
    // Check aliases too (e.g. Penn Station and New York Penn).
    const direct = q && [st.name, ...st.members.map((m) => m.name)].some((name) => {
      const folded = foldOnce(name);
      return terms.every((w) => folded.includes(w));
    });
    const rank = !direct ? 2 : foldOnce(st.name) === q ? 0 : 1;
    stationHits.push({ st, rank });
  }
  stationHits.sort((a, b) => a.rank - b.rank || b.st.major - a.st.major || b.st.members.length - a.st.members.length || a.st.name.localeCompare(b.st.name));
  const stationHtml = stationHits.slice(0, 6).map(({ st }) => `<button class="result" data-station="${esc(st.id)}">
      <span class="station-icon" style="--c:${AGENCIES[st.agencies[0]].color}"></span>
      <span><span class="title">${esc(st.name)}</span><br><span class="sub">${dots(esc(st.place), st.agencies.map((id) => rrLink(id)).join(", "))}</span></span>
      <span></span>
    </button>`).join("");
  const stationBlock = stationHtml ? `<div class="group-title">${T("Stations")}</div>${stationHtml}` : "";

  // Railroads and lines, opening their pages.
  const has = (hay) => terms.every((w) => hay.includes(w));
  const railroads = Object.entries(AGENCIES).filter(([id, a]) => agencyFiltered(id) && has(railroadHay(a)))
    .sort((x, y) => (q ? 0 : byName(x[1].name, y[1].name)));
  const railroadBlock = railroads.length ? `<div class="group-title">${T("Railroads")}</div>` + railroads.slice(0, q ? 4 : 8).map(([id, a]) => {
    const n = [...state.trains.values()].filter((t) => t.agency === id).length;
    return `<button class="result" data-railroad="${id}">
      <span class="rr-icon" style="--c:${a.color}"></span>
      <span><span class="title">${esc(a.name)}</span><br><span class="sub">${esc(T(a.region))}</span></span>
      <span class="count">${T("{n} running", { n })} ›</span>
    </button>`;
  }).join("") : "";
  const lines = allLines().filter((l) => agencyFiltered(l.agency) && termsIn(terms, null, [l.name, AGENCIES[l.agency].name, AGENCIES[l.agency].short]))
    .sort((x, y) => Number(!foldOnce(x.name).startsWith(q)) - Number(!foldOnce(y.name).startsWith(q)) || y.running - x.running);
  const lineBlock = lines.length ? `<div class="group-title">${T("Lines")}</div>` + lines.slice(0, 6).map((l) => {
    const a = AGENCIES[l.agency];
    return `<button class="result" data-open-line="${esc(l.name)}" data-line-railroad="${l.agency}">
      <span class="line-icon">${lineMark(l.agency, l.name)}</span>
      <span><span class="title">${esc(l.name)}</span><br><span class="sub">${rrLink(l.agency)}</span></span>
      <span class="count">${T("{n} running", { n: l.running })} ›</span>
    </button>`;
  }).join("") : "";
  // Cars, by number: the trains running with one now, where railroads list
  // their cars (the LIRR's, Metro-North's, the MBTA's, SEPTA's...).
  const carHits = [];
  if (/^[a-z0-9]{2,6}$/.test(q)) {
    for (const t of state.trains.values()) {
      if (!inLists(t) || !agencyFiltered(t.agency)) continue;
      const nums = (t.cars?.numbers || []).map((n) => String(n ?? "").toLowerCase());
      const i = nums.indexOf(q);
      if (i >= 0) carHits.push({ t, i, of: nums.length });
    }
  }
  const carBlock = carHits.length ? `<div class="group-title">${T("Cars")}</div>` + carHits.slice(0, 6).map(({ t, i, of }) => {
    const a = AGENCIES[t.agency], model = consistOf(t)?.cars[i]?.type?.name;
    const where = t.cars.complete && of > 1 ? T("car {n} of {of} from the front", { n: i + 1, of }) : "";
    return `<button class="result" data-car-train="${esc(t.id)}" data-car-i="${t.cars.complete ? i : ""}">
      ${resultPlate(t.number || a.short, a.color)}
      <span><span class="title">${esc([T("Car {n}", { n: t.cars.numbers[i] }), model].filter(Boolean).join(" · "))}</span><br><span class="sub">${esc([t.destination ? T("to {place}", { place: t.destination }) : trainTitle(t), where].filter(Boolean).join(" · "))}</span></span>
      <span></span>
    </button>`;
  }).join("") : "";
  const route = routeQuery(state.query.trim());
  const routeBlock = route ? routeHtml(route) : "";
  const later = q.length >= 2 ? laterToday(terms, q) : [];
  const future = q.length >= 2 ? futureTrains(terms, q) : [];
  const today = later.slice(0, 12), ahead = future.slice(0, 12);
  laterShown = new Map([...today, ...ahead].map((u) => [upcomingKey(u), u]));
  const scheduledGroup = (rows, title, more, message) => (rows.length ? `<div class="group-title">${T(title)}</div>` + upcomingHtml(rows) : "") +
    (more > 0 ? `<p class="results-more">${esc(T(message, { n: more }))}</p>` : "");
  const exactScheduled = [...today, ...ahead].filter((u) => u.exact);
  const laterBlock = scheduledGroup(today.filter((u) => !u.exact), "Later today", later.length - today.length, "{n} more later today");
  const futureBlock = scheduledGroup(ahead.filter((u) => !u.exact), "Coming up", future.length - ahead.length, "{n} more in the coming days");
  const places = stationHits[0]?.rank < 2 ? stationBlock + lineBlock + railroadBlock : railroadBlock + lineBlock + stationBlock;
  const trainRow = ({ t }) => {
    const a = AGENCIES[t.agency];
    const sub = [t.destination && T("to {place}", { place: t.destination }), t.nextStop && !t.destination && T("next {place}", { place: t.nextStop })]
      .filter(Boolean).join(" · ") || T(a.region);
    return `<div class="result-row"><button class="result" data-select="${esc(t.id)}">
      ${resultPlate(t.number || a.short, a.color)}
      <span><span class="title">${esc(trainTitle(t))}</span><br><span class="sub">${dots(rrLink(t.agency), esc(sub))}</span></span>
      ${statusSpan(t, "status")}
    </button>${t.number ? addBtn(hasTrip(t.agency, t.number, localDay()), `data-add-train="${esc(t.id)}"`, `${a.short} ${t.number}`) : ""}</div>`;
  };
  // Only promote exact numbers. A broad search shouldn't push stations
  // beneath dozens of partial matches. Keep route searches together.
  const visible = matches.slice(0, 60);
  const exact = visible.filter((m) => m.score < 1);
  const others = visible.slice(exact.length);
  const group = (rows, title) => rows.length ? (title ? `<div class="group-title">${T(title)}</div>` : "") + rows.map(trainRow).join("") : "";
  const first = routeBlock + group(exact, "Trains") + scheduledGroup(exactScheduled, "Scheduled departures") + carBlock + places;
  const html = first + group(others, exact.length || exactScheduled.length ? "More trains" : first ? "Trains" : "") + laterBlock + futureBlock;
  setPane(el, html || `<div class="empty">${esc(q ? T("Nothing matches “{q}”.", { q: state.query.trim() }) : T("No trains running match these filters."))}</div>`);
}

// ---------- Later today: trains that haven't left yet ----------
// Every railroad's timetable for the next two weeks (data/schedules/, from
// scripts/build_schedules.py) and an index of its runs (data/departures.json,
// {railroad: {start, tz, unnumbered, stops: {id: name}, runs: [[number or run
// key, line, first stop, last stop, departure, days], ...]}}). Search lists
// the matching trains still to leave today (each railroad's own today), and
// a tap shows one's stops and times.
let departuresData = {}, departuresDataAsked = false; // and the regions' (addRegion)
let departuresLoaded = null; // settles once data/departures.json is in (or failed)
function departures() {
  if (!departuresDataAsked) {
    departuresDataAsked = true;
    departuresLoaded = fetch("data/departures.json?v=dev").then((r) => r.json()).then((d) => {
      departuresData = { ...decodeDepartures(d), ...departuresData };
      if (state.query) scheduleResults();
    }).catch((err) => console.warn("departures", err));
  }
  return departuresData;
}

// ---------- Planning a trip: the trains between two stations ----------
// From the timetables (data/schedules/, two weeks of each railroad's runs):
// the trains that call at one station and then the other on a day, for
// the trip form (js/account.js). A day past the timetable's two weeks is
// read as the same weekday in its second week: the timetable as it stands.
const schedulePromises = new Map(); // railroad -> Promise<timetable or null>
function loadSchedule(id) {
  if (!schedulePromises.has(id)) {
    departures();
    schedulePromises.set(id, Promise.all([departuresLoaded, needData(id)]).catch(() => {})
      .then(() => fetch(`data/${departures()[id]?.file || `schedules/${id}.json`}?v=dev`))
      .then((r) => (r.ok ? r.json() : null)).catch(() => null));
  }
  return schedulePromises.get(id);
}
// A day's runs in a railroad's timetable (runs(number), and every run with
// its number, all()): within the two weeks the file covers, from each run's
// days; after them, from the railroad's own calendar (tt.ahead, as far ahead
// as it publishes: a year for Amtrak), so a timetable change (a train that
// starts running in a month) is known; past that, or for a file without
// one, the same weekday's in the second week (exact: false).
function timetableDay(tt, day) {
  const [y, m, d] = tt.start.split("-").map(Number), [Y, M, D] = day.split("-").map(Number);
  const diff = Math.round((Date.UTC(Y, M - 1, D) - Date.UTC(y, m - 1, d)) / 86400000);
  const base = serviceStart(Date.UTC(Y, M - 1, D), tt.tz);
  const ahead = tt.ahead;
  let runs, exact = true, numbers = () => Object.keys(tt.trips || {});
  if (diff >= 0 && diff <= 13) {
    runs = (n) => (tt.trips[n] || []).filter(([days]) => days & (1 << diff));
  } else if (ahead && diff > 13 && day <= ahead.until) {
    const wd = (new Date(Date.UTC(Y, M - 1, D)).getUTCDay() + 6) % 7; // Monday first, as the calendar has it
    const on = new Set();
    ahead.services.forEach(([from, to, days, added, dropped], i) => {
      if (!dropped?.includes(day) && (added?.includes(day) || (from && day >= from && day <= to && (days >> wd) & 1))) on.add(i);
    });
    runs = (n) => (ahead.trips[n] || []).filter(([svcs]) => svcs.some((i) => on.has(i)))
      .map(([, run]) => (typeof run === "number" ? tt.trips[n][run] : [0, run[0], run[1]]));
    numbers = () => Object.keys(ahead.trips);
  } else {
    const idx = 7 + ((diff % 7) + 7) % 7;
    exact = false;
    runs = (n) => (tt.trips[n] || []).filter(([days]) => days & (1 << idx));
  }
  return { exact, base, runs, all: () => numbers().flatMap((n) => runs(n).map(([, line, stops]) => [n, line, stops])) };
}
const memberOf = (st, agency) => st?.members.filter((m) => m.agency === agency) || [];
async function findTrains(fromId, toId, day) {
  const from = state.stations.get(fromId), to = state.stations.get(toId);
  if (!from || !to || from === to) return { trains: [], exact: true };
  const shared = from.agencies.filter((a) => to.agencies.includes(a));
  const out = [];
  let exact = true;
  await Promise.all(shared.map(async (agency) => {
    const tt = await loadSchedule(agency);
    if (!tt?.trips) return;
    const a = memberOf(from, agency), b = memberOf(to, agency);
    const day_ = timetableDay(tt, day);
    if (!day_.exact) exact = false;
    // That day's runs that reach the first station before midnight, and the
    // day before's that reach it after (an overnight train).
    for (const [dd, before] of [[day_, 0], [timetableDay(tt, addDaysIso(day, -1)), 1]]) {
      for (const [key, line, stops] of dd.all()) {
        {
          const i = stops.findIndex(([sid]) => a.some((m) => m.id === sid));
          const j = i < 0 ? -1 : stops.findIndex(([sid], k) => k > i && b.some((m) => m.id === sid));
          if (j < 0) continue;
          const dep = stops[i][2] ?? stops[i][1], arr = stops[j][1] ?? stops[j][2];
          if (before ? dep < 1440 : dep >= 1440) continue;
          const base = dd.base;
          const ma = a.find((m) => m.id === stops[i][0]), mb = b.find((m) => m.id === stops[j][0]);
          out.push({
            agency, number: tt.unnumbered ? null : key, route: line || null,
            fromKey: ma.key, fromName: ma.name, toKey: mb.key, toName: mb.name,
            departAt: new Date(base + dep * 60000).toISOString(), arriveAt: new Date(base + arr * 60000).toISOString(),
            fromTz: ma.tz || from.tz || tt.tz, toTz: mb.tz || to.tz || tt.tz,
          });
        }
      }
    }
  }));
  const seen = new Set();
  return {
    exact,
    trains: out.sort((x, y) => x.departAt.localeCompare(y.departAt))
      .filter((r) => { const k = `${r.agency}|${r.number}|${r.departAt}`; return !seen.has(k) && seen.add(k); }),
  };
}
// One train's runs on a day, for the trip form's train number: [{ route,
// stops: [{ key, name, at, tz }] }].
async function trainRuns(agency, number, day) {
  const tt = number && (await loadSchedule(agency));
  if (!tt?.trips) return [];
  const d = timetableDay(tt, day);
  return d.runs(number).map(([, line, stops]) => ({
    route: line || null,
    stops: stops.map(([sid, arr, dep], i) => {
      const st = stationFor(agency, sid), m = st?.members.find((x) => x.agency === agency && x.id === sid);
      const min = i === stops.length - 1 ? arr ?? dep : dep ?? arr;
      return { key: m?.key || null, name: m?.name || tt.stops[sid]?.[0] || sid, at: new Date(d.base + min * 60000).toISOString(), tz: m?.tz || st?.tz || tt.tz };
    }),
  }));
}
// Stations by name or town, busiest first, for the trip form.
function searchStations(q, limit = 6) {
  const terms = fold(q.trim()).split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const hits = [];
  for (const st of state.stations.values()) {
    const name = foldOnce(st.name), hay = `${name} ${foldOnce(st.place)} ${st.members.map((m) => foldOnce(m.name)).join(" ")}`;
    if (!terms.every((w) => hay.includes(w))) continue;
    const trips = st.members.reduce((n, m) => n + (m.trips || 0), 0);
    hits.push({ st, score: (name.startsWith(terms[0]) ? 0 : 1) - Math.min(0.9, trips / 2000) - (st.major ? 0.3 : 0) });
  }
  return hits.sort((a, b) => a.score - b.score).slice(0, limit).map(({ st }) => stationChoice(st));
}
const stationChoice = (st) => ({ id: st.id, name: st.name, sub: [st.place !== st.name ? st.place : "", st.agencies.map((a) => AGENCIES[a]?.short).filter(Boolean).join(", ")].filter(Boolean).join(" · ") });
// The file keeps each railroad's runs as columns, with the line names and
// stop ids listed once and each departure as minutes after the run before
// (scripts/build_schedules.py); here they become a row per run again:
// [train number, line, first stop, last stop, departure, days].
function decodeDepartures(d) {
  for (const a of Object.values(d)) {
    const { lines, ids, runs: c } = a;
    let dep = 0;
    a.runs = c.key.map((key, i) => [key, lines[c.line[i]], ids[c.from[i]], ids[c.to[i]], (dep += c.dep[i]), c.days[i]]);
    delete a.lines;
    delete a.ids;
  }
  return d;
}
// A zone's date now, as that date's UTC midnight.
function zoneDay(tz, ms = Date.now()) {
  const p = Object.fromEntries(dateFormat({ timeZone: tz, year: "numeric", month: "numeric", day: "numeric" }, "en-US")
    .formatToParts(ms).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, p.month - 1, +p.day);
}
// The moment a service day starts in a zone (day: its date's UTC midnight).
const serviceStart = (day, tz) => day - zoneOffset(day + 12 * 3600000, tz) * 60000;

function laterToday(terms, q) {
  const all = departures(), now = Date.now(), out = [];
  const running = new Set([...state.trains.values()].filter((t) => t.number).map((t) => `${t.agency}|${t.number}`));
  for (const [id, d] of Object.entries(all)) {
    const a = AGENCIES[id];
    if (!a || !agencyShown(id) || !agencyFiltered(id) || !d.runs) continue;
    const left = termsLeft(terms, a);
    const [y, m, day] = d.start.split("-").map(Number), today = zoneDay(d.tz);
    const first = Math.round((today - Date.UTC(y, m - 1, day)) / 86400000);
    // Today's service day, and yesterday's trains still to leave after midnight.
    for (const idx of [first, first - 1]) {
      if (idx < 0 || idx > 13) continue;
      const start = serviceStart(today - (first - idx) * 86400000, d.tz);
      for (const [key, line, from, to, dep, days] of d.runs) {
        if (!(days & (1 << idx)) || (idx < first && dep < 1440)) continue;
        const at = start + dep * 60000;
        const number = d.unnumbered ? null : key;
        if (at <= now || (number && running.has(`${id}|${number}`))) continue;
        const origin = d.stops[from] || "", dest = d.stops[to] || "";
        if (left.length && !termsIn(left, number, [line, origin, dest])) continue;
        const exact = Boolean(number) && (String(number).toLowerCase() === q || terms.includes(String(number).toLowerCase()));
        out.push({ id, key, number, line, origin, dest, at, dep, idx, start, tz: d.tz, exact });
      }
    }
  }
  return out.sort((x, y) => Number(y.exact) - Number(x.exact) || x.at - y.at);
}

// A train coming up, with its day's label ("Tomorrow", "Fri, Dec 26")
// worked out only if it's shown: a search can find thousands, and dates are
// slow to write.
const upcoming = (u, tomorrow) => Object.defineProperty(u, "dayLabel", {
  get() { return localDay(u.at) === tomorrow ? T("Tomorrow") : tripDate(u.dayIso); },
  enumerable: true,
});

// Trains that next leave on a later day in the departures window: each run's
// first service day after today.
function futureTrains(terms, q) {
  const all = departures(), out = [], tomorrow = addDaysIso(localDay(), 1);
  for (const [id, d] of Object.entries(all)) {
    const a = AGENCIES[id];
    if (!a || !agencyShown(id) || !agencyFiltered(id) || !d.runs) continue;
    const left = termsLeft(terms, a);
    const [y, m, day] = d.start.split("-").map(Number), today = zoneDay(d.tz);
    const first = Math.round((today - Date.UTC(y, m - 1, day)) / 86400000);
    const starts = []; // each day's start, worked out once (time zones are slow to ask)
    for (const [key, line, from, to, dep, days] of d.runs) {
      let idx = Math.max(first + 1, 0);
      while (idx <= 13 && !(days & (1 << idx))) idx++;
      if (idx > 13) continue;
      const number = d.unnumbered ? null : key;
      const origin = d.stops[from] || "", dest = d.stops[to] || "";
      if (left.length && !termsIn(left, number, [line, origin, dest])) continue;
      const exact = Boolean(number) && (String(number).toLowerCase() === q || terms.includes(String(number).toLowerCase()));
      const start = (starts[idx] ??= serviceStart(today - (first - idx) * 86400000, d.tz)), at = start + dep * 60000;
      out.push(upcoming({ id, key, number, line, origin, dest, at, dep, idx, start, tz: d.tz, exact, dayIso: addDaysIso(d.start, idx) }, tomorrow));
    }
  }
  // Past the departures window, from each railroad's own calendar (tt.ahead),
  // so a train that starts with a timetable change shows too. The whole
  // timetable is loaded for it; until it arrives (it re-renders), or if it
  // fails, the railroad is left out. One candidate per run, its earliest day.
  const last = addDaysIso(tomorrow, 13);
  const seen = new Set(out.map((u) => `${u.id}|${u.key}|${u.line}|${u.dep}`));
  for (const [id, d] of Object.entries(all)) {
    const a = AGENCIES[id];
    if (!a || !agencyShown(id) || !agencyFiltered(id) || !d.runs) continue;
    const left = termsLeft(terms, a);
    const windowEnd = addDaysIso(d.start, 13);
    if (windowEnd >= last) continue;
    // A whole timetable is big (all of them together, well over a hundred
    // megabytes), so one is fetched only for a railroad the search names
    // ("amtrak 66") or the filter picks; one already loaded is used anyway.
    const named = state.filters.agency === id || terms.some((w) => w && foldOnce(`${a.name} ${a.short}`).includes(w));
    const tt = scheduleCache[id] || (named ? scheduleOf(id) : null);
    if (!tt || tt.loading || tt.failed || !tt.ahead || !tt.stops) continue;
    const until = tt.ahead.until < last ? tt.ahead.until : last;
    let day = windowEnd >= tomorrow ? addDaysIso(windowEnd, 1) : tomorrow;
    for (; day <= until; day = addDaysIso(day, 1)) {
      const day_ = timetableDay(tt, day);
      if (!day_.exact) continue;
      for (const [key, line, stops] of day_.all()) {
        if (!stops?.length) continue;
        const dep = stops[0][2] ?? stops[0][1], k = `${id}|${key}|${line}|${dep}`;
        if (seen.has(k)) continue;
        const number = tt.unnumbered ? null : key;
        const origin = tt.stops[stops[0][0]]?.[0] || "", dest = tt.stops[stops[stops.length - 1][0]]?.[0] || "";
        if (left.length && !termsIn(left, number, [line, origin, dest])) continue;
        seen.add(k);
        const exact = Boolean(number) && (String(number).toLowerCase() === q || terms.includes(String(number).toLowerCase()));
        const at = day_.base + dep * 60000;
        out.push(upcoming({ id, key, number, line, origin, dest, at, dep, idx: -1, start: day_.base, tz: tt.tz, exact, dayIso: day }, tomorrow));
      }
    }
  }
  return out.sort((x, y) => Number(y.exact) - Number(x.exact) || x.at - y.at);
}

const upcomingKey = (u) => `${u.id}|${u.key}|${u.idx}|${u.dep}`;
function upcomingHtml(list) {
  return list.map((u) => {
    const a = AGENCIES[u.id], k = upcomingKey(u), open = state.upcomingOpen === k;
    const leaves = T("leaves {place} at {time}", { place: u.origin, time: fmtTime(new Date(u.at).toISOString(), u.tz) });
    return `<div class="result-row"><button type="button" class="result upcoming" data-upcoming="${esc(k)}" aria-expanded="${open}">
      ${resultPlate(u.number || a.short, a.color)}
      <span><span class="title">${esc(u.dest ? T("{line} to {place}", { line: u.line, place: u.dest }) : u.line)}</span><br><span class="sub">${rrLink(u.id)} · ${esc(leaves)}${u.dayLabel ? ` · ${esc(u.dayLabel)}` : ""}</span></span>
      <span class="status neutral">${u.dayLabel && u.at - Date.now() >= 24 * 3600 * 1000 ? esc(tripDate(u.dayIso)) : esc(u.at - Date.now() < 30000 ? T("now") : T("in {time}", { time: fmtIn(u.at) }))}</span>
    </button>${u.number ? addBtn(hasTrip(u.id, u.number, localDay(u.at, u.tz)), `data-add-later="${esc(k)}"`, `${a.short} ${u.number}`) : ""}</div>${open ? upcomingStops(u) : ""}`;
  }).join("");
}

// A railroad's whole timetable, loaded when one of its trains is opened.
const scheduleCache = {};
function scheduleOf(id) {
  if (!scheduleCache[id]) {
    scheduleCache[id] = { loading: true };
    fetch(`data/${departures()[id]?.file || `schedules/${id}.json`}?v=dev`).then((r) => r.json()).then((d) => {
      scheduleCache[id] = d;
      if (state.query) scheduleResults();
    }).catch((err) => {
      scheduleCache[id] = { failed: true };
      console.warn("schedule", id, err);
    });
  }
  return scheduleCache[id];
}
// A station on the map for one of a railroad's stops.
// A station by one of its railroads' ids for it, from an index over every
// station's members made the first time it's needed (the station list is
// loaded once; should it be replaced, the index is made again).
let stationIndex = null, stationIndexOf = null;
function stationFor(agency, sid) {
  if (stationIndexOf !== state.stations || stationIndex.size === 0 && state.stations.size) {
    stationIndex = new Map();
    // The first station listing a member keeps it, as the scan this replaces did.
    for (const st of state.stations.values()) for (const m of st.members) if (!stationIndex.has(`${m.agency}|${m.id}`)) stationIndex.set(`${m.agency}|${m.id}`, st);
    stationIndexOf = state.stations;
  }
  return stationIndex.get(`${agency}|${sid}`) || null;
}
function upcomingStops(u) {
  const tt = scheduleOf(u.id), a = AGENCIES[u.id];
  if (tt.loading) return `<p class="upcoming-note">${esc(T("Loading its stops…"))}</p>`;
  let run = (tt.trips?.[u.key] || []).find(([days, , stops]) => days & (1 << u.idx) && stops[0]?.[2] === u.dep);
  // A run from the railroad's calendar past the two weeks (futureTrains' ahead pass).
  if (!run && tt.trips && tt.start) {
    run = timetableDay(tt, u.dayIso || localDay(u.start, u.tz)).runs(u.key)
      .find(([, , stops]) => (stops[0]?.[2] ?? stops[0]?.[1]) === u.dep);
  }
  if (!run) return `<p class="upcoming-note">${esc(T("Its stops aren't available."))}</p>`;
  const stops = run[2];
  return `<ol class="stops line-stops upcoming-stops" style="--line-color:${lineColorOf(u.id, run[1]) || a.color}">${stops.map(([sid, arr, dep], i) => {
    const st = stationFor(u.id, sid), name = tt.stops[sid]?.[0] || st?.name || sid;
    const min = i === stops.length - 1 ? arr ?? dep : dep ?? arr;
    const time = fmtTime(new Date(u.start + min * 60000).toISOString(), st?.members.find((m) => m.agency === u.id)?.tz || u.tz);
    return `<li${st ? ` class="link" data-station="${esc(st.id)}" role="button" tabindex="0"` : ""}><span class="stop-dot" aria-hidden="true"></span><span>${esc(name)}</span><span class="time">${esc(time)}</span></li>`;
  }).join("")}</ol>`;
}

// ---------- Rendering: train detail ----------

// 6:05 PM, or 18:05 with the 24-hour clock.
const clockOptions = () => (state.clock24 ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : { hour: "numeric", minute: "2-digit" });
// A time in the zone chosen in Settings (tz: the stop's own zone, used when
// that's the choice).
function fmtTime(iso, tz) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(+d)) return "";
  const zone = state.timeZone === "station" ? tz : state.timeZone;
  try {
    return dateFormat({ ...clockOptions(), timeZone: zone || undefined }).format(d);
  } catch {
    return dateFormat(clockOptions()).format(d);
  }
}

function fmtAgo(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return T("{n}s ago", { n: s });
  if (s < 3600) return T("{n} min ago", { n: Math.round(s / 60) });
  return T("{n} h ago", { n: Math.round(s / 3600) });
}


const KM_PER_MI = 1.609344;
// A railroad's speeds and sizes in its own country's units (km/h in
// Finland) until the viewer picks units; in the US and Canada, and the
// countries still on miles, the viewer's.
const VIEWER_UNITS = new Set(["US", "CA", "GB", "LR", "MM"]);
const unitsOf = (agency) => (store.get("tt-units", null) == null && !VIEWER_UNITS.has(AGENCIES[agency]?.country || "US") ? "km" : state.units);

// ---------- Crowding ----------
// How full a train is, car by car: NJ Transit's (its Rail Data API) and the
// LIRR's and Metro-North's (their TrainTime app's data), through the relay.
// Read when the train is opened, then every minute while it stays open.
// Each car: { no, level (0 nearly empty .. 3 standing room), pct?, color?,
// rest, quiet }, front first.

const CROWD_LEVELS = ["Nearly empty", "Plenty of seats", "Few seats left", "Standing room only"];
const CROWD_COLORS = ["var(--good)", "var(--good)", "var(--warn)", "var(--bad)"];
const MTA_LEVEL = { EMPTY: 0, MANY_SEATS: 1, FEW_SEATS: 2, SRO: 3 };
const levelOfPct = (pct) => (pct == null ? null : pct < 10 ? 0 : pct < 40 ? 1 : pct < 75 ? 2 : 3);

function crowdFrom(agency, d) {
  const c = d?.crowd;
  if (!c) return null;
  if (agency === "njt") {
    const cars = (c.sections || []).flatMap((x) => x.cars).filter((k) => k.position != null).sort((x, y) => x.position - y.position)
      .map((k) => ({ no: k.no, level: levelOfPct(k.pct), pct: k.pct, color: k.color, rest: k.rest, quiet: false }));
    return { level: levelOfPct(c.pct), at: c.at || d.at, cars };
  }
  const cars = c.cars.filter((k) => !k.loco).map((k) => ({ no: k.no, level: MTA_LEVEL[k.level] ?? null, rest: k.rest, quiet: k.quiet }));
  const known = cars.filter((k) => k.level != null);
  if (!known.length) return null;
  // (No time: TrainTime doesn't say when its counts were taken.)
  return { level: Math.round(known.reduce((n, k) => n + k.level, 0) / known.length), at: null, cars };
}

function loadCrowd(t) {
  const url = !RELAY || !t.number ? null
    : t.agency === "njt" ? `/njt-crowd/${encodeURIComponent(t.number)}`
    : t.agency === "lirr" || t.agency === "mnr" ? `/mta-crowd/${t.agency}/${encodeURIComponent(t.number)}` : null;
  if (!url) return;
  const c = state.crowd;
  if (c?.id === t.id && Date.now() - c.at < 60 * 1000) return;
  state.crowd = { id: t.id, at: Date.now(), data: c?.id === t.id ? c.data : null };
  fetch(`${RELAY.replace(/\/$/, "")}${url}`)
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (state.crowd?.id !== t.id) return;
      state.crowd.data = crowdFrom(t.agency, d);
      if (state.selected === t.id) renderDetail();
    })
    .catch(() => {});
}

const RESTROOM_ICON = '<svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true"><path fill="currentColor" d="M7 2.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4Zm10 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4ZM5 8h4l1.5 7H9v6.5H5V15H3.5zm10 0h4v7h-1v6.5h-2V15h-1z"/></svg>';
const QUIET_ICON = '<svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true"><path fill="currentColor" d="M4 9h4l5-4v14l-5-4H4zM16.3 9.3l1.4-1.4L20 10.2l2.3-2.3 1.4 1.4-2.3 2.3 2.3 2.3-1.4 1.4-2.3-2.3-2.3 2.3-1.4-1.4 2.3-2.3z"/></svg>';
function crowdSection(t) {
  const c = state.crowd?.id === t.id && state.crowd.data;
  if (!c || c.level == null) return "";
  const cars = c.cars || [];
  return `<section class="crowd" aria-label="${T("How full")}">
    <div class="crowd-head"><span class="crowd-dot" style="--c:${CROWD_COLORS[c.level]}"></span><strong>${T(CROWD_LEVELS[c.level])}</strong>
      ${c.at ? `<span class="crowd-sub">${esc(fmtAgo(c.at))}</span>` : ""}</div>
    ${cars.length ? `<div class="crowd-cars">${cars.map((k) => {
      const h = k.level == null ? 0 : Math.max(6, Math.min(100, k.pct ?? [8, 35, 70, 100][k.level]));
      const what = k.level == null ? T("no count") : k.pct != null ? T("{pct}% full", { pct: k.pct }) : T(CROWD_LEVELS[k.level]);
      return `<div class="cc${k.level == null ? " none" : ""}" title="${esc(`${k.no ? T("Car {n}", { n: k.no }) : ""}: ${what}${k.quiet ? ` · ${T("Quiet car")}` : ""}`)}">
        <span class="cc-fill" style="height:${h}%;background:${esc(k.color || CROWD_COLORS[k.level] || "transparent")}"></span>
        <span class="cc-icons">${k.rest ? RESTROOM_ICON : ""}${k.quiet ? QUIET_ICON : ""}</span></div>`;
    }).join("")}</div>
      <div class="crowd-ends"><span>${T("Front")}</span><span>${T("Rear")}</span></div>` : ""}
  </section>`;
}

// ---------- Service notices ----------

const NOTICE_REFRESH_MS = 2 * 60 * 1000;

function loadNotices(t) {
  const n = state.notices;
  if (n.id === t.id && Date.now() - n.at < NOTICE_REFRESH_MS) return;
  state.notices = { id: t.id, list: n.id === t.id ? n.list : [], at: Date.now() };
  trainNotices(t)
    .then((list) => {
      if (state.notices.id !== t.id) return;
      state.notices.list = list;
      if (state.selected === t.id) renderDetail();
    })
    .catch((err) => console.warn("notices", err));
}

function noticesHtml(t) {
  return noticesBlock(state.notices.id === t.id ? state.notices.list : [], t.route);
}
// A foldable list of notices (folded or not as the viewer last left it).
function noticesBlock(list, route = null, title = T("Service notices")) {
  if (!list.length) return "";
  const open = !state.noticesCollapsed;
  return `<div class="notices${open ? "" : " collapsed"}">
    <h3 class="section-title"><button type="button" class="notices-toggle" data-notices-toggle aria-expanded="${open}">
      ${esc(title)} <span class="notices-count">${list.length}</span>
      <svg class="chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button></h3>
    ${open ? list.map((n) => `<div class="notice">
      <span class="notice-icon" aria-hidden="true">!</span>
      <div class="notice-body">
        <p class="notice-head">${esc(n.header)}</p>
        ${n.description && n.description !== n.header
          ? `<details><summary>${T("More")}</summary><p>${esc(n.description).replace(/\n+/g, "<br>")}</p></details>` : ""}
        ${n.url ? `<a href="${esc(n.url)}" target="_blank" rel="noopener">${T("Details")}</a>` : ""}
        ${n.scope === "line" && route ? `<span class="notice-scope">${esc(route)}</span>` : ""}
      </div>
    </div>`).join("") : ""}
  </div>`;
}

const stripScroll = new Map();
// A press in the panel holds off feed redraws until it's released: replacing
// the row under the pointer between press and release loses the tap.
let pressing = false, redrawAfterPress = false;
on("train-detail", "pointerdown", () => { pressing = true; });
for (const type of ["pointerup", "pointercancel"]) {
  document.addEventListener(type, () => {
    if (!pressing) return;
    pressing = false;
    // After the click this release makes has been handled.
    if (redrawAfterPress) setTimeout(() => { redrawAfterPress = false; renderDetail(); });
  });
}

// A railroad's, a line's or a train's page takes its colour: the whole panel
// is tinted with it, evenly and faintly (design.css, .panel::before), so
// every page looks like its subject: a line's, a train's and a car's have the
// railroad's color, as their headers do. A railroad's own page is plain, its
// color in its logo; a station's page, which several railroads share, has
// none, nor do the lists.
function pageWash() {
  if (state.pastTrip) return histRr(pastTripLegs(state.pastTrip)?.[0].agency).color;
  if (state.station || state.railroad && !state.line && !state.car?.page) return null;
  return AGENCIES[state.railroad || state.trains.get(state.selected)?.agency]?.color || null;
}
function applyWash() {
  const panel = $("panel"), color = $("view-train").hidden ? null : pageWash();
  panel.toggleAttribute("data-wash", Boolean(color));
  if (!color) return; // (kept, so the tint fades out in its colour)
  panel.style.setProperty("--wash", color);
  panel.style.setProperty("--train-brand", mutedColor(color)); // the page's header
}
function renderDetail() {
  if (pressing) { redrawAfterPress = true; return; }
  drawDetail();
  fillPageBar();
  syncPageBar();
}
function drawDetail() {
  syncLivePanel(); // a train tracked or let go while its page is open
  applyWash();
  histMapSoon();
  if (state.pastTrip) return renderPastTrip();
  if (state.work) return renderWork();
  if (state.railroad) return renderRailroad();
  if (state.station) return renderStation();
  const t = state.trains.get(state.selected);
  const el = $("train-detail");
  if (!t) {
    el.innerHTML = `<p class="empty">${T("This train isn’t reporting right now. It may have finished its trip.")}</p>`;
    return;
  }
  // How far the cars strip is scrolled, kept per train across re-renders
  // and a visit to a car's model page.
  const shown = el.querySelector(".train-hero .consist-strip");
  if (shown && el.dataset.train) stripScroll.set(el.dataset.train, shown.scrollLeft);
  if (state.car?.page && state.car.id === t.id) return renderModelPage(t, el);
  loadNotices(t);
  loadCrowd(t);
  loadHistory(t);
  const a = AGENCIES[t.agency];
  const keepScroll = el.scrollTop;
  el.dataset.train = t.id;
  const link = t.route && !singleLine(t.agency)
    ? `data-open-line="${esc(t.route)}" data-line-railroad="${t.agency}"`
    : `data-railroad="${t.agency}"`;
  const hero = `<div class="hero train-hero">
      <div class="train-id">
        ${trainTitle(t) !== a.name ? `<button type="button" class="agency-name hero-link" data-railroad="${t.agency}" aria-label="${esc(a.name)}" title="${esc(a.name)}"><span>${railroadMark(t.agency)}${esc(a.short || a.name)}</span></button>` : ""}
        <div class="hero-title">${t.number ? plate(t.number, a.color) : ""}<h2><button type="button" class="hero-link" ${link}>${escTitle(trainTitle(t))}</button></h2></div>
      </div>
      ${t.destination ? `<p class="od">${t.origin ? `${esc(t.origin)}<span class="arrow">→</span>` : `${T("to")} `}<strong>${esc(t.destination)}</strong></p>` : ""}
      ${consistSection(t)}
    </div>`;
  const opened = pageKeys.get(el) !== `train:${t.id}`;
  renderParts(el, `train:${t.id}`, [hero, ...trainFacts(t), crowdSection(t), noticesHtml(t), trainStops(t), onBoardFor(t), historySection(t)]);
  if (opened) flipPlate(el.querySelector(".hero-title .plate > span"));
  el.scrollTop = keepScroll;
  const strip = el.querySelector(".consist-strip");
  if (strip && strip !== shown) {
    strip.scrollLeft = stripScroll.get(t.id) || 0;
    bindConsistIndicator(strip);
  }
}

// A page's header collapses into the Back bar as it scrolls away: its name
// takes the place of Back's label once the title has gone under the bar, with
// what the header said of it (a train's status, a station's city, a line's
// railroad) on a second line.
const pageTitle = (el) => el.querySelector(".hero-title, .hero h2, .page-title");
const goneUnder = (node, top) => node.getBoundingClientRect().bottom <= top + 0.5;
function fillPageBar() {
  const el = $("train-detail"), t = el.querySelector(".train-hero:not(.plain-hero)") && state.trains.get(state.selected);
  const sub = t ? statusSpan(t, "status") : `<span class="bar-sub">${esc(el.querySelector(".station-hero")?.dataset.barSub ?? (el.querySelector(".hero .agency-name, .model-sub")?.textContent.trim() || ""))}</span>`;
  const name = t ? `${t.number ? `<span class="tb-num">${esc(t.number)}</span> ` : ""}${esc(trainTitle(t))}` : esc(pageTitle(el)?.textContent.trim() || "");
  setPane($("page-bar"), `<strong>${name}</strong>${sub}`);
}
// On a train's, a line's or a car's page, the bar has the railroad's color until that
// has gone under it too; then it turns plain (design.css) and a train's status
// joins its name. The route, next stop, Track and the live row fade out just before
// they reach the bar, never cut in half by it.
const ROW_FADE_PX = 28, BAR_FADE_PX = 14;
function syncPageBar() {
  const el = $("train-detail"), view = $("view-train"), title = pageTitle(el), train = el.querySelector(".train-hero");
  // Read everything, then write.
  const top = el.getBoundingClientRect().top;
  const named = Boolean(title) && goneUnder(title, top), fade = Math.min(BAR_FADE_PX, Math.max(0, el.scrollTop));
  const rows = !train ? [] : [...el.querySelectorAll(".train-hero .od, .train-next > *, .train-status > *")]
    .map((row) => [row, (row.getBoundingClientRect().top - top) / ROW_FADE_PX]);
  // (only a train's page has a next stop and a live row under its header)
  const status = el.querySelector(".train-status");
  const plain = !train || !goneUnder(el.querySelector(".train-next") || train, top) ? null
    : !status || goneUnder(status, top) ? "page" : "live";
  for (const [row, seen] of rows) row.style.opacity = seen < 1 ? Math.max(0, seen) : "";
  el.style.setProperty("--bar-fade", `${fade}px`);
  view.toggleAttribute("data-bar-title", named);
  if (plain) view.dataset.barPlain = plain;
  else delete view.dataset.barPlain;
}
$("train-detail").addEventListener("scroll", syncPageBar, { passive: true });
function syncListBar() {
  const el = $("agencies"), title = pageTitle(el);
  $("list-top").toggleAttribute("data-bar-title", Boolean(title) && goneUnder(title, el.getBoundingClientRect().top));
}
$("agencies").addEventListener("scroll", syncListBar, { passive: true });

// A railroad's color, muted for the header of its trains', lines' and cars' pages: half as vivid
// (OKLCH chroma) and between two dark lightnesses, so white text reads on
// every railroad's, the bright yellows' too.
function mutedColor(color) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = Math.min(0.45, Math.max(0.36, 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s));
  const A = (1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s) / 2;
  const B = (0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s) / 2;
  const [x, y, z] = [L + 0.3963377774 * A + 0.2158037573 * B, L - 0.1055613458 * A - 0.0638541728 * B, L - 0.0894841775 * A - 1.291485548 * B].map((v) => v ** 3);
  return "#" + [4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z, -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z, -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z]
    .map((c) => Math.round(255 * Math.min(1, Math.max(0, c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055))).toString(16).padStart(2, "0")).join("");
}

function trainStops(t) {
  if (!t.stops?.length) return "";
  const lineColor = t.routeColor || AGENCIES[t.agency].color;
  // A tracked train: the rest of the ride, from the station it's at (or the
  // last it left) to the stop being tracked to, is drawn in the line's color;
  // the stops before and after are greyed out.
  const rec = state.tracked.find((r) => r.id === t.id);
  const ahead = t.stops.findIndex((s) => s.status !== "past");
  const dest = !rec ? -1 : rec.stopKey ? t.stops.findIndex((s) => s.key === rec.stopKey) : t.stops.length - 1;
  const at = ahead >= 0 && t.stops[ahead].here;
  const from = at ? ahead : ahead - 1;
  const leg = (i) => dest < 0 ? ""
    : i === dest ? " dest" : i > dest ? " beyond" : i === boarded && i < from ? " ride-from boarded" : boarded >= 0 && i > boarded && i < from ? " ride" : i === from ? " ride-from" : i < from ? " before" : " ride";
  const likely = likelyDelays(t);
  // Keep the last station in view when it anchors the tracked portion.
  const earlier = Math.max(0, dest >= 0 ? from : ahead);
  const expanded = pastOpen.has(t.id);
  // The rider's own stop stays in the list when the ones around it fold.
  const boarded = boardedAt(t, rec, dest);
  const folded = earlier - (boarded >= 0 && boarded < earlier && !expanded ? 1 : 0);
  // The stops already passed fold into the list's first row.
  const fold = folded ? `<button type="button" class="earlier" data-fold-past aria-expanded="${expanded}">${
    expanded ? T("Hide earlier stops") : Tn(folded, "Show {n} earlier stop", "Show {n} earlier stops")}</button>` : "";
  // Two kinds of time: Live, the railroad's own, and Estimated, Trainsheet's
  // from the train's past trips. A train with no live times has the one
  // column, Estimated: from its past trips, or else its timetable.
  const predicted = t.statusText !== "Scheduled" && t.stops.some((s) =>
    s.time && (!t.estimated || t.delayMin != null || !s.scheduled || Date.parse(s.time) !== Date.parse(s.scheduled)));
  const two = predicted && Boolean(likely?.size);
  const rows = t.stops.map((s, i) => {
    if (!expanded && i < earlier && i !== boarded) return "";
    const guess = likely?.get(s.key);
    const guessAt = guess && estimatedAt(s, guess.min, i === t.stops.length - 1);
    const guessLate = Boolean(guess) && lateText(guess.min).cls !== "good";
    const late = predicted ? Math.round((Date.parse(s.time) - Date.parse(s.scheduled)) / 60000) >= LATE_MIN : guessLate;
    const main = predicted ? s.time : guessAt || s.time || s.scheduled;
    const times = `<span class="time current">${esc(fmtTime(main, s.tz)) || "—"}</span>${two
      ? `<span class="time estimated${guessLate ? " late" : ""}">${guessAt ? esc(fmtTime(guessAt, s.tz)) : s.status === "past" ? "" : "—"}</span>` : ""}`;
    // Each stop opens its station's page ("back" returns to this train).
    const sid = s.key && state.stationOfKey?.get(s.key);
    const link = sid ? ` data-stop-station="${esc(sid)}" role="button" tabindex="0" title="${esc(T("{name} station", { name: s.name }))}"` : "";
    return `<li class="${s.status}${s.here ? " here" : ""}${leg(i)}${late ? " delayed" : ""}${sid ? " link" : ""}"${link}><span class="stop-dot" aria-hidden="true"></span><span>${esc(s.name)}${dest >= 0 && (i === boarded || i === dest) ? riderStop(t, s, i === boarded) : ""}</span>${times}</li>`;
  }).join("");
  const estimatedHead = `<span title="${esc(likely?.size ? T("From this train's past trips") : T("From the railroad's timetable"))}">${T("Estimated")}</span>`;
  const board = `<div class="stops-scroll train-board${two ? " two-times" : ""}">
    <div class="board-head"><span>${T("Station")}</span>${predicted ? `<span>${T("Live")}</span>` : ""}${two || !predicted ? estimatedHead : ""}</div>
    ${fold}<ol class="stops${dest >= 0 ? " tracked-leg" : ""}" style="--line-color:${dest >= 0 ? esc(lineColor) : "var(--accent)"}">${rows}</ol>
  </div>`;
  return rrSection("stops", T("Stops"), earlier ? null : t.stops.length, board + (WEATHER && dest >= 0 ? `<p class="history-note">${WEATHER_CREDIT}</p>` : ""));
}

// The train's number flips into its plate character by character, like a
// station's split-flap board, as its page opens (not when it's drawn again).
function flipPlate(el) {
  if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  el.innerHTML = [...el.textContent].map((ch, i) => `<span class="flap" style="--c:${i}">${esc(ch)}</span>`).join("");
}

// A wifi-style signal mark beside the time of the train's last GPS report.
const SIGNAL_ICON = `<svg viewBox="0 0 16 16" width="13" height="13" aria-label="GPS"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M1.8 6.2a9 9 0 0 1 12.4 0"/><path d="M4.1 8.7a5.6 5.6 0 0 1 7.8 0"/></g><circle cx="8" cy="11.6" r="1.4" fill="currentColor"/></svg>`;

const CLOSE_ICON = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`;

const INFERRED_TITLE = T("Worked out by Trainsheet from GPS; not yet reported by the railroad");

// An id token from a train's or a type's id, for the ids in its drawing.
const idToken = (s) => String(s).replace(/[^A-Za-z0-9]/g, "x");

// The train's cars, drawn right under its route: live where the railroad
// reports them, otherwise what typically runs on the route. Tapping a car
// opens a card about its model under the drawing; the card leads to the
// model's full page. The drawing's ids come from the train's, so the same
// train drawn again gives the same markup (and the page keeps the drawing).
function consistSection(t) {
  const c = consistOf(t);
  if (!c) return "";
  const a = AGENCIES[t.agency];
  const open = state.car?.id === t.id ? state.car.i : null;
  let strip = consistHtml(c, a.color, `tsc_${idToken(t.id)}`);
  if (open != null) strip = strip.replace(`data-car="${open}" `, `data-car="${open}" aria-pressed="true" `);
  const count = c.cars.length;
  const caption = `<div class="consist-caption">
    <button type="button" class="hero-link" data-consist-info aria-expanded="${open != null}">
      ${c.typical ? T("Typical") : T("Reported")} · ${Tn(count, "{n} car", "{n} cars")}
      <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>
    <div class="consist-index">
      <div aria-hidden="true">${"<i></i>".repeat(count)}</div>
      <input type="range" min="0" value="0" aria-label="${T("Scroll through train cars")}">
    </div>
  </div>`;
  return `<div class="consist">
    <div class="consist-strip${open != null ? " has-open" : ""}">${strip}</div>
    ${caption}
    ${open != null ? modelCard(t, c, open) : ""}</div>`;
}

// A segment stands for one car. Use the actual edges, since locomotives,
// coaches and short power modules have different lengths.
function bindConsistIndicator(strip) {
  const index = strip.parentElement.querySelector(".consist-index");
  const slider = index.querySelector("input");
  const marks = index.querySelectorAll("i");
  const cars = [...strip.children];
  function update() {
    const left = strip.scrollLeft, width = strip.clientWidth;
    const max = strip.scrollWidth - width;
    slider.hidden = max <= 0;
    slider.max = String(max);
    slider.value = String(left);
    let first = 0, last = 0;
    cars.forEach((car, i) => {
      const x = car.offsetLeft - left, w = car.offsetWidth;
      const start = Math.max(0, -x), end = Math.min(w, width - x);
      if (end > start) {
        if (!first) first = i + 1;
        last = i + 1;
      }
      marks[i].style.setProperty("--visible", end > start ? `inset(0 ${100 - end / w * 100}% 0 ${start / w * 100}%)` : "inset(50%)");
    });
    slider.setAttribute("aria-valuetext", T("Cars {first}–{last} of {n}", { first, last, n: cars.length }));
  }
  slider.addEventListener("input", () => { strip.scrollLeft = slider.valueAsNumber; });
  strip.addEventListener("scroll", update, { passive: true });
  new ResizeObserver(update).observe(strip);
  update();

  // Touch and trackpads scroll natively. A mouse can drag the drawing,
  // without also opening the car under the pointer on release.
  let drag = null;
  strip.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button === 0) drag = { x: e.clientX, left: strip.scrollLeft };
  });
  strip.addEventListener("pointermove", (e) => {
    if (!drag || !(e.buttons & 1)) return;
    const dx = e.clientX - drag.x;
    if (Math.abs(dx) < 4 && !strip.hasPointerCapture(e.pointerId)) return;
    strip.setPointerCapture(e.pointerId);
    strip.scrollLeft = drag.left - dx;
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    strip.addEventListener(type, () => { drag = null; });
  }
}

// What a train has on board, read from its cars: a dining car, a café,
// sleepers, a lounge with big windows, business class, cars carried along.
const AMENITY_ICON = {
  dining: '<path d="M7 3v8a2 2 0 0 0 2 2v8M5 3v5m4-5v5M17 21V3c-2 1-3 3.5-3 7 0 1.7.9 3 3 3"/>',
  cafe: '<path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3v3m4-3v3"/>',
  sleepers: '<path d="M3 19V6m0 9h18v4m0-4v-3a3 3 0 0 0-3-3h-7v6M7 12.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z"/>',
  lounge: '<path d="M3 20h18M5 20l5-9 3 5 2-3 4 7M15 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z"/>',
  first: '<path d="M12 3.5l2.5 5.2 5.7.8-4.1 4 1 5.6-5.1-2.7-5.1 2.7 1-5.6-4.1-4 5.7-.8z"/>',
  business: '<path d="M4 8h16v11H4zM9 8V5h6v3M4 13h16"/>',
  autos: '<path d="M5 16l1.5-5h11l1.5 5M4 16h16v3H4zM7 19v1.5M17 19v1.5M7.5 16h.01M16.5 16h.01"/>',
};
const AMENITIES = [
  ["dining", "Dining car", ["superlinerDiner", "viewlinerDiner", "buddDiner", "renaissanceDiner"]],
  // Every Acela has a café car (its cars are drawn as one type).
  ["cafe", "Café", ["amfleetCafe", "superlinerLounge", "skyline", "acelaCoach"]],
  ["sleepers", "Sleeping cars", ["superlinerSleeper", "viewlinerSleeper", "buddSleeper", "renaissanceSleeper"]],
  ["lounge", "Lounge with a view", ["superlinerLounge", "skyline", "parkCar"]],
  ["first", "First class", ["acelaCoach"]],
  ["business", "Business class", ["amfleetBusiness", "acelaCoach"]],
  ["autos", "Your car rides along", ["autorack"]],
];
const onBoardFor = (t) => { const c = consistOf(t); return c ? onBoard(c) : ""; };
function onBoard(c) {
  const keys = new Set(c.cars.map((car) => car.type?.key).filter(Boolean));
  // A plug-in's types list theirs ({ amenities: ["dining", ...] }, consist.js).
  const own = new Set(c.cars.flatMap((car) => car.type?.amenities || []));
  const has = AMENITIES.filter(([id, , types]) => own.has(id) || types.some((k) => keys.has(k)));
  if (!has.length) return "";
  const title = T(c.typical ? "Usually on board" : "On board");
  return `<section class="on-board" aria-label="${title}">
    <h3 class="section-title">${title}</h3>
    <ul class="chips">${has.map(([id, label]) => `<li class="amenity"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${AMENITY_ICON[id]}</svg><span>${T(label)}</span></li>`).join("")}</ul>
  </section>`;
}

// ---------- Track record ----------
// How late this train number has reached its last stop lately: the relay
// records every Amtrak, VIA and Brightline trip as it finishes (relay/worker.js,
// GET /history). Shown once a few trips are in.

const HISTORY_RR = new Set(["amtrak", "via", "brightline"]);
const historyCache = new Map(); // "agency:number" -> { at, runs }
function loadHistory(t) {
  if (!RELAY || !HISTORY_RR.has(t.agency) || !t.number) return;
  const k = `${t.agency}:${t.number}`, hit = historyCache.get(k);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return;
  historyCache.set(k, { at: Date.now(), runs: hit?.runs || null });
  fetch(`${RELAY.replace(/\/$/, "")}/history/${t.agency}/${encodeURIComponent(t.number)}`)
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (!d?.runs) return;
      historyCache.set(k, { at: Date.now(), runs: d.runs });
      if (state.selected === t.id) renderDetail();
    })
    .catch(() => {});
}

// ---------- Likely delays ----------
// How late an Amtrak, VIA or Brightline train has been at each of its stops
// over the last eight weeks (the relay's Delays by stop), and from that how
// late it's likely to be at the stops still ahead: past trips of the same
// train that were about as late at its next stop as it's now due to be, and
// how much later (or less late) they got from there. Before it leaves, how
// late it usually is.
const delaysCache = new Map(); // "agency:number" -> { at, data }
const DELAY_MIN_TRIPS = 4;     // fewer past trips than this: no guess
function loadDelays(agency, number) {
  if (!RELAY || !HISTORY_RR.has(agency) || !number) return null;
  const k = `${agency}:${number}`, hit = delaysCache.get(k);
  if (hit && Date.now() - hit.at < 30 * 60 * 1000) return hit.data;
  delaysCache.set(k, { at: Date.now(), data: hit?.data || null });
  fetch(`${RELAY.replace(/\/$/, "")}/delays/${agency}/${encodeURIComponent(number)}`)
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (!d?.stops) return;
      delaysCache.set(k, { at: Date.now(), data: { days: d.days, stops: new Map(d.stops.map((x) => [`ic:${x.code}`, x.d])) } });
      renderTracked();
      if (!state.query.trim() && !filtersOn()) renderAgencies();
      const sel = state.trains.get(state.selected);
      if (sel?.agency === agency && String(sel.number) === String(number)) renderDetail();
    })
    .catch(() => {});
  return hit?.data || null;
}
// The middle of weighted values: [[value, weight]].
function weightedMedian(pairs) {
  const list = pairs.slice().sort((a, b) => a[0] - b[0]);
  const half = list.reduce((n, p) => n + p[1], 0) / 2;
  let run = 0;
  for (const [v, w] of list) if ((run += w) >= half) return v;
  return list[list.length - 1]?.[0] ?? null;
}
// { key -> { min, n } } for the stops still ahead: minutes late, likely, and
// from how many past trips.
function likelyDelays(t) {
  const data = t.stops?.length && loadDelays(t.agency, t.number);
  if (!data) return null;
  // From the lateness the page shows (its next stop's, or what its GPS
  // proves), so the two agree. Not its arrival at the stop it last left: a
  // train in on time and out 7 minutes late was guessed from the on time.
  const ahead = t.stops.findIndex((s) => s.status !== "past");
  const now = ahead > 0 && Number.isFinite(t.delayMin) ? t.delayMin : null;
  const before = now != null ? data.stops.get(t.stops[ahead].key) : null;
  const out = new Map();
  t.stops.forEach((s, j) => {
    if (s.status === "past") return;
    const hist = data.stops.get(s.key);
    if (!hist) return;
    if (before) {
      // Trips about as late as this one weigh most.
      const pairs = [];
      hist.forEach((d, k) => { if (d != null && before[k] != null) pairs.push([d - before[k], 1 / (1 + Math.abs(before[k] - now) / 10)]); });
      if (pairs.length >= DELAY_MIN_TRIPS) out.set(s.key, { min: Math.round(now + weightedMedian(pairs)), n: pairs.length });
    } else {
      const vals = hist.filter((d) => d != null);
      if (vals.length >= DELAY_MIN_TRIPS) out.set(s.key, { min: Math.round(weightedMedian(vals.map((v) => [v, 1]))), n: vals.length, usual: true });
    }
  });
  return out;
}
// How late a train number usually is at a stop: { median, within, n }.
function usualDelay(agency, number, key) {
  const vals = loadDelays(agency, number)?.stops.get(key)?.filter((d) => d != null);
  if (!vals || vals.length < DELAY_MIN_TRIPS) return null;
  return { median: Math.round(weightedMedian(vals.map((v) => [v, 1]))), within: vals.filter((d) => d <= ON_TIME_MIN).length, n: vals.length };
}
// A stop's estimated time: the timetable's, and the minutes late the train is
// likely to be. It may reach its last stop early, but doesn't leave one early.
function estimatedAt(s, min, last) {
  const sched = Date.parse(s.scheduled || s.time);
  return Number.isFinite(sched) ? new Date(sched + (last ? min : Math.max(0, min)) * 60000).toISOString() : null;
}
// now: how late it is, where that's said beside it. Late now and on time
// there reads as a contradiction unless it says the train makes it up.
const likelyText = (min, now = null) => (lateText(min).cls === "good" ? (now != null && lateText(now).cls === "warn" ? T("estimated back on time") : T("estimated on time")) : T("estimated {late}", { late: lateText(min).text.toLowerCase() }));

const HISTORY_DAYS = 14;
const ON_TIME_MIN = 10;
function historySection(t) {
  const runs = historyCache.get(`${t.agency}:${t.number}`)?.runs;
  if (!runs || runs.length < 3) return "";
  const list = runs.slice(0, HISTORY_DAYS).reverse(); // oldest first
  const late = list.map((r) => Math.max(0, r.delay)).sort((a, b) => a - b);
  const median = late.length % 2 ? late[(late.length - 1) / 2] : Math.round((late[late.length / 2 - 1] + late[late.length / 2]) / 2);
  const worst = list.reduce((w, r) => (r.delay > w.delay ? r : w), list[0]);
  const onTime = list.filter((r) => r.delay <= ON_TIME_MIN).length;
  const dayLabel = (day) => dateFormat({ month: "short", day: "numeric" }).format(new Date(`${day}T12:00:00`));
  // Bars to one scale (at least an hour tall, so a quiet fortnight looks quiet).
  // The 10 minute mark is named in a margin at the right, clear of the bars.
  const W = 338, H = 92, plot = W - 40, top = 8, base = 72, max = Math.max(60, ...late);
  const y = (min) => base - ((base - top) * Math.min(min, max)) / max;
  const slot = plot / list.length, bw = Math.max(4, Math.min(16, slot * 0.66));
  const color = (d) => `var(--${d <= ON_TIME_MIN ? "good" : d <= 30 ? "warn" : "bad"})`;
  const bars = list.map((r, i) => {
    const d = Math.max(0, r.delay), h = Math.max(1.5, base - y(d));
    return `<rect x="${(i * slot + (slot - bw) / 2).toFixed(1)}" y="${(base - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="1.5" fill="${color(d)}"><title>${esc(`${dayLabel(r.day)}: ${lateText(r.delay).text}`)}</title></rect>`;
  }).join("");
  const svg = `<svg class="history-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(T("How late it reached {place} on each of the last {n} trips", { place: list[list.length - 1].dest, n: list.length }))}">
    <line x1="0" x2="${plot}" y1="${y(ON_TIME_MIN).toFixed(1)}" y2="${y(ON_TIME_MIN).toFixed(1)}" class="hc-mark"/>
    <text x="${W}" y="${(y(ON_TIME_MIN) + 3).toFixed(1)}" text-anchor="end" class="hc-label">${esc(T("{n} min", { n: ON_TIME_MIN }))}</text>
    <line x1="0" x2="${plot}" y1="${base}" y2="${base}" class="hc-base"/>
    ${bars}
    <text x="0" y="${H - 4}" class="hc-label">${esc(dayLabel(list[0].day))}</text>
    <text x="${plot}" y="${H - 4}" text-anchor="end" class="hc-label">${esc(dayLabel(list[list.length - 1].day))}</text>
  </svg>`;
  const tiles = `<div class="rr-stats">
    ${statTile(`${onTime}/${list.length}`, T("within {n} min", { n: ON_TIME_MIN }), onTime >= list.length * 0.8 ? "good" : "warn")}
    ${statTile(median, T("median min late"))}
    ${statTile(Math.max(0, worst.delay), T("worst, {day}", { day: dayLabel(worst.day) }), worst.delay > 30 ? "bad" : worst.delay > ON_TIME_MIN ? "warn" : "good")}
  </div>`;
  return rrSection("history", T("Track record"), null, `<div class="history">${tiles}${svg}
    <p class="history-note">${esc(T("How late it reached {place} on its last {n} trips, as recorded by Trainsheet.", { place: list[list.length - 1].dest, n: list.length }))}</p></div>`);
}

// ---------- Train models ----------

// Fact sheets for each model (data/models.json), loaded on first use.
let modelsData = null;
function models() {
  if (!modelsData) {
    modelsData = {};
    fetch("data/models.json?v=dev").then((r) => r.json()).then((d) => {
      modelsData = d;
      if (state.car || state.railroad) renderDetail();
    }).catch((err) => console.warn("models", err));
  }
  return modelsData;
}
function modelOf(c, i) {
  const all = models();
  return modelIds(c, i).map((id) => all[id] || pluginFacts(id)).find(Boolean) || null;
}
// A plug-in railroad's cars come in their own file (consist.js): once in,
// the train or railroad showing redraws with them.
onCars(() => {
  map.triggerRepaint(); // trains drawn car by car (trainCars)
  if (state.selected || state.railroad) renderDetail();
  if (state.tab === "history") renderAgencies(); // the train ridden most, drawn
});

const factText = {
  topSpeedMph: (v, units) => (units === "km" ? `${Math.round(v * KM_PER_MI)} km/h` : `${v} ${T("mph")}`),
  powerHp: (v, units) => (units === "km" ? `${Math.round(v * 0.7457).toLocaleString(locale)} kW` : `${v.toLocaleString(locale)} ${T("hp")}`),
  seats: (v) => `${v}`,
  lengthFt: (v, units) => (units === "km" ? `${(v * 0.3048).toFixed(1)} m` : `${Math.round(v)} ${T("ft")}`),
};
const FACT_LABELS = { built: "Built", fleet: "Fleet", topSpeedMph: "Top speed", powerHp: "Power", seats: "Seats", lengthFt: "Length" };
function facts(m, keys, units = state.units) {
  return keys.filter((k) => m[k] != null && m[k] !== "")
    .map((k) => `<div><dt>${T(FACT_LABELS[k])}</dt><dd>${esc(factText[k] ? factText[k](m[k], units) : m[k])}</dd></div>`).join("");
}

// The card under the drawing: what the car is, and a few numbers.
function modelCard(t, c, i) {
  const m = modelOf(c, i), car = c.cars[i];
  const name = m?.model || car?.type?.name || T("This car");
  const sub = m ? [m.type, m.built].filter(Boolean).join(" · ") : "";
  const keys = m?.powerHp ? ["topSpeedMph", "powerHp", "fleet"] : ["seats", "topSpeedMph", "fleet"];
  return `<div class="model-card">
    <div class="model-card-head">
      <div><strong>${esc(name)}</strong>${car?.number ? ` <span class="model-num">${esc(car.number)}</span>` : ""}${sub ? `<span>${esc(sub)}</span>` : ""}</div>
      <button type="button" class="icon-btn sm" data-car-close aria-label="${T("Close")}">${CLOSE_ICON}</button>
    </div>
    ${m ? `<dl class="facts">${facts(m, keys, unitsOf(t.agency))}</dl>` : ""}
    <button type="button" class="link-btn" data-model-more>${esc(T("More about the {model}", { model: m?.model || car?.type?.name || T("car") }))} ›</button>
  </div>`;
}

// The model's full page, in place of the train's: a large drawing, every
// fact, a short history and its source, and whether the cars shown are this
// train's own or only what usually runs.
function renderModelPage(t, el) {
  const c = consistOf(t);
  const i = state.car.i, m = c && modelOf(c, i), car = c?.cars[i];
  if (!c || !car) { state.car = null; return renderDetail(); }
  const a = AGENCIES[t.agency];
  const width = Math.min(560, Math.max(240, el.clientWidth - 8));
  const why = !c.typical ? ""
    : c.reported ? rrText(t.agency, "rr", "{rr}’s feed names one car, {number} ({name}); the rest is what typically runs on this line.", { number: c.reported.number, name: c.reported.name })
    : rrText(t.agency, "rr", "{rr} doesn’t report this train’s cars; this is what typically runs on this route.");
  const source = m?.source ? (() => { try { const h = new URL(m.source).hostname.replace(/^www\./, ""); return /wikipedia/.test(h) ? "Wikipedia" : h; } catch { return T("Source"); } })() : null;
  el.innerHTML = `
    <div class="hero train-hero plain-hero model-hero">
      <button type="button" class="link-btn back-link" data-model-back>‹ ${esc(t.backLabel || (t.number ? T("Train {n}", { n: t.number }) : trainTitle(t)))}</button>
      <h2>${esc(m?.model || car.type?.name || T("This car"))}</h2>
      <p class="model-sub">${esc([m?.type, m?.builder].filter(Boolean).join(" · ") || car.type?.name || "")}${car.number && !t.fleet ? ` · ${T("No.")} ${esc(car.number)}` : ""}</p>
      <div class="model-art">${carSvg(c, i, a.color, width, "tsc_m")}</div>
    </div>
    <div class="model-page">
      ${m ? `<dl class="facts wide">${facts(m, ["built", "fleet", "topSpeedMph", "powerHp", "seats", "lengthFt"], unitsOf(t.agency))}</dl>` : ""}
      ${m?.about ? `<p class="model-about">${esc(m.about)}</p>` : ""}
      ${source ? `<p class="model-source">${T("Source:")} <a href="${esc(m.source)}" target="_blank" rel="noopener">${esc(source)}</a></p>` : ""}
      ${c.typical && !t.fleet ? `<div class="model-note"><strong>${T("Car count and type may not be accurate.")}</strong> ${why}${c.summary ? ` ${esc(T("Typical for this route: {summary}.", { summary: c.summary }))}` : ""}</div>` : ""}
    </div>`;
}

function fmtIn(ms) {
  const min = Math.round((ms - Date.now()) / 60000);
  if (min <= 0) return T("now");
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}

// How late, one way everywhere: under five minutes is on time (green); five
// or more is late (orange). Red is kept for a train that isn't running.
const LATE_MIN = 5;
function lateText(min) {
  if (min == null || Number.isNaN(min)) return { text: "", cls: "neutral" };
  if (min < LATE_MIN) return { text: T("On time"), cls: "good" };
  const m = Math.round(min);
  const text = m < 60 ? T("{n} min late", { n: m }) : T("{h} h {m} min late", { h: Math.floor(m / 60), m: m % 60 });
  return { text, cls: "warn" };
}

// A train's status as its feed parser wrote it ("On time", "12 min late",
// "At Yuma"), in the page's language.
function statusLabel(text) {
  if (!text || lang === "en") return text || "";
  let m;
  if ((m = text.match(/^(\d+) min late$/))) return T("{n} min late", { n: m[1] });
  if ((m = text.match(/^(\d+) h (\d+) min late$/))) return T("{h} h {m} min late", { h: m[1], m: m[2] });
  if ((m = text.match(/^Stopped at (.+)$/))) return T("Stopped at {place}", { place: m[1] });
  if ((m = text.match(/^Held at (.+)$/))) return T("Held at {place}", { place: m[1] });
  if ((m = text.match(/^At (.+)$/))) return T("At {place}", { place: m[1] });
  return T(text);
}

// A station's next train: its plate, where it's going, the track as a
// platform-sign badge, and a countdown tile (the clock time beneath).
function departureRow({ id, agency, color, badge, title, operator, sub, time, tz, status, statusCls, inferred, track, likely }) {
  const min = time ? Math.round((time - Date.now()) / 60000) : null;
  const clock = time ? fmtTime(new Date(time).toISOString(), tz) : "";
  const big = min == null ? "—" : min <= 0 ? T("Now") : min < 60 ? `${min}<small>min</small>` : esc(clock);
  const small = min == null ? "" : min < 60 ? clock : T("in {time}", { time: fmtIn(time) });
  const statusHtml = status ? `<span class="status-t ${statusCls}${inferred ? " inferred" : ""}"${inferred ? ` title="${INFERRED_TITLE}"` : ""}>${esc(status)}</span>` : "";
  const platform = track ? `<span class="trk">${esc(T("Track {n}", { n: track }))}</span>`
    : likely ? `<span class="trk likely" title="${esc(likely.title)}" aria-label="${esc(likely.title)}">${esc(T("Track {n}", { n: likely.tracks.join("/") }))}</span>` : "";
  const inner = `<span class="what"><span class="title">${escTitle(title)}</span>
      <span class="dep-meta">${plate(badge, color, "xs")}${operator && operator !== badge ? `<span>${rrLink(agency, operator)}</span>` : ""}${platform}${statusHtml}
        ${sub ? `<span class="dep-line" title="${esc(sub)}">${esc(sub)}</span>` : ""}</span></span>
    <span class="cd${statusCls === "warn" || statusCls === "bad" ? ` ${statusCls}` : ""}${min >= 60 ? " far" : ""}"><strong>${big}</strong>${small ? `<span>${esc(small)}</span>` : ""}</span>`;
  return id
    ? `<button class="dep" data-select="${esc(id)}">${inner}</button>`
    : `<div class="dep">${inner}</div>`;
}

const WHEELCHAIR_ICON = `<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><circle cx="11" cy="4" r="2" fill="currentColor"/><path d="M10 7.5v6h5.5l2.5 5.5M10 10.5h5M7.8 11.3a5.5 5.5 0 1 0 7.7 6.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

// A clock time in a given zone, in the chosen 12- or 24-hour style.
const clockIn = (ms, tz) => {
  try { return dateFormat({ ...clockOptions(), timeZone: tz }).format(new Date(ms)); } catch { return ""; }
};
// The station's local time, when it isn't what the page's times are shown in.
function localTimeNote(st) {
  if (!st.tz || state.timeZone === "station") return "";
  const now = Date.now(), shown = clockIn(now, state.timeZone || undefined), there = clockIn(now, st.tz);
  return there && there !== shown ? T("Local time {time}", { time: there }) : "";
}

function renderStation() {
  const st = state.stations.get(state.station);
  const el = $("train-detail");
  if (!st) return;
  const trains = [...state.trains.values()].filter(inLists);
  const arrivals = state.stationView === "arr";
  const extras = state.stationExtras?.id === st.id ? state.stationExtras : null;

  // Live trains: MBTA predictions where available, then trains on the map
  // that stop here. Departures leave out trains ending here; arrivals leave
  // out trains starting here.
  const rows = [];
  const listed = new Set();
  for (const p of state.predictions || []) {
    const time = arrivals ? p.arr : p.dep;
    if (!time) continue;
    const t = p.trainId && state.trains.get(p.trainId);
    if (t) listed.add(t.id);
    rows.push({
      sort: time,
      html: departureRow({
        id: t?.id, agency: "mbta", color: AGENCIES.mbta.color, badge: p.number || "MBTA",
        operator: AGENCIES.mbta.short,
        title: arrivals && t?.origin ? t.origin : p.headsign || p.route,
        sub: p.route, time, tz: p.tz, status: p.status || "", statusCls: "neutral", track: p.track,
      }),
    });
  }
  for (const d of trainsDue(st, trains)) {
    if (listed.has(d.train.id) || (state.predictions && d.train.agency === "mbta")) continue;
    if (arrivals ? d.originates : d.terminates) continue;
    listed.add(d.train.id);
    const t = d.train, a = AGENCIES[t.agency];
    const time = (arrivals ? d.arr : d.dep) ?? d.time;
    const late = d.here ? { text: T("At station"), cls: "good" } : lateText(d.lateMin);
    const track = d.track || (t.agency === "njt" && extras?.tracks?.get(String(t.number))) || null;
    const likely = track ? null : usualTrack(st, t);
    rows.push({
      sort: time ?? Date.now(),
      likely: Boolean(likely),
      html: departureRow({
        id: t.id, agency: t.agency, color: a.color, badge: t.number || a.short,
        title: (arrivals ? t.origin : t.destination) || trainTitle(t), operator: a.short,
        // Arrivals say where the train is now, for whoever's meeting it.
        sub: arrivals ? (!d.here && whereNow(t, st)) : t.route,
        time, tz: d.tz, status: late.text, statusCls: late.cls, inferred: Boolean(t.inferred) && !d.here,
        track, likely,
      }),
    });
  }
  rows.sort((x, y) => x.sort - y.sort);

  const loading = (st.agencies.includes("mbta") && state.predictions === null) || st.agencies.some(isLoading);
  // Served by: each railroad (opening its page), its lines folded under it
  // (each opening the line's page). Lines come from its timetables and the
  // routes of trains stopping here (Amtrak's, whose stations name no lines);
  // "City Terminal Zone" is an LIRR scheduling zone, not a line riders know.
  const catalog = allLines(), onLines = new Map(); // railroad|line -> { agency, name, running }
  const addLine = (agency, name) => {
    if (!name || name === "City Terminal Zone") return;
    const k = lineKey(name);
    const l = catalog.find((x) => x.agency === agency && sameLine(lineKey(x.name), k)) || { agency, name, running: 0 };
    onLines.set(`${agency}|${lineKey(l.name)}`, l);
  };
  for (const m of st.members) for (const l of m.lines || []) addLine(m.agency, l);
  for (const t of state.trains.values()) if (t.route && t.stops?.some((s) => st.keys.has(s.key))) addLine(t.agency, t.route);
  const lineRow = (l) => {
    return `<li><button type="button" class="rr-line" data-open-line="${esc(l.name)}" data-line-railroad="${l.agency}"><span class="served-name">${lineMark(l.agency, l.name)}<span>${esc(l.name)}</span></span><span class="sub">${l.running ? T("{n} running", { n: l.running }) : T("none running")} ›</span></button></li>`;
  };
  const outHere = unservedHere(st);
  const servedBy = st.members.map((m) => {
    const a = AGENCIES[m.agency];
    const out = outHere.some((d) => d.agency === m.agency);
    const lines = [...onLines.values()].filter((l) => l.agency === m.agency).sort((x, y) => y.running - x.running || x.name.localeCompare(y.name));
    const open = state.servedOpen.has(m.agency);
    const sub = [m.daily ? Tn(m.daily, "{n} train a weekday", "{n} trains a weekday") : a.kind === "intercity" ? T("Intercity trains") : "",
      lines.length ? Tn(lines.length, "{n} line", "{n} lines") : ""].filter(Boolean).join(" · ");
    const name = `<span class="country-swatch" style="background:${a.color}"></span><span><strong>${esc(a.name)}</strong>${sub || out ? `<br><span class="sub">${out ? `<span class="sb-out">${T("No trains right now")}</span>${sub ? " · " : ""}` : ""}${esc(sub)}</span>` : ""}</span>`;
    return `<li class="sb${open ? " open" : ""}">
      <div class="sb-row">
        <button type="button" class="sb-toggle" data-railroad="${m.agency}">${name}${lines.length ? "" : '<span class="sb-go">›</span>'}</button>
        ${lines.length ? `<button type="button" class="sb-fold" data-served-toggle="${m.agency}" aria-expanded="${open}" aria-label="${esc(`${a.name}: ${T("Lines")}`)}" title="${esc(T("Lines"))}"><svg class="chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>` : ""}
      </div>
      ${open ? `<ul class="sb-lines">${lines.map(lineRow).join("")}</ul>` : ""}
    </li>`;
  }).join("");
  const local = localTimeNote(st);
  const access = st.access === 1 ? `<span class="access yes">${WHEELCHAIR_ICON}${T("Step-free access")}</span>`
    : st.access === 0 ? `<span class="access no">${WHEELCHAIR_ICON}${T("Not step-free")}</span>` : "";

  const liftsOut = extras?.lifts?.lifts.some((l) => l.out);
  const liftsHtml = liftsSection(extras?.lifts);
  // The station symbol, as tall as the name's capitals; the city is the
  // scrolled bar's second line only (fillPageBar).
  const hero = `<div class="hero station-hero" data-bar-sub="${esc(st.place || "")}">
      <div class="station-title"><h2><svg viewBox="4 2 16 19" role="img" aria-label="${T("Station")}"><path fill="currentColor" d="M12 2c4 0 8 .5 8 4v9.5a3.5 3.5 0 0 1-3.5 3.5l1.5 1.5v.5h-2l-2-2h-4l-2 2H6v-.5L7.5 19A3.5 3.5 0 0 1 4 15.5V6c0-3.5 4-4 8-4Zm0 2c-3.5 0-5.5.5-6 1.5V10h12V5.5C17.5 4.5 15.5 4 12 4ZM7.5 13a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm9 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z"/></svg><span>${esc(st.name)}</span></h2>
        ${local || access ? `<p class="station-facts">${local ? `<span>${esc(local)}</span>` : ""}${access}</p>` : ""}</div>
      ${outHere.map((d) => `<div class="oos-note" style="--c:${AGENCIES[d.agency].color}">${d.buses ? BUS_ICON : NO_SERVICE_ICON}
        <span><strong>${rrText(d.agency, "railroad", "No {railroad} trains here right now")}</strong><span>${esc(d.header)}</span></span></div>`).join("")}
      ${worksNote(st)}
    </div>`;
  renderParts(el, `station:${st.id}`, [hero,
    liftsOut ? liftsHtml : "",
    nextTrainsSection(rows, arrivals, loading),
    noticesBlock(extras?.notices || [], null, T("Station notices")),
    rrSection("served", T("Served by"), st.members.length, `<ul class="served-by">${servedBy}</ul>`),
    atStation(st, extras),
    liftsOut ? "" : liftsHtml]);
}

// Construction at a station: one piece is a note that opens its page; more
// are one line with their count, which unfolds to a row for each.
function worksNote(st) {
  const here = worksAt(st);
  if (!here.length) return "";
  const title = esc(T(here.some((w) => workPlaces.get(w.id)?.kind === "station") ? "Construction here, trains running" : "Construction on this stretch, trains running"));
  const go = '<span class="sb-go" aria-hidden="true">›</span>';
  if (here.length === 1) return `<button type="button" class="oos-note work-note" data-work="${esc(here[0].id)}">${CONE_ICON}
        <span><strong>${title}</strong><span>${esc(here[0].header)}</span></span>${go}</button>`;
  const open = state.worksOpen === st.id;
  return `<div class="works${open ? " open" : ""}"><button type="button" class="oos-note work-note works-toggle" data-works-toggle aria-expanded="${open}">${CONE_ICON}
        <span><strong>${title}</strong></span><span class="rr-count">${here.length}</span><svg class="chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      ${open ? `<ul>${here.map((w) => `<li><button type="button" class="works-row" data-work="${esc(w.id)}"><span>${esc(w.header)}</span>${go}</button></li>`).join("")}</ul>` : ""}</div>`;
}

// Where an arriving train is now: standing at a station, or its next stop.
function whereNow(t, st) {
  const at = t.stops?.find((s) => s.here) || (t.statusText?.startsWith("At ") && { name: t.statusText.slice(3) });
  if (at && !st.names.has(norm(at.name))) return T("now at {place}", { place: at.name });
  const next = t.stops?.find((s) => s.status === "next")?.name || t.nextStop;
  if (!next) return "";
  return st.names.has(norm(next)) ? T("coming here next") : T("next stop {place}", { place: next });
}

// Usual tracks: at the big terminals a track goes up only minutes before a
// train leaves. The relay notes the tracks posted there every day (GET
// /tracks/:railroad/:stop); until a train's real one is posted, its row
// shows the track it has used on most of its recent days, dashed.
// Amtrak's are noted at New York Penn, Newark Penn and Boston South.
const USUAL_TRACK_STOPS = { lirr: ["237", "349", "241", "102"], mnr: ["1"], njt: ["NY", "HB", "NP", "SE"], amtrak: ["NYP", "NWK", "BOS"] };
const usualTracks = new Map(); // "railroad:stop" -> { at, trains: { number: [[track, days], ...] } }
const usualStop = (m) => (m.agency === "njt" ? m.code : m.id);
function loadUsualTracks(st) {
  if (!RELAY) return;
  for (const m of st.members) {
    const stop = usualStop(m), key = `${m.agency}:${stop}`, had = usualTracks.get(key);
    if (!USUAL_TRACK_STOPS[m.agency]?.includes(stop) || (had && Date.now() - had.at < 30 * 60 * 1000)) continue;
    usualTracks.set(key, { at: Date.now(), trains: had?.trains || {} }); // asked; not again for a while
    fetch(`${RELAY.replace(/\/$/, "")}/tracks/${m.agency}/${encodeURIComponent(stop)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!json?.trains) return;
        usualTracks.set(key, { at: Date.now(), trains: json.trains });
        if (state.station === st.id) renderDetail();
      })
      .catch(() => {});
  }
}
// One track it has used on at least 60% of its last days (three or more), or
// two between them on 80%.
function usualTrack(st, t) {
  const m = t.number && st.members.find((x) => x.agency === t.agency);
  const days = m && usualTracks.get(`${m.agency}:${usualStop(m)}`)?.trains?.[String(t.number)];
  if (!days) return null;
  const of = days.reduce((sum, [, n]) => sum + n, 0);
  if (of < 3) return null;
  const [a, b] = days;
  if (a[1] / of >= 0.6) {
    return { tracks: [a[0]], title: T("Not posted yet. Usually track {track}: {n} of its last {of} days.", { track: a[0], n: a[1], of }) };
  }
  if (b && (a[1] + b[1]) / of >= 0.8) {
    const two = [a[0], b[0]].sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));
    return { tracks: two, title: T("Not posted yet. Usually track {a} or {b}: {n} of its last {of} days.", { a: two[0], b: two[1], n: a[1] + b[1], of }) };
  }
  return null;
}

// At the station: what it has, from OpenStreetMap (data/amenities.json,
// scripts/build_amenities.py) and, live, the MBTA's own facilities; and its
// street address (Amtrak's), opening a map.
let amenitiesData = null;
function amenities() {
  if (!amenitiesData) {
    amenitiesData = {};
    fetch("data/amenities.json?v=dev").then((r) => r.json()).then((d) => {
      amenitiesData = d;
      if (state.station) renderDetail();
    }).catch((err) => console.warn("amenities", err));
  }
  return amenitiesData;
}
const AMENITY_ROW_ICON = {
  ticket: '<path d="M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4zM14 7v10" stroke-dasharray="2 2"/>',
  machine: '<path d="M7 3h10v18H7zM10 7h4M10 11h4M10 17h4"/>',
  restroom: '<path d="M7 7.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM17 7.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM5 20v-6H4l1-5h4l1 5H9v6M15 20v-9h4v9M12 3v18"/>',
  elevator: '<path d="M5 3h14v18H5zM9 9l3-3 3 3M9 15l3 3 3-3"/>',
  parking: '<path d="M5 3h14v18H5zM10 17V7h3a3 3 0 0 1 0 6h-3"/>',
  bike: '<path d="M6 18a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM18 18a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 15l4-7h5l3 7M10 8l2 7h-6"/>',
  share: '<path d="M6 18a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM18 18a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 15l4-7h5l3 7M15 4h3"/>',
  taxi: '<path d="M5 16l1.5-5h11l1.5 5M4 16h16v3H4zM9 8h6l-1-3h-4z"/>',
  food: '<path d="M7 3v8a2 2 0 0 0 2 2v8M5 3v5m4-5v5M17 21V3c-2 1-3 3.5-3 7 0 1.7.9 3 3 3"/>',
};
function atStation(st, extras) {
  const all = amenities(), f = extras?.facilities, address = extras?.address;
  // Every railroad's stop here, combined.
  const o = {};
  for (const m of st.members) {
    const x = all[`${m.agency}:${m.id}`];
    if (!x) continue;
    for (const [k, v] of Object.entries(x)) o[k] = typeof v === "number" && k !== "pr" ? Math.max(o[k] ?? 0, v) : v;
  }
  const rows = [];
  const row = (icon, label, detail = "") => rows.push(`<li><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${AMENITY_ROW_ICON[icon]}</svg><span>${esc(T(label))}</span>${detail ? `<span class="am-detail">${esc(detail)}</span>` : ""}</li>`);
  if (f?.ticketWindow || o.k) row("ticket", "Ticket office");
  const machines = f?.machines || o.v;
  if (machines) row("machine", machines === 1 ? "Ticket machine" : "Ticket machines", machines > 1 ? `${machines}` : "");
  if (o.w) row("restroom", "Restrooms");
  const elevators = f?.elevators || o.e;
  if (elevators) row("elevator", elevators === 1 ? "Elevator" : "Elevators", elevators > 1 ? `${elevators}` : "");
  const lot = f?.parking?.[0];
  if (lot || o.p != null) {
    const spaces = lot?.spaces || o.p;
    const fee = lot && (lot.fee.match(/Daily Max:\s*\$\d+/i)?.[0].replace(/Daily Max:\s*/i, "") || lot.fee.match(/\$\d+(\.\d\d)?/)?.[0]);
    row("parking", o.pr ? "Park and ride" : "Parking", [spaces ? T("{n} spaces", { n: spaces.toLocaleString(locale) }) : "", fee ? T("{fee} a day", { fee }) : ""].filter(Boolean).join(" · "));
  }
  const bikes = f?.bikes || o.b;
  if (f?.bikes || o.b != null) row("bike", "Bike parking", bikes ? T("{n} spaces", { n: bikes }) : "");
  if (o.s) row("share", "Bike share");
  if (o.x) row("taxi", "Taxi stand");
  if (o.f) row("food", "Places to eat nearby", `${o.f}`);
  if (!rows.length && !address) return "";
  const map = address && `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
  return rrSection("at-station", T("At the station"), null, `${rows.length ? `<ul class="amenities">${rows.join("")}</ul>` : ""}
    ${address ? `<a class="st-address" href="${esc(map)}" target="_blank" rel="noopener"><span>${esc(address)}</span><span aria-hidden="true">↗</span></a>` : ""}
    ${rows.length ? `<p class="estimate-note">${T(f ? "From the MBTA and OpenStreetMap; may be incomplete." : "From OpenStreetMap; may be incomplete.").replace("OpenStreetMap", '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>')}</p>` : ""}`);
}

// Elevators and escalators (js/lifts.js): any that are out first, with when
// they went out and when they're due back; the working ones folded into one
// line that opens to the list. Shown above the next trains while something's
// out, at the bottom of the page otherwise.
const ESCALATOR_ICON = '<path d="M3 19h4l9-11h5M3 19v2h18V8"/>';
function liftsSection(data) {
  if (!data?.lifts.length) return "";
  const out = data.lifts.filter((l) => l.out), working = data.lifts.filter((l) => !l.out);
  const when = (ms) => {
    if (!ms) return "";
    const d = new Date(ms), today = new Date().toDateString() === d.toDateString();
    return today ? fmtTime(d.toISOString()) : dateFormat({ month: "short", day: "numeric" }).format(d);
  };
  const icon = (l) => `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${l.kind === "escalator" ? ESCALATOR_ICON : AMENITY_ROW_ICON.elevator}</svg>`;
  const what = (l) => T(l.kind === "escalator" ? "Escalator" : "Elevator");
  const outRow = (l) => {
    const sub = [l.since ? T("Out since {time}", { time: when(l.since) }) : T("Out of service"),
      l.until && l.until > Date.now() ? T("due back {time}", { time: when(l.until) }) : "", l.note].filter(Boolean).join(" · ");
    return `<li class="lift out">${icon(l)}<span class="lift-what"><strong>${esc(l.name)}</strong><span class="lift-sub">${esc(`${what(l)} · ${sub}`)}</span></span></li>`;
  };
  const workingRows = working.map((l) => `<li class="lift">${icon(l)}<span class="lift-what"><span>${esc(l.name)}</span><span class="lift-sub">${esc(what(l))}</span></span></li>`).join("");
  // (A toggle the page remembers, not <details>: the page redraws every 30 seconds.)
  const open = state.liftsOpen;
  const summary = !working.length ? ""
    : `<div class="lifts-ok${open ? " open" : ""}"><button type="button" class="lifts-ok-toggle" data-lifts-toggle aria-expanded="${open}"><span class="lift-dot" aria-hidden="true"></span>${esc(out.length ? Tn(working.length, "{n} other working", "{n} others working") : Tn(working.length, "{n} working", "All {n} working"))}</button>${open ? `<ul class="amenities lifts">${workingRows}</ul>` : ""}</div>`;
  const source = data.outagesOnly
    ? T("From {source}, which reports only what's out of service.", { source: data.source.map((x) => T(x)).join(T(" and ")) })
    : T("From {source}.", { source: data.source.map((x) => T(x)).join(T(" and ")) });
  return rrSection("lifts", T("Elevators and escalators"), out.length || null, `${out.length ? `<ul class="amenities lifts">${out.map(outRow).join("")}</ul>` : ""}
    ${summary}
    <p class="estimate-note">${esc(source)}</p>`);
}

// ---------- Railroad and line pages ----------
// From the i beside each railroad: the map frames its network and lights up
// its track; the page shows how its trains are doing, its lines, its fleet
// and where the data comes from. Each line has a page of its own, with just
// its track lit up.

function openRailroad(id, { fly = true, line = null } = {}) {
  if (!AGENCIES[id]) return;
  needData(id); // its stations, abroad
  if (state.hidden.has(id)) {
    state.hidden.delete(id);
    store.set("tt-hidden", [...state.hidden]);
    redraw();
    redrawStations();
    redrawRail();
  }
  remember(line ? { kind: "line", id: `${id}|${line}`, agency: id, name: line } : { kind: "railroad", id, agency: id, name: AGENCIES[id].name });
  clearInterval(predictionTimer);
  leavePage({ railroad: id, line: line || null });
  Object.assign(state, { selected: null, station: null, predictions: null, car: null, railroad: id, line, work: null });
  focusCache.key = null;
  syncBack();
  setFollow(false);
  setUrlSelection();
  applySelectionFilter();
  showDetailView(true);
  renderAll();
  if (fly) frameFocus();
  if (isPhone) setSheet("");
}
const openLine = (id, name, opts = {}) => openRailroad(id, { ...opts, line: name });

// "Framingham / Worcester Line" and "Framingham/Worcester Line" are one line,
// and a timetable's "Franklin / Foxboro Line" is the "Franklin Line" (short
// names like "S Line" must match exactly). Any script's letters count, so a
// Greek or Hebrew line name isn't empty.
const lineKey = (l) => fold(l).replace(/\bline\b/g, "").replace(/[^\p{L}\p{N}]/gu, "");
const sameLine = (x, y) => x === y || (Math.min(x.length, y.length) >= 5 && (x.includes(y) || y.includes(x)));
const onLine = (t, name) => Boolean(t.route) && lineKey(t.route) === lineKey(name);

// Every railroad's lines, for search: from its stations' timetables and the
// routes its trains report (a timetable's longer name for a running line
// folds into it), with how many trains are on each.
// The catalog is worked out from every train and every station, so it's
// kept from one feed refresh to the next (the trains are a new Map each
// refresh) and until the stations arrive.
let linesCatalog = null, linesCatalogOf = null, linesCatalogStations = null;
function allLines() {
  if (linesCatalog && linesCatalogOf === state.trains && linesCatalogStations === state.stations) return linesCatalog;
  linesCatalogOf = state.trains;
  linesCatalogStations = state.stations;
  const out = linesCatalog = [];
  for (const id of Object.keys(AGENCIES)) {
    const lines = new Map(); // key -> { name, running }
    for (const t of state.trains.values()) {
      if (t.agency !== id || !t.route) continue;
      const k = lineKey(t.route);
      if (!lines.has(k)) lines.set(k, { name: t.route, running: 0 });
      lines.get(k).running++;
    }
    for (const st of state.stations.values()) {
      for (const m of st.members) {
        if (m.agency !== id) continue;
        for (const l of m.lines || []) {
          const k = lineKey(l);
          if (!l || l === "City Terminal Zone" || lines.has(k) || [...lines].some(([r, x]) => x.running && sameLine(k, r))) continue;
          lines.set(k, { name: l, running: 0 });
        }
      }
    }
    for (const l of lines.values()) out.push({ agency: id, ...l });
  }
  return out;
}

// Railroads with one line (SunRail, ACE, Brightline): their line's page
// would only repeat the railroad's. Counted from their stations' timetables.
const lineCounts = new Map();
function singleLine(agency) {
  if (!lineCounts.has(agency) && state.stations.size) {
    const names = new Set();
    for (const st of state.stations.values()) for (const m of st.members) if (m.agency === agency) for (const l of m.lines || []) names.add(lineKey(l));
    lineCounts.set(agency, names.size);
  }
  return (lineCounts.get(agency) ?? 2) <= 1;
}

// A line's own color where its trains carry one (GO's, MBTA's), else its
// railroad's.
const lineColor = (id, name) => lineColorOf(id, name);

// Each line's own color: its railroad's timetable (data/linecolors.json, from
// scripts/build_linecolors.py), else the one its running trains carry, else
// its railroad's.
let lineColorsData = {}, lineColorsDataAsked = false; // and the regions' (addRegion)
function lineColors() {
  if (!lineColorsDataAsked) {
    lineColorsDataAsked = true;
    fetch("data/linecolors.json?v=dev").then((r) => r.json()).then((d) => {
      lineColorsData = { ...d, ...lineColorsData };
      renderAll();
    }).catch((err) => console.warn("line colors", err));
  }
  return lineColorsData;
}
// Each line's color is looked up once per feed refresh: the answer holds
// until the trains or the timetable colors change.
let lineColorCache = null;
function lineColorOf(agency, name) {
  const colors = lineColors();
  if (lineColorCache?.trains !== state.trains || lineColorCache.colors !== colors) lineColorCache = { trains: state.trains, colors, of: new Map() };
  const key = `${agency}|${name}`;
  let color = lineColorCache.of.get(key);
  if (color !== undefined) return color;
  const own = colors[agency] || {}, k = lineKey(name);
  const hit = own[name] || Object.entries(own).find(([n]) => sameLine(lineKey(n), k))?.[1];
  color = hit || [...state.trains.values()].find((t) => t.agency === agency && t.routeColor && t.route && sameLine(lineKey(t.route), k))?.routeColor
    || AGENCIES[agency]?.color || "#8d95a3";
  lineColorCache.of.set(key, color);
  return color;
}
// The mark beside a line's name: a short stretch of line in its color.
const lineMark = (agency, name) => `<span class="line-mark" style="--c:${lineColorOf(agency, name)}" aria-hidden="true"></span>`;

// The open page's trains: the railroad's, or the line's.
function focusTrains() {
  const { railroad: id, line } = state;
  return [...state.trains.values()].filter((t) => t.agency === id && (!line || onLine(t, line)));
}
function lineStations(id, name) {
  const k = lineKey(name);
  const listed = [...state.stations.values()].filter((st) => st.members.some((m) => m.agency === id && (m.lines || []).some((l) => sameLine(lineKey(l), k))));
  if (listed.length) return listed;
  // Railroads whose station lists don't name lines (Amtrak): the stops of
  // the line's train with the most of them.
  const longest = focusTrains().filter((t) => onLine(t, name)).sort((x, y) => (y.stops?.length || 0) - (x.stops?.length || 0))[0];
  return [...new Set((longest?.stops || []).map((s) => state.stationOfKey?.get(s.key)).filter(Boolean))].map((sid) => state.stations.get(sid)).filter(Boolean);
}

// Places along a line in order: from the one farthest from the middle, each
// next the nearest one left.
function orderAlong(items, posOf) {
  if (items.length < 3) return items;
  const P = items.map(posOf);
  const mid = { lon: P.reduce((s, p) => s + p.lon, 0) / P.length, lat: P.reduce((s, p) => s + p.lat, 0) / P.length };
  const kx = Math.cos((mid.lat * Math.PI) / 180);
  const d = (p, q) => Math.hypot((p.lon - q.lon) * kx, p.lat - q.lat);
  let start = 0;
  P.forEach((p, i) => { if (d(p, mid) > d(P[start], mid)) start = i; });
  const order = [start], left = new Set(P.keys());
  left.delete(start);
  while (left.size) {
    const last = P[order[order.length - 1]];
    let best = -1;
    for (const j of left) if (best < 0 || d(last, P[j]) < d(last, P[best])) best = j;
    order.push(best);
    left.delete(best);
  }
  return order.map((i) => items[i]);
}

// A line's stations in the order its trains stop at them: the longest stop
// list running now, with other trains' stops (a branch, a short turn) fitted
// in beside their neighbors. A station the timetable also lists on another
// line counts only if one of this line's trains stops there now (MBTA lists
// Fairmount stations under the Providence Line for detours); the rest go
// where they add the least distance. The busiest end comes first. With no
// train running, by position along the line.
function orderedLineStations(id, name) {
  const all = lineStations(id, name), k = lineKey(name);
  const runs = focusTrains().filter((t) => onLine(t, name))
    .map((t) => [...new Set((t.stops || []).map((s) => state.stationOfKey?.get(s.key)).filter(Boolean))])
    .filter((r) => r.length > 1).sort((x, y) => y.length - x.length);
  const inRuns = new Set(runs.flat());
  const ownOnly = (st) => !st.members.some((m) => m.agency === id && (m.lines || []).some((l) => !sameLine(lineKey(l), k)));
  const extra = all.filter((st) => !inRuns.has(st.id) && ownOnly(st));
  if (!runs.length) return orderAlong(extra.length > 1 ? extra : all, stationPos);
  const order = [...runs[0]];
  for (let run of runs.slice(1)) {
    // Run it the same way as the order so far.
    const known = run.filter((sid) => order.includes(sid));
    if (known.length > 1 && order.indexOf(known[0]) > order.indexOf(known[known.length - 1])) run = [...run].reverse();
    run.forEach((sid, i) => {
      if (order.includes(sid)) return;
      const prev = run.slice(0, i).reverse().find((x) => order.includes(x));
      const next = run.slice(i + 1).find((x) => order.includes(x));
      if (prev) order.splice(order.indexOf(prev) + 1, 0, sid);
      else if (next) order.splice(order.indexOf(next), 0, sid);
      else order.push(sid);
    });
  }
  // Stations no train is stopping at now: wherever they lengthen the line least.
  const pos = (sid) => stationPos(state.stations.get(sid));
  const d = (p, q) => Math.hypot((p.lon - q.lon) * Math.cos((p.lat * Math.PI) / 180), p.lat - q.lat);
  for (const st of extra) {
    const p = stationPos(st);
    let best = 0, cost = d(p, pos(order[0]));
    for (let i = 1; i <= order.length; i++) {
      const c = i === order.length ? d(pos(order[i - 1]), p)
        : d(pos(order[i - 1]), p) + d(p, pos(order[i])) - d(pos(order[i - 1]), pos(order[i]));
      if (c < cost) { cost = c; best = i; }
    }
    order.splice(best, 0, st.id);
  }
  const daily = (sid) => state.stations.get(sid)?.members.find((m) => m.agency === id)?.daily || 0;
  if (daily(order[order.length - 1]) > daily(order[0])) order.reverse();
  return order.map((sid) => state.stations.get(sid)).filter(Boolean);
}

// The track to light up: the railroad's whole network, or the line's, traced
// along the rails between the stops its running trains make and between its
// stations in order.
const focusCache = { key: null, features: [] };
function focusFeatures() {
  const { railroad: id, line } = state;
  if (!id || !state.railGeo) return [];
  // The line's color arrives with its trains, so it's part of the key.
  const color = line ? lineColor(id, line) : AGENCIES[id].color;
  const key = `${id}|${line || ""}|${color}`;
  if (focusCache.key === key) return focusCache.features;
  const props = { color };
  const features = line
    ? lineTrack(id, line).map((coordinates) => ({ type: "Feature", geometry: { type: "LineString", coordinates }, properties: props }))
    : state.railGeo.features.filter((f) => !f.properties.h && [f.properties.a, f.properties.b, f.properties.c].includes(id))
      .map((f) => ({ type: "Feature", geometry: f.geometry, properties: props }));
  if (features.length) Object.assign(focusCache, { key, features }); // else the rail index may not be ready yet
  return features;
}
function lineTrack(id, name) {
  const rail = state.rail;
  if (!rail) return [];
  const seqs = focusTrains().map((t) => (t.stops || []).map((s) => state.stopPos.get(s.key)).filter(Boolean)).filter((s) => s.length > 1);
  seqs.push(orderedLineStations(id, name).map(stationPos)); // stretches no train is on now
  const done = new Set(), out = [];
  for (const seq of seqs) {
    for (let i = 1; i < seq.length; i++) {
      const p = [seq[i - 1].lon, seq[i - 1].lat], q = [seq[i].lon, seq[i].lat];
      const k = [p, q].map((x) => x.map((v) => v.toFixed(4)).join()).sort().join("|");
      if (done.has(k)) continue;
      done.add(k);
      const path = rail.route(rail.snap(p, 1500, id), rail.snap(q, 1500, id), id);
      if (path?.coords.length > 1) out.push(path.coords);
      // Track newer than the map's rail data (South Shore's Monon Corridor):
      // a straight line between neighboring stations, so the line still shows.
      else if (Math.hypot((p[0] - q[0]) * 85, (p[1] - q[1]) * 111) < 25) out.push([p, q]);
    }
  }
  return out;
}

// Light up the open page's track (or clear it).
function applyFocus() {
  map.getSource("focus")?.setData({ type: "FeatureCollection", features: focusFeatures() });
}

// The lit-up track, stations and trains, framed beside the panel.
function frameFocus() {
  const { railroad: id, line } = state;
  const b = new maplibregl.LngLatBounds();
  for (const f of focusFeatures()) {
    const g = f.geometry;
    for (const c of g.type === "LineString" ? g.coordinates : g.coordinates.flat()) b.extend(c);
  }
  const stations = line ? lineStations(id, line) : [...state.stations.values()].filter((st) => st.agencies.includes(id));
  for (const st of stations) b.extend([stationPos(st).lon, stationPos(st).lat]);
  for (const t of focusTrains()) if (Number.isFinite(t.lat)) b.extend([t.lon, t.lat]);
  if (b.isEmpty()) return;
  frameBounds(b, 11);
}
// Frames a box in the part of the map the panel (or a phone's sheet) leaves
// free. The map's own padding is that part already (syncMapPadding), and
// fitBounds adds its padding to the map's, so only a margin is passed here:
// passing the panel's width again framed a railroad in what was left of
// the right half of the window, zoomed far out and off to one side.
function frameBounds(b, maxZoom) {
  map.stop(); // whatever was moving the map gives way
  syncMapPadding(); // the panel as it is now, should it have just opened
  let padding = { top: 56, right: 48, bottom: 48, left: 48 };
  // Where the margins leave no room to fit it, use smaller ones (else the map
  // wouldn't move at all).
  if (!map.cameraForBounds(b, { padding })) padding = { top: 12, right: 12, bottom: 12, left: 12 };
  map.fitBounds(b, { padding, maxZoom, duration: 900 });
}

// A page section under a heading that folds it away (with its count, so a
// folded section still says something).
function rrSection(key, title, count, body, aside = "") {
  const open = !state.rrCollapsed.has(key);
  return `<section class="rr-sec${open ? "" : " collapsed"}">
    ${aside ? `<div class="deps-head">` : ""}<h3 class="section-title"><button type="button" class="notices-toggle" data-rr-section="${key}" aria-expanded="${open}">
      ${esc(title)}${count == null ? "" : ` <span class="rr-count">${count}</span>`}
      <svg class="chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button></h3>${aside ? `${open ? aside : ""}</div>` : ""}
    ${open ? body : ""}
  </section>`;
}

// A section that always stays open: its heading and count, then its body.

// A stand-in train for a line's typical consist (or, given one car's number,
// the consist that car runs in), so its cars draw and open model pages like
// a live train's.
const fleetTrain = (id, route, number) => ({ id: `fleet:${id}:${route || ""}:${number || ""}`, agency: id, route: route || null,
  number: null, fleet: true, backLabel: state.line || AGENCIES[id].name, cars: number ? { numbers: [number], complete: false } : null, stops: null });

// The model page for a car tapped in a page's fleet.
function fleetModelPage(id, el) {
  // A car seen on a running train is drawn from that train, while it runs.
  const live = state.car.train && state.trains.get(state.car.train);
  return renderModelPage(live ? { ...live, fleet: true, backLabel: state.line || AGENCIES[id].name } : fleetTrain(id, state.car.fleet, state.car.number), el);
}

// Every car type running on these lines: from their typical trains, the
// trains running now (Amtrak's equipment goes by train, not line) and, for a
// whole railroad, its fleet roster. Each is drawn once and opens its model
// page; locomotives first, then powered cars, then coaches.
function equipmentList(id, lineNames, trains, roster) {
  const a = AGENCIES[id], kinds = new Map(); // type key -> { route, number, trainId, i, c }
  const add = (c, from) => c?.cars.forEach((car, i) => {
    const k = car.type?.key;
    if (k && !kinds.has(k)) kinds.set(k, { ...from, i, c });
  });
  for (const name of lineNames.length ? lineNames : [null]) add(consistOf(fleetTrain(id, name)), { route: name });
  for (const t of trains) add(consistOf(t), { route: t.route, trainId: t.id });
  if (roster) {
    for (const { number } of fleetSamples(id)) add(consistOf(fleetTrain(id, lineNames[0] ?? null, number)), { route: lineNames[0] ?? null, number });
  }
  const rank = (k) => ({ diesel: 0, electric: 0, emu: 1 })[kinds.get(k).c.cars[kinds.get(k).i].type.kind] ?? 2;
  const html = [...kinds.keys()].sort((x, y) => rank(x) - rank(y)).map((k) => {
    const { route, number, trainId, i, c } = kinds.get(k);
    const m = modelOf(c, i), car = c.cars[i];
    name = m?.model || car.type?.name || T("Car");
    return `<button class="rr-car" data-fleet-car data-route="${esc(route || "")}" data-number="${esc(number || "")}" data-train="${esc(trainId || "")}" data-i="${i}">
      ${carSvg(c, i, a.color, 128, `tsc_f${idToken(k)}`)}
      <span class="title" title="${esc(name)}">${esc(name)}</span>${m?.type ? `<span class="sub">${esc(m.type)}</span>` : ""}
    </button>`;
  }).join("");
  return { html, count: kinds.size };
}

// How a railroad's trains are doing, in a line: "11 trains running, all on
// time" or "11 trains running, 2 late". Late is what each train's own status
// calls late; a feed that reports no delays gets the count alone.
function trainsLine(trains, loading) {
  if (loading) return `<p class="rr-now" aria-busy="true"><span class="sk" aria-label="${T("Loading")}"></span></p>`;
  const n = trains.length, known = trains.filter((t) => t.delayMin != null);
  const late = known.filter((t) => t.delayMin >= LATE_MIN).length;
  const how = late ? (n === 1 ? T("late") : T("{n} late", { n: late }))
    : !known.length ? "" : n === 1 ? T("on time") : known.length === n ? T("all on time") : T("{n} on time", { n: known.length });
  return `<p class="rr-now${late ? " warn" : how ? " good" : ""}"><strong>${n ? Tn(n, "{n} train running", "{n} trains running") : T("No trains running")}</strong>${how ? `, ${how}` : ""}</p>`;
}

const statTile = (n, label, cls = "") => `<div class="rr-stat ${cls}"><strong>${n}</strong><span>${label}</span></div>`;
function trainStats(trains, loading = false) {
  // Until the railroad's feed has answered, its numbers aren't known: the
  // tiles shimmer rather than say "0 trains running".
  if (loading) return `<div class="rr-stats" aria-busy="true">${[T("trains running"), T("on time"), T("over 5 min late")].map((l) => `<div class="rr-stat"><strong><span class="sk sk-stat" aria-label="${T("Loading")}"></span></strong><span>${l}</span></div>`).join("")}</div>`;
  const late = trains.filter((t) => t.delayMin > 5).length;
  const onTime = trains.filter((t) => t.delayMin != null && t.delayMin <= 5).length;
  // A feed that reports no delays (Metra's) can't say what's on time or late.
  const delays = !trains.length || onTime + late > 0;
  return `<div class="rr-stats">
      ${statTile(trains.length, T(trains.length === 1 ? "train running" : "trains running"))}
      ${delays ? `${statTile(onTime, T("on time"), "good")}
      ${statTile(late, T("over 5 min late"), late ? "warn" : "")}` : statTile("—", T("no delay data"), "wide")}
    </div>`;
}
// Placeholder rows, shimmering while a railroad's feed is still loading.
const skeletonRows = (n = 3) => Array.from({ length: n }, (_, i) =>
  `<div class="sk-row" aria-hidden="true"><span class="sk sk-plate"></span><span class="sk-lines"><span class="sk" style="width:${[62, 48, 70][i % 3]}%"></span><span class="sk sk-sub" style="width:${[38, 30, 44][i % 3]}%"></span></span><span class="sk sk-end"></span></div>`).join("");
const isLoading = (agency) => state.sourceStatus[SOURCES.find((s) => s.agencies.includes(agency))?.id]?.status === "loading";
// A railroad's feed asked for (or about to be, on a page opened from a link
// before the feeds start) and not yet answered: nothing is known of its
// trains, which isn't the same as none running.
function awaitingFeed(agency) {
  const src = SOURCES.find((s) => s.agencies.includes(agency));
  if (!src) return false;
  const st = state.sourceStatus[src.id];
  // ("idle": not asked for while nothing of it was on screen; a page of its
  // own asks for it at the next poll.)
  return st ? (st.status === "loading" || st.status === "idle") && !st.at : sourceAvailability(src).ok;
}

// The trains running on a line now, for its page.
function runningList(a, trains, loading = false) {
  if (loading) return `<div class="rr-trains" aria-busy="true">${skeletonRows()}</div>`;
  const running = [...trains].sort((x, y) => String(x.number).localeCompare(String(y.number), undefined, { numeric: true }));
  return `<div class="rr-trains">${running.length ? running.slice(0, 40).map((t) => `<button class="result" data-select="${esc(t.id)}">
        ${plate(t.number || a.short, a.color, "sm")}
        <span><span class="title">${esc(t.destination ? T("to {place}", { place: t.destination }) : trainTitle(t))}</span><br><span class="sub">${esc(t.nextStop ? T("next {place}", { place: t.nextStop }) : "")}</span></span>
        ${statusSpan(t, "status") || "<span></span>"}
      </button>`).join("") + (running.length > 40 ? `<p class="sub">${T("and {n} more", { n: running.length - 40 })}</p>` : "")
      : `<p class="empty">${esc(T("None of its trains are running right now."))}</p>`}</div>`;
}

// A line's stations, on the same board as a train's stops.
function lineBoard(list) {
  return `<div class="stops-scroll train-board no-times">
    <ol class="stops">${list.map((st) => `<li class="link" data-station="${esc(st.id)}" role="button" tabindex="0" title="${esc(T("{name} station", { name: st.name }))}">
      <span class="stop-dot" aria-hidden="true"></span><span>${esc(st.name)}</span></li>`).join("")}</ol>
  </div>`;
}

function renderRailroad() {
  if (state.line) return renderLine();
  const id = state.railroad, a = AGENCIES[id], el = $("train-detail");
  if (state.car?.page && state.car.fleet != null) return fleetModelPage(id, el);
  const src = SOURCES.find((s) => s.agencies.includes(id));
  const avail = src ? sourceAvailability(src) : { ok: false };
  const status = state.sourceStatus[src?.id];
  const trains = focusTrains();
  const loading = !trains.length && awaitingFeed(id);
  const estimated = trains.filter((t) => t.estimated).length;
  const stations = [...state.stations.values()].filter((st) => st.agencies.includes(id));

  // Lines: from its stations' timetables and the routes its trains report.
  const lines = new Map(); // key -> { name, running }
  for (const st of stations) {
    for (const m of st.members) {
      if (m.agency !== id) continue;
      for (const l of m.lines || []) if (l && l !== "City Terminal Zone" && !lines.has(lineKey(l))) lines.set(lineKey(l), { name: l, running: 0 });
    }
  }
  // A railroad whose timetable names one line runs every train on it,
  // whatever service its trains report (Caltrain's "Local Weekend").
  const only = lines.size === 1 ? [...lines.keys()][0] : null;
  for (const t of trains) {
    if (!t.route) continue;
    const k = only || lineKey(t.route);
    if (!lines.has(k)) lines.set(k, { name: t.route, running: 0 });
    lines.get(k).running++;
  }
  // A timetable's longer name for a running line folds into it.
  const runningKeys = [...lines].filter(([, l]) => l.running).map(([k]) => k);
  for (const [k, l] of lines) if (!l.running && runningKeys.some((r) => sameLine(k, r))) lines.delete(k);
  const lineList = [...lines.values()].sort((x, y) => y.running - x.running || x.name.localeCompare(y.name));
  const fleet = equipmentList(id, lineList.map((l) => l.name), trains, true);

  const source = !avail.ok ? avail.reason || T("Not connected")
    : avail.timetable ? avail.reason
    : estimated && estimated === trains.length ? T("Positions estimated from predicted times")
    : trains.length ? T("Live GPS positions") : loading ? T("Loading") : T("No trains reporting right now");
  const updated = status?.at ? ` · ${T("updated {ago}", { ago: fmtAgo(status.at) })}` : "";

  const hero = `<div class="hero rr-hero">
      ${railroadTile(id, a.color, a.short)}
      <div class="rr-hero-text">
        <h2>${esc(a.name)}</h2>
        <p class="agency-name">${T(a.kind === "intercity" ? "Intercity" : "Commuter rail")} · ${esc(T(a.region))}</p>
      </div>
    </div>`;
  const quiet = !trains.length && avail.ok && status?.status === "ok" ? quietCard(id) : "";
  const all = state.fleetAll === id;
  const shelf = pageKeys.get(el) === `railroad:${id}` ? el.querySelector(".rr-cars") : null, keepShelf = shelf?.scrollLeft || 0;
  renderParts(el, `railroad:${id}`, [hero,
    quiet || trainsLine(trains, loading),
    lineList.length > 1 ? rrSection("lines", T("Lines"), lineList.length,
      `<ul class="rr-lines">${lineList.map((l) => `<li><button type="button" class="rr-line" data-line="${esc(l.name)}"><span class="served-name">${lineMark(id, l.name)}<span>${esc(l.name)}</span></span><span class="sub">${runningCount(l.running)}›</span></button></li>`).join("")}</ul>`) : "",
    fleet.count ? rrSection("fleet", T("Fleet"), fleet.count, `<div class="rr-cars${all ? " all" : ""}">${fleet.html}</div>`,
      fleet.count > 2 ? `<button type="button" class="link-btn" data-fleet-all aria-expanded="${all}">${T(all ? "Show less" : "See all")}</button>` : "") : "",
    `<p class="estimate-note">${esc(source)}${esc(updated)}${src ? `<br>${T("Data:")} ${creditHtml(creditOf(src, avail.timetable))}` : ""}</p>`]);
  const cars = el.querySelector(".rr-cars");
  if (cars && cars !== shelf && !all) cars.scrollLeft = keepShelf;
}

// Quiet hours: nothing of a railroad's is running, so its page says when
// its first train goes (data/firsts.json, from its timetable).
let firstsData = {}, firstsDataAsked = false; // and the regions' (addRegion)
function firsts() {
  if (!firstsDataAsked) {
    firstsDataAsked = true;
    fetch("data/firsts.json?v=dev").then((r) => r.json()).then((d) => {
      firstsData = { ...d, ...firstsData };
      if (state.railroad) renderDetail();
    }).catch((err) => console.warn("firsts", err));
  }
  return firstsData;
}
// Minutes a zone is ahead of UTC at a moment.
function zoneOffset(ms, tz) {
  const p = Object.fromEntries(dateFormat({ timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }, "en-US")
    .formatToParts(ms).map((x) => [x.type, x.value]));
  return (Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute) - Math.floor(ms / 60000) * 60000) / 60000;
}
function nextFirstTrain(id) {
  const all = firsts(), d = all[id];
  const start = d?.start || all.start; // a region's railroad: its own file's
  if (!d?.days || !start) return null;
  const [y, m, day] = start.split("-").map(Number), now = Date.now();
  let best = null;
  d.days.forEach((list, i) => {
    const noon = Date.UTC(y, m - 1, day + i, 12);
    const midnight = Date.UTC(y, m - 1, day + i) - zoneOffset(noon, d.tz || "UTC") * 60000;
    for (const [dep, number, line, origin] of list || []) {
      const at = midnight + dep * 60000;
      if (at > now && (!best || at < best.at)) best = { at, number, line, origin, tz: d.tz };
    }
  });
  return best;
}
function quietCard(id) {
  const a = AGENCIES[id], f = nextFirstTrain(id);
  const when = f && (f.at - Date.now() > 20 * 3600 * 1000
    ? T("{day} at {time}", { day: dateFormat({ weekday: "long", timeZone: (state.timeZone === "station" ? f.tz : state.timeZone) || undefined }).format(new Date(f.at)), time: fmtTime(new Date(f.at).toISOString(), f.tz) })
    : T("at {time}", { time: fmtTime(new Date(f.at).toISOString(), f.tz) }));
  return `<div class="quiet">
    <svg class="quiet-moon" viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path fill="currentColor" d="M20.4 14.6A8.5 8.5 0 0 1 9.4 3.6a8.5 8.5 0 1 0 11 11Z"/></svg>
    <h3>${esc(T("{rr} is asleep", { rr: a.short }))}</h3>
    <p>${esc(f ? T("The first train leaves {place} {when}, in {time}.", { place: f.origin, when, time: fmtIn(f.at) }) : T("None of its trains are running right now."))}</p>
    ${f ? `<span class="quiet-first">${f.number ? plate(f.number, a.color, "xs") : ""}${lineMark(id, f.line)}${esc(f.line)}</span>` : ""}
  </div>`;
}

// A line's page: how its trains are doing, its typical train and its stations in order.
function renderLine() {
  const id = state.railroad, name = state.line, a = AGENCIES[id], el = $("train-detail");
  // The line's typical train, drawn and tappable like a train page's cars.
  const typical = fleetTrain(id, name);
  if (state.car?.page && state.car.id === typical.id) return renderModelPage(typical, el);
  const trains = focusTrains();
  // Before the feed answers, nothing is known of the line's trains, nor (for
  // a railroad whose stations come from its trains' stops, like Amtrak) of
  // where it runs: the page shimmers rather than say none are running or
  // list the few stations it knows of so far.
  const loading = !trains.length && awaitingFeed(id);
  const stations = loading ? [] : orderedLineStations(id, name);
  // Keep the cars strip where it was scrolled across redraws.
  const strip = el.querySelector(".consist-strip");
  // (Not "data-line": that marks a tappable line row.)
  const keepStrip = el.dataset.stripOf === typical.id ? strip?.scrollLeft || 0 : 0;
  el.dataset.stripOf = typical.id;
  const hero = `<div class="hero train-hero plain-hero">
      <div class="train-id">
        <button type="button" class="agency-name hero-link" data-railroad="${id}" aria-label="${esc(a.name)}" title="${esc(a.name)}"><span>${railroadMark(id)}${esc(a.short || a.name)}</span></button>
        <div class="hero-title"><h2>${escTitle(name)}</h2></div>
      </div>
      ${consistSection(typical)}
    </div>`;
  renderParts(el, `line:${id}|${name}`, [hero, trainStats(trains, loading),
    rrSection("running", T("Running now"), loading ? null : trains.length, runningList(a, trains, loading)),
    stations.length ? rrSection("line-stations", T("Stations"), stations.length, lineBoard(stations)) : ""]);
  const shown = el.querySelector(".consist-strip");
  if (shown && shown !== strip) {
    shown.scrollLeft = keepStrip;
    bindConsistIndicator(shown);
  }
}

// A station's next trains: a folding section whose heading also switches
// between departures and arrivals.
function nextTrainsSection(rows, arrivals, loading) {
  const open = !state.rrCollapsed.has("next");
  return `<section class="rr-sec station-board${open ? "" : " collapsed"}">
    <div class="deps-head">
      <h3 class="section-title"><button type="button" class="notices-toggle" data-rr-section="next" aria-label="${esc(T("Next trains"))}" aria-expanded="${open}">
        ${open ? "" : T("Next trains")} <span class="rr-count">${Math.min(rows.length, 14)}</span>
        <svg class="chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button></h3>
      ${open ? `<div class="segmented two" id="station-view" role="group" aria-label="${esc(T("Next trains"))}">
        <button data-station-view="dep" aria-pressed="${!arrivals}">${T("Departures")}</button>
        <button data-station-view="arr" aria-pressed="${arrivals}">${T("Arrivals")}</button>
      </div>` : ""}
    </div>
    ${open ? `<div class="deps">
      ${rows.length ? rows.slice(0, 14).map((r) => r.html).join("")
        : loading ? skeletonRows() : `<p class="empty">${T(arrivals ? "No live trains are reporting an arrival here right now." : "No live trains are reporting a departure here right now.")}</p>`}
    </div>
    <p class="estimate-note">${T("Times are live predictions from each railroad.")}${rows.slice(0, 14).some((r) => r.likely)
      ? ` ${T("A dashed track isn't posted yet: it's where that train has usually been on recent days.")}` : ""}</p>` : ""}
  </section>`;
}

// ---------- Tracked trains ----------
// For people riding a train, or following one someone they know is on.

const MAX_TRACKED = 3;
const LOST_MS = 30 * 60 * 1000;  // gone from its feed this long: trip finished or cancelled
const PAGE_OPENED = Date.now(); // trips that ended while the page was closed are dropped quietly

const trainLabel = (rec) => `${AGENCIES[rec.agency]?.short || ""} ${rec.number || ""}`.trim();
const saveTracked = () => {
  store.set("tt-tracked", state.tracked);
  trackedChanged(); // a tracked train's country shows with it
  account?.trackedChanged(state.tracked); // to the rider's other devices, when signed in
  rideModeCheck(); // a ride untracked (here or on another device) stops using the rider's location
};

// The live train for a tracked record, if it's reporting. A feed can reuse a
// vehicle id for a different train, so the number has to match too.
function trackedTrain(rec) {
  const t = state.trains.get(rec.id);
  if (!t || (rec.number && t.number && String(t.number) !== String(rec.number))) return null;
  return t;
}

// The stop that ends tracking: the one chosen, else the final destination.
function endStop(t, rec) {
  if (!t.stops?.length) return null;
  return (rec.stopKey && t.stops.find((s) => s.key === rec.stopKey)) || t.stops[t.stops.length - 1];
}

function hasArrived(t, stop) {
  if (!stop) return false;
  if (stop.status === "past" || stop.here) return true;
  // Some feeds never mark the final stop: near it, after its time, counts.
  const pos = state.stopPos.get(stop.key), drawn = targetOf(t);
  return !!pos && Date.parse(stop.time) < Date.now() && meters(pos, drawn) < 400;
}

function checkTracked() {
  const now = Date.now();
  let changed = false;
  for (const rec of [...state.tracked]) {
    const src = SOURCES.find((s) => s.agencies.includes(rec.agency));
    if (!state.sourceStatus[src?.id]?.at) continue; // its feed hasn't loaded yet
    const t = trackedTrain(rec);
    if (t) {
      rec.lastSeen = now;
      const stop = endStop(t, rec);
      if (stop) {
        rec.eta = Date.parse(stop.time) || rec.eta;
        rec.stopName = stop.name;
      }
      noteRide(rec, t, stop);
      if (stop && hasArrived(t, stop)) {
        finishRide(rec, Math.min(Date.parse(stop.arr || stop.time) || now, now)); // (a stop held at overnight lists when it leaves)
        untrack(rec.id, T("{train} arrived at {place}.", { train: trainLabel(rec), place: stop.name }));
        continue;
      }
      changed = true;
    } else if (rec.eta && rec.eta < now) {
      // Vanished after its arrival time: it got there and the trip ended.
      finishRide(rec, rec.eta);
      untrack(rec.id, rec.lastSeen < PAGE_OPENED ? null : T("{train} arrived at {place}.", { train: trainLabel(rec), place: rec.stopName }));
    } else if (now - (rec.lastSeen || 0) > LOST_MS) {
      untrack(rec.id, rec.lastSeen < PAGE_OPENED ? null
        : T("Stopped tracking {train}: it hasn't reported for 30 minutes, so its trip may have finished or been cancelled.", { train: trainLabel(rec) }));
    }
  }
  if (changed) saveTracked();
}

// When a tracked ride's two stops were due, and their tracks, as the train
// goes: kept with the trip (js/account.js, logRide). A railroad that gives
// no timetable gives how late the train is, at each stop or (its lateness
// at a stop only until it has left it) now.
function noteRide(rec, t, stop) {
  if (rec.riding === false) return;
  const note = (end, s, at, sched) => {
    const was = rec.ride?.[end];
    const due = Date.parse(sched || "") || (s.lateSec != null && at ? at - s.lateSec * 1000 : null) || (s.status !== "past" && t.delayMin != null && at ? at - t.delayMin * 60000 : null) || was?.due || null;
    const track = trackOf(s) || was?.track || null;
    if (due || track) rec.ride = { ...rec.ride, [end]: { due, track } };
  };
  const from = rec.fromKey && t.stops?.find((s) => s.key === rec.fromKey);
  if (from) {
    rec.departAt = Date.parse(from.dep || from.time) || rec.departAt; // as it's now expected, or as it was
    note("from", from, rec.departAt, from.schDep || from.scheduled);
  }
  if (stop) note("to", stop, Date.parse(stop.arr || stop.time), stop.schArr || stop.scheduled);
}
// Tracking a train: to the stop chosen (or its last). A rider who says
// they're riding it names where they got on (the sheet, or their planned
// trip); only rides go to their trips, and only once it's clear they took it
// (finishRide).
function startTracking(t, stopKey, { fromKey = null, riding = false, confirmed = false } = {}) {
  if (state.tracked.some((r) => r.id === t.id)) return;
  if (state.tracked.length >= MAX_TRACKED) return toast(T("You can track up to three trains at once."));
  const stop = stopKey ? t.stops?.find((s) => s.key === stopKey) : null;
  const from = riding ? (fromKey && t.stops?.find((s) => s.key === fromKey)) || boardingGuess(t) : null;
  state.tracked.push({
    id: t.id, agency: t.agency, number: t.number, route: t.route,
    stopKey: stop?.key || null, stopName: stop?.name || null,
    eta: stop ? Date.parse(stop.time) : null, lastSeen: Date.now(), since: Date.now(),
    riding, confirmed,
    ...rideFrom(from && from !== stop ? from : null),
  });
  saveTracked();
  checkTracked();
  applySelectionFilter();
  renderAll();
  refreshDetails();
}

const rideFrom = (s) => ({ fromKey: s?.key || null, fromName: s?.name || null, departAt: s ? Date.parse(s.dep || s.time) || null : null });
// Where a rider most likely got on, before they say: the stop the train is
// at or last left, or, before it has left, its first.
function boardingGuess(t) {
  const stops = t.stops || [];
  return [...stops].reverse().find((s) => s.here || s.status === "past") || stops[0] || null;
}
// Today's planned trip on this train, if the rider has one.
const plannedTrip = (t) => account?.upcoming?.()?.find((r) => r.service_date === account.today() && r.agency === t.agency && r.number && String(r.number) === String(t.number)) || null;
const stopOfTrip = (t, key, name) => t.stops?.find((s) => s.key && ((key && s.key === key) || (name && fold(s.name) === fold(name)))) || null;

// A ride reached its stop. Its location matched the train along the way:
// it goes to the rider's trips. Otherwise they're asked (in the tracking bar) first.
// Trains only watched never do.
function finishRide(rec, arrivedAt) {
  if (rec.riding === false || !account?.user) return;
  if (rec.confirmed) {
    account.logRide(rec, arrivedAt);
    return toast(T("Added to your trips."));
  }
  state.rideAsks = [{ rec: { ...rec }, arrivedAt, at: Date.now() }, ...state.rideAsks.filter((a) => a.rec.id !== rec.id)].slice(0, 3);
  store.set("tt-ride-asks", state.rideAsks);
}
const RIDE_ASK_MS = 3 * 86400000; // an unanswered "Were you on it?" goes away after this
function rideAskCards() {
  state.rideAsks = state.rideAsks.filter((a) => Date.now() - a.at < RIDE_ASK_MS);
  return state.rideAsks.map(({ rec }) => {
    const a = AGENCIES[rec.agency] || { color: "#888", short: "" };
    const leg = [rec.fromName, rec.stopName].filter(Boolean).join(" → ");
    return `<div class="tb-ask" style="--c:${a.color}" data-ride-ask="${esc(rec.id)}">
      <div class="tb-ask-top">${plate(rec.number || a.short, a.color, "xs")}<span class="tb-main"><span class="tb-where">${esc(T("Were you on {train}?", { train: rec.route || trainLabel(rec) }))}</span>${leg ? `<span class="tb-sub">${esc(leg)}</span>` : ""}</span></div>
      <div class="tb-ask-actions"><button type="button" class="btn primary small" data-ask-yes>${T("Yes, add it to my trips")}</button><button type="button" class="btn small" data-ask-no>${T("No")}</button></div>
    </div>`;
  }).join("");
}
function answerRideAsk(id, yes) {
  const ask = state.rideAsks.find((a) => a.rec.id === id);
  state.rideAsks = state.rideAsks.filter((a) => a.rec.id !== id);
  store.set("tt-ride-asks", state.rideAsks);
  if (ask && yes) loadAccount().then((a) => {
    a?.logRide(ask.rec, ask.arrivedAt);
    toast(T("Added to your trips."));
  });
  renderTracked();
}

// While a ride is tracked, where the rider's location is already allowed,
// a look every few minutes for whether they're with the train: once they
// are, the ride goes to their trips without asking. The position stays on
// the device.
const RIDE_CHECK_MS = 3 * 60 * 1000;
let rideCheckAt = 0;
function checkRiding() {
  const open = state.tracked.filter((r) => r.riding && !r.confirmed && trackedTrain(r));
  if (!open.length || !navigator.geolocation || Date.now() - rideCheckAt < RIDE_CHECK_MS || document.hidden) return;
  rideCheckAt = Date.now();
  navigator.permissions?.query({ name: "geolocation" }).then((p) => {
    if (p.state !== "granted") return;
    navigator.geolocation.getCurrentPosition((pos) => {
      const fix = { lat: pos.coords.latitude, lon: pos.coords.longitude };
      let changed = false;
      for (const rec of open) {
        // (A ride the rider's location is placing is drawn where they are:
        // matching it against the feed's position, not that.)
        const t = trackedTrain(rec), p = t && (t.id === state.rideMode?.trainId ? feedTargetOf(t) : state.display.get(t.id) || targetOf(t));
        if (p && meters(fix, p) < 1500 + Math.min(pos.coords.accuracy || 0, 1000)) {
          rec.confirmed = true;
          changed = true;
        }
      }
      if (changed) saveTracked();
    }, () => {}, { enableHighAccuracy: false, maximumAge: 60000, timeout: 20000 });
  }).catch(() => {});
}

function untrack(id, message) {
  state.tracked = state.tracked.filter((r) => r.id !== id);
  saveTracked();
  applySelectionFilter();
  if (message) toast(message);
  renderAll();
}

// Under the train's name: one button. Not tracked: "Track", which opens
// the sheet asking first where you got on, then where you're getting off
// (a train with no stops ahead listed is tracked to the end at once).
// Tracked: "Tracking to Manassas", which opens the same sheet to change
// either stop or stop tracking.
const BELL_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M12 3.5a5 5 0 0 0-5 5v3.2l-1.6 2.9A1 1 0 0 0 6.3 16h11.4a1 1 0 0 0 .9-1.4L17 11.7V8.5a5 5 0 0 0-5-5ZM9.8 18.5a2.3 2.3 0 0 0 4.4 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
function trackButton(t) {
  const rec = state.tracked.find((r) => r.id === t.id);
  if (rec) {
    return `<button type="button" class="btn small tracking-btn" data-track="${esc(t.id)}">${BELL_ICON}${esc(rec.stopName ? T("Tracking to {to}", { to: rec.stopName }) : T("Tracking"))}</button>${rideModeButton(rec, "btn small")}`;
  }
  return `<button type="button" class="btn primary small track-btn" data-track="${esc(t.id)}">${BELL_ICON}${T("Track")}</button>`;
}

// The stops still ahead, for the sheet: the one it's at or coming to next,
// and every one after.
const stopsAhead = (t) => (t.stops || []).filter((s) => s.status !== "past" && s.key);

// Where a rider can have got on: every stop a stop still ahead follows, the
// ones already behind the train included (they may have boarded hours ago).
function boardStops(t) {
  const stops = t.stops || [], left = stopsAhead(t);
  const end = stops.indexOf(left[left.length - 1]);
  return stops.filter((s, i) => s.key && i < end);
}
// Where they can get off: the stops ahead that come after the one they got
// on at (all of them when no boarding stop is named).
function offStops(t, fromKey) {
  const stops = t.stops || [];
  const at = fromKey ? stops.findIndex((s) => s.key === fromKey) : -1;
  return stopsAhead(t).filter((s) => stops.indexOf(s) > at);
}

// The sheet opens on its first step, where the rider got on, every time:
// for a train already tracked too, so both stops can be changed. Signed in
// or not, everyone is asked; only a signed-in rider's ride goes to their
// trips (finishRide).
function openTrackSheet(t, { riding = null, confirmed = false } = {}) {
  const left = stopsAhead(t);
  const rec = state.tracked.find((r) => r.id === t.id);
  if (!left.length) {
    if (rec) return untrack(t.id);
    return startTracking(t, null);
  }
  // A planned trip on this train today names both stops.
  const trip = plannedTrip(t);
  const planned = trip && stopOfTrip(t, trip.to_key, trip.to_name);
  const chosen = rec?.stopKey && left.some((s) => s.key === rec.stopKey) ? rec.stopKey
    : planned && left.includes(planned) ? planned.key : left[left.length - 1].key;
  const isRiding = rec ? rec.riding !== false : riding ?? true;
  const board = boardStops(t);
  const guess = rec?.fromKey || (trip && stopOfTrip(t, trip.from_key, trip.from_name)?.key) || boardingGuess(t)?.key || null;
  // (A train sitting at its last stop but one has the guess at the end of the list.)
  const from = !isRiding ? null : board.some((s) => s.key === guess) ? guess : board[board.length - 1]?.key || null;
  // A train with nowhere to have got on (one stop listed) has only the second step.
  state.trackSheet = { id: t.id, step: board.length ? "board" : "off", key: chosen, from, riding: isRiding, confirmed };
  renderTrackSheet();
}
function closeTrackSheet() {
  if (!state.trackSheet) return;
  state.trackSheet = null;
  renderTrackSheet();
}
// From the first step to the second. A stop to get off that the boarding
// stop now chosen rules out gives way to the last one after it.
function sheetStep(step) {
  const sh = state.trackSheet, t = sh && state.trains.get(sh.id);
  if (!t) return;
  sh.step = step;
  if (step === "off") {
    const offs = offStops(t, sh.from);
    if (!offs.some((s) => s.key === sh.key)) sh.key = offs[offs.length - 1]?.key || null;
  }
  renderTrackSheet();
}
// Two steps, drawn over the train's page. First "Where did you get on?":
// every stop but the last, the likely one chosen to begin with, then
// Continue, or "Just watching" for someone not on the train. Then "Where
// are you getting off?" ("Track it until" for a train only watched): the
// stops ahead after that one, with Back to the first step and Start
// tracking (or, once tracked, Done, Stop tracking and Share this ride).
function renderTrackSheet() {
  const el = $("track-sheet");
  if (!el) return;
  const sh = state.trackSheet, t = sh && state.trains.get(sh.id);
  if (!t || state.selected !== t.id) {
    if (state.trackSheet && !t) state.trackSheet = null;
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  const rec = state.tracked.find((r) => r.id === t.id);
  const boarding = sh.step === "board";
  const row = (s, on, attr, time) => `<button type="button" class="ts-stop${on ? " on" : ""}" role="radio" aria-checked="${on}" ${attr}="${esc(s.key)}">
      <span class="ts-check" aria-hidden="true"></span><span class="ts-name">${esc(s.name)}</span><span class="ts-time">${time ? esc(fmtTime(time, s.tz)) : ""}</span></button>`;
  let title, above = "", rows, actions;
  if (boarding) {
    title = "Where did you get on?";
    rows = boardStops(t).map((s) => row(s, sh.riding && s.key === sh.from, "data-sheet-board", s.dep || s.time)).join("");
    actions = `<button type="button" class="btn" data-sheet-watching>${T("Just watching")}</button>
        <button type="button" class="btn primary" data-sheet-next${sh.riding && sh.from ? "" : " disabled"}>${T("Continue")}</button>`;
  } else {
    title = sh.riding ? "Where are you getting off?" : "Track it until";
    // (The feed can move the train past the stop chosen while the sheet is open.)
    const offs = offStops(t, sh.from);
    if (!offs.some((s) => s.key === sh.key)) sh.key = offs[offs.length - 1]?.key || null;
    const from = sh.riding && (t.stops || []).find((s) => s.key === sh.from);
    const back = boardStops(t).length ? `<button type="button" class="btn small" data-sheet-back>‹ ${T("Back")}</button>` : "";
    const got = from ? `${T("Got on at")} <b>${esc(from.name)}</b>` : sh.riding ? "" : T("Just watching");
    if (back || got) above = `<div class="ts-got">${back}<span>${got}</span></div>`;
    rows = offs.map((s) => row(s, s.key === sh.key, "data-sheet-stop", s.time)).join("");
    actions = `${rec ? `<button type="button" class="btn small" data-sheet-untrack>${T("Stop tracking")}</button><button type="button" class="btn small" data-sheet-share>${T("Share this ride")}</button>` : ""}
        <button type="button" class="btn primary" data-sheet-start>${T(rec ? "Done" : "Start tracking")}</button>`;
  }
  el.hidden = false;
  el.innerHTML = `<div class="ts-scrim" data-sheet-close></div>
    <div class="ts-card" role="dialog" aria-modal="true" aria-labelledby="ts-title">
      <div class="ts-head"><h3 id="ts-title">${T(title)}</h3><button type="button" class="tc-x ts-x" data-sheet-close aria-label="${T("Close")}">×</button></div>
      ${above}
      <div class="ts-list" role="radiogroup" aria-labelledby="ts-title">${rows}</div>
      <div class="ts-actions">
        ${actions}
      </div>
    </div>`;
  el.querySelector(".ts-stop.on")?.scrollIntoView({ block: "nearest" });
  // (No stop chosen yet, on the first step of a train only watched: the keys still need somewhere to land.)
  (el.querySelector(".ts-stop.on") || el.querySelector(".ts-stop"))?.focus({ preventScroll: true });
}
function startFromSheet() {
  const sh = state.trackSheet, t = sh && state.trains.get(sh.id);
  state.trackSheet = null;
  renderTrackSheet();
  if (!t) return;
  const rec = state.tracked.find((r) => r.id === t.id);
  if (!rec) return startTracking(t, sh.key, { fromKey: sh.from, riding: sh.riding, confirmed: sh.confirmed });
  const stop = t.stops?.find((s) => s.key === sh.key);
  const from = sh.riding ? t.stops?.find((s) => s.key === sh.from) || boardingGuess(t) : null;
  Object.assign(rec, { stopKey: stop?.key || null, stopName: stop?.name || null, eta: stop ? Date.parse(stop.time) : null, riding: sh.riding, ride: null, ...rideFrom(from && from !== stop ? from : null) });
  saveTracked();
  checkTracked();
  renderAll();
}
on("track-sheet", "click", (e) => {
  if (e.target.closest("[data-sheet-close]")) return closeTrackSheet();
  const sh = state.trackSheet;
  // A stop in whichever list is showing: where they got on, or where they get off.
  const row = e.target.closest("[data-sheet-board], [data-sheet-stop]");
  if (row && sh) {
    if (row.dataset.sheetBoard) Object.assign(sh, { from: row.dataset.sheetBoard, riding: true });
    else sh.key = row.dataset.sheetStop;
    for (const b of document.querySelectorAll("#track-sheet .ts-stop")) {
      const on = b === row;
      b.classList.toggle("on", on);
      b.setAttribute("aria-checked", String(on));
    }
    const next = document.querySelector("#track-sheet [data-sheet-next]");
    if (next) next.disabled = false;
    return;
  }
  if (e.target.closest("[data-sheet-watching]") && sh) {
    Object.assign(sh, { riding: false, from: null });
    return sheetStep("off");
  }
  if (e.target.closest("[data-sheet-next]")) return sheetStep("off");
  if (e.target.closest("[data-sheet-back]")) return sheetStep("board");
  if (e.target.closest("[data-sheet-start]")) return startFromSheet();
  if (e.target.closest("[data-sheet-share]")) return shareRide(state.tracked.find((r) => r.id === state.trackSheet?.id));
  if (e.target.closest("[data-sheet-untrack]")) {
    const id = state.trackSheet?.id;
    closeTrackSheet();
    if (id) untrack(id);
  }
});
on("track-sheet", "keydown", (e) => {
  if (e.key === "Escape") { e.stopPropagation(); return closeTrackSheet(); }
  // Up and down move the choice, as in a list of radio buttons.
  if ((e.key === "ArrowDown" || e.key === "ArrowUp") && e.target.closest(".ts-stop")) {
    e.preventDefault();
    const all = [...document.querySelectorAll("#track-sheet .ts-stop")];
    const next = all[all.indexOf(e.target.closest(".ts-stop")) + (e.key === "ArrowDown" ? 1 : -1)];
    if (next) { next.click(); next.focus(); }
  }
});

function renderTracked() {
  const el = $("tracked");
  if (!el) return;
  const guess = rideGuessCard() + rideAskCards();
  const open = !$("view-train").hidden && !isAway() ? state.selected : null;
  el.hidden = !state.tracked.length && !guess;
  el.innerHTML = guess + state.tracked.map((rec) => {
    const t = trackedTrain(rec);
    const a = AGENCIES[rec.agency] || { color: "#888", short: "" };
    let where = "", status = "", warn = "";
    if (t) {
      const chosen = rec.stopKey && t.stops?.find((s) => s.key === rec.stopKey);
      const next = !chosen && (t.stops?.find((s) => s.status === "next") || t.stops?.find((s) => s.status === "future"));
      const stop = chosen || next;
      if (stop) where = `${chosen ? "" : `${T("Next:")} `}${esc(stop.name)}`;
      else if (t.nextStop) where = `${T("Next:")} ${esc(t.nextStop)}`;
      else if (t.destination) where = `${T("to")} ${esc(t.destination)}`;
      const late = lateText(t.delayMin);
      if (late.text) status = `<span class="status ${late.cls}${t.inferred ? " inferred" : ""}"${t.inferred ? ` title="${INFERRED_TITLE}"` : ""}>${late.text}</span>`;
      const end = endStop(t, rec);
      const likely = end && likelyDelays(t)?.get(end.key);
      if (likely && !likely.usual) status += `${status ? " · " : ""}<span class="status ${lateText(likely.min).cls}">${esc(likelyText(likely.min, t.delayMin))}</span>`;
      if (Date.now() - t.updated > STALE_MS && !t.estimated) warn = `<span class="stale">${T("Position {ago}", { ago: fmtAgo(t.updated) })}</span>`;
    } else {
      where = rec.stopName ? `${T("to")} ${esc(rec.stopName)}` : esc(rec.route || "");
      warn = `<span class="stale">${T("Not reporting · last seen {ago}", { ago: fmtAgo(rec.lastSeen) })}</span>`;
    }
    const left = trackedLeft(rec, t);
    const sub = [status, warn].filter(Boolean).join(" · ") || (rec.route ? esc(rec.route) : rrLink(rec.agency, AGENCIES[rec.agency]?.name || ""));
    return `<div class="tb-row" style="--c:${t?.routeColor || a.color}" role="button" tabindex="0" data-track-open="${esc(rec.id)}"${rec.id === open ? ' aria-current="true"' : ""}>
      ${plate(rec.number || a.short, a.color, "xs")}
      <span class="tb-main"><span class="tb-where">${where || esc(trainLabel(rec))}</span><span class="tb-sub">${sub}</span>${t ? rideEtaLines(rec, t) + rideModeButton(rec, "tb-loc") : ""}</span>
      ${left.eta ? `<span class="tb-eta">${left.eta}</span>` : ""}
      <button type="button" class="tc-x" data-untrack="${esc(rec.id)}" aria-label="${esc(T("Stop tracking {train}", { train: trainLabel(rec) }))}" title="${T("Stop tracking")}">×</button>
      ${left.done == null ? "" : `<span class="tb-progress" aria-hidden="true"><span style="width:${(left.done * 100).toFixed(1)}%"></span></span>`}
    </div>`;
  }).join("");
  // The panel (and a phone's folded sheet) makes room for it (design.css).
  const h = el.hidden ? 0 : el.offsetHeight;
  document.documentElement.style.setProperty("--tracked-h", `${h}px`);
  // (On a computer the bar is a card under the panel: its height and the gap between them.)
  document.documentElement.style.setProperty("--tracked-room", `${h ? h + 8 : 0}px`);
}
// How long until a tracked train reaches the stop it's tracked to (its last
// stop otherwise), as the bar shows it, and how
// much of the way there it is: from the rider's own stop's departure, or
// from when tracking began.
function trackedLeft(rec, t = trackedTrain(rec)) {
  const end = t && endStop(t, rec), at = end ? Date.parse(end.time) : NaN;
  if (!Number.isFinite(at)) return { eta: "", min: null, done: null };
  const min = Math.round((at - Date.now()) / 60000);
  const eta = min <= 0 ? T("Now") : min < 60 ? `${min}<small>min</small>` : `${Math.floor(min / 60)}<small>h</small> ${min % 60}<small>m</small>`;
  const from = rec.departAt || rec.since;
  const done = from && at > from ? Math.max(0.03, Math.min(1, (Date.now() - from) / (at - from))) : null;
  return { eta, min, done };
}

// Share a tracked ride: a link that, opened, tracks the same train to the
// same stop (from the same one), with a line saying where it's going.
async function shareRide(rec) {
  if (!rec) return;
  const q = new URLSearchParams({ train: rec.id, ride: "1" });
  if (rec.stopKey) q.set("to", rec.stopKey);
  const url = `${location.origin}${location.pathname}?${q}`;
  const name = trainLabel(rec), when = rec.eta ? fmtTime(new Date(rec.eta).toISOString()) : "";
  const text = rec.stopName && when ? T("I'm on {train}, arriving at {place} at {time}.", { train: name, place: rec.stopName, time: when })
    : T("I'm on {train}.", { train: name });
  if (navigator.share) {
    try {
      return await navigator.share({ title: name, text, url });
    } catch (err) {
      if (err.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(`${text} ${url}`);
    toast(T("Link copied."));
  } catch {
    toast(url);
  }
}

// ---------- Which train am I on? ----------
// Pressing locate while riding: if the rider is moving at train speed and a
// train on the map is where they are, going their way (and about as fast,
// where it reports a speed), Trainsheet offers to track it. One fix rarely
// has a speed, so fixes are watched for up to 30 seconds after the press.
// Nothing is kept or sent anywhere.
const RIDE_MIN_MPS = 6.7;    // 15 mph: slower than this isn't riding a train
const RIDE_WATCH_MS = 30000;
const RIDE_GUESS_MS = 10 * 60 * 1000; // an unanswered guess goes away after this
const MPS_PER_MPH = 0.44704;
let rideWatch = null;                 // { id, timer, fixes }
const rideDismissed = new Set();      // trains the rider said they're not on, this visit

function watchRide() {
  if (rideWatch || !navigator.geolocation) return;
  rideWatch = { fixes: [], timer: setTimeout(stopRideWatch, RIDE_WATCH_MS) };
  rideWatch.id = navigator.geolocation.watchPosition(onRideFix, stopRideWatch, { enableHighAccuracy: true, maximumAge: 0, timeout: RIDE_WATCH_MS });
}
function stopRideWatch() {
  if (!rideWatch) return;
  navigator.geolocation.clearWatch(rideWatch.id);
  clearTimeout(rideWatch.timer);
  rideWatch = null;
}
const compassBearing = (a, b) => {
  const r = Math.PI / 180, y = Math.sin((b.lon - a.lon) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lon - a.lon) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
};
function onRideFix(pos) {
  const c = pos.coords, w = rideWatch;
  if (!w || !(c.accuracy <= 500)) return;
  const fix = { lat: c.latitude, lon: c.longitude, at: pos.timestamp || Date.now(), acc: c.accuracy };
  w.fixes.push(fix);
  // Speed and heading as the device reports them, else from the first fix.
  let speed = Number.isFinite(c.speed) ? c.speed : null, heading = Number.isFinite(c.heading) && speed > 1 ? c.heading : null;
  const first = w.fixes[0], secs = (fix.at - first.at) / 1000, moved = meters(first, fix);
  if (speed == null && secs >= 4) speed = moved / secs;
  if (heading == null && secs >= 4 && moved > 30) heading = compassBearing(first, fix);
  if (speed == null || speed < RIDE_MIN_MPS) return;
  const t = trainHere(fix, speed, heading);
  if (!t) return;
  stopRideWatch();
  state.rideGuess = { id: t.id, mph: speed / MPS_PER_MPH, at: Date.now() };
  renderTracked();
}
// The train nearest the rider that could be the one they're on. A train's
// position can be a minute or two old, so the rider may be that much
// further along.
function trainHere(fix, speed, heading) {
  let best = null;
  for (const t of state.trains.values()) {
    if (!inLists(t) || rideDismissed.has(t.id) || state.tracked.some((r) => r.id === t.id)) continue;
    const p = state.display.get(t.id) || targetOf(t);
    const age = Math.min(120, Math.max(0, (Date.now() - (t.fixAt || t.updated || Date.now())) / 1000));
    const allowed = Math.min(3000, 400 + fix.acc + age * speed);
    const d = meters(fix, p);
    if (d > allowed) continue;
    const b = t.bearing ?? state.est.get(t.id)?.bearing;
    if (heading != null && b != null && Math.abs(((heading - b) % 360 + 540) % 360 - 180) > 50) continue;
    if (t.speedMph != null && !t.estimated && Math.abs(t.speedMph * MPS_PER_MPH - speed) > Math.max(4.5, 0.35 * speed)) continue;
    if (!best || d / allowed < best.score) best = { t, score: d / allowed };
  }
  return best?.t || null;
}
// The guess, as a row of the tracking bar over the tracked trains: track it, or say no.
function rideGuessCard() {
  const g = state.rideGuess, t = g && state.trains.get(g.id);
  if (!t || Date.now() - g.at > RIDE_GUESS_MS || state.tracked.some((r) => r.id === t.id)) {
    state.rideGuess = null;
    return "";
  }
  const a = AGENCIES[t.agency], km = unitsOf(t.agency) === "km";
  const speed = `${Math.round(km ? g.mph * KM_PER_MI : g.mph)} ${km ? "km/h" : T("mph")}`;
  const next = t.stops?.find((s) => s.status === "next")?.name || t.nextStop;
  return `<div class="tb-ask" style="--c:${t.routeColor || a.color}" data-ride-guess="${esc(t.id)}">
      <div class="tb-ask-top">${plate(t.number || a.short, a.color, "xs")}<span class="tb-main"><span class="tb-where">${esc(T("Are you on this train?"))}</span>
        <span class="tb-sub">${esc(T("Moving with you at {speed}", { speed }))}${next ? ` · ${T("Next:")} ${esc(next)}` : ""}</span></span>
        <button class="tc-x" data-ride-no aria-label="${T("Not this train")}" title="${T("Not this train")}">×</button></div>
      <div class="tb-ask-actions"><button type="button" class="btn primary small" data-ride-yes>${T("Track this ride")}</button></div>
    </div>`;
}
function answerRideGuess(id, answer) {
  const t = state.trains.get(id);
  state.rideGuess = null;
  if (answer === "no") rideDismissed.add(id);
  if (!t || answer === "no") return renderTracked();
  if (answer === "open") { renderTracked(); return select(id); }
  // With stops ahead, the sheet asks where they're getting off; otherwise
  // it's tracked to the end.
  renderTracked();
  select(id);
  openTrackSheet(t, { riding: true, confirmed: true }); // found by the rider's own location
}

// ---------- Ride location ----------
// Riding a tracked train, the rider can let their own location place it:
// "Use my location" (on the ride's row in the tracking bar, and beside
// Tracking on its page) watches where they are, moves each fix onto the
// train's route and draws the train there, with a dot for them, in this
// browser only. The location is asked for only when they press it. Fixes
// are held in memory while it's on and forgotten when it stops: never saved
// in the browser, never added to their trips or account, never sent anywhere.
// (Separate from "Which train am I on?" above and checkRiding, which look
// once and stop.)
const RIDE_MODE_FRESH_MS = 3 * 60 * 1000; // an older fix no longer places the train
const RIDE_MODE_ACC_M = 500;              // a vaguer fix than this is passed over
const RIDE_MODE_OFF_M = 1500;             // further than this from the route, the rider isn't on it
let rideModeShown = false;                // the train is drawn where the rider is
let rideModeDrawn = 0;                    // when it last slid there (performance.now())
let rideModeTimer = null;                 // a slide put off to keep to one a second
const LOC_ICON = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M20 4 4 10.6l6.9 2.5L13.4 20Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';

function toggleRideMode(id) {
  if (state.rideMode?.trainId === id) return stopRideMode();
  startRideMode(id);
}
function startRideMode(id) {
  const rec = state.tracked.find((r) => r.id === id && r.riding);
  const t = rec && trackedTrain(rec);
  if (!t) return toast(T("That train isn't reporting right now."));
  if (!navigator.geolocation) return toast(T("This browser can't tell Trainsheet where you are, so your train can't be placed from your location."));
  stopRideMode(); // one ride at a time
  const m = { trainId: t.id, watchId: null, fix: null };
  state.rideMode = m;
  rideRouteOf(t); // traced now, not on the first fix
  // Each callback is tied to its own watch: one stopped can't touch the next.
  m.watchId = navigator.geolocation.watchPosition((pos) => onRideModeFix(m, pos), (err) => onRideModeError(m, err), { enableHighAccuracy: true, maximumAge: 0 });
  rideModeRender(t.id);
}
function stopRideMode() {
  const m = state.rideMode;
  if (!m) return;
  if (m.watchId != null) navigator.geolocation.clearWatch(m.watchId);
  clearTimeout(rideModeTimer);
  rideModeTimer = null;
  state.rideMode = null;
  state.rideRoute = null;
  state.rideEstimate = null;
  map.getSource("tt-you")?.setData(rideModeCollection());
  if (rideModeShown) {
    rideModeShown = false;
    animateTo(); // back where its feed puts it
  }
  rideModeRender(m.trainId);
}
// The toggle shows on the ride's row in the bar and on its page.
function rideModeRender(id) {
  renderTracked();
  if (state.selected === id) renderDetail();
}

function onRideModeFix(m, pos) {
  const c = pos.coords;
  if (state.rideMode !== m || !(c.accuracy <= RIDE_MODE_ACC_M)) return;
  const t = state.trains.get(m.trainId);
  if (!t) return; // rideModeCheck ends it with the next update
  const last = m.fix, at = Date.now(); // (the time it came, not pos.timestamp: some devices' clocks are off)
  const fix = { lat: c.latitude, lon: c.longitude, snappedLat: null, snappedLon: null, alongM: null, at, accM: c.accuracy, speedMps: null };
  // Onto the track, then onto this train's route: its place along it.
  const route = rideRouteOf(t);
  const s = route && state.rail.snap([fix.lon, fix.lat], RIDE_MODE_OFF_M, t.agency);
  if (s) {
    const [lon, lat] = state.rail.at(s.line, s.along).point;
    const on = rideAlong(route.path, { lat, lon }, last?.alongM ?? null);
    if (on && meters(fix, on) <= RIDE_MODE_OFF_M) Object.assign(fix, { snappedLat: on.lat, snappedLon: on.lon, alongM: on.alongM });
  }
  // Speed as the device reports it, else from the last fix (along the route
  // where both are on it).
  const secs = last ? (at - last.at) / 1000 : 0;
  if (Number.isFinite(c.speed)) fix.speedMps = c.speed;
  else if (secs >= 1) fix.speedMps = (fix.alongM != null && last.alongM != null ? Math.abs(fix.alongM - last.alongM) : meters(last, fix)) / secs;
  m.fix = fix;
  const lateChanged = updateRideEstimate();
  if (!last) rideModeRender(m.trainId); // "Finding you…" gives way to "Location on"
  else if (lateChanged) renderTracked(); // (fixes come every second or so: only when what it says changes)
  rideModeDraw(true);
}
function onRideModeError(m, err) {
  if (state.rideMode !== m || err.code !== 1) return; // no fix just now: it keeps watching
  stopRideMode();
  toast(T("Location is off for Trainsheet. Allow it in your browser's settings to place your train from where you are."));
}

// While it's on, with every feed update and every half minute: it stops
// when the ride is untracked, its train stops reporting, or the train has
// left the rider's stop behind (the ride is over); a fix grown too old
// hands the train back to its feed and fades the dot.
function rideModeCheck() {
  const m = state.rideMode;
  if (!m) return;
  const rec = state.tracked.find((r) => r.id === m.trainId && r.riding);
  if (!rec) return stopRideMode();
  const t = trackedTrain(rec);
  if (!t) {
    stopRideMode();
    return toast(T("Stopped using your location: {train} isn't reporting.", { train: trainLabel(rec) }));
  }
  if (endStop(t, rec)?.status === "past") return stopRideMode();
  updateRideEstimate(); // (the bar is drawn again right after, by both callers)
  rideModeDraw();
}

// ---------- Ride location: how late, from where the rider is ----------
// With each fix and every half minute, rideeta.js works out how late the
// ride is from the rider's place on its route, and when it reaches their
// stop. Only in this browser, like the fixes it comes from. The bar shows it
// under the ride's line (rideEtaLines) when it's sure enough; otherwise
// nothing changes.
const RIDE_ETA_MIN_CONF = 0.35;     // less sure than this, it isn't shown
const RIDE_ETA_MAX_AGE_MS = 90000;  // worked out longer ago than this (a tab asleep), it isn't either
const RIDE_ETA_RANGE_MS = 4 * 60000; // a range this wide or wider shows as one ("6:38–6:47")
const RIDE_ETA_ON_TIME_MIN = 2;     // within this of the timetable it's on time (it never claims better than a minute)

// rideeta.js's input from the train as its feed has it now. Scheduled times
// as delays.js reads them: the timetable's own arrival and departure where
// the feed gives them (Amtrak, VIA), else its one scheduled time for both.
// Predicted: when the feed has it leaving (arriving, at its last stop), so a
// stop counts as ahead until the train has left it.
function rideEstimateInput(t, rec, fix, now) {
  const ms = (iso) => { const v = iso ? Date.parse(iso) : NaN; return Number.isFinite(v) ? v : null; };
  const stops = t.stops.map((s) => ({
    schedArr: ms(s.schArr || s.scheduled),
    schedDep: ms(s.schDep || s.scheduled),
    pred: ms(s.dep || s.time || s.arr),
  }));
  const route = state.rideRoute;
  const along = route?.trainId === t.id && route.stopAlong?.length === t.stops.length ? route.stopAlong : null;
  const chosen = rec.stopKey ? t.stops.findIndex((s) => s.key === rec.stopKey) : -1;
  const destIndex = chosen >= 0 ? chosen : t.stops.length - 1;
  // The feed's delay at the first stop it hasn't passed: like for like,
  // arrival against arrival (departure, standing there), else its one time
  // against its one scheduled time.
  const s = t.stops.find((x) => x.status !== "past");
  const gap = (a, b) => (ms(a) != null && ms(b) != null ? ms(a) - ms(b) : null);
  const feedDelayMs = !s ? null
    : (s.here ? gap(s.dep, s.schDep) ?? gap(s.arr, s.schArr) : gap(s.arr, s.schArr) ?? gap(s.dep, s.schDep)) ?? gap(s.time, s.scheduled);
  return {
    now, stops, along, destIndex, feedDelayMs,
    fix: fix && { alongM: fix.alongM, atMs: fix.at, accM: fix.accM, speedMps: fix.speedMps },
  };
}

// Works it out again (or clears it, with the mode off or no fix yet).
// Returns whether what the bar shows for it has changed.
function updateRideEstimate() {
  const m = state.rideMode;
  const rec = m && state.tracked.find((r) => r.id === m.trainId && r.riding);
  const t = rec && trackedTrain(rec);
  const before = t ? rideEtaLines(rec, t) : "";
  state.rideEstimate = null;
  if (t?.stops?.length && m.fix) {
    const now = Date.now(), input = rideEstimateInput(t, rec, m.fix, now);
    const est = estimateRide(input);
    if (est) state.rideEstimate = { trainId: t.id, at: now, destIndex: input.destIndex, est };
  }
  return (t ? rideEtaLines(rec, t) : "") !== before;
}

// Under the ride's line in the bar: "About 9 min late · from your location ·
// Arriving 6:41" (a range when it can't say closer than four minutes), and
// at most one line on why ("Held at Alexandria"). Nothing at all when the
// estimate is missing, old, unsure, or rests on the feed alone.
function rideEtaLines(rec, t) {
  const e = state.rideEstimate, est = e?.est;
  if (!est || e.trainId !== t.id || state.rideMode?.trainId !== t.id) return "";
  if (est.basis === "feed" || !(est.confidence >= RIDE_ETA_MIN_CONF) || Date.now() - e.at > RIDE_ETA_MAX_AGE_MS) return "";
  const min = Math.round(est.delayMs / 60000);
  const late = min >= RIDE_ETA_ON_TIME_MIN
    ? (min < 60 ? T("About {n} min late", { n: min }) : T("About {h} h {m} min late", { h: Math.floor(min / 60), m: min % 60 }))
    : min <= -RIDE_ETA_ON_TIME_MIN ? T("About {n} min early", { n: -min }) : T("On time");
  const iso = (v) => new Date(v).toISOString();
  const dest = est.stops.find((s) => s.index === e.destIndex), tz = t.stops[e.destIndex]?.tz;
  const when = dest?.etaMs == null ? ""
    : dest.hiMs - dest.loMs >= RIDE_ETA_RANGE_MS ? `${fmtTime(iso(dest.loMs), tz)}–${fmtTime(iso(dest.hiMs), tz)}`
    : fmtTime(iso(dest.etaMs), tz);
  const parts = [`<span class="status ${lateText(Math.max(0, min)).cls}">${esc(late)}</span>`, esc(T("from your location"))];
  if (when) parts.push(esc(T("Arriving {time}", { time: when })));
  const held = est.heldAtStop != null ? t.stops[est.heldAtStop]?.name : null;
  const why = held ? T("Held at {station}", { station: held })
    : est.reasons.includes("recovery") ? T("Some time may be made up on the way")
    : est.reasons.includes("feed-differs") ? T("The railroad's estimate differs")
    : "";
  const title = esc(T("Worked out on this device from where you are and the timetable. The countdown is the railroad's."));
  return `<span class="tb-sub tb-ride" title="${title}">${parts.join(" · ")}</span>${why ? `<span class="tb-sub tb-ride">${esc(why)}</span>` : ""}`;
}

const rideModeFresh = (fix) => !!fix && Date.now() - fix.at < RIDE_MODE_FRESH_MS;
const rideModePlacing = () => { const fix = state.rideMode?.fix; return rideModeFresh(fix) && fix.snappedLat != null; };

// Where targetOf() draws the ride while the rider's location places it: at
// their place on its route, pointing along the route there (its feed's way
// where the route can't say). Null when there's no fresh fix on the route.
function rideModeTarget(t) {
  const fix = state.rideMode.fix;
  if (!rideModeFresh(fix) || fix.snappedLat == null) return null;
  const route = state.rideRoute;
  const bearing = route?.trainId === t.id && route.path ? rideBearingAt(route.path, fix.alongM) : null;
  return { lat: fix.snappedLat, lon: fix.snappedLon, bearing: bearing ?? feedTargetOf(t).bearing ?? null };
}

// The dot and the train, after a fix (moved) or as a fix ages: the train
// slides to the rider, at most once a second (fixes come about that often),
// or back to its feed's spot once the fix can't place it.
function rideModeDraw(moved = false) {
  map.getSource("tt-you")?.setData(rideModeCollection());
  const placing = rideModePlacing();
  if (placing === rideModeShown && !(placing && moved)) return;
  if (placing && rideModeShown) {
    const wait = 1000 - (performance.now() - rideModeDrawn);
    if (wait > 0) {
      rideModeTimer ??= setTimeout(() => { rideModeTimer = null; rideModeDraw(true); }, wait);
      return;
    }
  }
  rideModeShown = placing;
  rideModeDrawn = performance.now();
  animateTo(900);
}

// The tt-you layer's one point: the rider's place on their train's route,
// faded once it's too old to place the train. Nothing off the route.
function rideModeCollection() {
  const fix = state.rideMode?.fix;
  if (fix?.snappedLat == null) return { type: "FeatureCollection", features: [] };
  return {
    type: "FeatureCollection",
    features: [{ type: "Feature", geometry: { type: "Point", coordinates: [fix.snappedLon, fix.snappedLat] }, properties: { stale: !rideModeFresh(fix) } }],
  };
}

// The train's whole route, its stops (each snapped to the track) joined
// along the track as the selected train's line is, kept as state.rideRoute:
// { trainId, key, path: { coords, cum, length }, stopAlong } (stopAlong:
// meters along it at each of t.stops, null where a stop couldn't be
// placed). Traced once per train and stop list, again when more track or
// stations come in. Where the track doesn't join two stops within reason, a
// straight line bridges them, so the stops after still count along. Null
// (path null) without track or two placed stops: fixes are still kept, but
// can't place the train.
function rideRouteOf(t) {
  if (!state.rail || !t?.stops?.length) return null;
  const placed = t.stops.map((s) => state.stopPos.get(s.key) || null);
  const key = `${t.id}|${t.stops.map((s) => s.key).join(",")}|${placed.filter(Boolean).length}|${state.rail.lines.length}`;
  if (state.rideRoute?.key === key) return state.rideRoute.path ? state.rideRoute : null;
  const coords = [], at = t.stops.map(() => null); // at: each stop's index in coords
  let prev = null, prevPos = null;
  placed.forEach((p, i) => {
    const s = p && state.rail.snap([p.lon, p.lat], 1500, t.agency);
    if (!s) return;
    const here = state.rail.at(s.line, s.along).point;
    if (prev) {
      const leg = state.rail.route(prev, s, t.agency);
      const legCoords = leg && leg.length < meters(prevPos, p) * 2.5 + 2000 ? leg.coords : [coords[coords.length - 1], here];
      for (let k = 1; k < legCoords.length; k++) coords.push(legCoords[k]); // (a Path the router keeps: copied, not changed)
    } else coords.push(here);
    at[i] = coords.length - 1;
    prev = s;
    prevPos = p;
  });
  let path = null, stopAlong = at.map(() => null);
  if (coords.length >= 2) {
    const cum = [0];
    for (let k = 1; k < coords.length; k++) cum.push(cum[k - 1] + meters({ lon: coords[k - 1][0], lat: coords[k - 1][1] }, { lon: coords[k][0], lat: coords[k][1] }));
    path = { coords, cum, length: cum[cum.length - 1] };
    stopAlong = at.map((k) => (k == null ? null : cum[k]));
  }
  state.rideRoute = { trainId: t.id, key, path, stopAlong };
  return path ? state.rideRoute : null;
}

// A point's place on the route: the nearest point of its nearest piece,
// { alongM, lat, lon }. Near where the last fix was, a
// piece about as close wins over the nearest, for a route that doubles back
// past itself (a reversal, a loop).
function rideAlong(path, p, near = null) {
  const { coords, cum } = path, kx = Math.cos((p.lat * Math.PI) / 180);
  const piece = (i) => {
    const [ax, ay] = coords[i - 1], [bx, by] = coords[i];
    const dx = (bx - ax) * kx, dy = by - ay, px = (p.lon - ax) * kx, py = p.lat - ay;
    const len2 = dx * dx + dy * dy;
    const u = len2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0;
    return { i, u, d: Math.hypot(px - u * dx, py - u * dy), along: cum[i - 1] + (cum[i] - cum[i - 1]) * u };
  };
  let best = null;
  for (let i = 1; i < coords.length; i++) {
    const h = piece(i);
    if (!best || h.d < best.d) best = h;
  }
  if (!best) return null;
  if (near != null) {
    const slack = best.d + 60 / 111320; // 60 m, in the same flat degrees
    for (let i = 1; i < coords.length; i++) {
      const h = piece(i);
      if (h.d <= slack && Math.abs(h.along - near) < Math.abs(best.along - near)) best = h;
    }
  }
  const [ax, ay] = coords[best.i - 1], [bx, by] = coords[best.i];
  return { alongM: best.along, lon: ax + (bx - ax) * best.u, lat: ay + (by - ay) * best.u };
}

// Which way the route runs at a distance along it (its stops' order, so the
// train's way), or null.
function rideBearingAt(path, alongM) {
  const { coords, cum } = path;
  if (alongM == null || coords.length < 2) return null;
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= alongM) lo = mid;
    else hi = mid;
  }
  // A piece of no length (two stops on one spot) says nothing: the next does.
  while (hi < coords.length - 1 && cum[hi] === cum[lo]) hi++;
  if (cum[hi] === cum[lo]) return null;
  const [ax, ay] = coords[lo], [bx, by] = coords[hi];
  return compassBearing({ lat: ay, lon: ax }, { lat: by, lon: bx });
}

// The toggle, for a ride (not a train only watched): "Use my location", or
// once on, "Location on" with its × to stop ("Finding you…" until the first
// fix). cls: its look in the bar or on the train's page.
function rideModeButton(rec, cls) {
  if (!rec.riding) return "";
  if (state.rideMode?.trainId !== rec.id) {
    return `<button type="button" class="${cls} ride-loc" data-ride-mode="${esc(rec.id)}" title="${esc(T("Place this train on the map from where you are. Your location stays on this device."))}">${LOC_ICON}${T("Use my location")}</button>`;
  }
  return `<button type="button" class="${cls} ride-loc on" data-ride-mode="${esc(rec.id)}" aria-label="${esc(T("Location on: stop using my location"))}" title="${esc(T("Stop using my location"))}">${LOC_ICON}${state.rideMode.fix ? T("Location on") : T("Finding you…")}<span class="ride-loc-x" aria-hidden="true">×</span></button>`;
}

// The bar's row opens its train's page (already open, it stays).
function openTracked(id) {
  if (!state.trains.get(id)) return toast(T("That train isn't reporting right now."));
  if (state.selected !== id || isAway()) select(id);
}
// The bar marks the train whose page is open; the page itself looks like
// any other train's. (It once turned black, as the card it grew from was.)
function syncLivePanel() {
  renderTracked();
}

setInterval(() => {
  if (document.hidden) return;
  checkTracked();
  rideModeCheck(); // a rider's fix ages too
  renderTracked(); // ETAs count down between feed updates
  if (state.tab === "trips" && !state.selected && !state.station && !state.railroad) renderAgencies(); // and the next trip's
}, 30000);

function renderAll() {
  renderTracked();
  renderAgencies();
  // While searching, each region and feed arriving would search everything
  // again: once a frame is enough.
  if (state.query.trim() || filtersOn()) scheduleResults();
  else renderResults();
  renderCredits();
  if (state.selected || state.station || state.railroad || state.work || state.pastTrip) renderDetail();
  // A line opened before its trains loaded is traced once they have.
  if (state.railroad && focusCache.key !== `${state.railroad}|${state.line || ""}|${state.line ? lineColor(state.railroad, state.line) : AGENCIES[state.railroad].color}`) applyFocus();
}


// ---------- Selection ----------

let stationsShownFor = null; // railroad whose stations alone show (its pages)
function applySelectionFilter() {
  if (!map.getLayer("tt-trains")) return;
  const id = state.selected || "", sid = state.station || "";
  // The selected train's and every tracked train's plates win any collision
  // and show at every zoom. Only the selected train's marker is enlarged;
  // tracked trains keep their normal size. (No ping behind them.)
  const ids = [...new Set([id, ...state.tracked.map((r) => r.id)].filter(Boolean))];
  const highlighted = ["in", ["get", "id"], ["literal", ids]];
  const selected = ["==", ["get", "id"], id];
  redraw(); // the selected train alone while one is open (visible())
  map.setLayoutProperty("tt-labels", "text-variable-anchor-offset", plateOffset(selected));
  map.setFilter("tt-labels", ["all", NOT_CARS, state.labels === "none" ? highlighted : ["any", highlighted, ["all", [">=", ["zoom"], 8], [">=", ["zoom"], ["get", "z"]]]]]);
  map.setLayoutProperty("tt-labels", "symbol-sort-key", ["case", highlighted, -1, ["get", "labelOrder"]]);
  for (const l of ["tt-station-ping", "tt-station-shadow", "tt-station-selected", "tt-footprint-selected"]) {
    map.setFilter(l, ["==", ["get", "id"], sid]);
  }
  applyStationCallouts();
  applyFocus();
  // Stations are filtered to the railroad on its pages.
  const only = state.railroad || null;
  if (only !== stationsShownFor) {
    stationsShownFor = only;
    redrawStations();
  }
  ping(Boolean(sid));
  overviewPanelChanged(); // the pins make way for what the panel is about
  // Which trains show can depend on the selection and tracking (visible()).
  redraw();
}

// A circle that grows and fades from the selected station, then
// rests (hidden, back at the small size) before the next one. A still circle
// if motion is reduced.
let pingRaf = null;
const PING_MS = 1300, PING_REST_MS = 600;
function ping(on) {
  cancelAnimationFrame(pingRaf);
  const layers = ["tt-station-ping"].filter((l) => map.getLayer(l));
  if (!on || !layers.length) return;
  // Pings start at the station disc's edge.
  const disc = () => discRadiusAt(map.getZoom());
  const radius = (l, extra) => disc() + extra;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    for (const l of layers) {
      map.setPaintProperty(l, "circle-radius", radius(l, 6));
      map.setPaintProperty(l, "circle-opacity", 0.25);
    }
    return;
  }
  // While the station is off screen (the page panned away from it), the
  // ping isn't drawn, so the repaint it costs the map every frame is skipped
  // until it comes back.
  const onScreen = () => {
    const st = state.station && state.stations.get(state.station);
    if (!st) return true;
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    const reach = disc() + 18 + 2; // the ping at its largest
    const p = map.project([st.lon, st.lat]);
    return p.x > -reach && p.x < w + reach && p.y > -reach && p.y < h + reach;
  };
  let last = 0;
  const step = (now) => {
    if (now - last > 33 && !document.hidden && onScreen()) {
      last = now;
      const t = now % (PING_MS + PING_REST_MS);
      const resting = t > PING_MS;
      const k = resting ? 0 : t / PING_MS;
      const grow = 1 - (1 - k) ** 3; // ease out
      const opacity = resting ? 0 : 0.4 * (1 - k) ** 1.5;
      for (const l of layers) {
        map.setPaintProperty(l, "circle-radius", radius(l, grow * 18));
        map.setPaintProperty(l, "circle-opacity", opacity);
      }
    }
    pingRaf = requestAnimationFrame(step);
  };
  pingRaf = requestAnimationFrame(step);
}

function setUrlSelection() {
  const url = new URL(location.href);
  url.searchParams.delete("train");
  url.searchParams.delete("station");
  url.searchParams.delete("railroad");
  url.searchParams.delete("line");
  url.searchParams.delete("work");
  if (state.work) url.searchParams.set("work", state.work);
  if (state.selected) url.searchParams.set("train", state.selected);
  if (state.railroad) url.searchParams.set("railroad", state.railroad);
  if (state.line) url.searchParams.set("line", state.line);
  if (state.station) url.searchParams.set("station", state.station);
  history.replaceState(null, "", url);
}

function showDetailView(open) {
  if (open) putPanelAway(false);
  if (!open && $("view-list").hidden) pageIn($("agencies"));
  if (!open) pageKeys.delete($("train-detail")); // the next page opened comes in anew
  histMapSoon();
  $("view-list").hidden = open;
  $("view-train").hidden = !open;
  $("follow-btn").hidden = !state.selected;
  $("share-btn").hidden = !state.selected;
  delete $("train-detail").dataset.scrollTop;
  $("train-detail").scrollTop = 0;
  syncLivePanel();
  applyWash(); // back at a list: the tint goes
}

function select(id, { fly = true } = {}) {
  const opened = id && state.trains.get(id);
  if (opened) remember({ kind: "train", id, agency: opened.agency, name: trainTitle(opened), number: opened.number || "" });
  if (opened) needData(opened.agency); // its stops' stations, abroad
  if (id) leavePage({ train: id });
  if (state.trackSheet?.id !== id) closeTrackSheet();
  state.railroad = null;
  state.line = null;
  state.work = null;
  syncBack();
  if (state.selected !== id) state.car = null;
  state.selected = id;
  state.station = null;
  state.predictions = null;
  setUrlSelection();
  applySelectionFilter();
  showDetailView(!!id);
  if (!id) {
    setFollow(false);
    renderAll();
    return;
  }
  renderDetail();
  refreshDetails();
  const t = state.trains.get(id);
  if (t && fly) {
    map.flyTo({
      center: [targetOf(t).lon, targetOf(t).lat], // where it's drawn (on the track)
      zoom: Math.max(map.getZoom(), 9),
      padding: panelPadding(),
      duration: 900,
    });
  }
  if (isPhone) setSheet("");
}

let predictionTimer;
async function refreshPredictions(st) {
  const place = st.members.find((m) => m.agency === "mbta");
  if (!place || state.station !== st.id) return;
  try {
    state.predictions = await mbtaPredictions(place.id);
  } catch {
    state.predictions = [];
  }
  if (state.station === st.id) renderDetail();
}
// A station's notices, and its NJ Transit departure board for the tracks
// (through the relay).
async function refreshStationExtras(st) {
  loadUsualTracks(st);
  const njt = st.members.find((m) => m.agency === "njt" && m.code);
  const mbta = st.members.find((m) => m.agency === "mbta");
  const amtrak = st.members.find((m) => m.agency === "amtrak");
  const [notices, board, facilities, address, lifts] = await Promise.all([
    stationNotices(st).catch(() => []),
    njt && RELAY ? fetch(`${RELAY.replace(/\/$/, "")}/njt-board/${encodeURIComponent(njt.code)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null,
    mbta ? mbtaFacilities(mbta.id).catch(() => null) : null,
    amtrak ? amtrakAddress(amtrak.code || amtrak.id).catch(() => null) : null,
    stationLifts(st, RELAY).catch(() => null),
  ]);
  if (state.station !== st.id) return;
  const tracks = new Map((board?.items || []).filter((x) => x.track).map((x) => [String(x.trainID), x.track]));
  state.stationExtras = { id: st.id, notices, tracks, facilities, address, lifts };
  renderDetail();
}

function selectStation(id, { fly = true } = {}) {
  const openedSt = state.stations.get(id);
  if (openedSt) remember({ kind: "station", id, agency: openedSt.agencies[0], name: openedSt.name });
  const st = state.stations.get(id);
  // A station abroad (a recent one) opens once its region is in.
  if (!st) return void needData(String(id).split(":")[0])?.then(() => state.stations.has(id) && selectStation(id, { fly }));
  leavePage({ station: id });
  state.selected = null;
  state.railroad = null;
  state.line = null;
  state.work = null;
  state.station = id;
  state.predictions = null;
  syncBack();
  setFollow(false);
  setUrlSelection();
  applySelectionFilter();
  showDetailView(true);
  renderDetail();
  clearInterval(predictionTimer);
  if (state.stationExtras?.id !== id) state.stationExtras = null;
  refreshStationExtras(st);
  if (st.agencies.includes("mbta")) refreshPredictions(st);
  predictionTimer = setInterval(() => {
    if (st.agencies.includes("mbta")) refreshPredictions(st);
    refreshStationExtras(st);
  }, 30000);
  if (fly) {
    map.flyTo({ center: [stationPos(st).lon, stationPos(st).lat], zoom: Math.max(map.getZoom(), 12), padding: panelPadding(), duration: 900 });
  }
  if (isPhone) setSheet("");
}

// ---------- Back ----------
// Back goes to the page the reader was on, and names it. A page opened from
// another (a line from its railroad, a train from that line, a station from
// that train, a train tapped on the map over any of them) puts the one it
// was opened from on the trail; Back takes the last one off and reopens
// it. With nothing on the trail it goes to the list the panel was showing
// (every railroad, a country, search results, one of the pages), named
// likewise. Not to the page's parent: a train opened from the Northeast
// Regional's page goes back to the Northeast Regional, not to Amtrak, and
// Amtrak opened from every railroad goes back to "All railroads".
const trail = []; // { train } | { station } | { railroad, line } | { work }
const pageOpen = () => (state.selected ? { train: state.selected } : state.station ? { station: state.station }
  : state.work ? { work: state.work } : state.railroad ? { railroad: state.railroad, line: state.line || null } : state.pastTrip ? { trip: state.pastTrip } : null);
const samePage = (a, b) => Boolean(a && b) && a.trip === b.trip && a.train === b.train && a.station === b.station && a.work === b.work && a.railroad === b.railroad && (a.line || null) === (b.line || null);
// Before a page opens: the one it's opened from goes on the trail.
function leavePage(next) {
  keepOnTrail(next);
  state.pastTrip = next.trip || null;
}
function keepOnTrail(next) {
  if (goingBack) return;
  const from = pageOpen();
  if (!from) return void (trail.length = 0); // opened from a list: nothing before it
  if (samePage(from, next)) return;
  // A page already on the trail is gone back to, not stacked again (a
  // train and its station, opened from each other over and over).
  const at = trail.findIndex((p) => samePage(p, next));
  if (at >= 0) trail.length = at;
  else trail.push(from);
  if (trail.length > 30) trail.shift();
}
// What Back goes to, in a word: the last page on the trail, or the list.
function backLabel() {
  for (let i = trail.length - 1; i >= 0; i--) {
    const p = trail[i], t = p.train && state.trains.get(p.train), st = p.station && state.stations.get(p.station);
    if (t) return t.number ? T("Train {n}", { n: t.number }) : trainTitle(t);
    if (st) return st.name;
    if (p.trip) return T("Trip");
    if (p.work && works.some((w) => w.id === p.work)) return T("Construction");
    // (Its name in full, cut short if long: Trenitalia Regionale's short
    // name is "Regionale", which is also its busiest line's.)
    if (p.railroad && AGENCIES[p.railroad]) return p.line || AGENCIES[p.railroad].name;
  }
  if (accountsOn() && state.tab === "trips") return T("My trips");
  if (accountsOn() && state.tab === "history") return T("History");
  if (state.query.trim()) return T("Search");
  if (openCountry === "*") return T("All railroads");
  if (openCountry) return countryName(openCountry);
  return T(accountsOn() ? "Browse" : "Home");
}
const syncBack = () => setBack(backLabel());

function closeDetail() {
  goingBack = true;
  try {
    return closeDetailTo();
  } finally {
    goingBack = false;
  }
}
function closeDetailTo() {
  clearInterval(predictionTimer);
  closeTrackSheet();
  // The last page on the trail that's still there (a train may have
  // finished its run since).
  state.pastTrip = null;
  for (let back; (back = trail.pop());) {
    if (back.trip && pastTripLegs(back.trip)) return openPastTrip(back.trip);
    if (back.train && state.trains.has(back.train)) return select(back.train, { fly: false });
    if (back.station && state.stations.has(back.station)) return selectStation(back.station, { fly: false });
    if (back.railroad && AGENCIES[back.railroad]) return openRailroad(back.railroad, { fly: false, line: back.line || null });
    if (back.work && works.some((w) => w.id === back.work)) return openWork(back.work, { fly: false });
  }
  state.work = null;
  state.station = null;
  state.railroad = null;
  state.line = null;
  state.car = null;
  select(null);
}

function panelPadding() {
  const top = 0;
  if (isPhone) {
    // Clear of the sheet, at the detent it's at (or headed for).
    return { bottom: sheetHeights()[sheetMode()], top: 0, left: 0, right: 0 };
  }
  // From where the panel (or, put away, the rail) sits, not where it is
  // mid-slide: offsetLeft and offsetWidth leave its transform out.
  const side = panelAway ? $("tabbar") : $("panel");
  return { left: side.offsetLeft + side.offsetWidth, top, bottom: 0, right: 0 };
}

function setFollow(on) {
  state.follow = on;
  $("follow-btn")?.setAttribute("aria-pressed", String(on));
}

// ---------- Events ----------

const canHover = matchMedia("(hover: hover)").matches;
const coarsePointer = matchMedia("(pointer: coarse)").matches;
const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, focusAfterOpen: false, offset: 14, className: "hover-card" });

// Hovering a track names the railroads that run on it.
const RAIL_LAYERS = ["tt-rail-0", "tt-rail-1", "tt-rail-2"];
map.on("mousemove", (e) => {
  if (!canHover || !map.getLayer("tt-rail-0") || hoverCars(e)) return;
  const box = [[e.point.x - 3, e.point.y - 3], [e.point.x + 3, e.point.y + 3]];
  // A train or station under the pointer (or its callout) wins over the track.
  const over = ["tt-trains", ...STATION_LAYERS, "tt-station-selected-label"].filter((l) => map.getLayer(l));
  const near = [[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]];
  if (hoverStation || map.queryRenderedFeatures(near, { layers: over }).some(shownAt)) {
    if (popup._railHover) popup.remove();
    popup._railHover = false;
    return;
  }
  const broken = map.getLayer("tt-disruption-gap") && map.queryRenderedFeatures(box, { layers: ["tt-disruption-gap"] })[0];
  if (broken) {
    popup.setLngLat(e.lngLat).setHTML(disruptionCard(broken.properties.id)).addTo(map);
    popup._railHover = true;
    return;
  }
  // Construction: its card, and a pointer, as it opens its page.
  const work = workAt(near);
  map.getCanvas().style.cursor = work ? "pointer" : "";
  if (work) {
    popup.setLngLat(e.lngLat).setHTML(workCard(work)).addTo(map);
    popup._railHover = true;
    return;
  }
  const rail = map.queryRenderedFeatures(box, { layers: RAIL_LAYERS })[0];
  if (!rail) {
    if (popup._railHover) popup.remove();
    popup._railHover = false;
    return;
  }
  const nets = ["a", "b", "c"].map((k) => rail.properties[k]).filter(Boolean);
  popup
    .setLngLat(e.lngLat)
    .setHTML(nets.map((n) => `<div class="rail-net"><span class="dot" style="background:${NETWORKS[n]?.color || "#8d95a3"}"></span>${esc(NETWORKS[n]?.name || T("Commuter rail"))}</div>`).join(""))
    .addTo(map);
  popup._railHover = true;
});

// A train drawn car by car under the pointer: its card, at its front.
// Whether there is one (or a count of folded trains).
let overCars = false;
function hoverCars(e) {
  const hit = trainCars.hit(e.point);
  if (!hit) {
    if (overCars) leaveTrain();
    return (overCars = false);
  }
  overCars = true;
  hoverStationTo(null);
  popup._railHover = false;
  map.getCanvas().style.cursor = "pointer";
  if (hit.t) showTrainCard(hit.t, map.unproject([hit.x, hit.y]));
  else popup.remove();
  return true;
}

const STATION_LAYERS = ["tt-stations-major", "tt-stations-minor", "tt-station-labels", "tt-footprint-fill"];

// The station callout (its name in a tag above it) shows on the selected
// station and on the one under the pointer, so clicking a hovered station
// doesn't change its label. The callout replaces its plain label.
let hoverStation = null;
function applyStationCallouts() {
  if (!map.getLayer("tt-station-selected-label")) return;
  const ids = [state.station, hoverStation].filter(Boolean);
  map.setFilter("tt-station-selected-label", ["in", ["get", "id"], ["literal", ids]]);
  map.setFilter("tt-station-labels", ["all", [">=", ["zoom"], ["get", "lz"]], ["!", ["in", ["get", "id"], ["literal", ids]]]]);
}
function hoverStationTo(id) {
  if (id === hoverStation) return;
  hoverStation = id;
  if (id && popup._railHover) { popup.remove(); popup._railHover = false; } // the track's popup gives way
  applyStationCallouts();
}

// One click handler so a train sitting on a station wins over the station.
map.on("click", (e) => {
  // A finger's width on touch screens, a little less with a mouse; of the
  // trains under it, the nearest.
  const r = coarsePointer ? 22 : 10;
  const box = [[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]];
  const nearest = (fs) => fs.map((f) => {
    const p = map.project(f.geometry.coordinates);
    return [f, (p.x - e.point.x) ** 2 + (p.y - e.point.y) ** 2];
  }).sort((a, b) => a[1] - b[1])[0]?.[0];
  const cars = trainCars.hit(e.point, coarsePointer ? 14 : 5);
  if (cars?.t) return select(cars.t.id);
  // A count of trains folded together: in until each has its lane.
  if (cars) return map.easeTo({ center: map.unproject([cars.more.x, cars.more.y]), zoom: Math.min(17, Math.max(16.4, map.getZoom() + 0.8)) });
  const train = nearest(map.queryRenderedFeatures(box, { layers: ["tt-trains", "tt-labels"].filter((l) => map.getLayer(l)) }).filter(shownAt));
  if (train) return select(train.properties.id);
  const station = map.queryRenderedFeatures(box, { layers: [...STATION_LAYERS, "tt-station-selected-label"].filter((l) => map.getLayer(l)) }).find(shownAt);
  if (station) return selectStation(station.properties.id);
  // A disruption, tapped (phones have no hover): its card, until the next tap.
  const broken = map.getLayer("tt-disruption-gap") && map.queryRenderedFeatures([[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]], { layers: ["tt-disruption-gap"] })[0];
  if (broken) {
    popup.setLngLat(e.lngLat).setHTML(disruptionCard(broken.properties.id)).addTo(map);
    popup._railHover = true;
    return;
  }
  // Construction opens its own page.
  const work = workAt([[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]]);
  if (work) {
    if (popup._railHover) { popup.remove(); popup._railHover = false; }
    return openWork(work);
  }
  if (popup._railHover) { popup.remove(); popup._railHover = false; }
  // A tap on the map itself puts the panel away, from whatever page is open
  // (unless it's closing Settings, which the same tap does).
  if (!$("settings-menu").hidden || document.querySelector(".acct-sheet, .keys-sheet")) return;
  // In a country picked from its pin: a train's, station's or railroad's
  // page steps back to the country's page, and the country's page, tapped
  // out of, leaves the country.
  if (ovFocus && openCountry && openCountry !== "*" && !isAway()) {
    if (state.selected || state.station || state.railroad || state.work || state.pastTrip) return goHome();
    if (countryPageShown()) return leaveCountry({ away: true });
  }
  if (state.selected || state.station || state.railroad || state.work || state.pastTrip) goHome();
  putPanelAway(true);
});

function goHome() {
  trail.length = 0; // home, not the page before
  Object.assign(state, { station: null, railroad: null, line: null, car: null, work: null, pastTrip: null });
  setFollow(false);
  closeDetail();
}

for (const layer of STATION_LAYERS) {
  map.on("mousemove", layer, (e) => {
    if (overCars || map.queryRenderedFeatures(e.point, { layers: ["tt-trains"] }).some(shownAt)) return;
    const f = e.features.find(shownAt);
    map.getCanvas().style.cursor = f ? "pointer" : "";
    if (canHover) hoverStationTo(f?.properties.id ?? null);
  });
  map.on("mouseleave", layer, () => {
    map.getCanvas().style.cursor = "";
    hoverStationTo(null);
  });
}

map.on("mousemove", "tt-trains", (e) => {
  const f = e.features.find(shownAt);
  map.getCanvas().style.cursor = f ? "pointer" : "";
  if (!canHover || !f) return;
  const t = state.trains.get(f.properties.id);
  if (t) showTrainCard(t, f.geometry.coordinates);
});
function showTrainCard(t, at) {
  popup.setLngLat(at);
  // Redrawn only when the train or its data changes: the cars are drawings.
  const key = `${t.id}|${t.updated}|${state.units}`;
  if (popup._ttKey !== key) {
    popup._ttKey = key;
    popup.setHTML(hoverCard(t));
  }
  if (!popup.isOpen()) popup.addTo(map);
}

// The card shown hovering a train on a computer: its plate and name, its
// cars, and its next stop and whether it's on time.
function hoverCard(t) {
  const a = AGENCIES[t.agency];
  const next = t.stops?.find((s) => s.status === "next") || t.stops?.find((s) => s.status === "future");
  const status = statusSpan(t, "status-t");
  const where = next
    ? `<span class="hc-k">${T("Next")}</span> <strong>${esc(next.name)}</strong>${next.time ? ` · ${esc(fmtTime(next.time, next.tz))}` : ""}`
    // Railroads that give only the next stop's name (SEPTA, GO...).
    : t.nextStop ? `<span class="hc-k">${T("Next")}</span> <strong>${esc(t.nextStop)}</strong>`
    : t.destination ? `${T("to")} <strong>${esc(t.destination)}</strong>` : "";
  return `<div class="t">${plate(t.number || a.short, a.color, "xs")}<span>${esc(trainTitle(t))}</span></div>
    ${where || status ? `<div class="s">${[where, status].filter(Boolean).join(" · ")}</div>` : ""}`;
}
function leaveTrain() {
  map.getCanvas().style.cursor = "";
  popup._ttKey = null;
  popup.remove();
}
map.on("mouseleave", "tt-trains", leaveTrain);

map.on("dragstart", () => state.follow && setFollow(false));

on("back-btn", "click", closeDetail);
on("tracked", "click", (e) => {
  const ask = e.target.closest("[data-ride-ask]");
  if (ask) {
    if (e.target.closest("[data-ask-yes]")) return answerRideAsk(ask.dataset.rideAsk, true);
    if (e.target.closest("[data-ask-no]")) return answerRideAsk(ask.dataset.rideAsk, false);
    return;
  }
  const guess = e.target.closest("[data-ride-guess]");
  if (guess) return answerRideGuess(guess.dataset.rideGuess, e.target.closest("[data-ride-no]") ? "no" : e.target.closest("[data-ride-yes]") ? "yes" : "open");
  const loc = e.target.closest("[data-ride-mode]");
  if (loc) return toggleRideMode(loc.dataset.rideMode);
  const x = e.target.closest("[data-untrack]");
  if (x) return untrack(x.dataset.untrack);
  const rr = e.target.closest("[data-railroad]");
  if (rr) return openRailroad(rr.dataset.railroad);
  const card = e.target.closest("[data-track-open]");
  if (card) openTracked(card.dataset.trackOpen);
});
on("tracked", "keydown", (e) => {
  const card = e.target.closest("[data-track-open]");
  // (A button in the row, × or the location toggle, presses itself.)
  if (card && !e.target.closest("button") && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    openTracked(card.dataset.trackOpen);
  }
});

function openCar(fig) {
  const i = Number(fig.dataset.car);

  // On a line's page, the cars are its typical train's.
  const id = state.selected || (state.pastTrip ? `past:${state.pastTrip}` : state.line ? fleetTrain(state.railroad, state.line).id : null);
  state.car = state.car?.id === id && state.car.i === i ? null : { id, i, page: false };
  renderDetail();
}
on("train-detail", "keydown", (e) => {
  const stationLi = e.target.closest?.("li[data-station]");
  if (stationLi && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); return stationLi.click(); }
  const stopLink = e.target.closest?.("[data-stop-station]");
  if (stopLink && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); return openStop(stopLink); }
  const fig = e.target.closest?.("[data-car]");
  if (fig && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openCar(fig); }
});
function openStop(li) {
  const t = state.trains.get(state.selected);
  selectStation(li.dataset.stopStation); // Back from it goes to the train (the trail)
}
on("train-detail", "click", (e) => {
  const edit = e.target.closest("[data-trip-edit]");
  if (edit) return loadAccount().then((a) => a?.editTrip(edit.dataset.tripEdit));
  const work = e.target.closest("[data-work]");
  if (work) return openWork(work.dataset.work);
  if (e.target.closest("[data-fold-past]")) {
    pastOpen.has(state.selected) ? pastOpen.delete(state.selected) : pastOpen.add(state.selected);
    renderDetail();
    $("train-detail").querySelector("[data-fold-past]")?.focus({ preventScroll: true });
    return;
  }
  const stopLink = e.target.closest("[data-stop-station]");
  if (stopLink) return openStop(stopLink);
  const view = e.target.closest("[data-station-view]");
  if (view) { state.stationView = view.dataset.stationView; return renderDetail(); }
  const fig = e.target.closest("[data-car]");
  if (fig) return openCar(fig);
  const info = e.target.closest("[data-consist-info]");
  if (info) {
    const strip = info.closest(".consist").querySelector(".consist-strip");
    const car = strip.querySelector('[aria-pressed="true"]') || [...strip.children].find((c) => c.offsetLeft + c.offsetWidth > strip.scrollLeft);
    if (car) openCar(car);
    return;
  }
  if (e.target.closest("[data-fleet-all]")) {
    state.fleetAll = state.fleetAll === state.railroad ? null : state.railroad;
    renderDetail();
    $("train-detail").querySelector("[data-fleet-all]")?.focus({ preventScroll: true });
    return;
  }
  // A car in a railroad page's fleet: straight to its model page.
  const kind = e.target.closest("[data-fleet-car]");
  if (kind && state.railroad) {
    const { route, number, train, i } = kind.dataset;
    state.car = { id: `fleet:${state.railroad}`, i: Number(i), page: true, fleet: route, number: number || null, train: train || null };
    renderDetail();
    $("train-detail").scrollTop = 0;
    return;
  }
  if (e.target.closest("[data-car-close]")) { state.car = null; return renderDetail(); }
  if (e.target.closest("[data-model-more]") && state.car) { state.car.page = true; renderDetail(); $("train-detail").scrollTop = 0; return; }
  if (e.target.closest("[data-model-back]") && state.car) {
    if (state.car.fleet != null) state.car = null; // back to the railroad page
    else state.car.page = false;
    return renderDetail();
  }
  const lineBtn = e.target.closest("button[data-line]");
  if (lineBtn && state.railroad) return openLine(state.railroad, lineBtn.dataset.line);
  if (e.target.closest("[data-works-toggle]")) {
    state.worksOpen = state.worksOpen === state.station ? null : state.station;
    renderDetail();
    $("train-detail").querySelector("[data-works-toggle]")?.focus({ preventScroll: true });
    return;
  }
  if (e.target.closest("[data-lifts-toggle]")) {
    state.liftsOpen = !state.liftsOpen;
    return renderDetail();
  }
  const servedToggle = e.target.closest("[data-served-toggle]");
  if (servedToggle) {
    const id = servedToggle.dataset.servedToggle;
    state.servedOpen.has(id) ? state.servedOpen.delete(id) : state.servedOpen.add(id);
    return renderDetail();
  }
  const openLineBtn = e.target.closest("[data-open-line]"), railroadBtn = e.target.closest("[data-railroad]");
  if (openLineBtn || railroadBtn) {
    if (openLineBtn) openLine(openLineBtn.dataset.lineRailroad, openLineBtn.dataset.openLine);
    else openRailroad(railroadBtn.dataset.railroad);
    return;
  }
  const section = e.target.closest("[data-rr-section]");
  if (section) {
    const key = section.dataset.rrSection;
    state.rrCollapsed.has(key) ? state.rrCollapsed.delete(key) : state.rrCollapsed.add(key);
    store.set("tt-rr-collapsed", [...state.rrCollapsed]);
    return renderDetail();
  }
  if (e.target.closest("[data-notices-toggle]")) {
    state.noticesCollapsed = !state.noticesCollapsed;
    store.set("tt-notices-collapsed", state.noticesCollapsed);
    return renderDetail();
  }
  const loc = e.target.closest("[data-ride-mode]");
  if (loc) return toggleRideMode(loc.dataset.rideMode);
  const track = e.target.closest("[data-track]");
  if (track) {
    const t = state.trains.get(track.dataset.track);
    if (t) openTrackSheet(t);
    return;
  }
  const stop = e.target.closest("[data-untrack]");
  if (stop) return untrack(stop.dataset.untrack);
  const b = e.target.closest("[data-select]");
  if (b) select(b.dataset.select); // Back from it goes to the page it was opened from (the trail)
  const st = e.target.closest("[data-station]");
  if (st) selectStation(st.dataset.station);
});
on("follow-btn", "click", () => {
  setFollow(!state.follow);
  const t = state.trains.get(state.selected);
  if (state.follow && t) map.easeTo({ center: [t.lon, t.lat], padding: panelPadding() });
});

// Share the open train: on a phone or tablet, the system's share sheet;
// on a computer (and with C), a link copied, the button showing a tick for
// a moment.
const copyIcon = $("share-btn").innerHTML;
const shareSheet = Boolean(navigator.share) && matchMedia("(pointer: coarse)").matches;
if (shareSheet) {
  $("share-btn").title = T("Share");
  $("share-btn").setAttribute("aria-label", T("Share"));
}
on("share-btn", "click", async (e) => {
  const t = state.trains.get(state.selected);
  if (!t) return;
  const btn = $("share-btn");
  const url = `${location.origin}${location.pathname}?train=${encodeURIComponent(t.id)}`;
  if (shareSheet && e.isTrusted) {
    try {
      return await navigator.share({ title: `${trainTitle(t)}${t.number ? ` ${t.number}` : ""}`, url });
    } catch (err) {
      if (err?.name === "AbortError") return; // closed without sharing
    }
  }
  try {
    await navigator.clipboard.writeText(url);
  } catch {
    return toast(url);
  }
  toast(T("Link copied."));
  btn.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  clearTimeout(btn._reset);
  btn._reset = setTimeout(() => { btn.innerHTML = copyIcon; }, 1500);
});

on("search", "input", (e) => {
  // A new search may be for a railroad off screen: every one is fetched
  // once, and every region's stations and timetables.
  if (!state.query.trim() && e.target.value.trim()) {
    wakeSources(true);
    dataRegions()?.then((m) => m?.loadAll());
  }
  state.query = e.target.value;
  $("results").scrollTop = 0;
  scheduleResults();
  if (isPhone && state.query) setSheet("expanded");
});
on("filters", "change", (e) => {
  const key = e.target.dataset.filter;
  if (!key) return;
  // Filters may be for railroads off screen, as a search may.
  if (!filtersOn()) {
    wakeSources(true);
    dataRegions()?.then((m) => m?.loadAll());
  }
  state.filters[key] = e.target.value;
  renderResults();
  if (isPhone) setSheet("expanded");
});
on("filters", "click", (e) => {
  if (!e.target.closest("[data-filters-clear]")) return;
  state.filters = { kind: "", country: "", region: "", agency: "" };
  renderResults();
});
// Cancel (phones, while searching): the search is let go, and the sheet
// goes back to where it sits.
on("search-cancel", "click", () => {
  $("search").value = "";
  state.query = "";
  state.filters = { kind: "", country: "", region: "", agency: "" };
  $("search").blur();
  renderResults();
  if (isPhone) setSheet("");
});
function focusSearch() {
  if (state.selected || state.station || state.railroad || state.work || state.pastTrip) goHome();
  if (openCountry && openCountry !== "*") closeCountryPage();
  putPanelAway(false);
  if (state.tab !== "browse") setTab("browse");
  if (isPhone) setSheet("expanded");
  $("search").focus();
  $("search").select();
}
on("search", "focus", () => { if (isPhone) setSheet("expanded"); });
on("search", "keydown", (e) => {
  if (e.key === "Enter") {
    if (resultsFrame) renderResults(); // the last letters' results first
    $("results").querySelector(".result:not([data-route-pick])")?.click();
  }
  if (e.key === "Escape") {
    if (!state.query && !isPhone && document.body.classList.contains("has-tabs")) {
      putPanelAway(true);
      $("tabbar").querySelector('[data-tab="browse"]')?.focus();
      return;
    }
    e.target.value = "";
    state.query = "";
    renderResults();
  }
});

// Adding a train found in Browse to My trips: from one station to another,
// at once; a train running now or later today, by its trip's form, filled
// in from its first stop to its last, for the rider to set their own.
const withAccount = (fn) => loadAccount().then((a) => a && (a.user ? fn(a) : a.open("signin")));
function addFound(e) {
  const route = e.target.closest("[data-add-route], [data-route-pick]");
  if (route) {
    const r = routeShown?.trains[Number(route.dataset.addRoute ?? route.dataset.routePick)];
    if (!r) return true;
    const row = { agency: r.agency, number: r.number, route: r.route, service_date: routeShown.day,
      from_name: r.fromName, from_key: r.fromKey, to_name: r.toName, to_key: r.toKey, depart_at: r.departAt, arrive_at: r.arriveAt };
    withAccount((a) => (route.dataset.addRoute != null ? a.add(row) : a.addFrom(row)));
    return true;
  }
  const live = e.target.closest("[data-add-train]");
  if (live) {
    const t = state.trains.get(live.dataset.addTrain);
    if (!t) return true;
    const first = t.stops?.[0], last = t.stops?.[t.stops.length - 1];
    withAccount((a) => a.addFrom({ agency: t.agency, number: t.number, route: t.route || null, service_date: localDay(),
      from_name: first?.name || t.origin || null, from_key: first?.key || null, to_name: last?.name || t.destination || null, to_key: last?.key || null,
      depart_at: first?.scheduled || first?.time || null, arrive_at: last?.scheduled || last?.time || null }));
    return true;
  }
  const later = e.target.closest("[data-add-later]");
  if (later) {
    const u = laterShown.get(later.dataset.addLater);
    if (!u) return true;
    withAccount((a) => a.addFrom({ agency: u.id, number: u.number, route: u.line || null, service_date: localDay(u.at, u.tz),
      from_name: u.origin || null, to_name: u.dest || null, depart_at: new Date(u.at).toISOString() }));
    return true;
  }
  return false;
}
on("results", "change", (e) => {
  if (!e.target.matches("[data-route-date]") || !e.target.value) return;
  state.routeDay = e.target.value;
  renderResults();
});
on("results", "click", (e) => {
  if (addFound(e)) return;
  // A railroad's name, before the row it's in.
  const rr = e.target.closest("[data-railroad]");
  if (rr) return openRailroad(rr.dataset.railroad);
  const day = e.target.closest("[data-route-day]");
  if (day) {
    state.routeDay = day.dataset.routeDay === localDay() ? null : day.dataset.routeDay;
    return renderResults();
  }
  // A train later today: show or hide its stops.
  const up = e.target.closest("[data-upcoming]");
  if (up) {
    state.upcomingOpen = state.upcomingOpen === up.dataset.upcoming ? null : up.dataset.upcoming;
    return renderResults();
  }
  // A car found by its number: its train, with the car's card open.
  const car = e.target.closest("[data-car-train]");
  if (car) {
    select(car.dataset.carTrain);
    if (car.dataset.carI !== "") {
      state.car = { id: car.dataset.carTrain, i: Number(car.dataset.carI) };
      renderDetail();
    }
    return;
  }
  const ln = e.target.closest("[data-open-line]");
  if (ln) return openLine(ln.dataset.lineRailroad, ln.dataset.openLine);
  const b = e.target.closest("[data-select]");
  const st = e.target.closest("[data-station]");
  if (b) select(b.dataset.select);
  else if (st) selectStation(st.dataset.station);
});

on("recents", "click", (e) => {
  if (e.target.closest("[data-recents-clear]")) {
    state.recents = [];
    store.set("tt-recents", []);
    return renderRecents();
  }
  const b = e.target.closest("[data-recent-kind]");
  if (!b) return;
  const { recentKind: kind, recentId: id } = b.dataset;
  if (kind === "train") select(id);
  else if (kind === "station") selectStation(id);
  else if (kind === "railroad") openRailroad(id);
  else openLine(id.slice(0, id.indexOf("|")), id.slice(id.indexOf("|") + 1));
});

on("list-top", "click", (e) => {
  if (!e.target.closest("[data-country-back]")) return;
  // Out of a picked country's page: out of the country.
  if (openCountry && openCountry !== "*") return ovFocus ? leaveCountry() : closeCountryPage();
  setOpenCountry(null);
  return renderAgencies();
});
on("agencies", "click", (e) => {
  // A railroad, or its name in a train's or a trip's row.
  const rr = e.target.closest("[data-railroad]");
  if (rr) return openRailroad(rr.dataset.railroad);
  // Near you: find them, track a train, or open one.
  if (e.target.closest("[data-near-locate]")) return locateNear();
  const nearTrack = e.target.closest("[data-near-track]");
  if (nearTrack) {
    const t = state.trains.get(nearTrack.dataset.nearTrack);
    if (!t) return;
    select(t.id);
    return openTrackSheet(t);
  }
  const near = e.target.closest("[data-select]");
  if (near) return select(near.dataset.select);
  // The pages: Settings (phones), signing in, a trip (its form), a new one,
  // one taken, another page, History's year.
  if (e.target.closest("[data-settings]")) {
    e.stopPropagation();
    return toggleMenu();
  }
  const provider = e.target.closest("[data-signin-provider]");
  if (provider) return loadAccount().then((a) => a?.signInWith(provider.dataset.signinProvider));
  if (e.target.closest("[data-signin-email]")) return loadAccount().then((a) => a?.open("signin"));
  const go = e.target.closest("[data-tab-go]");
  if (go) return setTab(go.dataset.tabGo);
  if (e.target.closest("[data-trip-add]")) return loadAccount().then((a) => a?.addTrip());
  const taken = e.target.closest("[data-trip-taken]");
  if (taken) return account?.markTaken(taken.dataset.tripTaken);
  const trip = e.target.closest("[data-trip]");
  if (trip) return loadAccount().then((a) => a?.editTrip(trip.dataset.trip));
  const histStation = e.target.closest("[data-station]");
  if (histStation) return selectStation(histStation.dataset.station);
  if (e.target.closest("[data-all-railroads]")) {
    setOpenCountry("*");
    renderAgencies();
    $("agencies").scrollTop = 0;
    return;
  }
  const country = e.target.closest("[data-country]");
  if (country) return pickCountry(country.dataset.country, { page: true });
  // A country page's sections fold as a railroad's do.
  const section = e.target.closest("[data-rr-section]");
  if (section) {
    const key = section.dataset.rrSection;
    state.rrCollapsed.has(key) ? state.rrCollapsed.delete(key) : state.rrCollapsed.add(key);
    store.set("tt-rr-collapsed", [...state.rrCollapsed]);
    return renderAgencies();
  }
  const toggle = e.target.closest("[data-toggle]");
  if (toggle) {
    const id = toggle.dataset.toggle;
    state.hidden.has(id) ? state.hidden.delete(id) : state.hidden.add(id);
    store.set("tt-hidden", [...state.hidden]);
    redraw();
    redrawStations();
    redrawRail();
    renderAll();
  }
});


// ---------- Settings menu ----------

function applyTheme() {
  const next = resolveTheme();
  for (const b of $("theme-choice")?.children || []) b.setAttribute("aria-pressed", String(b.dataset.themeChoice === themePref));
  if (next === theme) return;
  theme = next;
  document.documentElement.dataset.theme = theme;
  // diff:false forces a full reload so "style.load" fires and our layers are
  // re-added; a diffed swap silently drops them.
  map.setStyle(STYLES[theme], { diff: false });
}
prefersDark.addEventListener("change", () => themePref === "auto" && applyTheme());

on("theme-choice", "click", (e) => {
  const b = e.target.closest("[data-theme-choice]");
  if (!b) return;
  themePref = b.dataset.themeChoice;
  store.set("tt-theme", themePref);
  applyTheme();
});

// Language: English, French, or the browser's ("auto"). The page reloads in it.
for (const b of $("lang-choice")?.children || []) b.setAttribute("aria-pressed", String(b.dataset.lang === langPref));
on("lang-choice", "click", (e) => {
  const b = e.target.closest("[data-lang]");
  if (!b || b.dataset.lang === langPref) return;
  store.set("tt-lang", b.dataset.lang);
  location.reload();
});

function applyUnits() {
  for (const b of $("units-choice")?.children || []) b.setAttribute("aria-pressed", String(b.dataset.units === state.units));
  scaleBar.setUnit(state.units === "km" ? "metric" : "imperial");
}
on("units-choice", "click", (e) => {
  const b = e.target.closest("[data-units]");
  if (!b) return;
  state.units = b.dataset.units;
  store.set("tt-units", state.units);
  applyUnits();
  renderAll();
});

function applyLabels() {
  for (const b of $("labels-choice")?.children || []) b.setAttribute("aria-pressed", String(b.dataset.labels === state.labels));
}
on("labels-choice", "click", (e) => {
  const b = e.target.closest("[data-labels]");
  if (!b) return;
  state.labels = b.dataset.labels;
  store.set("tt-labels", state.labels);
  applyLabels();
  applySelectionFilter();
  redraw();
});
on("colorblind-toggle", "change", (e) => {
  state.colorblind = e.target.checked;
  store.set("tt-colorblind", state.colorblind);
  document.documentElement.toggleAttribute("data-colorblind", state.colorblind);
});
on("clock-toggle", "change", (e) => {
  state.clock24 = e.target.checked;
  store.set("tt-clock24", state.clock24);
  renderAll();
});

function setShowStations(on) {
  state.showStations = on;
  store.set("tt-stations", on);
  setChecked("stations-toggle", on);
  for (const id of ["tt-stations-minor", "tt-stations-major", "tt-station-labels", "tt-footprint-fill", "tt-footprint-line", "tt-work-rings"]) {
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
  }
}
on("stations-toggle", "change", (e) => setShowStations(e.target.checked));



// Times are shown in the viewer's own time (the default) or in each
// station's. A list of zones to pick from this once was named North
// America's only, on a map of four continents.
function applyTimeZone() {
  for (const b of $("tz-choice")?.children || []) b.setAttribute("aria-pressed", String(b.dataset.tz === state.timeZone));
}
on("tz-choice", "click", (e) => {
  const b = e.target.closest("[data-tz]");
  if (!b) return;
  state.timeZone = b.dataset.tz;
  store.set("tt-tz", state.timeZone);
  applyTimeZone();
  renderAll();
});


function toggleMenu(open = $("settings-menu").hidden) {
  const menu = $("settings-menu"), btn = $("settings-btn");
  menu.hidden = !open;
  btn.setAttribute("aria-expanded", String(open));
  $("rail-settings")?.setAttribute("aria-expanded", String(open));
  document.body.classList.toggle("menu-open", open);
  if (!open) return;
  // On a phone, a sheet up from the bottom (design.css), with Done.
  if (isPhone) {
    menu.removeAttribute("style");
    menu.scrollTop = 0;
    return;
  }
  // Beside the panel, where the window has room for it (the panel stays in
  // view, as a sidebar's popover leaves it), its foot level with the panel's:
  // the button that opens it is at the foot of the rail, and a popover
  // opens by its button, not at the far end of the window from it;
  const r = btn.getBoundingClientRect();
  menu.style.maxHeight = "";
  const w = menu.offsetWidth, h = menu.offsetHeight;
  const side = (panelAway ? $("tabbar") : $("panel")).getBoundingClientRect(); // beside the rail while the panel's away
  if (innerWidth - side.right >= w + 24) {
    const room = side.bottom - side.top;
    menu.style.left = `${side.right + 12}px`;
    menu.style.maxHeight = `${room}px`;
    menu.style.top = `${Math.max(side.top, side.bottom - Math.min(h, room))}px`;
    return;
  }
  // else pinned under the gear (or over it, where there's more room), kept
  // inside the window; taller than the room it has, it scrolls.
  const below = innerHeight - r.bottom - 8 - 12, above = r.top - 8 - 12;
  const under = h <= below || below >= above;
  const room = under ? below : above;
  menu.style.maxHeight = `${Math.max(160, room)}px`;
  menu.style.left = `${Math.max(12, Math.min(r.right - w, innerWidth - w - 12))}px`;
  menu.style.top = `${under ? r.bottom + 8 : Math.max(12, r.top - 8 - Math.min(h, room))}px`;
}
on("settings-btn", "click", (e) => {
  e.stopPropagation();
  toggleMenu();
});
on("menu-done", "click", () => toggleMenu(false));
document.addEventListener("click", (e) => {
  if (!$("settings-menu").hidden && !e.target.closest("#settings-menu, #rail-settings, [data-settings]")) toggleMenu(false);
});
document.addEventListener("keydown", (e) => e.key === "Escape" && toggleMenu(false));

// ---------- Keyboard shortcuts (on a computer) ----------

const SHORTCUTS = [
  ["1 2 3", "My trips, Browse, History"],
  ["/", "Search"],
  ["Esc", "Back to the home page"],
  ["B", "Back one page"],
  ["F", "Follow the open train"],
  ["C", "Copy a link to the open train"],
  ["?", "Show these shortcuts"],
];
function toggleShortcuts(open = !document.querySelector(".keys-sheet")) {
  document.querySelector(".keys-sheet")?.remove();
  if (!open) return;
  const el = document.createElement("div");
  el.className = "keys-sheet";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", T("Keyboard shortcuts"));
  el.innerHTML = `<div class="keys-card"><h3>${T("Keyboard shortcuts")}</h3><ul>${SHORTCUTS.map(([k, what]) => `<li><kbd>${esc(T(k))}</kbd><span>${esc(T(what))}</span></li>`).join("")}</ul></div>`;
  el.addEventListener("click", (e) => { if (!e.target.closest(".keys-card")) toggleShortcuts(false); });
  document.body.append(el);
}
on("keys-btn", "click", () => { toggleMenu(false); toggleShortcuts(); });
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
  const typing = e.target.closest?.("input, textarea, select, [contenteditable]");
  const sheet = document.querySelector(".keys-sheet");
  if (e.key === "Escape") {
    if (sheet) return toggleShortcuts(false);
    if (!$("settings-menu").hidden || typing) return; // closes the menu / clears the search
    if (state.selected || state.station || state.railroad || state.work || state.pastTrip) goHome();
    return;
  }
  if (typing) return;
  const open = state.selected && state.trains.get(state.selected);
  switch (e.key) {
    case "1": case "2": case "3":
      if (!document.body.classList.contains("has-tabs")) return;
      setTab(["trips", "browse", "history"][Number(e.key) - 1]);
      break;
    case "/":
      e.preventDefault();
      focusSearch();
      break;
    case "?":
      return toggleShortcuts();
    case "b": case "B":
      if (state.selected || state.station || state.railroad || state.work || state.pastTrip) closeDetail();
      break;
    case "f": case "F":
      if (open) $("follow-btn").click();
      break;
    case "c": case "C":
      if (open) $("share-btn").click();
      break;
    default:
      return;
  }
  toggleShortcuts(false);
}, true);
map.on("movestart", () => toggleMenu(false));

applyTheme();
applyUnits();
setChecked("stations-toggle", state.showStations);
setChecked("clock-toggle", state.clock24);
setChecked("colorblind-toggle", state.colorblind);
applyLabels();
applyTimeZone();

// ---------- Install as an app ----------
// Installable (manifest.webmanifest, sw.js). Chrome and Edge offer their own
// install prompt; on an iPhone it's Share, then Add to Home Screen. Settings
// (Help) has the option wherever it's possible.

if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
let installPrompt = null;
const showInstall = () => { $("install-btn").hidden = standalone || !(installPrompt || isIOS); };
async function install() {
  if (!installPrompt) return toast(T("In Safari, tap Share, then Add to Home Screen."));
  installPrompt.prompt();
  await installPrompt.userChoice.catch(() => null);
  installPrompt = null;
  showInstall();
}
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e;
  showInstall();
});
addEventListener("appinstalled", () => {
  installPrompt = null;
  showInstall();
});
on("install-btn", "click", () => { toggleMenu(false); install(); });
showInstall();

// Phone bottom sheet: collapsed / normal / expanded, as iOS's sheets' small,
// medium and large detents. Dragged by its grabber or its top bar (the
// search row, a page's back button), it follows the finger, and on letting
// go settles at the detent the flick was heading for; a tap on the grabber
// steps through them.
const sheetMode = () => { const p = $("panel"); return p.classList.contains("collapsed") ? "collapsed" : p.classList.contains("expanded") ? "expanded" : ""; };
function setSheet(mode) {
  const p = $("panel");
  p.classList.toggle("collapsed", mode === "collapsed");
  p.classList.toggle("expanded", mode === "expanded");
  document.body.classList.toggle("sheet-collapsed", mode === "collapsed");
  document.body.classList.toggle("sheet-expanded", mode === "expanded");
}
// Each detent's height, as the stylesheet sets it (design.css).
function sheetHeights() {
  const p = $("panel"), cls = p.className, was = p.style.height;
  p.style.transition = "none";
  p.style.height = "";
  const heights = {};
  for (const mode of ["collapsed", "", "expanded"]) {
    setSheet(mode);
    heights[mode] = p.getBoundingClientRect().height;
  }
  p.className = cls;
  setSheet(sheetMode());
  p.style.height = was;
  void p.offsetHeight;
  p.style.transition = "";
  return heights;
}
on("sheet-handle", "click", () => {
  if (sheetDragged) return;
  const mode = sheetMode();
  setSheet(mode === "collapsed" ? "" : mode === "expanded" ? "collapsed" : "expanded");
});
let sheetDragged = false;
{
  const panel = $("panel");
  let drag = null;
  panel?.addEventListener("pointerdown", (e) => {
    if (!isPhone || e.button > 0 || !e.target.closest(".sheet-handle, .search-row, .detail-top, .page-head")) return;
    if (e.target.closest("input, select, textarea")) return;
    drag = { y: e.clientY, id: e.pointerId, h: panel.getBoundingClientRect().height, moving: false, samples: [] };
    sheetDragged = false;
  });
  // Followed on the window: a mouse leaves the sheet at once (a finger's
  // events stay with where it went down).
  addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y;
    if (!drag.moving) {
      if (Math.abs(dy) < 6) return;
      drag.moving = true;
      drag.heights = sheetHeights();
      panel.classList.add("dragging");
    }
    const { collapsed: lo, expanded: hi } = drag.heights;
    let h = drag.h - dy;
    // Past the first and last detents it gives, like a rubber band.
    if (h > hi) h = hi + (h - hi) / 4;
    if (h < lo) h = lo - (lo - h) / 4;
    panel.style.height = `${h}px`;
    drag.samples.push([e.timeStamp, e.clientY]);
    if (drag.samples.length > 5) drag.samples.shift();
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    if (!d.moving) return;
    sheetDragged = true; // the click that follows isn't a tap
    setTimeout(() => (sheetDragged = false), 0);
    const [t0, y0] = d.samples[0] || [e.timeStamp, e.clientY];
    const v = e.timeStamp > t0 ? (y0 - e.clientY) / (e.timeStamp - t0) : 0; // px/ms, upward positive
    const h = panel.getBoundingClientRect().height + v * 180; // where the flick was heading
    const [mode] = Object.entries(d.heights).sort((a, b) => Math.abs(a[1] - h) - Math.abs(b[1] - h))[0];
    panel.classList.remove("dragging");
    panel.style.height = "";
    setSheet(mode);
    if (mode !== "expanded" && document.activeElement?.id === "search") $("search").blur();
  };
  addEventListener("pointerup", end);
  addEventListener("pointercancel", end);
  // A drag that began on a button isn't a press of it.
  panel?.addEventListener("click", (e) => { if (sheetDragged) { e.stopPropagation(); e.preventDefault(); } }, true);
}

let toastTimer;
function toast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 4000);
}

// Open a shared link to a specific train once its feed has loaded.
const wantedStation = new URL(location.href).searchParams.get("station");
const wantedRailroad = new URL(location.href).searchParams.get("railroad");
const wanted = new URL(location.href).searchParams.get("train");
// A shared ride (?ride=1, with its stops): the train, tracked here too.
const sharedRide = (() => {
  const q = new URL(location.href).searchParams;
  return q.get("ride") ? { to: q.get("to") } : null;
})();
if (wanted) {
  needData(wanted.split(":")[0]); // its stops' stations, abroad
  const wait = setInterval(() => {
    if (state.trains.has(wanted)) {
      clearInterval(wait);
      const t = state.trains.get(wanted);
      if (sharedRide && !state.tracked.some((r) => r.id === wanted)) {
        startTracking(t, sharedRide.to || null);
        const to = sharedRide.to && t.stops?.find((s) => s.key === sharedRide.to);
        toast(to ? T("Following a shared ride to {place}.", { place: to.name }) : T("Following a shared ride."));
      }
      if (sharedRide) {
        const u = new URL(location.href);
        for (const k of ["ride", "to", "from"]) u.searchParams.delete(k);
        history.replaceState(null, "", u);
      }
      select(wanted);
    }
  }, 500);
  setTimeout(() => clearInterval(wait), 30000);
}

// ---------- Loading ----------
// The panel is there from the first paint, ready for a search, and trains
// join the map as each railroad's feed comes in (the list shimmers for the
// ones still on their way). Only the map is waited for: if it isn't drawn,
// with its track, half a second into the visit, railroads' typical trains
// roll by in its place (behind the panel, never over it) until it is, one
// after another, each chosen at random (never the same twice in a row),
// leading end first at a steady speed whatever its length. A quick load
// shows none of it. Gives up waiting after 12 seconds.
const LOADING_TRAINS = [
  ["amtrak", "Acela"], ["amtrak", "Northeast Regional"], ["amtrak", "California Zephyr"], ["amtrak", "Pacific Surfliner"],
  ["amtrak", "Amtrak Cascades"], ["amtrak", "Wolverine"], ["amtrak", "Crescent"], ["via", "Corridor"], ["via", "Canadian"],
  ["brightline"], ["lirr", "Babylon"], ["mnr", "New Haven"], ["mbta"], ["njt"], ["septa"], ["metra", "Burlington Northern"], ["metra", "Metra Electric"],
  ["caltrain"], ["metrolink"], ["go"], ["marc", "Penn Line"], ["trirail"], ["frontrunner"], ["smart"], ["capmetro"], ["rtd"],
  ["coaster"], ["sprinter"], ["texrail"], ["silverline"], ["tre"], ["upx"], ["alaska", "Aurora Winter Train"],
];
// Every plug-in railroad with cars joins them, once each, wherever the viewer
// is: its typical train, or one of the routes its "loading" lists, its cars
// file loaded only when its turn comes.
for (const [id, a] of Object.entries(AGENCIES)) {
  if (a.cars) LOADING_TRAINS.push([id, Array.isArray(a.loading) ? a.loading : undefined]);
}
let mapLoaded = false; // map.loaded() turns false whenever the trains layer updates
map.once("load", () => (mapLoaded = true));
let loadingShown = false;
function showLoadingTrains() {
  loadingShown = true;
  const el = $("loading-train");
  if (!el) return;
  $("loading").classList.add("shown");
  let last = -1, turn = 0;
  const nextTrain = async () => {
    const mine = ++turn;
    // A few tries: a railroad abroad may have no typical train without a line.
    for (let tries = 0; tries < 6; tries++) {
      let i;
      do i = Math.floor(Math.random() * LOADING_TRAINS.length); while (i === last && LOADING_TRAINS.length > 1);
      last = i;
      const [agency, routes] = LOADING_TRAINS[i];
      const route = Array.isArray(routes) ? routes[Math.floor(Math.random() * routes.length)] ?? undefined : routes;
      if ((await loadCars(agency)) === false) continue;
      if (mine !== turn) return;
      const c = consistOf({ id: "loading", agency, route });
      if (c) return show(c, agency);
    }
  };
  const show = (c, agency) => {
    el.innerHTML = consistHtml(c, AGENCIES[agency].color);
    el.style.setProperty("--pass", `${((innerWidth + el.scrollWidth) / 450).toFixed(1)}s`);
    // Run the pass again from the start for this train.
    el.style.animation = "none";
    void el.offsetWidth;
    el.style.animation = "";
  };
  nextTrain();
  el.addEventListener("animationend", nextTrain);
}
const loadingWait = setInterval(() => {
  const since = performance.now(); // since the visit began
  if (!(mapLoaded && railSettled) && since < 12000) {
    if (!loadingShown && since > 500) showLoadingTrains();
    return;
  }
  clearInterval(loadingWait);
  const el = $("loading");
  el.classList.add("done");
  setTimeout(() => el.remove(), loadingShown ? 500 : 0);
}, 100);

// ---------- Account ----------
// Signing in, a rider's trips, and their tracked trains on every device
// (js/account.js, with Supabase). Only where config.js names a project, and
// loaded only when a rider opens it or is already signed in here.

function loadAccount() {
  accountLoading ??= import("./account.js?v=dev").then((m) => m.init({
    agencies: AGENCIES, maxTracked: MAX_TRACKED, toast, fmtTime, plate,
    getTracked: () => state.tracked,
    setTracked(list) {
      state.tracked = list;
      saveTracked();
      checkTracked();
      applySelectionFilter();
      renderAll();
    },
    needData: (agency) => needData(agency) || Promise.resolve(),
    // A railroad's stations, by name, for the trip form.
    stationsOf(agency) {
      const seen = new Map();
      for (const s of state.stations.values()) for (const m of s.members) if (m.agency === agency && !seen.has(m.key)) seen.set(m.key, { key: m.key, name: m.name, place: m.place || "" });
      return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
    },
    stopTz(key) {
      const s = key && state.stations.get(state.stationOfKey?.get(key));
      return s ? s.members.find((m) => m.key === key)?.tz || s.tz : null;
    },
    findTrains, trainRuns, searchStations,
    // The station nearest the rider, when they've let Trainsheet find them
    // (Near you), within 30 km: where a first trip is planned from.
    nearestStation() {
      if (!nearFix) return null;
      let best = null, bestM = 30000;
      for (const st of state.stations.values()) {
        const m = meters(nearFix, st);
        if (m < bestM) { best = st; bestM = m; }
      }
      return best ? stationChoice(best) : null;
    },
    loadPlaces: () => { dataRegions()?.then((m) => m?.loadAll()); return stationsReady; },
    stationOfKey: (key) => {
      const st = key && state.stations.get(state.stationOfKey?.get(key));
      return st ? stationChoice(st) : null;
    },
    defaultAgency: () => state.railroad || state.trains.get(state.selected)?.agency || null,
    liveTrain: (agency, number) => (number ? [...state.trains.values()].find((t) => t.agency === agency && String(t.number) === String(number)) : null) || null,
    openTrain: (id) => select(id),
    accountChanged(user) {
      renderAccountButton(user, true);
      renderAgencies();
      renderResults();
    },
    tripsChanged() {
      trackPlanned();
      renderAgencies();
      if (state.pastTrip) pastTripLegs(state.pastTrip) ? renderDetail() : closeDetail(); // edited, or deleted
      renderResults(); // Browse's ticks on the trains added
    },
  })).then((a) => (account = a)).catch((e) => {
    console.warn("Trainsheet: accounts unavailable", e);
    accountLoading = null;
    toast(T("Couldn't reach the sign-in service. Try again in a moment."));
    return null;
  });
  return accountLoading;
}
// The rider's monogram, as Apple's apps show an account: their initials on
// a gray circle (a person's outline when signed out), in place of a gear on
// the rail, beside the search field and by each page's title; it opens
// Settings, which starts with the account. Kept on the device ("tt-initials")
// so it shows from the first paint, before the account is loaded.
// Apple's default picture: a head, and shoulders running off the circle's foot.
const PERSON_ICON = '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="12.4" r="5.6" fill="currentColor"/><path d="M4.5 34c0-7.6 5.2-13.4 11.5-13.4S27.5 26.4 27.5 34Z" fill="currentColor"/></svg>';
function initialsOf(user) {
  const meta = user?.user_metadata || {};
  const first = (w) => [...w][0] || "";
  const words = String(meta.full_name || meta.name || "").trim().split(/\s+/).filter(Boolean);
  if (words.length) return (first(words[0]) + (words.length > 1 ? first(words[words.length - 1]) : "")).toUpperCase();
  const local = String(user?.email || "").split("@")[0], parts = local.split(/[._+-]+/).filter(Boolean);
  return (parts.length > 1 ? first(parts[0]) + first(parts[parts.length - 1]) : first(local)).toUpperCase();
}
const avatarFace = () => (signedInHere() && esc(store.get("tt-initials", ""))) || PERSON_ICON;
const avatarHtml = (cls = "") => `<span class="avatar${cls ? ` ${cls}` : ""}" data-avatar aria-hidden="true">${avatarFace()}</span>`;
function renderAccountButton(user = account?.user, known = Boolean(account)) {
  const el = $("account-btn");
  if (!el) return;
  el.hidden = !accountsOn();
  if (known) store.set("tt-initials", user ? initialsOf(user) : "");
  const name = user?.user_metadata?.full_name || user?.user_metadata?.name || "";
  el.querySelector("[data-account-label]").textContent = user ? name || user.email || T("Account") : signedInHere() ? T("Account") : T("Sign in");
  el.querySelector("[data-account-sub]").textContent = user ? (name && user.email ? user.email : T("Account and password")) : signedInHere() ? "" : T("Your trips, on every device");
  if (!accountsOn()) return; // without accounts, Settings keeps its gear
  for (const a of document.querySelectorAll("[data-avatar]")) a.innerHTML = avatarFace();
  for (const b of [$("settings-btn"), $("rail-settings")]) {
    if (!b) continue;
    if (!b.querySelector("[data-avatar]")) b.innerHTML = avatarHtml();
    b.classList.add("avatar-btn");
    b.title = T("Account and settings");
    b.setAttribute("aria-label", T("Account and settings"));
  }
}
on("account-btn", "click", async () => {
  toggleMenu(false);
  (await loadAccount())?.open();
});
renderAccountButton();
// The pages (Pages, above): where accounts are on, the tab bar at the foot of
// the sheet (phones) or the rail beside the panel (computers), opening on My
// trips for a rider signed in on this device and on Browse otherwise.
if (accountsOn() && $("tabbar")) {
  document.body.classList.add("has-tabs");
  $("tabbar").hidden = false;
  if (isPhone) $("panel").append($("tabbar"));
  state.tab = signedInHere() ? "trips" : "browse";
  $("tabbar").querySelector(`[data-tab="${state.tab}"]`)?.setAttribute("aria-current", "page");
  // Opened on the map, the panel put away (from the first paint: index.html),
  // unless a shared link opens a page in it.
  if (document.documentElement.classList.contains("panel-boot-away")) putPanelAway(true, { boot: true });
}
// The window crossing between the two layouts (resized, or a tablet turned):
// the tab bar moves to the foot of the sheet or back beside the panel, and
// the panel takes its place in the new layout, in view, from a clean state
// (no detent or dragged height left on a panel, no put-away panel left
// under a sheet).
phoneQuery.addEventListener("change", (e) => {
  isPhone = e.matches;
  const panel = $("panel"), bar = $("tabbar");
  if (bar && document.body.classList.contains("has-tabs")) {
    if (isPhone) panel.append(bar);
    else panel.before(bar);
  }
  if (isPhone) panel.append($("tracked")); // the tracking bar: in the sheet, or a card under the panel
  else panel.before($("tracked"));
  toggleMenu(false);
  panelAway = false;
  document.body.classList.remove("panel-away");
  panel.inert = false;
  panel.style.height = "";
  setSheet("");
  renderTracked();
  // The map takes its new size first (it would on its own a moment later),
  // then the new layout's padding, set outright: holding the view through
  // the change worked from the old size and threw the map across the globe.
  map.resize();
  syncMapPadding(false);
});
document.documentElement.classList.remove("panel-boot-away");
$("view-list").dataset.tab = state.tab;
if (ACCOUNTS.url && ACCOUNTS.key) {
  // Signed in on this device already, or back from Google, Facebook or a
  // link in an email (?code=): load it now. Otherwise only when asked.
  const q = new URL(location.href).searchParams;
  if (store.get("tt-auth", null) || q.has("code") || q.has("error_description")) loadAccount();
}

// Handy for poking at the live state from the browser console.
// For debugging and audits from the console.
window.trainsheet = { state, map, checkTracked, setTab, putPanelAway, select, selectStation, openRailroad, openLine, closeDetail, modelOf, focusFeatures, orderedLineStations, allLines };

start();
