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
  amtrak: ["amtrak-mark", 2.96], mbta: ["mbta", 1.0], lirr: ["mta", 1.0], mnr: ["mta", 1.0],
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

// The whole logo, with the railroad's name in it, for the banner at the top
// of a railroad's own page (railroadLogo): the logo a train's page shows
// with its name text kept, or, for a railroad that shows none there because
// its logo is only its name, that wordmark (img/marks/<name>-full.png, 96px
// tall, and its width over its height).
const FULL = {
  via: ["via", 2.25], brightline: ["brightline", 4.43], exo: ["exo", 3.04], go: ["go", 2.09], marc: ["marc", 3.84],
  metra: ["metra", 3.67], southshore: ["southshore", 3.66], rtd: ["rtd", 2.2], caltrain: ["caltrain", 1.78],
  atrain: ["atrain", 3.28], tre: ["tre", 1.68], silverline: ["silverline", 3.38], texrail: ["texrail", 3.12],
  upx: ["upx", 3.18], capmetro: ["capmetro", 4.6], efe: ["efe", 2.31], kci: ["kci", 2.76], ktmb: ["ktm", 3.46],
  ktmkomuter: ["ktm", 3.46], tehuia: ["tehuia", 2.5], c2c: ["c2c", 2.18], lner: ["lner", 2.11], lumo: ["lumo", 2.94],
  lumowest: ["lumo", 2.94], scotrail: ["scotrail", 2.91], southern: ["southern", 2.28],
  czgwtrain: ["czgwtrain", 4.64], eav: ["eav", 2.41], mob: ["mob", 2.17], obb: ["obb", 2.88],
  regionalps: ["regionalps", 3.42], thurbo: ["thurbo", 3.92], tpf: ["tpf", 1.64], vivi: ["vivi", 3.17],
  cfl: ["cfl", 3.84], cplc: ["cp", 1.94], cplisboa: ["cp", 1.94], cpporto: ["cp", 1.94], cpreg: ["cp", 1.94],
  dsb: ["dsb", 1.11], vorestog: ["dsb", 1.11], elron: ["elron", 4.77], goaheadnorge: ["goaheadnorge", 3.53],
  vr: ["vr", 2.4], mtrx: ["vr", 2.4], hsl: ["vr", 2.4], lokaltog: ["lokaltog", 2.32], ouigo: ["ouigo", 1.0],
  renfe: ["renfe", 2.6], snalltaget: ["snalltaget", 4.17], ter: ["ter", 2.07], tgv: ["tgv", 2.21], vy: ["vy", 1.98],
  amtrak: ["amtrak", 9.38], njt: ["njt", 4.54], ctrail: ["ctrail", 4.94], ace: ["ace", 3.9],
  trirail: ["trirail", 4.58], septa: ["septa", 0.98], metrolink: ["metrolink", 8.41], coaster: ["coaster", 8.82],
  sprinter: ["sprinter", 9.09], ontarionorthland: ["ontarionorthland", 10.71], sounder: ["sounder", 6.52],
  frontrunner: ["frontrunner", 14.14], arriva: ["arriva", 3.43], czarriva: ["arriva", 3.43], bls: ["bls", 3.46],
  leo: ["leo", 2.65], czleo: ["leo", 2.65], leoexpresssk: ["leo", 2.65], regiojet: ["regiojet", 3.89],
  czregiojet: ["regiojet", 3.89], regiojetsk: ["regiojet", 3.89], trenitaliaic: ["trenitalia", 3.14],
  trenitaliareg: ["trenitalia", 3.14], frecce: ["trenitalia", 3.14], hzpp: ["hzpp", 4.0], italo: ["italo", 3.98],
  lka: ["lka", 1.7], mazowieckie: ["mazowieckie", 2.77], polregio: ["polregio", 1.1], skmt: ["skmt", 2.31],
  srbijavoz: ["srbijavoz", 4.97], trentino: ["trentino", 3.06], wielkopolskie: ["wielkopolskie", 5.12],
  zssk: ["zssk", 1.96], malartag: ["malartag", 4.76], nordjyske: ["nordjyske", 1.4], sj: ["sj", 1.5],
  sjnord: ["sj", 1.5], skm: ["skm", 2.47], malopolskie: ["malopolskie", 2.33], tcdd: ["tcdd", 0.91],
  star: ["star", 3.69],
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

// The logo for the banner at the top of a railroad's own page, in the ink
// that reads on the railroad's color (white, or near-black on a light one):
// its full logo, else its silhouette, else nothing. named: whether the logo
// spells the railroad's name, so the page needn't say it again beside it.
// size: the tallest it may be (the banner's 58px; a train page's header
// draws it smaller, at 30), the rest scaled to match.
export function railroadLogo(id, color, size = 58) {
  const hex = /^#[0-9a-f]{6}$/i.test(color) ? color : "#6b7079";
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const ink = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.62 ? "#1b1d21" : "#fff";
  const full = FULL[id], m = full ? [`${full[0]}-full`, full[1]] : MARKS[id];
  if (!m) return { html: "", named: false, ink };
  // About the same area of ink whatever the logo's shape: a wordmark long
  // and low, a roundel taller.
  const h = Math.round(Math.min(58, Math.max(24, 58 / m[1] ** 0.42)) * size / 58);
  const url = `url(img/marks/${esc(m[0])}.png?v=dev)`;
  return {
    html: `<span class="rr-logo" style="height:${h}px;width:${Math.round(h * m[1])}px;-webkit-mask-image:${url};mask-image:${url}" aria-hidden="true"></span>`,
    named: Boolean(full), ink,
  };
}
