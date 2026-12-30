// Advanced analytics — managers, seasons and records, worked out in the
// browser from data/analytics.json (every team and regular-season game).
import { unlock } from "./gate.js?v=dev";

const ACCENTS = [
  ["#8f7dff", "#36d6c3"],
  ["#ff6b4a", "#ffb347"],
  ["#37d67a", "#4aa8ff"],
];

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
const num = (n, d = 2) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct3 = (p) => (p >= 1 ? "1.000" : p.toFixed(3).replace(/^0/, ""));
const signed = (n) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${num(Math.abs(n))}`;
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const rec = (w, l, t) => `${w}-${l}${t ? `-${t}` : ""}`;
const winPct = (w, l, t) => (w + l + t ? (w + t / 2) / (w + l + t) : 0);
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// ---------- Crunching ----------

// One row per team per game, with everything the pages ask about.
function crunch(league) {
  const rows = [];
  const seasons = league.seasons.map((s) => {
    const owner = new Map(s.teams.map((t) => [t.id, t.owner]));
    const byWeek = new Map();
    for (const [week, a, b, pa, pb] of s.games) {
      const game = { year: s.year, week, a: owner.get(a), b: owner.get(b), pa, pb };
      for (const [me, opp, pts, against] of [
        [game.a, game.b, pa, pb],
        [game.b, game.a, pb, pa],
      ]) {
        const row = { year: s.year, week, owner: me, opp, pts, against, margin: pts - against, game };
        rows.push(row);
        if (!byWeek.has(week)) byWeek.set(week, []);
        byWeek.get(week).push(row);
      }
    }
    // Per week: who topped the league, the median, and what each score was
    // "worth" against everyone (expected wins).
    for (const list of byWeek.values()) {
      const top = Math.max(...list.map((r) => r.pts));
      const mid = median(list.map((r) => r.pts));
      for (const r of list) {
        r.high = r.pts === top;
        r.aboveMedian = r.pts > mid;
        const beat = list.filter((o) => o !== r && o.pts < r.pts).length;
        const tied = list.filter((o) => o !== r && o.pts === r.pts).length;
        r.xw = list.length > 1 ? (beat + tied / 2) / (list.length - 1) : 0;
      }
    }
    const teams = s.teams.map((t) => {
      const mine = rows.filter((r) => r.year === s.year && r.owner === t.owner);
      const pa = mine.reduce((n, r) => n + r.against, 0);
      const g = t.w + t.l + t.t;
      const xw = mine.reduce((n, r) => n + r.xw, 0);
      return {
        ...t,
        year: s.year,
        g,
        pa,
        pct: winPct(t.w, t.l, t.t),
        avg: g ? t.pf / g : 0,
        avgPa: g ? pa / g : 0,
        xw,
        luck: t.w + t.t / 2 - xw,
        highs: mine.filter((r) => r.high).length,
        winsBelow: mine.filter((r) => r.margin > 0 && !r.aboveMedian).length,
        lossesAbove: mine.filter((r) => r.margin < 0 && r.aboveMedian).length,
      };
    });
    return { ...s, teams, byWeek };
  });
  const current = new Set(seasons[0]?.teams.map((t) => t.owner));
  const names = [...new Set(seasons.flatMap((s) => s.teams.map((t) => t.owner)))];
  const managers = names
    .map((name) => careerOf(name, seasons, rows, league, current.has(name)))
    .sort((a, b) => b.active - a.active || a.name.localeCompare(b.name));
  return { ...league, seasons, rows, managers };
}

function streaks(games) {
  let best = { W: null, L: null };
  let run = null;
  for (const r of games) {
    const kind = r.margin > 0 ? "W" : r.margin < 0 ? "L" : "T";
    if (run && run.kind === kind) {
      run.n++;
      run.to = r;
    } else run = { kind, n: 1, from: r, to: r };
    if (kind !== "T" && (!best[kind] || run.n > best[kind].n)) best[kind] = { ...run };
  }
  return best;
}

function careerOf(name, seasons, rows, league, active) {
  const teams = seasons.flatMap((s) => s.teams.filter((t) => t.owner === name));
  const games = rows.filter((r) => r.owner === name).sort((a, b) => a.year - b.year || a.week - b.week);
  const sum = (k) => teams.reduce((n, t) => n + (t[k] || 0), 0);
  const w = sum("w");
  const l = sum("l");
  const t = sum("t");
  const pf = sum("pf");
  const pa = sum("pa");
  // Averages can be limited to an era (Big Tone's: since PPR scoring).
  const era = league.averagesFrom ? games.filter((r) => r.year >= league.averagesFrom) : games;
  const avgOf = (list, k) => (list.length ? list.reduce((n, r) => n + r[k], 0) / list.length : 0);
  const h2h = new Map();
  for (const r of games) {
    const o = h2h.get(r.opp) || { opp: r.opp, w: 0, l: 0, t: 0 };
    o[r.margin > 0 ? "w" : r.margin < 0 ? "l" : "t"]++;
    h2h.set(r.opp, o);
  }
  const versus = [...h2h.values()]
    .map((o) => ({ ...o, gp: o.w + o.l + o.t, pct: winPct(o.w, o.l, o.t) }))
    .sort((a, b) => b.gp - a.gp || b.pct - a.pct);
  const done = seasons.filter((s) => s.complete);
  const years = (k) => done.filter((s) => s[k] === name).map((s) => s.year).sort();
  const playoffYears = teams.filter((x) => x.playoff).map((x) => x.year).sort();
  return {
    name,
    slug: slug(name),
    active,
    teams,
    games,
    w,
    l,
    t,
    g: w + l + t,
    pct: winPct(w, l, t),
    pf,
    pa,
    avg: avgOf(era, "pts"),
    avgPa: avgOf(era, "against"),
    careerAvg: avgOf(games, "pts"),
    seasons: teams.length,
    titles: years("champion"),
    runnerUps: years("runnerUp"),
    sackos: years("sacko"),
    playoffYears,
    playoffSeasons: teams.filter((x) => seasons.find((s) => s.year === x.year).regularDone).length,
    trades: teams.some((x) => x.trades != null) ? sum("trades") : null,
    highs: sum("highs"),
    xw: sum("xw"),
    luck: sum("luck"),
    versus,
    streaks: streaks(games),
  };
}

// ---------- Small pieces ----------

const tile = (label, value, sub, cls) =>
  h("div", { class: `tile${cls ? ` ${cls}` : ""}` }, h("dt", {}, label), h("dd", {}, value), sub ? h("p", {}, sub) : null);
const tiles = (...items) => h("dl", { class: "tiles" }, items.filter(Boolean));
const section = (title, note, ...body) =>
  h("section", { class: "block" }, h("h3", {}, title), note ? h("p", { class: "note" }, note) : null, body);
const gameLine = (r) =>
  `${r.margin > 0 ? "W" : r.margin < 0 ? "L" : "T"} ${num(r.pts)}–${num(r.against)}, ${r.year} Week ${r.week} vs ${r.opp}`;
const matchLine = (g) => {
  const [win, lose, a, b] = g.pa >= g.pb ? [g.a, g.b, g.pa, g.pb] : [g.b, g.a, g.pb, g.pa];
  return `${win} def. ${lose}, Week ${g.week}, ${num(a)}–${num(b)}`;
};

function table(cols, list, { rank = false } = {}) {
  return h(
    "div",
    { class: "table-wrap", tabindex: "0", role: "region", "aria-label": "Table, scrolls sideways" },
    h(
      "table",
      {},
      h("thead", {}, h("tr", {}, rank ? h("th", { class: "n" }, "#") : null, cols.map((c) => h("th", { class: c.num ? "n" : null }, c.label)))),
      h(
        "tbody",
        {},
        list.map((row, i) =>
          h("tr", { class: row._class || null }, rank ? h("td", { class: "n dim" }, i + 1) : null, cols.map((c) => h("td", { class: c.num ? "n" : null }, c.get(row)))),
        ),
      ),
    ),
  );
}

// Record holders: everyone tied for the best value of `by`.
function best(list, by, dir = "max") {
  const usable = list.filter((x) => Number.isFinite(by(x)));
  if (!usable.length) return null;
  const top = dir === "max" ? Math.max(...usable.map(by)) : Math.min(...usable.map(by));
  return { value: top, holders: usable.filter((x) => by(x) === top) };
}
function recordTile(label, found, show, who, detail, note) {
  if (!found) return null;
  const names = [...new Set(found.holders.map(who))];
  const more = found.holders.length > 4 ? ` and ${found.holders.length - 4} more` : "";
  const details = detail ? found.holders.slice(0, 4).map(detail).join("; ") + more : null;
  return h(
    "div",
    { class: "tile" },
    h("dt", {}, label),
    h("dd", {}, show(found.value)),
    h("p", { class: "who" }, names.slice(0, 4).join(", ") + (names.length > 4 ? ` +${names.length - 4}` : "")),
    details ? h("p", {}, details) : null,
    note ? h("p", { class: "fine" }, note) : null,
  );
}

// ---------- Managers ----------

function managerView(L, m, link) {
  const hardware = [
    m.titles.length && `${m.titles.length} championship${m.titles.length > 1 ? "s" : ""} (${m.titles.join(", ")})`,
    m.runnerUps.length && `${m.runnerUps.length} runner-up finish${m.runnerUps.length > 1 ? "es" : ""} (${m.runnerUps.join(", ")})`,
    m.sackos.length && `${m.sackos.length} Sacko${m.sackos.length > 1 ? "s" : ""} (${m.sackos.join(", ")})`,
  ].filter(Boolean);
  const eraNote = L.averagesFrom ? `PPR era, ${L.averagesFrom} on` : null;
  const g = m.games;
  const pick = (list, by, dir) => best(list, by, dir)?.holders[0];
  const wins = g.filter((r) => r.margin > 0);
  const losses = g.filter((r) => r.margin < 0);
  const personal = [
    ["Highest team score", pick(g, (r) => r.pts), (r) => num(r.pts)],
    ["Lowest team score", pick(L.lowFrom ? g.filter((r) => r.year >= L.lowFrom) : g, (r) => r.pts, "min"), (r) => num(r.pts)],
    ["Biggest win", pick(wins, (r) => r.margin), (r) => signed(r.margin)],
    ["Biggest loss", pick(losses, (r) => r.margin, "min"), (r) => signed(r.margin)],
    ["Closest win", pick(wins, (r) => r.margin, "min"), (r) => signed(r.margin)],
    ["Closest loss", pick(losses, (r) => r.margin), (r) => signed(r.margin)],
    ["Highest-scoring loss", pick(losses, (r) => r.pts), (r) => num(r.pts)],
    ["Lowest-scoring win", pick(wins, (r) => r.pts, "min"), (r) => num(r.pts)],
  ];
  const streak = (s) => (s ? tile(s.kind === "W" ? "Longest winning streak" : "Longest losing streak", s.n, `${s.from.year} W${s.from.week} to ${s.to.year} W${s.to.week}`) : null);
  const rivals = m.versus.filter((o) => o.gp >= 3);
  const victim = [...rivals].sort((a, b) => b.pct - a.pct || b.gp - a.gp)[0];
  const nemesis = [...rivals].sort((a, b) => a.pct - b.pct || b.gp - a.gp)[0];
  const finish = (t) => {
    const s = L.seasons.find((x) => x.year === t.year);
    if (!s.complete) return s.regularDone ? "" : "In progress";
    return s.champion === m.name ? "🏆 Champion" : s.runnerUp === m.name ? "Runner-up" : s.sacko === m.name ? "💩 Sacko" : t.playoff ? "Playoffs" : "";
  };
  return [
    h(
      "header",
      { class: "lede" },
      h("h2", {}, m.name, m.active ? null : h("span", { class: "tag" }, "Former")),
      h("p", {}, `${rec(m.w, m.l, m.t)} · ${pct3(m.pct)} win percentage · ${m.seasons} season${m.seasons > 1 ? "s" : ""} · regular season`),
      hardware.length ? h("p", { class: "hardware" }, hardware.join(" · ")) : null,
    ),
    section(
      "Manager summary",
      null,
      tiles(
        tile("Record", rec(m.w, m.l, m.t)),
        tile("Win percentage", pct3(m.pct)),
        tile("Championships", m.titles.length, m.titles.join(", ")),
        tile("Runner-up finishes", m.runnerUps.length, m.runnerUps.join(", ")),
        tile("Sackos", m.sackos.length, m.sackos.join(", ")),
        tile("Playoff appearances", m.playoffYears.length, `of ${m.playoffSeasons} season${m.playoffSeasons === 1 ? "" : "s"}`),
        tile("Last playoff appearance", m.playoffYears.at(-1) ?? "—"),
        m.trades != null ? tile("Career trades", m.trades) : null,
        tile("Weekly high scores", m.highs, "Weeks as the league's top scorer"),
        tile("Expected wins", num(m.xw, 1), `${signed(m.luck)} vs actual`),
        tile("Points for", num(m.pf)),
        tile("Points against", num(m.pa)),
        tile("Point differential", signed(m.pf - m.pa), null, m.pf >= m.pa ? "up" : "down"),
        tile("Average score", num(m.avg), eraNote),
        tile("Average against", num(m.avgPa), eraNote),
      ),
    ),
    section(
      "Head-to-head",
      "Favorite victim and nemesis need at least three meetings.",
      tiles(
        victim ? tile("Favorite victim", victim.opp, `${rec(victim.w, victim.l, victim.t)}, ${pct3(victim.pct)}`, "up") : null,
        nemesis ? tile("Nemesis", nemesis.opp, `${rec(nemesis.w, nemesis.l, nemesis.t)}, ${pct3(nemesis.pct)}`, "down") : null,
        m.versus[0] ? tile("Most played", m.versus[0].opp, `${rec(m.versus[0].w, m.versus[0].l, m.versus[0].t)}, ${pct3(m.versus[0].pct)}`) : null,
      ),
      table(
        [
          { label: "Opponent", get: (o) => link("managers", slug(o.opp), o.opp) },
          { label: "W", num: true, get: (o) => o.w },
          { label: "L", num: true, get: (o) => o.l },
          { label: "T", num: true, get: (o) => o.t || "" },
          { label: "PCT", num: true, get: (o) => pct3(o.pct) },
          { label: "GP", num: true, get: (o) => o.gp },
        ],
        m.versus,
      ),
    ),
    section(
      "Personal records",
      L.lowFrom ? `Lowest team score counts ${L.lowFrom} on.` : null,
      tiles(personal.map(([label, r, show]) => (r ? tile(label, show(r), gameLine(r)) : null)), streak(m.streaks.W), streak(m.streaks.L)),
    ),
    section(
      "Season by season",
      "Regular season only.",
      table(
        [
          { label: "Season", get: (t) => link("seasons", t.year, t.year) },
          { label: "W", num: true, get: (t) => t.w },
          { label: "L", num: true, get: (t) => t.l },
          { label: "PF", num: true, get: (t) => num(t.pf) },
          { label: "AVG", num: true, get: (t) => num(t.avg) },
          { label: "PA", num: true, get: (t) => num(t.pa) },
          { label: "xW", num: true, get: (t) => num(t.xw, 1) },
          { label: "Seed", num: true, get: (t) => t.seed },
          { label: "Finish", get: finish },
        ],
        [...m.teams].sort((a, b) => b.year - a.year),
      ),
    ),
  ];
}

// ---------- Seasons ----------

function seasonView(L, s, link) {
  const games = s.games.map(([week, a, b, pa, pb]) => {
    const o = new Map(s.teams.map((t) => [t.id, t.owner]));
    return { week, a: o.get(a), b: o.get(b), pa, pb, margin: Math.abs(pa - pb), total: pa + pb, hi: Math.max(pa, pb), lo: Math.min(pa, pb) };
  });
  const weekly = [...s.byWeek].map(([week, list]) => ({
    week,
    total: list.reduce((n, r) => n + r.pts, 0),
    margin: list.reduce((n, r) => n + Math.abs(r.margin), 0) / list.length,
  }));
  const total = s.teams.reduce((n, t) => n + t.pf, 0);
  const played = s.teams.reduce((n, t) => n + t.g, 0);
  const hiWeek = best(weekly, (w) => w.total)?.holders[0];
  const tight = best(weekly, (w) => w.margin, "min")?.holders[0];
  const gameTile = (label, found, show) =>
    found ? tile(label, show(found.value), found.holders.slice(0, 3).map(matchLine).join("; ")) : null;
  const decided = games.filter((g) => g.margin > 0);
  const traders = s.teams.some((t) => t.trades) ? best(s.teams, (t) => t.trades ?? NaN) : null;
  return [
    h("header", { class: "lede" }, h("h2", {}, `${s.year} season`, s.complete ? null : h("span", { class: "tag" }, "In progress"))),
    section(
      "Season result",
      null,
      tiles(
        tile("Champion", s.complete && s.champion ? link("managers", slug(s.champion), s.champion) : "—", null, "gold"),
        tile("Runner-up", s.complete && s.runnerUp ? link("managers", slug(s.runnerUp), s.runnerUp) : "—"),
        tile("Sacko", s.sacko && s.regularDone ? link("managers", slug(s.sacko), s.sacko) : "—", null, "down"),
      ),
    ),
    section(
      "Season snapshot",
      "Regular season only.",
      tiles(
        tile("League points", num(total)),
        tile("Avg team score", played ? num(total / played) : "—"),
        hiWeek ? tile("Highest-scoring week", `Week ${hiWeek.week}`, `${num(hiWeek.total)} points`) : null,
        tight ? tile("Tightest week", `Week ${tight.week}`, `${num(tight.margin)} avg margin`) : null,
        traders && traders.value > 0 ? tile("Most trades", traders.value, traders.holders.map((t) => t.owner).join(", ")) : null,
      ),
    ),
    section(
      "Regular season standings",
      "xW is expected wins: what each week's score was worth against the whole league. Luck is wins minus xW.",
      table(
        [
          { label: "Manager", get: (t) => link("managers", slug(t.owner), t.owner) },
          { label: "W", num: true, get: (t) => t.w },
          { label: "L", num: true, get: (t) => t.l },
          { label: "PCT", num: true, get: (t) => pct3(t.pct) },
          { label: "PF", num: true, get: (t) => num(t.pf) },
          { label: "AVG PF", num: true, get: (t) => num(t.avg) },
          { label: "PA", num: true, get: (t) => num(t.pa) },
          { label: "AVG PA", num: true, get: (t) => num(t.avgPa) },
          { label: "xW", num: true, get: (t) => num(t.xw, 1) },
          { label: "Luck", num: true, get: (t) => signed(t.luck) },
        ],
        s.teams.map((t) => ({ ...t, _class: t.playoff ? "in" : null })),
        { rank: true },
      ),
    ),
    section(
      "Games of the year",
      "Regular season only.",
      tiles(
        gameTile("Closest game", best(decided, (g) => g.margin, "min"), (v) => signed(v)),
        gameTile("Biggest winning margin", best(games, (g) => g.margin), (v) => signed(v)),
        gameTile("Highest combined score", best(games, (g) => g.total), num),
        gameTile("Lowest combined score", best(games, (g) => g.total, "min"), num),
        gameTile("Highest losing score", best(decided, (g) => g.lo), num),
        gameTile("Lowest winning score", best(decided, (g) => g.hi, "min"), num),
      ),
    ),
    section(
      "Schedule pain and relief",
      "Wins with a score below that week's median, and losses with a score above it.",
      table(
        [
          { label: "Manager", get: (t) => link("managers", slug(t.owner), t.owner) },
          { label: "Wins below median", num: true, get: (t) => t.winsBelow },
          { label: "Losses above median", num: true, get: (t) => t.lossesAbove },
          { label: "Weekly highs", num: true, get: (t) => t.highs },
          { label: "Expected wins", num: true, get: (t) => num(t.xw, 2) },
        ],
        [...s.teams].sort((a, b) => b.winsBelow - b.lossesAbove - (a.winsBelow - a.lossesAbove) || b.winsBelow - a.winsBelow),
      ),
    ),
  ];
}

// ---------- Records ----------

function recordsView(L, tab) {
  const M = L.managers;
  const active = M.filter((m) => m.active && m.seasons >= 2);
  const teams = L.seasons.filter((s) => s.regularDone).flatMap((s) => s.teams);
  const lowOk = (x) => !L.lowFrom || x.year >= L.lowFrom;
  const lowNote = L.lowFrom ? `Counts ${L.lowFrom} on.` : null;
  const who = (x) => x.name ?? x.owner;
  const yr = (t) => String(t.year);
  const count = (min, max = Infinity) => (m) => m.games.filter((r) => r.pts >= min && r.pts < max).length;
  const marks = [...L.rows.map((r) => r.pts)].sort((a, b) => a - b);
  // Milestones sit at round numbers near this league's own scoring levels.
  const at = (q) => Math.round(marks[Math.floor(q * (marks.length - 1))] / 10) * 10;
  const [big, high, mid, low] = [at(0.98), at(0.85), at(0.5), at(0.12)];

  if (tab === "career")
    return [
      section(
        "Titles and playoffs",
        null,
        tiles(
          recordTile("Most championships", best(M, (m) => m.titles.length), String, who),
          recordTile("Most runner-up finishes", best(M, (m) => m.runnerUps.length), String, who),
          recordTile("Most Sackos", best(M, (m) => m.sackos.length), String, who),
          recordTile("Most playoff appearances", best(M, (m) => m.playoffYears.length), String, who),
        ),
      ),
      section(
        "Career record",
        "Rate records need at least two seasons and exclude former managers. Regular season only.",
        tiles(
          recordTile("Most career wins", best(M, (m) => m.w), String, who),
          recordTile("Most career losses", best(M, (m) => m.l), String, who),
          recordTile("Best career win %", best(active, (m) => m.pct), pct3, who, (m) => rec(m.w, m.l, m.t)),
          recordTile("Worst career win %", best(active, (m) => m.pct, "min"), pct3, who, (m) => rec(m.w, m.l, m.t)),
          recordTile("Most career points", best(M, (m) => m.pf), num, who),
          recordTile("Highest career points/game", best(active, (m) => m.careerAvg), num, who),
          recordTile("Lowest career points/game", best(active, (m) => m.careerAvg, "min"), num, who),
          recordTile("Most weekly high scores", best(M, (m) => m.highs), String, who),
          M.some((m) => m.trades != null) ? recordTile("Most career trades", best(M, (m) => m.trades ?? NaN), String, who) : null,
        ),
      ),
      section(
        "Scoring milestones",
        "Thresholds are set from this league's own scoring.",
        tiles(
          recordTile(`Most ${big}+ point games`, best(M, count(big)), String, who),
          recordTile(`Most ${high}+ point games`, best(M, count(high)), String, who),
          recordTile(`Most ${mid}+ point games`, best(M, count(mid)), String, who),
          recordTile(`Most sub-${low} point games`, best(M, (m) => m.games.filter((r) => r.pts < low && lowOk(r)).length), String, who, null, lowNote),
        ),
      ),
      section(
        "Luck",
        "Expected wins is what a team's weekly scores were worth against the whole league, summed over every season.",
        tiles(
          recordTile("Luckiest career (most wins above expected)", best(M, (m) => m.luck), (v) => num(v), who, (m) => `${m.w} wins vs ${num(m.xw)} expected`),
          recordTile("Unluckiest career (most wins below expected)", best(M, (m) => m.luck, "min"), (v) => num(-v), who, (m) => `${m.w} wins vs ${num(m.xw)} expected`),
        ),
      ),
    ];

  if (tab === "season") {
    const missed = teams.filter((t) => !t.playoff);
    const made = teams.filter((t) => t.playoff);
    return [
      section(
        "Team season records",
        "Regular season only.",
        tiles(
          recordTile("Most wins in a season", best(teams, (t) => t.w), String, who, yr),
          recordTile("Most losses in a season", best(teams, (t) => t.l), String, who, yr),
          recordTile("Highest points/game in a season", best(teams, (t) => t.avg), num, who, yr),
          recordTile("Lowest points/game in a season", best(teams.filter(lowOk), (t) => t.avg, "min"), num, who, yr, lowNote),
          recordTile("Most points in a season", best(teams, (t) => t.pf), num, who, yr),
          recordTile("Most points against in a season", best(teams, (t) => t.pa), num, who, yr),
          recordTile("Most weekly high scores in a season", best(teams, (t) => t.highs), String, who, yr),
        ),
      ),
      teams.some((t) => t.trades)
        ? section("Wheeler-dealers", null, tiles(recordTile("Most trades in a season", best(teams, (t) => t.trades ?? NaN), String, who, yr)))
        : null,
      section(
        "Playoff injustice",
        null,
        tiles(
          recordTile("Most points/game without making the playoffs", best(missed, (t) => t.avg), num, who, yr),
          recordTile("Most wins without making the playoffs", best(missed, (t) => t.w), String, who, yr),
          recordTile("Fewest wins while making the playoffs", best(made, (t) => t.w, "min"), String, who, yr),
          recordTile("Luckiest season (most wins above expected)", best(teams, (t) => t.luck), (v) => num(v), who, (t) => `${t.year}, ${t.w} wins vs ${num(t.xw)} expected`),
          recordTile("Unluckiest season (most wins below expected)", best(teams, (t) => t.luck, "min"), (v) => num(-v), who, (t) => `${t.year}, ${t.w} wins vs ${num(t.xw)} expected`),
        ),
      ),
    ];
  }

  const rows = L.rows;
  const wins = rows.filter((r) => r.margin > 0);
  const losses = rows.filter((r) => r.margin < 0);
  const line = (r) => `${r.year} Week ${r.week} vs ${r.opp}, ${num(r.pts)}–${num(r.against)}`;
  const top = (list, by, n = 10) => [...list].sort(by).slice(0, n);
  return [
    section(
      "Team game records",
      "Regular season only.",
      tiles(
        recordTile("Highest team score", best(rows, (r) => r.pts), num, who, line),
        recordTile("Lowest team score", best(rows.filter(lowOk), (r) => r.pts, "min"), num, who, line, lowNote),
        recordTile("Biggest margin of victory", best(wins, (r) => r.margin), num, who, line),
        recordTile("Closest win", best(wins, (r) => r.margin, "min"), num, who, line),
        recordTile("Highest-scoring loss", best(losses, (r) => r.pts), num, who, line),
        recordTile("Lowest-scoring win", best(wins.filter(lowOk), (r) => r.pts, "min"), num, who, line, lowNote),
        recordTile("Highest combined score", best(wins, (r) => r.pts + r.against), num, (r) => `${r.owner} & ${r.opp}`, line),
      ),
    ),
    section(
      "Top 10 scores",
      null,
      table(
        [
          { label: "Manager", get: (r) => r.owner },
          { label: "Points", num: true, get: (r) => num(r.pts) },
          { label: "Game", get: (r) => `${r.year} Week ${r.week} vs ${r.opp} (${num(r.against)})` },
        ],
        top(rows, (a, b) => b.pts - a.pts),
        { rank: true },
      ),
    ),
  ];
}

// ---------- Page ----------

const root = document.getElementById("analytics");
const only = document.documentElement.dataset.only?.split(",").filter(Boolean);
let leagues = [];

function route() {
  const [key, sec = "managers", item] = decodeURIComponent(location.hash.slice(1)).split("/");
  const L = leagues.find((l) => l.key === key) || leagues[0];
  return { L, sec: ["managers", "seasons", "records"].includes(sec) ? sec : "managers", item };
}
const href = (L, sec, item) => `#${L.key}/${sec}${item != null ? `/${item}` : ""}`;

