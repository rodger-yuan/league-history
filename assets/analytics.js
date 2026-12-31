// Advanced analytics — managers, seasons and records, worked out in the
// browser from data/analytics.json (every team and regular-season game).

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
const isChamp = (x, name) => x.champion === name || Boolean(x.co?.includes(name));

function crunch(league) {
  const rows = [];
  const seasons = league.seasons.map((s) => {
    const owner = new Map(s.teams.map((t) => [t.id, t.owner]));
    const byWeek = new Map();
    for (const [week, a, b, pa, pb, ma, mb] of s.games) {
      const game = { year: s.year, week, a: owner.get(a), b: owner.get(b), pa, pb };
      for (const [me, opp, pts, against, max] of [
        [game.a, game.b, pa, pb, ma],
        [game.b, game.a, pb, pa, mb],
      ]) {
        // `low` is what low-scoring records rank by: max points for Dynasty.
        const row = { year: s.year, week, owner: me, opp, pts, against, max, low: league.lowUsesMax && max != null ? max : pts, margin: pts - against, game };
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
        lowAvg: mine.length ? mine.reduce((n, r) => n + r.low, 0) / mine.length : 0,
        lineup: s.lineups[t.owner] || null,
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
    lowAvg: avgOf(games, "low"),
    spread: Math.sqrt(avgOf(games.map((r) => ({ d: (r.pts - avgOf(games.filter((q) => q.year === r.year), "pts")) ** 2 })), "d")),
    close: games.filter((r) => Math.abs(r.margin) < 10),
    act: teams.reduce((n, t) => n + (t.lineup?.act || 0), 0),
    opt: teams.reduce((n, t) => n + (t.lineup?.opt || 0), 0),
    blunders: teams.reduce((n, t) => n + (t.lineup?.blunders || 0), 0),
    adds: teams.reduce((n, t) => n + (t.lineup?.adds || 0), 0),
    seasons: teams.length,
    titles: league.seasons.filter((s) => s.complete && isChamp(s, name)).map((s) => s.year).sort((a, b) => a - b),
    shared: league.seasons.filter((s) => s.co?.includes(name)).map((s) => s.year),
    runnerUps: years("runnerUp").filter((y) => !league.seasons.find((s) => s.year === y).co?.includes(name)),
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

const section = (title, note, ...body) =>
  h("section", { class: "block" }, h("h3", {}, title), note ? h("p", { class: "note" }, note) : null, body);

// One dense grid of label / value / detail cells.
const cell = (label, value, sub, cls) =>
  value == null ? null : h("div", { class: `cell${cls ? ` ${cls}` : ""}` }, h("dt", {}, label), h("dd", {}, value), sub ? h("p", {}, sub) : null);
const cells = (...items) => {
  const list = items.flat(Infinity).filter(Boolean);
  return list.length ? h("dl", { class: "cells" }, list) : null;
};
const ordinal = (n) => `${n}${["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || "th"}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const gameLine = (r) => `${r.margin > 0 ? "W" : r.margin < 0 ? "L" : "T"} ${num(r.pts)}–${num(r.against)} vs ${r.opp}, ${r.year} W${r.week}`;
const matchLine = (g) => {
  const [win, lose, a, b] = g.pa >= g.pb ? [g.a, g.b, g.pa, g.pb] : [g.b, g.a, g.pb, g.pa];
  return `${win} ${num(a)}, ${lose} ${num(b)}, W${g.week}`;
};

// Tables sort when a heading is tapped. The first column stays put while the
// rest scrolls sideways.
function table(cols, list, { sort, desc = true, limit } = {}) {
  const body = h("tbody");
  const state = { col: sort != null ? cols.find((c) => c.label === sort) : null, desc };
  const val = (c, r) => (c.sort ? c.sort(r) : c.get(r));
  const heads = cols.map((c) => {
    const th = h("th", { class: c.num ? "n" : null, scope: "col" }, c.fixed ? c.label : h("button", { type: "button", title: c.title || null }, c.label));
    if (!c.fixed)
      th.firstChild.addEventListener("click", () => {
        if (state.col === c) state.desc = !state.desc;
        else [state.col, state.desc] = [c, Boolean(c.num)];
        draw();
      });
    return th;
  });
  let open = !limit || list.length <= limit;
  const more = open ? null : h("button", { class: "more", type: "button" }, `Show all ${list.length}`);
  more?.addEventListener("click", () => {
    open = true;
    more.remove();
    draw();
  });
  function draw() {
    const rows = [...list];
    if (state.col)
      rows.sort((x, y) => {
        const [a, b] = [val(state.col, x), val(state.col, y)];
        const d = typeof a === "number" && typeof b === "number" ? a - b : String(a ?? "").localeCompare(String(b ?? ""));
        return state.desc ? -d : d;
      });
    heads.forEach((th, i) => {
      if (cols[i] === state.col) th.setAttribute("aria-sort", state.desc ? "descending" : "ascending");
      else th.removeAttribute("aria-sort");
    });
    body.replaceChildren(
      ...(open ? rows : rows.slice(0, limit)).map((row) =>
        h("tr", { class: row._class || null }, cols.map((c) => h("td", { class: [c.num && "n", c.cls?.(row)].filter(Boolean).join(" ") || null }, c.get(row)))),
      ),
    );
  }
  draw();
  body.addEventListener("click", (e) => {
    if (e.target.closest("a, button") || String(getSelection())) return;
    e.target.closest("tr")?.querySelector("td:first-child > .mgr")?.click();
  });
  return [
    h("div", { class: "table-wrap", tabindex: "0", role: "region", "aria-label": "Table" }, h("table", {}, h("thead", {}, h("tr", {}, heads)), body)),
    more,
  ];
}

function best(list, by, dir = "max") {
  const usable = list.filter((x) => Number.isFinite(by(x)));
  if (!usable.length) return null;
  const top = dir === "max" ? Math.max(...usable.map(by)) : Math.min(...usable.map(by));
  return { value: top, holders: usable.filter((x) => by(x) === top) };
}

// Record lists: one line each, so a whole group fits on a phone screen.
function record(label, found, show, who, detail) {
  if (!found) return null;
  // Each holder keeps their own detail, so ties read "Harry 2026, Brett 2025".
  const byName = new Map();
  for (const x of found.holders) byName.set(who(x), [...(byName.get(who(x)) || []), detail ? detail(x) : null].filter(Boolean));
  const names = [...byName];
  const shown = names.slice(0, detail ? 3 : 4);
  return h(
    "li",
    {},
    h("span", { class: "r-label" }, label),
    h("b", { class: "r-value" }, show(found.value)),
    h(
      "span",
      { class: "r-who" },
      shown.map(([n, list], i) => [i ? h("i", {}, " · ") : null, n ? h("b", {}, n) : null, list.length ? h("span", {}, `${n ? " " : ""}${list.slice(0, 2).join("; ")}${list.length > 2 ? ` +${list.length - 2}` : ""}`) : null]).flat(),
      names.length > shown.length ? h("span", {}, ` +${names.length - shown.length} more`) : null,
    ),
  );
}
const records = (...items) => h("ul", { class: "rec-list" }, items.flat(Infinity).filter(Boolean));

const NS = "http://www.w3.org/2000/svg";
function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  el.append(...children.flat().filter((c) => c != null));
  return el;
}

// Season average against the league average: bars for the manager, a tick for
// the league. Each bar names its numbers on hover or tap.
function seasonBars(m, L) {
  const list = [...m.teams].filter((t) => t.g).sort((a, b) => a.year - b.year);
  const leagueAvg = (y) => {
    const t = L.seasons.find((x) => x.year === y).teams;
    return t.reduce((n, x) => n + x.pf, 0) / t.reduce((n, x) => n + x.g, 0);
  };
  const top = Math.max(...list.flatMap((t) => [t.avg, leagueAvg(t.year)]));
  const out = h("p", { class: "chart-read", "aria-live": "polite" }, "Tap a season for its numbers.");
  const bars = list.map((t) => {
    const la = leagueAvg(t.year);
    const b = h(
      "button",
      { type: "button", class: `bar${m.titles.includes(t.year) ? " won" : ""}`, "aria-label": `${t.year}: ${num(t.avg)} a week, league ${num(la)}` },
      h("span", { class: "bar-track" }, h("span", { class: "bar-fill", style: `height:${(t.avg / top) * 100}%` }), h("span", { class: "bar-tick", style: `bottom:${(la / top) * 100}%` })),
      h("span", { class: "bar-year" }, `’${String(t.year).slice(2)}`),
    );
    const say = () => {
      out.textContent = `${t.year}: ${num(t.avg)} a week, league average ${num(la)} (${signed(t.avg - la)}). ${rec(t.w, t.l, t.t)}.`;
      bars.forEach((x) => x.classList.toggle("on", x === b));
    };
    b.addEventListener("click", say);
    b.addEventListener("pointerenter", say);
    return b;
  });
  return h("figure", { class: "season-bars" }, h("figcaption", {}, "Points per week by season. The tick is the league average; gold is a title."), h("div", { class: "bars" }, bars), out);
}

// Grid of managers by managers. Colour runs red to blue around grey; every
// square carries its number, so colour is never the only cue.
function matrix(names, get, caption, onPick) {
  const out = h("p", { class: "chart-read", "aria-live": "polite" }, caption);
  return [
    out,
    h(
      "div",
      { class: "table-wrap matrix", tabindex: "0", role: "region", "aria-label": "Grid" },
      h(
        "table",
        {},
        h("thead", {}, h("tr", {}, h("th", {}, ""), names.map((n) => h("th", { scope: "col" }, h("span", {}, n))))),
        h(
          "tbody",
          {},
          names.map((a) =>
            h(
              "tr",
              {},
              h("th", { scope: "row" }, a),
              names.map((b) => {
                const c = get(a, b);
                if (!c) return h("td", { class: "none" }, "·");
                const side = c.heat > 0 ? "var(--hot)" : "var(--cold)";
                const td = h("td", { style: `background:color-mix(in srgb, ${side} ${Math.round(Math.min(1, Math.abs(c.heat)) * 78)}%, #2a2b33)` }, h("button", { type: "button", "aria-label": c.say }, c.text));
                td.firstChild.addEventListener("click", () => ((out.textContent = c.say), onPick?.(a, b)));
                td.firstChild.addEventListener("pointerenter", () => (out.textContent = c.say));
                return td;
              }),
            ),
          ),
        ),
      ),
    ),
  ];
}

// ---------- Trades ----------

const allTrades = (L) => L.seasons.flatMap((x) => x.trades.map((t) => ({ ...t, season: x })));
const pending = (t) => !t.market && t.sides.some((q) => q.got.some((g) => g[1] === "Pick" && g[2] == null));
// Seasons where ESPN kept each manager's number of trades but not the trades.
const countOnly = (L) => L.seasons.filter((x) => !x.trades.length && x.teams.some((t) => t.trades));
const countOnlyYears = (L) => {
  const years = countOnly(L).map((x) => x.year);
  const [a, b] = [Math.min(...years), Math.max(...years)];
  return a === b ? String(a) : `${a}–${b}`;
};
const countOnlyTrades = (L, name) => {
  const n = addUp(countOnly(L).flatMap((x) => x.teams).filter((t) => !name || t.owner === name), (t) => t.trades || 0);
  return name ? n : n / 2;
};

// Trades that can be judged: players known, and every pick already made.
const judged = (list) => list.filter((t) => t.how !== "unknown" && t.sides.length > 1 && t.sides.every((q) => q.got.length) && !pending(t));

// Dynasty trades are measured by market value; the rest by points.
const lead = (t, q) => (t.market ? q.netNow : q.net);
const signed0 = (n) => `${n >= 0.5 ? "+" : n <= -0.5 ? "−" : ""}${num(Math.abs(n), 0)}`;
const tone = (n, by = 0.05) => (Math.abs(n) < by ? "zero" : n > 0 ? "pos-v" : "neg-v");
const dayOf = (ms) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

function verdictText(t) {
  const [kind, a, b] = t.verdict || [];
  const gap = num(t.swing, 0);
  const pts = (name) => signed0(t.sides.find((q) => q.owner === name).net);
  return {
    "Win-win": () => "Both sides now hold more than they gave up.",
    "Points vs. value": () => `${a} got the points (${pts(a)}). ${b} holds more value (+${gap}).`,
    Fleeced: () => `${a} is ahead by ${gap} in value, at least double what the other side holds.`,
    "Clear win": () => `${a} is ahead by ${gap} in value.`,
    "Slight edge": () => `${a} is a little ahead, by ${gap} in value.`,
    "Points edge": () => `Value is about level, and ${a} got more points (${pts(a)}).`,
    Even: () => "Neither side is clearly ahead.",
    Small: () => "A minor deal so far.",
  }[kind]?.();
}

function marketCard(t, focus, byPoints) {
  const by = byPoints ? (q) => q.net : (q) => q.netNow;
  const sides = [...t.sides].sort((a, b) => (focus ? (b.owner === focus) - (a.owner === focus) : 0) || by(b) - by(a));
  const n = by(sides[0]);
  const champ = t.season?.complete && t.sides.find((q) => isChamp(t.season, q.owner));
  const row = (g) =>
    h(
      "tr",
      {},
      h("td", {}, h("span", { class: "pos" }, g[1]), g[0], g[6] ? h("i", {}, ` (${g[6]})`) : null),
      h("td", { class: "n" }, num(g[4], 0)),
      h("td", { class: "n" }, num(g[5], 0)),
      h("td", { class: "n" }, g[3] ? signed0(g[2]) : "·"),
    );
  return h(
    "details",
    { class: "trade" },
    h(
      "summary",
      {},
      h("span", { class: "t-when" }, dayOf(t.at)),
      h("span", { class: "t-sum" }, sides.map((q, i) => [i ? h("i", {}, " ⇄ ") : null, h("b", {}, q.owner), " got ", q.got.slice(0, 2).map((g) => g[0]).join(", ") || "nothing", q.got.length > 2 ? ` +${q.got.length - 2}` : ""])),
      h("span", { class: `t-net ${tone(n, 0.5)}` }, `${signed0(n)}${byPoints ? " pts" : ""}`, h("small", {}, t.verdict?.[0])),
    ),
    h("p", { class: "t-verdict" }, verdictText(t), champ ? ` 🏆 ${champ.owner} won the title that season.` : null),
    h(
      "div",
      { class: "t-sides t-market" },
      sides.map((q) =>
        h(
          "table",
          {},
          h("thead", {}, h("tr", {}, h("th", { scope: "col" }, `${q.owner} got`), ["Then", "Now", "Pts"].map((x) => h("th", { scope: "col", class: "n" }, x)))),
          h("tbody", {}, q.got.map(row), h("tr", { class: "total" }, h("td", {}, "Total"), h("td", { class: "n" }, num(q.then, 0)), h("td", { class: "n" }, num(q.now, 0)), h("td", { class: "n" }, signed0(q.v)))),
        ),
      ),
    ),
  );
}

function tradeCard(t, focus, byPoints) {
  if (t.market) return marketCard(t, focus, byPoints);
  const [win] = t.sides;
  const sides = focus ? [...t.sides].sort((a, b) => (b.owner === focus) - (a.owner === focus)) : t.sides;
  const asset = (g) =>
    h("li", {}, h("span", { class: "pos" }, g[1]), h("span", { class: "a-name" }, g[0]), h("b", { class: Math.abs(g[2] ?? 0) < 0.05 ? "zero" : g[2] > 0 ? "pos-v" : "neg-v" }, g[2] == null ? "—" : t.cash ? `$${num(g[2], 0)}` : signed1(g[2])));
  const won = t.season?.complete && isChamp(t.season, win.owner) && t.swing > 0;
  return h(
    "details",
    { class: "trade" },
    h(
      "summary",
      {},
      h("span", { class: "t-when" }, `${t.year} W${t.week}`),
      h(
        "span",
        { class: "t-sum" },
        sides.map((q, i) => [i ? h("i", {}, " ⇄ ") : null, h("b", {}, q.owner), " got ", q.got.slice(0, 2).map((g) => g[0]).join(", ") || q.also?.join(", ") || "?", q.got.length > 2 ? ` +${q.got.length - 2}` : ""]),
      ),
      h("span", { class: `t-net ${pending(t) ? "" : (focus ? sides[0].net : t.swing) >= 0 ? "pos-v" : "neg-v"}` }, pending(t) ? "Open" : tradeNum(t.cash)(focus ? sides[0].net : t.swing)),
    ),
    h("div", { class: "t-sides" }, sides.map((q) => h("div", {}, h("h4", {}, `${q.owner} received`, h("b", {}, t.cash ? `$${num(q.v, 0)}` : signed1(q.v))), h("ul", {}, q.got.map(asset), (q.also || []).map((a) => h("li", {}, h("span", { class: "pos" }, "$"), h("span", { class: "a-name" }, a), h("b", { class: "zero" }, "—"))))))),
    h(
      "p",
      { class: "note" },
      [
        won ? `🏆 ${win.owner} won the title that season.` : null,
        pending(t) ? "Still open: includes picks that haven't been used yet." : null,
        t.how === "rebuilt" ? "Rebuilt from lineup changes, because ESPN didn't list the players." : null,
        t.how === "emailed" ? "Confirmed by the league's trade emails." : null,
      ]
        .filter(Boolean)
        .join(" "),
    ),
  );
}
// Trades ESPN confirms but lists no players for: on the record, never valued.
const unvalued = (list) => list.filter((t) => t.how === "unknown").sort((a, b) => b.at - a.at);
const unvaluedSection = (list) =>
  list.length
    ? section(
        "On record, players unknown",
        "These trades happened, but ESPN doesn't say who moved, so they have no value in any record or total. Likely partners come from that week's rosters and ESPN's count of each manager's trades.",
        table(
          [
            { label: "Date", get: (t) => dayOf(t.at), sort: (t) => t.at },
            { label: "Accepted by", get: (t) => t.sides[0]?.owner ?? "?" },
            { label: "Likely partner", get: (t) => t.sides[1]?.owner ?? "Unknown" },
            { label: "Value", num: true, get: () => "—", sort: () => 0 },
          ],
          list,
          { sort: "Date", limit: 5 },
        ),
      )
    : null;
const signed1 = (n) => `${n > 0.05 ? "+" : n < -0.05 ? "−" : ""}${num(Math.abs(n), 1)}`;
const inCash = (L) => !L.dynasty && L.seasons.some((x) => x.auction);
const tradeNum = (cash) => (cash ? money : signed1);
const tradeNote = (L) =>
  `Trade value is what each player was worth from the trade to the end of the season, started or not: points above the best player outside the league's starting lineups${inCash(L) ? ", priced in that year's auction dollars" : ""}. Kickers and defenses count as zero.${inCash(L) && L.seasons.some((x) => !x.auction && x.trades.length) ? " Years without an auction use the average price." : ""} Tap a trade for both sides.`;
const MARKET_NOTE = "Ranked by dynasty market value today, players and picks included. Tap a trade for value then, value now and points since.";
const MARKET_KEY = "Then and Now are market values, where a top player is about 10,000. They come from real dynasty trades, set for 10 teams, full PPR and superflex, with tight ends raised 12% for this league's extra half point a catch. Now stops on the day a team traded or dropped someone. Pts is points above replacement while started; kickers and defenses count as zero.";
const NOW_NOTE = "Ranked by points above replacement since the trade.";
const noteFor = (L) => (L.dynasty ? MARKET_NOTE : tradeNote(L));
const winNow = (list, points) => list.filter((t) => t.market && points(t) >= 25).sort((a, b) => points(b) - points(a));
function tradeList(list, focus, byPoints) {
  if (!list.length) return h("p", { class: "note" }, "None on record.");
  const box = h("div", { class: "trades" }, list.slice(0, 5).map((t) => tradeCard(t, focus, byPoints)));
  if (list.length <= 6) box.append(...list.slice(5).map((t) => tradeCard(t, focus, byPoints)));
  else {
    const more = h("button", { class: "more", type: "button" }, `Show all ${list.length}`);
    more.addEventListener("click", () => more.replaceWith(...list.slice(5).map((t) => tradeCard(t, focus, byPoints))));
    box.append(more);
  }
  return box;
}

// One pop-up, refilled each time it opens.
let popup;
function openPopup(title, ...body) {
  if (!popup) {
    popup = h("dialog", { class: "popup", tabindex: "-1", "aria-labelledby": "popup-title" });
    // A click on the dimmed backdrop lands on the dialog element itself.
    popup.addEventListener("click", (e) => e.target === popup && popup.close());
    addEventListener("hashchange", () => popup.close());
    document.body.append(popup);
  }
  const close = h("button", { type: "button", class: "popup-close", "aria-label": "Close" }, "×");
  close.addEventListener("click", () => popup.close());
  const box = h("div", { class: "sheet popup-body" }, body);
  popup.replaceChildren(h("div", { class: "popup-head" }, h("h2", { id: "popup-title" }, title), close), box);
  popup.showModal();
  popup.focus(); // not the close button, which would show an outline
  popup.scrollTop = 0;
  return box;
}
// A manager's name that opens a pop-up instead of their profile.
function mgrButton(name, say, open) {
  const b = h("button", { type: "button", class: "mgr", "aria-label": say }, name);
  b.addEventListener("click", open);
  return b;
}
const profileLink = (L, m, tab, text) => h("a", { class: "see-all", href: href(L, "managers", m.slug, tab) }, text);

// Every trade in a list, already opened up, led by how the focus manager did.
function tradePopup(L, title, list, focus, foot) {
  const known = list.filter((t) => t.how !== "unknown").sort((a, b) => b.at - a.at);
  const fair = judged(known);
  const net = addUp(fair, (t) => lead(t, t.sides.find((q) => q.owner === focus)));
  const show = L.dynasty ? signed0 : tradeNum(inCash(L));
  const cards = known.map((t) => tradeCard(t, focus));
  cards.forEach((c) => (c.open = true));
  openPopup(
    title,
    h("p", { class: "note" }, `${plural(list.length, "trade")}.${fair.length ? ` ${focus} is ${show(net) === "0" ? "even" : show(net)}${L.dynasty ? " in market value" : inCash(L) ? "" : " points"} overall.` : ""}`),
    known.length ? h("div", { class: "trades" }, cards) : null,
    unvaluedSection(unvalued(list)),
    foot,
  );
}

// Everyone a manager picked up in one season, best first.
const addRows = (L, data) =>
  Object.entries(data[L.key] || {}).flatMap(([year, rows]) => rows.map((r) => ({ year: Number(year), owner: r[0], name: r[1], pos: r[2], week: r[3], starts: r[4], v: L.dynasty ? (r[7] ?? null) : r[5], pts: r[5], bid: r[6] })));
