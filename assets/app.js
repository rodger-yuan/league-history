// The Trophy Room — renders data/leagues.json into tabs, champions and records.

// Deploys stamp a version on this file's URL; pass it on so the lazily loaded
// trophy code can't be served from an older cached copy.
const VERSION = new URL(import.meta.url).search;

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");

const ACCENTS = [
  ["#8f7dff", "#36d6c3"],
  ["#ff6b4a", "#ffb347"],
  ["#37d67a", "#4aa8ff"],
  ["#ff5fa2", "#8f7dff"],
];

// One labelled row per kind of record, best on the left and worst on the right.
const RECORD_ROWS = [
  {
    label: "Regular season record",
    cards: [
      { key: "bestRecord", label: "Best", kind: "record", tone: "high" },
      { key: "worstRecord", label: "Worst", kind: "record", tone: "low" },
    ],
  },
  {
    label: "Points per week, season average",
    cards: [
      { key: "mostSeasonPoints", label: "Highest", kind: "season", tone: "high" },
      { key: "leastSeasonPoints", label: "Lowest", kind: "season", tone: "low" },
    ],
  },
  {
    label: "Points in a week",
    cards: [
      { key: "mostWeekPoints", label: "Most", kind: "week", tone: "high" },
      { key: "leastWeekPoints", label: "Fewest", kind: "week", tone: "low" },
    ],
  },
];

const fmt = (n) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Tiny DOM builder. Text always goes in as text nodes, never as HTML.
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

