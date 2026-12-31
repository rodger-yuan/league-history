// The Sacko Time Machine: what each year's last-place finisher had to do.
// Years and Sackos come from data/leagues.json, and the punishments from
// punishments.js. Members add photos, videos and links, which live in Google Drive
// behind the password (see drive-storage/).

import { PUNISHMENTS } from "./punishments.js?v=dev";

// The web app address from Google Apps Script (see the README).
const STORE = "https://script.google.com/macros/s/AKfycbz8XYdiII4bgiHPv8PHOAFVYYC9mCKbrGZGp7koSOwR-cN1OkQLAQ3KlfUxOMQGfGgdCw/exec";

const LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname);
const API = LOCAL ? "http://localhost:4191/" : STORE;
const LEAGUE = "espn-806354";
const FIRST = 2016;
const VIDEO_MB = 10; // longer videos go on YouTube, as a link
const PIECE = 4 * 1024 * 1024; // Drive wants multiples of 256 KB
const photoUrl = (id, w) => (LOCAL ? `${API}file/${id}` : `https://drive.google.com/thumbnail?id=${id}&sz=w${w}`);

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}
// The browser's own append and replaceChildren print a missing piece as "null".
const fill = (el, ...kids) => el.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
const svg = (box, inner, cls) => {
  const t = document.createElement("template");
  t.innerHTML = `<svg viewBox="${box}" class="${cls || "ico"}" aria-hidden="true">${inner}</svg>`;
  return t.content.firstChild;
};
const ICON = {
  left: "M15 5l-7 7 7 7",
  down: "M5 9l7 7 7-7",
  right: "M9 5l7 7-7 7",
  photo: "M4 7h3l2-2h6l2 2h3v12H4zM12 16a3.5 3.5 0 100-7 3.5 3.5 0 000 7z",
  link: "M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1",
  terms: "M6 3h9l4 4v14H6zM9 11h7M9 15h7M9 7h3",
  close: "M6 6l12 12M18 6L6 18",
  play: "M8 5l11 7-11 7z",
};
const icon = (name) => svg("0 0 24 24", `<path d="${ICON[name]}"/>`);

const store = {
  get: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v);
    } catch {}
  },
};
const still = matchMedia("(prefers-reduced-motion: reduce)");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Talking to Google Drive ----------
let token = store.get("sacko-pass");
async function ask(action, data = {}, signal) {
  let res;
  try {
    // Sent as plain text on purpose: Google's scripts can't answer the browser's
    // permission check that a JSON request would trigger.
    res = await fetch(API, { method: "POST", body: JSON.stringify({ action, token, ...data }), signal }).then((r) => r.json());
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new Error("Couldn't reach the time machine. Check your connection and try again.");
  }
  if (res.signIn) {
    token = null;
    store.set("sacko-pass", null);
    showGate(res.error);
  }
  if (res.error) throw new Error(res.error);
  return res;
}

// ---------- Number tubes ----------
const DIGITS = [
  "M20 6C10 6 7 18 7 32s3 26 13 26 13-12 13-26S30 6 20 6z",
  "M20 6v52",
  "M8 18C8 10 13 6 20 6s12 5 12 13C32 32 8 44 8 58h25",
  "M8 7h24L19 27c9 0 14 6 14 15s-6 16-14 16S8 54 7 47",
  "M27 58V6L6 42h28",
  "M31 7H11L9 28c3-3 7-4 11-4 8 0 13 7 13 17s-6 17-14 17S8 54 7 48",
  "M28 6C16 14 8 28 8 42c0 10 5 16 12 16s13-7 13-16-5-15-13-15S9 34 8 42",
  "M7 7h26L16 58",
  "M20 30c-7 0-11-5-11-12S13 6 20 6s11 5 11 12-4 12-11 12zm0 0c-8 0-13 6-13 14s5 14 13 14 13-6 13-14-5-14-13-14z",
  "M32 22c-1 8-5 15-12 15S7 31 7 22 12 6 20 6s12 6 12 16c0 14-8 28-20 36",
];
const tubes = Array.from({ length: 4 }, () => h("span", { class: "tube" }, svg("0 0 40 64", DIGITS.map((d) => `<path d="${d}"/>`).join(""), "wires")));
const light = (i, n) => tubes[i].querySelectorAll("path").forEach((p, k) => p.classList.toggle("lit", k === n));
const tubeBox = h("div", { class: "tubes", "aria-hidden": "true" }, tubes);
const setTubes = (year) => String(year ?? "    ").split("").forEach((c, i) => light(i, c === " " ? -1 : Number(c)));