function waiverPopup(L, m, year) {
  const box = openPopup(`${m.name}’s pickups, ${year}`, h("p", { class: "note" }, "Loading…"));
  const foot = profileLink(L, m, "waivers", `${m.name}’s waivers, every season`);
  loadAdds().then(
    (data) => {
      const mine = addRows(L, data).filter((r) => r.owner === m.name && r.year === year);
      const skill = mine.filter(skillPos);
      const extra = mine.length - skill.length;
      const show = L.dynasty ? signed0 : pickupValue(L);
      box.replaceChildren(
        h("p", { class: "note" }, `${plural(skill.length, "pickup")}, ${show(addUp(skill, (r) => r.v ?? 0))} ${L.dynasty ? "in market value" : inCash(L) ? "of worth" : "points"} in all.${extra ? ` Plus ${extra} kicker and defense ${extra === 1 ? "add" : "adds"}, which have no value.` : ""}`),
        ...[
          table(
            [
              { label: "Player", get: (r) => h("span", {}, r.name, h("small", { class: "under" }, r.pos)), sort: (r) => r.name },
              { label: L.dynasty ? "Value" : inCash(L) ? "Worth" : "Points", num: true, get: (r) => (r.v == null ? "·" : show(r.v)), sort: (r) => r.v ?? -1e9, cls: (r) => tone(r.v ?? 0) },
              L.dynasty ? { label: "Pts", num: true, title: "Points above replacement while started", get: (r) => (r.pts == null ? "·" : signed0(r.pts)), sort: (r) => r.pts ?? -1e9 } : null,
              { label: "Week", num: true, get: (r) => r.week },
              mine.some((r) => r.bid) ? { label: "Bid", num: true, title: "Waiver money spent", get: (r) => `$${r.bid}`, sort: (r) => r.bid } : null,
              { label: "Starts", num: true, get: (r) => r.starts || "·", sort: (r) => r.starts },
            ].filter(Boolean),
            mine,
            { sort: L.dynasty ? "Value" : inCash(L) ? "Worth" : "Points" },
          ),
        ].flat().filter(Boolean),
        foot,
      );
    },
    () => box.replaceChildren(h("p", { class: "note" }, "The waiver adds could not be loaded. Try again in a moment.")),
  );
}

// ---------- Managers ----------

const rankOf = (L, m, by, dir = "max") => {
  if (!m.active) return null;
  const list = L.managers.filter((x) => x.active && Number.isFinite(by(x)));
  const mine = by(m);
  const r = 1 + list.filter((x) => (dir === "max" ? by(x) > mine : by(x) < mine)).length;
  return dir === "max" ? `${ordinal(r)} of ${list.length}` : `${r > 1 ? `${ordinal(r)} ` : ""}lowest of ${list.length}`;
};

// Every manager's draft, trade and waiver edge in each season.
function seasonEdges(L) {
  if (L._seasonEdges) return L._seasonEdges;
  const drafts = draftTeams(L);
  const rookies = L.dynasty ? rookieRows(L).filter((r) => r.edge != null) : [];
  const trades = judged(allTrades(L));
  return (L._seasonEdges = L.seasons.map((x) => {
    const deals = trades.filter((t) => t.year === x.year);
    const row = (owner, v) => ({ owner, year: x.year, v });
    const each = (rows, f) => [...new Set(rows.map((r) => r.owner))].map((o) => row(o, addUp(rows.filter((r) => r.owner === o), f)));
    return {
      x,
      draft: L.dynasty ? each(rookies.filter((r) => r.year === x.year), (r) => r.edge) : drafts.filter((d) => d.year === x.year && d.edge != null).map((d) => row(d.owner, d.edge)),
      trade: each(deals.flatMap((t) => t.sides.map((q) => ({ owner: q.owner, v: lead(t, q) }))), (q) => q.v),
      waiver: Object.entries(x.waivers || {}).map(([o, v]) => row(o, L.dynasty ? v[5] : v[2])),
    };
  }));
}
function seasonBest(L) {
  const all = seasonEdges(L).filter((e) => e.draft.length || e.trade.length || e.waiver.length);
  if (!all.length) return null;
  const cash = inCash(L);
  const show = (x, k) => (k === "draft" ? x.auction : cash) ? money : L.dynasty ? signed0 : signed1;
  // Big Tone's snake drafts are graded in points, so they can't be the record.
  const pool = (k) => all.filter((e) => k !== "draft" || !cash || e.x.auction).flatMap((e) => e[k]);
  const top = (e, k) => {
    const win = best(e[k], (r) => (r.v > 0 ? r.v : NaN));
    if (!win) return null;
    return { v: win.value, el: h("span", {}, win.holders.map((r) => r.owner).join(", "), h("small", { class: "under" }, show(e.x, k)(win.value))) };
  };
  const col = (label, k) => ({ label, get: (e) => top(e, k)?.el ?? "·", sort: (e) => e[k].length ? best(e[k], (r) => r.v).holders[0].owner : "" });
  const unit = L.dynasty ? "market value gained" : cash ? "dollars" : "points";
  const rec1 = (label, k) => record(label, best(pool(k), (r) => r.v), show({ auction: cash }, k), (r) => r.owner, (r) => String(r.year));
  return [
    section(
      "Best of each season",
      `The top drafter, trader and waiver manager every year, by edge in ${unit}.${cash && all.some((e) => !e.x.auction) ? " Drafts before the auction are in points." : ""}${L.dynasty ? " Drafting is rookie picks only." : ""} ${since(L)} on.`,
      table([{ label: "Year", num: true, get: (e) => e.x.year }, col("Drafter", "draft"), col("Trader", "trade"), col("Waivers", "waiver")], all, { sort: "Year" }),
    ),
    section("Best single season", null, records(rec1("Best drafter", "draft"), rec1("Best trader", "trade"), rec1("Best on waivers", "waiver"))),
  ];
}

function managersBoard(L, link) {
  const list = L.managers.filter((m) => m.active);
  const former = L.managers.filter((m) => !m.active);
  const edges = careerEdges(L);
  const auction = L.seasons.some((x) => x.auction);
  const unit = L.dynasty ? "market value" : "points";
  const cols = [
    { label: "Manager", get: (m) => link("managers", m.slug, m.name), sort: (m) => m.name },
    { label: "W-L", num: true, get: (m) => rec(m.w, m.l, m.t), sort: (m) => m.w },
    { label: "Pct", num: true, get: (m) => pct3(m.pct), sort: (m) => m.pct },
    { label: "🏆", title: "Championships", num: true, get: (m) => m.titles.length || "·", sort: (m) => m.titles.length },
    { label: "💩", title: "Sackos", num: true, get: (m) => m.sackos.length || "·", sort: (m) => m.sackos.length },
    { label: "Avg", num: true, title: "Average score", get: (m) => num(m.avg, 1), sort: (m) => m.avg },
    { label: "Luck", num: true, title: "Wins above expected", get: (m) => signed1(m.luck), sort: (m) => m.luck, cls: (m) => (m.luck >= 0 ? "pos-v" : "neg-v") },
    (auction ? moneyCol : edgeCol)(auction ? "Auction" : L.dynasty ? "Rookies" : "Draft", (m) => edges.get(m.name).draft, `${auction ? "Auction" : L.dynasty ? "Rookie draft" : "Draft"} edge a season, in ${auction ? "dollars" : unit}`),
    (auction ? moneyCol : edgeCol)("Trade", (m) => edges.get(m.name).trade, `Trade edge a season, in ${auction ? "dollars" : unit}`),
    (auction ? moneyCol : edgeCol)("Waiver", (m) => edges.get(m.name).waiver, `Waiver edge a season, in ${auction ? "dollars" : unit}`),
    { label: "Playoffs", num: true, get: (m) => `${m.playoffYears.length}/${m.playoffSeasons}`, sort: (m) => m.playoffYears.length },
    { label: "Lineup", num: true, title: "Share of the best possible points", get: (m) => (m.opt ? `${num((m.act / m.opt) * 100, 1)}%` : "·"), sort: (m) => (m.opt ? m.act / m.opt : 0) },
    { label: "Trades", num: true, get: (m) => m.trades ?? "·", sort: (m) => m.trades ?? 0 },
  ];
  return [
    section("Career board", `Tap a manager for their full profile, or a heading to sort.${L.averagesFrom ? ` Averages count the PPR era, ${L.averagesFrom} on.` : ""} ${auction ? "Auction" : L.dynasty ? "Rookies" : "Draft"}, Trade and Waiver are edge a season in ${auction ? "dollars" : unit}${L.dynasty ? "" : `, ${since(L)} on`}.`, table(cols, list, { sort: "Pct" })),
    former.length ? section("Former managers", null, table(cols, former, { sort: "Pct" })) : null,
  ];
}

// What a league calls its draft.
const draftName = (L) => (L.seasons.some((x) => x.auction) ? "Auction" : "Draft");
const managerTabs = (L) => [
  ["overview", "Overview"],
  ["rivals", "Rivals"],
  L.dynasty ? ["outlook", "Outlook"] : null,
  ["players", "Players"],
  ["draft", draftName(L)],
  ["trades", "Trades"],
  ["waivers", "Waivers"],
  ["playoffs", "Playoffs"],
].filter(Boolean);


function managerHead(L, m) {
  return h(
    "header",
    { class: "lede" },
    h("h2", {}, m.name, m.active ? null : h("span", { class: "tag" }, "Former")),
    h("p", {}, `${rec(m.w, m.l, m.t)} · ${pct3(m.pct)} · ${plural(m.seasons, "season")}`),
    m.titles.length || m.runnerUps.length || m.sackos.length
      ? h(
          "p",
          { class: "badges" },
          m.titles.map((y) => h("span", { class: "gold" }, `🏆 ${y}`, m.shared.includes(y) ? h("sup", { title: "Co-champion" }, "*") : null)),
          m.runnerUps.map((y) => h("span", {}, `🥈 ${y}`)),
          m.sackos.map((y) => h("span", { class: "sacko" }, `💩 ${y}`)),
        )
      : null,
  );
}

function managerOverview(L, m, link) {
  const g = m.games;
  const pick = (list, by, dir) => best(list, by, dir)?.holders[0];
  const wins = g.filter((r) => r.margin > 0);
  const losses = g.filter((r) => r.margin < 0);
  const cw = m.close.filter((r) => r.margin > 0).length;
  const cl = m.close.filter((r) => r.margin < 0).length;
  const low = pick(L.lowFrom ? g.filter((r) => r.year >= L.lowFrom) : g, (r) => r.low, "min");
  const one = (label, r, show, line = gameLine) => (r ? record(label, { value: 0, holders: [r] }, () => show(r), () => "", line) : null);
  const run = (label, x) => (x ? record(label, { value: x.n, holders: [x] }, String, () => "", (y) => `${y.from.year} W${y.from.week} to ${y.to.year} W${y.to.week}`) : null);
  const drought = playoffRuns(L).find((r) => r.m === m)?.dry;
  const finish = (t) => {
    const x = L.seasons.find((q) => q.year === t.year);
    if (!x.complete) return x.sacko === m.name && x.regularDone ? "💩" : "Now";
    return isChamp(x, m.name) ? "🏆" : x.runnerUp === m.name ? "🥈" : x.sacko === m.name ? "💩" : t.playoff ? "Playoffs" : "";
  };
  return [
    cells(
      cell(L.averagesFrom ? `Avg since ${L.averagesFrom}` : "Average score", num(m.avg, 1), rankOf(L, m, (x) => x.avg)),
      cell("Average against", num(m.avgPa, 1), rankOf(L, m, (x) => x.avgPa, "min")),
      cell("Point diff", signed1(m.pf - m.pa), rankOf(L, m, (x) => x.pf - x.pa), m.pf >= m.pa ? "up" : "down"),
      cell("Expected wins", num(m.xw, 1), `${signed1(m.luck)} luck`),
      cell("Playoffs", `${m.playoffYears.length}/${m.playoffSeasons}`, m.playoffYears.length ? `last ${m.playoffYears.at(-1)}` : "never"),
      drought ? cell("Longest drought", plural(drought.n, "season"), `no playoffs, ${spanOf(drought)}`) : null,
      cell("Weekly highs", m.highs, rankOf(L, m, (x) => x.highs)),
      cell("Close games", `${cw}-${cl}`, "decided by under 10"),
      cell("Swing", `±${num(m.spread, 1)}`, "typical weekly variation"),
      m.opt ? cell("Lineup skill", `${num((m.act / m.opt) * 100, 1)}%`, rankOf(L, m, (x) => (x.opt ? x.act / x.opt : NaN))) : null,
      m.opt ? cell("Thrown away", m.blunders, "losses the right lineup wins") : null,
      m.trades != null ? cell("Trades", m.trades, rankOf(L, m, (x) => x.trades ?? NaN)) : null,
      m.adds ? cell("Waiver adds", m.adds, rankOf(L, m, (x) => x.adds)) : null,
    ),
    m.teams.length > 1 ? seasonBars(m, L) : null,
    section(
      "Season by season",
      null,
      table(
        [
          { label: "Year", get: (t) => link("seasons", t.year, t.year), sort: (t) => t.year },
          { label: "W-L", num: true, get: (t) => rec(t.w, t.l, t.t), sort: (t) => t.pct },
          { label: "Avg", num: true, get: (t) => num(t.avg, 1), sort: (t) => t.avg },
          { label: "Against", num: true, get: (t) => num(t.avgPa, 1), sort: (t) => t.avgPa },
          { label: "Luck", num: true, get: (t) => signed1(t.luck), sort: (t) => t.luck, cls: (t) => (t.luck >= 0 ? "pos-v" : "neg-v") },
          { label: "Seed", num: true, get: (t) => t.seed },
          { label: "", fixed: true, get: finish },
        ],
        m.teams,
        { sort: "Year" },
      ),
    ),
    section(
      "Personal records",
      null,
      records(
        one("Highest score", pick(g, (r) => r.pts), (r) => num(r.pts)),
        one(L.lowUsesMax ? "Lowest max points" : "Lowest score", low, (r) => num(r.low), L.lowUsesMax ? (r) => `${r.year} W${r.week}, scored ${num(r.pts)}` : gameLine),
        one("Biggest win", pick(wins, (r) => r.margin), (r) => signed(r.margin)),
        one("Biggest loss", pick(losses, (r) => r.margin, "min"), (r) => signed(r.margin)),
        one("Closest win", pick(wins, (r) => r.margin, "min"), (r) => signed(r.margin)),
        one("Closest loss", pick(losses, (r) => r.margin), (r) => signed(r.margin)),
        one("Best score in a loss", pick(losses, (r) => r.pts), (r) => num(r.pts)),
        one("Worst score in a win", pick(wins, (r) => r.pts, "min"), (r) => num(r.pts)),
        run("Longest winning streak", m.streaks.W),
        run("Longest losing streak", m.streaks.L),
      ),
    ),
  ];
}

function managerRivals(L, m, link) {
  const rivals = m.versus.filter((o) => o.gp >= 3);
  const victim = [...rivals].sort((a, b) => b.pct - a.pct || b.gp - a.gp)[0];
  const nemesis = [...rivals].sort((a, b) => a.pct - b.pct || b.gp - a.gp)[0];
  const n = L.nemesis[m.name];
  const line = (o) => `${rec(o.w, o.l, o.t)}, ${pct3(o.pct)}`;
  return [
    cells(
      victim ? cell("Favorite victim", victim.opp, line(victim), "up") : null,
      nemesis ? cell("Nemesis", nemesis.opp, line(nemesis), "down") : null,
      m.versus[0] ? cell("Most played", m.versus[0].opp, line(m.versus[0])) : null,
      n ? cell("Nemesis player", n[0], `${num(n[2], 1)} points in ${plural(n[3], "game")} against`, "down") : null,
    ),
    section(
      "Head-to-head",
      "Favorite victim and nemesis need three meetings.",
      table(
        [
          { label: "Opponent", get: (o) => link("managers", `${slug(o.opp)}/rivals`, o.opp), sort: (o) => o.opp },
          { label: "W-L", num: true, get: (o) => rec(o.w, o.l, o.t), sort: (o) => o.w - o.l },
          { label: "Pct", num: true, get: (o) => h("span", { class: "meter", style: `--v:${o.pct}` }, pct3(o.pct)), sort: (o) => o.pct },
          { label: "Games", num: true, get: (o) => o.gp },
        ],
        m.versus,
        { sort: "Pct" },
      ),
    ),
  ];
}

const playerRows = (L, owner) => L.seasons.flatMap((x) => x.players.filter((p) => !owner || p[0] === owner).map((p) => ({ year: x.year, owner: p[0], name: p[1], pos: p[2], starts: p[3], pts: p[4], best: p[5], bestWeek: p[6], boom: p[7], bust: p[8] })));
// Career totals per player, or per player and manager.
function careerPlayers(rows, key) {
  const map = new Map();
  for (const r of rows) {
    const k = key(r);
    const c = map.get(k) || { name: r.name, pos: r.pos, owners: new Set(), years: new Set(), starts: 0, pts: 0, boom: 0, bust: 0 };
    if (r.starts) c.years.add(r.year), c.owners.add(r.owner);
    c.starts += r.starts;
    c.pts += r.pts;
    c.boom += r.boom;
    c.bust += r.bust;
    map.set(k, c);
  }
  return [...map.values()];
}
const POS = ["QB", "RB", "WR", "TE", "K", "D/ST"];
const since = (L) => Math.min(...L.seasons.filter((x) => x.players.length).map((x) => x.year));

function managerPlayers(L, m) {
  const rows = playerRows(L, m.name);
  if (!rows.length) return [h("p", { class: "note" }, `Player data starts in ${since(L)}.`)];
  const mine = careerPlayers(rows, (r) => `${r.name}|${r.pos}`);
  const loved = [...mine].sort((a, b) => b.starts - a.starts);
  const years = [...new Set(rows.map((r) => r.year))];
  const holder = h("div");
  const chips = years.map((y) => h("button", { type: "button", class: "chip" }, y));
  const show = (y) => {
    chips.forEach((c, i) => c.setAttribute("aria-pressed", String(years[i] === y)));
    holder.replaceChildren(
      ...table(
        [
          { label: "Player", get: (r) => r.name },
          { label: "Pos", get: (r) => r.pos },
          { label: "Starts", num: true, get: (r) => r.starts },
          { label: "Pts", num: true, get: (r) => num(r.pts, 1), sort: (r) => r.pts },
          { label: "PPG", num: true, get: (r) => (r.starts ? num(r.pts / r.starts, 1) : "·"), sort: (r) => (r.starts ? r.pts / r.starts : 0) },
          { label: "Best", num: true, get: (r) => (r.starts ? num(r.best, 1) : "·"), sort: (r) => r.best },
        ],
        rows.filter((r) => r.year === y),
        { sort: "Pts", limit: 12 },
      ).filter(Boolean),
    );
  };
  chips.forEach((c, i) => c.addEventListener("click", () => show(years[i])));
  show(years[0]);
  return [
    section(
      "Most-started players",
      `Most career starts at each position, ${since(L)} on.`,
      cells(
        POS.map((pos) => {
          const p = loved.find((x) => x.pos === pos && x.starts);
          return p ? cell(pos, p.name, `${plural(p.starts, "start")}, ${num(p.pts / p.starts, 1)} PPG`) : null;
        }),
      ),
    ),
    section("Season rosters", null, h("div", { class: "chips" }, chips), holder),
  ];
}

function managerWaivers(L, m) {
  const all = waiverTotals(L);
  const mine = all.find((x) => x.m === m);
  if (!mine) return [h("p", { class: "note" }, `No waiver adds on record. They start in ${since(L)}.`)];
  const pickups = L.seasons.flatMap((x) => x.pickups.filter((p) => p[0] === m.name).map((p) => ({ year: x.year, name: p[1], pos: p[2], week: p[3], starts: p[4], v: p[5] }))).sort((a, b) => b.v - a.v);
  const cash = inCash(L);
  const worth = (x) => (L.dynasty ? x.gain : x.pts) / x.n;
  const show = L.dynasty ? signed0 : cash ? money : signed1;
  const list = all.filter((x) => x.m.active);
  const place = m.active ? 1 + list.filter((x) => worth(x) > worth(mine)).length : null;
  const top = best(mine.yearly, (y) => (L.dynasty ? y.v[5] : y.v[2]));
  return [
    cells(
      cell("Waiver edge", show(worth(mine)), `a year${place ? ` · ${ordinal(place)} of ${list.length}` : ""}`, worth(mine) >= 0 ? "up" : "down"),
      top ? cell("Best season", show(top.value), String(top.holders[0].year)) : null,
      cell("Adds", num(mine.adds, 0), `${num((mine.used / mine.adds) * 100, 0)}% ever started`),
      cell("Gems", mine.gems, `worth ${cash ? "$" : ""}${gemOf(L)} or more`),
    ),
    pickups.length
      ? section(
          "Best waiver pickups",
          pickupNote(L),
          table(
            [
              { label: "Player", get: (r) => r.name },
              { label: "Pos", get: (r) => r.pos },
              { label: "Added", num: true, get: (r) => `${r.year} W${r.week}`, sort: (r) => r.year * 100 + r.week },
              { label: "Starts", num: true, get: (r) => r.starts },
              { label: "Value", num: true, get: (r) => pickupValue(L)(r.v), sort: (r) => r.v },
            ],
            pickups.slice(0, 10),
            { sort: "Value", limit: 5 },
          ),
        )
      : null,
    section(
      "Season by season",
      null,
      table(
        [
          { label: "Year", get: (y) => y.year },
          (cash ? moneyCol : edgeCol)(L.dynasty ? "Value" : cash ? "Worth" : "Points", (y) => (L.dynasty ? y.v[5] : y.v[2])),
          { label: "Adds", num: true, get: (y) => y.v[0] },
          { label: "Gems", num: true, get: (y) => y.v[3] },
          { label: "Used", num: true, title: "Share of pickups who ever started", get: (y) => (y.v[0] ? `${num((y.v[1] / y.v[0]) * 100, 0)}%` : "·"), sort: (y) => (y.v[0] ? y.v[1] / y.v[0] : 0) },
        ],
        mine.yearly,
        { sort: "Year" },
      ),
    ),
    seeAll(L, "waivers", { owner: m.name }, `Every waiver add by ${m.name}`),
  ];
}

