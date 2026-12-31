// Dynasty market values for players and rookie picks, from FantasyCalc
// (https://fantasycalc.com), which works them out from real trades in real
// leagues. Asked for with this league's own size and scoring. Saved in
// data/archive/<league>/extra/market.json as { "YYYY-MM-DD": { p: { sleeperId:
// value }, k: { "2027 1st": value, "2026 #3": value } } }. Values before
// December 30, 2026 were loaded by backfill-market.mjs.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const API = "https://api.fantasycalc.com";
const DAY = 864e5;
const query = ({ teams, superflex, ppr }) => `isDynasty=true&numQbs=${superflex ? 2 : 1}&numTeams=${teams}&ppr=${ppr}`;

async function get(path) {
  const res = await fetch(`${API}/${path}`, { headers: { "User-Agent": "league-history" }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`${res.status} ${path}`);
  return res.json();
}

export async function fetchCurrent(league) {
  const list = await get(`values/current?${query(league)}`);
  if (!Array.isArray(list) || list.filter((x) => x.player?.sleeperId).length < 200) throw new Error("too few players priced");
  return list;
}

// One player's daily values for the past year, as [day, value]. Some of the date
// labels are scrambled but the order isn't, so days are counted back from the end.
export async function history(id, league) {
  const list = (await get(`trades/implied/${id}?${query(league)}`)).historicalValues || [];
  const day = (s) => Date.parse(`${s.slice(6)}-${s.slice(0, 2)}-${s.slice(3, 5)}`);
  const end = Math.max(...list.map((x) => day(x.date)));
  return list.map((x, i) => [end - (list.length - 1 - i) * DAY, x.value]);
}

const PICK = /^(\d{4}) (\d(?:st|nd|rd|th))$/;
export function saveMarket(list) {
  const p = {};
  const k = {};
  for (const x of list) {
    if (x.player.position === "PICK") {
      if (PICK.test(x.player.name)) k[x.player.name] = x.value;
    } else if (x.player.sleeperId) p[x.player.sleeperId] = x.value;
  }
  return { p, k };
}

// Once the NFL draft is over, a rookie pick is worth the rookie it should land:
// pick 3 is the third most valuable rookie that day.
export function rookieSlots(list, year) {
  const class_ = list.filter((x) => x.player.position !== "PICK" && x.player.maybeDraftInfo?.year === year).sort((a, b) => b.value - a.value);
  return class_.length < 30 ? {} : Object.fromEntries(class_.slice(0, 50).map((x, i) => [`${year} #${i + 1}`, x.value]));
}

// Adds today's values, at most every three days, and returns everything saved.
export async function collectMarket(root, key, league) {
  const path = resolve(root, "data/archive", key, "extra/market.json");
  const saved = JSON.parse(await readFile(path, "utf8").catch(() => "{}"));
  const last = Object.keys(saved).sort().at(-1);
  if (last && Date.now() - Date.parse(last) < 3 * DAY) return saved;
  try {
    const list = await fetchCurrent(league);
    const now = new Date();
    const week = saveMarket(list);
    if (now.getUTCMonth() < 9) Object.assign(week.k, rookieSlots(list, now.getUTCFullYear()));
    saved[now.toISOString().slice(0, 10)] = week;
    await mkdir(dirname(path), { recursive: true });
    const sorted = Object.keys(saved).sort();
    await writeFile(path, `{\n${sorted.map((d) => `${JSON.stringify(d)}:${JSON.stringify(saved[d])}`).join(",\n")}\n}\n`);
  } catch (err) {
    console.warn(`  ${key} market values: ${err.message}${last ? `; using ${last}` : ""}`);
  }
  return saved;
}

const ROUND = { 1: "1st", 2: "2nd", 3: "3rd", 4: "4th", 5: "5th" };

// FantasyCalc has no tight end setting. KeepTradeCut does, and in December 2026 it
// put tight ends 11 to 12% higher with an extra half point a catch, stars and
// starters alike. So values go up 24% for each extra point.
export const TE_PER_POINT = 0.24;

// Looks up a value on a date: the latest day saved at or before it.
export function marketOf(saved, { isTe = () => false, teBonus = 0 } = {}) {
  const dates = Object.keys(saved).sort();
  if (!dates.length) return null;
  const upTo = (list, ms) => {
    const day = new Date(ms).toISOString().slice(0, 10);
    return saved[list.findLast((d) => d <= day) ?? list[0]];
  };
  const boost = 1 + TE_PER_POINT * teBonus;
  return {
    latest: dates.at(-1),
    player: (ms, pid) => Math.round((upTo(dates, ms).p[pid] || 0) * (isTe(pid) ? boost : 1)),
    // `overall` is the pick's place in the draft, used once that year's rookies
    // are priced. Before that, an average pick of the round. Years too far out to
    // be priced use the closest year that is.
    pick(ms, season, round, overall) {
      const { k } = upTo(dates, ms);
      if (overall && k[`${season} #${overall}`]) return k[`${season} #${overall}`];
      for (const y of [season, season - 1, season - 2, season + 1]) if (k[`${y} ${ROUND[round]}`]) return k[`${y} ${ROUND[round]}`];
      return 0;
    },
  };
}
