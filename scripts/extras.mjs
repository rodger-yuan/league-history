// Player-level data for the analytics page: drafts, trades, waiver adds and
// weekly lineups. Each season is archived in data/archive/<league>/extra/ in
// one shape for both platforms, then turned into the numbers the page shows.
//
//   { year, picks:  [[overall, round, team, player, bid, slotTeam]],
//     trades: [{week, at, how, teams, items: [[from, to, player]], picks: [[from, to, season, round, origTeam]]}],
//     adds:   [[week, team, player, bid, at?]],
//     drops:  [[week, team, player]] on ESPN, [[at, team, player]] on Sleeper,
//     weeks:  {week: [[team, player, started, points]]} }
//
// `how` says where a trade's players came from: "listed" by the platform, or
// "rebuilt" from players changing teams between weekly lineups (ESPN stopped
// listing them on many trades), "emailed" for trades confirmed by the league's
// trade emails (confirmed.json, applied over the archive), or "unknown".
import { collectMarket, marketOf } from "./market.mjs";
import { playoffGames } from "./playoffs.mjs";
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const ESPN = "https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl";
const SLEEPER = "https://api.sleeper.app/v1";
const ESPN_POS = { 1: "QB", 2: "RB", 3: "WR", 4: "TE", 5: "K", 16: "D/ST" };
// Auction buys at or under this price, dropped by this week, are not graded.
const CUT_WEEK = 3;
const GEM_DOLLARS = 15;
const GEM_POINTS = 50;
const round2 = (n) => Math.round(n * 100) / 100;
const readJson = async (f) => JSON.parse(await readFile(f, "utf8").catch(() => "null"));
const save = async (f, d) => {
  await mkdir(dirname(f), { recursive: true });
  await writeFile(f, JSON.stringify(d));
};

// ---------- Collecting ----------

const isStart = (slot) => slot !== 20 && slot !== 21 && slot !== 24;

// Trades from ESPN's transaction list. When neither the accept nor its
// proposal lists players, find them from who changed teams that week.
export function espnTrades(txs, picks, weeks, adds) {
  const byId = new Map(txs.map((t) => [t.id, t]));
  const listed = new Map();
  const blank = [];
  for (const t of txs) {
    if (t.type !== "TRADE_ACCEPT" && t.type !== "TRADE_UPHOLD") continue;
    // Vetoed and never carried out. A veto alone is only one manager's vote.
    if (t.status !== "EXECUTED" && txs.some((v) => v.type === "TRADE_VETO" && v.rel && (v.rel === t.rel || v.rel === t.id))) continue;
    const only = (x) => (x?.items || []).filter((i) => i[0] === "TRADE").map((i) => [i[1], i[2], i[3]]);
    let items = only(t);
    if (!items.length) items = only(byId.get(t.rel));
    if (!items.length) {
      blank.push({ week: t.week, at: t.at, team: t.team });
      continue;
    }
    const sig = items.map(String).sort().join("|");
    if (!listed.has(sig)) listed.set(sig, { week: t.week, at: t.at, how: "listed", items });
  }
  const trades = [...listed.values()];

  // Every change of team that no waiver add and no listed trade explains.
  const snaps = [[0, new Map(picks.map((p) => [p[3], p[2]]))], ...Object.entries(weeks).map(([w, rows]) => [Number(w), new Map(rows.map((r) => [r[1], r[0]]))])];
  snaps.sort((a, b) => a[0] - b[0]);
  const last = new Map();
  const groups = new Map();
  const moved = (from, to, pid, week) => {
    const key = [Math.min(from, to), Math.max(from, to), week].join();
    if (!groups.has(key)) groups.set(key, { teams: [from, to], week, items: [] });
    groups.get(key).items.push([from, to, pid]);
  };
  for (const [week, snap] of snaps)
    for (const [pid, team] of snap) {
      const was = last.get(pid);
      last.set(pid, { team, week });
      if (!week || was?.team === team) continue;
      const since = was?.week ?? 0;
      const claims = adds.filter((a) => a[2] === pid && a[0] >= since && a[0] <= week);
      if (claims.some((a) => a[1] === team)) continue; // off waivers
      // Someone else may have claimed the player and traded him on before the
      // next lineup, so he came from them.
      const from = claims.filter((a) => a[0] > since).at(-1)?.[1] ?? was?.team;
      if (from == null || from === team) continue;
      const known = trades.filter((t) => t.week >= since - 1 && t.week <= week + 1).flatMap((t) => t.items.filter((i) => i[2] === pid));
      if (known.some((i) => i[0] === from && i[1] === team)) continue;
      // A listed trade may cover only half of a two-step move.
      const into = known.find((i) => i[1] === team);
      const out = known.find((i) => i[0] === from);
      if (into && out) continue;
      if (into) moved(from, into[0], pid, week);
      else if (out) moved(out[1], team, pid, week);
      else moved(from, team, pid, week);
    }
  // Match blank accepts to groups with players going both ways, the closest
  // week first. An accept with other options gives its group up to one without.
  const all = [...groups.values()];
  const swaps = all.filter((g) => new Set(g.items.map((i) => i[0])).size > 1);
  const near = (b, list) => list.filter((g) => g.teams.includes(b.team) && g.week - b.week >= 0 && g.week - b.week <= 1).sort((x, y) => x.week - y.week);
  const taken = new Map();
  const claim = (b, tried) => {
    const fits = near(b, swaps);
    const open = fits.find((g) => !taken.has(g));
    if (open) return taken.set(open, b), true;
    for (const g of fits) {
      if (tried.has(g)) continue;
      tried.add(g);
      if (claim(taken.get(g), tried)) {
        taken.set(g, b);
        return true;
      }
    }
    return false;
  };
  // Everyone takes a free group in date order before anything is shuffled.
  blank.sort((x, y) => x.at - y.at);
  const left = blank.filter((b) => {
    const g = near(b, swaps).find((x) => !taken.has(x));
    if (g) taken.set(g, b);
    return !g;
  });
  for (const b of left) claim(b, new Set());
  const got = new Map([...taken].map(([g, b]) => [b, g]));
  for (const b of blank) {
    const g = got.get(b);
    if (g) trades.push({ week: b.week, at: b.at, how: "rebuilt", items: g.items, teams: g.teams });
    else {
      // Who accepted is certain; the partner is a guess from a one-way move.
      const partner = near(b, all.filter((x) => !swaps.includes(x)))[0]?.teams.find((id) => id !== b.team);
      trades.push({ week: b.week, at: b.at, how: "unknown", items: [], teams: partner ? [b.team, partner] : [b.team] });
    }
  }
  return trades.sort((a, b) => a.at - b.at);
}