const draftRows = (L, owner) =>
  L.seasons.flatMap((x) => x.draft.filter((p) => !owner || p[0] === owner).map((p) => ({ year: x.year, auction: x.auction, budget: x.budget, owner: p[0], name: p[1], pos: p[2], round: p[3], no: p[4], bid: p[5], pts: p[6], edge: x.regularDone ? p[7] : null, cut: p[8], worth: p[9] ?? null })));
const costOf = (r) => (r.auction ? `$${r.bid}` : `R${r.round}, #${r.no}`);
const EDGE_NOTE = "Edge is season points above what that position usually returned at that pick.";
const HINDSIGHT = "Edge is what a player turned out to be worth minus what he cost. Worth re-prices the auction with the season known: the money spent at each position is shared out by points above the best player outside the league's starting lineups, with a $1 minimum.";
const SNAKE_NOTE = "Edge is what a player turned out to be worth minus what his pick cost, in points. Worth is season points above the best player outside the league's starting lineups. A pick costs what that position usually turns out to be worth there. Anyone dropped by his manager in the first three weeks is worth zero. Kickers and defenses don't count.";
const edgeNote = (auction, snake) => (auction ? `${HINDSIGHT} ${CUT_NOTE}` : snake ? SNAKE_NOTE : EDGE_NOTE);
// Redraft's drafts carry a worth for each player; Big Tone's early snake drafts don't.
const hasWorth = (rows) => rows.some((r) => r.worth != null);
const money = (n) => `${n >= 0.5 ? "+" : n <= -0.5 ? "−" : ""}$${num(Math.abs(n), 0)}`;
const worthNum = (r) => (r.auction ? r.bid + r.edge : r.worth);
const worthOf = (r) => (r.auction ? `$${num(worthNum(r), 0)}` : num(worthNum(r), 0));
// A buy hits when he was worth his price. A $1 player has to beat it.
const hitBuy = (r) => (r.auction ? r.edge > 0 || (r.edge === 0 && r.bid > 1) : r.edge > 0);
const edgeTable = (list, who) => {
  const bought = list.length && list.every((r) => r.auction);
  const worth = bought || hasWorth(list);
  const pts = { label: "Pts", num: true, get: (r) => num(r.pts, 0), sort: (r) => r.pts };
  return table(
    [
      { label: "Player", get: (r) => r.name },
      who ? { label: "By", get: (r) => r.owner } : null,
      { label: "Year", num: true, get: (r) => r.year },
      { label: "Cost", num: true, get: costOf, sort: (r) => (r.auction ? r.bid : -r.no) },
      worth ? { label: "Worth", num: true, get: worthOf, sort: worthNum } : pts,
      { label: "Edge", num: true, get: (r) => (bought ? money(r.edge) : signed1(r.edge)), sort: (r) => r.edge, cls: (r) => (r.edge >= 0 ? "pos-v" : "neg-v") },
      worth ? pts : null,
    ].filter(Boolean),
    list,
    { limit: 5 },
  );
};
const byEdge = (rows, dir) => rows.filter((r) => r.edge != null && r.pos !== "K" && r.pos !== "D/ST").sort((a, b) => dir * (a.edge - b.edge));

// How well each manager drafts: edge in every scored draft, and by round and
// position against the league average there.
const STAGES = [["Early", 1, 4], ["Middle", 5, 9], ["Late", 10, 99]];
function draftSkill(L) {
  const rows = byEdge(draftRows(L).filter((r) => !r.auction), -1);
  const avg = (list) => (list.length ? list.reduce((n, r) => n + r.edge, 0) / list.length : null);
  const parts = [...STAGES.map(([k, a, b]) => [k, (r) => r.round >= a && r.round <= b]), ...["QB", "RB", "WR", "TE"].map((k) => [k, (r) => r.pos === k])];
  const usual = Object.fromEntries(parts.map(([k, f]) => [k, avg(rows.filter(f)) ?? 0]));
  const list = L.managers
    .filter((m) => m.active)
    .map((m) => {
      const mine = rows.filter((r) => r.owner === m.name);
      const years = [...new Set(mine.map((r) => r.year))].sort((a, b) => b - a);
      const drafts = years.map((year) => ({ year, owner: m.name, edge: mine.filter((r) => r.year === year).reduce((n, r) => n + r.edge, 0) }));
      const by = Object.fromEntries(parts.map(([k, f]) => [k, mine.some(f) ? avg(mine.filter(f)) - usual[k] : null]));
      return { m, drafts, by, edge: avg(drafts), recent: avg(drafts.slice(0, 3)), good: drafts.filter((d) => d.edge > 0).length, hit: mine.filter((r) => r.edge > 0).length / (mine.length || 1) };
    })
    .filter((x) => x.drafts.length)
    .sort((a, b) => b.edge - a.edge);
  return { rows, list };
}
const edgeCol = (label, get, title) => ({ label, title, num: true, get: (x) => (get(x) == null ? "·" : signed0(get(x))), sort: (x) => get(x) ?? -1e9, cls: (x) => (get(x) == null ? "zero" : tone(get(x), 0.5)) });
const moneyCol = (label, get, title) => ({ ...edgeCol(label, get, title), get: (x) => (get(x) == null ? "·" : money(get(x))) });

// Each kind of draft fills the same tabs: who drafts best, the records, and either
// every rookie pick or what works in an auction.
const draftTabs = (L) => [["leaders", "Leaders"], L.dynasty ? null : ["records", "Records"], L.dynasty ? ["all", "Every pick"] : null, inCash(L) ? ["works", "What works"] : null].filter(Boolean);
function draftView(L, tab, link) {
  if (L.dynasty) return rookieView(L, link, tab);
  if (inCash(L)) return tab === "records" ? auctionRecords(L) : auctionInsights(L, link, tab);
  return draftingView(L, link, tab);
}

function draftingView(L, link, tab) {
  const { rows, list } = draftSkill(L);
  if (!list.length) return [h("p", { class: "note" }, "No scored drafts yet.")];
  const who = () => ({ label: "Manager", get: (x) => link("managers", `${x.m.slug}/draft`, x.m.name), sort: (x) => x.m.name });
  const drafts = list.flatMap((x) => x.drafts).sort((a, b) => b.edge - a.edge);
  const years = [...new Set(rows.map((r) => r.year))];
  const draftTable = (l) => table([{ label: "Manager", get: (d) => d.owner }, { label: "Year", num: true, get: (d) => d.year }, edgeCol("Edge", (d) => d.edge)], l);
  if (tab === "records")
    return [
      section("Best drafts", SNAKE_NOTE, draftTable(drafts.slice(0, 5))),
      section("Worst drafts", null, draftTable(drafts.slice(-5).reverse())),
      section("Best picks ever", null, edgeTable(rows.slice(0, 10), true)),
      section("Biggest busts ever", null, edgeTable(byEdge(rows, 1).slice(0, 10), true)),
    ];
  return [
    section(
      "Who drafts best",
      `${SNAKE_NOTE} Hit is the share of picks worth more than they cost. Good is drafts that came out ahead. ${Math.min(...years)} on.`,
      table(
        [
          who(),
          edgeCol("Edge", (x) => x.edge, "Average edge per draft"),
          { label: "Hit", num: true, get: (x) => `${num(x.hit * 100, 0)}%`, sort: (x) => x.hit },
          { label: "Good", num: true, get: (x) => `${x.good}/${x.drafts.length}`, sort: (x) => x.good / x.drafts.length },
          edgeCol("Last 3", (x) => x.recent, "Average edge over the last three drafts"),
        ],
        list,
        { sort: "Edge" },
      ),
    ),
    section("By round", "Points a pick against the league average. Early is rounds 1–4, middle 5–9, late 10 on.", table([who(), ...STAGES.map(([k]) => edgeCol(k, (x) => x.by[k]))], list, { sort: "Early" })),
    section("By position", "Points a pick against the league average at each position.", table([who(), ...["QB", "RB", "WR", "TE"].map((k) => edgeCol(k, (x) => x.by[k]))], list, { sort: "RB" })),
  ];
}

// Rookie picks: market value now against what the slot was worth on draft day.
// Most rookies lose value, so each slot is marked down by as much as its whole
// class has been; edge adds up to zero across a class.
function rookieRows(L) {
  const all = L.dynasty.rookies.map(([year, owner, name, pos, round, no, starts, pts, , paid, now]) => ({ year, owner, name, pos, round, no, starts, pts, paid, now }));
  for (const year of new Set(all.map((r) => r.year))) {
    const cls = all.filter((r) => r.year === year && r.paid != null);
    const kept = cls.reduce((n, r) => n + r.now, 0) / (cls.reduce((n, r) => n + r.paid, 0) || 1);
    for (const r of cls) [r.edge, r.kept] = [r.now - r.paid * kept, kept];
  }
  return all;
}
const slotOf = (r) => `${r.round}.${String(((r.no - 1) % 10) + 1).padStart(2, "0")}`;
const ROOKIE_NOTE = "Paid is what the slot was worth on draft day and Now is the player's market value today, whoever has him. Edge is Now against what that slot should be worth, given how the whole class has held up.";
const rookiePicks = (rows, who) =>
  table(
    [
      { label: "Player", get: (r) => r.name },
      who ? { label: "By", get: (r) => r.owner } : null,
      { label: "Pick", num: true, get: slotOf, sort: (r) => -r.no },
      { label: "Paid", num: true, get: (r) => num(r.paid ?? 0, 0), sort: (r) => r.paid },
      { label: "Now", num: true, get: (r) => num(r.now ?? 0, 0), sort: (r) => r.now },
      edgeCol("Edge", (r) => r.edge),
      { label: "Pts", num: true, title: "Points as a starter for the team that drafted him", get: (r) => num(r.pts, 0), sort: (r) => r.pts },
    ].filter(Boolean),
    rows,
    { sort: "Edge", limit: 10 },
  );
function rookieView(L, link, tab) {
  const rows = rookieRows(L).filter((r) => r.edge != null);
  if (!rows.length) return [h("p", { class: "note" }, "No rookie drafts yet.")];
  const years = [...new Set(rows.map((r) => r.year))];
  const sum = (l, k) => l.reduce((n, r) => n + r[k], 0);
  const list = L.managers
    .map((m) => ({ m, mine: rows.filter((r) => r.owner === m.name) }))
    .filter((x) => x.mine.length)
    .map((x) => ({ ...x, paid: sum(x.mine, "paid"), now: sum(x.mine, "now"), edge: sum(x.mine, "edge") }));
  if (tab === "all") return [section("Every rookie pick", "Tap a heading to sort. Pts is points as a starter for the team that drafted him.", rookiePicks(rows, true))];
  const early = years.length === 1 ? `Based on one rookie draft so far (${years[0]}), so it's an early read. The startup draft isn't included. ` : "";
  return [
    section(
      "Who drafts rookies best",
      `${early}${ROOKIE_NOTE}`,
      table(
        [
          { label: "Manager", get: (x) => link("managers", `${x.m.slug}/draft`, x.m.name), sort: (x) => x.m.name },
          { label: "Picks", num: true, get: (x) => x.mine.length },
          { label: "Paid", num: true, get: (x) => num(x.paid, 0), sort: (x) => x.paid },
          { label: "Now", num: true, get: (x) => num(x.now, 0), sort: (x) => x.now },
          edgeCol("Edge", (x) => x.edge),
        ],
        list,
        { sort: "Edge" },
      ),
    ),
  ];
}

function splitOf(rows) {
  const total = rows.reduce((n, r) => n + r.bid, 0) || 1;
  return Object.fromEntries(POS.map((p) => [p, rows.filter((r) => r.pos === p).reduce((n, r) => n + r.bid, 0) / total]));
}
function managerRookies(L, m) {
  const rows = rookieRows(L).filter((r) => r.owner === m.name);
  if (!rows.length) return [h("p", { class: "note" }, "No rookie picks yet.")];
  const graded = rows.filter((r) => r.edge != null);
  const top = best(graded, (r) => r.edge)?.holders[0];
  const edge = addUp(graded, (r) => r.edge);
  return [
    graded.length
      ? cells(
          cell("Rookie edge", signed0(edge), "market value, every draft", edge >= 0 ? "up" : "down"),
          cell("Paid", num(addUp(graded, (r) => r.paid), 0), "what the slots were worth"),
          cell("Now", num(addUp(graded, (r) => r.now), 0), "what the players are worth"),
          cell("Best pick", top.name, `${slotOf(top)} in ${top.year}`),
        )
      : null,
    section("Rookie draft picks", ROOKIE_NOTE, rookiePicks(rows)),
  ];
}
function managerDraft(L, m) {
  if (L.dynasty) return managerRookies(L, m);
  const all = draftRows(L, m.name);
  const auction = all.filter((r) => r.auction);
  const isAuction = L.seasons.some((x) => x.auction);
  const rows = isAuction ? auction : all;
  if (!rows.length) return [h("p", { class: "note" }, isAuction ? "No auction drafts for this manager." : "No drafts on record.")];
  const often = new Map();
  for (const r of rows) {
    const k = `${r.name}|${r.pos}`;
    const o = often.get(k) || { name: r.name, pos: r.pos, years: [], bid: 0 };
    o.years.push(r.year);
    o.bid += r.bid;
    often.set(k, o);
  }
  const repeat = [...often.values()].sort((a, b) => b.years.length - a.years.length || Math.max(...b.years) - Math.max(...a.years));
  const favourites = cells(
    ["QB", "RB", "WR", "TE"].map((pos) => {
      const p = repeat.find((x) => x.pos === pos);
      return p ? cell(pos, p.name, `${p.years.length}× · ${p.years.sort().map((y) => `’${String(y).slice(2)}`).join(" ")}`) : null;
    }),
  );
  const steals = section(isAuction ? "Best bargains" : "Best picks", edgeNote(isAuction, hasWorth(rows)), edgeTable(byEdge(rows, -1).slice(0, 10)));
  const busts = section("Biggest busts", null, edgeTable(byEdge(rows, 1).slice(0, 10)));
  if (!isAuction) {
    const { list } = draftSkill(L);
    const at = list.findIndex((x) => x.m === m);
    const me = list[at];
    const top = me && Object.entries(me.by).filter(([k, v]) => v != null && STAGES.some((q) => q[0] === k)).sort((a, b) => b[1] - a[1])[0];
    const sorted = me && [...me.drafts].sort((a, b) => b.edge - a.edge);
    return [
      me
        ? cells(
            cell("Draft edge", signed0(me.edge), `points a draft · ${ordinal(at + 1)} of ${list.length}`, me.edge >= 0 ? "up" : "down"),
            cell("Hit rate", `${num(me.hit * 100, 0)}%`, "picks that beat expectations"),
            cell("Best draft", signed0(sorted[0].edge), String(sorted[0].year)),
            cell("Worst draft", signed0(sorted.at(-1).edge), String(sorted.at(-1).year)),
            top ? cell("Best rounds", top[0], `${signed0(top[1])} a pick vs league`) : null,
          )
        : null,
      section("Most drafted by position", null, favourites),
      steals,
      busts,
    ];
  }

  const years = [...new Set(rows.map((r) => r.year))];
  const yearly = years.map((y) => {
    const list = rows.filter((r) => r.year === y).sort((a, b) => b.bid - a.bid);
    const spent = list.reduce((n, r) => n + r.bid, 0);
    return { y, list, left: list[0].budget - spent, stars: (list[0].bid + (list[1]?.bid || 0)) / list[0].budget };
  });
  const mean = (l, f) => l.reduce((n, x) => n + f(x), 0) / l.length;
  const leagueRows = draftRows(L).filter((r) => r.auction);
  const [mine, league] = [splitOf(rows), splitOf(leagueRows)];
  const stars = mean(yearly, (x) => x.stars);
  const top = [...rows].sort((a, b) => b.bid - a.bid)[0];
  const auctions = auctionTeams(L).filter((d) => d.owner === m.name && d.edge != null);
  const ranked = auctionCareers(L).filter((c) => c.m.active && c.edge != null).sort((a, b) => b.edge - a.edge);
  const place = ranked.findIndex((c) => c.m === m) + 1;
  const edge = meanOf(auctions, (d) => d.edge);
  return [
    cells(
      cell("Record buy", `$${top.bid}`, `${top.name}, ${top.year}`, "gold"),
      cell("Style", stars > 0.62 ? "Stars & scrubs" : stars < 0.5 ? "Spread out" : "Balanced", `${num(stars * 100, 0)}% on top two players`),
      cell("Left unspent", `$${num(mean(yearly, (x) => x.left), 0)}`, "average a year"),
      edge != null ? cell("Auction edge", money(edge), `a year${place ? ` · ${ordinal(place)} of ${ranked.length}` : ""}`, edge >= 0 ? "up" : "down") : null,
    ),
    auctions.length
      ? section(
          "Every auction",
          null,
          table(
            [
              { label: "Year", get: (d) => d.year },
              moneyCol("Edge", (d) => d.edge),
              { label: "Rank", num: true, get: (d) => `${d.rank}/${d.of}`, sort: (d) => -d.rank },
              { label: "Hit", num: true, get: (d) => pct0(d.hit), sort: (d) => d.hit },
              { label: "Finish", get: seasonEnd, sort: endOrder },
              { label: "Best buy", get: (d) => `${d.graded[0].name} $${d.graded[0].bid}`, sort: (d) => d.graded[0].edge },
            ],
            auctions,
            { sort: "Year" },
          ),
        )
      : null,
    section(
      "Where the money goes",
      "Share of budget by position. The tick is the league.",
      h(
        "ul",
        { class: "split" },
        POS.map((p) =>
          h("li", {}, h("span", {}, p), h("span", { class: "split-track" }, h("span", { class: "split-fill", style: `width:${Math.min(100, mine[p] * 160)}%` }), h("span", { class: "split-tick", style: `left:${Math.min(100, league[p] * 160)}%` })), h("b", {}, `${num(mine[p] * 100, 0)}%`)),
        ),
      ),
    ),
    section("Bought most often", null, favourites),
    steals,
    busts,
    section(
      "Top three buys each year",
      null,
      table(
        [
          { label: "Year", get: (x) => x.y },
          ...[0, 1, 2].map((i) => ({ label: ["First", "Second", "Third"][i], fixed: true, get: (x) => (x.list[i] ? `${x.list[i].name} $${x.list[i].bid}` : "") })),
        ],
        yearly,
      ),
    ),
  ];
}

function managerOutlook(L, m) {
  const d = L.dynasty?.teams[m.name];
  if (!d) return [h("p", { class: "note" }, "No current roster.")];
  const all = Object.values(L.dynasty.teams);
  const rank = (by, dir) => {
    const mine = by(d);
    const r = 1 + all.filter((x) => (dir === "max" ? by(x) > mine : by(x) < mine)).length;
    return dir === "max" ? `${ordinal(r)} of ${all.length}` : `${r > 1 ? `${ordinal(r)} ` : ""}youngest`;
  };
  const firsts = (x) => x.picks.filter((p) => p[1] === 1).length;
  const years = [...new Set(d.picks.map((p) => p[0]))];
  const rounds = Math.max(...all.flatMap((x) => x.picks.map((p) => p[1])));
  return [
    cells(
      cell("Starter age", num(d.starterAge, 1), `${rank((x) => x.starterAge, "min")}`),
      cell("Roster age", num(d.age, 1), `${rank((x) => x.age, "min")}`),
      cell("Future firsts", firsts(d), rank(firsts, "max")),
      cell("Future picks", d.picks.length, rank((x) => x.picks.length, "max")),
      d.kept != null ? cell("Original roster", `${num(d.kept * 100, 0)}%`, "of the first roster still here") : null,
      cell("Lineup skill", `${num((m.act / m.opt) * 100, 1)}%`, rankOf(L, m, (x) => (x.opt ? x.act / x.opt : NaN))),
    ),
    section(
      "Pick capital",
      "Picks owned by round. A name means the pick came from that team.",
      h(
        "div",
        { class: "table-wrap" },
        h(
          "table",
          { class: "picks" },
          h("thead", {}, h("tr", {}, h("th", {}, "Round"), years.map((y) => h("th", {}, y)))),
          h(
            "tbody",
            {},
            Array.from({ length: rounds }, (_, i) =>
              h("tr", {}, h("th", { scope: "row" }, ordinal(i + 1)), years.map((y) => {
                const own = d.picks.filter((p) => p[0] === y && p[1] === i + 1);
                return h("td", {}, own.length ? own.map((p) => h("span", { class: `pick${i === 0 ? " first" : ""}` }, p[2] || "Own")) : h("span", { class: "dim" }, "Traded"));
              })),
            ),
          ),
        ),
      ),
    ),
    d.core.length
      ? section(
          "Young core",
          "Under 25 with three or more starts this season.",
          table(
            [
              { label: "Player", get: (p) => p[0] },
              { label: "Pos", get: (p) => p[1] },
              { label: "Age", num: true, get: (p) => num(p[2], 1), sort: (p) => p[2] },
              { label: "PPG", num: true, get: (p) => num(p[3], 1), sort: (p) => p[3] },
              { label: "Starts", num: true, get: (p) => p[4] },
            ],
            d.core,
            { sort: "PPG" },
          ),
        )
      : null,
    section("Age by position", null, cells(["QB", "RB", "WR", "TE"].map((p) => (d.byPos[p] ? cell(p, num(d.byPos[p], 1), `${rank((x) => x.byPos[p] ?? 99, "min")}`) : null)))),
    section("Longest held", null, records(d.longest.map((p) => record(p[1], { value: p[2], holders: [p] }, (v) => plural(v, "week"), (x) => x[0])))),
  ];
}

