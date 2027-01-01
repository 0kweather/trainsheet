// Accounts: signing in (email and password, or Google, Facebook and the
// other providers turned on in config.js), a rider's trips (planned and
// taken), and their tracked trains kept the same on every device they sign
// in on. The data lives in a Supabase project (supabase/schema.sql), which
// only lets each account read and write its own rows.
//
// Loaded only when it's needed: when a rider opens Account in Settings, or
// when they're already signed in on this device (js/app.js looks for the
// saved session before importing this). Supabase's library comes with it.
// Nobody else downloads any of it.

import { t as T, tn as Tn, dateFormat } from "./i18n.js?v=dev";
import { fold } from "./stations.js?v=dev";
import { rideAfterEdit } from "./lateness.js?v=dev";

const CONFIG = window.TRAINSHEET_ACCOUNTS || {};
// localStorage "tt-accounts-lib" overrides the library's address, for testing.
const LIB = (() => { try { return localStorage.getItem("tt-accounts-lib"); } catch { return null; } })() ||
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.117.0/+esm";
// Where the session is kept (js/app.js checks for it to know whether to load
// this module at start).
export const STORAGE_KEY = "tt-auth";
const PROVIDERS = {
  google: "Google", facebook: "Facebook", apple: "Apple", github: "GitHub", azure: "Microsoft", discord: "Discord",
};

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const $ = (sel, root = document) => root.querySelector(sel);

let ctx;          // what js/app.js lends this module (init())
let sb;           // the Supabase client
let user = null;  // the signed-in user, or null
let trips = null; // the account's trips once fetched: [row]
let view = "signin"; // what the sheet shows: signin, signup, reset, code, newpass, account, plan, form
let plan = null;     // the planner: { from, to, typed, day, trains, exact, loading } (stations as { id, name, sub })
let prefill = null;  // a new trip filled in from a train the planner found
let resetEmail = ""; // where the reset email went (the code view)
let editing = null;  // the trip being edited in the form, as its trains ([row], more than one with connections), or null for a new one
let formLegs = null; // the form's trains as last drawn, while connections are added or removed
let notice = "";     // a line over the form: "Check your email…", or an error
let busy = false;

// ---------- Start ----------

export async function init(context) {
  ctx = context;
  const { createClient } = await import(LIB);
  sb = createClient(CONFIG.url, CONFIG.key, {
    auth: { storageKey: STORAGE_KEY, flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  sb.auth.onAuthStateChange((event, session) => {
    // Supabase's own calls can't be awaited inside this callback.
    setTimeout(() => authChanged(event, session), 0);
  });
  // Back from Google or Facebook, or from a link in an email: the library
  // has read the code in the address; take it out of the address bar.
  const { data, error } = await sb.auth.getSession();
  const url = new URL(location.href);
  const fromLink = url.searchParams.has("code") || url.searchParams.has("error_description");
  if (fromLink) {
    const why = url.searchParams.get("error_description");
    for (const k of ["code", "error", "error_code", "error_description"]) url.searchParams.delete(k);
    history.replaceState(null, "", url);
    if (why || error) ctx.toast(T("Couldn't sign you in: {why}", { why: why || error.message }));
    else if (!data.session) ctx.toast(T("That link has expired or was opened in another browser. Sign in again."));
  }
  if (data.session && !user) await authChanged("INITIAL_SESSION", data.session);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshTracked(); });
  setInterval(() => { if (!document.hidden) refreshTracked(); }, 60000);
  return api;
}

async function authChanged(event, session) {
  if (event === "PASSWORD_RECOVERY") {
    user = session?.user || null;
    view = "newpass";
    notice = "";
    return openSheet();
  }
  const was = user?.id;
  user = session?.user || null;
  ctx.accountChanged(user);
  if (user && user.id !== was) {
    trips = null;
    // Signed in from the sheet: it has done its job.
    if (view !== "newpass") { view = "account"; if (sheet()) closeSheet(); }
    await joinTracked();
    loadTrips();
  }
  if (!user) {
    trips = null;
    remoteAt = null;
    lastSig = null;
    if (!["signup", "reset", "code"].includes(view)) view = "signin";
  }
  render();
  ctx.tripsChanged?.();
}

// ---------- Tracked trains, on every device ----------
// The list is kept whole in one row (user_state). The newer copy wins: a
// device pushes its list when the trains in it or their stops change, and
// takes the account's when that's newer (checked on coming back to the page
// and every minute). On signing in, the two are joined.

let remoteAt = null;  // updated_at of the account's copy this device last had
let lastSig = null;   // the trains and stops last pushed or taken
let pushTimer;
const sig = (list) => JSON.stringify(list.map((r) => [r.id, r.number, r.stopKey]));
const slim = (list) => list.map(({ id, agency, number, route, stopKey, stopName, eta, lastSeen, fromKey, fromName, departAt, ride, riding, confirmed }) =>
  ({ id, agency, number, route, stopKey, stopName, eta, lastSeen, fromKey, fromName, departAt, ride, riding, confirmed }));

async function pullTracked() {
  const { data, error } = await sb.from("user_state").select("tracked, updated_at").maybeSingle();
  if (error) throw error;
  return data;
}

async function pushTracked(list) {
  const { data, error } = await sb.from("user_state").upsert({ user_id: user.id, tracked: slim(list) }).select("updated_at").single();
  if (error) throw error;
  remoteAt = data.updated_at;
}

// This device's tracked trains and the account's, together (the account's
// first, three at most, as on one device).
async function joinTracked() {
  try {
    const row = await pullTracked();
    const local = ctx.getTracked();
    const remote = Array.isArray(row?.tracked) ? row.tracked : [];
    const joined = [...remote];
    for (const r of local) if (!joined.some((x) => x.id === r.id)) joined.push(r);
    const list = joined.slice(0, ctx.maxTracked);
    lastSig = sig(list);
    if (sig(list) !== sig(local)) ctx.setTracked(list);
    if (!row || sig(list) !== sig(remote)) await pushTracked(list);
    else remoteAt = row.updated_at;
  } catch (e) {
    console.warn("Trainsheet: couldn't sync tracked trains", e);
  }
}

async function refreshTracked() {
  if (!user) return;
  try {
    const row = await pullTracked();
    if (!row || row.updated_at === remoteAt) return;
    remoteAt = row.updated_at;
    const local = ctx.getTracked();
    // Keep what this device last saw of a train it's tracking too.
    const list = (row.tracked || []).map((r) => ({ ...r, ...pick(local.find((x) => x.id === r.id), ["lastSeen", "eta"]) }));
    if (sig(list) === sig(local)) return;
    lastSig = sig(list);
    ctx.setTracked(list);
  } catch (e) {
    console.warn("Trainsheet: couldn't sync tracked trains", e);
  }
}
const pick = (o, keys) => (o ? Object.fromEntries(keys.filter((k) => o[k] != null).map((k) => [k, o[k]])) : {});

function trackedChanged(list) {
  if (!user || sig(list) === lastSig) return;
  lastSig = sig(list);
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => pushTracked(list).catch((e) => console.warn("Trainsheet: couldn't sync tracked trains", e)), 800);
}

