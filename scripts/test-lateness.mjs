// Checks the lookup of past trips' lateness (js/lateness.js) on made-up
// records:  node scripts/test-lateness.mjs
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { lookUp, rideAfterEdit, rideAt, rideLate, wantsLookup, NO_TIMETABLE, UNNUMBERED } from "../js/lateness.js";
import { SOURCE_OF } from "../relay/recorder-sources.js";

// The railroads listed there are the ones the timetables say.
const files = (a) => new URL(`../data/${a === "ctrail" ? "ctrail" : `schedules/${a}`}.json`, import.meta.url);
for (const a of [...Object.keys(SOURCE_OF), "amtrak", "via", "brightline"]) {
  assert.equal(!existsSync(files(a)), NO_TIMETABLE.has(a), `${a}: a timetable or not`);
  if (!NO_TIMETABLE.has(a)) assert.equal(Boolean(JSON.parse(readFileSync(files(a))).unnumbered), UNNUMBERED.has(a), `${a}: numbered or not`);
}

const NY = "America/New_York", now = Date.parse("2027-01-01T17:00:00Z");
const pat = (...s) => [16383, "Line", s];
const record = (days, stops) => ({ days, stops: Object.entries(stops).map(([code, d]) => ({ code, d })) });
const ask = (r, tt, records, more = {}) => {
  const asked = [];
  return lookUp(r, { timetable: async () => tt, delays: async (k) => (asked.push(k), records[k] ?? { days: [], stops: [] }), tz: NY, now, ...more }).then((ride) => Object.assign(ride || { none: true }, {}), (e) => { throw e; }).then((ride) => (ride.none ? null : ride));
};
const trip = (more) => ({ id: "x", agency: "njt", number: "3883", status: "taken", source: "manual", service_date: "2026-12-30", from_key: "njt:105", from_name: "New York Penn Station", to_key: "njt:83", to_name: "Metropark", depart_at: "2026-12-31T01:07:00+00:00", arrive_at: "2026-12-31T01:54:00+00:00", ...more });
const njt = { start: "2026-12-28", tz: NY, stops: { 105: ["New York Penn Station"], 83: ["Metropark"] }, trips: { 3883: [pat(["105", 1207, 1207], ["83", 1254, 1254])] } };
const njtRec = { 3883: record(["2026-12-31", "2026-12-30"], { 105: [1, 0], 83: [5, 50] }) };