function managerTrades(L, m) {
  const mine = allTrades(L).filter((t) => t.sides.some((q) => q.owner === m.name));
  const side = (t) => t.sides.find((q) => q.owner === m.name);
  const net = (t) => lead(t, side(t));
  const fair = judged(mine).sort((a, b) => net(b) - net(a));
  const open = mine.filter(pending);
  const partners = new Map();
  for (const t of mine) for (const q of t.sides) if (q.owner !== m.name && q.owner !== "?") partners.set(q.owner, (partners.get(q.owner) || 0) + 1);
  const buddy = [...partners].sort((a, b) => b[1] - a[1])[0];
  const total = fair.reduce((n, t) => n + net(t), 0);
  const won = fair.filter((t) => net(t) > 0).length;
  const good = fair.filter((t) => net(t) > 0).slice(0, 5);
  const bad = fair.filter((t) => net(t) < 0).slice(-5).reverse();
  const buddyCell = buddy ? cell("Favorite partner", buddy[0], plural(buddy[1], "trade")) : null;
  if (L.dynasty) {
    const sum = (k) => fair.reduce((n, t) => n + side(t)[k], 0);
    const up = (n) => (n >= 0 ? "up" : "down");
    const now = winNow(fair, (t) => side(t).net).slice(0, 5);
    return [
      cells(
        cell("Value today", signed0(sum("netNow")), "gained or lost by trading", up(sum("netNow"))),
        cell("On paper", signed0(sum("netThen")), "value on the day", up(sum("netThen"))),
        cell("Points", signed0(sum("net")), "since the trades", up(sum("net"))),
        fair.length ? cell("Ahead in", `${won} of ${fair.length}`, "by value today") : null,
        buddyCell,
      ),
      section("Best trades", MARKET_NOTE, tradeList(good, m.name)),
      section("Worst trades", null, tradeList(bad, m.name)),
      now.length ? section("Best win-now trades", NOW_NOTE, tradeList(now, m.name, true)) : null,
      h("p", { class: "note" }, MARKET_KEY),
    ];
  }
  const early = countOnlyTrades(L, m.name);
  return [
    cells(
      cell("Trades", mine.length + early, early ? `${early} from ${countOnlyYears(L)}` : "every season"),
      cell("Net value", tradeNum(inCash(L))(total), `${plural(fair.length, "trade")} judged`, total >= 0 ? "up" : "down"),
      fair.length ? cell("Trades won", `${won} of ${fair.length}`, `${num((won / fair.length) * 100, 0)}%`) : null,
      buddyCell,
      open.length ? cell("Still open", open.length, "waiting on future picks") : null,
    ),
    section("Best trades", tradeNote(L), tradeList(good, m.name)),
    section("Worst trades", null, tradeList(bad, m.name)),
    open.length ? section("Still open", "Not judged until the picks are used.", tradeList(open, m.name)) : null,
    unvaluedSection(unvalued(mine)),
    h("p", { class: "note" }, `Trade details start in ${since(L)}.${early ? ` For ${countOnlyYears(L)}, ESPN kept only the number of trades.` : ""}`),
  ];
}

// ---------- Seasons ----------

const SEASON_TABS = (x) => [["standings", "Standings"], ["games", "Games"], x.players.length ? ["players", "Players"] : null, x.draft.length ? ["draft", x.auction ? "Auction" : "Draft"] : null, x.trades.length ? ["trades", "Trades"] : null, x.pickups.length ? ["waivers", "Waivers"] : null].filter(Boolean);

function seasonStandings(L, x, link) {
  const traders = x.teams.some((t) => t.trades) ? best(x.teams, (t) => t.trades ?? NaN) : null;
  const total = x.teams.reduce((n, t) => n + t.pf, 0);
  const played = x.teams.reduce((n, t) => n + t.g, 0);
  const person = (name) => (name ? link("managers", slug(name), name) : "—");
  return [
    cells(
      x.complete ? cell(x.co?.length ? "Co-champions" : "Champion", x.co?.length ? [person(x.champion), " & ", ...x.co.map(person), h("sup", {}, "*")] : person(x.champion), null, "gold") : null,
      x.complete && !x.co?.includes(x.runnerUp) ? cell("Runner-up", person(x.runnerUp)) : null,
      x.sacko && x.regularDone ? cell("Sacko", person(x.sacko), null, "down") : null,
      cell("Average score", played ? num(total / played, 1) : "—"),
      traders?.value ? cell("Most trades", traders.value, traders.holders.map((t) => t.owner).join(", ")) : null,
      draftEnds(L, x),
    ),
    section(
      "Standings",
      "Gold edge made the playoffs. Luck is wins above what each week's score deserved.",
      table(
        [
          { label: "Manager", get: (t) => link("managers", slug(t.owner), t.owner), sort: (t) => t.owner },
          { label: "W-L", num: true, get: (t) => rec(t.w, t.l, t.t), sort: (t) => t.pct * 1e5 + t.pf / 100 },
          { label: "Avg", num: true, get: (t) => num(t.avg, 1), sort: (t) => t.avg },
          { label: "Against", num: true, get: (t) => num(t.avgPa, 1), sort: (t) => t.avgPa },
          { label: "Luck", num: true, get: (t) => signed1(t.luck), sort: (t) => t.luck, cls: (t) => (t.luck >= 0 ? "pos-v" : "neg-v") },
          { label: "Lucky W", num: true, title: "Wins with a below-median score", get: (t) => t.winsBelow },
          { label: "Unlucky L", num: true, title: "Losses with an above-median score", get: (t) => t.lossesAbove },
          x.players.length ? { label: "Lineup", num: true, title: "Share of best possible points", get: (t) => (t.lineup?.opt ? `${num((t.lineup.act / t.lineup.opt) * 100, 1)}%` : "·"), sort: (t) => (t.lineup?.opt ? t.lineup.act / t.lineup.opt : 0) } : null,
        ].filter(Boolean),
        x.teams.map((t) => ({ ...t, _class: t.playoff ? "in" : null })),
        { sort: "W-L" },
      ),
    ),
  ];
}

function seasonGames(L, x) {
  const o = new Map(x.teams.map((t) => [t.id, t.owner]));
  const games = x.games.map(([week, a, b, pa, pb]) => ({ week, a: o.get(a), b: o.get(b), pa, pb, margin: Math.abs(pa - pb), total: pa + pb, hi: Math.max(pa, pb), lo: Math.min(pa, pb) }));
  const decided = games.filter((g) => g.margin > 0);
  const weekly = [...x.byWeek].map(([week, list]) => ({ week, avg: list.reduce((n, r) => n + r.pts, 0) / list.length, margin: list.reduce((n, r) => n + Math.abs(r.margin), 0) / list.length, top: best(list, (r) => r.pts).holders[0], low: best(list, (r) => r.pts, "min").holders[0] }));
  const line = (label, f, show = (v) => num(v)) => record(label, f, show, matchLine);
  return [
    section(
      "Games of the year",
      null,
      records(
        line("Closest", best(decided, (g) => g.margin, "min")),
        line("Biggest blowout", best(games, (g) => g.margin)),
        line("Best shootout", best(games, (g) => g.total)),
        line("Ugliest game", best(games, (g) => g.total, "min")),
        line("Best losing score", best(decided, (g) => g.lo)),
        line("Worst winning score", best(decided, (g) => g.hi, "min")),
      ),
    ),
    section(
      "Week by week",
      null,
      table(
        [
          { label: "Week", get: (w) => w.week },
          { label: "Top score", get: (w) => `${w.top.owner} ${num(w.top.pts, 1)}`, sort: (w) => w.top.pts },
          { label: "Low score", get: (w) => `${w.low.owner} ${num(w.low.pts, 1)}`, sort: (w) => w.low.pts },
          { label: "Avg", num: true, get: (w) => num(w.avg, 1), sort: (w) => w.avg },
          { label: "Margin", num: true, get: (w) => num(w.margin, 1), sort: (w) => w.margin },
        ],
        weekly,
        { sort: "Week", desc: false },
      ),
    ),
  ];
}

// The leader at each position, as a compact grid.
const byPosition = (rows, by, detail) =>
  cells(
    ["Overall", ...POS].map((p) => {
      const f = best(rows.filter((r) => r.starts && (p === "Overall" || r.pos === p)), by);
      return f && cell(p, f.holders[0].name, detail(f.holders[0]));
    }),
  );
function playerRecords(rows, years) {
  const y = (r) => (years ? `${r.year} ` : "");
  return [
    section(
      "Season totals",
      "Points while started, regular season.",
      byPosition(rows, (r) => r.pts, (r) => `${num(r.pts, 1)} for ${r.owner}${years ? `, ${r.year}` : `, ${plural(r.starts, "start")}`}`),
    ),
    section(
      "Single-game highs",
      null,
      byPosition(rows, (r) => r.best, (r) => `${num(r.best, 1)} for ${r.owner}, ${y(r)}W${r.bestWeek}`),
    ),
    section(
      "Boom and bust",
      "Defenses and kickers left out of busts.",
      records(
        record("Most 25+ point starts", best(rows, (r) => r.boom), String, (r) => r.name, (r) => `${r.owner}${years ? ` ${r.year}` : ""}`),
        record("Most starts of 5 or fewer", best(rows.filter((r) => r.pos !== "K" && r.pos !== "D/ST"), (r) => r.bust), String, (r) => r.name, (r) => `${r.owner}${years ? ` ${r.year}` : ""}`),
      ),
    ),
  ];
}

const seasonPlayers = (L, x) => playerRecords(playerRows({ seasons: [x] }));

function seasonWaivers(L, x) {
  const cash = inCash(L);
  const list = waiverTotals(L, [x]);
  const unit = cash ? "Worth" : "Points";
  return [
    section(
      "Who won the wire",
      `Tap a manager to see their pickups. ${waiverNote(L)}`,
      table(
        [
          { label: "Manager", get: (r) => mgrButton(r.m.name, `See ${r.m.name}'s pickups in ${x.year}`, () => waiverPopup(L, r.m, x.year)), sort: (r) => r.m.name },
          L.dynasty ? edgeCol("Value", (r) => r.gain, "Market value gained") : null,
          (cash ? moneyCol : edgeCol)(unit, (r) => r.pts),
          { label: "Adds", num: true, get: (r) => r.adds },
          { label: "Gems", num: true, get: (r) => r.gems },
          { label: "Used", num: true, title: "Share of pickups who ever started", get: (r) => `${num((r.used / r.adds) * 100, 0)}%`, sort: (r) => r.used / r.adds },
        ].filter(Boolean),
        list,
        { sort: L.dynasty ? "Value" : unit },
      ),
    ),
    x.pickups.length
      ? section(
          "Best waiver pickups",
          L.dynasty ? pickupNote(L) : null,
          table(
            [
              { label: "Player", get: (p) => p[1] },
              { label: "By", get: (p) => p[0] },
              { label: "Week", num: true, get: (p) => p[3] },
              { label: "Starts", num: true, get: (p) => p[4] },
              { label: "Value", num: true, get: (p) => pickupValue(L)(p[5]), sort: (p) => p[5] },
            ],
            x.pickups.slice(0, 10),
            { sort: "Value", limit: 5 },
          ),
        )
      : null,
    seeAll(L, "waivers", { year: x.year }, `Every waiver add in ${x.year}`),
  ];
}

function seasonDraft(L, x, link) {
  const rows = draftRows({ seasons: [x] });
  const judgedRows = byEdge(rows, -1);
  const priced = judgedRows.length > 0 && (x.auction || hasWorth(rows));
  return [
    draftGrades(L, x, link),
    judgedRows.length ? section(x.auction ? "Best bargains" : "Best picks", null, edgeTable(judgedRows.slice(0, 10), true)) : null,
    judgedRows.length ? section("Biggest busts", null, edgeTable(byEdge(rows, 1).slice(0, 10), true)) : null,
    section(
      x.auction ? "Every purchase" : "Every pick",
      rows.some((r) => r.cut) ? `“Cut” marks a player his manager dropped in the first three weeks, so worth ${x.auction ? "$0" : "zero"}.` : null,
      table(
        [
          { label: "Player", get: (r) => (r.cut ? h("span", {}, r.name, h("small", { class: "cut" }, " Cut")) : r.name), sort: (r) => r.name },
          { label: "Pos", get: (r) => r.pos },
          { label: "By", get: (r) => r.owner },
          { label: x.auction ? "Bid" : "Pick", num: true, get: (r) => (x.auction ? `$${r.bid}` : r.no), sort: (r) => (x.auction ? r.bid : r.no) },
          priced ? { label: "Worth", num: true, get: (r) => (r.edge == null || !skillPos(r) ? "·" : worthOf(r)), sort: (r) => (r.edge == null || !skillPos(r) ? -1 : worthNum(r)) } : null,
          priced ? (x.auction ? moneyCol : edgeCol)("Edge", (r) => (skillPos(r) ? r.edge : null)) : null,
          rows.some((r) => r.pts != null) ? { label: "Pts", num: true, get: (r) => num(r.pts, 1), sort: (r) => r.pts } : null,
        ].filter(Boolean),
        rows,
        { sort: x.auction ? "Bid" : "Pick", desc: x.auction, limit: 15 },
      ),
    ),
  ];
}

function seasonTrades(L, x, link) {
  const list = x.trades.map((t) => ({ ...t, season: x }));
  const fair = judged(list).sort((a, b) => b.swing - a.swing);
  const rest = list.filter((t) => t.how !== "unknown" && !fair.includes(t));
  return [
    fair.length
      ? section(
          "Trade impact by manager",
          `${L.dynasty ? "Got and Gave are market value today, and Paper is the difference on the day." : "Got and Gave are what the players were worth from the trade to the end of the season, started or not."} Tap a manager to see their trades.${rest.length || list.length > fair.length ? ` ${ONE_WAY}` : ""}`,
          tradeLedger(L, fair, link, x.year, list),
        )
      : null,
    section("Most consequential trades", noteFor(L), tradeList(fair.slice(0, 5))),
    L.dynasty ? section("Best win-now trades", NOW_NOTE, tradeList(winNow(fair, (t) => t.points).slice(0, 5), null, true)) : null,
    fair.length > 5 ? section("The rest", null, tradeList(fair.slice(5))) : null,
    rest.length ? section("Not judged", null, tradeList(rest)) : null,
    L.dynasty ? h("p", { class: "note" }, MARKET_KEY) : null,
    unvaluedSection(unvalued(list)),
  ];
}

// ---------- Records ----------

function recordsView(L, tab, link) {
  const M = L.managers;
  const active = M.filter((m) => m.active && m.seasons >= 2);
  const done = L.seasons.filter((x) => x.regularDone);
  const teams = done.flatMap((x) => x.teams);
  const lowOk = (x) => !L.lowFrom || x.year >= L.lowFrom;
  const lowTag = L.lowUsesMax ? " (max points)" : "";
  const lowNote = [L.lowFrom ? `Low-scoring records count ${L.lowFrom} on.` : null, L.lowUsesMax ? "Low-scoring records use max points, the best lineup the roster could have started." : null].filter(Boolean).join(" ") || null;
  const who = (x) => x.name ?? x.owner;
  const yr = (t) => String(t.year);
  if (tab === "career") {
    const count = (min) => (m) => m.games.filter((r) => r.pts >= min).length;
    const marks = L.rows.map((r) => r.pts).sort((a, b) => a - b);
    const lows = L.rows.filter(lowOk).map((r) => r.low).sort((a, b) => a - b);
    const at = (list, q) => Math.round(list[Math.floor(q * (list.length - 1))] / 10) * 10;
    const [big, high, low] = [at(marks, 0.98), at(marks, 0.85), at(lows, 0.12)];
    return [
      section(
        "Titles and playoffs",
        null,
        records(
          record("Championships", best(M, (m) => m.titles.length), String, who),
          record("Runner-up finishes", best(M, (m) => m.runnerUps.length), String, who),
          record("Sackos", best(M, (m) => m.sackos.length), String, who),
          record("Playoff appearances", best(M, (m) => m.playoffYears.length), String, who),
          droughtRecords(L),
        ),
      ),
      section(
        "Career",
        `Rates need two seasons and exclude former managers.${lowNote ? ` ${lowNote}` : ""}`,
        records(
          record("Most wins", best(M, (m) => m.w), String, who),
          record("Most losses", best(M, (m) => m.l), String, who),
          record("Best win %", best(active, (m) => m.pct), pct3, who, (m) => rec(m.w, m.l, m.t)),
          record("Worst win %", best(active, (m) => m.pct, "min"), pct3, who, (m) => rec(m.w, m.l, m.t)),
          record("Most points", best(M, (m) => m.pf), (v) => num(v, 0), who),
          record("Highest average", best(active, (m) => m.careerAvg), num, who),
          record(`Lowest average${lowTag}`, best(active, (m) => (L.lowUsesMax ? m.lowAvg : m.careerAvg), "min"), num, who),
          record("Weekly high scores", best(M, (m) => m.highs), String, who),
          record("Most trades", best(M, (m) => m.trades ?? NaN), String, who),
        ),
      ),
      section(
        "Milestones",
        null,
        records(
          record(`${big}+ point games`, best(M, count(big)), String, who),
          record(`${high}+ point games`, best(M, count(high)), String, who),
          record(`Games under ${low}${lowTag}`, best(M, (m) => m.games.filter((r) => r.low < low && lowOk(r)).length), String, who),
        ),
      ),
      section(
        "Luck",
        "Wins compared with what each week's score was worth against the whole league.",
        records(
          record("Luckiest career", best(M, (m) => m.luck), signed1, who, (m) => `${m.w} wins, ${num(m.xw, 1)} expected`),
          record("Unluckiest career", best(M, (m) => m.luck, "min"), signed1, who, (m) => `${m.w} wins, ${num(m.xw, 1)} expected`),
        ),
      ),
    ];
  }
  if (tab === "season") {
    const missed = teams.filter((t) => !t.playoff);
    const made = teams.filter((t) => t.playoff);
    const over = L.seasons.filter((x) => x.complete);
    const crowned = over.flatMap((x) => x.teams.filter((t) => isChamp(x, t.owner)));
    const buried = over.flatMap((x) => x.teams.filter((t) => x.sacko === t.owner));
    const line = (t) => `${t.year}, ${rec(t.w, t.l, t.t)}`;
    const xw = (t) => `${t.year}, ${t.w} wins, ${num(t.xw, 1)} expected`;
    return [
      ...(seasonBest(L) || []),
      section(
        "Team seasons",
        lowNote,
        records(
          record("Most wins", best(teams, (t) => t.w), String, who, yr),
          record("Most losses", best(teams, (t) => t.l), String, who, yr),
          record("Highest average", best(teams, (t) => t.avg), num, who, yr),
          record(`Lowest average${lowTag}`, best(teams.filter(lowOk), (t) => t.lowAvg, "min"), num, who, (t) => (L.lowUsesMax ? `${t.year}, scored ${num(t.avg)}` : yr(t))),
          record("Most points against", best(teams, (t) => t.avgPa), (v) => `${num(v)} a week`, who, yr),
          record("Weekly high scores", best(teams, (t) => t.highs), String, who, yr),
          teams.some((t) => t.trades) ? record("Most trades", best(teams, (t) => t.trades ?? NaN), String, who, yr) : null,
        ),
      ),
      section(
        "Titles and Sackos",
        null,
        records(
          record("Fewest wins, won the title", best(crowned, (t) => t.w, "min"), String, who, line),
          record("Most wins, won the title", best(crowned, (t) => t.w), String, who, line),
          record("Lowest average, won the title", best(crowned.filter(lowOk), (t) => t.avg, "min"), num, who, line),
          record("Most wins, got the Sacko", best(buried, (t) => t.w), String, who, line),
          record("Fewest wins, got the Sacko", best(buried, (t) => t.w, "min"), String, who, line),
          record("Highest average, got the Sacko", best(buried, (t) => t.avg), num, who, line),
        ),
      ),
      section(
        "Playoff injustice",
        null,
        records(
          record("Best average, no playoffs", best(missed, (t) => t.avg), num, who, yr),
          record("Most wins, no playoffs", best(missed, (t) => t.w), String, who, yr),
          record("Fewest wins, made playoffs", best(made, (t) => t.w, "min"), String, who, yr),
          record("Luckiest season", best(teams, (t) => t.luck), signed1, who, xw),
          record("Unluckiest season", best(teams, (t) => t.luck, "min"), signed1, who, xw),
        ),
      ),
      teams.some((t) => t.lineup?.opt)
        ? section(
            "Lineup setting",
            `From ${since(L)}. Waiver adds leave out kickers and defenses.`,
            records(
              record("Best lineup season", best(teams, (t) => (t.lineup?.opt ? t.lineup.act / t.lineup.opt : NaN)), (v) => `${num(v * 100, 1)}%`, who, yr),
              record("Worst lineup season", best(teams, (t) => (t.lineup?.opt ? t.lineup.act / t.lineup.opt : NaN), "min"), (v) => `${num(v * 100, 1)}%`, who, yr),
              record("Most losses thrown away", best(teams, (t) => t.lineup?.blunders ?? NaN), String, who, yr),
              record("Most waiver adds", best(teams, (t) => t.lineup?.adds || NaN), String, who, yr),
            ),
          )
        : null,
    ];
  }
  if (tab === "game") {
    const wins = L.rows.filter((r) => r.margin > 0);
    const losses = L.rows.filter((r) => r.margin < 0);
    const line = (r) => `${r.year} W${r.week} vs ${r.opp}, ${num(r.pts)}–${num(r.against)}`;
    return [
      section(
        "Single games",
        lowNote,
        records(
          record("Highest score", best(L.rows, (r) => r.pts), num, who, line),
          record(`Lowest score${lowTag}`, best(L.rows.filter(lowOk), (r) => r.low, "min"), num, who, line),
          record("Biggest blowout", best(wins, (r) => r.margin), num, who, line),
          record("Closest win", best(wins, (r) => r.margin, "min"), num, who, line),
          record("Best losing score", best(losses, (r) => r.pts), num, who, line),
          record("Worst winning score", best(wins.filter(lowOk), (r) => r.pts, "min"), num, who, line),
          record("Best shootout", best(wins, (r) => r.pts + r.against), num, (r) => `${r.owner} & ${r.opp}`, line),
          record("Most points left on the bench", best(losses.filter((r) => r.max != null), (r) => r.max - r.pts), num, who, line),
        ),
      ),
      section(
        "Top scores",
        null,
        table(
          [
            { label: "Manager", get: (r) => r.owner },
            { label: "Points", num: true, get: (r) => num(r.pts), sort: (r) => r.pts },
            { label: "Game", get: (r) => `${r.year} W${r.week} vs ${r.opp}`, sort: (r) => r.year * 100 + r.week },
            { label: "Result", num: true, get: (r) => signed1(r.margin), sort: (r) => r.margin, cls: (r) => (r.margin >= 0 ? "pos-v" : "neg-v") },
          ],
          [...L.rows].sort((a, b) => b.pts - a.pts).slice(0, 20),
          { sort: "Points", limit: 10 },
        ),
      ),
    ];
  }
  if (tab === "players") {
    const rows = playerRows(L);
    const career = careerPlayers(rows, (r) => `${r.name}|${r.pos}`);
    const noDst = (c) => c.pos !== "D/ST";
    const loyal = careerPlayers(rows, (r) => `${r.name}|${r.pos}|${r.owner}`).filter(noDst);
    return [
      section("Career points", `${since(L)} on.`, byPosition(career, (c) => c.pts, (c) => `${num(c.pts, 0)} in ${plural(c.starts, "start")}`)),
      section(
        "Loyalty",
        null,
        records(
          record("Most starts for one manager", best(loyal, (c) => c.starts), String, (c) => c.name, (c) => [...c.owners].join(", ")),
          record("Started by the most managers", best(career.filter(noDst), (c) => c.owners.size), String, (c) => c.name),
        ),
      ),
      ...playerRecords(rows, true),
    ];
  }
  return { draft: draftView, trades: tradesView, waivers: waiversView }[tab](L, "records", link);
}