// ---------- Trips ----------

// A day as YYYY-MM-DD in a time zone (the railroad's, else the viewer's).
const dayOf = (ms, tz) => {
  try { return new Intl.DateTimeFormat("en-CA", { timeZone: tz || undefined, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms); } catch { return new Intl.DateTimeFormat("en-CA").format(ms); }
};
const today = () => dayOf(Date.now());

async function loadTrips() {
  if (!user) return;
  const { data, error } = await sb.from("trips").select("*").order("service_date", { ascending: false }).order("depart_at", { ascending: false, nullsFirst: false }).limit(1000);
  if (error) {
    notice = T("Couldn't load your trips: {why}", { why: error.message });
    trips = [];
  } else trips = data;
  render();
  ctx.tripsChanged?.();
}

// Saves a ride; on a database made before the ride column
// (supabase/schema.sql), without it, so the trip itself is always kept.
async function saveRide(row, save) {
  const done = await save(row);
  if (!done.error || !row.ride || !["PGRST204", "42703"].includes(done.error.code)) return done;
  const { ride, ...rest } = row;
  return save(rest);
}

// A tracked train reached the stop it was tracked to (js/app.js): logged as
// a trip taken. Two devices tracking the same ride log it once (ride_key).
async function logRide(rec, arrivedAt) {
  if (!user || !rec?.agency) return;
  const tz = ctx.agencies[rec.agency]?.tz;
  const leftAt = rec.departAt || arrivedAt || Date.now();
  const day = dayOf(leftAt, tz);
  const row = {
    agency: rec.agency, number: rec.number ? String(rec.number) : null, route: rec.route || null, service_date: day,
    from_name: rec.fromName || null, from_key: rec.fromKey || null, to_name: rec.stopName || null, to_key: rec.stopKey || null,
    depart_at: rec.departAt ? new Date(rec.departAt).toISOString() : null,
    arrive_at: arrivedAt ? new Date(arrivedAt).toISOString() : null,
    status: "taken", source: "tracked", ride_key: `${rec.id}|${day}`,
  };
  // When its two stops were due and their tracks (js/app.js, noteRide).
  const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
  const ends = Object.entries(rec.ride || {}).filter(([, s]) => s).map(([end, s]) => [end, { due: iso(s.due), track: s.track || null }]);
  if (ends.length) row.ride = Object.fromEntries(ends);
  // A trip planned for this train that day becomes the one taken: with what
  // was seen of the stops that are the ones it was planned with.
  if (row.number) {
    const { data, error } = await sb.from("trips").select("id, from_key, from_name, to_key, to_name")
      .eq("agency", row.agency).eq("number", row.number).eq("service_date", day).eq("status", "planned").limit(1);
    if (error) return console.warn("Trainsheet: couldn't log the ride", error);
    const plan = data[0];
    if (plan) {
      const same = (end) => (plan[`${end}_key`] && plan[`${end}_key`] === row[`${end}_key`]) || (plan[`${end}_name`] && plan[`${end}_name`] === row[`${end}_name`]);
      const taken = { status: "taken", ride_key: row.ride_key, arrive_at: row.arrive_at };
      if (row.depart_at && same("from")) taken.depart_at = row.depart_at;
      const seen = ends.filter(([end]) => same(end));
      if (seen.length) taken.ride = Object.fromEntries(seen);
      const done = await saveRide(taken, (r) => sb.from("trips").update(r).eq("id", plan.id).eq("status", "planned").select("id"));
      if (done.error) return console.warn("Trainsheet: couldn't log the ride", done.error);
      if (done.data.length) return trips && loadTrips();
    }
  }
  const { error } = await saveRide(row, (r) => sb.from("trips").upsert(r, { onConflict: "user_id,ride_key", ignoreDuplicates: true }));
  if (error) return console.warn("Trainsheet: couldn't log the ride", error);
  if (trips) loadTrips();
}

// Upcoming: planned and not yet over. History: taken, cancelled, or a
// planned trip that has gone by (with "I took it").
const isUpcoming = (r) => r.status === "planned" && !gone(r);
// A planned trip is over a quarter of an hour after it was due at the
// rider's stop, unless its train is out today and hasn't got there yet
// (running late); with only a departure time, three hours after it leaves;
// with no times, once its day is over.
const LATE_GRACE_MS = 15 * 60000;
function gone(r) {
  const end = r.arrive_at ? Date.parse(r.arrive_at) + LATE_GRACE_MS : r.depart_at ? Date.parse(r.depart_at) + 3 * 3600000 : NaN;
  if (Number.isNaN(end)) return r.service_date < today();
  if (Date.now() < end) return false;
  if (r.service_date !== today()) return true;
  const stops = ctx.liveTrain?.(r.agency, r.number)?.stops || [];
  const stop = stops.find((s) => (r.to_key && s.key === r.to_key) || (!r.to_key && r.to_name && s.name === r.to_name));
  return !stop || stop.status === "past";
}
// A trip's trains: the rows of its journey, in order (or the one row).
const legsOf = (r) => (r.journey && trips ? trips.filter((x) => x.journey === r.journey).sort(byWhen) : [r]);
const byWhen = (a, b) => (a.service_date + (a.depart_at || "")).localeCompare(b.service_date + (b.depart_at || ""));

// ---------- The sheet ----------

const sheet = () => $(".acct-sheet");

function openSheet() {
  if (!sheet()) {
    const el = document.createElement("div");
    el.className = "acct-sheet";
    el.innerHTML = `<div class="acct-card" role="dialog" aria-modal="true" aria-labelledby="acct-title"></div>`;
    el.addEventListener("click", onClick);
    el.addEventListener("submit", onSubmit);
    el.addEventListener("change", onChange);
    el.addEventListener("input", onInput);
    el.addEventListener("focusin", onFocus);
    el.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); closeSheet(); } });
    document.body.append(el);
  }
  if (user && trips === null) loadTrips();
  render();
  const first = $(".acct-card input, .acct-card button:not(.tc-x)", sheet());
  first?.focus({ preventScroll: true });
}
function closeSheet() {
  sheet()?.remove();
  formLegs = null;
  shown = null;
  if (view === "form" || view === "plan") view = "account";
  notice = "";
}

