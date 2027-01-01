// Checks the relay's delay recorder (relay/recorder.js) on made-up feeds:
//   node scripts/test-recorder.mjs
import assert from "node:assert/strict";

globalThis.window = {};
globalThis.document = { documentElement: {} };
const { note, finished, stopsAhead } = await import("../relay/recorder.js");
const { SOURCES } = await import("../js/sources.js?v=dev");
const { RECORDED } = await import("../relay/recorder-sources.js");

// The list matches the site's sources.
for (const [id, r] of Object.entries(RECORDED)) {
  const s = SOURCES.find((x) => x.id === id);
  assert(s, `no source ${id}`);
  assert.deepEqual([...r.rr].sort(), [...s.agencies].sort(), id);
  assert.notEqual(s.format, "timetable", id);
}

const MIN = 60000, t0 = Date.parse("2026-12-22T15:00:00Z"); // 10:00 in New York
const iso = (m) => new Date(t0 + m * MIN).toISOString();
// Timetable: 10:00 A, 10:10 B, 10:20 C, every day.
const tt = { start: "2026-12-14", tz: "America/New_York", stops: { A: ["A"], B: ["B"], C: ["C"] }, trips: { 7: [[16383, "Line", [["A", 600, 600], ["B", 610, 610], ["C", 620, 620]]]] } };
const src = { rr: ["lirr"], tt: true };
const stop = (code, min, status = "future", more = {}) => ({ key: `lirr:${code}`, tz: "America/New_York", time: iso(min), status, ...more });
const train = (stops, more = {}) => ({ agency: "lirr", number: "7", delayMin: null, updated: null, stops, ...more });

// Passed stops keep the last word said before the train got there.
{
  const state = {};
  note(state, [train([stop("A", 0, "next"), stop("B", 10), stop("C", 20)])], src, { lirr: tt }, t0 - 2 * MIN);
  note(state, [train([stop("A", 0, "past"), stop("B", 14, "next"), stop("C", 24)])], src, { lirr: tt }, t0 + 8 * MIN);
  note(state, [train([stop("C", 26, "next")])], src, { lirr: tt }, t0 + 18 * MIN);
  assert.deepEqual(finished(state, 5, t0 + 30 * MIN), [], "not over yet");
  assert.deepEqual(finished(state, 5, t0 + 60 * MIN), [{ rr: "lirr", num: "7", day: "2026-12-22", d: [["A", 0], ["B", 4], ["C", 6]] }]);
  assert.deepEqual(state, {});
}
// A feed gone quiet: a stop last heard of 28 minutes ahead is a forecast.
{
  const state = {};
  note(state, [train([stop("A", 0, "next"), stop("B", 13), stop("C", 26)])], src, { lirr: tt }, t0 - 2 * MIN);
  assert.deepEqual(finished(state, 5, t0 + 90 * MIN)[0].d, [["A", 0]]);
}
// Placed from its timetable, with no news of it: nothing to record.
assert.deepEqual(stopsAhead(train([stop("B", 10, "next", { scheduled: iso(10) })]), src, tt, t0), []);
// The same with a delay is one.
assert.equal(stopsAhead(train([stop("B", 13, "next", { scheduled: iso(10) })], { delayMin: 3 }), src, tt, t0).length, 1);
// A stale position says nothing.
{
  const state = {};
  assert.equal(note(state, [train([stop("B", 10, "next")], { updated: t0 - 30 * MIN })], src, { lirr: tt }, t0), 0);
}
// No number: kept by its last stop's timetabled time, however late it is and
// whatever stops are left; the lateness is the feed's own.
{
  const state = {}, s = { rr: ["smart"], tt: true }, un = { ...tt, unnumbered: true };
  const r = (stops) => [{ agency: "smart", number: null, delayMin: null, stops: stops.map((x) => ({ ...x, tz: "America/Denver" })) }];
  note(state, r([stop("B", 12, "next", { lateSec: 120 }), stop("C", 22, "future", { lateSec: 120 })]), s, { smart: un }, t0 + 5 * MIN);
  note(state, r([stop("C", 25, "next", { lateSec: 300 })]), s, { smart: un }, t0 + 15 * MIN);
  const [row, ...rest] = finished(state, 5, t0 + 90 * MIN);
  assert.equal(rest.length, 0);
  assert.deepEqual(row.d, [["B", 2], ["C", 5]]);
  assert.match(row.num, /^C@\d{4}$/);
}
// NJ Transit's GPS delay outweighs stop times read some minutes ago.
{
  const [b] = stopsAhead(train([stop("B", 10, "next")], { delayMin: 9 }), { ...src, uniform: true }, tt, t0);
  assert.equal((b.at - b.sch) / MIN, 9);
}
// Past the timetable's two weeks: only times every version agrees on.
{
  const old = { ...tt, start: "2026-12-01", trips: { 7: [[16383, "Line", [["B", 610, 610], ["C", 620, 620]]], [96, "Line", [["B", 610, 610], ["C", 640, 640]]]] } };
  assert.deepEqual(stopsAhead(train([stop("B", 13, "next"), stop("C", 23)]), src, old, t0).map((s) => [s.code, (s.at - s.sch) / MIN]), [["B", 3]]);
}