// ---------- Trades ----------

// What trading did for each manager. For one season it also splits the total into
// what came in and what went out, and the name opens that manager's trades.
const ONE_WAY = "Trades counts every deal. One-way deals and trades with unknown players have no value, so they don't affect the other columns.";
function tradeLedger(L, trades, link, year, all = allTrades(L)) {
  const cash = inCash(L);
  const show = L.dynasty ? signed0 : tradeNum(cash);
  const flat = (n) => `${cash ? "$" : ""}${num(n, L.dynasty || cash ? 0 : 1)}`;
  const totals = L.managers.map((m) => {
    const mine = trades.filter((t) => t.sides.some((q) => q.owner === m.name));
    const side = (t) => t.sides.find((q) => q.owner === m.name);
    const sum = (f) => mine.reduce((n, t) => n + f(side(t), t), 0);
    const net = sum((q, t) => lead(t, q));
    const got = sum((q) => (L.dynasty ? q.now : q.v));
    const every = all.filter((t) => t.sides.some((q) => q.owner === m.name));
    return { m, every, n: every.length + (year ? 0 : countOnlyTrades(L, m.name)), valued: mine.length, net, got, gave: got - net, won: mine.filter((t) => lead(t, side(t)) > 0).length, paper: sum((q) => q.netThen ?? 0), points: sum((q) => q.net) };
  }).filter((x) => x.n);
  const name = (x) =>
    year
      ? mgrButton(x.m.name, `See ${x.m.name}'s ${plural(x.n, "trade")} in ${year}`, () => tradePopup(L, `${x.m.name}’s trades, ${year}`, x.every, x.m.name, profileLink(L, x.m, "trades", `${x.m.name}’s trades, every season`)))
      : link("managers", `${x.m.slug}/trades`, x.m.name);
  return table(
    [
      { label: "Manager", get: name, sort: (x) => x.m.name },
      year ? { label: L.dynasty ? "Value" : "Net", num: true, get: (x) => show(x.net), sort: (x) => x.net, cls: (x) => tone(x.net) } : null,
      { label: "Trades", num: true, get: (x) => x.n },
      { label: "Won", num: true, get: (x) => (!x.valued ? "·" : year ? x.won : `${num((x.won / x.valued) * 100, 0)}%`), sort: (x) => (!x.valued ? -1 : year ? x.won : x.won / x.valued) },
      year ? { label: "Got", num: true, title: "Worth of everyone received", get: (x) => flat(x.got), sort: (x) => x.got } : null,
      year ? { label: "Gave", num: true, title: "Worth of everyone traded away", get: (x) => flat(x.gave), sort: (x) => x.gave } : null,
      year ? null : { label: L.dynasty ? "Value" : "Net", num: true, get: (x) => (x.valued ? show(x.net) : "·"), sort: (x) => (x.valued ? x.net : -1e9), cls: (x) => (!x.valued ? "zero" : x.net >= 0 ? "pos-v" : "neg-v") },
      L.dynasty ? { label: "Paper", num: true, title: "Value on the day of the trade", get: (x) => signed0(x.paper), sort: (x) => x.paper, cls: (x) => tone(x.paper) } : null,
      L.dynasty ? { label: "Pts", num: true, title: "Points above replacement since", get: (x) => signed0(x.points), sort: (x) => x.points, cls: (x) => tone(x.points) } : null,
    ].filter(Boolean),
    totals,
    { sort: L.dynasty ? "Value" : "Net" },
  );
}

// The best and worst years anyone had trading, laid out like the waiver seasons.
function tradeSeasons(L) {
  const every = allTrades(L);
  const runs = seasonEdges(L)
    .flatMap((e) => e.trade)
    .filter((r) => r.owner !== "?")
    .map((r) => ({ ...r, trades: every.filter((t) => t.year === r.year && t.sides.some((q) => q.owner === r.owner)).length }))
    .sort((a, b) => b.v - a.v);
  const show = L.dynasty ? signed0 : tradeNum(inCash(L));
  const runTable = (l) =>
    table(
      [
        { label: "Manager", get: (r) => r.owner },
        { label: "Year", num: true, get: (r) => r.year },
        { label: "Trades", num: true, get: (r) => r.trades },
        { label: L.dynasty ? "Value" : "Net", num: true, get: (r) => show(r.v), sort: (r) => r.v, cls: (r) => tone(r.v) },
      ],
      l,
    );
  return [section("Best trade seasons", null, runTable(runs.slice(0, 5))), section("Worst trade seasons", null, runTable(runs.slice(-5).reverse()))];
}

function tradesView(L, tab, link) {
  if (tab === "all") return movesView(L, "trades");
  if (tab === "web") return compareView(L, "market", link);
  const trades = judged(allTrades(L)).sort((a, b) => b.swing - a.swing);
  const key = L.dynasty ? h("p", { class: "note" }, `${MARKET_KEY} Values come from FantasyCalc and update twice a week. Its prices start in January 2026, so values on the day are estimates for 2025.`) : null;
  if (tab === "records")
    return [
      section("Most consequential trades", `${noteFor(L)} ${since(L)} on.`, tradeList(trades.slice(0, 10))),
      ...tradeSeasons(L),
      L.dynasty ? section("Best win-now trades", NOW_NOTE, tradeList(winNow(trades, (t) => t.points).slice(0, 10), null, true)) : null,
      key,
    ];
  return [
    section(
      "Trade ledger",
      L.dynasty ? "Gained or lost across every trade: market value today, value on the day (Paper), and points since." : `${noteFor(L)} ${ONE_WAY}${countOnly(L).length ? ` It includes ${countOnlyYears(L)}, when ESPN kept only the number of trades. The other columns start in ${since(L)}.` : ` ${since(L)} on.`}`,
      tradeLedger(L, trades, link),
    ),
    key,
  ];
}

// ---------- Comparing managers ----------

const BOARD_TABS = (L) => [["board", "Career board"], ["rivalries", "Head-to-head"], ["luck", "Luck"], ["skill", "Lineups"], L.dynasty ? ["window", "Windows"] : null].filter(Boolean);

// Each manager's record had they played another manager's schedule.
function scheduleSwap(x) {
  const names = x.teams.map((t) => t.owner);
  const foe = new Map();
  const score = new Map();
  for (const [week, list] of x.byWeek)
    for (const r of list) {
      foe.set(`${r.owner}|${week}`, r.opp);
      score.set(`${r.owner}|${week}`, r.pts);
    }
  return (me, sched) => {
    let w = 0;
    let l = 0;
    for (const week of x.byWeek.keys()) {
      const mine = score.get(`${me}|${week}`);
      let opp = foe.get(`${sched}|${week}`);
      if (opp === me) opp = sched; // they would have played each other
      const theirs = score.get(`${opp}|${week}`);
      if (mine == null || theirs == null) continue;
      if (mine > theirs) w++;
      else if (mine < theirs) l++;
    }
    return { w, l, names };
  };
}

function compareView(L, tab, link) {
  if (tab === "board") return managersBoard(L, link);
  const active = L.managers.filter((m) => m.active);
  const names = active.map((m) => m.name);
  if (tab === "luck") {
    const seasons = L.seasons.filter((x) => x.regularDone);
    const holder = h("div");
    const pick = h("select", { "aria-label": "Season" }, seasons.map((x) => h("option", { value: x.year }, x.year)));
    const draw = () => {
      const x = seasons.find((q) => String(q.year) === pick.value);
      const swap = scheduleSwap(x);
      const order = x.teams.map((t) => t.owner);
      const actual = new Map(x.teams.map((t) => [t.owner, t]));
      holder.replaceChildren(
        ...matrix(
          order,
          (a, b) => {
            const r = swap(a, b);
            const real = actual.get(a);
            return a === b
              ? { heat: 0, text: `${real.w}-${real.l}`, say: `${a} actually went ${rec(real.w, real.l, real.t)}.` }
              : { heat: (r.w - real.w) / 4, text: `${r.w}-${r.l}`, say: `${a} with ${b}'s schedule: ${r.w}-${r.l}, instead of ${rec(real.w, real.l, real.t)}.` };
          },
          "Read across: each manager's record with someone else's schedule. Blue is better than what happened, red is worse.",
        ),
      );
    };
    pick.addEventListener("change", draw);
    draw();
    return [
      section("Schedule swap", null, h("label", { class: "pick-row" }, "Season ", pick), holder),
      section(
        "All-play record",
        "If everyone played everyone, every week, for their whole career.",
        table(
          [
            { label: "Manager", get: (m) => link("managers", m.slug, m.name), sort: (m) => m.name },
            { label: "All-play", num: true, get: (m) => pct3(m.xw / m.g), sort: (m) => m.xw / m.g },
            { label: "Actual", num: true, get: (m) => pct3(m.pct), sort: (m) => m.pct },
            { label: "Luck", num: true, get: (m) => signed1(m.luck), sort: (m) => m.luck, cls: (m) => (m.luck >= 0 ? "pos-v" : "neg-v") },
          ],
          active,
          { sort: "All-play" },
        ),
      ),
    ];
  }
  if (tab === "rivalries")
    return [
      section(
        "Who owns whom",
        null,
        matrix(
          names,
          (a, b) => {
            const o = active.find((m) => m.name === a).versus.find((v) => v.opp === b);
            return a === b || !o ? null : { heat: (o.pct - 0.5) * 2, text: `${o.w}-${o.l}`, say: `${a} is ${rec(o.w, o.l, o.t)} against ${b}.` };
          },
          "Read across: career record against each opponent. Blue is winning, red is losing.",
        ),
      ),
    ];
  if (tab === "skill")
    return [
      section(
        "Who sets the best lineup",
        `Actual points as a share of the best lineup available, ${since(L)} on. Thrown away means losses the right lineup would have won. Adds leave out kickers and defenses.`,
        table(
          [
            { label: "Manager", get: (m) => link("managers", m.slug, m.name), sort: (m) => m.name },
            { label: "Lineup", num: true, get: (m) => `${num((m.act / m.opt) * 100, 1)}%`, sort: (m) => m.act / m.opt },
            { label: "Left/wk", num: true, title: "Points left on the bench per week", get: (m) => num((m.opt - m.act) / m.games.filter((r) => r.max != null).length, 1), sort: (m) => (m.opt - m.act) / m.games.filter((r) => r.max != null).length },
            { label: "Thrown away", num: true, get: (m) => m.blunders },
            { label: "Swing", num: true, title: "Typical weekly variation in score", get: (m) => `±${num(m.spread, 1)}`, sort: (m) => m.spread },
            { label: "Close W-L", num: true, title: "Games decided by under 10", get: (m) => `${m.close.filter((r) => r.margin > 0).length}-${m.close.filter((r) => r.margin < 0).length}`, sort: (m) => m.close.filter((r) => r.margin > 0).length / (m.close.length || 1) },
            { label: "Adds", num: true, get: (m) => m.adds },
          ],
          active.filter((m) => m.opt),
          { sort: "Lineup" },
        ),
      ),
    ];
  if (tab === "window") return windowView(L, link);
  const count = new Map();
  for (const t of allTrades(L)) {
    const o = [...new Set(t.sides.map((q) => q.owner))].filter((n) => n !== "?");
    for (const a of o) for (const b of o) if (a !== b) count.set(`${a}|${b}`, (count.get(`${a}|${b}`) || 0) + 1);
  }
  const top = Math.max(1, ...count.values());
  // What each manager has gained or lost with each partner.
  const net = new Map();
  for (const t of judged(allTrades(L))) for (const q of t.sides) for (const o of t.sides) if (o !== q) net.set(`${q.owner}|${o.owner}`, (net.get(`${q.owner}|${o.owner}`) || 0) + lead(t, q));
  const most = Math.max(1, ...names.flatMap((a) => names.map((b) => Math.abs(net.get(`${a}|${b}`) || 0))));
  const show = L.dynasty ? signed0 : tradeNum(inCash(L));
  const open = (a, b) => tradePopup(L, `${a} and ${b}`, allTrades(L).filter((t) => [a, b].every((n) => t.sides.some((q) => q.owner === n))), a);
  return [
    section(
      "Who trades with whom",
      null,
      matrix(
        names,
        (a, b) => {
          const n = count.get(`${a}|${b}`);
          return a === b || !n ? null : { heat: n / top, text: String(n), say: `${a} and ${b} have made ${plural(n, "trade")}.` };
        },
        `Trades between each pair, ${since(L)} on. Tap a number to see them. A dot means none.`,
        open,
      ),
    ),
    section(
      "Who comes out ahead",
      null,
      matrix(
        names,
        (a, b) => {
          const n = a === b ? null : net.get(`${a}|${b}`);
          if (n == null) return null;
          const even = /^[$]?0(\.0)?$/.test(show(n));
          return { heat: even ? 0 : n / most, text: L.dynasty && Math.abs(n) >= 1000 ? `${n > 0 ? "+" : "−"}${num(Math.abs(n) / 1000, 1)}k` : L.dynasty || inCash(L) ? show(n) : signed0(n), say: even ? `${a} and ${b} are even.` : `${a} is ${show(n)}${L.dynasty ? " in market value" : inCash(L) ? "" : " points"} against ${b}.` };
        },
        `Read across: how far each manager is up or down on every trade with that partner, ${since(L)} on${L.dynasty ? ", in market value today" : inCash(L) ? "" : ", in points"}. Blue is up, red is down. Tap a tile to see the trades. A dot means no trades with a value.`,
        open,
      ),
    ),
  ];
}

// Dynasty: how old each team's regulars are against how well it scores.
function windowView(L, link) {
  const D = L.dynasty;
  const now = L.seasons[0];
  const pts = now.teams.map((t) => ({ name: t.owner, age: D.teams[t.owner]?.starterAge, avg: t.avg, d: D.teams[t.owner] })).filter((p) => p.age);
  const span = (k, pad) => [Math.min(...pts.map((p) => p[k])) - pad, Math.max(...pts.map((p) => p[k])) + pad];
  const [a0, a1] = span("age", 0.5);
  const [y0, y1] = span("avg", 14);
  const mid = (k) => pts.reduce((n, p) => n + p[k], 0) / pts.length;
  const X = (v) => 34 + ((v - a0) / (a1 - a0)) * 306;
  const Y = (v) => 250 - ((v - y0) / (y1 - y0)) * 236;
  const out = h("p", { class: "chart-read", "aria-live": "polite" }, "Right is older, up is higher scoring. Dashed lines are the league average.");
  // Try right, left, above, below; take the first spot clear of every dot,
  // label and corner caption.
  const taken = [[34, 12, 105, 14], [280, 12, 60, 14], [34, 236, 60, 14], [275, 236, 65, 14], ...pts.map((p) => [X(p.age) - 6, Y(p.avg) - 6, 12, 12])];
  const spots = new Map();
  for (const p of [...pts].sort((a, b) => a.age - b.age)) {
    const [x, y, w] = [X(p.age), Y(p.avg), p.name.length * 6.2];
    const tries = [["start", 9, 4, x + 8, y - 7], ["end", -9, 4, x - 8 - w, y - 7], ["middle", 0, -9, x - w / 2, y - 20], ["middle", 0, 17, x - w / 2, y + 7]];
    const clear = ([, , , bx, by]) => bx > 30 && bx + w < 345 && !taken.some(([a, b, c, d]) => bx < a + c && bx + w > a && by < b + d && by + 13 > b);
    const spot = tries.find(clear) || tries[0];
    taken.push([spot[3], spot[4], w, 13]);
    spots.set(p, spot);
  }
  const chart = s(
    "svg",
    { viewBox: "0 0 350 280", class: "scatter", role: "img", "aria-label": "Starter age against points per week" },
    s("line", { x1: X(mid("age")), x2: X(mid("age")), y1: 12, y2: 250, class: "avg" }),
    s("line", { x1: 34, x2: 340, y1: Y(mid("avg")), y2: Y(mid("avg")), class: "avg" }),
    [["Young and winning", 38, 22, "start"], ["Win now", 338, 22, "end"], ["Rebuilding", 38, 245, "start"], ["Danger zone", 338, 245, "end"]].map(([t, x, y, an]) => s("text", { x, y, "text-anchor": an, class: "quad" }, t)),
    s("text", { x: 187, y: 274, "text-anchor": "middle", class: "axis" }, "Average age of regular starters"),
    s("text", { x: 12, y: 131, "text-anchor": "middle", transform: "rotate(-90 12 131)", class: "axis" }, "Points a week"),
    pts.map((p) => {
      const [an, dx, dy] = spots.get(p);
      const g = s("g", { class: "dot", tabindex: "0", role: "button", "aria-label": `${p.name}: ${num(p.age, 1)} years, ${num(p.avg, 1)} points` }, s("circle", { cx: X(p.age), cy: Y(p.avg), r: 16, class: "hit" }), s("circle", { cx: X(p.age), cy: Y(p.avg), r: 5 }), s("text", { x: X(p.age) + dx, y: Y(p.avg) + dy, "text-anchor": an }, p.name));
      const say = () => (out.textContent = `${p.name}: starters average ${num(p.age, 1)} years old and the team ${num(p.avg, 1)} points a week.`);
      for (const e of ["click", "pointerenter", "focus"]) g.addEventListener(e, say);
      return g;
    }),
  );
  const firsts = (x) => x.d.picks.filter((p) => p[1] === 1).length;
  return [
    section(`Contention windows, ${now.year}`, null, h("figure", { class: "plot" }, chart, out)),
    section(
      "Dynasty outlook",
      "Firsts and picks are future rookie picks owned over the next three years. Original is the share of the first roster still held.",
      table(
        [
          { label: "Manager", get: (p) => link("managers", `${slug(p.name)}/outlook`, p.name), sort: (p) => p.name },
          { label: "Starter age", num: true, get: (p) => num(p.age, 1), sort: (p) => p.age },
          { label: "Avg", num: true, get: (p) => num(p.avg, 1), sort: (p) => p.avg },
          { label: "Firsts", num: true, get: firsts },
          { label: "Picks", num: true, get: (p) => p.d.picks.length },
          { label: "Original", num: true, get: (p) => `${num((p.d.kept ?? 0) * 100, 0)}%`, sort: (p) => p.d.kept },
        ],
        pts,
        { sort: "Avg" },
      ),
    ),
  ];
}

// ---------- Auctions ----------

const CUT_NOTE = "Anyone his buyer dropped in the first three weeks is worth $0. Kickers and defenses don't count.";
const TIERS = [["$1–4", 0, 4], ["$5–19", 5, 19], ["$20–39", 20, 39], ["$40+", 40, 999]];
const skillPos = (r) => !["K", "D/ST"].includes(r.pos);
const pct0 = (n) => `${num(n * 100, 0)}%`;
const addUp = (list, f) => list.reduce((n, r) => n + f(r), 0);
const meanOf = (list, f) => (list.length ? addUp(list, f) / list.length : null);

// One row per team per draft: what it spent and how it turned out. Works for
// snake drafts too, minus the money.
function draftTeams(L) {
  if (L._draftTeams) return L._draftTeams;
  const all = draftRows(L);
  const out = L.seasons.flatMap((x) => {
    const mine = all.filter((r) => r.year === x.year);
    const list = x.teams
      .map((t) => {
        const rows = mine.filter((r) => r.owner === t.owner).sort((a, b) => b.bid - a.bid);
        const graded = byEdge(rows, -1);
        return {
          x, t, rows, graded,
          owner: t.owner,
          year: x.year,
          edge: graded.length ? addUp(graded, (r) => r.edge) : null,
          hit: graded.length ? graded.filter(hitBuy).length / graded.length : null,
          left: (x.budget || 0) - addUp(rows, (r) => r.bid),
          top2: addUp(rows.slice(0, 2), (r) => r.bid) / (x.budget || 1),
          dollar: rows.filter((r) => r.bid === 1 && skillPos(r)).length,
        };
      })
      .filter((d) => d.rows.length);
    const order = list.filter((d) => d.edge != null).sort((a, b) => b.edge - a.edge);
    order.forEach((d, i) => ([d.rank, d.of] = [i + 1, order.length]));
    return list;
  });
  return (L._draftTeams = out);
}
const auctionTeams = (L) => draftTeams(L).filter((d) => d.x.auction);
const seasonEnd = (d) => (isChamp(d.x, d.owner) ? "🏆" : d.x.runnerUp === d.owner ? "🥈" : d.x.sacko === d.owner ? "💩" : d.t.playoff ? "Playoffs" : "");
const endOrder = (d) => (isChamp(d.x, d.owner) ? 4 : d.x.runnerUp === d.owner ? 3 : d.t.playoff ? 2 : d.x.sacko === d.owner ? 0 : 1);
const draftWord = (x) => (x.auction ? "auction" : "draft");

// Best and worst draft of one season, for its overview and its draft tab.
function draftEnds(L, x) {
  const list = draftTeams(L).filter((d) => d.year === x.year && d.rank).sort((a, b) => a.rank - b.rank);
  if (!list.length) return [];
  const [a, z] = [list[0], list.at(-1)];
  const show = x.auction ? money : signed0;
  return [cell(`Best ${draftWord(x)}`, a.owner, `${show(a.edge)} edge`, "up"), cell(`Worst ${draftWord(x)}`, z.owner, `${show(z.edge)} edge`, "down")];
}
function draftGrades(L, x, link) {
  const list = draftTeams(L).filter((d) => d.year === x.year && d.rank);
  if (!list.length) return null;
  const name = (r) => `${r.name}${x.auction ? ` $${r.bid}` : ""}`;
  return section(
    x.auction ? "Who won the auction" : "Who won the draft",
    x.auction || hasWorth(draftRows({ seasons: [x] })) ? edgeNote(x.auction, true) : "Edge is season points above what those picks usually return. Kickers and defenses don't count.",
    cells(draftEnds(L, x)),
    table(
      [
        { label: "Manager", get: (d) => link("managers", `${slug(d.owner)}/draft`, d.owner), sort: (d) => d.owner },
        (x.auction ? moneyCol : edgeCol)("Edge", (d) => d.edge),
        { label: "Hit", num: true, title: x.auction ? "Share of buys worth their price" : "Share of picks that beat what they cost", get: (d) => pct0(d.hit), sort: (d) => d.hit },
        { label: "Finish", get: seasonEnd, sort: endOrder },
        { label: "Best", get: (d) => name(d.graded[0]), sort: (d) => d.graded[0].edge },
        { label: "Worst", get: (d) => name(d.graded.at(-1)), sort: (d) => -d.graded.at(-1).edge },
        x.auction ? { label: "Unspent", num: true, get: (d) => `$${d.left}`, sort: (d) => d.left } : null,
      ].filter(Boolean),
      list,
      { sort: "Edge" },
    ),
  );
}

