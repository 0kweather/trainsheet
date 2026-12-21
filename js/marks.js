// Each railroad's logo, small, before its name at the top of a train's page
// and a line's page: a one-color silhouette in the color of the name beside
// it, as tall as its capital letters. Text on a logo that only repeats the
// name beside it is cut away, leaving the symbol; a logo that is only the
// name (a wordmark, or initials the name already spells) is left out, and
// the railroad shows a square of its color instead.
//
// The silhouettes (img/marks/<name>.png, 48px tall) are masks: the logo's ink
// is opaque, its white and any lighter figure inside a colored shape (a white
// "T" on a disc) are holes. They were made from the logos in img/logos/ (the
// car drawings', emblems.js) and from Wikimedia Commons (img/marks/SOURCES.md).

// id -> [img/marks/<name>.png, width / height]
const MARKS = {
  dbfv: ["db", 1.43], dbregio: ["db", 1.43], dbregio2: ["db", 1.43],
  amtrak: ["amtrak-mark", 2.96], mbta: ["mbta", 1.0], lirr: ["mta", 0.92], mnr: ["mta", 0.92],
  njt: ["njt", 1.83], ctrail: ["ctrail", 1.06], septa: ["septa", 1.38], sunrail: ["sunrail", 1.15],
  ace: ["ace", 2.08], ontarionorthland: ["polarbear", 1.0], alaska: ["alaska", 1.0],
  trirail: ["trirail", 1.08], vre: ["vre", 0.96], frontrunner: ["frontrunner", 1.48],
  metrolink: ["metrolink", 1.0], sounder: ["sounder", 1.42], coaster: ["nctd", 2.15], sprinter: ["nctd", 2.15],
  star: ["star", 1.54], alatlas: ["oncf", 2.44], alboraq: ["oncf", 2.44], arl: ["arl", 0.77],
  atmetro: ["atmetro", 1.0], cr: ["china-railway", 0.88], cremu: ["china-railway", 0.88],
  crhsr: ["china-railway", 0.88], crsuburban: ["china-railway", 0.88],
  georgianrailway: ["georgianrailway", 2.19], insurgente: ["insurgente", 1.0],
  israelrail: ["israelrail", 1.88], metrotrains: ["metrotrains", 1.0], nswtrainlink: ["nswtrainlink", 1.0],
  srtred: ["srtred", 0.77], suburbano: ["suburbano", 1.0], sydneytrains: ["sydneytrains", 1.0],
  tcdd: ["tcdd", 1.54], tnr: ["oncf", 2.44], translinkseq: ["translinkseq", 1.73], vline: ["vline", 1.0],
  wes: ["wes", 1.0], westcoastexpress: ["westcoastexpress", 1.0], elizabeth: ["elizabeth", 1.23],
  grandcentral: ["grandcentral", 3.75], gwr: ["gwr", 1.81], irishrail: ["irishrail", 1.5],
  merseyrail: ["merseyrail", 1.0], overground: ["overground", 1.23], swr: ["swr", 1.0], tfw: ["tfw", 1.02],
  thameslink: ["thameslink", 1.33], wmt: ["wmt", 1.04], arriva: ["arriva", 0.9], bdz: ["bdz", 4.04],
  bls: ["bls", 1.67], czarriva: ["arriva", 0.9], czcd: ["czcd", 1.54], czleo: ["leo", 0.6],
  czregiojet: ["regiojet", 0.73], frecce: ["trenitalia", 1.88], hellenictrain: ["hellenictrain", 1.0],
  hzpp: ["hzpp", 1.52], ic: ["ic", 2.58], italo: ["italo", 2.73], leo: ["leo", 0.6],
  leoexpresssk: ["leo", 0.6], lka: ["lka", 1.42], malopolskie: ["malopolskie", 3.58], mav: ["mav", 1.0],
  mazowieckie: ["mazowieckie", 1.0], montafonerbahn: ["montafonerbahn", 1.81], polregio: ["polregio", 1.46],
  regiojet: ["regiojet", 0.73], regiojetsk: ["regiojet", 0.73], sbahn: ["sbahn", 1.0], sbb: ["sbb", 1.6],
  sbbregio: ["sbb", 1.6], skm: ["skm", 4.29], skmt: ["skmt", 0.73], slaskie: ["slaskie", 3.92],
  sob: ["sob", 2.46], srbijavoz: ["srbijavoz", 2.52], transferoviar: ["transferoviar", 1.17],
  trenitaliaic: ["trenitalia", 1.88], trenitaliareg: ["trenitalia", 1.88], trenord: ["trenord", 1.44],
  trentino: ["trentino", 2.48], uz: ["uz", 2.79], wielkopolskie: ["wielkopolskie", 1.96], zb: ["zb", 1.0],
  zssk: ["zssk", 1.52], cercanias: ["cercanias", 1.0], fertagus: ["fertagus", 0.98], fgc: ["fgc", 1.0],
  flytoget: ["flytoget", 2.44], malartag: ["malartag", 1.69], nordjyske: ["nordjyske", 2.38], ns: ["ns", 2.56],
  sj: ["sj", 2.73], sjnord: ["sj", 2.73], slpendel: ["slpendel", 1.0], sncb: ["sncb", 1.54],
  stog: ["stog", 1.1], tib: ["tib", 1.88], transilien: ["transilien", 1.0], vasttag: ["vasttag", 1.38],
};

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