// Each inline SVG gets its own gradient ids: a duplicate id would resolve to
// the copy inside a hidden tab panel, which paints nothing.
let svgCount = 0;
function svg(markup, cls) {
  const t = document.createElement("template");
  const n = ++svgCount;
  t.innerHTML = markup.trim().replace(/\b(id="|url\(#)(t[a-z])\b/g, `$1$2${n}`);
  const el = t.content.firstElementChild;
  if (cls) el.setAttribute("class", cls);
  el.setAttribute("aria-hidden", "true");
  return el;
}

const ICON = {
  up: '<svg viewBox="0 0 16 16" fill="currentColor"><path d="M8 2.5 14 12H2z"/></svg>',
  down: '<svg viewBox="0 0 16 16" fill="currentColor"><path d="M8 13.5 2 4h12z"/></svg>',
  chevron:
    '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m2.5 4.5 3.5 3.5 3.5-3.5"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></svg>',
  // The small cup inside a trophy cabinet.
  cup: `<svg viewBox="0 0 64 70">
    <defs>
      <linearGradient id="ta" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#8a5a0c"/><stop offset=".18" stop-color="#e9b441"/><stop offset=".36" stop-color="#fff4c4"/>
        <stop offset=".55" stop-color="#f1bd4a"/><stop offset=".8" stop-color="#b9780f"/><stop offset="1" stop-color="#6e4406"/>
      </linearGradient>
      <linearGradient id="tb" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#6b3f12"/><stop offset="1" stop-color="#2a1705"/>
      </linearGradient>
      <radialGradient id="td" cx=".5" cy=".5" r=".5">
        <stop offset="0" stop-color="#5a3604"/><stop offset="1" stop-color="#a26d10"/>
      </radialGradient>
    </defs>
    <ellipse cx="32" cy="67" rx="21" ry="3" fill="#000" opacity=".45"/>
    <path d="M17 12H8c-1 11 4 19 13 21M47 12h9c1 11-4 19-13 21" fill="none" stroke="url(#ta)" stroke-width="3.6" stroke-linecap="round"/>
    <path d="M16 8h32c0 17-5 28-16 30C21 36 16 25 16 8z" fill="url(#ta)"/>
    <ellipse cx="32" cy="8" rx="16" ry="3.6" fill="url(#td)" stroke="#ffe9a8" stroke-width="1"/>
    <path d="M22 13c0 10 2 17 6 21" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity=".7"/>
    <path d="M32 19l1.8 3.7 4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4-2.9-2.800 4-.6z" fill="#fff6d0" opacity=".9"/>
    <path d="M29 38h6l1.500 7h-9z" fill="url(#ta)"/>
    <ellipse cx="32" cy="45.500" rx="7" ry="2.200" fill="url(#ta)"/>
    <path d="M22 47h20l2 6H20z" fill="url(#ta)"/>
    <rect x="15" y="53" width="34" height="12" rx="1.500" fill="url(#tb)"/>
    <rect x="15" y="53" width="34" height="2" fill="#a8743b"/>
    <rect x="24" y="57.500" width="16" height="5" rx="1" fill="url(#ta)"/>
  </svg>`,
  trophy: `<svg viewBox="0 0 120 120">
    <defs>
      <linearGradient id="tg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#ffe9a8"/><stop offset=".5" stop-color="#f6c453"/><stop offset="1" stop-color="#b9760f"/>
      </linearGradient>
      <linearGradient id="ts" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".75"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
      </linearGradient>
      <clipPath id="tc"><path d="M36 14h48v30a24 24 0 0 1-48 0z"/></clipPath>
    </defs>
    <path d="M36 22H18c0 18 8 28 22 30M84 22h18c0 18-8 28-22 30" fill="none" stroke="url(#tg)" stroke-width="7" stroke-linecap="round"/>
    <path d="M36 14h48v30a24 24 0 0 1-48 0z" fill="url(#tg)"/>
    <g clip-path="url(#tc)"><rect class="shine" x="30" y="10" width="22" height="64" fill="url(#ts)" transform="skewX(-18)"/></g>
    <rect x="54" y="66" width="12" height="18" fill="url(#tg)"/>
    <rect x="38" y="84" width="44" height="10" rx="3" fill="url(#tg)"/>
    <rect x="30" y="94" width="60" height="12" rx="4" fill="#8a5a10"/>
  </svg>`,
};

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function renderPanel(league, index) {
  const panel = h("section", {
    class: "panel",
    role: "tabpanel",
    id: `panel-${league.key}`,
    "aria-labelledby": `tab-${league.key}`,
    tabindex: "0",
    hidden: true,
  });

  if (league.status !== "ok") {
    panel.append(
      h(
        "div",
        { class: "locked reveal" },
        svg(ICON.lock),
        h("h2", {}, league.name),
        h("p", {}, league.message || "No history loaded for this league yet."),
      ),
    );
    return panel;
  }

  const decided = league.champions.filter((c) => c.champion);
  const reigning = decided[0];

  // A league with a named trophy gets the 3D trophy in place of the champion
  // card and timeline; if it can't be drawn, those come back.
  const classic = h("div", {});
  if (league.trophy && decided.length && webglOk()) {
    classic.hidden = true;
    panel.append(renderTrophy(league, decided, classic));
  }
  panel.append(classic);

  if (reigning) classic.append(renderHero(league, reigning, decided.length));

  // Championships
  const champSection = h(
    "div",
    { class: "section" },
    h(
      "div",
      { class: "section-head reveal" },
      h("h2", {}, "Championships"),
      h("p", {}, `${league.seasons[0]}–${league.seasons.at(-1)}`),
    ),
  );
  champSection.append(
    h(
      "ol",
      { class: "timeline", reversed: true },
      league.champions.map((c, i) => renderChampion(c, i)),
    ),
  );
  classic.append(champSection);

  // Records
  const recSection = h(
    "div",
    { class: "section" },
    h("div", { class: "section-head reveal" }, h("h2", {}, "League records"), h("p", {}, "All-time")),
    renderTally(league, "Championships", decided.flatMap(championEntries), "trophy", ["title", "titles"]),
    renderTally(league, "Sackos", (league.sackos || []).map(sackoEntry), "poop", ["sacko", "sackos"]),
    renderTally(league, "Trade King", league.tradeKings || [], "handshake", ["year", "years"]),
    RECORD_ROWS.map((row) =>
      h(
        "div",
        { class: "rec-row" },
        h("h3", { class: "row-label reveal" }, row.label),
        h(
          "div",
          { class: "rec-pair" },
          row.cards.map((def, i) => renderRecord(def, league.records[def.key] || [], i, league.key)),
        ),
      ),
    ),
    league.notes ? h("p", { class: "note reveal" }, league.notes) : null,
  );
  panel.append(recSection);
  return panel;
}

// A leaderboard of managers, each under one small token (a trophy or a poop)
// per year it happened. Most first.
function renderTally(league, label, entries, kind, [one, many]) {
  if (!entries.length) return null;
  const byOwner = new Map();
  // Cabinets and toilets are shown for every current manager, earned or not.
  for (const m of league.managers || []) byOwner.set(m, []);
  for (const e of entries) byOwner.set(e.owner, [...(byOwner.get(e.owner) || []), e]);
  const ranked = [...byOwner.entries()]
    .map(([owner, list]) => ({ owner, list: list.sort((a, b) => a.year - b.year) }))
    .sort((a, b) => b.list.length - a.list.length || (b.list.at(-1)?.year ?? 0) - (a.list.at(-1)?.year ?? 0) || a.owner.localeCompare(b.owner));
  let n = 0;

  const token = (r, e) => {
    const style = `--i:${Math.min(n++, 24)}`;
    // Trade King handshakes are a plain statue, not a button.
    if (kind === "handshake")
      return h(
        "span",
        { class: "token is-static", style },
        h("span", { class: "statue", "aria-hidden": "true" }, h("span", {}, "🤝")),
        h("small", { class: "plaque" }, e.year),
        h("small", { class: "token-count" }, `${e.trades} trades`),
      );
    const btn = h(
      "button",
      { class: "token", type: "button", style, "aria-label": `${r.owner}, ${e.year} ${e.kind}. Open season details` },
      kind === "trophy" ? svg(ICON.cup, "cup") : h("span", { class: "poop", "aria-hidden": "true" }, "💩"),
      h("small", { class: "plaque" }, e.year),
      e.asterisk ? h("i", { class: "aster", "aria-hidden": "true" }, "*") : null,
    );
    btn.addEventListener("click", () => openSeason(league, e));
    return btn;
  };

  const countText = (r) => {
    const count = r.list.length;
    if (count) return `${count} ${count === 1 ? one : many}`;
    return kind === "trophy" ? "No titles yet" : kind === "poop" ? "Never last" : "Never Trade King";
  };

  // A glass-fronted cabinet with the manager's name on a brass plate. It is
  // one shelf high, or two columns' worth once there is a third thing to show.
  // Sackos go in a rotting one; a manager with none keeps theirs spotless.
  const cabinet = (r) => {
    const count = r.list.length;
    const rot = kind === "poop";
    const state = rot ? (count ? " is-rot" : " is-clean") : count ? "" : " is-empty";
    return h(
      "div",
      { class: `cab${state}` },
      h("span", { class: "cab-crown", "aria-hidden": "true" }),
      h(
        "div",
        { class: "cab-body" },
        h("div", { class: "tokens" }, r.list.map((e) => token(r, e))),
        count
          ? null
          : rot
            ? h("p", { class: "cab-void" }, h("span", { class: "cab-sparkle", "aria-hidden": "true" }, "✨"))
            : h("p", { class: "cab-void" }, h("span", { class: "cab-web", "aria-hidden": "true" }, "🕸️"), h("span", { class: "cab-tag" }, "Empty")),
        rot && count ? h("span", { class: "cab-fly", "aria-hidden": "true" }, "🪰") : null,
      ),
      h("div", { class: "cab-plinth" }, h("span", { class: "cab-plate" }, r.owner)),
    );
  };

  const list = h(
    "ul",
    { class: "tally reveal", tabindex: "0", "aria-label": label },
    ranked.map((r) =>
      h(
        "li",
        { class: r.list.length > 2 ? "is-tall" : null },
        cabinet(r),
        h("span", { class: "visually-hidden" }, r.owner),
        h("p", { class: "tally-count" }, countText(r)),
      ),
    ),
  );

  // Two rows that scroll sideways a screenful at a time.
  const arrow = (dir, text) => h("button", { class: `shelf-arrow ${dir}`, type: "button", "aria-label": text, hidden: true }, svg(ICON.chevron));
  const prev = arrow("prev", `Earlier in ${label}`);
  const next = arrow("next", `More in ${label}`);
  const sync = () => {
    const max = list.scrollWidth - list.clientWidth;
    prev.hidden = next.hidden = max < 4;
    prev.disabled = list.scrollLeft < 4;
    next.disabled = list.scrollLeft > max - 4;
  };
  const page = (dir) => list.scrollBy({ left: dir * list.clientWidth, behavior: reduceMotion ? "auto" : "smooth" });
  prev.addEventListener("click", () => page(-1));
  next.addEventListener("click", () => page(1));
  list.addEventListener("scroll", sync, { passive: true });
  new ResizeObserver(sync).observe(list);

  return h(
    "div",
    { class: `tally-row is-${kind}` },
    h("h3", { class: "row-label reveal" }, label),
    kind === "handshake"
      ? h("p", { class: "tally-hint reveal" }, "Most trades completed in a season")
      : h(
          "p",
          { class: "tally-hint reveal", "aria-hidden": "true" },
          h("span", { class: "tap-dot" }),
          kind === "trophy" ? "Click a trophy for that season's stats" : "Click a poop for that season's stats",
        ),
    h("div", { class: "shelf" }, prev, list, next),
  );
}

function webglOk() {
  try {
    const c = document.createElement("canvas");
    return Boolean(window.WebGLRenderingContext && (c.getContext("webgl2") || c.getContext("webgl")));
  } catch {
    return false;
  }
}

// What the season popup needs, for a champion or a Sacko.
const championEntry = (c) => ({
  year: c.year,
  owner: c.champion.owner,
  kind: c.co?.length ? "co-champion" : "champion",
  badge: c.champion.titleNumber ? `${ordinal(c.champion.titleNumber)} title` : "",
  detail: c.detail,
  sharedWith: (c.co || []).map((x) => x.owner),
});
// A season's champion followed by any co-champions, who carry an asterisk.
const championEntries = (c) => [
  championEntry(c),
  ...(c.co || []).map((x) => ({
    year: c.year,
    owner: x.owner,
    kind: "co-champion",
    badge: x.titleNumber ? `${ordinal(x.titleNumber)} title` : "",
    detail: x.detail,
    asterisk: true,
    sharedWith: [c.champion.owner],
  })),
];
const sackoEntry = (s) => ({
  year: s.year,
  owner: s.owner,
  kind: "Sacko",
  badge: s.number ? `${ordinal(s.number)} Sacko` : "",
  detail: s.detail,
});

const ordinal = (n) => `${n}${["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : Math.min(n % 10, 4) % 4]}`;
const PER_LAYER = 4;

function renderTrophy(league, decided, fallback) {
  // Newest first: each side of the base is a column of four, newest on top.
  const champions = [...decided]
    .sort((a, b) => b.year - a.year)
    .map((c) => {
      const all = championEntries(c).map((e) => ({ ...e, titleLabel: e.badge }));
      // One plate per year: co-champions share it.
      return all.length > 1
        ? { ...all[0], all, owner: all.map((e) => e.owner).join(" & "), asterisk: true, titleLabel: "Co-champions" }
        : { ...all[0], all };
    });
  const stage = h("div", { class: "trophy-stage", "aria-hidden": "true" }, h("div", { class: "trophy-loading" }));
  const caption = h("p", { class: "visually-hidden", "aria-live": "polite" });
  const arrow = (dir, label) =>
    h("button", { class: "trophy-arrow", type: "button", "aria-label": label, disabled: true }, svg(ICON.chevron, dir));
  const prev = arrow("left", "Turn the trophy left");
  const next = arrow("right", "Turn the trophy right");
  const open = (c) => openSeason(league, c);

  // Screen readers hear which seasons face the viewer; the plates themselves
  // (and the boards below) open each season's details.
  const show = (face) => {
    const onFace = champions.filter((_, i) => Math.floor(i / PER_LAYER) === face);
    caption.textContent = onFace.length ? onFace.map((c) => `${c.year} ${c.owner}`).join(", ") : "Awaiting a champion";
  };
  show(0);

  const section = h(
    "div",
    { class: "trophy-sec reveal" },
    h("p", { class: "hero-kicker" }, "The championship trophy"),
    h("h2", { class: "trophy-name" }, league.trophy.name),
    stage,
    caption,
    h(
      "div",
      { class: "trophy-ctl" },
      prev,
      h(
        "p",
        { class: "trophy-hint", "aria-hidden": "true" },
        h("span", { class: "hint-main" }, h("span", { class: "tap-dot" }), h("span", {}, "Tap a name plate for season stats")),
        h("small", {}, "Drag to rotate"),
      ),
      next,
    ),
  );

  // three.js is large, so it loads only once the trophy is about to be seen.
  const io = new IntersectionObserver(
    async ([entry]) => {
      if (!entry.isIntersecting) return;
      io.disconnect();
      try {
        const { mountTrophy } = await import(`./trophy.js${VERSION}`);
        stage.replaceChildren();
        const trophy = mountTrophy(stage, {
          name: league.trophy.name,
          portrait: league.trophy.portrait,
          champions,
          reduceMotion: reduceMotion.matches,
          onFaceChange: show,
          onSelect: (i) => open(champions[i].all[0]),
        });
        prev.disabled = next.disabled = false;
        prev.addEventListener("click", () => trophy.step(-1));
        next.addEventListener("click", () => trophy.step(1));
      } catch (err) {
        console.warn("Trophy unavailable, showing the list instead.", err);
        section.remove();
        fallback.hidden = false;
      }
    },
    { rootMargin: "200px" },
  );
  io.observe(stage);
  return section;
}

// One shared popup for a champion's season.
let seasonDialog;
let usingKeyboard = false;
addEventListener("keydown", (ev) => ev.key === "Tab" && (usingKeyboard = true), true);
addEventListener("pointerdown", () => (usingKeyboard = false), true);
function openSeason(league, c) {
  if (!seasonDialog) {
    seasonDialog = h("dialog", { class: "season", "aria-labelledby": "season-title" });
    // A click on the dimmed backdrop lands on the dialog element itself.
    seasonDialog.addEventListener("click", (ev) => ev.target === seasonDialog && seasonDialog.close());
    // Closing hands focus back to the page. After a tap or click that leaves
    // an outline around whatever it lands on, so drop it; keyboard users keep
    // their place (and their focus ring).
    seasonDialog.addEventListener("close", () => {
      if (!usingKeyboard) requestAnimationFrame(() => document.activeElement?.blur?.());
    });
    document.body.append(seasonDialog);
  }
  const d = c.detail;
  const sacko = c.kind === "Sacko";
  seasonDialog.classList.toggle("is-sacko", sacko);
  const close = h("button", { class: "season-close", type: "button", "aria-label": "Close" }, "×");
  close.addEventListener("click", () => seasonDialog.close());

  const stat = (label, value, sub) =>
    h("div", { class: "stat" }, h("dt", {}, label), h("dd", {}, value), sub ? h("p", { class: "stat-sub" }, sub) : null);
  const body = [];
  if (d) {
    body.push(
      h(
        "dl",
        { class: "season-stats" },
        stat("Record", d.record, `${ordinal(d.standing)} of ${d.teams}`),
        stat("Points scored", fmt(d.points), `${ordinal(d.scoringRank)} in scoring`),
        stat("Per game", fmt(d.perGame)),
        stat("Points against", fmt(d.pointsAgainst)),
        d.bestWeek
          ? stat("Best week", fmt(d.bestWeek.points), `Week ${d.bestWeek.week}${d.bestWeek.opponent ? ` vs ${d.bestWeek.opponent}` : ""}`)
          : null,
      ),
    );
    if (d.playoffs?.length) {
      body.push(
        h("h3", {}, d.bracket === "winners" ? "Playoff run" : d.bracket === "losers" ? "Losers bracket" : "Consolation games"),
        h(
          "ol",
          { class: "season-run" },
          d.playoffs.map((g) =>
            h(
              "li",
              {},
              h("span", { class: "round" }, g.round),
              h("span", {}, `${g.won ? "Beat" : "Lost to"} ${g.opponent ?? "opponent"}`),
              g.points != null ? h("b", {}, `${fmt(g.points)} – ${fmt(g.oppPoints ?? 0)}`) : null,
            ),
          ),
        ),
      );
    }
    if (d.topPlayers?.length) {
      const max = d.topPlayers[0].points || 1;
      body.push(
        h("h3", {}, "Best players"),
        h(
          "ol",
          { class: "season-players" },
          d.topPlayers.map((p, i) =>
            h(
              "li",
              { style: `--i:${i};--w:${Math.max((p.points / max) * 100, 4).toFixed(1)}%` },
              h("span", { class: "pos" }, p.position || "–"),
              h("span", { class: "name" }, p.name),
              h("b", {}, fmt(p.points)),
              h("span", { class: "bar", "aria-hidden": "true" }),
            ),
          ),
        ),
        d.playersNote ? h("p", { class: "season-note" }, d.playersNote) : null,
      );
    }
  } else {
    body.push(h("p", { class: "season-note" }, "No detailed stats are saved for this season."));
  }

  // replaceChildren would print a null as the word "null", so drop the gaps.
  const parts = [
    close,
    h("p", { class: "hero-kicker" }, `${league.name} · ${c.year} ${c.kind}`),
    h("h2", { id: "season-title" }, sacko ? `${c.owner} 💩` : c.owner, c.asterisk ? h("i", { class: "aster" }, "*") : null),
    c.badge ? h("p", { class: "season-badge" }, c.asterisk ? `${c.badge}*` : c.badge) : null,
    c.sharedWith?.length ? h("p", { class: "season-shared" }, `${c.asterisk ? "* " : ""}Co-champion with ${c.sharedWith.join(" and ")}`) : null,
    ...body,
  ];
  seasonDialog.replaceChildren(...parts.filter(Boolean));
  if (!seasonDialog.open) seasonDialog.showModal();
}

function renderHero(league, c, titles) {
  const stats = [
    ["Season", c.year],
    c.champion.record && ["Record", c.champion.record],
    c.champion.points != null && ["Points", fmt(c.champion.points)],
    ["Seasons played", league.seasons.length],
  ].filter(Boolean);

  const card = h(
    "div",
    { class: "hero-card" },
    h(
      "div",
      { class: "hero-top" },
      svg(ICON.trophy, "trophy"),
      h(
        "div",
        {},
        h("p", { class: "hero-kicker" }, `${c.year} champion`),
        h("h2", { class: "hero-team" }, c.champion.owner),
      ),
    ),
    h(
      "dl",
      { class: "hero-stats" },
      stats.map(([k, v]) => h("div", { class: "stat" }, h("dt", {}, k), h("dd", {}, v))),
    ),
  );
  const hero = h("div", { class: "hero reveal", "data-confetti": "" }, card);
  attachTilt(hero, card);
  return hero;
}

function renderChampion(c, i) {
  const li = h("li", { class: `champ reveal${c.champion ? "" : " pending"}`, style: `--i:${Math.min(i, 8)}` });
  li.append(h("span", { class: "champ-year" }, c.year));
  if (!c.champion) {
    li.append(
      h(
        "div",
        {},
        h("p", { class: "champ-team" }, c.inProgress ? "Season in progress" : "No champion recorded"),
        h("p", { class: "champ-meta" }, c.inProgress ? "The title is still up for grabs." : ""),
      ),
    );
    return li;
  }
  const meta = h("p", { class: "champ-meta" });
  if (c.champion.record) meta.append(h("b", {}, c.champion.record));
  if (c.champion.points != null) meta.append(" · ", h("b", {}, fmt(c.champion.points)), " pts");
  li.append(
    h(
      "div",
      {},
      h("p", { class: "champ-team" }, [c.champion.owner, ...(c.co || []).map((x) => `${x.owner}*`)].join(" & ")),
      meta,
      c.runnerUp
        ? h("p", { class: "champ-runner" }, `Runner-up: ${c.runnerUp.owner}`)
        : null,
    ),
  );
  return li;
}

function describe(def, r) {
  if (def.kind === "record") return { value: r.record, ctx: `${r.year} · ${fmt(r.points)} pts` };
  if (def.kind === "season" && r.basis === "max")
    return { value: r.maxPerGame, ctx: `${r.year} · ${r.record} · max points · actually scored ${fmt(r.perGame)} a week` };
  if (def.kind === "season") return { value: r.perGame ?? r.points, ctx: `${r.year} · ${r.record} · ${fmt(r.points)} total` };
  if (r.basis === "max") return { value: r.maxPoints, ctx: `Week ${r.week}, ${r.year} · max points · actually scored ${fmt(r.points)}` };
  const opp = r.opponent ? ` vs ${r.opponent}${r.oppPoints != null ? ` (${fmt(r.oppPoints)})` : ""}` : "";
  return { value: r.points, ctx: `Week ${r.week}, ${r.year}${opp}` };
}

function renderRecord(def, rows, i, leagueKey) {
  const card = h("article", { class: `record reveal ${def.tone}`, style: `--i:${i}` });
  card.append(h("h3", { class: "record-label" }, svg(def.tone === "high" ? ICON.up : ICON.down), rows[0]?.basis === "max" ? `${def.label} · max points` : def.label));

  if (!rows.length) {
    card.append(h("p", { class: "record-ctx", style: "margin-top:12px" }, "Not enough completed games yet."));
    return card;
  }

  const top = rows[0];
  const d = describe(def, top);
  const value = h("p", { class: "record-value" });
  if (typeof d.value === "number") {
    // Screen readers get the final number; the animated digits are decorative.
    const live = h("span", { "aria-hidden": "true", "data-count": d.value }, fmt(d.value));
    value.append(live, h("span", { class: "visually-hidden" }, `${fmt(d.value)} points`), h("small", { "aria-hidden": "true" }, "pts"));
  } else {
    value.append(d.value);
  }
  card.append(value, h("p", { class: "record-team" }, top.owner), h("p", { class: "record-ctx" }, d.ctx));

  if (rows.length > 1) {
    const listId = `list-${leagueKey}-${def.key}`;
    const btn = h(
      "button",
      { class: "record-more", type: "button", "aria-expanded": "false", "aria-controls": listId },
      `Next ${rows.length - 1}`,
      svg(ICON.chevron),
    );
    const wrap = h(
      "div",
      { class: "record-list-wrap" },
      h(
        "div",
        { id: listId },
        h(
          "ol",
          { class: "record-list", start: "2" },
          rows.slice(1).map((r, j) => {
            const x = describe(def, r);
            return h(
              "li",
              { style: `--i:${j}` },
              h("span", { class: "who" }, r.owner, h("span", {}, x.ctx)),
              h("span", { class: "val" }, typeof x.value === "number" ? fmt(x.value) : x.value),
            );
          }),
        ),
      ),
    );
    btn.addEventListener("click", () => {
      const open = btn.getAttribute("aria-expanded") !== "true";
      btn.setAttribute("aria-expanded", String(open));
      wrap.classList.toggle("open", open);
    });
    card.append(btn, wrap);
  }
  attachSpotlight(card);
  return card;
}

// ---------------------------------------------------------------------------
// Motion
// ---------------------------------------------------------------------------

// Reveal on scroll; count numbers up and fire confetti the first time they show.
const seen = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      seen.unobserve(e.target);
      e.target.classList.add("in");
      e.target.querySelectorAll("[data-count]").forEach(countUp);
      if (e.target.hasAttribute("data-confetti")) confetti(e.target.querySelector(".trophy"));
    }
  },
  { threshold: 0.15, rootMargin: "0px 0px -6% 0px" },
);