// ---------- The porthole ----------
const canvas = h("canvas", { width: 480, height: 480, "aria-hidden": "true" });
const SHADER = `precision mediump float;
uniform vec2 size; uniform float time, warp, tint;
float hash(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 float w=12.;
 return mix(mix(hash(vec2(mod(i.x,w),i.y)),hash(vec2(mod(i.x+1.,w),i.y)),f.x),mix(hash(vec2(mod(i.x,w),i.y+1.)),hash(vec2(mod(i.x+1.,w),i.y+1.)),f.x),f.y);}
void main(){
 vec2 p=(gl_FragCoord.xy*2.-size)/size.y; float r=length(p)+.0001;
 float z=.55/r+time; float a=atan(p.y,p.x)/6.28318+.5;
 float t=fract(a+.09*z+.05*sin(z*.7));
 float smoke=noise(vec2(t*12.,z*1.6))*.65+noise(vec2(t*12.+z,z*3.4))*.35;
 float arms=pow(.5+.5*cos((t*4.+smoke*.5)*6.28318),3.);
 vec3 cool=mix(vec3(.02,.13,.14),vec3(.10,.55,.52),smoke);
 vec3 hot=mix(vec3(.75,.24,.05),vec3(1.,.72,.32),smoke);
 vec3 c=mix(cool*smoke,hot,arms*(.34+.3*tint+.3*warp));
 float ring=smoothstep(.93,1.,sin(z*6.28318*.8));
 float tick=step(.86,fract(t*48.))*step(.55,sin(z*6.28318*.8));
 c+=vec3(1.,.8,.5)*(ring*.10+tick*.24)*smoothstep(.12,.5,r);
 float streak=pow(noise(vec2(floor(a*120.)*.1,z*.5)),6.)*warp*2.6; c+=vec3(1.,.85,.6)*streak;
 float core=exp(-r*(6.-3.6*warp)); c+=vec3(1.,.86,.62)*core*(.15+2.2*warp);
 c*=mix(smoothstep(.0,.8,r)*1.5+.15,1.,warp);
 c*=smoothstep(1.02,.72,r);
 gl_FragColor=vec4(pow(c,vec3(.9)),1.);
}`;
function porthole() {
  const gl = canvas.getContext("webgl", { antialias: false, powerPreference: "low-power" });
  if (!gl) return () => {};
  const make = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, make(gl.VERTEX_SHADER, "attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}"));
  gl.attachShader(prog, make(gl.FRAGMENT_SHADER, SHADER));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return () => {};
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.bindAttribLocation(prog, 0, "a");
  gl.vertexAttribPointer(gl.getAttribLocation(prog, "a"), 2, gl.FLOAT, false, 0, 0);
  const at = (n) => gl.getUniformLocation(prog, n);
  const u = { size: at("size"), time: at("time"), warp: at("warp"), tint: at("tint") };
  gl.uniform2f(u.size, canvas.width, canvas.height);
  let [z, warp, want, dir, tint, last, seen] = [3, 0, 0, 1, 0.3, 0, true];
  const paint = () => {
    gl.uniform1f(u.time, z);
    gl.uniform1f(u.warp, warp);
    gl.uniform1f(u.tint, tint);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const frame = (now) => {
    requestAnimationFrame(frame);
    if (!seen || still.matches || (warp < 0.01 && want === 0 && now - last < 32)) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    warp += (want - warp) * Math.min(1, dt * (want > warp ? 7 : 4));
    z = (z + dir * dt * (0.12 + warp * 5)) % 1000;
    if (z < 0) z += 1000;
    paint();
  };
  new IntersectionObserver(([e]) => (seen = e.isIntersecting)).observe(canvas);
  paint();
  requestAnimationFrame(frame);
  return (power, way, warmth) => {
    want = power;
    if (way) dir = way;
    if (warmth != null) tint = warmth;
    if (still.matches) paint();
  };
}