// The running season comes straight from ESPN, whose activity feed still
// lists its trades. Finished seasons are archived and never fetched again.
async function fetchEspnExtra(cfg, year, headers, have) {
  const base = `${ESPN}/seasons/${year}/segments/0/leagues/${cfg.leagueId}`;
  const get = async (q, extra) => {
    const r = await fetch(base + q, { headers: { ...headers, ...extra } });
    if (!r.ok) throw new Error(`ESPN ${r.status}`);
    return r.json();
  };
  const names = {};
  const draft = (await get("?view=mDraftDetail")).draftDetail?.picks || [];
  const picks = draft.map((p) => [p.overallPickNumber, p.roundId, p.teamId, p.playerId, p.bidAmount || 0]);
  const weeks = {};
  const adds = [];
  const drops = [];
  const txs = [];
  const seen = new Set();
  for (let w = 0; w <= 17; w++) {
    const [tx, box] = await Promise.all([get(`?view=mTransactions2&scoringPeriodId=${w}`), w ? get(`?view=mMatchup&view=mMatchupScore&scoringPeriodId=${w}`) : null]);
    for (const t of tx.transactions || []) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      if (/TRADE/.test(t.type))
        txs.push({
          id: t.id,
          rel: t.relatedTransactionId || null,
          type: t.type,
          status: t.status,
          week: t.scoringPeriodId,
          at: t.processDate || t.proposedDate || 0,
          team: t.teamId,
          items: (t.items || []).map((i) => [i.type, i.fromTeamId, i.toTeamId, i.playerId]),
        });
      if (t.status !== "EXECUTED") continue;
      for (const i of t.items || []) if (i.type === "ADD") adds.push([t.scoringPeriodId, i.toTeamId, i.playerId, t.bidAmount || 0]);
        else if (i.type === "DROP") drops.push([t.scoringPeriodId, i.fromTeamId, i.playerId]);
    }
    const rows = [];
    for (const m of box?.schedule || [])
      for (const s of [m.home, m.away])
        for (const e of s?.rosterForCurrentScoringPeriod?.entries || []) {
          const p = e.playerPoolEntry?.player || {};
          names[e.playerId] = [p.fullName || "", p.defaultPositionId || 0];
          rows.push([s.teamId, e.playerId, isStart(e.lineupSlotId) ? 1 : 0, round2(e.playerPoolEntry?.appliedStatTotal || 0)]);
        }
    if (rows.length) weeks[w] = rows;
  }
  const filter = {
    topics: {
      filterType: { value: ["ACTIVITY_TRANSACTIONS"] },
      limit: 1000,
      limitPerMessageSet: { value: 100 },
      offset: 0,
      sortMessageDate: { sortPriority: 1, sortAsc: false },
      sortFor: { sortPriority: 2, sortAsc: false },
      filterIncludeMessageTypeIds: { value: [244] },
    },
  };
  // The feed is members-only. Without a sign-in, use a saved copy if there is
  // one, or else work the trades out from the lineups.
  let feed;
  try {
    feed = (await get("/communication/?view=kona_league_communication", { "x-fantasy-filter": JSON.stringify(filter) })).topics || [];
  } catch {
    if (have?.fromFeed) feed = null;
    else return { extra: { year, picks, trades: espnTrades(txs, picks, weeks, adds), adds, drops, weeks }, names };
  }
  if (!feed) {
    const known = new Set(have.trades.flatMap((t) => t.items.map(String)));
    const later = espnTrades(txs, picks, weeks, adds).filter((t) => t.at > have.trades.at(-1).at + 864e5 && !t.items.some((i) => known.has(String(i))));
    return { extra: { year, picks, trades: [...have.trades, ...later], adds, drops, weeks, fromFeed: true }, names };
  }
  const trades = feed
    .map((t) => {
      const items = (t.messages || []).filter((m) => m.messageTypeId === 244).map((m) => [m.from, m.to, m.targetId]);
      // The first week a player shows up with his new team right after a week
      // with the old one. He may have been on the new team before that.
      const has = (w, team, pid) => weeks[w]?.some((r) => r[0] === team && r[1] === pid);
      const all = Object.keys(weeks).map(Number);
      const week = all.find((w) => items.some(([from, to, pid]) => has(w, to, pid) && has(w - 1, from, pid))) ?? all.find((w) => items.some(([, to, pid]) => has(w, to, pid)));
      return { week: week ?? 1, at: t.date, how: "listed", items };
    })
    .filter((t) => t.items.length)
    .sort((a, b) => a.at - b.at);
  return { extra: { year, picks, trades, adds, drops, weeks, fromFeed: true }, names };
}

async function fetchSleeperExtra(leagueId, year) {
  const get = async (p) => {
    const r = await fetch(`${SLEEPER}${p}`);
    if (!r.ok) throw new Error(`Sleeper ${r.status}`);
    return r.json();
  };
  const [drafts, future, ...rounds] = await Promise.all([
    get(`/league/${leagueId}/drafts`),
    get(`/league/${leagueId}/traded_picks`),
    ...Array.from({ length: 18 }, (_, i) => get(`/league/${leagueId}/transactions/${i + 1}`).catch(() => [])),
  ]);
  const picks = [];
  let startup = false;
  let draftAt = null;
  for (const d of drafts) {
    const [full, made] = await Promise.all([get(`/draft/${d.draft_id}`), get(`/draft/${d.draft_id}/picks`)]);
    startup ||= d.settings?.rounds > 10;
    draftAt = d.last_picked || d.start_time || draftAt;
    for (const p of made) picks.push([p.pick_no, p.round, p.roster_id, p.player_id, 0, full.slot_to_roster_id?.[p.draft_slot] ?? null]);
  }
  const done = rounds.flat().filter((t) => t?.status === "complete");
  const trades = done
    .filter((t) => t.type === "trade")
    .map((t) => ({
      week: t.leg,
      at: t.status_updated,
      how: "listed",
      teams: t.roster_ids,
      items: Object.entries(t.adds || {}).map(([pid, to]) => [t.drops?.[pid] ?? null, to, pid]),
      picks: (t.draft_picks || []).map((p) => [p.previous_owner_id, p.owner_id, Number(p.season), p.round, p.roster_id]),
    }))
    .sort((a, b) => a.at - b.at);
  const adds = done
    .filter((t) => t.type !== "trade")
    .flatMap((t) => Object.entries(t.adds || {}).map(([pid, to]) => [t.leg, to, pid, t.settings?.waiver_bid || 0, t.status_updated]));
  // Every time a player left a roster without being traded.
  const drops = done.flatMap((t) => Object.entries(t.drops || {}).filter(([pid]) => t.type !== "trade" || !t.adds?.[pid]).map(([pid, from]) => [t.status_updated, from, pid])).sort((a, b) => a[0] - b[0]);
  return { year, startup, draftAt, picks, trades, adds, drops, tradedPicks: future.map((p) => [Number(p.season), p.round, p.roster_id, p.owner_id]) };
}