function render() {
  const card = $(".acct-card", sheet() || undefined);
  if (!sheet() || !card) return;
  const head = (title, back) => `<div class="acct-head">
      ${back ? `<button type="button" class="acct-back" data-go="${back}" aria-label="${T("Back")}">‹</button>` : ""}
      <h3 id="acct-title">${esc(title)}</h3>
      <button type="button" class="tc-x" data-close aria-label="${T("Close")}">×</button></div>`;
  const note = notice ? `<p class="acct-notice" role="status">${esc(notice)}</p>` : "";
  const dis = busy ? " disabled" : "";
  const email = (auto = "email") => `<label class="acct-field"><span>${T("Email")}</span><input name="email" type="email" required autocomplete="${auto}" value="${esc(user?.email || "")}"></label>`;
  let body = "";
  if (view === "signin" || view === "signup") {
    const providers = (CONFIG.providers || []).filter((p) => PROVIDERS[p]);
    body = head(view === "signin" ? T("Sign in") : T("Create an account")) + note +
      `<p class="acct-lede">${T("Keep a log of your trips, plan the trains you'll take, and follow your tracked trains on every device.")}</p>` +
      (providers.length ? `<div class="acct-providers">${providers.map((p) =>
        `<button type="button" class="btn acct-provider" data-provider="${p}"${dis}>${esc(T("Continue with {provider}", { provider: PROVIDERS[p] }))}</button>`).join("")}</div>
        <div class="acct-or"><span>${T("or")}</span></div>` : "") +
      `<form class="acct-form" data-form="${view}">${email()}
        <label class="acct-field"><span>${T("Password")}</span><input name="password" type="password" required minlength="8" autocomplete="${view === "signin" ? "current-password" : "new-password"}"></label>
        <button class="btn primary" type="submit"${dis}>${view === "signin" ? T("Sign in") : T("Create account")}</button></form>
      <div class="acct-links">${view === "signin"
        ? `<button type="button" class="acct-link" data-go="signup">${T("Create an account")}</button><button type="button" class="acct-link" data-go="reset">${T("Forgot your password?")}</button>`
        : `<button type="button" class="acct-link" data-go="signin">${T("I already have an account")}</button>`}</div>
      <p class="acct-legal"><a href="privacy.html">${T("Privacy policy")}</a></p>`;
  } else if (view === "reset") {
    body = head(T("Reset your password"), "signin") + note +
      `<form class="acct-form" data-form="reset"><p class="acct-lede">${T("We'll email you a code and a link to choose a new password.")}</p>${email()}
        <button class="btn primary" type="submit"${dis}>${T("Send the email")}</button></form>`;
  } else if (view === "code") {
    // The email's code works on any device; its link only in the browser
    // that asked for it (PKCE), which a phone's mail app often isn't.
    body = head(T("Enter the code"), "reset") + note +
      `<form class="acct-form" data-form="code"><p class="acct-lede">${esc(T("Type the code in the email sent to {email}, or open the link in it on this device.", { email: resetEmail }))}</p>
        <label class="acct-field"><span>${T("Code")}</span><input name="token" required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,10}" maxlength="10"></label>
        <button class="btn primary" type="submit"${dis}>${T("Continue")}</button></form>
      <div class="acct-links"><button type="button" class="acct-link" data-resend>${T("Send it again")}</button></div>`;
  } else if (view === "newpass") {
    body = head(T("Choose a new password"), changing ? "account" : null) + note +
      `<form class="acct-form" data-form="newpass"><label class="acct-field"><span>${T("New password")}</span><input name="password" type="password" required minlength="8" autocomplete="new-password"></label>
        <button class="btn primary" type="submit"${dis}>${T("Save password")}</button></form>`;
  } else if (view === "plan") {
    body = head(T("Add a train")) + note + planView();
  } else if (view === "form") {
    body = head(editing ? T("Edit trip") : T("Add a trip"), editing || !plan ? null : "plan") + note + tripForm(formLegs || editing || [prefill || {}]);
  } else {
    body = head(T("Account")) + note + accountView();
  }
  // Redrawn on the same view (a notice, a button busy), what was typed stays.
  const typed = view === shown ? [...card.querySelectorAll("input, select, textarea")].filter((el) => el.name)
    .map((el) => [el.name, el.type === "radio" ? el.checked && el.value : el.value]) : [];
  shown = view;
  card.innerHTML = body;
  for (const [name, value] of typed) {
    for (const el of card.querySelectorAll(`[name="${name}"]`)) {
      if (el.type === "radio") { if (value) el.checked = el.value === value; } else el.value = value;
    }
  }
  if (view === "form") for (const L of legEls()) fillStations(L).then(() => autofill(L));
}
let shown = null; // the view last drawn