function auctionCareers(L) {
  const teams = auctionTeams(L);
  return L.managers
    .map((m) => {
      const mine = teams.filter((d) => d.owner === m.name);
      const scored = mine.filter((d) => d.edge != null).sort((a, b) => b.year - a.year);
      const graded = scored.flatMap((d) => d.graded);
      return { m, name: m.name, mine, scored, graded, rows: mine.flatMap((d) => d.rows), edge: meanOf(scored, (d) => d.edge), recent: meanOf(scored.slice(0, 3), (d) => d.edge), hit: meanOf(graded, (r) => (hitBuy(r) ? 1 : 0)), good: scored.filter((d) => d.edge > 0).length };
    })
    .filter((c) => c.mine.length);
}

// Career edges for the managers board, all as averages a season so long and
// short careers compare. Dynasty is measured in market value, leagues with an auction in dollars, the rest in points.
function careerEdges(L) {
  if (L._edges) return L._edges;
  const trades = judged(allTrades(L));
  const waivers = new Map(waiverTotals(L).map((x) => [x.m.name, L.dynasty ? x.gain / x.n : x.pts / x.n]));
  const tradeYears = new Set(L.seasons.filter((x) => x.trades.length).map((x) => x.year));
  const rookies = L.dynasty ? rookieRows(L).filter((r) => r.edge != null) : [];
  const auction = L.seasons.some((x) => x.auction);
  const drafts = draftTeams(L).filter((d) => d.edge != null && (!auction || d.x.auction));
  return (L._edges = new Map(
    L.managers.map((m) => {
      const years = L.seasons.filter((x) => tradeYears.has(x.year) && x.teams.some((t) => t.owner === m.name)).length;
      const net = addUp(trades, (t) => { const q = t.sides.find((z) => z.owner === m.name); return q ? lead(t, q) : 0; });
      const picks = rookies.filter((r) => r.owner === m.name);
      const draft = L.dynasty ? (picks.length ? addUp(picks, (r) => r.edge) / new Set(picks.map((r) => r.year)).size : null) : meanOf(drafts.filter((d) => d.owner === m.name), (d) => d.edge);
      return [m.name, { draft, trade: years ? net / years : null, waiver: waivers.get(m.name) ?? null }];
    }),
  ));
}

function auctionRecords(L) {
  const teams = auctionTeams(L);
  const rows = teams.flatMap((d) => d.rows);
  if (!rows.length) return [h("p", { class: "note" }, "No auctions on record.")];
  const from = Math.min(...rows.map((r) => r.year));
  const graded = byEdge(rows, -1);
  const scored = teams.filter((d) => d.edge != null).sort((a, b) => b.edge - a.edge);
  const careers = auctionCareers(L);
  const regular = careers.filter((c) => c.scored.length >= 2);
  const player = (r) => r.name;
  const own = (d) => d.owner;
  const yr = (d) => String(d.year);
  const deal = (r) => `$${r.bid}, ${r.owner} ${r.year}`;
  const dollars = (v) => `$${num(v, 0)}`;
  const points = (v) => `${num(v, 0)} pts`;
  const pairs = new Map();
  const pool = new Map();
  for (const r of rows.filter(skillPos))
    for (const [map, key] of [[pairs, `${r.owner}|${r.name}`], [pool, r.name]]) {
      const p = map.get(key) || { owner: r.owner, name: r.name, years: [], bid: 0 };
      p.years.push(r.year);
      p.bid += r.bid;
      map.set(key, p);
    }
  const [loves, market] = [[...pairs.values()], [...pool.values()]];
  const span = (p) => p.years.sort().map((y) => `’${String(y).slice(2)}`).join(" ");
  const run = (d) => `${d.year} ${seasonEnd(d)}`.trim();
  const spent = (d, pos) => addUp(d.rows.filter((r) => r.pos === pos), (r) => r.bid);
  const teamTable = (l) => table([{ label: "Manager", get: own }, { label: "Year", num: true, get: (d) => d.year }, moneyCol("Edge", (d) => d.edge), { label: "Finish", get: seasonEnd, sort: endOrder }], l);
  const over = scored.filter((d) => d.x.complete);
  const kings = over.filter((d) => isChamp(d.x, d.owner));
  const big = graded.filter((r) => r.bid >= 40);
  return [
    section("Best auctions", `${edgeNote(true)} From ${from}.`, teamTable(scored.slice(0, 5))),
    section("Worst auctions", null, teamTable(scored.slice(-5).reverse())),
    section("Best bargains", null, edgeTable(graded.slice(0, 10), true)),
    section("Biggest busts", null, edgeTable(graded.slice(-10).reverse(), true)),
    section(
      "Highest price paid",
      null,
      cells(
        ["QB", "RB", "WR", "TE", "K", "D/ST"].map((p) => {
          const f = best(rows.filter((r) => r.pos === p), (r) => r.bid);
          return f && cell(p, `$${f.value}`, f.holders.length > 2 ? `${f.holders.length} players` : f.holders.map((r) => `${r.name}, ${r.owner} ${r.year}`).join(" · "));
        }),
      ),
    ),
    section(
      "Purchases",
      null,
      records(
        record("Most points from a buy", best(graded, (r) => r.pts), points, player, deal),
        record("Best $1 player", best(graded.filter((r) => r.bid === 1), (r) => r.pts), points, player, (r) => `${r.owner} ${r.year}`),
        record("Best return on $40 or more", best(big, (r) => r.edge), money, player, deal),
        record("Fewest points, $40 or more", best(big, (r) => r.pts, "min"), points, player, deal),
      ),
    ),
    section(
      "One auction",
      null,
      records(
        record("Most spent on two players", best(teams, (d) => addUp(d.rows.slice(0, 2), (r) => r.bid)), dollars, own, (d) => `${d.year}, ${d.rows.slice(0, 2).map(player).join(" & ")}`),
        record("Cheapest top buy", best(teams, (d) => d.rows[0].bid, "min"), dollars, own, (d) => `${d.year}, ${d.rows[0].name}`),
        record("Most players at $20 or more", best(teams, (d) => d.rows.filter((r) => r.bid >= 20).length), String, own, yr),
        record("Most $1 players", best(teams, (d) => d.dollar), String, own, yr),
        record("Most spent on running backs", best(teams, (d) => spent(d, "RB")), dollars, own, yr),
        record("Most spent on receivers", best(teams, (d) => spent(d, "WR")), dollars, own, yr),
        record("Most money left unspent", best(teams, (d) => d.left || NaN), dollars, own, yr),
        record("Best hit rate", best(scored, (d) => d.hit), pct0, own, yr),
      ),
    ),
    section(
      "Did it matter?",
      null,
      records(
        record("Best auction, missed the playoffs", best(over.filter((d) => !d.t.playoff), (d) => d.edge), money, own, run),
        record("Worst auction, made the playoffs", best(over.filter((d) => d.t.playoff), (d) => d.edge, "min"), money, own, run),
        record("Best auction by a champion", best(kings, (d) => d.edge), money, own, yr),
        record("Worst auction by a champion", best(kings, (d) => d.edge, "min"), money, own, yr),
        record("Best auction, got the Sacko", best(over.filter((d) => d.x.sacko === d.owner), (d) => d.edge), money, own, yr),
      ),
    ),
    section(
      "Careers",
      "Averages need two graded auctions.",
      records(
        record("Best average edge", best(regular, (c) => c.edge), money, (c) => c.name, (c) => plural(c.scored.length, "auction")),
        record("Worst average edge", best(regular, (c) => c.edge, "min"), money, (c) => c.name, (c) => plural(c.scored.length, "auction")),
        record("Auctions won (best edge)", best(careers, (c) => c.scored.filter((d) => d.rank === 1).length), String, (c) => c.name),
        record("Best hit rate", best(regular, (c) => c.hit), pct0, (c) => c.name),
        record("Bought the same player most", best(loves, (p) => p.years.length), (v) => `${v}×`, (p) => p.owner, (p) => `${p.name} ${span(p)}`),
        record("Most spent on one player", best(loves, (p) => p.bid), dollars, (p) => p.owner, (p) => `${p.name} ${span(p)}`),
        record("Most money drawn by a player", best(market, (p) => p.bid), dollars, (p) => p.name, (p) => plural(p.years.length, "auction")),
      ),
    ),
  ];
}

function auctionInsights(L, link, tab) {
  const teams = auctionTeams(L);
  const careers = auctionCareers(L).filter((c) => c.m.active);
  const rows = teams.flatMap((d) => d.rows);
  const graded = byEdge(rows, -1);
  const from = Math.min(...rows.map((r) => r.year));
  const who = () => ({ label: "Manager", get: (c) => link("managers", `${c.m.slug}/draft`, c.name), sort: (c) => c.name });
  const POS4 = ["QB", "RB", "WR", "TE"];
  const tier = ([, a, b]) => (r) => r.bid >= a && r.bid <= b;
  const hitOf = (l) => meanOf(l, (r) => (hitBuy(r) ? 1 : 0));
  const lift = (c, f) => meanOf(c.graded.filter(f), (r) => r.edge);
  const over = teams.filter((d) => d.x.complete && d.edge != null);
  const ends = [["Champions", (d) => isChamp(d.x, d.owner)], ["Playoff teams", (d) => d.t.playoff], ["Missed", (d) => !d.t.playoff], ["Sackos", (d) => d.x.sacko === d.owner]];
  const top = over.filter((d) => d.rank <= d.of / 2);
  const low = over.filter((d) => d.rank > d.of / 2);
  const made = (l) => pct0(meanOf(l, (d) => (d.t.playoff ? 1 : 0)));
  const kings = over.filter((d) => isChamp(d.x, d.owner));
  const years = [...new Set(rows.map((r) => r.year))];
  // Purchases are numbered in the order they came up, so split each auction in three.
  const last = new Map(years.map((y) => [y, Math.max(...rows.filter((r) => r.year === y).map((r) => r.no))]));
  const stages = ["First third", "Middle third", "Last third"].map((label, i) => {
    const l = graded.filter((r) => Math.floor(((r.no - 1) / last.get(r.year)) * 3) === i);
    return { label, bid: meanOf(l, (r) => r.bid), edge: meanOf(l, (r) => r.edge), hit: hitOf(l) };
  });
  const yearly = years.map((year) => {
    const l = rows.filter((r) => r.year === year);
    return { year, split: splitOf(l), top: best(l, (r) => r.bid).holders[0] };
  });
  const usual = (l) => (l.length >= 5 ? `${num(meanOf(l, (r) => r.pts), 0)} · ${pct0(hitOf(l))}` : "·");
  const [leaders, decides, buys, byPrice, byPos, styles, timing, market] = [
    section(
      "Who runs the best auction",
      `${edgeNote(true)} Hit is the share of buys worth their price. Good is auctions that came out ahead. From ${from}.`,
      table(
        [
          who(),
          moneyCol("Edge", (c) => c.edge, "Average edge per auction"),
          { label: "Hit", num: true, get: (c) => (c.hit == null ? "·" : pct0(c.hit)), sort: (c) => c.hit ?? -1 },
          { label: "Good", num: true, get: (c) => `${c.good}/${c.scored.length}`, sort: (c) => c.good / (c.scored.length || 1) },
          moneyCol("Last 3", (c) => c.recent, "Average edge over the last three auctions"),
        ],
        careers,
        { sort: "Edge" },
      ),
    ),
    over.length
      ? section(
          "Does the auction decide the season?",
          "Average edge by how the season ended.",
          cells(
            ends.map(([label, f]) => {
              const l = over.filter(f);
              return l.length ? cell(label, money(meanOf(l, (d) => d.edge)), `average rank ${num(meanOf(l, (d) => d.rank), 1)}`) : null;
            }),
            cell("Top-half auctions", made(top), "made the playoffs"),
            cell("Bottom-half auctions", made(low), "made the playoffs"),
          ),
          table(
            [
              { label: "Champion", get: (d) => d.owner },
              { label: "Year", num: true, get: (d) => d.year },
              { label: "Rank", num: true, get: (d) => `${d.rank}/${d.of}`, sort: (d) => -d.rank },
              moneyCol("Edge", (d) => d.edge),
              { label: "Best buy", get: (d) => `${d.graded[0].name} $${d.graded[0].bid}`, sort: (d) => d.graded[0].edge },
            ],
            kings,
            { sort: "Year" },
          ),
        )
      : null,
    section(
      "What the money buys",
      "Average season points at each price, then how often the buy was worth his price. A dot means fewer than five buys.",
      table(
        [
          { label: "Price", get: (t) => t[0], fixed: true },
          ...POS4.map((p) => ({ label: p, num: true, fixed: true, get: (t) => usual(graded.filter((r) => r.pos === p && tier(t)(r))) })),
        ],
        TIERS,
      ),
    ),
    section("Edge by price", "Average edge a buy, by what was paid.", table([who(), ...TIERS.map((t) => moneyCol(t[0], (c) => lift(c, tier(t))))], careers, { sort: "$40+" })),
    section("Edge by position", "Average edge a buy, by position.", table([who(), ...POS4.map((p) => moneyCol(p, (c) => lift(c, (r) => r.pos === p)))], careers, { sort: "RB" })),
    section(
      "Spending styles",
      "Share of budget by position. Top 2 is the share spent on the two priciest players, $1s is one-dollar players a year, and Left is the average unspent.",
      table(
        [
          who(),
          { label: "Top 2", num: true, get: (c) => pct0(meanOf(c.mine, (d) => d.top2)), sort: (c) => meanOf(c.mine, (d) => d.top2) },
          ...POS4.map((p) => ({ label: p, num: true, get: (c) => pct0(splitOf(c.rows)[p]), sort: (c) => splitOf(c.rows)[p] })),
          { label: "$1s", num: true, get: (c) => num(meanOf(c.mine, (d) => d.dollar), 1), sort: (c) => meanOf(c.mine, (d) => d.dollar) },
          { label: "Left", num: true, get: (c) => `$${num(meanOf(c.mine, (d) => d.left), 0)}`, sort: (c) => meanOf(c.mine, (d) => d.left) },
        ],
        careers,
        { sort: "Top 2" },
      ),
    ),
    section(
      "When to buy",
      "By the order players came up for bid.",
      table(
        [
          { label: "Came up", get: (r) => r.label, fixed: true },
          { label: "Avg price", num: true, fixed: true, get: (r) => `$${num(r.bid, 0)}` },
          { ...moneyCol("Edge", (r) => r.edge), fixed: true, get: (r) => money(r.edge) },
          { label: "Hit", num: true, fixed: true, get: (r) => pct0(r.hit) },
        ],
        stages,
      ),
    ),
    section(
      "How the market moved",
      "Share of the whole league's money by position each year.",
      table(
        [
          { label: "Year", get: (y) => y.year },
          ...POS4.map((p) => ({ label: p, num: true, get: (y) => pct0(y.split[p]), sort: (y) => y.split[p] })),
          { label: "Top price", get: (y) => `${y.top.name} $${y.top.bid}`, sort: (y) => y.top.bid },
        ],
        yearly,
        { sort: "Year" },
      ),
    ),
  ];
  return tab === "works" ? [decides, buys, timing, market] : [leaders, byPrice, byPos, styles];
}

// ---------- How titles were built ----------

const WAYS = { Startup: "w1", Draft: "w1", Rookies: "w4", Trades: "w2", Waivers: "w3" };
const waysOf = (L) => (L.dynasty ? ["Startup", "Rookies", "Trades", "Waivers"] : ["Draft", "Trades", "Waivers"]);
const sumWays = (...list) => {
  const out = {};
  for (const by of list) for (const [k, v] of Object.entries(by || {})) out[k] = (out[k] || 0) + v;
  return out;
};
const shareOf = (by, k) => (by[k] || 0) / (addUp(Object.values(by), (v) => v) || 1);

// Whole percentages that always add to 100.
function wholeShares(by, ways) {
  const raw = ways.map((k) => shareOf(by, k) * 100);
  const out = raw.map(Math.floor);
  let left = 100 - out.reduce((n, v) => n + v, 0);
  for (const i of raw.map((v, i) => [v - Math.floor(v), i]).sort((a, b) => b[0] - a[0]).map((q) => q[1])) if (left-- > 0) out[i]++;
  return out;
}
function waysBar(by, ways) {
  const pct = wholeShares(by, ways);
  return h(
    "div",
    { class: "ways", role: "img", "aria-label": ways.map((k, i) => `${k} ${pct[i]}%`).join(", ") },
    ways.map((k, i) => (pct[i] ? h("span", { class: WAYS[k], style: `flex-grow:${pct[i]}`, title: `${k} ${pct[i]}%` }, pct[i] >= 6 ? `${pct[i]}%` : null) : null)),
  );
}

function titleBuilds(L) {
  const over = L.seasons.filter((x) => x.complete && Object.keys(x.core || {}).length);
  if (!over.length) return null;
  const list = over.flatMap((x) => Object.keys(x.core).map((owner) => ({ x, year: x.year, owner, by: sumWays(x.built[owner], x.playoffs.built?.[owner]), post: x.playoffs.built?.[owner], core: x.core[owner] })));
  const field = sumWays(...over.flatMap((x) => Object.entries(x.built).filter(([n]) => !isChamp(x, n)).map(([, by]) => by)));
  const champs = sumWays(...list.map((b) => b.by));
  const ways = waysOf(L).filter((k) => champs[k] || field[k]);
  const how = (c) => (c[2] === "Trades" ? "trade" : c[2] === "Waivers" ? `waivers${c[4] ? `, ${c[4]}` : ""}` : c[2] === "Rookies" ? `rookie pick${c[4] ? `, ${c[4]}` : ""}` : c[4] || "drafted");
  return section(
    "How titles were built",
    `Where each champion's points came from, playoffs included, ${Math.min(...over.map((x) => x.year))} on. Kickers and defenses don't count. A player dropped and re-added counts as waivers.`,
    h("p", { class: "ways-key" }, ways.map((k) => h("span", {}, h("i", { class: WAYS[k] }), k))),
    h("div", { class: "ways-row" }, h("p", {}, h("b", {}, "All champions")), waysBar(champs, ways)),
    h("div", { class: "ways-row" }, h("p", {}, h("b", {}, "Everyone else")), waysBar(field, ways)),
    h(
      "div",
      { class: "trades builds" },
      list.map((b) =>
        h(
          "div",
          { class: "build" },
          h("p", {}, h("b", {}, `🏆 ${b.owner}`), ` ${b.year}`, b.x.co?.length ? h("small", {}, " Co-champion") : null),
          waysBar(b.by, ways),
          h("ul", {}, b.core.slice(0, 4).map((c) => h("li", {}, h("span", {}, c[0], h("small", {}, ` ${how(c)}`)), h("b", {}, num(c[3], 0))))),
        ),
      ),
    ),
    list.some((b) => b.post)
      ? h("details", { class: "fold" }, h("summary", {}, "Playoff games only"), table([{ label: "Champion", get: (b) => b.owner }, { label: "Year", num: true, get: (b) => b.year }, ...ways.map((k) => ({ label: k, num: true, get: (b) => `${num(shareOf(b.post, k) * 100, 0)}%`, sort: (b) => shareOf(b.post, k) }))], list.filter((b) => b.post), { sort: "Year" }))
      : null,
  );
}

// ---------- Playoff droughts ----------

// Runs of seasons a manager made or missed the playoffs, counting only seasons
// they were in the league.
function playoffRuns(L) {
  if (L._runs) return L._runs;
  const done = new Set(L.seasons.filter((x) => x.regularDone).map((x) => x.year));
  return (L._runs = L.managers.map((m) => {
    const runs = [];
    for (const t of m.teams.filter((q) => done.has(q.year)).sort((a, b) => a.year - b.year)) {
      const last = runs.at(-1);
      if (last?.in === t.playoff) [last.n, last.to] = [last.n + 1, t.year];
      else runs.push({ m, name: m.name, in: t.playoff, n: 1, from: t.year, to: t.year });
    }
    const longest = (made) => runs.filter((r) => r.in === made).sort((a, b) => b.n - a.n || b.to - a.to)[0] || null;
    const now = runs.at(-1);
    return { m, name: m.name, runs, dry: longest(false), wet: longest(true), now: now && !now.in ? now : null, streak: now?.in ? now : null };
  }));
}
const spanOf = (r) => (r.from === r.to ? String(r.from) : `${r.from}–${String(r.to).slice(2)}`);
function droughtTable(L, link) {
  const list = playoffRuns(L).filter((r) => r.m.active && r.runs.length);
  if (!list.length) return null;
  const first = Math.min(...L.seasons.filter((x) => x.regularDone).map((x) => x.year));
  const run = (label, k, title) => ({ label, title, num: true, get: (r) => (r[k] ? h("span", {}, String(r[k].n), h("small", { class: "cut" }, ` ${spanOf(r[k])}`)) : "·"), sort: (r) => r[k]?.n ?? 0 });
  return section(
    "Playoff droughts",
    `Seasons in a row without a playoff trip, ${first} on.`,
    table([{ label: "Manager", get: (r) => link("managers", `${r.m.slug}/playoffs`, r.name), sort: (r) => r.name }, run("Longest", "dry"), { label: "Now", num: true, title: "Current drought", get: (r) => r.now?.n ?? "·", sort: (r) => r.now?.n ?? 0 }, run("Best run", "wet", "Most playoff trips in a row")], list, { sort: "Longest" }),
  );
}
function droughtRecords(L) {
  const list = playoffRuns(L);
  const who = (r) => r.name;
  const all = (made) => list.flatMap((r) => r.runs.filter((q) => q.in === made));
  return [
    record("Longest playoff drought", best(all(false), (r) => r.n), (v) => plural(v, "season"), who, spanOf),
    record("Longest drought right now", best(list.filter((r) => r.m.active && r.now).map((r) => r.now), (r) => r.n), (v) => plural(v, "season"), who, (r) => `since ${r.from}`),
    record("Most playoff trips in a row", best(all(true), (r) => r.n), String, who, spanOf),
  ];
}

