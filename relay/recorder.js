// Records how late every train with live data was at each of its stops, for
// the railroads in recorder-sources.js. Run by the relay's Store, once per
// source per turn (worker.js, Delays everywhere).
//
// Most feeds only say what's ahead: a stop drops out once its train has
// left, and nothing says when it did. So each read keeps the latest
// prediction for every stop still ahead, and a stop's lateness is the last
// one made before the train got there. One made too long before (the feed
// went quiet) isn't kept: it was a forecast, not what happened. A train's
// row is written once it has been gone from the feed for a while.
//
// The feeds are read by the site's own parsers (js/sources.js), so the trains
// here are the trains the site shows, by the same numbers and stop ids.

import { relays } from "./recorder-shim.js"; // first: what the parsers expect of a browser
import { SOURCES, AGENCIES, fetchSource, loadSchedule, runNow, localMinutes, forgetTimetables } from "../js/sources.js?v=dev";
import { RECORDED } from "./recorder-sources.js";

const MIN = 60 * 1000;
const GONE_MS = 40 * MIN;       // out of the feed this long: the trip is over
const STALE_MS = 15 * MIN;      // a position older than this says nothing new
const EARLIEST = -30, LATEST = 12 * 60; // minutes; outside, a mismatched trip
const SERVICE_DAY_MS = 4 * 3600 * 1000; // trips ending before 4 a.m. count with the day before

const formats = new Map();
function local(tz, ms) {
  if (!formats.has(tz)) {
    formats.set(tz, new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }));
  }
  const p = Object.fromEntries(formats.get(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hhmm: `${p.hour}${p.minute}` };
}
const codeOf = (key) => String(key).slice(String(key).indexOf(":") + 1);

// When a numbered train is timetabled at its stops today: { code: ms }. A
// timetable covers two weeks from its start; past them (its weekly refresh
// failed), runNow goes by the weekday, which a holiday or a new timetable
// makes wrong. Then, and where today isn't one of its days, only the times
// every version of the train agrees on count.
export function plannedTimes(tt, number, now) {
  const pats = tt && !tt.unnumbered && number != null ? tt.trips[number] : null;
  if (!pats?.length) return new Map();
  const sec = now / 1000, inDate = now < Date.parse(`${tt.start}T00:00:00Z`) + 14 * 86400000;
  const today = runNow(tt, String(number), sec, 3 * 3600);
  if (inDate && today) return new Map(today.pat.map(([id, , dep]) => [String(id), (today.day + dep * 60) * 1000]));
  const mins = new Map(); // stop -> its minute of the day, or null where versions differ
  for (const [, , pat] of pats) for (const [id, , dep] of pat) mins.set(String(id), mins.has(String(id)) && mins.get(String(id)) !== dep ? null : dep);
  const midnight = sec - localMinutes(sec, tt.tz) * 60, out = new Map();
  for (const [id, dep] of mins) {
    if (dep == null) continue;
    // The one nearest now, today's or yesterday's still going.
    const at = [midnight, midnight - 86400].map((d) => (d + dep * 60) * 1000).sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
    out.set(id, Math.round(at / 1000) * 1000);
  }
  return out;
}

// A train's stops still ahead that something live says the lateness of:
// [{ code, at, sch }] in ms, at being when it's expected.
export function stopsAhead(t, src, tt, now) {
  const planned = plannedTimes(tt, t.number, now);
  const late = t.delayMin != null && Number.isFinite(t.delayMin) ? t.delayMin * MIN : null;
  const out = [];
  for (const s of t.stops || []) {
    if (s.status === "past" || !s.key) continue;
    const time = Date.parse(s.time), code = codeOf(s.key);
    if (!Number.isFinite(time)) continue;
    let sch = null, at = time;
    // A timetabled time beside no delay is a train placed from its
    // timetable: on time there is only for want of news.
    if (s.scheduled) {
      if (late == null) continue;
      sch = Date.parse(s.scheduled);
      // Some parsers show a stop's arrival beside its timetabled departure.
      if (!src.asShown && !s.schArr && s.dep) at = Date.parse(s.dep);
    }
    else if (src.uniform && late != null && planned.has(code)) { sch = planned.get(code); at = sch + late; }
    else if (planned.has(code)) sch = planned.get(code);
    else if (Number.isFinite(s.lateSec)) sch = time - s.lateSec * 1000;
    else if (late != null) sch = time - late;
    if (!Number.isFinite(sch)) continue;
    const min = (at - sch) / MIN;
    if (min >= EARLIEST && min <= LATEST) out.push({ code, at, sch });
  }
  return out;
}

