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
globalThis.fetch = (input, init) => {
  if (typeof input === "string") {
    // The site's files, kept at the edge for an hour ("?v=dev" is unstamped).
    if (input.startsWith("data/")) return realFetch(SITE + input.replace(/\?v=.*$/, ""), { cf: { cacheTtl: 3600, cacheEverything: true } });
    if (input.startsWith(RELAY)) {
      const [, id, path] = /^([^/]+)\/(.*)$/.exec(input.slice(RELAY.length));
      return relays.get(id)(new Request(RELAY + path));
    }
  }
  return realFetch(input, init?.signal || init?.headers?.Upgrade ? init : { ...init, signal: AbortSignal.timeout(PATIENCE_MS) });
};
