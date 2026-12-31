// One-time loader for a dynasty league's past market values, kept as a record of
// how the saved history was made. The weekly refresh (market.mjs) takes over from
// here. Usage: node scripts/backfill-market.mjs dynasty <raw-cache.json> <older-values.json>
//
// - 2026 on: FantasyCalc's daily history, scaled to this league's size.
// - Before 2026: FantasyCalc keeps one year, so late 2025 starts from its first
//   price and follows the older source (DynastyProcess). That one swings far
//   more: on 2026 dates, where both are known, moving by its change to the power
//   0.3 came closest, and copying it in full was worse than no move at all.
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fetchCurrent, history, saveMarket, rookieSlots } from "./market.mjs";

const [key, cachePath, olderPath] = process.argv.slice(2);
const root = resolve(new URL("..", import.meta.url).pathname.replaceAll("%20", " "));
const DAY = 864e5;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const league = { teams: 10, superflex: true, ppr: 1 };

const list = await fetchCurrent(league);
const cache = JSON.parse(await readFile(cachePath, "utf8").catch(() => "{}"));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const todo = list.filter((x) => !cache[x.player.id]);
const failed = [];
const worker = async () => {
  for (let x; (x = todo.shift()); ) {
    for (let k = 0; ; k++) {
      try {
        cache[x.player.id] = await history(x.player.id, league);
        break;
      } catch (err) {
        if (k === 3) {
          failed.push(`${x.player.name}: ${err.message}`);
          break;
        }
        await wait(1500 * (k + 1));
      }
    }
    await wait(250);
  }
};
await Promise.all([worker(), worker(), worker()]);
await writeFile(cachePath, JSON.stringify(cache));
console.log("loaded", Object.keys(cache).length, "of", list.length, "failed", failed.length, failed.slice(0, 5));
if (failed.length) process.exit(1);

// Every seventh day, plus the exact days this league traded or drafted.
const today = Math.max(...Object.values(cache).flatMap((h) => h.slice(-1).map((p) => p[0])));
const days = new Set();
const first = Math.min(...Object.values(cache).flatMap((h) => h.slice(0, 1).map((p) => p[0])));
for (let t = today; t >= first; t -= 7 * DAY) days.add(t);
days.add(first);
for (const y of [2025, 2026]) {
  const x = JSON.parse(await readFile(resolve(root, "data/archive", key, `extra/${y}.json`), "utf8"));
  for (const at of [x.draftAt, ...x.trades.map((t) => t.at)]) {
    const day = Date.parse(iso(at));
    if (day >= first && day <= today) days.add(day);
  }
}
const at = new Map(list.map((x) => [x.player.id, new Map(cache[x.player.id])]));
const scale = new Map(
  list.map((x) => {
    const end = cache[x.player.id].at(-1)?.[1];
    return [x.player.id, end ? Math.min(1.25, Math.max(0.8, x.value / end)) : 1];
  }),
);
const saved = {};
for (const t of [...days].sort((a, b) => a - b)) {
  const priced = list.map((x) => ({ ...x, value: Math.round((at.get(x.player.id).get(t) ?? 0) * scale.get(x.player.id)) })).filter((x) => x.value > 0);
  saved[iso(t)] = saveMarket(priced);
  Object.assign(saved[iso(t)].k, rookieSlots(priced, new Date(t).getUTCFullYear()));
}
saved[iso(today)] = saveMarket(list);

// Late 2025.
const older = JSON.parse(await readFile(olderPath, "utf8"));
const start = Object.keys(saved)[0];
const priced = Object.keys(saved).sort();
const base = older[Object.keys(older).findLast((d) => d <= "2026-01-02")];
for (const [d, w] of Object.entries(older).filter(([d]) => d < start)) {
  const p = {};
  for (const [id, v] of Object.entries(saved[start].p)) {
    const move = base.p[id] >= 1 ? (Math.max(1, w.p[id] ?? 0) / base.p[id]) ** 0.3 : 1;
    const n = Math.round(v * Math.min(2, Math.max(0.5, move)));
    if (n >= 1) p[id] = n;
  }
  // A pick a year out then is priced like a pick a year out now.
  const later = iso(Date.parse(d) + 364 * DAY);
  const same = saved[priced.findLast((q) => q <= later)].k;
  const k = Object.fromEntries(Object.entries(same).filter(([n]) => /^\d{4} \d\w\w$/.test(n)).map(([n, v]) => [`${n.slice(0, 4) - 1}${n.slice(4)}`, v]));
  saved[d] = { p, k };
}
const sorted = Object.keys(saved).sort();
await writeFile(resolve(root, "data/archive", key, "extra/market.json"), `{\n${sorted.map((d) => `${JSON.stringify(d)}:${JSON.stringify(saved[d])}`).join(",\n")}\n}\n`);
console.log("saved", sorted.length, "days", sorted[0], "to", sorted.at(-1));
