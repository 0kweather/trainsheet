// The live feeds whose trains' delays the relay records (relay/recorder.js):
// source id (js/sources.js) -> the railroads it carries, and
//   every: minutes between reads (5 for North America's, 10 abroad)
//   tt: its trains' numbers and stops are checked against the railroad's
//       timetable (feeds whose stops carry no timetabled time)
//   asShown: a stop's time and timetabled time are the same of its arrival
//       or departure already
//   uniform: its live delay is the train's, better than its stop times
// scripts/test-recorder.mjs checks this list against js/sources.js. Left out:
//   - amtraker, recorded stop by stop on its own (worker.js, Delays by stop)
//   - uta: read through Transitland, whose monthly quota viewers already use
//   - ktmb and israelrail, whose feeds say where a train is but not how late
//   - rtd (predicted times with no lateness, and no train numbers to find the
//     timetabled ones by) and trirail (no stop times, no timetable)
//   - railroads placed from their timetables, which have no delays to record
//     (Germany's and Belgium's are known only for a train someone opens)
export const RECORDED = {
  mbta: { rr: ["mbta"], tt: true },
  lirr: { rr: ["lirr"], tt: true },
  mnr: { rr: ["mnr"], tt: true },
  njt: { rr: ["njt"], tt: true, uniform: true },
  septa: { rr: ["septa"], tt: true },
  metra: { rr: ["metra"], tt: true },
  marc: { rr: ["marc"], tt: true },
  vre: { rr: ["vre"], tt: true },
  go: { rr: ["go"] },
  exo: { rr: ["exo"], tt: true },
  sounder: { rr: ["sounder"], tt: true },
  metrolink: { rr: ["metrolink"], tt: true },
  // 511's three share one key's 60 requests an hour, two a read.
  caltrain: { rr: ["caltrain"], tt: true, every: 15 },
  ace: { rr: ["ace"], tt: true, every: 15 },
  smart: { rr: ["smart"], tt: true, every: 15 },
  coaster: { rr: ["coaster"], tt: true },
  sprinter: { rr: ["sprinter"], tt: true },
  atrain: { rr: ["atrain"], tt: true },
  capmetro: { rr: ["capmetro"], tt: true },
  southshore: { rr: ["southshore"], tt: true },
  sunrail: { rr: ["sunrail"], tt: true },
  ctrail: { rr: ["ctrail"] },
  trimet: { rr: ["wes"], tt: true },
  translinkbc: { rr: ["westcoastexpress"], tt: true, every: 15 }, // its key allows 1,000 requests a day
  adelaidemetro: { rr: ["adelaidemetro"], every: 10 },
  aucklandtransport: { rr: ["atmetro", "tehuia"], every: 10 },
  bdz: { rr: ["bdz"], every: 10 },
  czechia: { rr: ["czcd", "czregiojet", "czleo", "czarriva", "czgwtrain"], every: 10 },
  digitraffic: { rr: ["vr", "hsl"], every: 10 },
  elron: { rr: ["elron"], every: 10 },
  fgc: { rr: ["fgc"], every: 10 },
  hellenictrain: { rr: ["hellenictrain"], every: 10 },
  irishrail: { rr: ["irishrail"], every: 10 },
  metlink: { rr: ["metlink"], every: 10 },
  metrotrains: { rr: ["metrotrains"], every: 10 },
  vline: { rr: ["vline"], every: 10 },
  nl: { rr: ["ns", "nlregio", "nlintl"], every: 10 },
  renfe: { rr: ["renfe"], every: 10 },
  cercanias: { rr: ["cercanias"], every: 10 },
  sncf: { rr: ["tgv", "ouigo", "intercites", "frintl", "ter"], every: 10 },
  idfm: { rr: ["transilien"], every: 10 },
  sweden: { rr: ["sj", "snalltaget", "tagab", "mtrx", "arlandaexpress", "slpendel", "malartag", "ostgotapendeln", "tib", "norrtag", "varmlandstag", "xtaget", "pagatag", "oresundstag", "vasttag", "krosatag"], every: 10 },
  switzerland: { rr: ["sbb", "sbbregio", "bls", "sob", "thurbo", "regionalps", "tpf", "chstdother", "rhb", "mgb", "zb", "mob", "chnarrowother", "chintl"], every: 10 },
  tfnsw: { rr: ["sydneytrains", "nswtrainlink"], every: 10 },
  translinkseq: { rr: ["translinkseq"], every: 10 },
  trenesba: { rr: ["trenesba"], asShown: true, every: 10 },
  vivi: { rr: ["vivi"], every: 10 },
  vy: { rr: ["vy"], every: 10 },
  goaheadnorge: { rr: ["goaheadnorge"], every: 10 },
  flytoget: { rr: ["flytoget"], every: 10 },
  sjnord: { rr: ["sjnord"], every: 10 },
  zsr: { rr: ["zssk", "regiojetsk", "leoexpresssk"], every: 10 },
};
// Which source's record a railroad is in.
export const SOURCE_OF = Object.fromEntries(Object.entries(RECORDED).flatMap(([id, r]) => r.rr.map((a) => [a, id])));
