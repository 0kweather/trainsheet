// Disruptions: stretches of line where a railroad says no trains are running
// right now (service suspended, or buses replacing trains), for drawing on
// the map. From the MTA's LIRR and Metro-North alerts (by their alert type:
// "Suspended", "Part Suspended", "Substitute Buses", planned or not) and the
// MBTA's commuter rail alerts (effect SUSPENSION or SHUTTLE), NS's planned
// works with buses or no trains (nsPlanned) and Norway's railroads' notices
// of a line closed for work (norwayPlanned). Each names the stations it
// covers, or the two it's between in its heading, or, for a whole MBTA line
// suspended, just the line.
//
// Returns [{ id, agency, header, description, url, buses, stops: [stop ids],
//            between: [name, name] | null, line: "Needham" | null,
//            routes: [line names it's about, as stations list their lines] }].

import { loadMtaStatic } from "./sources.js?v=dev";
import { amtrakNotices } from "./notices.js?v=dev";
import { norm } from "./stations.js?v=dev";
import { lang } from "./i18n.js?v=dev";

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

export async function loadDisruptions(relay) {
  const closed = (list) => list.filter((x) => x.closed && activeMs(x.periods)).map(({ closed, periods, until, cause, delay, oneTrack, skips, at, ...d }) => d);
  const lists = await Promise.all([mtaDisruptions("lirr"), mtaDisruptions("mnr"), mbtaDisruptions(),
    nsPlanned(relay).then(closed), norwayPlanned().then(closed)].map((p) => p.catch((err) => {
    console.warn("disruptions", err);
    return [];
  })));
  // The same notice listed twice (once per direction) draws once.
  const seen = new Set(), key = (d) => `${d.agency}|${d.header}|${d.between || ""}`;
  return lists.flat().filter((d) => d.header && !seen.has(key(d)) && seen.add(key(d)));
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

export async function loadWorks(relay) {
  const running = (list) => list.filter((x) => !x.closed && onOrSoon(x.periods)).map(({ closed, buses, ...w }) => w);
  const lists = await Promise.all([mtaWorks("lirr"), mtaWorks("mnr"), mbtaWorks(), amtrakWorks(),
    nsPlanned(relay).then(running), norwayPlanned().then(running)].map((p) => p.catch((err) => {
    console.warn("construction", err);
    return [];
  })));
  const seen = new Set(), key = (w) => `${w.agency}|${w.header}|${w.between || w.at || ""}`;
  return lists.flat().filter((w) => w.header && !seen.has(key(w)) && seen.add(key(w)));
}

// ---------- Planned works in the Netherlands and Norway ----------
// Both give each piece of work as one notice, closures and works alike:
// these read them into the same shape, with closed (no trains, or buses)
// and buses, for loadDisruptions (closed, on now) and loadWorks (not
// closed, on now or soon). A work at one station names it in at (its name,
// as the railroad's stations are named), not stops; fast, one about the
// fast trains, is traced along the fastest track (app.js stopLines).
const activeMs = (periods, now = Date.now()) => !periods.length || periods.some((p) => (p.start == null || p.start <= now) && (p.end == null || p.end >= now));
const planned = (agency, id, header, description, url, periods, place) => ({
  id, agency, header, description, url, stops: [], between: place.between || null, at: place.at || "",
  line: null, routes: [], periods, until: "", cause: "", delay: null, oneTrack: false, skips: false,
  closed: !!place.closed, buses: !!place.buses, fast: !!place.fast,
});

// NS's, from OVapi's alerts through the relay (/feed/nlworks, relay/feeds/
// nl.js). The Dutch text says where and what, one clause each: "tussen
// Gouda en Woerden rijden er bussen" (buses: closed), "van Eindhoven
// Centraal naar Breda rijden er geen Intercity's" (fewer trains: a work),
// "van, via en naar Amsterdam Zuid rijden er minder treinen" (at a station).
// Changes to the international timetable for work further on are left out.
const NS_CLAUSE = /^(?:tussen (.+?) en (.+?)|van (?!, via)(.+?) naar (.+?)|van, via en naar (.+?)) (?:rijden|rijdt|is|zijn)\b(.*)$/;
function nsClauses(text) {
  const body = String(text || "").replace(/^Door werkzaamheden[^:]*:\s*/i, "").replace(/\.\s*$/, "");
  return body.split(/ en (?=(?:tussen|van) )/).map((c) => NS_CLAUSE.exec(c.trim())).filter(Boolean).flatMap((m) => {
    const rest = m[6] || "";
    if (/internationale/.test(rest)) return [];
    const buses = /bussen|vervangend vervoer/.test(rest);
    const closed = buses || /\bgeen treinen\b/.test(rest) && !/hogesnelheidslijn/.test(rest);
    if (m[5]) { // at a station: only where some trains still run
      return closed && !/aangepast|minder/.test(rest) ? [] : [{ at: m[5] }];
    }
    // About the fast trains (Intercity direct, on the high-speed line): traced
    // along the fastest track, not the line the other trains call along.
    const fast = /intercity direct|ic direct|hogesnelheidslijn/i.test(rest);
    return [{ between: [m[1] || m[3], m[2] || m[4]], closed, buses, fast }];
  });
}
async function nsPlanned(relay) {
  if (!relay) return [];
  const data = await getJson(`${relay.replace(/\/$/, "")}/feed/nlworks`);
  const pick = (t) => t?.[lang] || t?.en || t?.nl || "";
  return (data.works || []).flatMap((w) => {
    const periods = w.periods.map(([s, e]) => ({ start: s ? s * 1000 : null, end: e ? e * 1000 : null }));
    return nsClauses(w.desc?.nl).map((place, i) => planned("ns", `work:ns:${w.id}:${i}`, pick(w.header).replace(/\.$/, ""), pick(w.desc),
      "https://www.ns.nl/en/travel-information/current-situation-on-the-tracks/", periods, place));
  });
}

// Norway's (Vy, Go-Ahead Nordic, SJ Nord, Flytoget, and Bane NOR's own), from
// Entur's journey planner, which answers the page itself: a notice whose
// words are about work on the line or at a station. "between Kristiansand
// and Gjerstad" (or "mellom ... og ...") is the stretch, a stop place the
// station; closed ("stengt", "buss for tog") when trains don't run.
const ENTUR = "https://api.entur.io/journey-planner/v3/graphql";
const NO_AGENCIES = { VYG: "vy", GOA: "goaheadnorge", SJN: "sjnord", FLT: "flytoget" };
const NO_WORK = /vedlikehold|arbeid|anlegg|bygging|oppgrader|fornyelse|utbedr|maintenance|engineering work|construction|track work/i;
const MELLOM = /\bmellom\s+(.+?)\s+og\s+(.+?)(?=[,.;:()]|\s+(?:for|på|i|fra|til|grunnet|pga|på grunn)\b|$)/i;
const SITUATIONS = `{ situations(codespaces:["BNR","VYG","GOA","SJN","FLT"]) { situationNumber summary{value language}
  description{value language} infoLinks{uri} validityPeriod{startTime endTime}
  affects{ __typename ... on AffectedStopPlace{ stopPlace{ name } } ... on AffectedStopPlaceOnLine{ stopPlace{ name } } } } }`;
let noStations = null; // agency -> Set of its stations' names (norm), from data/regions/no
async function norwayPlanned() {
  const hit = cache.get(ENTUR);
  let data = hit && Date.now() - hit.at < CACHE_MS ? hit.data : null;
  if (!data) {
    const res = await fetch(ENTUR, { method: "POST", headers: { "Content-Type": "application/json", "ET-Client-Name": "trainsheet-livemap" }, body: JSON.stringify({ query: SITUATIONS }) });
    data = await res.json();
    cache.set(ENTUR, { at: Date.now(), data });
  }
  const sits = (data.data?.situations || []).filter((x) => NO_WORK.test([...x.summary, ...x.description].map((t) => t.value).join("\n")));
  if (!sits.length) return [];
  noStations ??= fetch("data/regions/no/stations.json?v=dev").then((r) => r.json()).then((d) =>
    Object.fromEntries(Object.entries(d).map(([a, list]) => [a, new Set(list.map((st) => norm(st[1])))]))).catch(() => ({}));
  const names = await noStations;
  const text = (list, want) => (list.find((t) => t.language === want) || list.find((t) => t.language === "no") || list[0])?.value || "";
  return sits.flatMap((x) => {
    const want = lang === "fr" ? "en" : lang;
    const all = [...x.summary, ...x.description].map((t) => t.value).join("\n");
    const between = betweenNames(text(x.description, "en")) || (MELLOM.exec(text(x.description, "no")) || []).slice(1, 3);
    const stop = x.affects.map((a) => a.stopPlace?.name).find(Boolean)?.replace(/\s+(stasjon|holdeplass)$/i, "");
    const place = between?.length === 2 ? { between } : stop ? { at: stop } : null;
    if (!place) return [];
    // The railroad: the notice's own, else (Bane NOR's) the one whose stations it names.
    const want_names = place.between || [place.at];
    const own = NO_AGENCIES[x.situationNumber.split(":")[0]];
    const agency = [own, ...Object.keys(names)].filter(Boolean).find((a) => want_names.every((n) => names[a]?.has(norm(n)))) || own;
    if (!agency) return [];
    place.closed = place.between && /stengt|closed|buss for tog|replacement bus|innstilt|no trains/i.test(all);
    place.buses = place.closed && /buss|bus\b/i.test(all);
    const v = x.validityPeriod || {};
    const periods = [{ start: v.startTime ? Date.parse(v.startTime) : null, end: v.endTime ? Date.parse(v.endTime) : null }];
    return [planned(agency, `work:${agency}:${x.situationNumber.split(":").pop()}`, text(x.summary, want), text(x.description, want),
      x.infoLinks?.[0]?.uri || null, periods, place)];
  });
}