// ---------- Waivers ----------

const GEM = 30;
function waiverTotals(L, seasons = L.seasons) {
  return L.managers
    .map((m) => {
      const yearly = seasons.filter((x) => x.waivers?.[m.name]).map((x) => ({ year: x.year, v: x.waivers[m.name] }));
      const sum = (i) => yearly.reduce((n, y) => n + y.v[i], 0);
      return { m, yearly, n: yearly.length, adds: sum(0), used: sum(1), pts: sum(2), gems: sum(3), purse: sum(4), gain: sum(5) };
    })
    .filter((x) => x.adds);
}
const gemOf = (L) => (inCash(L) ? 15 : L.dynasty ? GEM : 50);
const pickupRule = (L) =>
  `Value is what each player was worth from the pickup until his manager dropped him, started or not: points above the best player outside the league's starting lineups${inCash(L) ? ", priced in that year's auction dollars" : ""}. Anyone traded away counts to the end of the season.`;
const pickupNote = (L) => (L.dynasty ? "Points above replacement while started. No kickers or defenses." : `${pickupRule(L)} No kickers or defenses.`);
const pickupValue = (L) => (inCash(L) ? (n) => `$${num(n, 0)}` : signed1);
const waiverNote = (L) =>
  `${L.dynasty ? "Points are above replacement in the weeks the player started, until he left the team." : pickupRule(L)} A gem is a pickup worth ${inCash(L) ? "$" : ""}${gemOf(L)} or more. No kickers or defenses.${L.dynasty ? " Value is market value gained between the pickup and today, or the day he left." : ""}`;

function waiversView(L, tab, link) {
  if (tab === "all") return movesView(L, "waivers");
  const list = waiverTotals(L);
  if (!list.length) return [h("p", { class: "note" }, "No waiver detail on record.")];
  const cash = inCash(L);
  const col = cash ? moneyCol : edgeCol;
  const unit = cash ? "Worth" : "Points";
  const runs = list.flatMap((x) => x.yearly.map((y) => ({ owner: x.m.name, year: y.year, adds: y.v[0], pts: y.v[2], gain: y.v[5] }))).sort((a, b) => b.pts - a.pts);
  const adds = L.seasons.flatMap((x) => x.pickups.map((p) => ({ p, y: x.year }))).sort((a, b) => b.p[5] - a.p[5]);
  const runTable = (l) => table([{ label: "Manager", get: (r) => r.owner }, { label: "Year", num: true, get: (r) => r.year }, { label: "Adds", num: true, get: (r) => r.adds }, col(unit, (r) => r.pts)], l);
  const [ledger, ...records] = [
    section(
      "Waiver ledger",
      `${waiverNote(L)} ${since(L)} on.`,
      table(
        [
          { label: "Manager", get: (x) => link("managers", `${x.m.slug}/waivers`, x.m.name), sort: (x) => x.m.name },
          L.dynasty ? edgeCol("Value", (x) => x.gain, "Market value gained") : null,
          col(unit, (x) => x.pts, cash ? "Total worth of every pickup" : "Points above replacement"),
          col("A year", (x) => x.pts / x.n, cash ? "Dollars a season" : "Points a season"),
          { label: "Adds", num: true, get: (x) => x.adds },
          { label: "Gems", num: true, title: `Pickups worth ${cash ? "$" : ""}${gemOf(L)} or more`, get: (x) => x.gems },
          { label: "Used", num: true, title: "Share of pickups who ever started", get: (x) => `${num((x.used / x.adds) * 100, 0)}%`, sort: (x) => x.used / x.adds },
          L.dynasty ? null : { label: "Budget", num: true, title: "Average share of the season's bidding money spent on these pickups", get: (x) => `${num((x.purse / x.n) * 100, 0)}%`, sort: (x) => x.purse / x.n },
        ].filter(Boolean),
        list,
        { sort: L.dynasty ? "Value" : unit },
      ),
    ),
    section(
      "All-time best waiver adds",
      pickupNote(L),
      table(
        [
          { label: "Player", get: (r) => r.p[1] },
          { label: unit, num: true, get: (r) => pickupValue(L)(r.p[5]), sort: (r) => r.p[5] },
          { label: "Pos", get: (r) => r.p[2] },
          { label: "By", get: (r) => r.p[0] },
          { label: "Added", num: true, get: (r) => `${r.y} W${r.p[3]}`, sort: (r) => r.y * 100 + r.p[3] },
          { label: "Starts", num: true, get: (r) => r.p[4] },
        ],
        adds.slice(0, 25),
        { sort: unit, limit: 10 },
      ),
    ),
    section("Best waiver seasons", null, runTable(runs.slice(0, 5))),
    section("Worst waiver seasons", null, runTable(runs.slice(-5).reverse())),
  ];
  return tab === "records" ? records : [ledger];
}

// ---------- Playoffs ----------

const PLAYOFF_TABS = [["titles", "Titles"], ["ledger", "Leaders"], ["records", "Records"], ["matchups", "Matchups"], ["players", "Players"]];
const roundName = (g) => (g.sacko ? (g.depth ? "Sacko semifinal" : "Sacko final") : ["Final", "Semifinal", "Quarterfinal"][g.depth] || "Early round");
const total = (v) => v.reduce((n, x) => n + x, 0);
const pts = (n) => num(n, Number.isInteger(n) ? 0 : 1);

// Every playoff game, and one row per team in it. Rows carry the season's
// regular average, to show who raises their game.
function playoffsOf(L) {
  if (L._playoffs) return L._playoffs;
  const games = L.seasons.flatMap((x) => {
    const team = new Map(x.teams.map((t) => [t.id, t]));
    return (x.playoffs?.games || []).map((g) => {
      const [a, b] = [team.get(g.a), team.get(g.b)];
      // Weeks not kicked off yet read as zero.
      const played = g.live ? g.weeks.filter((_, i) => g.pa[i] || g.pb[i]).length : g.pa.length;
      const cut = (v) => v?.slice(0, played);
      const side = (t, own, plain, low) => ({ t, owner: t.owner, seed: t.seed, own: cut(own), plain: cut(plain || own), low: cut(low || plain || own), sum: total(cut(own)) });
      const [A, B] = [side(a, g.pa, g.xa, g.la), side(b, g.pb, g.xb, g.lb)];
      const win = g.won == null ? null : g.won === g.a ? A : B;
      return { ...g, x, year: x.year, A, B, win, lose: win && (win === A ? B : A), shared: !g.live && !win, played };
    });
  });
  const rows = games
    .filter((g) => !g.live && !g.sacko)
    .flatMap((g) => [[g.A, g.B], [g.B, g.A]].map(([me, opp]) => ({ g, year: g.year, depth: g.depth, owner: me.owner, opp: opp.owner, me, them: opp, res: g.shared ? "T" : g.win === me ? "W" : "L" })));
  return (L._playoffs = { games, rows, main: games.filter((g) => !g.sacko), done: games.filter((g) => !g.live && !g.sacko) });
}
const scoreLine = (g) => {
  const [w, l] = g.win ? [g.win, g.lose] : g.A.sum >= g.B.sum ? [g.A, g.B] : [g.B, g.A];
  return `${w.owner} ${pts(w.sum)}, ${l.owner} ${pts(l.sum)}`;
};
const wlt = (list) => ["W", "L", "T"].map((k) => list.filter((r) => r.res === k).length);

function playoffLedger(L) {
  const { rows, main } = playoffsOf(L);
  const era = (r) => !L.averagesFrom || r.year >= L.averagesFrom;
  return L.managers
    .map((m) => {
      const mine = rows.filter((r) => r.owner === m.name);
      // A shared final was never settled on the field, so its score is left out.
      const weeks = mine.filter((r) => !r.g.shared).flatMap((r) => r.me.plain.map((v) => ({ v, lift: v - r.me.t.avg, era: era(r) })));
      const avg = (l, f) => (l.length ? total(l.map(f)) / l.length : null);
      const [w, l, t] = wlt(mine);
      return {
        m, mine, w, l, t,
        trips: m.playoffYears.length,
        finals: main.filter((g) => g.depth === 0 && (g.A.owner === m.name || g.B.owner === m.name)).length,
        avg: avg(weeks.filter((q) => q.era), (q) => q.v),
        lift: avg(weeks, (q) => q.lift),
      };
    })
    .filter((x) => x.trips);
}

function liveGames(L) {
  const live = playoffsOf(L).games.filter((g) => g.live);
  if (!live.length) return null;
  const now = (g) => (g.played ? `${scoreLine(g)}${g.weeks.length > 1 ? ` · week ${g.played} of ${g.weeks.length}` : ""}` : `${g.A.owner} vs ${g.B.owner} · not started`);
  return section(`Being played now, ${live[0].year}`, "Doesn't count in the numbers here until it's final.", cells(live.sort((a, b) => (a.sacko ? 1 : 0) - (b.sacko ? 1 : 0)).map((g) => cell(roundName(g), now(g), `week${g.weeks.length > 1 ? `s ${g.weeks[0]}–${g.weeks.at(-1)}` : ` ${g.weeks[0]}`}`, g.sacko ? null : "gold"))));
}

function bracketCard(x, games) {
  const mine = games.filter((g) => g.year === x.year);
  const final = mine.find((g) => g.depth === 0 && !g.sacko);
  const kings = [x.champion, ...(x.co || [])].filter(Boolean);
  const seed = (n) => x.teams.find((t) => t.owner === n)?.seed;
  const byes = (x.playoffs.byes || []).map((id) => x.teams.find((t) => t.id === id)?.owner);
  const line = (g) => {
    const [w, l] = g.win ? [g.win, g.lose] : [g.A, g.B];
    const team = (q, on) => h("span", { class: on ? "b-win" : null }, h("small", {}, q.seed), ` ${q.owner} `, h("b", {}, g.played ? pts(q.sum) : "–"));
    return h("li", {}, h("span", { class: "r-label" }, roundName(g)), team(w, Boolean(g.win)), team(l, false));
  };
  return h(
    "details",
    { class: "trade bracket" },
    h(
      "summary",
      {},
      h("span", { class: "t-when" }, String(x.year)),
      h("span", { class: "t-sum" }, kings.length ? h("b", {}, kings.join(" & ")) : h("b", {}, "In progress"), final && kings.length ? (final.shared ? " shared the title" : ` beat ${final.lose.owner} ${pts(final.win.sum)}–${pts(final.lose.sum)}`) : final ? ` ${final.A.owner} vs ${final.B.owner}` : ""),
      h("span", { class: "t-net" }, kings.length ? h("small", {}, `${kings.map((k) => ordinal(seed(k))).join(" & ")} seed${kings.length > 1 ? "s" : ""}`) : null),
    ),
    h("ul", { class: "b-games" }, [...mine].sort((a, b) => (a.sacko ? 1 : 0) - (b.sacko ? 1 : 0) || b.depth - a.depth).map(line)),
    byes.length ? h("p", { class: "note" }, `First-round byes: ${byes.join(" and ")}.`) : null,
  );
}

function playoffTitles(L) {
  const { games, done, rows } = playoffsOf(L);
  const seasons = L.seasons.filter((x) => x.playoffs?.games.length);
  const over = seasons.filter((x) => x.complete);
  const seeds = [...new Set(over.flatMap((x) => x.teams.filter((t) => t.playoff).map((t) => t.seed)))].sort((a, b) => a - b);
  const table1 = seeds.map((n) => {
    const mine = rows.filter((r) => r.me.seed === n && r.g.x.complete);
    const [w, l, t] = wlt(mine);
    return { n, w, l, t, finals: mine.filter((r) => r.depth === 0).length, titles: over.filter((x) => x.teams.some((q) => q.seed === n && isChamp(x, q.owner))).length };
  });
  const settled = done.filter((g) => g.win);
  const chalk = settled.filter((g) => g.win.seed < g.lose.seed).length;
  const byes = rows.filter((r) => (r.g.x.playoffs.byes || []).includes(r.me.t.id) && r.depth === Math.max(...rows.filter((q) => q.year === r.year && q.owner === r.owner).map((q) => q.depth)));
  const [bw, bl] = wlt(byes);
  // The same two teams' regular-season meetings, when one of them won more.
  const again = settled
    .map((g) => {
      const met = [...g.x.byWeek.values()].flat().filter((r) => r.owner === g.win.owner && r.opp === g.lose.owner);
      return Math.sign(met.reduce((n, r) => n + Math.sign(r.margin), 0));
    })
    .filter(Boolean);
  return [
    liveGames(L),
    section("Brackets", "Tap a year for every score. The small number is the seed.", h("div", { class: "trades" }, seasons.map((x) => bracketCard(x, games)))),
    over.length
      ? section(
          "Does the seed matter?",
          null,
          cells(
            cell("Better seed wins", settled.length ? `${num((chalk / settled.length) * 100, 0)}%` : null, `${chalk} of ${settled.length} games`),
            cell("Top seed's titles", `${table1[0]?.titles ?? 0} of ${over.length}`),
            byes.length ? cell("After a bye", `${bw}-${bl}`, "in the first game back") : null,
            again.length ? cell("Rematches", `${num((again.filter((q) => q > 0).length / again.length) * 100, 0)}%`, `won by whoever won the regular-season series (${again.length})`) : null,
          ),
          table(
            [
              { label: "Seed", get: (r) => ordinal(r.n), sort: (r) => -r.n },
              { label: "Record", num: true, get: (r) => rec(r.w, r.l, r.t), sort: (r) => winPct(r.w, r.l, r.t) },
              { label: "Finals", num: true, get: (r) => r.finals },
              { label: "Titles", num: true, get: (r) => r.titles },
            ],
            table1,
            { sort: "Seed" },
          ),
        )
      : null,
    titleBuilds(L),
  ];
}

function playoffManagers(L, link) {
  const list = playoffLedger(L);
  const never = L.managers.filter((m) => m.active && !m.playoffYears.length).map((m) => m.name);
  return [
    section(
      "Playoff ledger",
      `Average is points a week${L.averagesFrom ? `, ${L.averagesFrom} on` : ""}. Lift is how that compares with the same team's regular season. Consolation games don't count.`,
      table(
        [
          { label: "Manager", get: (x) => link("managers", `${x.m.slug}/playoffs`, x.m.name), sort: (x) => x.m.name },
          { label: "Record", num: true, get: (x) => rec(x.w, x.l, x.t), sort: (x) => x.w - x.l + x.w / 100 },
          { label: "Trips", num: true, get: (x) => `${x.trips}/${x.m.playoffSeasons}`, sort: (x) => x.trips },
          { label: "Finals", num: true, get: (x) => x.finals },
          { label: "Titles", num: true, get: (x) => x.m.titles.length },
          { label: "Avg", num: true, get: (x) => (x.avg == null ? "·" : num(x.avg, 1)), sort: (x) => x.avg ?? -1 },
          { ...edgeCol("Lift", (x) => x.lift, "Points a week above the regular season"), get: (x) => (x.lift == null ? "·" : signed1(x.lift)) },
        ],
        list,
        { sort: "Record" },
      ),
      never.length ? h("p", { class: "note" }, `Never made it: ${never.join(", ")}.`) : null,
    ),
    droughtTable(L, link),
  ];
}

function playoffRecords(L) {
  const { done, rows, games } = playoffsOf(L);
  if (!done.length) return [h("p", { class: "note" }, "No finished playoff games yet.")];
  const lowOk = (r) => !L.lowFrom || r.year >= L.lowFrom;
  const real = done.filter((g) => g.win);
  const weeks = rows.filter((r) => !r.g.shared).flatMap((r) => r.me.plain.map((v, i) => ({ owner: r.owner, year: r.year, v, low: r.me.low[i], week: r.g.weeks[i], g: r.g })));
  const who = (x) => x.owner;
  const when = (x) => `${x.year} W${x.week}`;
  const long = Math.max(...real.map((g) => g.played));
  const same = real.filter((g) => g.played === long);
  const gw = (g) => g.win.owner;
  const vs = (g) => `over ${g.lose.owner}, ${g.year} ${roundName(g).toLowerCase()}`;
  const margin = (g) => g.win.sum - g.lose.sum;
  const back = (g) => (g.played > 1 ? g.lose.own[0] - g.win.own[0] : NaN);
  const over = L.seasons.filter((x) => x.complete);
  const kings = over.flatMap((x) => x.teams.filter((t) => isChamp(x, t.owner)));
  const runs = kings
    .map((t) => ({ t, w: weeks.filter((q) => q.year === t.year && q.owner === t.owner) }))
    .filter((r) => r.w.length)
    .map((r) => ({ owner: r.t.owner, year: r.t.year, avg: total(r.w.map((q) => q.v)) / r.w.length }));
  const ledger = playoffLedger(L);
  const name = (x) => x.m.name;
  const latest = Math.max(...L.seasons.filter((x) => x.regularDone).map((x) => x.year));
  const streak = (m, ok) => {
    let n = 0, top = 0;
    for (const r of [...m.mine].sort((a, b) => a.year - b.year || b.depth - a.depth)) top = Math.max(top, (n = ok(r) ? n + 1 : 0));
    return top;
  };
  const inRow = (x) => {
    const ys = new Set(x.m.playoffYears);
    return Math.max(...x.m.playoffYears.map((y) => { let n = 1; while (ys.has(y + n)) n++; return n; }));
  };
  const one = (n) => num(n, 1);
  const lows = weeks.filter(lowOk);
  const span = long > 1 ? ` in a ${long === 2 ? "two" : long}-week round` : "";
  const sackos = games.filter((g) => g.sacko && !g.live);
  const notes = [L.lowFrom ? `Low scores count ${L.lowFrom} on.` : null, L.lowUsesMax ? "Fewest points uses max points, the best lineup available. Weekly scores leave out kickers and defenses." : null, done.some((g) => g.shared) ? "The shared 2022 final's score is left out." : null].filter(Boolean).join(" ");
  return [
    section(
      "Scoring",
      notes || null,
      records(
        record("Most points in a week", best(weeks, (w) => w.v), num, who, when),
        record(`Fewest points in a week${L.lowUsesMax ? " (max points)" : ""}`, best(lows, (w) => w.low, "min"), num, who, when),
        long > 1 ? record(`Most points${span}`, best(rows.filter((r) => r.g.win && r.g.played === long), (r) => r.me.sum), num, who, (r) => `${r.year} ${roundName(r.g).toLowerCase()}`) : null,
        record("Best title run, points a week", best(runs, (r) => r.avg), one, who, (r) => String(r.year)),
        kings.length < 3 ? null : record("Lowest-scoring champion", best(runs.filter(lowOk), (r) => r.avg, "min"), one, who, (r) => String(r.year)),
      ),
    ),
    section(
      "Games",
      long > 1 ? "Margins cover the whole round." : null,
      records(
        record("Biggest blowout", best(real, margin), num, gw, vs),
        record("Closest game", best(real, margin, "min"), num, gw, vs),
        real.filter((g) => !g.depth).length < 3 ? null : record("Closest final", best(real.filter((g) => !g.depth), margin, "min"), num, gw, (g) => `over ${g.lose.owner}, ${g.year}`),
        long > 1 ? record("Biggest comeback after week one", best(real.filter((g) => back(g) > 0), back), num, gw, vs) : null,
        record(`Most points in a loss${span}`, best(same, (g) => g.lose.sum), num, (g) => g.lose.owner, (g) => `to ${g.win.owner}, ${g.year}`),
        record(`Fewest points in a win${span}`, best(same.filter(lowOk), (g) => g.win.sum, "min"), num, gw, vs),
      ),
    ),
    section(
      "Careers",
      null,
      records(
        record("Most titles", best(ledger, (x) => x.m.titles.length), String, name),
        record("Most finals", best(ledger, (x) => x.finals), String, name),
        record("Most trips", best(ledger, (x) => x.trips), String, name),
        record("Most wins", best(ledger, (x) => x.w), String, name),
        record("Longest win streak", best(ledger, (x) => streak(x, (r) => r.res === "W")), String, name),
        over.length > 2 ? record("Most trips in a row", best(ledger, inRow), String, name) : null,
        over.length > 2 ? record("Most trips, no title", best(ledger.filter((x) => !x.m.titles.length), (x) => x.trips), String, name) : null,
        over.length > 2 ? record("Longest active drought", best(ledger.filter((x) => x.m.active && latest > x.m.playoffYears.at(-1)), (x) => latest - x.m.playoffYears.at(-1)), (n) => plural(n, "year"), name, (x) => `last trip ${x.m.playoffYears.at(-1)}`) : null,
      ),
    ),
    kings.length < 3 ? null : section(
      "Underdogs",
      null,
      records(
        record("Lowest seed to win it all", best(kings, (t) => t.seed), ordinal, who, (t) => String(t.year)),
        record("Fewest wins by a champion", best(kings, (t) => t.w, "min"), String, who, (t) => `${t.year}, ${rec(t.w, t.l, t.t)}`),
        record("Best record, no title", best(over.flatMap((x) => x.teams.filter((t) => !isChamp(x, t.owner))), (t) => t.pct + t.pf / 1e7), (v) => pct3(Math.floor(v * 1000) / 1000), who, (t) => `${t.year}, ${rec(t.w, t.l, t.t)}`),
      ),
    ),
    sackos.length
      ? section(
          "The Sacko bracket",
          "The losers bracket, where the loser of the final finishes last.",
          records(
            record("Closest escape", best(sackos.filter((g) => g.win), margin, "min"), num, gw, (g) => `over ${g.lose.owner}, ${g.year} ${g.depth ? "semifinal" : "final"}`),
            record("Worst beating", best(sackos.filter((g) => g.win), margin), num, (g) => g.lose.owner, (g) => `by ${g.win.owner}, ${g.year} ${g.depth ? "semifinal" : "final"}`),
          ),
        )
      : null,
  ];
}