function countUp(el) {
  const target = Number(el.dataset.count);
  if (reduceMotion.matches || !Number.isFinite(target)) return;
  const delay = (Number(getComputedStyle(el.closest(".reveal")).getPropertyValue("--i")) || 0) * 70;
  const duration = 1300;
  let start;
  el.textContent = fmt(0);
  const tick = (now) => {
    start ??= now + delay;
    const t = Math.min(Math.max((now - start) / duration, 0), 1);
    el.textContent = fmt(target * (1 - Math.pow(2, -10 * t)) * (t === 1 ? 1 : 1.001));
    if (t < 1) requestAnimationFrame(tick);
    else el.textContent = fmt(target);
  };
  requestAnimationFrame(tick);
}

function attachTilt(zone, card) {
  let frame = 0;
  zone.addEventListener("pointermove", (ev) => {
    if (!finePointer.matches || reduceMotion.matches || ev.pointerType !== "mouse") return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const r = card.getBoundingClientRect();
      const x = (ev.clientX - r.left) / r.width;
      const y = (ev.clientY - r.top) / r.height;
      card.classList.add("tilting");
      card.style.setProperty("--ry", `${(x - 0.5) * 7}deg`);
      card.style.setProperty("--rx", `${(0.5 - y) * 6}deg`);
      card.style.setProperty("--mx", `${x * 100}%`);
      card.style.setProperty("--my", `${y * 100}%`);
    });
  });
  zone.addEventListener("pointerleave", () => {
    cancelAnimationFrame(frame);
    card.classList.remove("tilting");
    for (const p of ["--rx", "--ry", "--mx", "--my"]) card.style.removeProperty(p);
  });
}