// The account: who's signed in, signing out, the password, and deleting it.
// (Trips are on the panel's My trips and History pages, in js/app.js.)
function accountView() {
  const taken = (trips || []).filter((r) => r.status === "taken").length;
  return `<div class="acct-who"><span>${esc(T("Signed in as {who}", { who: user.email || user.user_metadata?.full_name || "" }))}</span>
      <button type="button" class="acct-link" data-signout>${T("Sign out")}</button></div>
    ${trips ? `<p class="acct-stats">${esc([Tn((trips || []).filter(isUpcoming).length, "1 trip planned", "{n} trips planned"), Tn(taken, "1 trip taken", "{n} trips taken")].join(" · "))}</p>` : ""}
    <div class="acct-menu">
      <button type="button" class="menu-link" data-change-password><span>${T("Change password")}</span><span aria-hidden="true">›</span></button>
      <a class="menu-link" href="privacy.html"><span>${T("Privacy policy")}</span><span aria-hidden="true">›</span></a>
    </div>
    <details class="acct-danger"><summary>${T("Delete my account")}</summary>
      <p>${T("Deleting your account deletes your trips and tracked trains from Trainsheet's servers. It can't be undone.")}</p>
      <button type="button" class="btn small acct-delete" data-delete-account>${T("Delete my account")}</button></details>`;
}

// ---------- Planning a trip ----------
// Where from, where to, and which day: the trains between them that day
// (from the railroads' timetables), one tap filling in the whole trip.
// Stations are offered as you type, the rider's usual ones first.

// The planner opens on the rider's usual trip (the stations they've gone
// between most, the way they went most), else from the station nearest them
// when their location is known; its trains show at once.
function startPlan() {
  plan = { from: null, to: null, typed: { from: "", to: "" }, day: today(), trains: null, exact: true, loading: false };
  const pairs = new Map();
  for (const r of trips || []) {
    const a = r.from_key && ctx.stationOfKey(r.from_key), b = r.to_key && ctx.stationOfKey(r.to_key);
    if (!a || !b || a.id === b.id) continue;
    const k = `${a.id}|${b.id}`;
    pairs.set(k, { from: a, to: b, n: (pairs.get(k)?.n || 0) + 1 });
  }
  const usual = [...pairs.values()].sort((x, y) => y.n - x.n)[0];
  if (usual) Object.assign(plan, { from: usual.from, to: usual.to });
  else plan.from = ctx.nearestStation?.() || null;
  const places = ctx.loadPlaces?.();
  if (plan.from && plan.to) Promise.resolve(places).then(() => plan && searchPlan());
}
const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

function planView() {
  const field = (which, label) => `<div class="plan-field">
      <label class="acct-field"><span>${label}</span><input data-plan="${which}" value="${esc(plan[which]?.name || plan.typed[which])}" placeholder="${T("Station or city")}" autocomplete="off" spellcheck="false"></label>
      <div class="plan-suggest" data-suggest="${which}" hidden></div></div>`;
  let results;
  if (!plan.from || !plan.to) results = `<p class="plan-hint">${T("Choose where you're leaving from and where you're going, and the trains between them show here.")}</p>`;
  else if (plan.loading) results = `<p class="plan-hint">${T("Finding trains…")}</p>`;
  else if (!plan.trains?.length) results = `<p class="plan-hint">${T("No trains between these stations that day.")}</p>`;
  else {
    results = `<div class="plan-trains">${plan.trains.map((r, i) => {
      const a = ctx.agencies[r.agency] || { color: "#888", short: r.agency };
      const mins = Math.round((Date.parse(r.arriveAt) - Date.parse(r.departAt)) / 60000);
      const span = mins >= 60 ? `${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ""}` : `${mins} min`;
      const added = api.has(r.agency, r.number, plan.day);
      return `<button type="button" class="plan-train${added ? " added" : ""}" data-pick="${i}"${added ? " disabled" : ""}>
        <span class="pt-plate">${ctx.plate(r.number || a.short, a.color, "xs")}</span>
        <span class="pt-times">${esc(ctx.fmtTime(r.departAt, r.fromTz))} – ${esc(ctx.fmtTime(r.arriveAt, r.toTz))}</span>
        <span class="pt-add" title="${esc(added ? T("In My trips") : T("Add to My trips"))}">${added ? TICK : PLUS}</span>
        <span class="pt-train">${esc([r.route, a.short, span].filter(Boolean).join(" · "))}</span>
      </button>`;
    }).join("")}</div>` + (plan.exact ? "" : `<p class="plan-hint">${T("Trains on that weekday, as the timetable runs now.")}</p>`);
  }
  return `<div class="plan">
    <div class="plan-stations"><div class="plan-fields">${field("from", T("From"))}${field("to", T("To"))}</div>
      <button type="button" class="plan-swap" data-plan-swap aria-label="${T("Swap from and to")}" title="${T("Swap from and to")}">⇅</button></div>
    <label class="acct-field plan-day"><span>${T("Date")}</span><input type="date" data-plan-date value="${esc(plan.day)}" min="${esc(today())}" required></label>
    ${results}
    <button type="button" class="acct-link plan-manual" data-manual>${T("Not listed? Enter it yourself")}</button>
  </div>`;
}

