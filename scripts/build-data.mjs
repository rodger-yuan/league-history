// Builds the site data for every league in leagues.config.json.
// Run with: node scripts/build-data.mjs
//
//   data/archive/<league>/<year>.json   the permanent archive: the full raw
//                                       API responses for that season plus the
//                                       normalized teams and weekly scores
//   data/leagues.json                   champions and records, computed from
//                                       the archive only
//
// A finished season is fetched once and never again, so the archive survives
// even if Sleeper or ESPN later drop the history. A season that can't be
// fetched keeps its last archived copy.
//
// Private ESPN leagues need your own ESPN session cookies. Put them in
// .espn-cookies.json (gitignored) as {"espn_s2": "...", "swid": "{...}"} or in
// the ESPN_S2 / ESPN_SWID environment variables.

import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collectExtras, deriveExtras } from "./extras.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = resolve(root, "data/leagues.json");
const TOP_N = 5;

const round2 = (n) => Math.round(n * 100) / 100;

// A manager's display name from the config. Usually a plain name; when a team
// changed hands it is { name, from: { 2025: "New name" } }, where each year is
// the first season the new name applies.
function managerName(cfg, id, year) {
  const m = cfg.managers?.[id];
  if (m == null || typeof m === "string") return m ?? null;
  let name = m.name ?? null;
  for (const y of Object.keys(m.from || {}).map(Number).sort((a, b) => a - b)) if (year >= y) name = m.from[y];
  return name;
}
const readJson = async (p) => {
  try {
    return JSON.parse(await readFile(p, "utf8"));
  } catch {
    return null;
  }
};

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json", ...headers } });
  if (!res.ok) {
    const err = new Error(`${res.status} for ${url.split("?")[0]}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// ---------------------------------------------------------------------------
// Shared shape. Each adapter returns seasons like:
//   { year, complete, regularSeasonComplete, champion, runnerUp,
//     teams: [{ id, team, owner, wins, losses, ties, points }],   (regular season)
//     weeks: [{ week, id, points, oppId, oppPoints }] }           (regular season)
// ---------------------------------------------------------------------------

// Teams the config names as co-champions of a season ("coChampions": { "2022": ["Josh"] }).
function coChampionTeams(cfg, s) {
  const names = cfg.coChampions?.[s.year] || [];
  return s.teams.filter((t) => t.id !== s.champion && names.includes(t.owner));
}

function summarize(seasons, cfg = {}) {
  const champions = [];
  const seasonRows = [];
  const weekRows = [];

  for (const s of seasons) {
    const byId = new Map(s.teams.map((t) => [t.id, t]));
    const label = (id) => {
      const t = byId.get(id);
      if (!t) return null;
      const games = t.wins + t.losses + t.ties;
      return {
        owner: t.owner || t.team,
        record: games ? fmtRecord(t) : null,
        points: games ? round2(t.points) : null,
      };
    };
    champions.push({
      year: s.year,
      inProgress: !s.complete,
      champion: s.champion != null ? label(s.champion) : null,
      runnerUp: s.runnerUp != null ? label(s.runnerUp) : null,
      ...(s.details?.[s.champion] ? { detail: s.details[s.champion] } : {}),
    });
    // Co-champions named in the config share the title, marked with an asterisk.
    const shared = s.champion != null ? coChampionTeams(cfg, s) : [];
    if (shared.length)
      champions.at(-1).co = shared.map((t) => ({ ...label(t.id), asterisk: true, ...(s.details?.[t.id] ? { detail: s.details[t.id] } : {}) }));

    if (s.regularSeasonComplete) {
      for (const t of s.teams) {
        const games = t.wins + t.losses + t.ties;
        if (!games) continue;
        seasonRows.push({
          year: s.year,
          owner: t.owner || t.team,
          record: fmtRecord(t),
          pct: (t.wins + t.ties / 2) / games,
          points: round2(t.points),
          perGame: round2(t.points / games),
          ...(t.maxPoints != null ? { maxPoints: round2(t.maxPoints), maxPerGame: round2(t.maxPoints / games) } : {}),
        });
      }
    }
    for (const w of s.weeks) {
      const t = byId.get(w.id);
      const o = byId.get(w.oppId);
      weekRows.push({
        year: s.year,
        week: w.week,
        owner: t?.owner || t?.team || "Unknown",
        points: round2(w.points),
        opponent: o?.owner || o?.team || null,
        oppPoints: w.oppPoints != null ? round2(w.oppPoints) : null,
        ...(w.max != null ? { maxPoints: round2(w.max) } : {}),
      });
    }
  }

  // Which title this was for the manager: 1 for a first, 2 for a second, and so on.
  const titles = new Map();
  for (const c of [...champions].sort((a, b) => a.year - b.year)) {
    if (!c.champion) continue;
    for (const who of [c.champion, ...(c.co || [])]) {
      titles.set(who.owner, (titles.get(who.owner) || 0) + 1);
      who.titleNumber = titles.get(who.owner);
    }
  }

  const sackos = seasons
    .filter((s) => s.sacko != null)
    .map((s) => {
      const t = s.teams.find((x) => x.id === s.sacko);
      return { year: s.year, owner: t?.owner || t?.team || "Unknown", ...(s.details?.[s.sacko] ? { detail: s.details[s.sacko] } : {}) };
    })
    .sort((a, b) => b.year - a.year);
  const sackoCount = new Map();
  for (const x of [...sackos].reverse()) {
    sackoCount.set(x.owner, (sackoCount.get(x.owner) || 0) + 1);
    x.number = sackoCount.get(x.owner);
  }

  // Trade King: most trades completed in a season, shared when tied. Only for
  // leagues that ask for it, from the first year they name.
  const tradeKings = [];
  if (cfg.tradeKing) {
    for (const s of seasons) {
      if (s.year < (cfg.tradeKing.from || 0) || !s.regularSeasonComplete) continue;
      const most = Math.max(0, ...s.teams.map((t) => t.trades || 0));
      if (!most) continue;
      for (const t of s.teams) if (t.trades === most) tradeKings.push({ year: s.year, owner: t.owner || t.team, trades: most });
    }
    tradeKings.sort((a, b) => b.year - a.year);
  }

  const top = (rows, cmp) => [...rows].sort(cmp).slice(0, TOP_N);
  const strip = ({ pct, ...r }) => r;
  // Low-scoring records can be limited to seasons since a scoring change (lowScoringFrom).
  const lowOk = (r) => r.year >= (cfg.lowScoringFrom || 0);
  // Low-scoring records can rank by max points (the best possible lineup)
  // rather than what was actually started, so tanking a lineup doesn't count.
  const useMax = Boolean(cfg.lowScoringUsesMax);
  const low = (r, maxKey, key) => (useMax && r[maxKey] != null ? r[maxKey] : r[key]);
  const tag = (r) => (useMax && r.maxPoints != null ? { ...r, basis: "max" } : r);
  return {
    seasons: seasons.map((s) => s.year).sort(),
    // Everyone in the league as of its latest season, so the boards can show
    // managers who have never won (or never finished last) too.
    managers: [...new Set(([...seasons].sort((a, b) => b.year - a.year)[0]?.teams || []).map((t) => t.owner).filter(Boolean))].sort(),
    champions: champions.sort((a, b) => b.year - a.year),
    sackos,
    ...(cfg.tradeKing ? { tradeKings } : {}),
    records: {
      bestRecord: top(seasonRows, (a, b) => b.pct - a.pct || b.points - a.points).map(strip),
      worstRecord: top(seasonRows, (a, b) => a.pct - b.pct || a.points - b.points).map(strip),
      // Ranked by the weekly average, so seasons of different lengths compare fairly.
      mostSeasonPoints: top(seasonRows, (a, b) => b.perGame - a.perGame).map(strip),
      leastSeasonPoints: top(seasonRows.filter(lowOk), (a, b) => low(a, "maxPerGame", "perGame") - low(b, "maxPerGame", "perGame")).map(strip).map(tag),
      mostWeekPoints: top(weekRows, (a, b) => b.points - a.points),
      leastWeekPoints: top(weekRows.filter(lowOk), (a, b) => low(a, "maxPoints", "points") - low(b, "maxPoints", "points")).map(tag),
    },
  };
}

const fmtRecord = (t) => `${t.wins}-${t.losses}${t.ties ? `-${t.ties}` : ""}`;

// ---------------------------------------------------------------------------
// Sleeper
// ---------------------------------------------------------------------------

const SLEEPER = "https://api.sleeper.app/v1";
// Sleeper's full player list (about 5 MB), trimmed to name, position and NFL team.
let sleeperDb;
async function loadSleeperDb() {
  if (sleeperDb !== undefined) return sleeperDb;
  const cache = resolve(root, ".cache/sleeper-players.json");
  const cached = await readJson(cache);
  if (cached && Date.now() - cached.at < 7 * 864e5) return (sleeperDb = cached.players);
  try {
    const all = await getJson(`${SLEEPER}/players/nfl`);
    const players = {};
    for (const [id, p] of Object.entries(all)) {
      players[id] = {
        name: p.full_name || `${p.first_name || ""} ${p.last_name || ""}`.trim() || id,
        // Two-way players are listed at their defensive spot; use the fantasy one.
        pos: [p.position, ...(p.fantasy_positions || [])].find((x) => ["QB", "RB", "WR", "TE", "K", "DEF"].includes(x)) || p.position || null,
        team: p.team || null,
        born: p.birth_date || null,
      };
    }
    await mkdir(dirname(cache), { recursive: true });
    await writeFile(cache, JSON.stringify({ at: Date.now(), players }));
    return (sleeperDb = players);
  } catch {
    return (sleeperDb = cached?.players ?? null);
  }
}

// Every player who has started a game in this league, saved in the archive
// (data/archive/<league>/players.json) so names survive without Sleeper.
const leaguePlayers = new Map();
async function playersFor(cfg, ids) {
  const file = resolve(root, "data/archive", cfg.key, "players.json");
  if (!leaguePlayers.has(cfg.key)) leaguePlayers.set(cfg.key, (await readJson(file)) || {});
  const known = leaguePlayers.get(cfg.key);
  const missing = [...ids].filter((id) => id && id !== "0" && !known[id]);
  if (missing.length) {
    const db = await loadSleeperDb();
    let added = 0;
    for (const id of missing) {
      if (db?.[id]) {
        known[id] = db[id];
        added++;
      }
    }
    if (added) {
      await mkdir(dirname(file), { recursive: true });
      const sorted = Object.fromEntries(Object.entries(known).sort(([x], [y]) => x.localeCompare(y, "en", { numeric: true })));
      await writeFile(file, JSON.stringify(sorted, null, 1));
    }
  }
  return known;
}

const SLEEPER_NOTE_KDEF =
  "Regular-season games only. Kicker and defense points are removed from point totals, since those roster spots were cut in 2026.";

// Completed trades for a Sleeper league-year, slimmed to who and when. Sleeper
// files offseason trades under week 1 of the season they lead into.
async function fetchSleeperTrades(id) {
  const rounds = await Promise.all(
    Array.from({ length: 18 }, (_, i) => getJson(`${SLEEPER}/league/${id}/transactions/${i + 1}`).catch(() => [])),
  );
  return rounds
    .flat()
    .filter((t) => t?.type === "trade" && t.status === "complete")
    .map((t) => ({ id: t.transaction_id, week: t.leg, at: t.status_updated, roster_ids: t.roster_ids }))
    .sort((a, b) => a.at - b.at);
}

async function fetchSleeperRaw(id, state) {
  const league = await getJson(`${SLEEPER}/league/${id}`);
  const [users, rosters, winners_bracket, losers_bracket] = await Promise.all([
    getJson(`${SLEEPER}/league/${id}/users`),
    getJson(`${SLEEPER}/league/${id}/rosters`),
    getJson(`${SLEEPER}/league/${id}/winners_bracket`).catch(() => []),
    getJson(`${SLEEPER}/league/${id}/losers_bracket`).catch(() => []),
  ]);
  const isCurrent = String(league.season) === String(state.season) && league.status !== "complete";
  const through = isCurrent ? Math.min(state.week, 18) : 18;
  const matchups = {};
  const all = await Promise.all(
    Array.from({ length: through }, (_, i) => getJson(`${SLEEPER}/league/${id}/matchups/${i + 1}`).catch(() => [])),
  );
  all.forEach((entries, i) => {
    if (entries?.length) matchups[i + 1] = entries;
  });
  // completedWeek: the last week that had fully finished when this was fetched.
  const trades = await fetchSleeperTrades(id);
  return { league, users, rosters, winners_bracket, losers_bracket, matchups, trades, completedWeek: isCurrent ? state.week - 1 : 18 };
}

async function sleeperToSeason(raw, cfg) {
  const { league, users, rosters } = raw;
  const userById = new Map(users.map((u) => [u.user_id, u]));
  const playoffStart = league.settings?.playoff_week_start || 15;
  const complete = league.status === "complete";
  const lastWeek = Math.min(playoffStart - 1, raw.completedWeek ?? 18);

  const hasKDef = (league.roster_positions || []).some((p) => p === "K" || p === "DEF");
  // Everyone rostered, not just starters: max points needs the bench too.
  const starterIds = new Set(Object.values(raw.matchups || {}).flatMap((week) => week.flatMap((e) => [...(e.starters || []), ...(e.players || [])])));
  const players = await playersFor(cfg, starterIds);
  const isKDef = (id) => players[id]?.pos === "K" || players[id]?.pos === "DEF";
  const drop = cfg.excludeKickerAndDefense && hasKDef ? { has: isKDef } : null;

  const teams = new Map(
    rosters.map((r) => {
      const u = userById.get(r.owner_id);
      return [
        r.roster_id,
        {
          id: r.roster_id,
          team: u?.metadata?.team_name || (u ? `Team ${u.display_name}` : `Roster ${r.roster_id}`),
          ownerId: r.owner_id ?? null,
          owner: managerName(cfg, r.owner_id, Number(raw.league.season)) ?? u?.display_name ?? null,
          wins: 0,
          losses: 0,
          ties: 0,
          points: 0,
        },
      ];
    }),
  );

  // Max points: the best lineup the roster could have started that week.
  // Fixed positions are filled first, then FLEX, then SUPER_FLEX, each with
  // the highest scorer left. (Checked against Sleeper's own season figure.)
  const FLEX = { FLEX: ["RB", "WR", "TE"], SUPER_FLEX: ["QB", "RB", "WR", "TE"], REC_FLEX: ["WR", "TE"], WRRB_FLEX: ["RB", "WR"] };
  const slots = (league.roster_positions || []).filter((p) => p !== "BN" && !(drop && (p === "K" || p === "DEF")));
  const slotOrder = [...slots.filter((p) => !FLEX[p]), ...slots.filter((p) => FLEX[p] && p !== "SUPER_FLEX"), ...slots.filter((p) => p === "SUPER_FLEX")];
  const maxPoints = (e) => {
    const pool = Object.entries(e.players_points || {}).sort((a, b) => b[1] - a[1]);
    const used = new Set();
    let total = 0;
    for (const slot of slotOrder) {
      const ok = FLEX[slot] || [slot];
      const pick = pool.find(([pid]) => !used.has(pid) && ok.includes(players[pid]?.pos));
      if (!pick) continue;
      used.add(pick[0]);
      total += pick[1];
    }
    return total;
  };

  if (raw.trades) {
    for (const t of teams.values()) t.trades = 0;
    for (const tr of raw.trades) for (const rid of tr.roster_ids || []) if (teams.has(rid)) teams.get(rid).trades++;
  }

  const weeks = [];
  for (let week = 1; week <= lastWeek; week++) {
    const byMatch = new Map();
    for (const e of raw.matchups[week] || []) {
      if (e.matchup_id == null) continue;
      let pts = e.points ?? 0;
      if (drop) {
        (e.starters || []).forEach((pid, idx) => {
          if (drop.has(pid)) pts -= e.starters_points?.[idx] ?? e.players_points?.[pid] ?? 0;
        });
      }
      if (!byMatch.has(e.matchup_id)) byMatch.set(e.matchup_id, []);
      byMatch.get(e.matchup_id).push({ id: e.roster_id, official: e.points ?? 0, pts, max: maxPoints(e) });
    }
    for (const pair of byMatch.values()) {
      if (pair.length !== 2) continue;
      const [a, b] = pair;
      if (a.official === 0 && b.official === 0) continue; // unplayed
      for (const [me, opp] of [[a, b], [b, a]]) {
        const t = teams.get(me.id);
        if (!t) continue;
        // Win/loss follows the official score; point totals follow the adjusted one.
        if (me.official > opp.official) t.wins++;
        else if (me.official < opp.official) t.losses++;
        else t.ties++;
        t.points += me.pts;
        t.maxPoints = (t.maxPoints || 0) + me.max;
        weeks.push({ week, id: me.id, points: me.pts, max: me.max, oppId: opp.id, oppPoints: opp.pts });
      }
    }
  }

  const final = (raw.winners_bracket || []).find((m) => m.p === 1);
  // The Sacko: the loser of the losers bracket. Sleeper runs it as a toilet
  // bowl, where the team that loses each game is the one that "advances", so
  // its bracket records that team as `w`. The game for position 1 decides it.
  const sackoGame = (raw.losers_bracket || []).find((m) => m.p === 1);
  const sackoId = sackoGame?.w ?? null;
  const ctx = { teams, weeks, players, drop, playoffStart };
  const details = {};
  if (final?.w) details[final.w] = sleeperTeamDetail(raw, final.w, ctx, "winners");
  if (sackoId != null) details[sackoId] = sleeperTeamDetail(raw, sackoId, ctx, "losers");

  return {
    sacko: sackoId,
    details,
    year: Number(league.season),
    complete: complete || Boolean(final?.w),
    regularSeasonComplete: lastWeek >= playoffStart - 1,
    champion: final?.w ?? null,
    runnerUp: final?.w ? final.l : null,
    teams: [...teams.values()],
    weeks,
  };
}

// Shared by both platforms: the regular-season half of a team's detail card.
function seasonLine(me, all, mine, ownerOf) {
  const games = mine.length || 1;
  const place = (cmp) => [...all].sort(cmp).findIndex((t) => t.id === me.id) + 1;
  const best = [...mine].sort((a, b) => b.points - a.points)[0];
  return {
    record: fmtRecord(me),
    points: round2(me.points),
    pointsAgainst: round2(mine.reduce((sum, w) => sum + (w.oppPoints || 0), 0)),
    perGame: round2(me.points / games),
    teams: all.length,
    standing: place((a, b) => b.wins + b.ties / 2 - (a.wins + a.ties / 2) || b.points - a.points),
    scoringRank: place((a, b) => b.points - a.points),
    bestWeek: best ? { week: best.week, points: round2(best.points), opponent: ownerOf(best.oppId) } : null,
  };
}

// One team's season in detail, for the popup: a champion (winners bracket) or
// a Sacko (losers bracket).
function sleeperTeamDetail(raw, id, { teams, weeks, players, drop, playoffStart }, which) {
  const me = teams.get(id);
  const ownerOf = (rid) => teams.get(rid)?.owner || null;
  const all = [...teams.values()];
  const bracket = (which === "winners" ? raw.winners_bracket : raw.losers_bracket) || [];
  const lastRound = Math.max(...bracket.map((m) => m.r), 1);

  // playoff_round_type: 0 = one week per round, 1 = two-week final, 2 = two weeks per round.
  const type = raw.league.settings?.playoff_round_type ?? 0;
  const span = (r) => (type === 2 || (type === 1 && r === lastRound) ? 2 : 1);
  const roundWeeks = (r) => {
    let start = playoffStart;
    for (let i = 1; i < r; i++) start += span(i);
    return Array.from({ length: span(r) }, (_, i) => start + i);
  };
  const scoreIn = (rid, r) => {
    const parts = roundWeeks(r).map((w) => (raw.matchups?.[w] || []).find((e) => e.roster_id === rid)?.points);
    return parts.some((v) => v == null) ? null : round2(parts.reduce((a, b) => a + b, 0));
  };

  // Scores here are the official ones. The result comes from the scores, since
  // Sleeper's losers bracket records the team that lost as the one advancing.
  const playoffs = bracket
    .filter((m) => (m.t1 === id || m.t2 === id) && m.w)
    .sort((a, b) => a.r - b.r)
    .map((m) => {
      const oppId = m.t1 === id ? m.t2 : m.t1;
      const points = scoreIn(id, m.r);
      const oppPoints = scoreIn(oppId, m.r);
      const final = m.r === lastRound;
      return {
        round: which === "winners" ? (final ? "Final" : m.r === lastRound - 1 ? "Semifinal" : `Round ${m.r}`) : final ? "Sacko final" : `Round ${m.r}`,
        opponent: ownerOf(oppId),
        points,
        oppPoints,
        won: points != null && oppPoints != null ? points > oppPoints : which === "winners" ? m.w === id : m.w !== id,
      };
    });

  // Points scored while in the starting lineup, regular season and playoffs.
  const lastWeek = roundWeeks(lastRound).at(-1);
  const totals = new Map();
  for (const [week, entries] of Object.entries(raw.matchups || {})) {
    if (Number(week) > lastWeek) continue;
    const e = entries.find((x) => x.roster_id === id);
    (e?.starters || []).forEach((pid, i) => {
      if (!pid || pid === "0" || drop?.has(pid)) return;
      const t = totals.get(pid) || { points: 0, starts: 0 };
      t.points += e.starters_points?.[i] ?? e.players_points?.[pid] ?? 0;
      t.starts++;
      totals.set(pid, t);
    });
  }
  const topPlayers = [...totals.entries()]
    .sort((a, b) => b[1].points - a[1].points)
    .slice(0, 6)
    .map(([pid, t]) => ({ name: players[pid]?.name || `Player ${pid}`, position: players[pid]?.pos || null, points: round2(t.points) }));

  return {
    ...seasonLine(me, all, weeks.filter((w) => w.id === id), ownerOf),
    bracket: which,
    playoffs,
    topPlayers,
    playersNote: "Points scored while in the starting lineup, playoffs included.",
  };
}

const analytics = [];
const moves = {};
function analyticsSeason(e, cfg, more) {
  const s = e.season;
  const raw = e.raw;
  const owner = (id) => s.teams.find((t) => t.id === id)?.owner ?? null;
  const pct = (t) => (t.wins + t.ties / 2) / Math.max(1, t.wins + t.losses + t.ties);
  const ranked = [...s.teams].sort((a, b) => pct(b) - pct(a) || b.points - a.points);
  const espnSeed = new Map((raw.teams || []).map((t) => [t.id, t.playoffSeed]));
  // Sleeper seeds on wins, then official points, which include any kickers and
  // defenses the standings here leave out.
  const official = (r) => (r.settings?.fpts || 0) + (r.settings?.fpts_decimal || 0) / 100;
  const sleeperSeed = new Map(
    cfg.platform === "sleeper"
      ? [...(raw.rosters || [])]
          .sort((a, b) => b.settings.wins + (b.settings.ties || 0) / 2 - (a.settings.wins + (a.settings.ties || 0) / 2) || official(b) - official(a))
          .map((r, i) => [r.roster_id, i + 1])
      : [],
  );
  const playoffTeams =
    cfg.platform === "sleeper" ? raw.league?.settings?.playoff_teams : raw.settings?.scheduleSettings?.playoffTeamCount;
  const games = [];
  const best = (w, id) => {
    const own = s.weeks.find((g) => g.week === w && g.id === id)?.max;
    return own != null ? round2(own) : (more?.max[w]?.[id] ?? null);
  };
  for (const w of s.weeks)
    if (w.id < w.oppId) games.push([w.week, w.id, w.oppId, round2(w.points), round2(w.oppPoints), best(w.week, w.id), best(w.week, w.oppId)]);
  return {
    year: s.year,
    complete: s.complete,
    regularDone: s.regularSeasonComplete,
    champion: owner(s.champion),
    runnerUp: owner(s.runnerUp),
    ...(cfg.coChampions?.[e.year] ? { co: cfg.coChampions[e.year] } : {}),
    sacko: owner(s.sacko),
    teams: ranked.map((t, i) => {
      const seed = (cfg.platform === "espn" ? espnSeed : sleeperSeed).get(t.id) || i + 1;
      return {
        id: t.id,
        owner: t.owner || t.team,
        w: t.wins,
        l: t.losses,
        t: t.ties,
        pf: round2(t.points),
        seed,
        playoff: Boolean(s.regularSeasonComplete && playoffTeams && seed <= playoffTeams),
        trades: t.trades ?? null,
      };
    }),
    games,
    players: more?.players ?? [],
    lineups: more?.teams ?? {},
    pickups: more?.pickups ?? [],
    waivers: more?.waivers ?? {},
    built: more?.built ?? {},
    core: more?.core ?? {},
    playoffs: more?.playoffs ?? { games: [], byes: [] },
    trades: more?.trades ?? [],
    draft: more?.draft ?? [],
    auction: more?.auction ?? false,
    budget: more?.budget ?? null,
  };
}

// Walks the league back through previous_league_id. Finished seasons already in
// the archive are read from disk instead of the API.
async function collectSleeper(cfg, archive) {
  const state = await getJson(`${SLEEPER}/state/nfl`);
  const byLeagueId = new Map([...archive.values()].map((e) => [e.raw?.league?.league_id, e]));
  const fresh = [];
  let name = cfg.name;
  let id = cfg.leagueId;
  while (id) {
    const have = byLeagueId.get(id);
    let raw;
    if (have?.season?.complete) raw = have.raw;
    else {
      raw = await fetchSleeperRaw(id, state);
      fresh.push({ year: Number(raw.league.season), raw, season: await sleeperToSeason(raw, cfg) });
    }
    name ||= raw.league.name;
    const prev = raw.league.previous_league_id;
    id = prev && prev !== "0" ? prev : null;
  }
  return { name, fresh, notes: cfg.excludeKickerAndDefense ? SLEEPER_NOTE_KDEF : "Regular-season games only." };
}

// ---------------------------------------------------------------------------
// ESPN
// ---------------------------------------------------------------------------

const ESPN = "https://lm-api-reads.fantasy.espn.com/apis/v3/games";
const ESPN_VIEWS = "view=mTeam&view=mMatchupScore&view=mSettings&view=mStatus&view=mStandings&view=mRoster";
const ESPN_POSITIONS = { 1: "QB", 2: "RB", 3: "WR", 4: "TE", 5: "K", 16: "DST" };

// The roster view is huge, so only each player's name, position and season
// total are kept, as raw.rosters.
function slimRosters(d, year) {
  if (!(d.teams || []).some((t) => t.roster)) return d;
  d.rosters = d.teams.map((t) => ({
    teamId: t.id,
    players: (t.roster?.entries || []).map((e) => {
      const p = e.playerPoolEntry?.player || {};
      const total = (p.stats || []).find((x) => x.seasonId === year && x.statSourceId === 0 && x.statSplitTypeId === 0);
      return {
        id: e.playerId,
        name: p.fullName,
        positionId: p.defaultPositionId,
        proTeamId: p.proTeamId,
        lineupSlotId: e.lineupSlotId,
        points: total ? round2(total.appliedTotal || 0) : null,
      };
    }),
  }));
  for (const t of d.teams) delete t.roster;
  return d;
}

function espnTeamDetail(d, id, teams, weeks) {
  const me = teams.get(id);
  const ownerOf = (tid) => teams.get(tid)?.owner || null;
  const games = (d.schedule || []).filter(
    (m) => m.home && m.away && m.playoffTierType && m.playoffTierType !== "NONE" && m.winner && m.winner !== "UNDECIDED",
  );
  const mine = games.filter((m) => m.home.teamId === id || m.away.teamId === id).sort((a, b) => a.matchupPeriodId - b.matchupPeriodId);
  const inWinners = mine.some((m) => m.playoffTierType === "WINNERS_BRACKET");
  const rounds = [...new Set(games.filter((m) => m.playoffTierType === "WINNERS_BRACKET").map((m) => m.matchupPeriodId))].sort((a, b) => a - b);
  const names = ["Final", "Semifinal", "Quarterfinal"];
  const playoffs = mine.map((m) => {
    const home = m.home.teamId === id;
    const us = home ? m.home : m.away;
    const them = home ? m.away : m.home;
    const fromEnd = rounds.length - 1 - rounds.indexOf(m.matchupPeriodId);
    return {
      round: m.playoffTierType === "WINNERS_BRACKET" ? names[fromEnd] || `Round ${rounds.indexOf(m.matchupPeriodId) + 1}` : "Consolation",
      opponent: ownerOf(them.teamId),
      points: round2(us.totalPoints ?? 0),
      oppPoints: round2(them.totalPoints ?? 0),
      won: m.winner === (home ? "HOME" : "AWAY"),
    };
  });
  const roster = (d.rosters || []).find((r) => r.teamId === id);
  const topPlayers = [...(roster?.players || [])]
    .filter((p) => p.points != null && p.name)
    .sort((a, b) => b.points - a.points)
    .slice(0, 6)
    .map((p) => ({ name: p.name, position: ESPN_POSITIONS[p.positionId] || null, points: p.points }));
  return {
    ...seasonLine(me, [...teams.values()], weeks.filter((w) => w.id === id), ownerOf),
    bracket: inWinners ? "winners" : "consolation",
    playoffs,
    topPlayers,
    playersNote: "Full-season points for the players on the roster at the end of the year.",
  };
}

async function espnHeaders() {
  const file = (await readJson(resolve(root, ".espn-cookies.json"))) || {};
  const s2 = process.env.ESPN_S2 || file.espn_s2;
  const swid = process.env.ESPN_SWID || file.swid;
  return s2 && swid ? { Cookie: `espn_s2=${s2}; SWID=${swid}` } : {};
}

async function espnSeason(cfg, year, headers) {
  const game = cfg.game || "ffl";
  try {
    try {
      return await getJson(`${ESPN}/${game}/seasons/${year}/segments/0/leagues/${cfg.leagueId}?${ESPN_VIEWS}`, headers);
    } catch (err) {
      if (err.status === 401) throw err;
      // Seasons before 2018 only exist on the history endpoint.
      const arr = await getJson(`${ESPN}/${game}/leagueHistory/${cfg.leagueId}?seasonId=${year}&${ESPN_VIEWS}`, headers);
      if (!Array.isArray(arr) || !arr[0]) throw err;
      return arr[0];
    }
  } catch (err) {
    // Fallback: a season saved by hand from a signed-in browser, as
    // .espn-import/<leagueId>/<year>.json (the same JSON the API returns).
    const local = await readJson(resolve(root, `.espn-import/${cfg.leagueId}/${year}.json`));
    if (local) return local;
    throw err;
  }
}

function espnToSeason(d, year, cfg = {}) {
  const members = new Map((d.members || []).map((m) => [m.id, m]));
  // The league creator can be listed as primary owner of a second team that a
  // co-owner actually ran. When one account is primary on two teams, the team
  // that has a co-owner goes to that co-owner.
  const primaryCount = new Map();
  for (const t of d.teams || []) if (t.primaryOwner) primaryCount.set(t.primaryOwner, (primaryCount.get(t.primaryOwner) || 0) + 1);
  const ownerId = (t) => {
    const co = (t.owners || []).find((o) => o !== t.primaryOwner);
    if (t.primaryOwner && primaryCount.get(t.primaryOwner) > 1 && co) return co;
    return t.primaryOwner || (t.owners || [])[0] || null;
  };
  const ownerName = (t) => {
    const named = managerName(cfg, ownerId(t), year);
    if (named) return named;
    const m = members.get(ownerId(t));
    if (!m) return null;
    const firstName = (m.firstName || "").trim();
    const lastName = (m.lastName || "").trim();
    if (!firstName) return m.displayName || null;
    const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
    return lastName ? `${cap(firstName)} ${lastName.charAt(0).toUpperCase()}.` : cap(firstName);
  };
  const teams = new Map(
    (d.teams || []).map((t) => [
      t.id,
      {
        id: t.id,
        team: (t.name || `${t.location || ""} ${t.nickname || ""}`).replace(/\s+/g, " ").trim() || `Team ${t.id}`,
        ownerId: ownerId(t),
        owner: ownerName(t),
        wins: 0,
        losses: 0,
        ties: 0,
        points: 0,
        finalRank: t.rankCalculatedFinal || 0,
        trades: t.transactionCounter?.trades ?? null,
      },
    ]),
  );

  const regCount = d.settings?.scheduleSettings?.matchupPeriodCount ?? Infinity;
  const isRegular = (m) =>
    m.playoffTierType ? m.playoffTierType === "NONE" : m.matchupPeriodId <= regCount;
  const schedule = d.schedule || [];
  const weeks = [];
  let regularUndecided = 0;
  let anyUndecided = 0;

  for (const m of schedule) {
    if (!m.home || !m.away) continue; // bye
    const decided = m.winner && m.winner !== "UNDECIDED";
    if (!decided) {
      anyUndecided++;
      if (isRegular(m)) regularUndecided++;
      continue;
    }
    if (!isRegular(m)) continue;
    const h = { id: m.home.teamId, pts: m.home.totalPoints ?? 0 };
    const a = { id: m.away.teamId, pts: m.away.totalPoints ?? 0 };
    for (const [me, opp] of [[h, a], [a, h]]) {
      const t = teams.get(me.id);
      if (!t) continue;
      if (me.pts > opp.pts) t.wins++;
      else if (me.pts < opp.pts) t.losses++;
      else t.ties++;
      t.points += me.pts;
      weeks.push({ week: m.matchupPeriodId, id: me.id, points: me.pts, oppId: opp.id, oppPoints: opp.pts });
    }
  }

  // Old seasons can come back without a schedule; fall back to ESPN's own totals.
  if (!weeks.length) {
    for (const t of d.teams || []) {
      const o = t.record?.overall;
      const mine = teams.get(t.id);
      if (!o || !mine) continue;
      Object.assign(mine, { wins: o.wins || 0, losses: o.losses || 0, ties: o.ties || 0, points: o.pointsFor || 0 });
    }
  }

  const list = [...teams.values()];
  const ranked = list.some((t) => t.finalRank > 0);
  const complete = ranked && anyUndecided === 0;
  const regularDone = regularUndecided === 0 && list.some((t) => t.wins + t.losses + t.ties > 0);
  // The Sacko: worst regular-season record, with fewest points as the tiebreaker.
  const played = list.filter((t) => t.wins + t.losses + t.ties > 0);
  const pct = (t) => (t.wins + t.ties / 2) / (t.wins + t.losses + t.ties);
  const sacko = regularDone && played.length ? [...played].sort((a, b) => pct(a) - pct(b) || a.points - b.points)[0].id : null;
  const champion = complete ? list.find((t) => t.finalRank === 1)?.id ?? null : null;
  const details = {};
  const shared = list.filter((t) => (cfg.coChampions?.[year] || []).includes(t.owner)).map((t) => t.id);
  for (const id of new Set([champion, sacko, ...shared])) if (id != null) details[id] = espnTeamDetail(d, id, teams, weeks);
  return {
    sacko,
    details,
    year,
    complete,
    regularSeasonComplete: regularUndecided === 0 && list.some((t) => t.wins + t.losses + t.ties > 0),
    champion: complete ? list.find((t) => t.finalRank === 1)?.id ?? null : null,
    runnerUp: complete ? list.find((t) => t.finalRank === 2)?.id ?? null : null,
    teams: list,
    weeks,
  };
}

// [2014, 2015, 2016, 2018] -> "2014–2016, 2018"
function yearRanges(years) {
  const ys = [...years].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < ys.length; i++) {
    let j = i;
    while (ys[j + 1] === ys[j] + 1) j++;
    out.push(j > i ? `${ys[i]}–${ys[j]}` : `${ys[i]}`);
    i = j;
  }
  return out.join(", ");
}

// The archive is public, so managers' surnames are cut to an initial before saving.
function trimNames(d) {
  for (const m of d.members || []) {
    if (m.lastName) m.lastName = m.lastName.trim().charAt(0).toUpperCase();
    delete m.notificationSettings;
  }
  return d;
}

async function collectEspn(cfg, archive) {
  const headers = await espnHeaders();
  const now = new Date();
  // The NFL season year rolls over in late summer.
  let year = now.getMonth() >= 7 ? now.getFullYear() : now.getFullYear() - 1;
  let current;
  for (let tries = 0; tries < 3 && !current; tries++) {
    try {
      current = await espnSeason(cfg, year, headers);
    } catch (err) {
      if (err.status === 401) throw err;
      year--;
    }
  }
  if (!current) throw new Error("league not found");

  const years = [...new Set([year, ...(current.status?.previousSeasons || [])])].sort((a, b) => b - a);
  const fresh = [];
  const locked = [];
  for (const y of years) {
    if (archive.get(y)?.season?.complete) continue;
    try {
      const raw = slimRosters(trimNames(y === year ? current : await espnSeason(cfg, y, headers)), y);
      fresh.push({ year: y, raw, season: espnToSeason(raw, y, cfg) });
    } catch (err) {
      // ESPN's "viewable to public" switch doesn't open every past season;
      // the rest stay members-only (401, or 404 before 2018) and need the cookies.
      if (!archive.has(y)) locked.push(y);
      console.warn(`  ${cfg.name || cfg.leagueId} ${y}: skipped (${err.status === 401 ? "private" : err.message})`);
    }
  }
  let notes = "Regular-season games only.";
  if (locked.length) {
    notes += ` Not loaded yet because ESPN keeps them private: ${yearRanges(locked)}.`;
  }
  return { name: cfg.name || current.settings?.name, fresh, notes };
}

// ---------------------------------------------------------------------------

const ARCHIVE = resolve(root, "data/archive");

async function loadArchive(key) {
  const dir = resolve(ARCHIVE, key);
  const entries = new Map();
  for (const f of await readdir(dir).catch(() => [])) {
    if (!/^\d{4}\.json$/.test(f)) continue;
    const e = await readJson(resolve(dir, f));
    if (e?.season) entries.set(e.year, e);
  }
  return { entries, meta: (await readJson(resolve(dir, "meta.json"))) || {} };
}

const config = await readJson(resolve(root, "leagues.config.json"));
const out = [];

for (const cfg of config.leagues) {
  const { entries, meta } = await loadArchive(cfg.key);
  const base = { key: cfg.key, platform: cfg.platform, ...(cfg.trophy ? { trophy: cfg.trophy } : {}) };
  let name = cfg.name || meta.name || `ESPN League ${cfg.leagueId ?? ""}`.trim();
  let problem = null;

  if (!cfg.leagueId) problem = { message: "League ID not added yet." };
  else {
    try {
      const got = cfg.platform === "sleeper" ? await collectSleeper(cfg, entries) : await collectEspn(cfg, entries);
      name = got.name || name;
      const dir = resolve(ARCHIVE, cfg.key);
      await mkdir(dir, { recursive: true });
      for (const f of got.fresh) {
        const entry = { year: f.year, platform: cfg.platform, leagueId: cfg.leagueId, fetchedAt: new Date().toISOString(), season: f.season, raw: f.raw };
        // Skip the write when nothing but the timestamp would change, to keep git history quiet.
        const old = entries.get(f.year);
        if (!old || JSON.stringify([old.season, old.raw]) !== JSON.stringify([f.season, f.raw])) {
          await writeFile(resolve(dir, `${f.year}.json`), JSON.stringify(entry));
        }
        entries.set(f.year, old && JSON.stringify([old.season, old.raw]) === JSON.stringify([f.season, f.raw]) ? old : entry);
      }
      const nextMeta = { name, platform: cfg.platform, leagueId: cfg.leagueId, notes: got.notes };
      if (JSON.stringify(nextMeta) !== JSON.stringify(meta)) await writeFile(resolve(dir, "meta.json"), JSON.stringify(nextMeta, null, 1));
      Object.assign(meta, nextMeta);
      console.log(`✓ ${name}: fetched ${got.fresh.length} season(s), ${entries.size} archived`);
    } catch (err) {
      problem = {
        message: err.status === 401 ? "This league's history hasn't been loaded yet." : `Couldn't load this league (${err.message}).`,
      };
      console.warn(`! ${name}: ${err.message}${entries.size ? "; using the archive" : ""}`);
    }
  }

  // Re-derive every season from its raw data, so a change to the config (a
  // manager's name, say) reaches finished seasons too.
  for (const e of entries.values()) {
    let touched = false;
    if (cfg.platform === "espn" && !e.raw.rosters) {
      const saved = await readJson(resolve(root, `.espn-import/${cfg.leagueId}/${e.year}.rosters.json`));
      if (saved) {
        e.raw.rosters = saved;
        touched = true;
      }
    }
    if (cfg.platform === "sleeper" && !e.raw.trades && cfg.tradeKing) {
      try {
        e.raw.trades = await fetchSleeperTrades(e.raw.league.league_id);
        touched = true;
      } catch {}
    }
    const season = cfg.platform === "sleeper" ? await sleeperToSeason(e.raw, cfg) : espnToSeason(e.raw, e.year, cfg);
    if (touched || JSON.stringify(season) !== JSON.stringify(e.season)) {
      e.season = season;
      await writeFile(resolve(ARCHIVE, cfg.key, `${e.year}.json`), JSON.stringify(e));
    }
  }

  // firstSeason leaves earlier years in the archive but out of the site.
  const counted = [...entries.values()].filter((e) => e.year >= (cfg.firstSeason ?? 0));
  if (counted.length) {
    const updatedAt = [...entries.values()].map((e) => e.fetchedAt).sort().at(-1);
    out.push({ ...base, name, ...summarize(counted.map((e) => e.season), cfg), notes: meta.notes || "Regular-season games only.", status: "ok", updatedAt });
    // Drafts, trades and weekly lineups, for the analytics page.
    const extras = await collectExtras(root, cfg, new Map([...entries].filter(([y]) => y >= (cfg.firstSeason ?? 0))), cfg.platform === "espn" ? await espnHeaders() : {});
    const more = deriveExtras(cfg, counted, extras, cfg.platform === "sleeper" ? await loadSleeperDb() : null);
    moves[cfg.key] = Object.fromEntries([...more.bySeason].filter(([, o]) => o.adds?.length).map(([year, o]) => [year, o.adds]));
    analytics.push({
      key: cfg.key,
      name,
      averagesFrom: cfg.analyticsAveragesFrom ?? null,
      lowFrom: cfg.lowScoringFrom ?? null,
      lowUsesMax: Boolean(cfg.lowScoringUsesMax),
      nemesis: more.nemesis,
      dynasty: more.dynasty ?? null,
      seasons: counted.map((e) => analyticsSeason(e, cfg, more.bySeason.get(e.year))).sort((a, b) => b.year - a.year),
    });
  } else {
    out.push({ ...base, name, status: "pending", message: problem?.message || "No seasons found." });
  }
}

// The analytics page works everything out in the browser from this compact
// file: each season's teams and every regular-season game.
const ANALYTICS_OUT = resolve(root, "data/analytics.json");
const analyticsBody = JSON.stringify({ leagues: analytics });
if ((await readFile(ANALYTICS_OUT, "utf8").catch(() => "")) !== analyticsBody) {
  await writeFile(ANALYTICS_OUT, analyticsBody);
  console.log(`Wrote ${ANALYTICS_OUT}`);
}

// Every waiver add, loaded only when someone opens the Moves page.
const MOVES_OUT = resolve(root, "data/moves.json");
const movesBody = JSON.stringify(moves);
if ((await readFile(MOVES_OUT, "utf8").catch(() => "")) !== movesBody) {
  await writeFile(MOVES_OUT, movesBody);
  console.log(`Wrote ${MOVES_OUT}`);
}

const body = JSON.stringify({ leagues: out }, null, 1);
const before = await readJson(OUT);
if (!before || JSON.stringify({ leagues: before.leagues }, null, 1) !== body) {
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), leagues: out }, null, 1));
  console.log(`Wrote ${OUT}`);
} else console.log("No changes.");