// ---------- The machine ----------
const app = document.getElementById("app");
const who = h("p", { class: "who" });
const how = h("p", { class: "how" });
const which = h("p", { class: "which" });
const what = h("p", { class: "what" });
const readout = h("div", { class: "readout" }, which, who, what, how);
const dial = h("div", { class: "dial" });
const machine = h(
  "section",
  { class: "machine off", "aria-label": "Time machine" },
  h("i", { class: "screw a" }), h("i", { class: "screw b" }), h("i", { class: "screw c" }), h("i", { class: "screw d" }),
  h("p", { class: "plate", "aria-hidden": "true" }, h("b", {}, "Sacko Time Machine"), h("span", {}, "Est. 2016 · No refunds")),
  h("div", { class: "port" }, canvas, readout),
  tubeBox,
  dial,
);
const log = h("section", { class: "log", id: "log", tabindex: "-1", "aria-live": "polite" });
app.append(machine, log);
const warpTo = porthole();
setTubes(null);

let sackos = new Map();
let members = [];
let data = { items: [] };
let year = null;
let deleting = false; // on after "Delete something", until Done or another year
let trip = 0;
// Things taken off the page. They stay in the Google script, just not shown.
const takenDown = (i) => i.year === 2017 && i.kind === "link" && i.at < 1798748020320 && youtube(i.url);
const itemsOf = (y) => data.items.filter((i) => i.year === y && !takenDown(i));
const known = (y) => Boolean(PUNISHMENTS[y] || itemsOf(y).length);
const called = (y) => (PUNISHMENTS[y]?.name ? `The ${PUNISHMENTS[y].name}` : "");

function showGate(message) {
  machine.classList.add("off");
  year = null;
  which.textContent = "";
  what.textContent = "";
  setTubes(null);
  document.querySelectorAll("dialog[open]").forEach((d) => d.close());
  who.textContent = "Locked";
  how.textContent = "Members only";
  log.replaceChildren();
  if (!API) {
    dial.replaceChildren(h("p", { class: "gate-note" }, "The time machine is still being wired up. Check back soon."));
    return;
  }
  const input = h("input", { type: "password", id: "pass", autocomplete: "current-password", autocapitalize: "none", spellcheck: "false", required: true, "aria-describedby": "pass-msg" });
  const msg = h("p", { class: "msg", id: "pass-msg", role: "alert" }, message || "");
  const go = h("button", { class: "key", type: "submit" }, "Power up");
  const form = h("form", { class: "gate" }, h("label", { for: "pass" }, "League password"), h("div", { class: "gate-row" }, input, go), msg);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    go.disabled = true;
    go.textContent = "Warming up…";
    msg.textContent = "";
    try {
      token = (await ask("login", { password: input.value })).token;
      store.set("sacko-pass", token);
      await powerUp();
    } catch (err) {
      msg.textContent = err.message;
      go.disabled = false;
      go.textContent = "Power up";
      input.select();
    }
  });
  dial.replaceChildren(form);
}

async function powerUp() {
  data = await ask("all");
  machine.classList.remove("off");
  buildDial();
  const asked = Number(location.hash.slice(1));
  travel(sackos.has(asked) ? asked : Math.max(...sackos.keys()));
}