// The rider's usual stations (where their trips start and end), most used first.
function usualStations() {
  const n = new Map();
  for (const r of trips || []) for (const k of [r.from_key, r.to_key]) if (k) n.set(k, (n.get(k) || 0) + 1);
  const out = new Map();
  for (const [k] of [...n].sort((a, b) => b[1] - a[1])) {
    const st = ctx.stationOfKey(k);
    if (st && !out.has(st.id)) out.set(st.id, st);
  }
  return [...out.values()].slice(0, 5);
}
function showSuggest(which, q) {
  const box = $(`[data-suggest="${which}"]`, sheet());
  if (!box) return;
  for (const other of sheet().querySelectorAll("[data-suggest]")) if (other !== box) other.hidden = true;
  const list = q.trim() ? ctx.searchStations(q) : usualStations();
  box.hidden = !list.length;
  box.innerHTML = (q.trim() ? "" : `<div class="plan-suggest-title">${T("Your stations")}</div>`) + list.map((st) =>
    `<button type="button" class="plan-option" data-suggest-pick="${esc(st.id)}" data-name="${esc(st.name)}" data-sub="${esc(st.sub)}"><span>${esc(st.name)}</span><small>${esc(st.sub)}</small></button>`).join("");
}
const PLUS = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
const TICK = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
let planToken = 0;
// The trains between the two stations that day: today's from now on, and
// when today's have all gone, the next day's that has any (a week ahead at
// most). Any day ahead works: past the two weeks the timetables cover, a
// day's trains are its weekday's, as they run week after week.
async function searchPlan({ moveOn = true } = {}) {
  if (!plan.from || !plan.to) return render();
  const token = ++planToken;
  plan.loading = true;
  render();
  for (let tries = 0; ; tries++) {
    const r = await ctx.findTrains(plan.from.id, plan.to.id, plan.day).catch(() => ({ trains: [], exact: true }));
    if (token !== planToken || !plan) return;
    const trains = plan.day === today() ? r.trains.filter((t) => Date.parse(t.departAt) > Date.now()) : r.trains;
    if (!trains.length && r.trains.length && moveOn && tries < 7) { plan.day = addDays(plan.day, 1); continue; }
    Object.assign(plan, { trains, exact: r.exact, loading: false });
    return render();
  }
}
// One tap on a train adds it, filled in from the timetable; it can be
// changed afterwards from My trips.
function pickTrain(r) {
  if (!r) return;
  const row = {
    agency: r.agency, number: r.number, route: r.route, service_date: plan.day,
    from_name: r.fromName, from_key: r.fromKey, to_name: r.toName, to_key: r.toKey,
    depart_at: r.departAt, arrive_at: r.arriveAt, status: plan.day < today() ? "taken" : "planned", notes: null,
  };
  run(async () => {
    const { error } = await sb.from("trips").insert(row);
    if (error) throw error;
    closeSheet(); // before the planner goes: drawn again without it, the sheet would fail
    plan = null;
    await loadTrips();
    ctx.toast(isUpcoming(row) ? T("Added to My trips.") : T("Added to your history."));
  });
}

// The form's trains: one, or more for a trip with connections, each a
// fieldset (.trip-leg) of the same fields. A train's number, once its
// railroad and day are set, fills in its line, offers its stops for From and
// To (its first and last filled in) and the times at the stops chosen. A
// field the rider has typed in is left be.
const legEls = () => [...(sheet()?.querySelectorAll(".trip-leg") || [])];
const fld = (L, f) => L.querySelector(`[data-f="${f}"]`);
let autofillToken = 0;
async function autofill(L) {
  if (!L?.isConnected) return;
  const agency = fld(L, "agency").value, number = fld(L, "number").value.trim(), day = fld(L, "service_date").value;
  if (!number || !day) { L._run = null; return; }
  const token = L._token = ++autofillToken;
  const runs = await ctx.trainRuns(agency, number, day).catch(() => []);
  if (token !== L._token || !L.isConnected) return;
  const run = runs[0];
  L._run = run ? { agency, run } : null;
  if (!run) return;
  const label = (s) => stationShown(agency, s.key, s.name);
  const set = (el, value) => { if (!el.value || el.value === el.dataset.auto) { el.value = value; el.dataset.auto = value; } };
  set(fld(L, "route"), run.route || "");
  const list = L.querySelector("datalist");
  if (list) list.innerHTML = run.stops.map((s) => `<option value="${esc(label(s))}"></option>`).join("");
  set(fld(L, "from_name"), label(run.stops[0]));
  set(fld(L, "to_name"), label(run.stops[run.stops.length - 1]));
  fillTimes(L);
}
function fillTimes(L) {
  if (!L._run) return;
  const hhmm = (s) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: s.tz || undefined }).format(new Date(s.at));
  for (const [name, time] of [["from_name", "depart"], ["to_name", "arrive"]]) {
    const typed = fold(fld(L, name).value.trim());
    const s = L._run.run.stops.find((x) => fold(stationShown(L._run.agency, x.key, x.name)) === typed || fold(x.name) === typed);
    const el = fld(L, time);
    if (s && (!el.value || el.value === el.dataset.auto)) { el.value = hhmm(s); el.dataset.auto = el.value; }
  }
}