// A planned trip: its times were the timetable's.
{
  const r = trip(), ride = await ask(r, njt, njtRec);
  assert.deepEqual(ride, { looked: true, from: { due: "2026-12-31T01:07:00.000Z", late: 0 }, to: { due: "2026-12-31T01:54:00.000Z", late: 50 } });
  const done = { ...r, ride };
  assert.equal(rideLate(done, "to"), 50);
  assert.equal(new Date(rideAt(done, "to")).toISOString(), "2026-12-31T02:44:00.000Z");
  assert(wantsLookup(r, now) && !wantsLookup(done, now));
}
// The arrival typed in was the real one (9:43 p.m.): not late twice.
{
  const r = trip({ arrive_at: "2026-12-31T02:43:00Z" });
  r.ride = await ask(r, njt, njtRec);
  assert.equal(rideAt(r, "to"), Date.parse("2026-12-31T02:43:00Z"));
  assert.equal(rideLate(r, "to"), 50);
}
// No times, stations by name only: due as the timetable has it.
assert.equal((await ask(trip({ depart_at: null, arrive_at: null, from_key: null, to_key: null }), njt, njtRec)).to.due, "2026-12-31T01:54:00.000Z");
// A trip from before the timetable's two weeks.
assert.equal((await ask(trip(), { ...njt, start: "2026-12-31" }, njtRec)).to.late, 50);
// Not recorded: asked again while recent, then settled; a railroad that isn't recorded too.
assert.equal(await ask(trip({ service_date: "2026-12-31", depart_at: "2027-01-01T01:07:00Z", arrive_at: "2027-01-01T01:54:00Z" }), njt, { 3883: record(["2026-12-30"], { 83: [9] }) }), null);
assert.deepEqual(await ask(trip({ service_date: "2026-12-20", depart_at: null, arrive_at: null }), njt, njtRec), { looked: true });
// The relay out of reach, or a timetable that didn't load: nothing decided.
await assert.rejects(lookUp(trip(), { timetable: async () => njt, delays: async () => { throw new Error("HTTP 502"); }, tz: NY, now }));
await assert.rejects(lookUp(trip(), { timetable: async () => null, delays: async () => njtRec[3883], tz: NY, now }));
// The arrival not recorded yet: later.
assert.equal(await ask(trip(), njt, { 3883: record(["2026-12-30"], { 105: [2] }) }), null);
// Boarded at 12:10 a.m.: filed under the day before.
{
  const tt = { ...njt, trips: { 3883: [pat(["105", 1430, 1430], ["83", 1450, 1450], ["1", 1500, 1500])] } };
  const r = trip({ service_date: "2026-12-30", from_key: "njt:83", from_name: null, to_key: "njt:1", to_name: null, depart_at: "2026-12-30T05:10:00Z", arrive_at: "2026-12-30T06:00:00Z" });
  assert.equal((await ask(r, tt, { 3883: record(["2026-12-30", "2026-12-29"], { 83: [1, 2], 1: [3, 4] }) })).to.late, 4);
}
// Amtrak: filed under the day it left its first station, there. Boarded on
// its third day; first station at 10:30 p.m. Pacific, which is the next day
// in the timetable's zone.
{
  const tt = { start: "2026-12-20", tz: NY, stops: {}, trips: { 2: [pat(["LAX", 1530, 1530], ["SAS", 3600, 3660], ["NOL", 5000, 5000])] } };
  const r = { ...trip(), agency: "amtrak", number: "2", service_date: "2026-12-28", from_key: "ic:SAS", to_key: "ic:NOL", from_name: null, to_name: null, depart_at: "2026-12-28T18:00:00Z", arrive_at: "2026-12-29T16:20:00Z" };
  const rec = { 2: record(["2026-12-27", "2026-12-26", "2026-12-25"], { LAX: [0, 0, 0], SAS: [1, 2, 3], NOL: [10, 20, 30] }) };
  const tzOf = (id) => ({ LAX: "America/Los_Angeles", SAS: "America/Chicago", NOL: "America/Chicago" })[id];
  assert.equal((await ask(r, tt, rec, { tzOf })).to.late, 20);
}
// No number: by its last stop and when it's due there.
{
  const tt = { start: "2026-12-28", tz: "America/Los_Angeles", unnumbered: true, stops: {}, trips: { "0-0600": [pat(["A", 600, 600], ["B", 630, 630], ["C", 660, 660])], "0-0700": [pat(["A", 660, 660], ["B", 690, 690], ["C", 720, 720])] } };
  const r = { ...trip(), agency: "smart", number: null, from_key: "smart:A", to_key: "smart:B", from_name: null, to_name: null, depart_at: "2026-12-30T18:00:00Z", arrive_at: "2026-12-30T18:30:00Z" };
  assert(wantsLookup(r, now));
  assert.equal((await ask(r, tt, { "C@1100": record(["2026-12-30"], { A: [0], B: [7], C: [8] }) }, { tz: "America/Los_Angeles" })).to.late, 7);
}
// A tracked ride whose railroad said only when it was due to leave: that and its track stay.
{
  const r = trip({ source: "tracked", arrive_at: "2026-12-31T02:44:00Z", ride: { from: { due: "2026-12-31T01:05:00Z", track: "9" }, to: { due: null, track: "1" } } });
  const ride = await ask(r, njt, njtRec);
  assert.deepEqual(ride.from, r.ride.from);
  assert.deepEqual(ride.to, { due: "2026-12-31T01:54:00.000Z", track: "1", late: 50 });
  assert.equal(rideAt({ ...r, ride }, "to"), Date.parse(r.arrive_at));
}
// Known already, still planned, too old, or without a number: not looked up.
for (const r of [trip({ status: "planned" }), trip({ service_date: "2026-10-01" }), trip({ number: null }), trip({ ride: { to: { due: "2026-12-31T01:54:00Z" } } })]) assert(!wantsLookup(r, now));
// Edited: another train is looked up again, a note isn't.
{
  const was = { ...trip(), ride: { looked: true, from: { due: "2026-12-31T01:05:00Z", track: "9" }, to: { due: "2026-12-31T01:54:00Z", late: 50 } } };
  assert.equal(rideAfterEdit(was, { ...was, notes: "hi", depart_at: "2026-12-31T01:07:00.000Z" }), undefined);
  assert.deepEqual(rideAfterEdit(was, { ...was, number: "1" }), { from: was.ride.from });
  assert.equal(rideAfterEdit({ ...was, ride: { looked: true } }, { ...was, number: "1" }), null);
  assert.equal(rideAfterEdit(trip(), { number: "1" }), undefined);
}
console.log("lateness: all checks passed");
