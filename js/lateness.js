// How late a past trip's train was at the rider's two stations, from the
// relay's recorded delays (README, "Recorded delays"): for trips that were
// planned or entered by hand, which nothing watched as they ran. What's found
// is kept with the trip (the `ride` column), since the relay forgets a day
// after eight weeks. Nothing here touches the page, so it can be checked from
// Node (scripts/test-lateness.mjs).

const MIN = 60000, DAY = 86400000;
export const KEPT_DAYS = 56;            // how long the relay keeps a day
const SETTLED_DAYS = 3;                 // after this a train not there won't be
const FAR_MS = 6 * 3600000;             // a run further than this from the trip's times isn't the one
const RUN_DAY_MS = 4 * 3600000;         // a run ending before 4 a.m. counts with the day before (relay/recorder.js)
// Kept under the day they left their first station, there; the rest under
// the day their run ends.
const BY_START = new Set(["amtrak", "via", "brightline"]);
// Recorded railroads without a timetable here.
export const NO_TIMETABLE = new Set(["brightline", "trenesba"]);
// Recorded railroads that don't number their trains: kept under their last
// stop and when they're due there ("KSK@0815").
export const UNNUMBERED = new Set(["smart", "sprinter", "atrain", "capmetro", "wes", "westcoastexpress", "adelaidemetro", "elron", "fgc"]);

const formats = new Map();
function local(ms, tz) {
  if (!formats.has(tz)) formats.set(tz, new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }));
  const p = Object.fromEntries(formats.get(tz).formatToParts(ms).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hhmm: `${p.hour}${p.minute}`, utc: Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) };
}
// The moment a service day's minutes count from: noon less twelve hours.
function dayStart(utcDay, tz) {
  const noon = utcDay + DAY / 2;
  return utcDay - (local(noon, tz).utc - noon);
}
const plain = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const codeOf = (key) => (key ? String(key).slice(String(key).indexOf(":") + 1) : null);
const ms = (iso) => { const t = Date.parse(iso || ""); return Number.isFinite(t) ? t : null; };
const TIMES = { from: "depart_at", to: "arrive_at" };
const wasTracked = (r) => r.source === "tracked" || Boolean(r.ride_key);

// ---------- A ride's times ----------
// How late it left ("from") or got in ("to"), in minutes, or null: as looked
// up, else from when it was due and when it was seen to (a tracked ride's).
export function rideLate(r, end) {
  const e = r.ride?.[end];
  if (Number.isFinite(e?.late)) return e.late;
  const min = Math.round((Date.parse(r[TIMES[end]]) - Date.parse(e?.due)) / MIN);
  return Number.isFinite(min) ? min : null;
}
// When it left or got in (ms, NaN when unknown). A looked-up trip's own times
// are left as the rider planned or typed them.
export function rideAt(r, end) {
  const e = r.ride?.[end];
  return Number.isFinite(e?.late) && ms(e.due) != null ? ms(e.due) + e.late * MIN : Date.parse(r[TIMES[end]]);
}

// ---------- Looking it up ----------
// A trip to look up: taken, its arrival's lateness unknown, not looked up
// already, and recent enough for the relay to have it.
export function wantsLookup(r, now = Date.now()) {
  const age = (now - Date.parse(`${r.service_date}T12:00:00Z`)) / DAY;
  return r.status === "taken" && !r.ride?.looked && rideLate(r, "to") == null && age > -1 && age < KEPT_DAYS + 1
    && Boolean(r.to_key || r.to_name || r.from_key || r.from_name) && Boolean(r.number || UNNUMBERED.has(r.agency));
}

// The runs in a timetable that could be this trip: [{ off: ms from the trip's
// own times, day: what the relay files it under, last, from, to: { code, at } }],
// the likeliest first. A past day is mostly before the timetable's two weeks,
// so every version of the train counts, those known to run that day first.
function runsFor(r, tt, tz, tzOf) {
  const zone = tt.tz || tz, T = { from: ms(r.depart_at), to: ms(r.arrive_at) };
  const numbered = !tt.unnumbered, named = { from: plain(r.from_name), to: plain(r.to_name) };
  const trips = numbered ? [tt.trips[r.number] || []] : Object.values(tt.trips);
  const day0 = Date.parse(`${r.service_date}T00:00:00Z`), start = Date.parse(`${tt.start}T00:00:00Z`);
  const out = [];
  for (const pats of trips) for (const [mask, , pat] of pats) {
    const find = (end, after) => {
      const code = codeOf(r[`${end}_key`]);
      let i = code ? pat.findIndex(([id], k) => k > after && String(id) === code) : -1;
      if (i < 0 && named[end]) i = pat.findIndex(([id], k) => k > after && plain(tt.stops[id]?.[0]) === named[end]);
      return i;
    };
    const f = find("from", -1), t = find("to", f);
    if (t < 0 && f < 0) continue;
    if (!numbered && (t < 0 || f < 0)) continue;
    for (let back = 3; back >= -1; back--) {
      const day = day0 - back * DAY, idx = Math.round((day - start) / DAY), base = dayStart(day, zone);
      const known = idx >= 0 && idx < 14;
      if (known && !((mask >> idx) & 1)) continue;
      const at = (i, arriving) => base + (arriving ? pat[i][1] ?? pat[i][2] : pat[i][2] ?? pat[i][1]) * MIN;
      const from = f >= 0 ? { code: String(pat[f][0]), at: at(f, false) } : null, to = t >= 0 ? { code: String(pat[t][0]), at: at(t, true) } : null;
      const offs = [from && T.from != null && Math.abs(from.at - T.from), to && T.to != null && Math.abs(to.at - T.to)].filter((x) => typeof x === "number");
      // With no time to go by, the day it left the rider's station.
      if (!offs.length && !(from && local(from.at, tzOf(from.code) || zone).day === r.service_date)) continue;
      const off = offs.length ? Math.min(...offs) : 0;
      if (off > (numbered ? FAR_MS : 2 * MIN)) continue;
      const last = at(pat.length - 1, false), first = pat[0];
      out.push({
        off, known, from, to,
        day: BY_START.has(r.agency) ? local(at(0, false), tzOf(String(first[0])) || zone).day : local(last - RUN_DAY_MS, tz).day,
        last: `${pat[pat.length - 1][0]}@${local(last, tz).hhmm}`,
      });
    }
  }
  const sure = out.filter((x) => x.known);
  return (sure.length ? sure : out).sort((a, b) => a.off - b.off);
}