let strip;
function buildDial() {
  const years = [...sackos.keys()].sort();
  const step = (n, name, label) => h("button", { class: "key round", type: "button", "aria-label": label, onclick: () => travel(years[(years.indexOf(year) + n + years.length) % years.length]) }, icon(name));
  strip = h("div", { class: "strip", role: "group", "aria-label": "Choose a year" }, years.map((y) => h("button", { type: "button", "data-year": y, onclick: () => travel(y) }, h("i", { class: "lamp" }), h("b", {}, String(y)), h("span", {}, sackos.get(y).owner), h("em", {}))));
  dial.replaceChildren(step(-1, "left", "Previous year"), strip, step(1, "right", "Next year"));
  markDial();
}
function markDial() {
  for (const b of strip.children) {
    const y = Number(b.dataset.year);
    b.toggleAttribute("aria-current", y === year);
    if (y === year) {
      b.setAttribute("aria-current", "true");
      strip.scrollTo({ left: b.offsetLeft - strip.clientWidth / 2 + b.clientWidth / 2, behavior: still.matches ? "auto" : "smooth" });
    }
    b.classList.toggle("known", known(y));
    const named = called(y);
    b.querySelector("em").textContent = named || "The ?";
    b.setAttribute("aria-label", `${y}, ${sackos.get(y).owner}${named ? `, ${named}` : ""}${known(y) ? "" : ", nothing recorded yet"}`);
  }
}

function label() {
  const s = sackos.get(year);
  which.textContent = `${year} Sacko`;
  who.textContent = s.owner;
  what.textContent = called(year);
  how.textContent = `${s.detail?.record || ""}${s.number > 1 ? ` · Sacko #${s.number}` : ""}`;
}

