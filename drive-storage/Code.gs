// Google Drive storage for the Sacko Time Machine. Runs in Google Apps Script
// under the Drive owner's account, and can only touch files it made itself.
// Setup steps are in the site's README.
const PASSWORD = "CHANGE ME"; // the league password; keep the quotes
const OWNER_PASSWORD = "CHANGE ME TOO"; // yours alone: writes, edits and removes

const FIRST_YEAR = 2016;
const FOLDER = "Sacko Time Machine";
const MB = 1024 * 1024;
const LIMIT = { photo: 25 * MB, video: 500 * MB };
const PIECE = 256 * 1024; // Drive takes uploads in multiples of this
const DAY = 864e5;

const props = () => PropertiesService.getScriptProperties();
const read = (key) => JSON.parse(props().getProperty(key) || "null");
const write = (key, value) => props().setProperty(key, JSON.stringify(value));

function doGet() {
  return reply({ ok: true });
}
function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.action === "login") return reply(login(d.password));
    if (!goodToken(d.token)) return reply({ error: "Enter the password again.", signIn: true });
    if (["story", "remove", "restore"].includes(d.action) && !isOwner(d.token)) no("Only the owner can change that.");
    const act = { all, story, link, start, piece, remove, restore }[d.action];
    return reply(act ? act(d) : { error: "Unknown request." });
  } catch (err) {
    if (!err.plain) console.error(err);
    return reply({ error: err.plain ? err.message : "Something broke. Try again." });
  }
}
const reply = (data) => ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
function no(message) {
  const err = new Error(message);
  err.plain = true;
  throw err;
}

// ---------- Password ----------
function sign(text) {
  let secret = props().getProperty("secret");
  if (!secret) props().setProperty("secret", (secret = Utilities.getUuid() + Utilities.getUuid()));
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text, secret));
}
const clean = (s) => String(s == null ? "" : s).trim().toLowerCase();
function login(password) {
  if (PASSWORD === "CHANGE ME") no("The password hasn't been set in the script yet.");
  const cache = CacheService.getScriptCache();
  const misses = Number(cache.get("misses") || 0);
  if (misses >= 30) no("Too many wrong tries. Wait 15 minutes.");
  const owner = ownerReady() && sign(clean(password)) === sign(clean(OWNER_PASSWORD));
  if (!owner && sign(clean(password)) !== sign(clean(PASSWORD))) {
    cache.put("misses", String(misses + 1), 900);
    no("That's not it. Try again.");
  }
  const until = Date.now() + 180 * DAY;
  return { owner, token: `${until}.${sign(owner ? ownerPass(until) : `${until}:${clean(PASSWORD)}`)}` };
}
// Off until the owner's password is set to something the league doesn't know.
const ownerReady = () => OWNER_PASSWORD !== "CHANGE ME TOO" && clean(OWNER_PASSWORD) !== "" && clean(OWNER_PASSWORD) !== clean(PASSWORD);
const ownerPass = (until) => `owner:${until}:${clean(OWNER_PASSWORD)}`;
function signedAs(token, pass) {
  const [until, sig] = String(token || "").split(".");
  return Number(until) > Date.now() && sig === sign(pass(until));
}
const isOwner = (token) => ownerReady() && signedAs(token, ownerPass);
const goodToken = (token) => signedAs(token, (until) => `${until}:${clean(PASSWORD)}`) || isOwner(token);

// ---------- What members see and write ----------
const text = (v, max) => String(v == null ? "" : v).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, max);
function yearOf(v) {
  const y = Number(v);
  return Number.isInteger(y) && y >= FIRST_YEAR && y <= new Date().getFullYear() ? y : no("No such year.");
}
const newId = () => Utilities.getUuid().replace(/-/g, "").slice(0, 16);

function all(d) {
  const years = {};
  const items = [];
  for (const [key, value] of Object.entries(props().getProperties())) {
    if (key.startsWith("y:")) years[key.slice(2)] = JSON.parse(value);
    if (key.startsWith("i:")) {
      const item = JSON.parse(value);
      if (!item.removed) items.push(item);
    }
  }
  return { owner: isOwner(d.token), years, items: items.sort((a, b) => a.at - b.at) };
}
function story(d) {
  const y = yearOf(d.year);
  const next = { title: text(d.title, 120), story: text(d.story, 2000), by: text(d.by, 30), at: Date.now() };
  if (!next.title && !next.story) no("Write something first.");
  // The version before this one is kept, in case a good story is overwritten.
  const was = props().getProperty(`y:${y}`);
  if (was) props().setProperty(`old:${y}`, was);
  write(`y:${y}`, next);
  return next;
}
function link(d) {
  const url = /^[a-z][a-z\d+.-]*:/i.test(String(d.url).trim()) ? String(d.url).trim() : `https://${String(d.url).trim()}`;
  if (!/^https?:\/\/[^\s/?#@]+\.[^\s/?#@]+([/?#]\S*)?$/i.test(url) || url.length > 1500) no("That doesn't look like a link.");
  const item = { id: newId(), year: yearOf(d.year), kind: "link", url, caption: text(d.caption, 200), by: text(d.by, 30), at: Date.now() };
  write(`i:${item.id}`, item);
  return item;
}

// Removing moves the file to Drive's trash, which empties itself after 30 days.
const setRemoved = (id, gone) => {
  const item = read(`i:${text(id, 40)}`) || no("That's already gone.");
  if (item.file) drive("patch", `files/${item.file}`, { trashed: gone });
  if (gone) item.removed = Date.now();
  else delete item.removed;
  write(`i:${item.id}`, item);
  return item;
};
const remove = (d) => setRemoved(d.id, true);
const restore = (d) => setRemoved(d.id, false);

// ---------- Google Drive ----------
function call(url, options) {
  return UrlFetchApp.fetch(url, {
    muteHttpExceptions: true,
    followRedirects: false,
    ...options,
    headers: { Authorization: `Bearer ${ScriptApp.getOAuthToken()}`, ...(options.headers || {}) },
  });
}
function drive(method, path, body) {
  const res = call(`https://www.googleapis.com/drive/v3/${path}`, { method, contentType: "application/json", payload: JSON.stringify(body) });
  if (res.getResponseCode() >= 300) throw new Error(`Drive ${res.getResponseCode()}: ${res.getContentText().slice(0, 300)}`);
  return JSON.parse(res.getContentText() || "{}");
}
// One folder a year, inside one main folder.
function folderFor(year) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const make = (key, name, parent) => {
      let id = props().getProperty(key);
      if (!id) {
        id = drive("post", "files?fields=id", { name, mimeType: "application/vnd.google-apps.folder", ...(parent ? { parents: [parent] } : {}) }).id;
        props().setProperty(key, id);
      }
      return id;
    };
    return make(`f:${year}`, String(year), make("f:main", FOLDER));
  } finally {
    lock.releaseLock();
  }
}