// Without the train in a timetable (it no longer runs, or its railroad has
// none): the day its times say, where no run goes on past 4 a.m. and so could
// be filed under another.
function dayAlone(r, tt, tz) {
  const at = ms(r.arrive_at) ?? ms(r.depart_at);
  if (at == null || r.agency === "amtrak" || r.agency === "via") return null;
  if (tt && Object.values(tt.trips).some((pats) => pats.some(([, , pat]) => (pat[pat.length - 1][1] ?? 0) > 28 * 60))) return null;
  return local(at - RUN_DAY_MS, tz).day;
}

// One end of the ride: { due, late }. The trip's time there is when it was
// due or, if the rider typed it in afterwards or it was seen, when it was;
// whichever the timetable's is nearer to.
function endOf(r, end, late, planned) {
  const T = ms(r[TIMES[end]]), iso = (x) => new Date(x).toISOString(), nearest = (add) => Math.min(...planned.map((s) => Math.abs(T - s - add)));
  if (T == null) {
    const times = new Set(planned);
    return { due: times.size === 1 ? iso(planned[0]) : null, late };
  }
  const was = planned.length ? nearest(late * MIN) - nearest(0) : 0;
  const actual = wasTracked(r) ? was <= 0 : was < 0;
  return { due: iso(actual ? T - late * MIN : T), late };
}

// What to keep with a trip: its `ride`, with what was found and that it has
// been looked up; null to ask again another time.
//   timetable(): its railroad's (or null); delays(key): the relay's record of
//   a train, { days, stops: [{ code, d }] }, null if it has none of that
//   railroad, throwing when it can't be asked; tz: the railroad's time zone;
//   tzOf(stop id): a station's.
export async function lookUp(r, { timetable, delays, tz, tzOf = () => null, now = Date.now() }) {
  const settled = now - Date.parse(`${r.service_date}T12:00:00Z`) > SETTLED_DAYS * DAY;
  const nothing = settled ? { ...r.ride, looked: true } : null;
  const unnumbered = UNNUMBERED.has(r.agency);
  // The record first, when there's a number to ask for: most are short, and
  // a timetable can be megabytes.
  const byNumber = r.number ? await delays(String(r.number)) : null;
  if (!unnumbered && !byNumber?.days?.length) return nothing;
  const tt = NO_TIMETABLE.has(r.agency) ? null : await timetable();
  if (!tt && !NO_TIMETABLE.has(r.agency)) throw new Error(`no timetable for ${r.agency}`); // it didn't load: another time
  const runs = tt?.trips ? runsFor(r, tt, tz, tzOf) : [];
  let found = null, day = null;
  if (runs.length) {
    day = runs[0].day;
    // As near to the trip's times, but of another day: no telling which.
    if (runs.some((x) => x.off === runs[0].off && x.day !== day)) return nothing;
    if (unnumbered && runs.every((x) => x.day === day && x.last === runs[0].last)) found = await delays(runs[0].last);
  } else if (!unnumbered || byNumber?.days?.length) day = dayAlone(r, tt, tz);
  if (!found?.days?.includes(day)) found = byNumber;
  const i = day ? found?.days?.indexOf(day) ?? -1 : -1;
  if (i < 0) return nothing;
  const ride = { ...r.ride, looked: true };
  for (const end of ["from", "to"]) {
    if (rideLate(r, end) != null) continue;
    const same = runs.filter((x) => x.day === day && x[end]), code = same[0]?.[end].code ?? codeOf(r[`${end}_key`]);
    const late = found.stops.find((s) => String(s.code) === code)?.d[i];
    if (Number.isFinite(late)) ride[end] = { ...r.ride?.[end], ...endOf(r, end, late, same.map((x) => x[end].at)) };
  }
  // Its train may not have got there yet, or not have been written down.
  return ride.to?.late == null && !settled ? null : ride;
}

// A trip edited: what was looked up goes if it was for another train, day,
// station or time, to be looked up again. Undefined: nothing to change.
export function rideAfterEdit(was, row) {
  if (!was?.ride?.looked) return undefined;
  const same = ["agency", "number", "service_date", "from_name", "to_name"].every((k) => (was[k] || null) === (row[k] || null))
    && Object.values(TIMES).every((k) => ms(was[k]) === ms(row[k]));
  if (same) return undefined;
  const { looked, ...ends } = was.ride;
  const kept = Object.entries(ends).filter(([, e]) => !Number.isFinite(e?.late));
  return kept.length ? Object.fromEntries(kept) : null;
}