// The whole logo, text included, for the tile on a railroad's own page
// (railroadTile), where a railroad shows none on a train's page because its
// logo is only its name (img/marks/<name>-tile.png, 96px tall).
const TILES = {
  via: "via", brightline: "brightline", exo: "exo", go: "go", marc: "marc", metra: "metra", southshore: "southshore",
  rtd: "rtd", caltrain: "caltrain", atrain: "atrain", tre: "tre", silverline: "silverline", texrail: "texrail",
  upx: "upx", capmetro: "capmetro", efe: "efe", kci: "kci", ktmb: "ktm", ktmkomuter: "ktm", tehuia: "tehuia",
  c2c: "c2c", lner: "lner", lumo: "lumo", lumowest: "lumo", scotrail: "scotrail", southern: "southern",
  czgwtrain: "czgwtrain", eav: "eav", mob: "mob", obb: "obb", regionalps: "regionalps", thurbo: "thurbo", tpf: "tpf",
  vivi: "vivi", cfl: "cfl", cplc: "cp", cplisboa: "cp", cpporto: "cp", cpreg: "cp", dsb: "dsb", vorestog: "dsb",
  elron: "elron", goaheadnorge: "goaheadnorge", vr: "vr", mtrx: "vr", hsl: "vr", lokaltog: "lokaltog",
  ouigo: "ouigo", renfe: "renfe", snalltaget: "snalltaget", ter: "ter", tgv: "tgv", vy: "vy",
};

export const hasMark = (id) => Boolean(MARKS[id]);

// The logo, tinted with the text's color (or the color given), or a square
// of it.
export function railroadMark(id, color = "") {
  const m = MARKS[id], tint = color ? `color:${esc(color)};` : "";
  if (!m) return `<span class="rr-mark none" style="${tint}" aria-hidden="true"></span>`;
  const url = `url(img/marks/${esc(m[0])}.png?v=dev)`;
  return `<span class="rr-mark" style="${tint}aspect-ratio:${m[1]};-webkit-mask-image:${url};mask-image:${url}" aria-hidden="true"></span>`;
}

// At the top of a railroad's own page: the logo on a rounded tile of the
// railroad's color, like an app icon; white, or near-black on a light color.
// A railroad whose logo is only its name shows that whole logo here (TILES).
// A railroad without one shows its short name on the tile instead, when
// it's one short word (its logo is usually that name: VIA, GO, DSB), else
// a train.
export function railroadTile(id, color, short = "") {
  const file = TILES[id] ? `${TILES[id]}-tile` : MARKS[id]?.[0], hex = /^#[0-9a-f]{6}$/i.test(color) ? color : "#6b7079";
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const ink = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.62 ? "#1b1d21" : "#fff";
  const url = file && `url(img/marks/${esc(file)}.png?v=dev)`;
  const inner = file
    ? `<span class="rr-mark" style="-webkit-mask-image:${url};mask-image:${url}"></span>`
    : /^\S{1,5}$/u.test(short) ? `<span class="rr-tile-name" style="font-size:${short.length <= 3 ? 17 : short.length === 4 ? 14 : 12}px">${esc(short)}</span>`
    : '<svg viewBox="0 0 24 24" width="30" height="30"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><rect x="6" y="3.5" width="12" height="13" rx="3"/><path d="M6 10.5h12M9.5 13.5h.01M14.5 13.5h.01M9 16.5l-2 4M15 16.5l2 4"/></g></svg>';
  return `<span class="rr-tile" style="background:${hex};color:${ink}" aria-hidden="true">${inner}</span>`;
}