function playoffMatchups(L) {
  const { done, rows } = playoffsOf(L);
  if (!done.length) return [h("p", { class: "note" }, "No finished playoff games yet.")];
  const pairs = new Map();
  for (const g of done) {
    const [a, b] = [g.A.owner, g.B.owner].sort();
    const p = pairs.get(`${a}|${b}`) || { a, b, wa: 0, wb: 0, t: 0, list: [] };
    if (!g.win) p.t++;
    else p[g.win.owner === a ? "wa" : "wb"]++;
    p.list.push(g);
    pairs.set(`${a}|${b}`, p);
  }
  const lead = (p) => (p.wa === p.wb ? `Even ${p.wa}-${p.wb}${p.t ? `-${p.t}` : ""}` : p.wa > p.wb ? `${p.a} ${rec(p.wa, p.wb, p.t)}` : `${p.b} ${rec(p.wb, p.wa, p.t)}`);
  const out = L.managers
    .map((m) => {
      const lost = rows.filter((r) => r.owner === m.name && r.res === "L");
      const won = rows.filter((r) => r.owner === m.name && r.res === "W");
      const by = new Map();
      for (const r of lost) by.set(r.opp, (by.get(r.opp) || 0) + 1);
      const top = Math.max(0, ...by.values());
      const names = [...by].filter((q) => q[1] === top).map((q) => q[0]);
      return { m, won: won.length, lost: lost.length, foe: names.length ? `${names.slice(0, 2).join(", ")}${names.length > 2 ? ` +${names.length - 2}` : ""}${top > 1 ? ` ×${top}` : ""}` : "—" };
    })
    .filter((x) => x.won + x.lost);
  return [
    section(
      "Playoff rivalries",
      "Every pair that has met in the playoffs.",
      table(
        [
          { label: "Matchup", get: (p) => `${p.a} vs ${p.b}` },
          { label: "Games", num: true, get: (p) => p.list.length, sort: (p) => p.list.length + Math.max(...p.list.map((g) => g.year)) / 1e5 },
          { label: "Leader", get: lead },
          { label: "Finals", num: true, get: (p) => p.list.filter((g) => !g.depth).length },
          { label: "Last", num: true, get: (p) => Math.max(...p.list.map((g) => g.year)) },
        ],
        [...pairs.values()],
        { sort: "Games", limit: 10 },
      ),
    ),
    section(
      "Who knocks out whom",
      "Teams sent home, times knocked out, and by whom the most.",
      table(
        [
          { label: "Manager", get: (x) => x.m.name },
          { label: "Sent home", num: true, get: (x) => x.won },
          { label: "Out", num: true, get: (x) => x.lost },
          { label: "Most often by", get: (x) => x.foe },
        ],
        out,
        { sort: "Sent home" },
      ),
    ),
  ];
}

const noStat = (pos) => ["K", "DEF", "D/ST"].includes(pos);
function playoffPlayers(L) {
  const all = L.seasons.flatMap((x) => (x.playoffs?.players || []).map(([owner, name, pos, starts, sum, best, week, final]) => ({ x, year: x.year, owner, name, pos, starts, sum, best, week, final })));
  if (!all.length) return [h("p", { class: "note" }, "No playoff lineups on record.")];
  const from = Math.min(...all.map((r) => r.year));
  const career = new Map();
  for (const r of all) {
    const c = career.get(`${r.name}|${r.pos}`) || { name: r.name, pos: r.pos, sum: 0, starts: 0, rings: [], owners: new Set() };
    c.sum += r.sum;
    c.starts += r.starts;
    c.owners.add(r.owner);
    if (r.x.complete && r.final && isChamp(r.x, r.owner)) c.rings.push(`${r.owner} ${r.year}`);
    career.set(`${r.name}|${r.pos}`, c);
  }
  const list = [...career.values()].filter((c) => !noStat(c.pos));
  const rings = list.filter((c) => c.rings.length).sort((a, b) => b.rings.length - a.rings.length || b.sum - a.sum);
  const skill = all.filter((r) => !noStat(r.pos));
  return [
    section(
      "Best playoff performances",
      `A player's best week for a team in the playoffs, ${from} on.`,
      table(
        [
          { label: "Player", get: (r) => r.name },
          { label: "Pts", num: true, get: (r) => num(r.best, 1), sort: (r) => r.best },
          { label: "Pos", get: (r) => r.pos },
          { label: "For", get: (r) => r.owner },
          { label: "When", num: true, get: (r) => `${r.year} W${r.week}`, sort: (r) => r.year * 100 + r.week },
        ],
        [...skill].sort((a, b) => b.best - a.best).slice(0, 25),
        { sort: "Pts", limit: 10 },
      ),
    ),
    section(
      "Playoff points",
      "Scored while started, for any team still in the bracket. No kickers or defenses.",
      table(
        [
          { label: "Player", get: (c) => c.name },
          { label: "Pts", num: true, get: (c) => num(c.sum, 0), sort: (c) => c.sum },
          { label: "Pos", get: (c) => c.pos },
          { label: "Starts", num: true, get: (c) => c.starts },
          { label: "Avg", num: true, get: (c) => num(c.sum / c.starts, 1), sort: (c) => c.sum / c.starts },
          { label: "Rings", num: true, get: (c) => c.rings.length },
        ],
        [...list].sort((a, b) => b.sum - a.sum).slice(0, 25),
        { sort: "Pts", limit: 10 },
      ),
    ),
    rings.length
      ? section(
          "Most rings",
          "Started a final for the champion.",
          table(
            [
              { label: "Player", get: (c) => c.name },
              { label: "Rings", num: true, get: (c) => c.rings.length, sort: (c) => c.rings.length + c.sum / 1e5 },
              { label: "With", get: (c) => c.rings.join(", ") },
            ],
            rings.slice(0, 25),
            { sort: "Rings", limit: 10 },
          ),
        )
      : null,
  ];
}

function managerPlayoffs(L, m) {
  const list = playoffLedger(L).sort((a, b) => b.w - b.l - (a.w - a.l));
  const me = list.find((x) => x.m === m);
  const mine = playoffsOf(L).games.filter((g) => g.A.owner === m.name || g.B.owner === m.name);
  if (!mine.length) return [h("p", { class: "note" }, `${m.name} hasn't played a playoff game yet.`)];
  const row = (g) => {
    const [a, b] = g.A.owner === m.name ? [g.A, g.B] : [g.B, g.A];
    return { g, a, b, res: g.live ? "Live" : !g.win ? "T" : g.win === a ? "W" : "L" };
  };
  return [
    me
      ? cells(
          cell("Playoff record", rec(me.w, me.l, me.t), `${plural(me.trips, "trip")} in ${plural(m.playoffSeasons, "season")}`),
          cell("Titles", m.titles.length, m.titles.join(", ") || null, m.titles.length ? "gold" : null),
          cell("Finals", me.finals),
          me.lift != null ? cell("Lift", signed1(me.lift), "points a week vs regular season", me.lift >= 0 ? "up" : "down") : null,
        )
      : null,
    section(
      "Every playoff game",
      L.dynasty ? "Includes the Sacko bracket." : null,
      table(
        [
          { label: "Year", get: (r) => r.g.year, sort: (r) => r.g.year * 10 - r.g.depth },
          { label: "Round", get: (r) => roundName(r.g), sort: (r) => -r.g.depth },
          { label: "Opponent", get: (r) => `${r.b.owner} (${r.b.seed})`, sort: (r) => r.b.owner },
          { label: "Score", num: true, get: (r) => (r.g.played ? `${pts(r.a.sum)}–${pts(r.b.sum)}` : "–"), sort: (r) => r.a.sum },
          { label: "W/L", num: true, get: (r) => r.res, cls: (r) => (r.res === "W" ? "pos-v" : r.res === "L" ? "neg-v" : "zero") },
        ],
        mine.map(row),
        { sort: "Year", desc: true, limit: 15 },
      ),
    ),
  ];
}
const playoffView = (L, tab, link) => ({ titles: playoffTitles, ledger: playoffManagers, records: playoffRecords, matchups: playoffMatchups, players: playoffPlayers })[tab](L, link);

// ---------- Every trade and every waiver add, with filters ----------

let everyAdd;
const loadAdds = () => (everyAdd ||= fetch(new URL("../data/moves.json", import.meta.url), { cache: "no-cache" }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))).catch((err) => ((everyAdd = null), Promise.reject(err))));
const chosen = {};
const plain = (t) => t.normalize("NFD").replace(/[^a-z0-9 ]/gi, "").toLowerCase();

// A link to the full list with the filters already set.
function seeAll(L, kind, pick, text) {
  const a = h("a", { class: "see-all", href: href(L, kind, "all") }, text);
  a.addEventListener("click", () => (chosen[L.key] = { year: "", owner: "", player: "", ...Object.fromEntries(Object.entries(pick).map(([k, v]) => [k, String(v)])) }));
  return a;
}

function movesView(L, tab) {
  // The choices carry over between trades and waivers.
  const pick = (chosen[L.key] ||= { year: "", owner: "", player: "" });
  const out = h("div", { class: "moves" });
  const names = h("datalist", { id: "move-players" });
  const choice = (label, key, options) => {
    const sel = h("select", { "aria-label": label }, h("option", { value: "" }, label), options.map((o) => h("option", { value: o, selected: String(o) === pick[key] }, o)));
    sel.addEventListener("change", () => ((pick[key] = sel.value), draw()));
    return sel;
  };
  const years = L.seasons.filter((x) => (tab === "trades" ? x.trades.length : Object.keys(x.waivers || {}).length || x.pickups.length)).map((x) => x.year);
  if (pick.year && !years.includes(Number(pick.year))) pick.year = "";
  const search = h("input", { type: "search", placeholder: "Any player", "aria-label": "Player", list: "move-players", autocomplete: "off", value: pick.player });
  search.addEventListener("input", () => ((pick.player = search.value), draw()));
  const clear = h("button", { type: "button", class: "clear" }, "Clear");
  const season = choice("All seasons", "year", years);
  const boss = choice("All managers", "owner", L.managers.map((m) => m.name).sort());
  clear.addEventListener("click", () => {
    Object.assign(pick, { year: "", owner: "", player: "" });
    season.value = boss.value = search.value = "";
    draw();
  });
  const list = (all) => names.replaceChildren(...[...new Set(all)].sort().map((n) => h("option", { value: n })));
  const hit = (name) => plain(name).includes(plain(pick.player).trim());
  let draw = () => {};
  const trades = () => {
    const all = allTrades(L).sort((a, b) => b.at - a.at);
    const assets = (t) => t.sides.flatMap((q) => q.got.map((g) => g[0]));
    list(all.flatMap((t) => t.sides.flatMap((q) => q.got.filter((g) => g[1] !== "Pick").map((g) => g[0]))));
    draw = () => {
      const found = all.filter((t) => (!pick.year || t.year === Number(pick.year)) && (!pick.owner || t.sides.some((q) => q.owner === pick.owner)) && (!pick.player.trim() || assets(t).some(hit)));
      const known = found.filter((t) => t.how !== "unknown");
      const fair = judged(found);
      const net = pick.owner ? addUp(fair, (t) => lead(t, t.sides.find((q) => q.owner === pick.owner))) : null;
      const shown = h("div", { class: "trades" });
      const more = (from) => {
        shown.append(...known.slice(from, from + 25).map((t) => tradeCard(t, pick.owner || undefined)));
        if (known.length > from + 25) {
          const b = h("button", { class: "more", type: "button" }, `Show more (${known.length - from - 25} left)`);
          b.addEventListener("click", () => (b.remove(), more(from + 25)));
          shown.append(b);
        }
      };
      more(0);
      clear.hidden = !(pick.year || pick.owner || pick.player);
      const early = pick.year || pick.player.trim() ? 0 : countOnlyTrades(L, pick.owner);
      out.replaceChildren(
        ...[
          section(
            plural(found.length, "trade"),
            `${early ? `Plus ${early} from ${countOnlyYears(L)}, when ESPN kept only the number of trades. ` : ""}Newest first. ${net != null && fair.length ? `${pick.owner} is ${(L.dynasty ? signed0 : tradeNum(inCash(L)))(net)} across them${L.dynasty ? " in market value" : inCash(L) ? "" : " points"}. ` : ""}Tap a trade for both sides.`,
            known.length ? shown : h("p", { class: "note" }, found.length ? "No players on record for these." : "No trades match. Try clearing a filter."),
          ),
          unvaluedSection(unvalued(found)),
        ].filter(Boolean),
      );
    };
    draw();
  };
  const waivers = (data) => {
    const all = addRows(L, data);
    list(all.map((r) => r.name));
    draw = () => {
      const found = all.filter((r) => (!pick.year || r.year === Number(pick.year)) && (!pick.owner || r.owner === pick.owner) && (!pick.player.trim() || hit(r.name)));
      const show = L.dynasty ? signed0 : pickupValue(L);
      const worth = addUp(found, (r) => r.v ?? 0);
      const unit = L.dynasty ? "in market value" : inCash(L) ? "of worth" : "points above replacement";
      clear.hidden = !(pick.year || pick.owner || pick.player);
      out.replaceChildren(
        section(
          `${num(found.length, 0)} waiver add${found.length === 1 ? "" : "s"}`,
          `Newest first. ${found.length ? `${show(worth)} ${unit} in all. ` : ""}Tap a heading to sort. Kickers and defenses have no value.`,
          found.length
            ? table(
                [
                  { label: "Player", get: (r) => h("span", {}, r.name, h("small", { class: "under" }, r.pos)), sort: (r) => r.name },
                  { label: "Value", num: true, get: (r) => (r.v == null ? "·" : show(r.v)), sort: (r) => r.v ?? -1e9, cls: (r) => tone(r.v ?? 0) },
                  pick.owner ? null : { label: "By", get: (r) => r.owner },
                  { label: "Added", num: true, get: (r) => `${r.year} W${r.week}`, sort: (r) => r.year * 100 + r.week },
                  found.some((r) => r.bid) ? { label: "Bid", num: true, title: "Waiver money spent", get: (r) => `$${r.bid}`, sort: (r) => r.bid } : null,
                  { label: "Starts", num: true, get: (r) => r.starts || "·", sort: (r) => r.starts },
                ].filter(Boolean),
                found,
                { sort: "Added", limit: 25 },
              )
            : h("p", { class: "note" }, "No waiver adds match. Try clearing a filter."),
        ),
      );
    };
    draw();
  };
  if (tab === "trades") trades();
  else {
    out.append(h("p", { class: "note" }, "Loading every waiver add…"));
    loadAdds().then(waivers, () => out.replaceChildren(h("p", { class: "note" }, "The waiver adds could not be loaded. Try again in a moment.")));
  }
  return [h("div", { class: "filters" }, season, boss, search, clear, names), out];
}

// ---------- Page ----------

const root = document.getElementById("analytics");
const only = document.documentElement.dataset.only?.split(",").filter(Boolean);
const SHORT = { dynasty: "Dynasty", "beat-boys": "Redraft", "espn-806354": "Big Tone's" };
const SECTIONS = [
  ["managers", "Managers", "M16 19v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 17.5V19M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M20 19v-1.5a3.5 3.5 0 0 0-2.6-3.4M14.8 4.2a3.5 3.5 0 0 1 0 6.6"],
  ["seasons", "Seasons", "M5 6h14v14H5zM5 10h14M9 3.5V7M15 3.5V7"],
  ["draft", "Draft", "M6 5h12v15H6zM9.5 3h5v4h-5zM9 11h6M9 15h4"],
  ["trades", "Trades", "M4 8h14l-3.5-3.5M20 16H6l3.5 3.5"],
  ["waivers", "Waivers", "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17M12 8v8M8 12h8"],
  ["playoffs", "Playoffs", "M4 5h5v6M4 17h5v-6h6M15 5v12M15 11h5"],
  ["records", "Records", "M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7M10 17h4"],
];
const recordTabs = (L) => [["career", "Career"], ["season", "Season"], ["game", "Game"], ["players", "Players"], L.dynasty ? null : ["draft", draftName(L)], ["trades", "Trades"], ["waivers", "Waivers"]].filter(Boolean);
const TRADE_TABS = [["leaders", "Leaders"], ["records", "Records"], ["all", "All trades"], ["web", "Partners"]];
const WAIVER_TABS = [["leaders", "Leaders"], ["records", "Records"], ["all", "All adds"]];
// Where pages lived before the menu was organized by topic, so old links still open.
const MOVED = {
  "insights/luck": "managers/luck",
  "insights/rivalries": "managers/rivalries",
  "insights/skill": "managers/skill",
  "insights/window": "managers/window",
  "insights/drafting": "draft",
  "insights/auction": "draft",
  "insights/market": "trades/web",
  insights: "managers/luck",
  "moves/trades": "trades/all",
  "moves/waivers": "waivers/all",
  moves: "trades/all",
  "records/auction": "records/draft",
};
let leagues = [];

function route() {
  let [key, sec, item, tab] = decodeURIComponent(location.hash.slice(1)).split("/");
  const to = MOVED[[sec, item].filter(Boolean).join("/")];
  if (to) [sec, item, tab] = to.split("/");
  return { L: leagues.find((l) => l.key === key) || leagues[0], sec: SECTIONS.some((x) => x[0] === sec) ? sec : "managers", item, tab };
}
const href = (L, ...rest) => `#${[L.key, ...rest.filter((x) => x != null && x !== "")].join("/")}`;
const subtabs = (list, on, to) => h("nav", { class: "subtabs", "aria-label": "View" }, list.map(([id, text]) => h("a", { href: to(id), "aria-current": id === on ? "page" : null }, text)));

// Previous / choose / next, in one compact row.
function stepper(label, options, on, to) {
  const i = options.findIndex((o) => o.id === on);
  const sel = h("select", { "aria-label": label }, options.map((o) => h("option", { value: o.id, selected: o.id === on }, o.text)));
  sel.addEventListener("change", () => (location.hash = to(sel.value)));
  const step = (d, text, sign) => (options[i + d] ? h("a", { href: to(options[i + d].id), "aria-label": text }, sign) : h("span", { "aria-hidden": "true" }, sign));
  return h("div", { class: "stepper" }, step(-1, `Previous ${label.toLowerCase()}`, "‹"), sel, step(1, `Next ${label.toLowerCase()}`, "›"));
}

function render() {
  const { L, sec, item, tab } = route();
  const [a, b] = ACCENTS[L.accent % ACCENTS.length];
  document.documentElement.style.setProperty("--accent", a);
  document.documentElement.style.setProperty("--accent-2", b);
  const link = (x, id, text) => h("a", { href: href(L, x, id), class: x === "managers" ? "mgr" : null }, text);
  let body;
  let title;
  let keep = ""; // the open tab, kept when switching leagues
  if (sec === "managers") {
    const m = L.managers.find((x) => x.slug === item);
    if (!m) {
      const tabs = BOARD_TABS(L);
      const on = tabs.some((t) => t[0] === item) ? item : "board";
      keep = on;
      title = "Managers";
      body = [subtabs(tabs, on, (id) => href(L, sec, id)), compareView(L, on, link)];
    } else {
      const tabs = managerTabs(L);
      const on = tabs.some((t) => t[0] === tab) ? tab : "overview";
      const view = { overview: managerOverview, rivals: managerRivals, players: managerPlayers, draft: managerDraft, outlook: managerOutlook, trades: managerTrades, waivers: managerWaivers, playoffs: managerPlayoffs }[on];
      title = m.name;
      body = [
        h("div", { class: "crumbs" }, h("a", { href: href(L, "managers") }, "All managers"), stepper("Manager", L.managers.map((x) => ({ id: x.slug, text: x.name })), m.slug, (id) => href(L, "managers", id, on))),
        managerHead(L, m),
        subtabs(tabs, on, (id) => href(L, "managers", m.slug, id)),
        view(L, m, link),
      ];
    }
  } else if (sec === "seasons") {
    const x = L.seasons.find((q) => String(q.year) === item) || L.seasons.find((q) => q.regularDone) || L.seasons[0];
    const tabs = SEASON_TABS(x);
    const on = tabs.some((t) => t[0] === tab) ? tab : "standings";
    const view = { standings: seasonStandings, games: seasonGames, players: seasonPlayers, draft: seasonDraft, trades: seasonTrades, waivers: seasonWaivers }[on];
    keep = `${x.year}/${on}`;
    title = String(x.year);
    body = [
      h("div", { class: "crumbs" }, h("h2", {}, `${x.year} season`, x.complete ? null : h("span", { class: "tag" }, "In progress")), stepper("Season", L.seasons.map((q) => ({ id: String(q.year), text: String(q.year) })), String(x.year), (id) => href(L, "seasons", id, on))),
      subtabs(tabs, on, (id) => href(L, "seasons", x.year, id)),
      view(L, x, link),
    ];
  } else {
    const tabs = { records: recordTabs(L), playoffs: PLAYOFF_TABS, draft: draftTabs(L), trades: TRADE_TABS, waivers: WAIVER_TABS }[sec];
    const on = tabs.some((t) => t[0] === item) ? item : tabs[0][0];
    keep = on;
    title = sec === "draft" ? draftName(L) : SECTIONS.find((q) => q[0] === sec)[1];
    body = [subtabs(tabs, on, (id) => href(L, sec, id)), { records: recordsView, playoffs: playoffView, draft: draftView, trades: tradesView, waivers: waiversView }[sec](L, on, link)];
  }
  document.title = `${title} · ${SHORT[L.key] || L.name} · Advanced analytics`;
  const glyph = (d) => s("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, s("path", { d }));
  const y = root.querySelector(".subtabs")?.scrollLeft ?? 0;
  root.replaceChildren(
    h(
      "div",
      { class: "topbar" },
      leagues.length > 1
        ? h("nav", { class: "leagues", "aria-label": "Leagues" }, leagues.map((l) => h("a", { href: href(l, sec, keep), "aria-current": l === L ? "page" : null }, SHORT[l.key] || l.name)))
        : h("p", { class: "one-league" }, L.name),
      h("nav", { class: "sections", "aria-label": "Sections" }, SECTIONS.map(([id, text, d]) => h("a", { href: href(L, id), "aria-current": id === sec ? "page" : null }, glyph(d), h("span", {}, id === "draft" ? draftName(L) : text)))),
    ),
    h("article", { class: "sheet" }, body),
  );
  const strip = root.querySelector(".subtabs");
  if (strip) {
    strip.scrollLeft = y;
    const cur = strip.querySelector("[aria-current]");
    if (cur && (cur.offsetLeft < strip.scrollLeft || cur.offsetLeft + cur.offsetWidth > strip.scrollLeft + strip.clientWidth)) strip.scrollLeft = cur.offsetLeft - 16;
  }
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
  let last = route();
  addEventListener("hashchange", () => {
    const next = route();
    // Switching a tab inside the same page keeps your place; anything else starts at the top.
    const page = ({ L, sec, item }) => (sec === "seasons" ? item : sec === "managers" ? L.managers.find((m) => m.slug === item)?.slug : null);
    const same = next.L === last.L && next.sec === last.sec && page(next) === page(last);
    render();
    const bar = root.offsetTop;
    if (!same || scrollY > bar) scrollTo({ top: Math.min(scrollY, bar), behavior: "instant" });
    last = next;
  });
  render();
}

boot();