function attachSpotlight(card) {
  let frame = 0;
  card.addEventListener("pointermove", (ev) => {
    if (!finePointer.matches) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const r = card.getBoundingClientRect();
      card.style.setProperty("--mx", `${ev.clientX - r.left}px`);
      card.style.setProperty("--my", `${ev.clientY - r.top}px`);
    });
  });
}

// One short burst from the trophy. The canvas only runs while pieces are alive.
const canvas = document.getElementById("confetti");
const ctx = canvas.getContext("2d");
let pieces = [];
let confettiFrame = 0;

function confetti(origin) {
  if (reduceMotion.matches || !origin || document.hidden) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const r = origin.getBoundingClientRect();
  const ox = r.left + r.width / 2;
  const oy = r.top + r.height / 3;
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
  const colors = ["#f6c453", "#ffe9a8", "#ffffff", accent || "#8f7dff"];
  for (let i = 0; i < 90; i++) {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
    const speed = 5 + Math.random() * 9;
    pieces.push({
      x: ox,
      y: oy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      w: 5 + Math.random() * 5,
      h: 3 + Math.random() * 4,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.4,
      color: colors[i % colors.length],
      life: 1,
    });
  }
  if (!confettiFrame) confettiFrame = requestAnimationFrame(stepConfetti);
}

