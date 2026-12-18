// Each railroad's logo, small, before its name at the top of a train's page
// and a line's page. Only compact logos are here, ones that still read at
// 14px tall and are at most about five times as wide as they are tall: a long
// wordmark would only repeat the name printed beside it. Each sits on a small
// white tile, so it keeps its own colors in the dark theme too. A railroad
// with none shows a square of its color, as the railroad lists do.
//
// The files in img/logos/ are the ones the car drawings use (emblems.js);
// those in img/marks/ were fetched from each operator's Wikidata logo on
// Wikimedia Commons, with their sources and licenses in img/marks/SOURCES.md.

const L = (f) => `img/logos/${f}.svg`, M = (f) => `img/marks/${f}`;

// id -> [file, width / height]
const MARKS = {
  amtrak: [L("amtrak-mark"), 2.36], via: [L("via"), 2.25], brightline: [L("brightline"), 4.07],
  mbta: [L("mbta"), 1], lirr: [L("mta"), 0.91], mnr: [L("mta"), 0.91], njt: [L("njt"), 4.44],
  exo: [L("exo"), 3.03], go: [L("go"), 2.09], ctrail: [L("ctrail"), 4.91], marc: [L("marc"), 3.85],
  septa: [L("septa"), 1], metra: [L("metra"), 3.68], southshore: [L("southshore"), 3.65],
  rtd: [L("rtd"), 2.2], sunrail: [L("sunrail"), 1.16], caltrain: [L("caltrain"), 1.77],
  ace: [L("ace"), 3.91], smart: [L("smart"), 3.31], atrain: [L("atrain"), 3.08],
  tre: [L("tre-nolabel"), 1.68], silverline: [L("dart"), 0.95], texrail: [L("tm-texrail"), 3.13],
  upx: [L("upx"), 3.2], ontarionorthland: [L("polarbear"), 1], alaska: [L("alaska"), 1],
  capmetro: [L("capmetro"), 4.14], trirail: [L("trirail"), 4.4],
  // Fetched (img/marks/SOURCES.md).
  vre: [M("vre.svg"), 1.0], frontrunner: [M("frontrunner.svg"), 3.69], metrolink: [M("metrolink.svg"), 1.0],
  sounder: [M("sounder.svg"), 1.42], coaster: [M("nctd.svg"), 2.14], sprinter: [M("nctd.svg"), 2.14],
  star: [M("star.svg"), 3.33], alatlas: [M("oncf.png"), 2.52], alboraq: [M("oncf.png"), 2.52],
  arl: [M("arl.svg"), 0.78], atmetro: [M("atmetro.svg"), 1.0], cr: [M("china-railway.svg"), 0.87],
  cremu: [M("china-railway.svg"), 0.87], crhsr: [M("china-railway.svg"), 0.87],
  crsuburban: [M("china-railway.svg"), 0.87], efe: [M("efe.svg"), 2.31],
  georgianrailway: [M("georgianrailway.svg"), 2.09], insurgente: [M("insurgente.svg"), 1.0],
  israelrail: [M("israelrail.svg"), 1.87], kci: [M("kci.svg"), 2.74], ktmb: [M("ktm.svg"), 3.46],
  ktmkomuter: [M("ktm.svg"), 3.46], metrotrains: [M("metrotrains.svg"), 1.0],
  nswtrainlink: [M("nswtrainlink.svg"), 1.0], srtred: [M("srtred.svg"), 0.77],
  suburbano: [M("suburbano.svg"), 1.0], sydneytrains: [M("sydneytrains.svg"), 1.0],
  tcdd: [M("tcdd.png"), 0.91], tehuia: [M("tehuia.png"), 2.5], tnr: [M("oncf.png"), 2.52],
  translinkseq: [M("translinkseq.svg"), 1.72], vline: [M("vline.svg"), 1.0], wes: [M("wes.svg"), 1.0],
  westcoastexpress: [M("westcoastexpress.svg"), 1.0], c2c: [M("c2c.svg"), 2.17],
  elizabeth: [M("elizabeth.svg"), 1.23], grandcentral: [M("grandcentral.svg"), 3.71],
  gwr: [M("gwr.svg"), 1.81], irishrail: [M("irishrail.svg"), 1.5], lner: [M("lner.svg"), 2.11],
  lumo: [M("lumo.png"), 2.94], lumowest: [M("lumo.png"), 2.94], merseyrail: [M("merseyrail.svg"), 1.0],
  overground: [M("overground.svg"), 1.23], scotrail: [M("scotrail.png"), 2.91],
  southern: [M("southern.png"), 2.25], swr: [M("swr.png"), 1.0], tfw: [M("tfw.svg"), 1.02],
  thameslink: [M("thameslink.svg"), 1.34], wmt: [M("wmt.svg"), 1.04], arriva: [M("arriva.svg"), 3.28],
  bdz: [M("bdz.svg"), 3.88], bls: [M("bls.svg"), 3.31], czarriva: [M("arriva.svg"), 3.28],
  czcd: [M("czcd.svg"), 1.5], czgwtrain: [M("czgwtrain.svg"), 4.42], czleo: [M("leo.svg"), 2.54],
  czregiojet: [M("regiojet.svg"), 3.73], dbfv: [M("db.svg"), 1.4], dbregio: [M("db.svg"), 1.4],
  dbregio2: [M("db.svg"), 1.4], eav: [M("eav.svg"), 2.31], frecce: [M("trenitalia.svg"), 3.0],
  hellenictrain: [M("hellenictrain.svg"), 1.0], hzpp: [M("hzpp.png"), 3.91], ic: [M("ic.svg"), 2.48],
  italo: [M("italo.svg"), 3.83], leo: [M("leo.svg"), 2.54], leoexpresssk: [M("leo.svg"), 2.54],
  lka: [M("lka.svg"), 1.65], malopolskie: [M("malopolskie.png"), 2.33], mav: [M("mav.svg"), 1.0],
  mazowieckie: [M("mazowieckie.svg"), 2.66], mgb: [M("mgb.svg"), 2.32], mob: [M("mob.svg"), 2.09],
  montafonerbahn: [M("montafonerbahn.svg"), 1.75], obb: [M("obb.svg"), 2.76],
  polregio: [M("polregio.svg"), 1.11], regiojet: [M("regiojet.svg"), 3.73],
  regiojetsk: [M("regiojet.svg"), 3.73], regionalps: [M("regionalps.svg"), 3.28], rhb: [M("rhb.svg"), 4.34],
  sbahn: [M("sbahn.svg"), 1.0], sbb: [M("sbb.svg"), 1.57], sbbregio: [M("sbb.svg"), 1.57],
  skm: [M("skm.svg"), 2.34], skmt: [M("skmt.svg"), 2.23], slaskie: [M("slaskie.svg"), 3.74],
  sob: [M("sob.svg"), 2.37], srbijavoz: [M("srbijavoz.svg"), 4.73], thurbo: [M("thurbo.svg"), 3.75],
  tpf: [M("tpf.svg"), 1.6], transferoviar: [M("transferoviar.png"), 1.17],
  trenitaliaic: [M("trenitalia.svg"), 3.0], trenitaliareg: [M("trenitalia.svg"), 3.0],
  trenord: [M("trenord.svg"), 1.22], trentino: [M("trentino.svg"), 2.93], uz: [M("uz.svg"), 2.68],
  vivi: [M("vivi.png"), 3.03], wielkopolskie: [M("wielkopolskie.svg"), 4.85], zb: [M("zb.svg"), 1.0],
  zssk: [M("zssk.svg"), 1.89], cercanias: [M("cercanias.svg"), 1.0], cfl: [M("cfl.svg"), 3.84],
  cplc: [M("cp.svg"), 1.84], cplisboa: [M("cp.svg"), 1.84], cpporto: [M("cp.svg"), 1.84],
  cpreg: [M("cp.svg"), 1.84], dsb: [M("dsb.svg"), 1.12], elron: [M("elron.png"), 4.78],
  fertagus: [M("fertagus.svg"), 1.01], fgc: [M("fgc.svg"), 1.0], flytoget: [M("flytoget.svg"), 2.25],
  goaheadnorge: [M("goaheadnorge.svg"), 3.5], hsl: [M("vr.svg"), 2.41], lokaltog: [M("lokaltog.svg"), 2.32],
  malartag: [M("malartag.svg"), 4.75], mtrx: [M("vr.svg"), 2.41], nordjyske: [M("nordjyske.svg"), 1.4],
  ns: [M("ns.svg"), 2.56], ouigo: [M("ouigo.svg"), 1.0], renfe: [M("renfe.svg"), 2.62],
  sj: [M("sj.svg"), 1.5], sjnord: [M("sj.svg"), 1.5], slpendel: [M("slpendel.svg"), 1.0],
  snalltaget: [M("snalltaget.png"), 3.81], sncb: [M("sncb.svg"), 1.53], stog: [M("stog.svg"), 1.11],
  ter: [M("ter.svg"), 2.06], tgv: [M("tgv.svg"), 2.21], tib: [M("tib.svg"), 1.82],
  transilien: [M("transilien.svg"), 1.0], vasttag: [M("vasttag.svg"), 1.35], vorestog: [M("dsb.svg"), 1.12],
  vr: [M("vr.svg"), 2.41], vy: [M("vy.svg"), 1.98],
};

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

// The logo's tile, or a square of the railroad's color.
export function railroadMark(id, color) {
  const m = MARKS[id];
  if (!m) return `<span class="rr-mark none" style="--c:${esc(color || "currentColor")}" aria-hidden="true"></span>`;
  const [file, aspect] = m;
  // 14px tall, no wider than the tile's 64px inside (72px with its padding).
  const w = Math.min(64, 14 * aspect), h = w / aspect;
  return `<span class="rr-mark" aria-hidden="true"><img src="${esc(file)}?v=dev" alt="" width="${+w.toFixed(1)}" height="${+h.toFixed(1)}" decoding="async"></span>`;
}
