// What the site's parsers (js/sources.js) expect of a browser, for running
// them in the relay (recorder.js): a page to set the language of, and fetch
// taking the site's own files by relative address.
const SITE = "https://0kweather.github.io/trainsheet/";
globalThis.window ??= {};
globalThis.document ??= { documentElement: {} };

// A feed's XML, as far as a parser here reads it (Irish Rail's): elements by
// name, and their text.
globalThis.DOMParser ??= class {
  parseFromString(text) { return element(text); }
};
const unescape = (s) => s.replace(/&(lt|gt|quot|apos|amp|#\d+);/g, (_, e) => (e[0] === "#" ? String.fromCodePoint(+e.slice(1)) : { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" }[e]));
const element = (inner) => ({
  textContent: unescape(inner.replace(/<[^>]*>/g, "")),
  getElementsByTagName: (name) => [...inner.matchAll(new RegExp(`<${name}(?:\\s[^>]*[^/])?>([\\s\\S]*?)</${name}>`, "g"))].map((m) => element(m[1])),
});

// Each source's way to the relay's own /feed/ addresses, by its id: its
// requests come as https://relay.trainsheet.invalid/<source>/feed/<source>.
export const relays = new Map();
const RELAY = "https://relay.trainsheet.invalid/";
const PATIENCE_MS = 20 * 1000;
const realFetch = globalThis.fetch.bind(globalThis);
// An answer, body and all, or an error once it has taken too long. The timer
// is stopped as soon as the answer is in: a Store is billed for as long as it
// has one pending, and AbortSignal.timeout's, which can't be stopped, had
// every read billed for 20 seconds or more, half as much again as the free
// plan allows in a day.
async function patientFetch(input, init) {
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(new DOMException("took too long", "TimeoutError")), PATIENCE_MS);
  try {
    const res = await realFetch(input, { ...init, signal: late.signal });
    const body = [101, 204, 205, 304].includes(res.status) ? null : await res.arrayBuffer();
    const headers = new Headers(res.headers);
    headers.delete("Content-Encoding"); // read already, so unpacked
    headers.delete("Content-Length");
    return new Response(body, { status: res.status, statusText: res.statusText, headers });
  } finally { clearTimeout(timer); }
}
globalThis.fetch = (input, init) => {
  if (typeof input === "string") {
    // The site's files, kept at the edge for an hour ("?v=dev" is unstamped).
    if (input.startsWith("data/")) return realFetch(SITE + input.replace(/\?v=.*$/, ""), { cf: { cacheTtl: 3600, cacheEverything: true } });
    if (input.startsWith(RELAY)) {
      const [, id, path] = /^([^/]+)\/(.*)$/.exec(input.slice(RELAY.length));
      return relays.get(id)(new Request(RELAY + path));
    }
  }
  return init?.signal || init?.headers?.Upgrade ? realFetch(input, init) : patientFetch(input, init);
};
