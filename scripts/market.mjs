// Weekly dynasty market values for players and rookie picks, from
// DynastyProcess (https://github.com/dynastyprocess/data), which builds them
// from expert rankings. Saved in data/archive/<league>/extra/market.json as
// { "YYYY-MM-DD": { p: { sleeperId: value }, k: { "2027 1st": value } } }.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const REPO = "dynastyprocess/data";
const DAY = 864e5;

async function get(url) {
  const res = await fetch(url, { headers: { "User-Agent": "league-history" }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res;
}
const file = async (ref, name) => csv(await (await get(`https://raw.githubusercontent.com/${REPO}/${ref}/files/${name}`)).text());

function csv(text) {
  const rows = text.trim().split(/\r?\n/).map((line) => [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) => m[1].replace(/^"|"$/g, "").replaceAll('""', '"')));
  const head = rows.shift();
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

const usable = (v) => v != null && v !== "" && v !== "NA";
async function snapshot(ref, ids, superflex) {
  const k = superflex ? "2qb" : "1qb";
  const [players, picks] = await Promise.all([file(ref, "values-players.csv"), file(ref, "values-picks.csv")]);
  const p = {};
  for (const r of players) if (ids.has(r.fp_id) && usable(r[`value_${k}`]) && Number(r[`value_${k}`]) >= 1) p[ids.get(r.fp_id)] = Math.round(Number(r[`value_${k}`]));
  const picksOut = {};
  // Picks come as a consensus rank; this is the curve the player values use.
  for (const r of picks) if (usable(r[`ecr_${k}`])) picksOut[r.player] = Math.round(10500 * Math.exp(-0.0235 * Number(r[`ecr_${k}`])));
  if (Object.keys(p).length < 200) throw new Error(`only ${Object.keys(p).length} players matched`);
  return { date: players[0].scrape_date, week: { p, k: picksOut } };
}

// Adds any missing weeks since `since` and returns every saved week.
export async function collectMarket(root, key, since, superflex) {
  const path = resolve(root, "data/archive", key, "extra/market.json");
  const saved = JSON.parse(await readFile(path, "utf8").catch(() => "{}"));
  const last = Object.keys(saved).sort().at(-1);
  if (last && Date.now() - Date.parse(last) < 6 * DAY) return saved;
  try {
    const ids = new Map((await file("master", "db_playerids.csv")).filter((r) => usable(r.fantasypros_id) && usable(r.sleeper_id)).map((r) => [r.fantasypros_id, r.sleeper_id]));
    // One week behind: the current file is enough. Further behind: walk the history.
    let refs = ["master"];
    if (!last || Date.now() - Date.parse(last) > 13 * DAY) {
      const from = new Date((last ? Date.parse(last) : since) - 10 * DAY).toISOString();
      const list = [];
      for (let page = 1; ; page++) {
        const got = await (await get(`https://api.github.com/repos/${REPO}/commits?path=files/values-players.csv&since=${from}&per_page=100&page=${page}`)).json();
        list.push(...got.map((c) => c.sha));
        if (got.length < 100) break;
      }
      refs = [...list, "master"];
    }
    for (let i = 0; i < refs.length; i += 6)
      for (const s of await Promise.all(refs.slice(i, i + 6).map((r) => snapshot(r, ids, superflex)))) saved[s.date] = s.week;
    await mkdir(dirname(path), { recursive: true });
    const sorted = Object.keys(saved).sort();
    await writeFile(path, `{\n${sorted.map((d) => `${JSON.stringify(d)}:${JSON.stringify(saved[d])}`).join(",\n")}\n}\n`);
  } catch (err) {
    console.warn(`  ${key} market values: ${err.message}${last ? `; using ${last}` : ""}`);
  }
  return saved;
}

const ROUND = { 1: "1st", 2: "2nd", 3: "3rd", 4: "4th", 5: "5th" };

// Looks up a value on a date: the latest week at or before it.
export function marketOf(saved) {
  const dates = Object.keys(saved).sort();
  if (!dates.length) return null;
  const upTo = (list, ms) => {
    const day = new Date(ms).toISOString().slice(0, 10);
    return saved[list.findLast((d) => d <= day) ?? list[0]];
  };
  const mean = (v) => (v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : 0);
  const roundOf = (k, y, round) => k[`${y} ${ROUND[round]}`] || mean(Object.entries(k).filter(([n]) => n.startsWith(`${y} `) && (n.endsWith(` ${ROUND[round]}`) || n.includes(` Pick ${round}.`))).map((e) => e[1]));
  // For a couple of months before each NFL draft the source ranks picks on
  // another scale, with a 2nd worth over half a 1st rather than about an
  // eighth. Those weeks are skipped for picks.
  const sane = dates.filter((d) => {
    const years = [...new Set(Object.keys(saved[d].k).map((n) => n.slice(0, 4)))];
    return years.every((y) => roundOf(saved[d].k, y, 2) < 0.3 * roundOf(saved[d].k, y, 1));
  });
  return {
    latest: dates.at(-1),
    player: (ms, pid) => upTo(dates, ms).p[pid] || 0,
    // `overall` is the pick's place in the draft, used once that year's picks
    // are priced one by one. Before that, an average pick of the round. Years
    // too far out to be priced use the closest year that is.
    pick(ms, season, round, overall) {
      const { k } = upTo(sane, ms);
      const slot = overall && k[`${season} Pick ${Math.ceil(overall / 12)}.${String(((overall - 1) % 12) + 1).padStart(2, "0")}`];
      if (slot) return slot;
      for (const y of [season, season - 1, season - 2, season + 1]) {
        const v = roundOf(k, y, round);
        if (v) return v;
      }
      return 0;
    },
  };
}
