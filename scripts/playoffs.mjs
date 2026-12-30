// Every playoff matchup of a season in one shape for both platforms.
//
//   { games: [{depth, sacko, a, b, weeks, pa, pb, won, live}], byes: [team] }
//
// `depth` counts back from the final (0 final, 1 semifinal, 2 quarterfinal).
// `pa`/`pb` are the official points per week; `xa`/`xb` leave out kickers and
// defenses, where the league's stats do and it makes a difference. `won` is the winning team, or null while the
// matchup is live or when the title was shared. Consolation games are left out;
// `sacko` marks Sleeper's losers bracket, which decides last place.
const round2 = (n) => Math.round(n * 100) / 100;

export function playoffGames(entry, cfg, isKickerOrDefense = () => false) {
  const { raw, year, season } = entry;
  const shared = Boolean(cfg.coChampions?.[year]);
  return cfg.platform === "sleeper" ? sleeper(raw, season, shared, cfg.excludeKickerAndDefense ? isKickerOrDefense : () => false) : espn(raw, shared);
}

function espn(raw, shared) {
  const list = (raw.schedule || []).filter((m) => m.playoffTierType === "WINNERS_BRACKET");
  const rounds = [...new Set(list.map((m) => m.matchupPeriodId))].sort((a, b) => a - b);
  const total = Math.ceil(Math.log2(raw.settings?.scheduleSettings?.playoffTeamCount || 4));
  const periods = raw.settings?.scheduleSettings?.matchupPeriods || {};
  const games = [];
  const byes = [];
  for (const m of list) {
    const depth = total - 1 - rounds.indexOf(m.matchupPeriodId);
    if (!m.home || !m.away) {
      byes.push((m.home || m.away).teamId);
      continue;
    }
    const weeks = [...(periods[m.matchupPeriodId] || [m.matchupPeriodId])].sort((a, b) => a - b);
    const live = !m.winner || m.winner === "UNDECIDED";
    const by = (t) => {
      const p = t.pointsByScoringPeriod || {};
      const each = weeks.filter((w) => p[w] != null).map((w) => round2(p[w]));
      // Trust the total when the weeks do not add up to it.
      return Math.abs(each.reduce((n, v) => n + v, 0) - (t.totalPoints || 0)) < 0.05 ? each : [round2(t.totalPoints || 0)];
    };
    games.push({ depth, a: m.home.teamId, b: m.away.teamId, weeks, pa: by(m.home), pb: by(m.away), won: live || (shared && depth === 0) ? null : m.winner === "HOME" ? m.home.teamId : m.away.teamId, ...(live ? { live } : {}) });
  }
  return { games, byes };
}

function sleeper(raw, season, shared, skip) {
  const start = raw.league.settings?.playoff_week_start || 15;
  // 0: a week per round, 1: a two-week final, 2: two weeks per round.
  const type = raw.league.settings?.playoff_round_type ?? 0;
  const games = [];
  for (const [bracket, sacko] of [[raw.winners_bracket || [], false], [raw.losers_bracket || [], true]]) {
    const last = Math.max(1, ...bracket.map((m) => m.r));
    for (const m of bracket) {
      if (m.t1 == null || m.t2 == null || (m.p != null && m.p !== 1)) continue; // third-place games
      const span = (r) => (type === 2 || (type === 1 && r === last) ? 2 : 1);
      let from = start;
      for (let r = 1; r < m.r; r++) from += span(r);
      const weeks = Array.from({ length: span(m.r) }, (_, i) => from + i);
      const live = !m.w;
      const read = (id, w, all) => {
        const e = (raw.matchups?.[w] || []).find((x) => x.roster_id === id);
        if (!e || (live && w > (raw.completedWeek ?? 18))) return null;
        const drop = all ? 0 : (e.starters || []).reduce((n, pid, i) => n + (skip(pid) ? (e.starters_points?.[i] ?? 0) : 0), 0);
        return round2(e.points - drop);
      };
      const by = (id, all) => weeks.map((w) => read(id, w, all)).filter((v) => v != null);
      const sum = (v) => v.reduce((n, x) => n + x, 0);
      const [pa, pb, xa, xb] = [by(m.t1, true), by(m.t2, true), by(m.t1), by(m.t2)];
      // The losers bracket names the loser as advancing, so go by the score.
      const official = sum(pa) > sum(pb) ? m.t1 : m.t2;
      games.push({ depth: last - m.r, ...(sacko ? { sacko } : {}), a: m.t1, b: m.t2, weeks, pa, pb, ...(String([xa, xb]) === String([pa, pb]) ? {} : { xa, xb }), won: live || (shared && m.r === last) ? null : sacko ? official : m.w, ...(live ? { live } : {}) });
    }
  }
  return { games, byes: [] };
}