function render() {
  const { L, sec, item } = route();
  const [a, b] = ACCENTS[L.accent % ACCENTS.length];
  document.documentElement.style.setProperty("--accent", a);
  document.documentElement.style.setProperty("--accent-2", b);
  const link = (s, id, text) => h("a", { href: href(L, s, id) }, text);
  const pills = (list, isOn, to, label, cls = "") =>
    h("nav", { class: `pills ${cls}`, "aria-label": label }, list.map((x) => h("a", { href: to(x), class: x.dim ? "dim" : null, "aria-current": isOn(x) ? "page" : null }, x.text)));

  let picker;
  let body;
  if (sec === "managers") {
    const m = L.managers.find((x) => x.slug === item) || L.managers[0];
    picker = pills(L.managers.map((x) => ({ text: x.name, id: x.slug, dim: !x.active })), (x) => x.id === m.slug, (x) => href(L, sec, x.id), "Managers", "wrap");
    body = managerView(L, m, link);
    document.title = `${m.name} · ${L.name} · Advanced analytics`;
  } else if (sec === "seasons") {
    const s = L.seasons.find((x) => String(x.year) === item) || L.seasons.find((x) => x.regularDone) || L.seasons[0];
    picker = pills(L.seasons.map((x) => ({ text: x.year, id: x.year })), (x) => x.id === s.year, (x) => href(L, sec, x.id), "Seasons", "wrap");
    body = seasonView(L, s, link);
    document.title = `${s.year} · ${L.name} · Advanced analytics`;
  } else {
    const tab = ["career", "season", "game"].includes(item) ? item : "career";
    picker = pills(
      [
        { text: "Career", id: "career" },
        { text: "Season", id: "season" },
        { text: "Game", id: "game" },
      ],
      (x) => x.id === tab,
      (x) => href(L, sec, x.id),
      "Record type",
    );
    body = [h("header", { class: "lede" }, h("h2", {}, "League records")), recordsView(L, tab)];
    document.title = `Records · ${L.name} · Advanced analytics`;
  }

  root.replaceChildren(
    ...[
      leagues.length > 1
        ? pills(leagues.map((l) => ({ text: l.name, id: l.key })), (x) => x.id === L.key, (x) => `#${x.id}/${sec}`, "Leagues", "leagues")
        : h("p", { class: "one-league" }, L.name),
      pills(
        [
          { text: "Managers", id: "managers" },
          { text: "Seasons", id: "seasons" },
          { text: "Records", id: "records" },
        ],
        (x) => x.id === sec,
        (x) => href(L, x.id),
        "Sections",
        "sections",
      ),
      picker,
      h("article", { class: "sheet" }, body),
    ].filter(Boolean),
  );
}

async function boot() {
  try {
    const res = await fetch(new URL("../data/analytics.json", import.meta.url), { cache: "no-cache" });
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    leagues = data.leagues
      .map((l, i) => ({ ...l, accent: i }))
      .filter((l) => !only?.length || only.includes(l.key))
      .map(crunch);
  } catch (err) {
    console.error(err);
    root.replaceChildren(h("p", { class: "note" }, "The analytics could not be loaded. Try again in a moment."));
    return;
  }
  addEventListener("hashchange", () => {
    render();
    scrollTo({ top: 0 });
  });
  render();
}

await unlock();
boot();
