// Runs Code.gs on this computer with a pretend Google Drive, for testing the
// page. Nothing is kept. Usage: node drive-storage/mock.mjs   (passwords "test" and, for the owner, "boss")
import http from "node:http";
import vm from "node:vm";
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const files = new Map();
const sessions = new Map();
const kept = new Map();
const cache = new Map();
const answer = (code, body = {}, headers = {}) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(body), getHeaders: () => headers });

function fetchDrive(url, o) {
  const u = new URL(url);
  const method = o.method.toLowerCase();
  if (o.headers.Authorization !== "Bearer pretend") return answer(401);
  if (u.pathname.startsWith("/upload/")) {
    const id = randomUUID();
    sessions.set(id, { meta: JSON.parse(o.payload), size: Number(o.headers["X-Upload-Content-Length"]), parts: [], at: 0 });
    return answer(200, {}, { Location: `https://www.googleapis.com/session/${id}` });
  }
  if (u.pathname.startsWith("/session/")) {
    const s = sessions.get(u.pathname.split("/")[2]);
    const [, from, to, size] = /bytes (\d+)-(\d+)\/(\d+)/.exec(o.headers["Content-Range"]).map(Number);
    const bytes = Buffer.from(o.payload);
    if (from !== s.at || to - from + 1 !== bytes.length || size !== s.size) return answer(400, { error: "bad range" });
    s.parts.push(bytes);
    s.at = to + 1;
    if (s.at < s.size) return bytes.length % 262144 ? answer(400) : answer(308);
    const id = `file-${randomUUID()}`;
    files.set(id, { ...s.meta, bytes: Buffer.concat(s.parts) });
    return answer(200, { id });
  }
  const [, id, sub] = /^\/drive\/v3\/files(?:\/([^/]+))?(?:\/(\w+))?$/.exec(u.pathname);
  const body = JSON.parse(o.payload);
  if (method === "post" && !id) {
    const made = `folder-${randomUUID()}`;
    files.set(made, body);
    return answer(200, { id: made });
  }
  if (!files.has(id)) return answer(404);
  if (sub === "permissions") files.get(id).shared = body.type === "anyone" && body.role === "reader";
  else Object.assign(files.get(id), body);
  return answer(200, { id });
}

const signed = (buf) => [...buf].map((b) => (b > 127 ? b - 256 : b));
const google = {
  console,
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => kept.get(k) ?? null, setProperty: (k, v) => {
    if (Buffer.byteLength(v) > 9216) throw new Error("Property too long");
    kept.set(k, v);
  }, getProperties: () => Object.fromEntries(kept) }) },
  CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) ?? null, put: (k, v) => cache.set(k, v), remove: (k) => cache.delete(k) }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  Utilities: {
    getUuid: randomUUID,
    computeHmacSha256Signature: (t, s) => signed(createHmac("sha256", s).update(t).digest()),
    base64EncodeWebSafe: (b) => Buffer.from(b.map((n) => n & 255)).toString("base64").replace(/\+/g, "-").replace(/\//g, "_"),
    base64Decode: (t) => signed(Buffer.from(t, "base64")),
  },
  ScriptApp: { getOAuthToken: () => "pretend" },
  UrlFetchApp: { fetch: fetchDrive },
  ContentService: { MimeType: { JSON: "json" }, createTextOutput: (t) => ({ t, setMimeType() { return this; } }) },
};
vm.createContext(google);
vm.runInContext(readFileSync(new URL("Code.gs", import.meta.url), "utf8").replace('"CHANGE ME"; //', '"test"; //').replace('"CHANGE ME TOO"; //', '"boss"; //'), google);

http
  .createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    // Google never answers a preflight, so the page must not cause one.
    if (req.method === "OPTIONS") return res.writeHead(405).end();
    const media = /^\/file\/([\w-]+)/.exec(req.url);
    if (media) {
      const f = files.get(media[1]);
      if (!f?.shared || f.trashed) return res.writeHead(404).end();
      res.writeHead(200, { "Content-Type": f.mimeType });
      return res.end(f.bytes);
    }
    if (req.url === "/files") return res.end(JSON.stringify([...files].map(([id, f]) => ({ id, name: f.name, parents: f.parents, size: f.bytes?.length, shared: f.shared, trashed: f.trashed }))));
    const parts = [];
    for await (const c of req) parts.push(c);
    await new Promise((r) => setTimeout(r, 250)); // about as slow as the real thing
    const out = req.method === "POST" ? google.doPost({ postData: { contents: Buffer.concat(parts).toString() } }) : google.doGet();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(out.t);
  })
  .listen(4191, () => console.log("Pretend Drive storage on http://localhost:4191"));