// What a file really is, from its first bytes. Anything else is refused.
function kindOf(bytes) {
  const b = bytes.slice(0, 16).map((n) => n & 255);
  const at = (i, n) => String.fromCharCode(...b.slice(i, i + n));
  if (b[0] === 255 && b[1] === 216 && b[2] === 255) return ["photo", "jpg", "image/jpeg"];
  if (at(1, 3) === "PNG") return ["photo", "png", "image/png"];
  if (at(0, 4) === "GIF8") return ["photo", "gif", "image/gif"];
  if (at(0, 4) === "RIFF" && at(8, 4) === "WEBP") return ["photo", "webp", "image/webp"];
  if (at(4, 4) === "ftyp" && /^(heic|heix|hevc|mif1|msf1)/.test(at(8, 4))) return ["photo", "heic", "image/heic"];
  if (at(4, 4) === "ftyp") return at(8, 2) === "qt" ? ["video", "mov", "video/quicktime"] : ["video", "mp4", "video/mp4"];
  if (b[0] === 26 && b[1] === 69 && b[2] === 223 && b[3] === 163) return ["video", "webm", "video/webm"];
  return null;
}

// Files arrive in pieces, each passed straight on to Drive.
function start(d) {
  const size = Number(d.size);
  const year = yearOf(d.year);
  if (!(size > 0)) no("That file is empty.");
  if (size > LIMIT.video) no("Videos can be up to 500 MB.");
  const id = newId();
  CacheService.getScriptCache().put(`u:${id}`, JSON.stringify({ id, year, size, at: 0, caption: text(d.caption, 200), by: text(d.by, 30) }), 21600);
  return { upload: id };
}
function piece(d) {
  const cache = CacheService.getScriptCache();
  const key = `u:${text(d.upload, 40)}`;
  const up = JSON.parse(cache.get(key) || "null") || no("The upload took too long. Try again.");
  const bytes = Utilities.base64Decode(d.data);
  const end = up.at + bytes.length;
  if (Number(d.at) !== up.at || !bytes.length || end > up.size || (end < up.size && bytes.length % PIECE)) no("The upload got mixed up. Try again.");
  if (!up.at) {
    const kind = kindOf(bytes) || no("That kind of file won't work. Use a photo or video.");
    if (up.size > LIMIT[kind[0]]) no("Photos can be up to 25 MB.");
    [up.kind, up.ext, up.mime] = kind;
    const res = call("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id", {
      method: "post",
      contentType: "application/json",
      headers: { "X-Upload-Content-Type": up.mime, "X-Upload-Content-Length": String(up.size) },
      payload: JSON.stringify({ name: `${up.year} ${up.caption || up.kind}${up.by ? ` (${up.by})` : ""}.${up.ext}`, mimeType: up.mime, parents: [folderFor(up.year)] }),
    });
    const headers = res.getHeaders();
    up.session = headers.Location || headers.location;
    if (!up.session) throw new Error(`Drive ${res.getResponseCode()}: ${res.getContentText().slice(0, 300)}`);
  }
  const res = call(up.session, { method: "put", contentType: up.mime, headers: { "Content-Range": `bytes ${up.at}-${end - 1}/${up.size}` }, payload: bytes });
  const code = res.getResponseCode();
  if (end < up.size) {
    if (code !== 308) throw new Error(`Drive ${code}: ${res.getContentText().slice(0, 300)}`);
    up.at = end;
    cache.put(key, JSON.stringify(up), 21600);
    return { at: end };
  }
  if (code >= 300) throw new Error(`Drive ${code}: ${res.getContentText().slice(0, 300)}`);
  const file = JSON.parse(res.getContentText()).id;
  // Lets the page show it. Only someone with the file's long random link can open it.
  drive("post", `files/${file}/permissions`, { role: "reader", type: "anyone" });
  const item = { id: up.id, year: up.year, kind: up.kind, file, caption: up.caption, by: up.by, at: Date.now() };
  write(`i:${item.id}`, item);
  cache.remove(key);
  return { item };
}
