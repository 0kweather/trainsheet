// Disruptions: stretches of line where a railroad says no trains are running
// right now (service suspended, or buses replacing trains), for drawing on
// the map. From the MTA's LIRR and Metro-North alerts (by their alert type:
// "Suspended", "Part Suspended", "Substitute Buses", planned or not) and the
// MBTA's commuter rail alerts (effect SUSPENSION or SHUTTLE). Each names the
// stations it covers, or the two it's between in its heading, or, for a
// whole MBTA line suspended, just the line.
//
// Returns [{ id, agency, header, description, url, buses, stops: [stop ids],
//            between: [name, name] | null, line: "Needham" | null,
//            routes: [line names it's about, as stations list their lines] }].

import { loadMtaStatic } from "./sources.js?v=dev";
import { amtrakNotices } from "./notices.js?v=dev";

const CACHE_MS = 2 * 60 * 1000;
const cache = new Map(); // url -> { at, data }
async function getJson(url) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  const data = await (await fetch(url)).json();
  cache.set(url, { at: Date.now(), data });
  return data;
}

const english = (ts) => {
  const list = ts?.translation || [];
  return (list.find((x) => x.language === "en") || list.find((x) => !x.language) || list[0])?.text || "";
};
const activeNow = (periods, now = Date.now() / 1000) =>
  !periods?.length || periods.some((p) => (!p.start || p.start <= now) && (!p.end || p.end >= now));

// "Buses replace trains between Southeast and Wassaic" -> ["Southeast", "Wassaic"].
// The second name stops at punctuation or at words that start a new clause.
const BETWEEN = /\bbetween\s+(.+?)\s+and\s+(.+?)(?=[,.;:()]|\s+(?:on|from|until|through|with|due|for|while|all|to|in|stations?|starting|beginning|after|before)\b|$)/i;
export function betweenNames(text) {
  const m = BETWEEN.exec(String(text || "").replace(/\s+/g, " "));
  return m ? [m[1].trim(), m[2].trim()] : null;
}

const MTA_TYPES = /suspended|substitute bus/i;

let mtaRoutes = null; // "lirr:6" -> "Long Beach Branch" (data/mta.json, read once with sources.js)
async function mtaRouteName(agency, id) {
  mtaRoutes ??= loadMtaStatic().catch(() => ({}));
  return (await mtaRoutes)?.[agency]?.routes?.[id]?.[0] || null;
}

async function mtaDisruptions(agency) {
  const data = await getJson(`https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/camsys%2F${agency}-alerts.json`);
  const out = [];
  for (const e of data.entity || []) {
    const a = e.alert;
    const type = a?.["transit_realtime.mercury_alert"]?.alert_type || "";
    if (!a || !MTA_TYPES.test(type) || !activeNow(a.active_period)) continue;
    const header = english(a.header_text), description = english(a.description_text);
    const routeIds = [...new Set((a.informed_entity || []).map((x) => x.route_id).filter(Boolean))];
    const routes = (await Promise.all(routeIds.map((r) => mtaRouteName(agency, r)))).filter(Boolean);
    out.push({
      id: `${agency}:${e.id}`, agency, header, description, url: null,
      buses: /bus/i.test(type),
      stops: [...new Set((a.informed_entity || []).map((x) => x.stop_id).filter(Boolean))],
      between: betweenNames(header) || betweenNames(description),
      line: null,
      routes,
    });
  }
  return out;
}

async function mbtaDisruptions() {
  const data = await getJson("https://api-v3.mbta.com/alerts?filter%5Broute_type%5D=2&filter%5Bdatetime%5D=NOW");
  const out = [];
  for (const { id, attributes: a } of data.data || []) {
    if (a.effect !== "SUSPENSION" && a.effect !== "SHUTTLE") continue;
    const ents = a.informed_entity || [];
    const stops = [...new Set(ents.map((x) => x.stop).filter((s) => s?.startsWith("place-")))];
    const routes = [...new Set(ents.map((x) => x.route).filter((r) => r?.startsWith("CR-")))];
    out.push({
      id: `mbta:${id}`, agency: "mbta", header: a.header, description: a.description || "", url: a.url || null,
      buses: a.effect === "SHUTTLE",
      stops,
      between: betweenNames(a.header),
      // A line suspended end to end names no stations: "CR-Needham" -> "Needham".
      line: !stops.length && routes.length === 1 ? routes[0].slice(3) : null,
      routes: routes.map((r) => r.slice(3)), // "CR-NewBedford" -> "NewBedford"
    });
  }
  return out;
}

// Whether a station's line (as stations.json names it: "Framingham /
// Worcester Line", "Waterbury") is one a disruption is about ("Worcester").
const squash = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(line|branch)$/, "");
export const aboutLine = (d, line) => d.routes.some((r) => squash(line).includes(squash(r)) || squash(r).includes(squash(line)));

export async function loadDisruptions() {
  const lists = await Promise.all([mtaDisruptions("lirr"), mtaDisruptions("mnr"), mbtaDisruptions()].map((p) => p.catch((err) => {
    console.warn("disruptions", err);
    return [];
  })));
  // The same notice listed twice (once per direction) draws once.
  const seen = new Set();
  return lists.flat().filter((d) => d.header && !seen.has(`${d.agency}|${d.header}`) && seen.add(`${d.agency}|${d.header}`));
}

// ---------- Construction ----------
// Work along a line or at a station that leaves trains running: track work
// with one track open, a platform rebuilt, a station renovated. From the
// same two railroads' alerts: the MBTA's (any effect but a suspension or
// shuttle, its cause construction or maintenance or its words saying so)
// and the MTA's (a planned alert that isn't a suspension or buses, or any
// alert whose words say so). Kept when on now or within the next three
// days, so nightly work shows through the day before it.
//
// Returns [{ id, agency, header, description, url, stops, between, line,
//            routes, periods: [{ start, end }] (ms, end null if open), until,
//            cause, delay: [min, max] | null, oneTrack, skips }].