async function travel(y) {
  if (y === year) return;
  const mine = ++trip;
  const way = year == null || y > year ? 1 : -1;
  year = y;
  deleting = false;
  history.replaceState(null, "", `#${y}`);
  markDial();
  // The name changes right away and stays up for the whole trip.
  label();
  if (!still.matches) who.animate([{ opacity: 0.2, scale: 0.8 }, { opacity: 1, scale: 1 }], { duration: 220, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
  const goal = String(y).split("").map(Number);
  if (!still.matches) {
    readout.classList.add("going");
    log.classList.add("gone");
    warpTo(1, way, ((y * 7) % 10) / 10);
    // The tubes spin, then settle one at a time from the left.
    const began = performance.now();
    while (performance.now() - began < 1050) {
      const t = performance.now() - began;
      goal.forEach((n, i) => light(i, t > 520 + i * 160 ? n : Math.floor(Math.random() * 10)));
      await wait(65);
      if (mine !== trip) return;
    }
    warpTo(0);
  } else warpTo(0, way, ((y * 7) % 10) / 10);
  setTubes(y);
  draw(true);
  readout.classList.remove("going");
  log.classList.remove("gone");
}

// ---------- The card and what members added ----------
const day = (ms) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
function draw(arriving) {
  label();
  const y = year;
  const s = sackos.get(y);
  const told = PUNISHMENTS[y];
  const items = itemsOf(y);
  const fresh = y === Math.max(...sackos.keys());
  // The holes along the bottom really do spell the year: one per digit.
  const holes = h("div", { class: "holes", "aria-hidden": "true" }, String(y).split("").map((c) => h("span", {}, Array.from({ length: 10 }, (_, n) => h("i", { class: Number(c) === n ? "cut" : null }, String(n))))));
  const card = h(
    "article",
    { class: arriving ? "card feed" : "card" },
    h("dl", { class: "card-head" }, [["Name", s.owner], ["Season", y], ["Record", s.detail?.record || "?"]].map(([k, v]) => h("div", {}, h("dt", {}, k), h("dd", {}, String(v))))),
    h("h2", {}, called(y) || (fresh ? "Sentence pending" : "Lost to history")),
    told ? (told.story ? h("p", { class: "story" }, told.story) : null) : h("p", { class: "story" }, fresh ? `${s.owner} finished last in ${y}. The punishment is still to come.` : `Nobody has said what ${s.owner} had to do for finishing last in ${y}. If you were there, add your photos and videos below.`),
    told?.terms ? h("button", { class: "ink", type: "button", onclick: () => readTerms(y) }, icon("terms"), told.options ? "Read the options" : "Read the terms") : null,
    holes,
  );
  fill(
    log,
    card,
    h("div", { class: "proof-head" }, h("h2", {}, "The evidence"), items.length ? h("span", {}, String(items.length)) : null),
    h("div", { class: "adds" }, h("button", { class: "key", type: "button", onclick: addFiles }, icon("photo"), "Add photos or videos"), h("button", { class: "key", type: "button", onclick: addLink }, icon("link"), "Add a link")),
    items.length ? h("ul", { class: "proof" }, items.map((it, i) => {
      const face = tile(it, () => view(items, i));
      if (!deleting) return h("li", {}, face);
      face.inert = true;
      return h("li", {}, face, h("button", { class: "zap", type: "button", "aria-label": `Delete ${labelOf(it)}`, onclick: () => confirmDelete(it) }, h("span", {}, icon("close"), "Delete")));
    })) : h("p", { class: "none" }, "No photos, videos or links yet."),
    items.length ? h("p", { class: "tidy" }, deleting ? "Tap what you want to delete." : null, h("button", { type: "button", onclick: () => ((deleting = !deleting), draw()) }, deleting ? "Done" : "Delete something")) : null,
  );
}

const hostOf = (u) => new URL(u).hostname.replace(/^www\./, "");
function youtube(u) {
  const { hostname, pathname, searchParams } = new URL(u);
  const id = /(^|\.)youtube\.com$/.test(hostname) ? searchParams.get("v") || /^\/(?:shorts|embed|live)\/([\w-]+)/.exec(pathname)?.[1] : hostname === "youtu.be" ? pathname.slice(1) : null;
  return /^[\w-]{6,20}$/.test(id || "") ? id : null;
}
// Drive needs a minute to make a picture of a new upload, so try again later.
function picture(src, alt, tries = 3) {
  const img = h("img", { src, alt, loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" });
  img.addEventListener("error", () => {
    img.classList.add("broken");
    if (tries-- > 0) setTimeout(() => (img.src = `${src}${src.includes("?") ? "&" : "?"}again=${tries}`), 6000);
  });
  img.addEventListener("load", () => img.classList.remove("broken"));
  return img;
}
const labelOf = (it) => it.caption || (it.kind === "link" ? hostOf(it.url) : it.kind === "video" ? "Video" : "Photo");
function tile(it, open) {
  const yt = it.kind === "link" && youtube(it.url);
  const label = labelOf(it);
  const cap = it.caption || it.kind === "link" ? h("span", { class: "cap" }, label) : null;
  if (it.kind === "link" && !yt) return h("a", { class: "tile link", href: it.url, target: "_blank", rel: "noopener noreferrer" }, icon("link"), h("b", {}, label), h("small", {}, hostOf(it.url)));
  const src = yt ? `https://i.ytimg.com/vi/${yt}/hqdefault.jpg` : photoUrl(it.file, 600);
  const pic = it.kind === "video" && LOCAL ? h("video", { src: `${src}#t=0.1`, preload: "metadata", muted: true, playsinline: true }) : picture(src, "");
  return h("button", { class: "tile", type: "button", onclick: open, "aria-label": `Open ${it.kind === "photo" ? "photo" : "video"}: ${label}` }, pic, it.kind === "photo" ? null : h("span", { class: "play" }, icon("play")), cap);
}

// ---------- Pop-ups ----------
function popup(title, cls, ...kids) {
  const box = h("dialog", { class: `pop ${cls}`, "aria-label": title, tabindex: "-1" });
  const close = h("button", { class: "x", type: "button", "aria-label": "Close", onclick: () => box.close() }, icon("close"));
  fill(box, h("div", { class: "pop-head" }, h("h2", {}, title), close), ...kids);
  let down = null;
  box.addEventListener("pointerdown", (e) => (down = e.target));
  box.addEventListener("click", (e) => e.target === box && down === box && box.close());
  box.addEventListener("close", () => box.remove());
  document.body.append(box);
  box.showModal();
  box.focus();
  return box;
}
// Terms are plain text: "## " and lines all in ** are headings, "- " is a bullet.
function termsText(text) {
  const bold = (t) => t.split("**").map((x, i) => (i % 2 ? h("strong", {}, x) : x));
  const out = [];
  for (const line of text.trim().split("\n")) {
    const head = /^## (.+)$/.exec(line) || /^\*\*([^*]+)\*\*$/.exec(line);
    const item = /^( *)- (.+)$/.exec(line);
    if (head) out.push(h(line[0] === "#" ? "h3" : "h4", {}, head[1]));
    else if (item) {
      if (out.at(-1)?.tagName !== "UL") out.push(h("ul"));
      out.at(-1).append(h("li", { class: item[1] ? "sub" : null }, bold(item[2])));
    } else if (line.trim()) out.push(h("p", {}, bold(line)));
  }
  return h("div", { class: "terms-text" }, out);
}
function readTerms(y) {
  const { terms, note, options } = PUNISHMENTS[y];
  const { owner } = sackos.get(y);
  const body = options
    ? h("div", { class: "choices" }, terms.trim().split(/^## /m).slice(1).map((part) => {
        const cut = part.indexOf("\n");
        return h("details", {}, h("summary", {}, part.slice(0, cut), icon("down")), termsText(part.slice(cut)));
      }))
    : termsText(terms);
  popup(options ? `The ${y} options` : called(y), "sheet terms", h("p", { class: "terms-for" }, options ? `What ${owner} can pick from. Tap to read.` : `The terms for ${owner}, ${y} Sacko`), body, h("p", { class: "terms-note" }, note));
}
function confirmDelete(it) {
  const what = it.kind === "link" && youtube(it.url) ? "video" : it.kind;
  const msg = h("p", { class: "msg", role: "alert" });
  const yes = h("button", { class: "danger", type: "button" }, "Yes, delete it");
  const keep = h("button", { class: "key", type: "button", onclick: () => box.close() }, "Keep it");
  const face = tile(it, () => {});
  face.inert = true;
  const box = popup("Are you sure?", "sheet sure", h("div", { class: "sure-row" }, face, h("p", {}, `This deletes the ${what} for the whole league.`, h("small", {}, `${it.by ? `Added by ${it.by}, ` : "Added "}${day(it.at)}`))), msg, h("div", { class: "sure-keys" }, keep, yes));
  yes.addEventListener("click", async () => {
    yes.disabled = keep.disabled = true;
    yes.textContent = "Deleting…";
    try {
      await ask("remove", { id: it.id });
    } catch (err) {
      msg.textContent = err.message;
      yes.disabled = keep.disabled = false;
      yes.textContent = "Yes, delete it";
      return;
    }
    data.items = data.items.filter((x) => x.id !== it.id);
    deleting = false;
    box.close();
    draw();
    markDial();
    toast("Deleted.", async () => {
      try {
        await ask("restore", { id: it.id });
        data.items = [...data.items, it].sort((a, b) => a.at - b.at);
        draw();
        markDial();
      } catch (err) {
        toast(err.message);
      }
    });
  });
}
let toastTimer;
function toast(message, undo) {
  document.querySelector(".toast")?.remove();
  const t = h("div", { class: "toast", role: "status" }, message, undo ? h("button", { type: "button", onclick: () => (t.remove(), undo()) }, "Undo") : null);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), undo ? 9000 : 4000);
}

function view(items, i) {
  const stage = h("div", { class: "stage" });
  const words = h("p", { class: "words" });
  const count = h("span", { class: "count" });
  const move = (n) => ((i = (i + n + items.length) % items.length), put());
  const bar = h("div", { class: "view-bar" }, h("button", { class: "key round", type: "button", "aria-label": "Previous", onclick: () => move(-1) }, icon("left")), count, h("button", { class: "key round", type: "button", "aria-label": "Next", onclick: () => move(1) }, icon("right")));
  const box = popup(`${year}`, "view", stage, words, items.length > 1 ? h("div", { class: "view-foot" }, bar) : null);
  function put() {
    const it = items[i];
    const yt = it.kind === "link" && youtube(it.url);
    const frame = (src) => h("iframe", { src, title: it.caption || "Video", allow: "autoplay; fullscreen; encrypted-media; picture-in-picture", allowfullscreen: true, referrerpolicy: "strict-origin-when-cross-origin" });
    stage.replaceChildren(
      it.kind === "photo"
        ? picture(photoUrl(it.file, 2000), it.caption || `Photo from ${it.year}`)
        : yt
          ? frame(`https://www.youtube-nocookie.com/embed/${yt}`)
          : it.kind === "video"
            ? LOCAL
              ? h("video", { src: photoUrl(it.file), controls: true, playsinline: true })
              : frame(`https://drive.google.com/file/d/${it.file}/preview`)
            : h("a", { class: "key", href: it.url, target: "_blank", rel: "noopener noreferrer" }, icon("link"), `Open ${hostOf(it.url)}`),
    );
    words.replaceChildren(it.caption || "", h("small", {}, `${it.by ? `${it.by}, ` : ""}${day(it.at)}`));
    count.textContent = `${i + 1} of ${items.length}`;
  }
  box.addEventListener("keydown", (e) => {
    if (items.length > 1 && (e.key === "ArrowLeft" || e.key === "ArrowRight")) move(e.key === "ArrowLeft" ? -1 : 1);
  });
  put();
}

function nameField() {
  const mine = store.get("sacko-name");
  const sel = h("select", { required: true }, h("option", { value: "" }, "Choose your name"), members.map((m) => h("option", { value: m, selected: m === mine }, m)));
  sel.addEventListener("change", () => store.set("sacko-name", sel.value));
  return { el: h("label", { class: "field" }, "Who are you?", sel), get: () => sel.value };
}
const field = (label, input) => h("label", { class: "field" }, label, input);

// A form in a pop-up: `send` does the work, and any error shows under it.
function formPopup(title, button, fields, send) {
  const msg = h("p", { class: "msg", role: "alert" });
  const go = h("button", { class: "key go", type: "submit" }, button);
  const form = h("form", { class: "form" }, fields, msg, go);
  const stop = new AbortController();
  let done = false;
  const box = popup(title, "sheet", form);
  box.addEventListener("close", async () => {
    if (!go.disabled || done) return;
    // Closed while still sending: it may have been saved anyway, so look.
    stop.abort();
    try {
      data = await ask("all");
      draw();
      markDial();
    } catch {}
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    go.disabled = true;
    msg.textContent = "";
    try {
      await send(stop.signal, (t) => (go.textContent = t));
      done = true;
      box.close();
    } catch (err) {
      if (err.name === "AbortError") return;
      msg.textContent = err.message;
      go.disabled = false;
      go.textContent = button;
    }
  });
  return box;
}

function addLink() {
  const y = year;
  const name = nameField();
  const url = h("input", { type: "text", inputmode: "url", autocapitalize: "none", autocorrect: "off", spellcheck: "false", placeholder: "Paste a link", required: true });
  const cap = h("input", { type: "text", maxlength: 200, placeholder: "What is it?" });
  formPopup(`Add a link to ${y}`, "Add link", [field("Link", url), field("Caption (optional)", cap), name.el], async (signal, say) => {
    say("Adding…");
    data.items.push(await ask("link", { year: y, url: url.value, caption: cap.value, by: name.get() }, signal));
    if (y === year) draw();
    markDial();
  });
}

// Photos are made smaller first. That also strips where they were taken.
async function shrink(file) {
  if (file.type === "image/gif" || file.type.startsWith("video/")) return file;
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error(`${file.name} can't be opened here. Save it as a JPEG and try again.`);
  }
  const scale = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const c = h("canvas", { width: Math.round(bmp.width * scale), height: Math.round(bmp.height * scale) });
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error(`${file.name} didn't work. Try another photo.`))), "image/jpeg", 0.87));
}
const base64 = (blob) =>
  new Promise((ok, bad) => {
    const r = new FileReader();
    r.onload = () => ok(r.result.slice(r.result.indexOf(",") + 1));
    r.onerror = () => bad(new Error("That file couldn't be read."));
    r.readAsDataURL(blob);
  });