// Brings data/archive/<league>/extra up to date and returns it by year.
export async function collectExtras(root, cfg, entries, headers) {
  const dir = resolve(root, "data/archive", cfg.key);
  const namesFile = resolve(dir, "extra/players.json");
  const names = (await readJson(namesFile)) || {};
  const before = JSON.stringify(names);
  const out = new Map();
  for (const f of await readdir(resolve(dir, "extra")).catch(() => []))
    if (/^\d{4}\.json$/.test(f)) out.set(Number(f.slice(0, 4)), await readJson(resolve(dir, "extra", f)));

  for (const e of entries.values()) {
    const have = out.get(e.year);
    if (have?.final && (cfg.platform !== "sleeper" || (have.drops && have.adds.every((a) => a[4])))) continue;
    try {
      let extra;
      if (cfg.platform === "sleeper") extra = await fetchSleeperExtra(e.raw.league.league_id, e.year);
      else {
        const saved = await readJson(resolve(root, `.espn-import/${cfg.leagueId}/${e.year}.extra.json`));
        const adds = await readJson(resolve(root, `.espn-import/${cfg.leagueId}/${e.year}.adds.json`));
        if (saved && e.season.complete) {
          const weeks = Object.fromEntries(Object.entries(saved.weeks).map(([w, rows]) => [w, rows.map((r) => [r[0], r[1], isStart(r[2]) ? 1 : 0, r[3]])]));
          const got = (adds || []).filter((a) => a[0] === "ADD").map((a) => [a[2], a[4], a[5], a[6]]);
          extra = { year: e.year, picks: saved.picks.map((p) => p.slice(0, 5)), trades: espnTrades(saved.trades, saved.picks, weeks, got), adds: got, drops: (adds || []).filter((a) => a[0] === "DROP").map((a) => [a[2], a[3], a[5]]), weeks };
          Object.assign(names, (await readJson(resolve(root, ".espn-import/players.json"))) || {});
        } else if (!e.season.complete) {
          const r = await fetchEspnExtra(cfg, e.year, headers, have);
          extra = r.extra;
          for (const [k, v] of Object.entries(r.names)) if (v[0]) names[k] = v;
          const more = (await readJson(resolve(root, ".espn-import/players.json"))) || {};
          for (const p of extra.picks) names[p[3]] ||= more[p[3]];
        } else continue;
      }
      extra.final = Boolean(e.season.complete);
      if (JSON.stringify(extra) !== JSON.stringify(have)) await save(resolve(dir, `extra/${e.year}.json`), extra);
      out.set(e.year, extra);
    } catch (err) {
      console.warn(`  ${cfg.key} ${e.year} extras: ${err.message}${have ? "; using the archive" : ""}`);
    }
  }
  // What the league's trade emails say beats ESPN's gaps and anything rebuilt.
  const emails = await readJson(resolve(dir, "extra/confirmed.json"));
  if (emails) {
    for (const [id, v] of Object.entries(emails.players || {})) names[id] ||= v;
    for (const [year, x] of out) {
      const byTime = new Map((emails[year] || []).map((r) => [r.at, r]));
      if (!byTime.size) continue;
      const trades = x.trades.map((t) => {
        const r = byTime.get(t.at);
        if (!r) return t;
        if (!r.items) return { ...t, also: r.also };
        const teams = [...new Set([...r.items, ...(r.slots || [])].flatMap((i) => [i[0], i[1]]))];
        return { week: t.week, at: t.at, how: "emailed", items: r.items, teams, ...(r.slots ? { slots: r.slots } : {}) };
      });
      out.set(year, { ...x, trades });
    }
  }
  if (cfg.platform === "espn") {
    const used = new Set();
    for (const x of out.values()) {
      x.picks.forEach((p) => used.add(String(p[3])));
      x.trades.forEach((t) => t.items.forEach((i) => used.add(String(i[2]))));
      x.adds.forEach((a) => used.add(String(a[2])));
      Object.values(x.weeks).forEach((rows) => rows.forEach((r) => used.add(String(r[1]))));
    }
    const kept = Object.fromEntries(Object.entries(names).filter(([k, v]) => v && used.has(k)));
    if (JSON.stringify(kept) !== before) await save(namesFile, kept);
  }
  let market = null;
  if (cfg.platform === "sleeper") {
    const { roster_positions: lineup = [], scoring_settings: rules = {}, total_rosters: teams } = [...entries.values()].at(-1).raw.league;
    const saved = await collectMarket(root, cfg.key, { teams, superflex: lineup.includes("SUPER_FLEX"), ppr: rules.rec ?? 1 });
    market = { saved, teBonus: rules.bonus_rec_te ?? 0 };
  }
  return { byYear: out, names, market };
}

// ---------- Working it out ----------

const FLEX = { FLEX: ["RB", "WR", "TE"], SUPER_FLEX: ["QB", "RB", "WR", "TE"], RB_WR: ["RB", "WR"], WR_TE: ["WR", "TE"] };
const ESPN_SLOTS = { 0: "QB", 2: "RB", 3: "RB_WR", 4: "WR", 5: "WR_TE", 6: "TE", 7: "SUPER_FLEX", 16: "D/ST", 17: "K", 23: "FLEX" };

function bestLineup(rows, slots) {
  const pool = [...rows].sort((a, b) => b.pts - a.pts);
  const used = new Set();
  let total = 0;
  const order = [...slots].sort((a, b) => (FLEX[a]?.length || 1) - (FLEX[b]?.length || 1));
  for (const s of order) {
    const ok = FLEX[s] || [s];
    const p = pool.find((r) => !used.has(r) && ok.includes(r.pos));
    if (p) {
      used.add(p);
      total += Math.max(0, p.pts);
    }
  }
  return total;
}

// Least squares of points on a price measure; the fitted line is what a
// player at that position and price usually returned.
function fit(points) {
  const n = points.length;
  if (n < 8) return null;
  const mx = points.reduce((s, p) => s + p[0], 0) / n;
  const my = points.reduce((s, p) => s + p[1], 0) / n;
  const sxx = points.reduce((s, p) => s + (p[0] - mx) ** 2, 0);
  const b = sxx ? points.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0) / sxx : 0;
  return (x) => my + b * (x - mx);
}

// A plain label for a dynasty trade. Sides come sorted by value today.
function verdictOf(sides) {
  if (sides.length < 2) return null;
  const top = Math.max(...sides.map((q) => q.now));
  if (Math.max(top, ...sides.map((q) => q.then)) < 500 && sides.every((q) => Math.abs(q.net) < 25)) return ["Small"];
  const gap = sides[0].netNow;
  const value = gap >= 150 && gap >= top * 0.1 ? sides[0].owner : null;
  const scorer = [...sides].sort((a, b) => b.net - a.net)[0];
  const points = scorer.net >= 25 ? scorer.owner : null;
  const lopsided = gap >= 1000 && gap >= top * 0.5;
  if (!lopsided && sides.every((q) => q.now >= q.gave * 1.1 && q.now >= 500)) return ["Win-win"];
  if (value && points && value !== points) return ["Points vs. value", points, value];
  if (value) return [lopsided ? "Fleeced" : gap >= top * 0.25 ? "Clear win" : "Slight edge", value];
  if (points) return ["Points edge", points];
  return ["Even"];
}