// One train's fields. r: a trip's row, or what was typed in the form (with
// its times as "08:15" and its stations as shown).
function legFields(r, i, n) {
  const agencies = Object.entries(ctx.agencies).sort((x, y) => x[1].name.localeCompare(y[1].name));
  // The railroad open on the map, else the rider's latest trip's, else the first (Amtrak).
  const agency = r?.agency || ctx.defaultAgency() || trips?.[0]?.agency || Object.keys(ctx.agencies)[0];
  const local = (iso, key) => {
    if (!iso) return "";
    const f = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: ctx.stopTz(key) || ctx.agencies[agency]?.tz || undefined });
    return f.format(new Date(iso));
  };
  const nm = (f) => `${f}${i ? `_${i}` : ""}`;
  const field = (f, label, attrs, value, cls = "") => `<label class="acct-field${cls}"><span>${label}</span><input name="${nm(f)}" data-f="${f}" ${attrs} value="${esc(value)}"></label>`;
  const from = r?.from_label ?? stationShown(agency, r?.from_key, r?.from_name), to = r?.to_label ?? stationShown(agency, r?.to_key, r?.to_name);
  return `<fieldset class="trip-leg" data-leg="${i}">
    ${n > 1 ? `<legend class="trip-leg-head"><span>${esc(T("Train {n}", { n: i + 1 }))}</span>${i ? `<button type="button" class="acct-link" data-remove-leg="${i}">${T("Remove")}</button>` : ""}</legend>` : ""}
    <input type="hidden" data-f="id" value="${esc(r?.id || "")}">
    <label class="acct-field"><span>${T("Railroad")}</span><select name="${nm("agency")}" data-f="agency">${agencies.map(([id, a]) =>
      `<option value="${esc(id)}"${id === agency ? " selected" : ""}>${esc(a.name)}</option>`).join("")}</select></label>
    <div class="acct-row">
      ${field("number", T("Train"), 'inputmode="text" maxlength="20" placeholder="171"', r?.number || "")}
      ${field("service_date", T("Date"), 'type="date" required', r?.service_date || today())}
    </div>
    ${field("route", T("Line or train name"), 'maxlength="120"', r?.route || "")}
    <div class="acct-row">
      ${field("from_name", T("From"), `list="acct-stations-${i}" maxlength="120" autocomplete="off"`, from)}
      ${field("depart", T("Leaves"), 'type="time"', r?.depart ?? local(r?.depart_at, r?.from_key), " acct-time")}
    </div>
    <div class="acct-row">
      ${field("to_name", T("To"), `list="acct-stations-${i}" maxlength="120" autocomplete="off"`, to)}
      ${field("arrive", T("Arrives"), 'type="time"', r?.arrive ?? local(r?.arrive_at, r?.to_key), " acct-time")}
    </div>
    <datalist id="acct-stations-${i}"></datalist>
  </fieldset>`;
}
// What a train's fields hold now, to draw them again.
const legTyped = (L) => ({
  ...Object.fromEntries(["id", "agency", "number", "service_date", "route", "depart", "arrive"].map((f) => [f, fld(L, f).value])),
  from_label: fld(L, "from_name").value, to_label: fld(L, "to_name").value,
});
// The form drawn again with its trains as typed (one added or taken out),
// and its notes and status as they were.
function redrawLegs(legs) {
  const form = $('form[data-form="trip"]', sheet() || undefined);
  const notes = form?.notes?.value, status = form?.querySelector('[name="status"]:checked')?.value;
  formLegs = legs;
  if (formLegs[0]) Object.assign(formLegs[0], { notes, status });
  shown = null; // the fields' names shift: nothing typed is put back by name
  render();
}

// The form for a trip: its trains (one, then one more for each connection
// added), and the notes and status they share.
function tripForm(legs) {
  const first = legs[0] || {};
  const status = first.status || "planned";
  return `<form class="acct-form" data-form="trip">
    ${legs.map((r, i) => legFields(r, i, legs.length)).join(`<div class="trip-change" aria-hidden="true"><span>${T("Change trains")}</span></div>`)}
    <button type="button" class="trip-add-leg" data-add-leg>+ ${T("Add a connection")}</button>
    <label class="acct-field"><span>${T("Notes")}</span><textarea name="notes" rows="2" maxlength="2000" placeholder="${T("Car, seat, who you traveled with…")}">${esc(first.notes || "")}</textarea></label>
    <div class="segmented acct-status" role="radiogroup">${[["planned", T("Planned")], ["taken", T("Taken")], ["cancelled", T("Cancelled")]].map(([v, label]) =>
      `<label><input type="radio" name="status" value="${v}"${v === status ? " checked" : ""}><span>${label}</span></label>`).join("")}</div>
    <div class="acct-actions">
      ${editing ? `<button type="button" class="btn small acct-delete" data-delete-trip>${T("Delete trip")}</button>` : ""}
      <button class="btn primary" type="submit"${busy ? " disabled" : ""}>${editing ? T("Save") : T("Add trip")}</button>
    </div>
  </form>`;
}

// A train's railroad's stations, for its From and To fields (abroad, once
// its region's data is in).
async function fillStations(L) {
  const select = fld(L, "agency");
  if (!select) return;
  const agency = select.value;
  await ctx.needData(agency);
  if (!L.isConnected || fld(L, "agency").value !== agency) return;
  const list = L.querySelector("datalist");
  if (list && !L._run) list.innerHTML = stationChoices(agency).map((s) => `<option value="${esc(s.label)}"></option>`).join("");
}

// A railroad's stations as offered in the form: the name with its town
// ("Washington · Washington, MO", "Washington Union · Washington, DC"), since
// names repeat.
const stationChoices = (agency) => ctx.stationsOf(agency).map((s) => ({ ...s, label: s.place && s.place !== s.name ? `${s.name} · ${s.place}` : s.name }));
// A trip's stop as the form shows it again: as offered, when it's known.
const stationShown = (agency, key, name) => (key && stationChoices(agency).find((s) => s.key === key)?.label) || name || "";
// What was typed in From or To: a station as offered, or a name only one of
// the railroad's stations has; else just the text.
function stationTyped(agency, typed) {
  const text = String(typed || "").trim(), low = fold(text);
  if (!text) return { name: null, key: null };
  const all = stationChoices(agency);
  const hit = all.find((s) => fold(s.label) === low) || (() => {
    const named = all.filter((s) => fold(s.name) === low);
    return named.length === 1 ? named[0] : null;
  })();
  return hit ? { name: hit.name, key: hit.key } : { name: text, key: null };
}

