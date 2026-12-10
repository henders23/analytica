import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createHash, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { Room, makeCode } from "./lib/room.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const PASSWORD = process.env.TUTOR_PASSWORD || "";
if (!PASSWORD) console.warn("TUTOR_PASSWORD is not set: the tutor area will refuse every login.");
const TUTOR_TOKEN = PASSWORD ? createHash("sha256").update("analytica:" + PASSWORD).digest("base64url") : null;

const rooms = new Map(); // code -> { room, sockets: Map<ws, viewer> }

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json" };

function same(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}
const tutorOk = (token) => !!TUTOR_TOKEN && same(token || "", TUTOR_TOKEN);

const attempts = new Map(); // ip -> [times]
function tooMany(ip) {
  const now = Date.now();
  const list = (attempts.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  list.push(now);
  attempts.set(ip, list);
  return list.length > 20;
}

function readBody(req, max = 4096) {
  return new Promise((resolve, reject) => {
    let size = 0, chunks = [];
    req.on("data", (c) => { size += c.length; if (size > max) { reject(new Error("too big")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
function json(res, code, body) {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

const PAGES = { "/": "/index.html", "/tutor": "/tutor.html", "/join": "/room.html", "/projector": "/projector.html" };

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/api/health") return json(res, 200, { ok: true, rooms: rooms.size });
  if (url.pathname === "/api/tutor/login" && req.method === "POST") {
    const ip = req.headers["x-forwarded-for"]?.split(",")[0].trim() || req.socket.remoteAddress;
    if (tooMany(ip)) return json(res, 429, { error: "Too many tries. Wait ten minutes and try again." });
    let body = {};
    try { body = JSON.parse(await readBody(req)); } catch { return json(res, 400, { error: "Bad request." }); }
    if (!PASSWORD) return json(res, 503, { error: "The tutor password has not been set on the server yet." });
    if (!same(body.password || "", PASSWORD)) return json(res, 401, { error: "That password is not right." });
    return json(res, 200, { token: TUTOR_TOKEN });
  }
  if (url.pathname.startsWith("/api/")) return json(res, 404, { error: "Not found" });

  let file = PAGES[url.pathname] || url.pathname;
  file = path.normalize(file).replace(/^(\.\.[/\\])+/, "");
  const root = path.join(here, "public");
  const full = path.join(root, file);
  if (!full.startsWith(root)) { res.writeHead(403); return res.end(); }
  try {
    const body = await readFile(full);
    res.writeHead(200, { "content-type": MIME[path.extname(full)] || "application/octet-stream", "cache-control": "no-cache", "x-content-type-options": "nosniff" });
    res.end(body);
  } catch {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("Not found");
  }
});

const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 256 * 1024 });

function send(ws, msg) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}
const snapTimers = new Map();
function broadcast(code) {
  const entry = rooms.get(code);
  if (!entry) return;
  for (const [ws, viewer] of entry.sockets) send(ws, { t: "state", state: entry.room.view(viewer) });
  // Tutors keep a backup copy in their browser, in case the server restarts mid-class.
  if (!snapTimers.has(code)) {
    snapTimers.set(code, setTimeout(() => {
      snapTimers.delete(code);
      const e = rooms.get(code);
      if (!e) return;
      const snap = e.room.snapshot();
      for (const [ws, v] of e.sockets) if (v.role === "tutor") send(ws, { t: "snapshot", snapshot: snap });
    }, 1500));
  }
}

wss.on("connection", (ws) => {
  let code = null;
  let viewer = null; // { role: 'student', id } | { role: 'tutor' } | { role: 'projector' }
  let isTutor = false;
  let bucket = { n: 0, at: Date.now() };

  const attach = (c, v) => {
    const entry = rooms.get(c);
    entry.sockets.set(ws, v);
    code = c;
    viewer = v;
  };

  ws.on("message", (data) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    // Simple flood control: 12 messages per 3 seconds.
    const now = Date.now();
    if (now - bucket.at > 3000) bucket = { n: 0, at: now };
    if (++bucket.n > 12 && msg.t !== "typing") return send(ws, { t: "error", message: "Slow down a little." });
    if (bucket.n > 30) return;

    try {
      switch (msg.t) {
        case "tutor-hello": {
          if (!tutorOk(msg.token)) return send(ws, { t: "auth", ok: false });
          isTutor = true;
          return send(ws, { t: "auth", ok: true });
        }
        case "create": {
          if (!isTutor) throw new Error("Log in as tutor first.");
          let c;
          do c = makeCode(); while (rooms.has(c));
          const room = new Room({ code: c, activity: msg.activity, activities: msg.activities, className: msg.className });
          rooms.set(c, { room, sockets: new Map() });
          attach(c, { role: "tutor" });
          send(ws, { t: "created", code: c, key: room.tutorKey });
          return broadcast(c);
        }
        case "tutor-open": {
          if (!isTutor) throw new Error("Log in as tutor first.");
          const c = String(msg.code || "").toUpperCase();
          const entry = rooms.get(c);
          if (!entry) return send(ws, { t: "missing", code: c });
          attach(c, { role: "tutor" });
          return broadcast(c);
        }
        case "restore": {
          if (!isTutor) throw new Error("Log in as tutor first.");
          const snap = msg.snapshot || {};
          const c = String(snap.code || "").toUpperCase();
          if (!/^[A-Z0-9]{4}$/.test(c)) throw new Error("That backup can't be used.");
          if (!rooms.has(c)) rooms.set(c, { room: Room.restore(snap), sockets: new Map() });
          attach(c, { role: "tutor" });
          return broadcast(c);
        }
        case "join": {
          const c = String(msg.code || "").trim().toUpperCase();
          const entry = rooms.get(c);
          if (!entry) throw new Error("There is no session with that code. Check it with your tutor.");
          if (entry.room.students.size >= 120) throw new Error("This session is full.");
          const s = entry.room.addStudent(msg.name);
          attach(c, { role: "student", id: s.id });
          send(ws, { t: "joined", code: c, id: s.id, token: s.token });
          return broadcast(c);
        }
        case "rejoin": {
          const c = String(msg.code || "").toUpperCase();
          const entry = rooms.get(c);
          const s = entry?.room.student(msg.id);
          if (!entry || !s || !same(s.token, msg.token || "")) return send(ws, { t: "gone" });
          entry.room.setConnected(s.id, true);
          attach(c, { role: "student", id: s.id });
          send(ws, { t: "joined", code: c, id: s.id, token: s.token });
          return broadcast(c);
        }
        case "watch": {
          const c = String(msg.code || "").toUpperCase();
          if (!rooms.has(c)) return send(ws, { t: "gone" });
          attach(c, { role: "projector" });
          return send(ws, { t: "state", state: rooms.get(c).room.view(viewer) });
        }
      }

      const entry = rooms.get(code);
      if (!entry || !viewer) return;
      const room = entry.room;
      const author = viewer.role === "tutor" ? "tutor" : viewer.role === "student" ? viewer.id : null;
      if (!author) return;
      const tutorOnly = () => { if (viewer.role !== "tutor") throw new Error("Only the tutor can do that."); };

      switch (msg.t) {
        case "thread": {
          const t = room.createThread(author, msg);
          send(ws, { t: "posted", threadId: t.id, ref: msg.ref });
          break;
        }
        case "reply": room.reply(author, msg.threadId, msg.text); break;
        case "delete": room.deleteComment(author, msg.threadId, msg.commentId); break;
        case "typing": {
          if (room.phase !== "discuss") return;
          for (const [other, v] of entry.sockets) {
            if (other === ws) continue;
            if (v.role === "projector") continue;
            send(other, { t: "typing", threadId: msg.threadId, name: room.displayName(author, v) });
          }
          return;
        }
        case "phase": tutorOnly(); room.setPhase(msg.phase); if (msg.minutes) room.setTimer(msg.minutes); break;
        case "timer": tutorOnly(); room.setTimer(msg.minutes); break;
        case "addtime": tutorOnly(); room.addTime(msg.minutes); break;
        case "names": tutorOnly(); room.namesHidden = !!msg.hidden; break;
        case "follow": tutorOnly(); room.setFollow(msg.p); break;
        case "spotlight": tutorOnly(); room.setSpotlight(msg.threadId); break;
        case "delete-thread": tutorOnly(); room.deleteThread(msg.threadId); break;
        case "switch": tutorOnly(); room.switchTo(msg.index); break;
        case "add-activity": tutorOnly(); room.switchTo(room.addActivity(msg.activity)); break;
        case "end": {
          tutorOnly();
          for (const [other] of entry.sockets) send(other, { t: "gone" });
          rooms.delete(code);
          return;
        }
        default: return;
      }
      room.touched = Date.now();
      broadcast(code);
    } catch (err) {
      send(ws, { t: "error", message: err.message, ref: msg.ref });
    }
  });

  ws.on("close", () => {
    const entry = rooms.get(code);
    if (!entry) return;
    entry.sockets.delete(ws);
    if (viewer?.role === "student" && ![...entry.sockets.values()].some((v) => v.id === viewer.id)) {
      entry.room.setConnected(viewer.id, false);
      broadcast(code);
    }
  });
});

// Keep sockets alive through proxies, and clear out old rooms.
setInterval(() => {
  for (const ws of wss.clients) send(ws, { t: "ping" });
  const now = Date.now();
  for (const [c, entry] of rooms) {
    if (entry.sockets.size === 0 && now - entry.room.touched > 6 * 60 * 60 * 1000) rooms.delete(c);
  }
}, 25000);

server.listen(PORT, () => console.log(`Analytica is running at http://localhost:${PORT}`));