// ---------- In the relay's Stores ----------
// One Store ("recorder") reads, each source's own ("delays:<source>") keeps
// its trips, and no timer is left running: a Store is billed until it ends.
{
  const { DatabaseSync } = await import("node:sqlite");
  const real = globalThis.setTimeout, stop_ = globalThis.clearTimeout, pending = new Set();
  globalThis.setTimeout = (fn, ms, ...a) => { const id = real(() => { pending.delete(id); fn(...a); }, ms); if (!/node:internal\/deps/.test(new Error().stack)) pending.add(id); return id; }; // (Node's own fetch keeps one)
  globalThis.clearTimeout = (id) => { pending.delete(id); stop_(id); };
  const { default: relay, Store } = await import("../relay/worker.js");
  const stores = new Map();
  const make = (name) => {
    const kv = new Map(), db = new DatabaseSync(":memory:");
    const exec = (q, ...v) => { const st = db.prepare(q); const rows = /^\s*SELECT/i.test(q) ? st.all(...v) : (st.run(...v), []); return { toArray: () => rows }; };
    const storage = { kv, sql: { exec }, get: async (k) => structuredClone(kv.get(k)), put: async (k, v) => void kv.set(k, structuredClone(v)), list: async ({ prefix }) => new Map([...kv].filter(([k]) => k.startsWith(prefix))) };
    return { storage, store: new Store({ storage, waitUntil() {} }, env) };
  };
  const at = (name) => stores.get(name) || stores.set(name, make(name)).get(name);
  const env = { STORE: { idFromName: (n) => n, get: (n) => ({ fetch: (u, init) => at(n).store.fetch(new Request(u, init)) }) } };

  // Irish Rail's feed answers with no trains; one last heard of 50 minutes ago is over.
  let asked = 0;
  const { relays } = await import("../relay/recorder-shim.js");
  globalThis.caches = { default: { match: async () => null, put: async () => {} } };
  const now = Date.now(), min = Math.round(now / MIN);
  at("recorder").storage.kv.set("running:irishrail", JSON.stringify({ "irishrail|A123|2026-12-27": { seen: now - 50 * MIN, s: { DUBLN: [min - 60, 3, 1], CORK: [min - 52, 7, 2] } } }));
  relays.clear();
  const wasFetch = relay.fetch;
  relay.fetch = async () => { asked++; return new Response("<ArrayOfObjTrainPositions></ArrayOfObjTrainPositions>"); };
  const read = await env.STORE.get("recorder").fetch("https://store/everywhere/read?src=irishrail", { method: "POST" });
  relay.fetch = wasFetch;
  assert.equal(await read.text(), "ok");
  assert(asked > 0);
  assert.deepEqual(JSON.parse(at("recorder").storage.kv.get("running:irishrail")), {}, "over, so no longer running");
  const got = await (await relay.fetch(new Request("https://relay/delays/irishrail/A123"), env, { waitUntil() {} })).json();
  assert.deepEqual(got, { days: ["2026-12-27"], stops: [{ code: "DUBLN", idx: 0, d: [3] }, { code: "CORK", idx: 1, d: [7] }] });
  const status = await (await relay.fetch(new Request("https://relay/delays"), env, { waitUntil() {} })).json();
  assert.equal(status.irishrail.wrote, 1);
  assert.equal(pending.size, 0, "a timer was left running");

  // A feed fetched from outside: answered or refused, its timer stops too.
  const { createServer } = await import("node:http");
  const server = createServer((q, r) => { r.statusCode = q.url === "/no" ? 503 : 200; r.end("hello"); });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${server.address().port}`;
  assert.equal(await (await fetch(url)).text(), "hello");
  assert.equal((await fetch(`${url}/no`)).status, 503);
  server.closeAllConnections(); await new Promise((ok) => server.close(ok));
  await assert.rejects(fetch(url));
  assert.equal(pending.size, 0, "a timer was left running");
  globalThis.setTimeout = real; globalThis.clearTimeout = stop_;
}
console.log("recorder: all checks passed");