// A time typed for a stop ("08:15") on the trip's day, in the stop's (or the
// railroad's) time zone, as an instant.
function instant(day, hhmm, tz) {
  if (!day || !hhmm) return null;
  const guess = Date.parse(`${day}T${hhmm}:00Z`);
  if (!tz) return new Date(`${day}T${hhmm}`).toISOString();
  // The zone's offset at that moment, by formatting the guess there.
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(guess).map((p) => [p.type, p.value]));
  const shown = Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`);
  return new Date(guess - (shown - guess)).toISOString();
}

let changing = false; // the new-password view opened from the account, not a reset

async function sendReset(email) {
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: here() });
  if (error) throw error;
  resetEmail = email;
  view = "code";
  notice = T("If there's an account for {email}, an email with a code is on its way.", { email });
}

// ---------- Events ----------

async function run(fn) {
  if (busy) return;
  busy = true;
  notice = "";
  render();
  try {
    await fn();
  } catch (e) {
    notice = e?.message || String(e);
  } finally {
    busy = false;
    render();
  }
}

function onClick(e) {
  const b = e.target.closest("button, [data-close]");
  // A tap anywhere but a station field closes its suggestions.
  if (!e.target.closest(".plan-field")) for (const box of sheet()?.querySelectorAll("[data-suggest]") || []) box.hidden = true;
  if (e.target === sheet() || b?.dataset.close != null) return closeSheet();
  if (!b) return;
  const d = b.dataset;
  if (d.go) { view = d.go; notice = ""; editing = d.go === "form" ? editing : null; return render(); }
  if (d.add != null) { editing = null; prefill = null; startPlan(); view = "plan"; notice = ""; return render(); }
  if (d.suggestPick) {
    const which = b.closest("[data-suggest]").dataset.suggest;
    plan[which] = { id: d.suggestPick, name: d.name, sub: d.sub };
    plan.typed[which] = "";
    searchPlan();
    if (!plan[which === "from" ? "to" : "from"]) $(`[data-plan="${which === "from" ? "to" : "from"}"]`, sheet())?.focus();
    return;
  }
  if (d.planSwap != null) {
    [plan.from, plan.to] = [plan.to, plan.from];
    [plan.typed.from, plan.typed.to] = [plan.typed.to, plan.typed.from];
    return searchPlan();
  }
  if (d.planDay) { plan.day = d.planDay; return searchPlan({ moveOn: false }); }
  if (d.pick) return pickTrain(plan.trains[Number(d.pick)]);
  if (d.manual != null) { prefill = null; editing = null; formLegs = null; view = "form"; notice = ""; return render(); }
  // A connection: one more train, from where the last one gets to, that day.
  if (d.addLeg != null) {
    const legs = legEls().map(legTyped), last = legs[legs.length - 1];
    legs.push({ agency: last.agency, service_date: last.service_date, from_label: last.to_label, to_label: "", depart: "", arrive: "" });
    redrawLegs(legs);
    return legEls().at(-1)?.querySelector('[data-f="number"]')?.focus();
  }
  if (d.removeLeg) return redrawLegs(legEls().map(legTyped).filter((_, i) => i !== Number(d.removeLeg)));
  if (d.provider) {
    return run(async () => {
      const { error } = await sb.auth.signInWithOAuth({ provider: d.provider, options: { redirectTo: here() } });
      if (error) throw error;
    });
  }
  if (d.changePassword != null) { view = "newpass"; changing = true; notice = ""; return render(); }
  if (d.resend != null) return run(() => sendReset(resetEmail));
  if (d.signout != null) return run(async () => { await sb.auth.signOut(); view = "signin"; });
  if (d.deleteTrip != null) {
    if (!editing || !confirm(T("Delete this trip?"))) return;
    return run(async () => {
      for (const r of editing) {
        const { error } = await sb.from("trips").delete().eq("id", r.id);
        if (error) throw error;
      }
      editing = null;
      await loadTrips();
      closeSheet();
      ctx.toast(T("Trip deleted."));
    });
  }
  if (d.deleteAccount != null) {
    if (!confirm(T("Delete your Trainsheet account, with all your trips? This can't be undone."))) return;
    return run(async () => {
      const { error } = await sb.rpc("delete_my_account");
      if (error) throw error;
      await sb.auth.signOut({ scope: "local" });
      view = "signin";
      closeSheet();
      ctx.toast(T("Your account has been deleted."));
    });
  }
}

function onChange(e) {
  const L = e.target.closest?.(".trip-leg"), f = e.target.dataset?.f;
  if (L && f === "agency") fillStations(L).then(() => autofill(L));
  if (L && f === "service_date") autofill(L);
  if (e.target.matches("[data-plan-date]") && e.target.value) { plan.day = e.target.value; searchPlan({ moveOn: false }); }
}
let typingTimer;
function onInput(e) {
  const which = e.target.dataset?.plan;
  if (which) {
    plan.typed[which] = e.target.value;
    plan[which] = null;
    plan.trains = null;
    return showSuggest(which, e.target.value);
  }
  const L = e.target.closest?.(".trip-leg"), f = e.target.dataset?.f;
  if (!L) return;
  if (f === "number") { clearTimeout(typingTimer); typingTimer = setTimeout(() => autofill(L), 350); }
  if (f === "from_name" || f === "to_name") fillTimes(L);
}
function onFocus(e) {
  const which = e.target.dataset?.plan;
  if (which && !e.target.value) showSuggest(which, "");
}

// This page's address without its query, where sign-in links come back to
// (allowed under Authentication › URL Configuration in Supabase).
const here = () => location.origin + location.pathname;

function onSubmit(e) {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  const kind = e.target.dataset.form;
  run(async () => {
    if (kind === "signin") {
      const { error } = await sb.auth.signInWithPassword({ email: f.email, password: f.password });
      if (error) throw error;
    } else if (kind === "signup") {
      const { data, error } = await sb.auth.signUp({ email: f.email, password: f.password, options: { emailRedirectTo: here() } });
      if (error) throw error;
      if (!data.session) { view = "signin"; notice = T("Check your email for a link to confirm your account."); }
    } else if (kind === "reset") {
      await sendReset(f.email);
    } else if (kind === "code") {
      const { error } = await sb.auth.verifyOtp({ email: resetEmail, token: f.token.replace(/\s/g, ""), type: "recovery" });
      if (error) throw new Error(T("That code didn't work. Check it, or send a new one."));
      // Signed in by the code: now the new password (authChanged keeps this view).
      view = "newpass";
      changing = false;
    } else if (kind === "newpass") {
      const { error } = await sb.auth.updateUser({ password: f.password });
      if (error) throw error;
      view = "account";
      changing = false;
      ctx.toast(T("Your password has been changed."));
      if (trips === null) loadTrips();
    } else if (kind === "trip") {
      const status = f.status || "planned", notes = f.notes.trim() || null;
      const legs = legEls().map((L) => {
        const v = (k) => fld(L, k).value;
        const agency = v("agency"), from = stationTyped(agency, v("from_name")), to = stationTyped(agency, v("to_name"));
        const tz = ctx.agencies[agency]?.tz, day = v("service_date");
        const row = {
          agency, number: v("number").trim() || null, route: v("route").trim() || null, service_date: day,
          from_name: from.name, from_key: from.key, to_name: to.name, to_key: to.key,
          depart_at: instant(day, v("depart"), ctx.stopTz(from.key) || tz),
          arrive_at: instant(day, v("arrive"), ctx.stopTz(to.key) || tz),
          status, notes,
        };
        // An arrival past midnight is on the next day.
        if (row.depart_at && row.arrive_at && row.arrive_at < row.depart_at) row.arrive_at = new Date(Date.parse(row.arrive_at) + 86400000).toISOString();
        return { id: v("id") || null, row };
      });
      // Each train leaves after the one before gets in: one left with the
      // date before's (a connection after midnight; the form copies the
      // date) is moved on a day.
      for (let i = 1; i < legs.length; i++) {
        const prev = legs[i - 1].row, row = legs[i].row;
        for (let k = 0; k < 3 && prev.arrive_at && row.depart_at && Date.parse(row.depart_at) < Date.parse(prev.arrive_at) - 2 * 3600000; k++) {
          for (const t of ["depart_at", "arrive_at"]) if (row[t]) row[t] = new Date(Date.parse(row[t]) + 86400000).toISOString();
          row.service_date = addDays(row.service_date, 1);
        }
      }
      // More than one train: one journey (kept when editing one). A trip on
      // one train sends no journey at all, so it saves on a database made
      // before connections.
      const journey = legs.length > 1 ? editing?.find((r) => r.journey)?.journey || crypto.randomUUID() : null;
      if (journey || editing?.some((r) => r.journey)) for (const l of legs) l.row.journey = journey;
      try {
        for (const { id, row } of legs) {
          const ride = id ? rideAfterEdit(editing?.find((r) => r.id === id), row) : undefined;
          if (ride !== undefined) row.ride = ride;
          const { error } = id ? await sb.from("trips").update(row).eq("id", id) : await sb.from("trips").insert(row);
          if (error) throw error;
        }
        for (const r of editing || []) {
          if (legs.some((l) => l.id === r.id)) continue;
          const { error } = await sb.from("trips").delete().eq("id", r.id);
          if (error) throw error;
        }
      } catch (err) {
        // A project made before connections has no journey column yet.
        if (/journey/i.test(err?.message || "")) throw new Error(T("Trips with connections need a one-time update to Trainsheet's database (supabase/schema.sql). Save the first train on its own for now."));
        throw err;
      }
      const was = editing;
      editing = null;
      prefill = null;
      plan = null;
      await loadTrips();
      closeSheet();
      ctx.toast(was ? T("Trip saved.") : isUpcoming(legs[legs.length - 1].row) ? T("Added to My trips.") : T("Added to your history."));
    }
  });
}

// ---------- What js/app.js calls ----------

const api = {
  get user() { return user; },
  // The sheet: signing in (or creating an account), or, signed in, the account.
  open(mode = "signin") {
    if (user && view !== "newpass") view = "account";
    if (!user && !["signin", "signup", "reset", "code"].includes(view)) view = "signin";
    if (!user && (mode === "signin" || mode === "signup")) view = mode;
    openSheet();
  },
  // Straight to Google (or another provider) from the panel's sign-in page.
  signInWith(provider) {
    if (!PROVIDERS[provider]) return api.open();
    return sb.auth.signInWithOAuth({ provider, options: { redirectTo: here() } }).then(({ error }) => { if (error) ctx.toast(error.message); });
  },
  trackedChanged,
  logRide,
  today,
  // For the panel's pages (js/app.js): null until the trips are in.
  trips: () => trips,
  isUpcoming,
  upcoming: () => (trips ? trips.filter(isUpcoming).sort(byWhen) : null),
  taken: () => (trips ? trips.filter((r) => r.status === "taken") : null),
  // A trip of this train that day already (planned or taken).
  has: (agency, number, day) => Boolean(number && trips?.some((r) => r.agency === agency && String(r.number) === String(number) && r.service_date === day && r.status !== "cancelled")),
  // A train found in Browse, from one station to another: added at once.
  async add(r) {
    if (!user) return api.open();
    const row = { notes: null, ...r, status: r.status || (r.service_date < today() ? "taken" : "planned") };
    const { error } = await sb.from("trips").insert(row);
    if (error) { ctx.toast(T("Couldn't add the trip: {why}", { why: error.message })); return false; }
    await loadTrips();
    ctx.toast(isUpcoming(row) ? T("Added to My trips.") : T("Added to your history."));
    return true;
  },
  // A train found in Browse without the rider's stops: the form, filled in.
  addFrom(r) {
    if (!user) return api.open();
    editing = null;
    formLegs = null;
    plan = null;
    prefill = r;
    view = "form";
    notice = "";
    openSheet();
  },
  // A past trip's lateness, looked up (js/lateness.js): kept with it, unless
  // the trip has changed meanwhile. True once it's kept.
  async saveLookup(r, ride) {
    const { data, error } = await sb.from("trips").update({ ride }).eq("id", r.id).eq("updated_at", r.updated_at).select("*");
    if (error) throw error;
    const i = data.length ? (trips || []).findIndex((x) => x.id === r.id) : -1;
    if (i >= 0) trips[i] = data[0];
    return i >= 0;
  },
  // Taken: the trip, every train of it.
  async markTaken(id) {
    const r = trips?.find((x) => x.id === id);
    for (const leg of r ? legsOf(r) : [{ id }]) {
      const { error } = await sb.from("trips").update({ status: "taken" }).eq("id", leg.id);
      if (error) return ctx.toast(error.message);
    }
    ctx.toast(T("Added to your history."));
    return loadTrips();
  },
  // The form for a trip, with every train of it.
  editTrip(id) {
    const r = trips?.find((x) => x.id === id);
    if (!r) return api.open();
    editing = legsOf(r);
    formLegs = null;
    plan = null;
    view = "form";
    notice = "";
    openSheet();
  },
  addTrip() {
    if (!user) return api.open();
    editing = null;
    formLegs = null;
    prefill = null;
    startPlan();
    view = "plan";
    notice = "";
    openSheet();
  },
};