const WORK_WORDS = /construction|track ?work|maintenance|renovat|reconstruct|rehabilitat|upgrad|improvement|repair|replac(?:e|ing) (?:the )?(?:rail|tie|track|bridge|switch|platform)|platform project|bridge work|signal work|catenary|resurfac/i;
const SOON_MS = 3 * 24 * 3600 * 1000;
const onOrSoon = (periods, now = Date.now()) => !periods.length || periods.some((p) => (p.end == null || p.end >= now) && (p.start == null || p.start <= now + SOON_MS));

// "operating 5-15 minutes behind", "up to 10 minutes", "delays of 10-20 min".
function delayOf(text) {
  const s = String(text || "");
  const range = /(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*min/i.exec(s);
  if (range) return [+range[1], +range[2]];
  const upTo = /up to (\d{1,2})\s*min/i.exec(s) || /(\d{1,2})\s*min(?:ute)?s? (?:of )?(?:additional|extra|longer|delay)/i.exec(s);
  return upTo ? [0, +upTo[1]] : null;
}
// The MTA's "What's happening?" heading, the cause on the line under it.
const causeOf = (text) => /what[’']s happening\?\s*\n+\s*([^\n]+)/i.exec(String(text || ""))?.[1].trim().replace(/\.$/, "") || "";

function workFields(text) {
  return {
    delay: delayOf(text),
    oneTrack: /single[- ]track|one track|single track/i.test(text),
    skips: /\bskip/i.test(text),
  };
}

async function mtaWorks(agency) {
  const data = await getJson(`https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/camsys%2F${agency}-alerts.json`);
  const out = [];
  for (const e of data.entity || []) {
    const a = e.alert;
    const extra = a?.["transit_realtime.mercury_alert"] || {};
    const type = extra.alert_type || "";
    if (!a || MTA_TYPES.test(type)) continue;
    const header = english(a.header_text), description = english(a.description_text);
    const text = `${header}\n${description}`;
    if (!/^planned/i.test(type) && !WORK_WORDS.test(text)) continue;
    if (/^planned/i.test(type) && !causeOf(description) && !WORK_WORDS.test(text)) continue;
    const periods = (a.active_period || []).map((p) => ({ start: p.start ? p.start * 1000 : null, end: p.end ? p.end * 1000 : null }));
    if (!onOrSoon(periods)) continue;
    const routeIds = [...new Set((a.informed_entity || []).map((x) => x.route_id).filter(Boolean))];
    const routes = (await Promise.all(routeIds.map((r) => mtaRouteName(agency, r)))).filter(Boolean);
    out.push({
      id: `work:${agency}:${e.id}`, agency, header, description, url: null,
      stops: [...new Set((a.informed_entity || []).map((x) => x.stop_id).filter(Boolean))],
      between: betweenNames(header) || betweenNames(description),
      line: null, routes, periods,
      until: english(extra.human_readable_active_period),
      cause: causeOf(description),
      ...workFields(`${type}\n${text}`),
    });
  }
  return out;
}

async function mbtaWorks() {
  const data = await getJson("https://api-v3.mbta.com/alerts?filter%5Broute_type%5D=2");
  const out = [];
  for (const { id, attributes: a } of data.data || []) {
    if (a.effect === "SUSPENSION" || a.effect === "SHUTTLE") continue;
    const text = `${a.header}\n${a.description || ""}`;
    if (!/^(CONSTRUCTION|MAINTENANCE)$/.test(a.cause) && !WORK_WORDS.test(text)) continue;
    const periods = (a.active_period || []).map((p) => ({ start: p.start ? Date.parse(p.start) : null, end: p.end ? Date.parse(p.end) : null }));
    if (!onOrSoon(periods)) continue;
    const ents = a.informed_entity || [];
    const stops = [...new Set(ents.map((x) => x.stop).filter((s) => s?.startsWith("place-")))];
    const routes = [...new Set(ents.map((x) => x.route).filter((r) => r?.startsWith("CR-")))];
    out.push({
      id: `work:mbta:${id}`, agency: "mbta", header: a.header, description: a.description || "", url: a.url || null,
      stops, between: betweenNames(a.header), line: null,
      routes: routes.map((r) => r.slice(3)), periods, until: "",
      cause: a.cause === "CONSTRUCTION" ? "Construction" : a.cause === "MAINTENANCE" ? "Maintenance" : "",
      ...workFields(text),
    });
  }
  return out;
}

// Amtrak's, from its advisories kept by hand (notices.js amtrakNotices):
// those about construction at a station.
async function amtrakWorks() {
  const { posted, notices } = await amtrakNotices();
  return notices.filter((n) => n.construction && n.station).map((n) => ({
    id: `work:amtrak:${n.id}`, agency: "amtrak", header: n.title, description: n.summary, url: n.url,
    stops: [n.station], between: null, line: null, routes: [], periods: [{ start: n.from, end: n.to }],
    until: "", cause: n.cause || "", delay: null, oneTrack: false, skips: false, posted,
  }));
}

export async function loadWorks() {
  const lists = await Promise.all([mtaWorks("lirr"), mtaWorks("mnr"), mbtaWorks(), amtrakWorks()].map((p) => p.catch((err) => {
    console.warn("construction", err);
    return [];
  })));
  const seen = new Set();
  return lists.flat().filter((w) => w.header && !seen.has(`${w.agency}|${w.header}`) && seen.add(`${w.agency}|${w.header}`));
}