function stepConfetti() {
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  pieces = pieces.filter((p) => p.life > 0 && p.y < innerHeight + 20);
  for (const p of pieces) {
    p.vy += 0.28;
    p.vx *= 0.985;
    p.x += p.vx;
    p.y += p.vy;
    p.rot += p.vr;
    p.life -= 0.009;
    ctx.save();
    ctx.globalAlpha = Math.min(p.life * 2, 1);
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.fillStyle = p.color;
    ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
    ctx.restore();
  }
  confettiFrame = pieces.length ? requestAnimationFrame(stepConfetti) : 0;
  if (!pieces.length) ctx.clearRect(0, 0, innerWidth, innerHeight);
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

const tablist = document.getElementById("tabs");
const panelsEl = document.getElementById("panels");
let leagues = [];
let active = -1;

function movePill() {
  const tab = tablist.querySelector('[aria-selected="true"]');
  if (!tab) return;
  tablist.style.setProperty("--pill-x", `${tab.offsetLeft}px`);
  tablist.style.setProperty("--pill-w", `${tab.offsetWidth}px`);
}

function select(index, { focus = false, push = true, animate = true } = {}) {
  if (index === active || !leagues[index]) return;
  const prev = active;
  active = index;
  const tabs = [...tablist.querySelectorAll(".tab")];
  const panels = [...panelsEl.querySelectorAll(".panel")];
  const root = document.documentElement;

  const swap = () => {
    tabs.forEach((t, i) => {
      t.setAttribute("aria-selected", String(i === index));
      t.tabIndex = i === index ? 0 : -1;
    });
    panels.forEach((p, i) => (p.hidden = i !== index));
    const [a, b] = ACCENTS[leagues[index].accent % ACCENTS.length];
    root.style.setProperty("--accent", a);
    root.style.setProperty("--accent-2", b);
    movePill();
  };

  root.style.setProperty("--dir", index > prev ? "1" : "-1");
  const canAnimate = animate && prev !== -1 && !reduceMotion.matches;
  if (canAnimate && document.startViewTransition) {
    // A resize mid-transition aborts it; the swap itself still happens.
    const t = document.startViewTransition(swap);
    for (const p of [t.ready, t.finished]) p?.catch(() => {});
  } else {
    swap();
    if (canAnimate) {
      const p = panels[index];
      p.classList.add("fade-in");
      p.addEventListener("animationend", () => p.classList.remove("fade-in"), { once: true });
    }
  }

  tabs[index].scrollIntoView({ block: "nearest", inline: "center", behavior: reduceMotion.matches ? "auto" : "smooth" });
  if (focus) tabs[index].focus();
  if (push) history.replaceState(null, "", `#${leagues[index].key}`);
  document.title = `${leagues[index].name} · The Trophy Room`;
}

tablist.addEventListener("keydown", (ev) => {
  const n = leagues.length;
  const next = { ArrowRight: (active + 1) % n, ArrowLeft: (active - 1 + n) % n, Home: 0, End: n - 1 }[ev.key];
  if (next == null) return;
  ev.preventDefault();
  select(next, { focus: true });
});

window.addEventListener("hashchange", () => {
  const i = leagues.findIndex((l) => l.key === location.hash.slice(1));
  if (i >= 0) select(i, { push: false });
});

new ResizeObserver(movePill).observe(tablist);

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

async function boot() {
  let data;
  try {
    const res = await fetch(new URL("../data/leagues.json", import.meta.url), { cache: "no-cache" });
    if (!res.ok) throw new Error(res.status);
    data = await res.json();
  } catch {
    panelsEl.replaceChildren(
      h("div", { class: "locked", role: "alert" }, svg(ICON.lock), h("h2", {}, "Couldn't load the history"), h("p", {}, "Check your connection and reload the page.")),
    );
    return;
  }

  // A page can show just some leagues: <html data-only="key,key">. Each keeps
  // the colour it has on the main page; a single league needs no switcher.
  const only = document.documentElement.dataset.only?.split(",").filter(Boolean);
  leagues = data.leagues.map((l, i) => ({ ...l, accent: i })).filter((l) => !only?.length || only.includes(l.key));
  if (leagues.length < 2) document.querySelector(".tabs-wrap").hidden = true;
  leagues.forEach((league, i) => {
    const tab = h(
      "button",
      {
        class: "tab",
        role: "tab",
        type: "button",
        id: `tab-${league.key}`,
        "aria-controls": `panel-${league.key}`,
        "aria-selected": "false",
        tabindex: "-1",
        style: `--tab-accent:${ACCENTS[league.accent % ACCENTS.length][0]}`,
      },
      h("span", { class: "dot", "aria-hidden": "true" }),
      league.name,
    );
    tab.addEventListener("click", () => select(i));
    tablist.append(tab);
  });

  panelsEl.replaceChildren(...leagues.map(renderPanel));
  panelsEl.querySelectorAll(".reveal").forEach((el) => seen.observe(el));

  const fromHash = leagues.findIndex((l) => l.key === location.hash.slice(1));
  select(fromHash >= 0 ? fromHash : 0, { push: false, animate: false });
  // Let the pill land without sliding in from the corner, then enable its transition.
  requestAnimationFrame(() => requestAnimationFrame(() => tablist.classList.add("ready")));
  document.fonts?.ready.then(movePill);

  if (data.generatedAt) {
    const when = new Date(data.generatedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    document.getElementById("updated").textContent = `Data from Sleeper and ESPN · Updated ${when}`;
  }
}

// ---------- Password ----------
// Pages marked <html data-gate> ask for the league password once per device.
// This keeps casual visitors out; it is not encryption, and the data behind
// the page is still public to anyone who goes looking for it.
const GATE_HASH = "300ad68b35309930242378a88e92f2237db8cf67218fd71e1123b5f33a93c04f";
const GATE_KEY = "trophy-room-pass";
async function passHash(text) {
  const bytes = new TextEncoder().encode(`trophy-room:${text.trim().toLowerCase()}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function remembered() {
  try {
    return localStorage.getItem(GATE_KEY) === GATE_HASH;
  } catch {
    return false;
  }
}
function askPassword() {
  return new Promise((done) => {
    const input = h("input", {
      type: "password",
      id: "gate-pass",
      autocomplete: "current-password",
      autocapitalize: "none",
      spellcheck: "false",
      required: true,
      "aria-describedby": "gate-msg",
    });
    const msg = h("p", { class: "gate-msg", id: "gate-msg", role: "alert" });
    const form = h(
      "form",
      { class: "gate-card" },
      h("p", { class: "gate-icon", "aria-hidden": "true" }, "🔒"),
      h("h2", {}, "Members only"),
      h("label", { for: "gate-pass" }, "Enter the league password"),
      input,
      msg,
      h("button", { type: "submit" }, "Enter the Trophy Room"),
    );
    const gate = h("div", { class: "gate" }, form);
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      if ((await passHash(input.value)) !== GATE_HASH) {
        msg.textContent = "That's not it. Try again.";
        form.classList.remove("shake");
        void form.offsetWidth;
        form.classList.add("shake");
        input.select();
        return;
      }
      try {
        localStorage.setItem(GATE_KEY, GATE_HASH);
      } catch {}
      gate.remove();
      document.documentElement.classList.remove("is-locked");
      done();
    });
    document.documentElement.classList.add("is-locked");
    document.body.append(gate);
    input.focus();
  });
}

if (document.documentElement.hasAttribute("data-gate") && !remembered()) await askPassword();
boot();