// What a train is kept under: its number, or (railroads that don't number
// their trains) its last stop and when it's due there ("KSK@0815"), which
// stays the same as the stops behind it drop out of the feed.
export function tripKey(t, src, tt, ahead) {
  const last = ahead[ahead.length - 1];
  const tz = AGENCIES[t.agency]?.tz || t.stops[0].tz || "America/New_York";
  const { hhmm } = local(tz, last.sch);
  const unnumbered = t.number == null || t.number === "" || tt?.unnumbered || (tt && !tt.trips[t.number]);
  return { num: unnumbered ? `${last.code}@${hhmm}` : String(t.number), day: local(tz, last.sch - SERVICE_DAY_MS).day };
}

// One read taken into the state ({ "rr|num|day": { seen, s: { code: [when
// timetabled (unix min), minutes late, minutes ahead of it this was said] } } }).
export function note(state, trains, src, tts, now) {
  let n = 0;
  for (const t of trains) {
    if (!src.rr.includes(t.agency) || t.cancelled || (t.updated && now - t.updated > STALE_MS)) continue;
    const tt = tts[t.agency] || null;
    const ahead = stopsAhead(t, src, tt, now);
    if (!ahead.length) continue;
    const { num, day } = tripKey(t, src, tt, ahead);
    const trip = (state[`${t.agency}|${num}|${day}`] ||= { s: {} });
    trip.seen = now;
    for (const { code, at, sch } of ahead) trip.s[code] = [Math.round(sch / MIN), Math.round((at - sch) / MIN), Math.max(0, Math.round((at - now) / MIN))];
    n++;
  }
  return n;
}

// The trips that are over, taken out of the state: [{ rr, num, day, d: [[code, minutes late]] }],
// each stop in the train's order, those last heard of well before it got there left out.
export function finished(state, every, now) {
  const out = [], near = every * 2 + 2;
  for (const [k, trip] of Object.entries(state)) {
    if (now - trip.seen < GONE_MS) continue;
    delete state[k];
    const [rr, num, day] = k.split("|");
    const d = Object.entries(trip.s).filter(([, v]) => v[2] <= near).sort((a, b) => a[1][0] - b[1][0]).map(([code, v]) => [code, v[1]]);
    if (d.length) out.push({ rr, num, day, d });
  }
  return out;
}

// Reads one source and brings its state up to date; relayFetch answers the
// relay's own /feed/ addresses. Returns { trains, noted, rows }.
export async function readSource(id, state, relayFetch, now = Date.now()) {
  const src = RECORDED[id], source = SOURCES.find((s) => s.id === id);
  relays.set(id, relayFetch);
  try {
    const trains = await fetchSource(source, `https://relay.trainsheet.invalid/${id}`);
    const tts = {};
    if (src.tt) for (const a of src.rr) {
      const tt = await loadSchedule(a).catch(() => null);
      tts[a] = tt && (tt.tz ? tt : { ...tt, tz: AGENCIES[a]?.tz || "America/New_York" });
    }
    const noted = note(state, trains, src, tts, now);
    return { trains: trains.length, noted, rows: finished(state, src.every || 5, now) };
  } finally {
    relays.delete(id);
    forgetTimetables();
  }
}