async function sendFile(file, about, signal, progress) {
  const blob = await shrink(file);
  const { upload } = await ask("start", { ...about, size: blob.size }, signal);
  for (let at = 0; ; at += PIECE) {
    progress(at / blob.size);
    const res = await ask("piece", { upload, at, data: await base64(blob.slice(at, at + PIECE)) }, signal);
    if (res.item) return res.item;
  }
}
function addFiles() {
  const y = year;
  let files = [];
  const name = nameField();
  const pick = h("input", { type: "file", accept: "image/*,video/*", multiple: true, class: "hidden", id: "pick" });
  const list = h("ul", { class: "picked" });
  const cap = h("input", { type: "text", maxlength: 200, placeholder: "What are we looking at?" });
  const urls = [];
  const show = () => {
    urls.splice(0).forEach(URL.revokeObjectURL);
    list.replaceChildren(
      ...files.map((f, i) => {
        const src = URL.createObjectURL(f);
        urls.push(src);
        return h("li", { "data-i": i }, f.type.startsWith("video/") ? h("video", { src: `${src}#t=0.1`, muted: true, playsinline: true, preload: "metadata" }) : h("img", { src, alt: f.name }), h("i", { class: "bar" }), h("button", { type: "button", "aria-label": `Leave out ${f.name}`, onclick: () => ((files = files.filter((x) => x !== f)), show()) }, icon("close")));
      }),
    );
  };
  const big = h("div", { class: "big", role: "alert" });
  pick.addEventListener("change", () => {
    const over = [...pick.files].filter((f) => f.type.startsWith("video/") && f.size > VIDEO_MB * 1024 * 1024);
    files.push(...[...pick.files].filter((f) => !over.includes(f)));
    pick.value = "";
    show();
    big.replaceChildren();
    if (!over.length) return;
    const size = Math.ceil(over[0].size / 1024 / 1024);
    big.append(
      h("p", {}, `${over.length > 1 ? `${over.length} videos are` : `That video is ${size} MB,`} over the ${VIDEO_MB} MB limit. Upload ${over.length > 1 ? "them" : "it"} to YouTube as Unlisted, then add the link here.`),
      h("div", { class: "big-row" }, h("a", { class: "key", href: "https://www.youtube.com/upload", target: "_blank", rel: "noopener noreferrer" }, "Open YouTube"), files.length ? null : h("button", { class: "key", type: "button", onclick: () => (box.close(), addLink()) }, "Add the link")),
    );
  });
  const box = formPopup(`Add to ${y}`, "Upload", [h("label", { class: "drop", for: "pick" }, icon("photo"), h("b", {}, "Choose photos or videos"), h("small", {}, `Videos up to ${VIDEO_MB} MB. Put bigger ones on YouTube.`)), pick, big, list, field("Caption (optional)", cap), name.el], async (signal, say) => {
    if (!files.length) throw new Error("Choose at least one photo or video.");
    box.classList.add("busy");
    const total = files.length;
    try {
      while (files.length) {
        const f = files[0];
        const bar = list.querySelector(".bar");
        const at = total > 1 ? ` ${total - files.length + 1} of ${total}` : "";
        const item = await sendFile(f, { year: y, caption: cap.value, by: name.get() }, signal, (n) => {
          say(`Uploading${at}…${n ? ` ${Math.round(n * 100)}%` : ""}`);
          bar.style.setProperty("--done", n);
        });
        data.items.push(item);
        files.shift();
        show();
        if (y === year) draw();
        markDial();
      }
    } finally {
      box.classList.remove("busy");
    }
    toast(total > 1 ? `${total} added to ${y}.` : `Added to ${y}.`);
  });
  box.addEventListener("close", () => urls.forEach(URL.revokeObjectURL));
}

// ---------- Start ----------
addEventListener("hashchange", () => {
  const y = Number(location.hash.slice(1));
  if (year != null && sackos.has(y)) travel(y);
});
try {
  const league = (await fetch(new URL("../data/leagues.json", import.meta.url)).then((r) => r.json())).leagues.find((l) => l.key === LEAGUE);
  sackos = new Map(league.sackos.filter((s) => s.year >= FIRST).map((s) => [s.year, s]));
  members = [...new Set(league.managers.map((m) => m.name ?? m.owner ?? m))].sort();
  if (token && API) {
    who.textContent = "";
    how.textContent = "Warming up…";
    try {
      await powerUp();
    } catch (err) {
      if (token) showGate(err.message);
    }
  } else showGate();
} catch {
  who.textContent = "Stalled";
  how.textContent = "Reload to try again";
}