export function deriveExtras(cfg, entries, extras, sleeperPlayers) {
  const sleeper = cfg.platform === "sleeper";
  const info = (pid) => {
    if (sleeper) {
      const p = sleeperPlayers?.[pid];
      return { name: p?.name || `Player ${pid}`, pos: p?.pos === "DEF" ? "D/ST" : p?.pos || "?" };
    }
    const v = extras.names[pid];
    return { name: v?.[0] || "Unknown player", pos: ESPN_POS[v?.[1]] || "?" };
  };
  const skip = (pos) => sleeper && cfg.excludeKickerAndDefense && (pos === "K" || pos === "D/ST");
  // Kickers and defenses never earn trade or pickup value, in any league.
  const noValue = (pos) => pos === "K" || pos === "D/ST";
  const list = [...entries].sort((a, b) => a.year - b.year);

  // Every rostered player, every week, in one time-ordered list.
  const seasons = list.map((e) => {
    const x = extras.byYear.get(e.year);
    const owner = new Map(e.season.teams.map((t) => [t.id, t.owner || t.team]));
    const regular = new Set(e.season.weeks.map((w) => w.week));
    const weeks = new Map();
    const src = sleeper
      ? Object.entries(e.raw.matchups || {}).map(([w, ms]) => [
          Number(w),
          ms.flatMap((m) => (m.players || []).map((pid) => [m.roster_id, pid, (m.starters || []).includes(pid) ? 1 : 0, m.players_points?.[pid] ?? 0])),
        ])
      : Object.entries(x?.weeks || {}).map(([w, rows]) => [Number(w), rows]);
    for (const [w, rows] of src.sort((a, b) => a[0] - b[0])) {
      const all = rows.map(([team, pid, on, pts]) => ({ team, pid: String(pid), on: Boolean(on), pts, ...info(pid) })).filter((r) => !skip(r.pos));
      if (!all.some((r) => r.pts)) continue; // not played yet
      // Replacement level: what a typical benched player at the position scored.
      const bench = {};
      for (const r of all) if (!r.on && r.pts > 0) (bench[r.pos] ||= []).push(r.pts);
      // Few teams bench a kicker or defense, so there it is the weakest third
      // of those started.
      const repl = {};
      for (const p of new Set(all.map((r) => r.pos))) {
        let v = bench[p] || [];
        if (v.length < 4) {
          const on = all.filter((r) => r.on && r.pos === p).map((r) => r.pts).sort((a, b) => a - b);
          v = on.slice(0, Math.max(1, Math.ceil(on.length / 3)));
        }
        repl[p] = v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
      }
      weeks.set(w, { rows: all, repl, on: new Map(all.map((r) => [`${r.team}:${r.pid}`, r])), teams: new Set(all.map((r) => r.team)) });
    }
    const counts = e.raw.settings?.rosterSettings?.lineupSlotCounts || {};
    const slots = sleeper
      ? (e.raw.league.roster_positions || []).filter((p) => p !== "BN").map((p) => (p === "DEF" ? "D/ST" : p)).filter((p) => !skip(p))
      : Object.entries(ESPN_SLOTS).flatMap(([id, pos]) => Array(counts[id] || 0).fill(pos));
    return { e, x, owner, regular, weeks, slots, year: e.year };
  });

  // What `team` got from a player from a given week: points above replacement
  // in the weeks it started him, until he left the roster.
  // Weeks already in `seen` are not counted again.
  const worth = (si, week, team, pid, seen) => {
    pid = String(pid);
    let value = 0;
    let starts = 0;
    let held = false;
    for (let i = si; i < seasons.length && (i === si || sleeper); i++) {
      for (const [w, d] of seasons[i].weeks) {
        if (i === si && w < week) continue;
        if (!d.teams.has(team)) continue; // no game that week
        const r = d.on.get(`${team}:${pid}`);
        if (!r) {
          if (held) return { value, starts };
          if (i === si && w <= week + 1) continue; // arrives next week
          return { value, starts };
        }
        held = true;
        if (r.on && !seen?.has(`${i}:${w}`)) {
          seen?.add(`${i}:${w}`);
          starts++;
          value += r.pts - (d.repl[r.pos] || 0);
        }
      }
    }
    return { value, starts };
  };

  // What a player acquired in an ESPN league was worth from that week to the end of
  // the season, started or not: points above what the best player outside the
  // league's lineups averaged. Leagues with an auction turn that into dollars at
  // the year's price for a point at his position.
  const restOfSeason = (si, week, pid) => {
    const { weeks, year } = seasons[si];
    const { base, rate } = bySeason.get(year);
    const { pos } = info(pid);
    let value = 0;
    for (const [w, d] of weeks) {
      if (w < week) continue;
      value += (d.rows.find((r) => r.pid === String(pid))?.pts ?? 0) - (base?.[pos] ?? 0) / weeks.size;
    }
    value = Math.max(0, value);
    return { value: rate ? Math.round(value * (rate[pos] ?? 0)) : value, starts: 0 };
  };

  // Dynasty trades: what each side was worth on the day, what it is worth now,
  // and the points it has scored since. Anything a team later traded or dropped
  // keeps the value it had the day it left.
  const market = extras.market && marketOf(extras.market.saved, { teBonus: extras.market.teBonus, isTe: (pid) => sleeperPlayers?.[pid]?.pos === "TE" });
  const allTrades = seasons.flatMap((s) => s.x?.trades || []);
  const allDrops = seasons.flatMap((s) => s.x?.drops || []);
  const whenPlayerLeft = (team, pid, after) => {
    const sold = allTrades.find((n) => n.at > after && n.items.some((i) => i[0] === team && String(i[2]) === String(pid)))?.at ?? Infinity;
    const cut = allDrops.find((d) => d[0] > after && d[1] === team && String(d[2]) === String(pid))?.[0] ?? Infinity;
    return sold === Infinity && cut === Infinity ? null : sold <= cut ? { at: sold, how: "traded" } : { at: cut, how: "dropped" };
  };
  function dynastyTrade(t, si, year) {
    const { owner } = seasons[si];
    const sides = new Map();
    const side = (id) => {
      if (!sides.has(id)) sides.set(id, { owner: owner.get(id) || "?", got: [], then: 0, now: 0, pts: 0, gaveThen: 0, gaveNow: 0, gavePts: 0 });
      return sides.get(id);
    };
    for (const id of t.teams || []) side(id);
    const add = (from, to, name, pos, then, now, v, left) => {
      side(to).got.push([name, pos, round2(v.value), v.starts, then, now, left]);
      for (const [k, n] of [["then", then], ["now", now], ["pts", v.value]]) {
        side(to)[k] += n;
        side(from)[`gave${k[0].toUpperCase()}${k.slice(1)}`] += n;
      }
    };
    const none = { value: 0, starts: 0 };
    const today = Date.now();
    for (const [from, to, pid] of t.items) {
      const p = info(pid);
      const left = whenPlayerLeft(to, pid, t.at);
      const scored = noValue(p.pos) ? none : worth(si, Math.max(1, t.week), to, pid);
      add(from, to, p.name, p.pos, market.player(t.at, pid), market.player(left?.at ?? today, pid), scored, left?.how ?? null);
    }
    for (const [from, to, season, rd, orig] of t.picks || []) {
      const label = `${season} round ${rd}${orig !== from && owner.get(orig) ? ` (${owner.get(orig)}'s)` : ""}`;
      const flip = allTrades.find((n) => n.at > t.at && (n.picks || []).some((k) => k[0] === to && k[2] === season && k[3] === rd && k[4] === orig));
      const di = seasons.findIndex((q) => q.year === season);
      const made = di >= 0 ? seasons[di].x?.picks.find((p) => p[1] === rd && p[5] === orig) : null;
      const then = market.pick(t.at, season, rd, made?.[0]);
      if (flip || !made || made[2] !== to) {
        add(from, to, label, "Pick", then, market.pick(flip?.at ?? today, season, rd, made?.[0]), none, flip ? "traded" : null);
        continue;
      }
      const pid = made[3];
      const p = info(pid);
      const left = whenPlayerLeft(to, pid, t.at);
      add(from, to, `${label}: ${p.name}`, "Pick", then, market.player(left?.at ?? today, pid), noValue(p.pos) ? none : worth(di, 1, to, pid), left?.how ?? null);
    }
    const arr = [...sides.values()].map((q) => ({
      owner: q.owner,
      got: q.got.sort((a, b) => b[5] - a[5] || b[4] - a[4]),
      v: round2(q.pts),
      net: round2(q.pts - q.gavePts),
      then: q.then,
      now: q.now,
      netThen: q.then - q.gaveThen,
      netNow: q.now - q.gaveNow,
      gave: q.gaveThen,
    }));
    arr.sort((a, b) => b.netNow - a.netNow || b.net - a.net);
    return { year, week: t.week, at: t.at, how: t.how, market: true, sides: arr, swing: arr[0].netNow, points: Math.max(...arr.map((q) => q.net)), verdict: verdictOf(arr) };
  }

  // How a team came by a player it started: its latest move for him. With no
  // move on record he came in a trade ESPN did not list.
  const originOf = (si, team, pid, week) => {
    for (let i = si; i >= 0 && (i === si || sleeper); i--) {
      const { x } = seasons[i];
      if (!x) return "Unknown";
      const upTo = i === si ? week : Infinity;
      const add = Math.max(-1, ...x.adds.filter((a) => a[1] === team && String(a[2]) === pid && a[0] <= upTo).map((a) => a[0]));
      const swap = Math.max(-1, ...x.trades.filter((t) => t.week <= upTo && t.items.some((q) => q[1] === team && String(q[2]) === pid)).map((t) => t.week));
      if (add >= 0 || swap >= 0) return add > swap ? "Waivers" : "Trades";
      if (x.picks.some((q) => q[2] === team && String(q[3]) === pid)) return sleeper ? (x.startup ? "Startup" : "Rookies") : "Draft";
    }
    return "Trades";
  };

  const against = new Map();
  const bySeason = new Map();
  const moves = [];
  // An ESPN league that has never held an auction.
  const allSnake = !sleeper && !seasons.some((s) => s.e.raw.settings?.draftSettings?.type === "AUCTION");
  seasons.forEach((s, si) => {
    const { x, owner, regular, weeks, slots, year } = s;
    const out = { players: [], teams: {}, trades: [], draft: [], max: {} };
    const agg = new Map();
    const team = (id) => (out.teams[owner.get(id)] ||= { act: 0, opt: 0, blunders: 0, adds: 0, spent: 0 });
    const oppOf = new Map(s.e.season.weeks.map((g) => [`${g.week}:${g.id}`, g]));

    for (const [w, d] of weeks) {
      if (!regular.has(w)) continue;
      for (const id of d.teams) {
        if (!owner.has(id)) continue;
        const mine = d.rows.filter((r) => r.team === id);
        const act = mine.filter((r) => r.on).reduce((n, r) => n + r.pts, 0);
        const opt = Math.max(act, bestLineup(mine, slots));
        (out.max[w] ||= {})[id] = round2(opt);
        const t = team(id);
        t.act += act;
        t.opt += opt;
        const g = oppOf.get(`${w}:${id}`);
        if (g && g.points < g.oppPoints && opt > g.oppPoints) t.blunders++;
        for (const r of mine) {
          const key = `${id}:${r.pid}`;
          const a = agg.get(key) || { owner: owner.get(id), name: r.name, pos: r.pos, starts: 0, pts: 0, best: 0, bestWeek: 0, boom: 0, bust: 0 };
          if (r.on) {
            a.starts++;
            a.pts += r.pts;
            if (r.pts > a.best) [a.best, a.bestWeek] = [r.pts, w];
            if (r.pts >= 25) a.boom++;
            if (r.pts <= 5) a.bust++;
            if (g) {
              const foe = owner.get(g.oppId);
              const k = `${foe}|${r.pid}`;
              const n = against.get(k) || { foe, name: r.name, pos: r.pos, pts: 0, games: 0 };
              n.pts += r.pts;
              n.games++;
              against.set(k, n);
            }
          }
          agg.set(key, a);
        }
      }
    }
    // Where each team's points came from: drafted, traded for or picked up.
    const kings = s.e.season.complete ? [owner.get(s.e.season.champion), ...(cfg.coChampions?.[year] || [])] : [];
    const core = new Map();
    const tally = (into, id, r, w) => {
      const name = owner.get(id);
      const how = originOf(si, id, r.pid, w);
      (into[name] ||= {})[how] = (into[name][how] || 0) + r.pts;
      if (!kings.includes(name)) return;
      const c = core.get(`${id}:${r.pid}`) || { name, id, pid: r.pid, by: {}, pts: 0 };
      c.by[how] = (c.by[how] || 0) + r.pts;
      c.pts += r.pts;
      core.set(`${id}:${r.pid}`, c);
    };
    out.built = {};
    if (x) for (const [w, d] of weeks) if (regular.has(w)) for (const r of d.rows) if (r.on && owner.has(r.team) && !noValue(r.pos)) tally(out.built, r.team, r, w);
    out.players = [...agg.values()].map((a) => [a.owner, a.name, a.pos, a.starts, round2(a.pts), round2(a.best), a.bestWeek, a.boom, a.bust]);

    // Playoffs: who scored for the teams still alive, and how title teams
    // came by the points that won it.
    const bracket = playoffGames(s.e, cfg, (pid) => skip(info(pid).pos));
    out.playoffs = bracket;
    if (weeks.size) {
      const perf = new Map();
      const built = {};
      const best = (w, id) => (weeks.has(w) ? round2(bestLineup(weeks.get(w).rows.filter((r) => r.team === id), slots)) : null);
      for (const g of bracket.games) {
        if (sleeper) for (const [k, id, own] of [["la", g.a, g.xa || g.pa], ["lb", g.b, g.xb || g.pb]]) g[k] = g.weeks.slice(0, own.length).map((w, i) => Math.max(own[i], best(w, id) ?? 0));
        if (g.sacko || g.live) continue;
        for (const id of [g.a, g.b])
          for (const w of g.weeks)
            for (const r of weeks.get(w)?.rows || []) {
              if (r.team !== id || !r.on) continue;
              const name = owner.get(id);
              const p = perf.get(`${id}:${r.pid}`) || { name, player: r.name, pos: r.pos, starts: 0, pts: 0, best: 0, week: 0, final: 0 };
              p.starts++;
              p.pts += r.pts;
              if (r.pts > p.best) [p.best, p.week] = [r.pts, w];
              if (g.depth === 0) p.final = 1;
              perf.set(`${id}:${r.pid}`, p);
              if (kings.includes(name) && x && !noValue(r.pos)) tally(built, id, r, w);
            }
      }
      out.playoffs.players = [...perf.values()].map((p) => [p.name, p.player, p.pos, p.starts, round2(p.pts), round2(p.best), p.week, p.final]);
      out.playoffs.built = Object.fromEntries(kings.filter((n) => built[n]).map((n) => [n, Object.fromEntries(Object.entries(built[n]).map(([k, v]) => [k, round2(v)]))]));
    }

    for (const by of Object.values(out.built)) for (const k in by) by[k] = round2(by[k]);
    // The players who carried each champion: [name, position, how, points, price or week].
    out.core = {};
    for (const n of x ? kings : []) {
      const top = [...core.values()].filter((c) => c.name === n).sort((a, b) => b.pts - a.pts).slice(0, 5);
      if (!top.length) continue;
      const auction = s.e.raw.settings?.draftSettings?.type === "AUCTION";
      out.core[n] = top.map((c) => {
        const how = Object.entries(c.by).sort((a, b) => b[1] - a[1])[0][0];
        const pick = x.picks.find((q) => q[2] === c.id && String(q[3]) === c.pid);
        const added = x.adds.filter((a) => a[1] === c.id && String(a[2]) === c.pid).map((a) => a[0]);
        const note = how === "Waivers" ? (added.length ? `week ${Math.max(1, Math.min(...added))}` : null) : pick && how !== "Trades" ? (auction ? `$${pick[4]}` : `round ${pick[1]}`) : null;
        return [info(c.pid).name, info(c.pid).pos, how, round2(c.pts), note];
      });
    }

    if (x) {
      // Waiver pickups, worth what they did as starters for the team that added them.
      const pickups = [];
      // The ledger adds up every pickup: [adds, started, points, gems, share
      // of a season's bidding money, market value gained (Dynasty)].
      const ledger = {};
      const counted = new Map();
      const purse = sleeper ? s.e.raw.league.settings?.waiver_budget : s.e.raw.settings?.acquisitionSettings?.isUsingAcquisitionBudget ? s.e.raw.settings.acquisitionSettings.acquisitionBudget : 0;
      for (const [w, id, pid, bid, at] of [...x.adds].sort((a, b) => a[0] - b[0] || (a[4] ?? 0) - (b[4] ?? 0))) {
        if (!owner.has(id)) continue;
        const p = info(pid);
        // Every add on record: [owner, player, position, week, starts, value, bid,
        // market value gained (Dynasty)]. Kickers and defenses have no value.
        const entry = [owner.get(id), p.name, p.pos, Math.max(1, w), 0, null, bid || 0];
        (out.adds ||= []).push(entry);
        if (skip(p.pos)) continue;
        const t = team(id);
        t.spent += bid;
        if (noValue(p.pos)) continue;
        t.adds++;
        const v = worth(si, Math.max(1, w), id, pid);
        if (v.starts) pickups.push([owner.get(id), p.name, p.pos, w, v.starts, round2(v.value)]);
        const k = `${id}:${pid}`;
        if (!counted.has(k)) counted.set(k, { seen: new Set(), value: 0, starts: 0 });
        const c = counted.get(k);
        const more = worth(si, Math.max(1, w), id, pid, c.seen);
        c.value += more.value;
        c.starts += more.starts;
        entry[4] = more.starts;
        entry[5] = round2(more.value);
        moves.push({ entry, w, id, pid, year });
        const l = (ledger[owner.get(id)] ||= [0, 0, 0, 0, 0, 0]);
        l[0]++;
        l[2] += more.value;
        if (purse) l[4] += bid / purse;
        if (market && at) {
          entry[7] = round2(market.player(whenPlayerLeft(id, pid, at)?.at ?? Date.now(), pid) - market.player(at, pid));
          l[5] += entry[7];
        }
      }
      for (const [k, c] of counted) {
        const l = ledger[owner.get(Number(k.split(":")[0]))];
        if (c.starts) l[1]++;
        if (c.value >= 30) l[3]++;
      }
      for (const l of Object.values(ledger)) for (const i of [2, 4, 5]) l[i] = round2(l[i]);
      out.waivers = ledger;
      const once = new Map();
      for (const p of pickups) {
        const k = `${p[0]}|${p[1]}`;
        if (!once.has(k) || once.get(k)[5] < p[5]) once.set(k, p);
      }
      out.pickups = [...once.values()].sort((a, b) => b[5] - a[5]).slice(0, 40);

      // Trades.
      if (sleeper && market) out.trades = x.trades.map((t) => dynastyTrade(t, si, year));

      // Draft: total season points for each pick, whoever he ended up helping.
      if (!sleeper) {
        const total = new Map();
        for (const [, d] of weeks) for (const r of d.rows) total.set(r.pid, (total.get(r.pid) || 0) + r.pts);
        out.auction = s.e.raw.settings?.draftSettings?.type === "AUCTION";
        // Season points of the best player outside the league's lineups, by
        // position: with 37 receivers started a week, the 38th best receiver.
        out.base = {};
        const all = [...weeks.values()].flatMap((d) => d.rows);
        const posOf = new Map(all.map((r) => [r.pid, r.pos]));
        for (const pos of new Set(posOf.values())) {
          const spots = Math.round(all.filter((r) => r.on && r.pos === pos).length / weeks.size);
          const ranked = [...total].filter(([pid]) => posOf.get(pid) === pos).map((e) => e[1]).sort((a, b) => b - a);
          out.base[pos] = ranked[Math.min(ranked.length - 1, spots)] ?? 0;
        }
        // A player his own manager dropped by the end of week 3 is worth nothing to
        // him, whatever he cost and wherever the player ended up.
        const cut = new Map();
        for (const [w, team, pid] of x.drops || []) if (w <= CUT_WEEK) cut.set(team + ":" + pid, Math.max(1, Math.min(w, cut.get(team + ":" + pid) ?? w)));
        for (const [no, rd, id, pid, bid] of x.picks) {
          if (!owner.has(id)) continue;
          const p = info(pid);
          out.draft.push([owner.get(id), p.name, p.pos, rd, no, bid, weeks.size ? round2(total.get(String(pid)) || 0) : null, null, ...((out.auction || allSnake) && cut.has(id + ":" + pid) ? [cut.get(id + ":" + pid)] : [])]);
        }
        out.budget = s.e.raw.settings?.draftSettings?.auctionBudget || 200;
      }
    }
    for (const t of Object.values(out.teams)) for (const k of ["act", "opt"]) t[k] = round2(t[k]);
    bySeason.set(year, out);
  });

  // Auction edge: price each auction again knowing how the season went. Every
  // player bought is worth $1, and the rest of the money spent at his position is
  // shared out by points above the best player outside the league's lineups. Edge
  // is that worth minus what was paid. Early drops are worth $0, and the money
  // spent on them is shared out with the rest.
  const priced = {};
  for (const o of bySeason.values()) {
    if (!o.auction) continue;
    o.prices = {};
    const graded = o.draft.filter((p) => p[6] != null);
    for (const pos of new Set(graded.map((p) => p[2]))) {
      const same = graded.filter((p) => p[2] === pos);
      const kept = same.filter((p) => p[8] == null);
      const above = (p) => Math.max(0, p[6] - (o.base[pos] ?? 0));
      const money = same.reduce((n, p) => n + p[5], 0) - kept.length;
      const value = kept.reduce((n, p) => n + above(p), 0);
      if (value) {
        o.prices[pos] = money / value;
        const sum = (priced[pos] ||= [0, 0]);
        sum[0] += money;
        sum[1] += value;
      }
      for (const p of same) p[7] = (p[8] == null ? Math.round(1 + (value ? (money * above(p)) / value : 0)) : 0) - p[5];
    }
  }

  // The price of a point above replacement, by position. Years without an auction
  // use the average across the league's auctions, so every trade is in dollars.
  const cash = !sleeper && Object.keys(priced).length > 0;
  if (cash) for (const o of bySeason.values()) o.rate = Object.fromEntries(Object.entries(priced).map(([pos, v]) => [pos, o.prices?.[pos] ?? v[0] / v[1]]));

  // Waiver pickups in the ESPN leagues, in the same unit as their trades: what a
  // player did, started or not, from the pickup until his manager dropped him.
  // One traded away counts to the end of the season, because the trade is charged
  // for him from then on. Picked up twice, no week counts twice.
  if (!sleeper) seasons.forEach(({ x, weeks, year }) => {
    if (!x || !weeks.size) return;
    const out = bySeason.get(year);
    const pickups = new Map();
    const counted = new Set();
    for (const l of Object.values(out.waivers || {})) l[2] = l[3] = 0;
    for (const { entry, w, id, pid } of moves.filter((m) => m.year === year)) {
      const k = `${id}:${pid}`;
      const pos = entry[2];
      let held = false;
      let sold = false;
      let value = 0;
      entry[4] = 0;
      for (const [n, d] of weeks) {
        if (n < w) continue;
        const mine = d.on.get(k);
        if (!sold && d.teams.has(id) && !mine) {
          if (!held && n <= w + 1) continue; // arrives next week
          sold = held && x.trades.some((t) => t.week >= w && t.week <= n && t.items.some((i) => i[0] === id && String(i[2]) === String(pid)));
          if (!sold) break;
        }
        if (mine) held = true;
        if (!held || counted.has(`${k}:${n}`)) continue;
        counted.add(`${k}:${n}`);
        value += (d.rows.find((r) => r.pid === String(pid))?.pts ?? 0) - (out.base[pos] ?? 0) / weeks.size;
        if (mine?.on) entry[4]++;
      }
      value = Math.max(0, value);
      entry[5] = cash ? Math.round(value * (out.rate[pos] ?? 0)) : round2(value);
      const l = out.waivers[entry[0]];
      l[2] += entry[5];
      if (entry[5] >= (cash ? GEM_DOLLARS : GEM_POINTS)) l[3]++;
      // One line a player and manager, his best stint.
      if ((entry[5] || entry[4]) && !(pickups.get(k)?.[5] >= entry[5])) pickups.set(k, entry.slice(0, 6));
    }
    for (const l of Object.values(out.waivers || {})) l[2] = round2(l[2]);
    out.pickups = [...pickups.values()].sort((a, b) => b[5] - a[5]).slice(0, 40);
  });

  // Trades in the ESPN leagues, judged once every season's prices are known.
  const after = (si, week, team, pid) => (sleeper ? worth(si, week, team, pid) : restOfSeason(si, week, pid));
  seasons.forEach(({ x, owner, year }, si) => {
    if (!x || (sleeper && market)) return;
    const out = bySeason.get(year);
    for (const t of x.trades) {
      const sides = new Map();
      const side = (id) => {
        if (!sides.has(id)) sides.set(id, { owner: owner.get(id) || "?", got: [], v: 0, gave: 0 });
        return sides.get(id);
      };
      for (const id of t.teams || []) side(id);
      for (const [from, to, pid] of t.items) {
        const p = info(pid);
        const v = noValue(p.pos) ? { value: 0, starts: 0 } : after(si, Math.max(1, t.week), to, pid);
        side(to).got.push([p.name, p.pos, round2(v.value), v.starts]);
        side(to).v += v.value;
        if (from != null) side(from).gave += v.value;
      }
      // Draft slots swapped before an ESPN draft, judged by who was taken there.
      for (const [from, to, overall] of t.slots || []) {
        const made = x.picks.find((p) => p[0] === overall);
        const p = info(made?.[3]);
        const v = !made || noValue(p.pos) ? { value: 0, starts: 0 } : after(si, 1, to, made[3]);
        side(to).got.push([made ? `Pick ${overall}: ${p.name}` : `Pick ${overall}`, "Pick", round2(v.value), v.starts]);
        side(to).v += v.value;
        side(from).gave += v.value;
      }
      for (const [from, to, text] of t.also || []) {
        side(from);
        (side(to).also ||= []).push(text);
      }
      for (const [from, to, season, rd, orig] of t.picks || []) {
        const di = seasons.findIndex((q) => q.year === season);
        const whose = orig !== from && owner.get(orig) ? ` (${owner.get(orig)}'s)` : "";
        const label = `${season} round ${rd}${whose}`;
        const made = di >= 0 ? seasons[di].x?.picks.find((p) => p[1] === rd && p[5] === orig) : null;
        if (!made) {
          side(to).got.push([label, "Pick", null, 0]);
          continue;
        }
        const p = info(made[3]);
        const v = noValue(p.pos) ? { value: 0, starts: 0 } : after(di, 1, made[2], made[3]);
        side(to).got.push([`${label}: ${p.name}`, "Pick", round2(v.value), v.starts, ...(made[2] === to ? [] : [1])]);
        side(to).v += v.value;
        side(from).gave += v.value;
      }
      const arr = [...sides.values()].map((q) => ({ owner: q.owner, got: q.got.sort((a, b) => (b[2] ?? 0) - (a[2] ?? 0)), v: round2(q.v), net: round2(q.v - q.gave), ...(q.also ? { also: q.also } : {}) }));
      arr.sort((a, b) => b.net - a.net);
      out.trades.push({ year, week: t.week, at: t.at, how: t.how, sides: arr, swing: round2(arr.length > 1 ? arr[0].net : 0), ...(cash ? { cash } : {}) });
    }
  });

  // Snake draft edge. In a league that only drafts this way it works like the
  // auction: worth, in season points above the best player outside the league's
  // lineups, minus what the pick cost. A pick costs what the position usually
  // turned out to be worth there, scaled so each year's costs at a position add up
  // to what its players were worth. Early drops are worth nothing.
  const snake = [...bySeason.values()].filter((o) => !o.auction).map((o) => ({ o, rows: o.draft.filter((p) => p[6] != null) }));
  const worthOf = (o, p) => (p[8] == null ? Math.max(0, p[6] - (o.base[p[2]] ?? 0)) : 0);
  for (const pos of new Set(snake.flatMap(({ rows }) => rows.map((p) => p[2])))) {
    const years = snake.map(({ o, rows }) => ({ o, rows: rows.filter((p) => p[2] === pos) }));
    const line = fit(years.flatMap(({ o, rows }) => rows.map((p) => [Math.log(p[4]), allSnake ? worthOf(o, p) : p[6]])));
    if (!line) continue;
    const usual = (p) => Math.max(0, line(Math.log(p[4])));
    for (const { o, rows } of years) {
      if (!allSnake) {
        // Drafts from before a league's first auction: points above the usual return.
        for (const p of rows) p[7] = round2(p[6] - usual(p));
        continue;
      }
      const costs = rows.reduce((n, p) => n + usual(p), 0);
      const scale = costs ? rows.reduce((n, p) => n + worthOf(o, p), 0) / costs : 0;
      for (const p of rows) {
        p[7] = round2(worthOf(o, p) - usual(p) * scale);
        p[8] ??= null;
        p[9] = round2(worthOf(o, p));
      }
    }
  }

  const nemesis = {};
  for (const n of against.values()) if (!nemesis[n.foe] || nemesis[n.foe][2] < n.pts) nemesis[n.foe] = [n.name, n.pos, round2(n.pts), n.games];

  const result = { bySeason, nemesis };
  if (sleeper) result.dynasty = deriveDynasty(seasons, info, skip, worth, sleeperPlayers, market);
  return result;
}

function deriveDynasty(seasons, info, skip, worth, db, market) {
  const now = seasons.at(-1);
  const { owner, x, e } = now;
  const age = (pid) => {
    const b = db?.[pid]?.born;
    return b ? (Date.now() - Date.parse(b)) / (365.25 * 864e5) : null;
  };
  const mean = (v) => (v.length ? round2(v.reduce((a, b) => a + b, 0) / v.length) : null);
  const teams = {};
  for (const r of e.raw.rosters) {
    const name = owner.get(r.roster_id);
    if (!name) continue;
    const all = (r.players || []).filter((p) => !skip(info(p).pos));
    // Regulars: players started in at least a third of this season's weeks.
    const starts = new Map();
    const pts = new Map();
    for (const d of now.weeks.values())
      for (const q of d.rows)
        if (q.team === r.roster_id && q.on) {
          starts.set(q.pid, (starts.get(q.pid) || 0) + 1);
          pts.set(q.pid, (pts.get(q.pid) || 0) + q.pts);
        }
    const regulars = all.filter((p) => (starts.get(p) || 0) >= now.weeks.size / 3);
    const ages = (l) => l.map(age).filter((a) => a != null);
    const byPos = {};
    for (const pos of ["QB", "RB", "WR", "TE"]) byPos[pos] = mean(ages(all.filter((p) => info(p).pos === pos)));
    // Longest held: how many weeks in a row, back through earlier seasons.
    const tenure = all
      .map((pid) => {
        let n = 0;
        for (const s of [...seasons].reverse())
          for (const d of [...s.weeks.values()].reverse()) {
            if (!d.on.has(`${r.roster_id}:${pid}`)) return [info(pid).name, info(pid).pos, n];
            n++;
          }
        return [info(pid).name, info(pid).pos, n];
      })
      .sort((a, b) => b[2] - a[2]);
    const first = seasons[0].weeks.values().next().value;
    const originals = first.rows.filter((q) => q.team === r.roster_id);
    const kept = originals.filter((q) => all.includes(q.pid)).length;
    const core = all
      .filter((p) => age(p) != null && age(p) < 25 && (starts.get(p) || 0) >= 3)
      .map((p) => [info(p).name, info(p).pos, round2(age(p)), round2(pts.get(p) / starts.get(p)), starts.get(p)])
      .sort((a, b) => b[3] - a[3])
      .slice(0, 5);
    teams[name] = {
      age: mean(ages(all)),
      starterAge: mean(ages(regulars)),
      byPos,
      longest: tenure.slice(0, 5),
      kept: originals.length ? round2(kept / originals.length) : null,
      core,
      picks: [],
    };
  }
  // Future picks: everyone starts with their own, then traded ones move.
  const rounds = e.raw.league.settings?.draft_rounds || 4;
  const moved = new Map((x?.tradedPicks || []).map(([season, rd, orig, to]) => [`${season}:${rd}:${orig}`, to]));
  for (let y = now.year + 1; y <= now.year + 3; y++)
    for (let rd = 1; rd <= rounds; rd++)
      for (const orig of owner.keys()) {
        const holder = moved.get(`${y}:${rd}:${orig}`) ?? orig;
        teams[owner.get(holder)]?.picks.push([y, rd, holder === orig ? null : owner.get(orig)]);
      }
  const rookies = [];
  seasons.forEach((s, i) => {
    if (!s.x || s.x.startup) return;
    for (const [no, rd, id, pid] of s.x.picks) {
      const p = info(pid);
      const v = worth(i, 1, id, pid);
      let points = 0;
      let starts = 0;
      for (const d of s.weeks.values()) {
        const r = d.on.get(`${id}:${pid}`);
        if (r?.on) {
          points += r.pts;
          starts++;
        }
      }
      // What the slot was worth on draft day, and what the player is worth now,
      // whoever has him: a good pick stays a good pick after he is traded.
      const paid = market && s.x.draftAt ? market.pick(s.x.draftAt, s.year, rd, no) : null;
      const value = paid == null ? null : market.player(Date.now(), pid);
      rookies.push([s.year, s.owner.get(id), p.name, p.pos, rd, no, starts, round2(points), round2(v.value), paid, value]);
    }
  });
  return { year: now.year, teams, rookies };
}
