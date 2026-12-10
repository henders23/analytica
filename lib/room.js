// One live class session: a text, its threads, and who is in the room.
import { randomBytes } from "node:crypto";

export const PHASES = ["think", "discuss", "reveal"];
export const LIMITS = { activities: 12, name: 24, comment: 800, quote: 600, paragraphs: 60, text: 30000, focus: 300, title: 120, glossary: 40, notes: 60 };

const id = (n = 8) => randomBytes(n).toString("base64url");
const clean = (s, max) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const cleanBlock = (s, max) => String(s ?? "").replace(/\r/g, "").trim().slice(0, max);

export function makeCode() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let c = "";
  for (const b of randomBytes(4)) c += letters[b % letters.length];
  return c;
}

export function splitParagraphs(text) {
  return cleanBlock(text, LIMITS.text)
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, " ").replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .slice(0, LIMITS.paragraphs);
}

// Validate and normalise an activity sent by the tutor.
export function cleanActivity(a = {}) {
  const paragraphs = Array.isArray(a.paragraphs)
    ? a.paragraphs.map((p) => clean(p, 6000)).filter(Boolean).slice(0, LIMITS.paragraphs)
    : splitParagraphs(a.text);
  if (!paragraphs.length) throw new Error("Add a text for students to read.");
  const span = (x) => {
    const p = Number(x.p), start = Number(x.start), end = Number(x.end);
    if (!Number.isInteger(p) || !paragraphs[p]) return null;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > paragraphs[p].length || end - start < 1 || end - start > LIMITS.quote) return null;
    return { p, start, end };
  };
  const tutorNotes = (Array.isArray(a.tutorNotes) ? a.tutorNotes : [])
    .map((n) => { const s = span(n); const text = clean(n.text, LIMITS.comment); return s && text ? { id: n.id ? clean(n.id, 20) : id(), ...s, text } : null; })
    .filter(Boolean).slice(0, LIMITS.notes);
  const glossary = (Array.isArray(a.glossary) ? a.glossary : [])
    .map((g) => ({ term: clean(g.term, 60), def: clean(g.def, 300) }))
    .filter((g) => g.term && g.def).slice(0, LIMITS.glossary);
  return {
    title: clean(a.title, LIMITS.title) || "Untitled text",
    subject: clean(a.subject, 40),
    source: clean(a.source, 300),
    focus: clean(a.focus, LIMITS.focus),
    paragraphs,
    tutorNotes,
    glossary,
  };
}

export class Room {
  // A session holds one or more texts ("activities"). Everyone works on the
  // current one; each text keeps its own phase, threads and spotlight.
  constructor({ code, activity, activities, className, tutorKey }) {
    this.code = code;
    const list = (Array.isArray(activities) && activities.length ? activities : [activity]).slice(0, LIMITS.activities);
    this.slots = list.map((a) => ({ activity: cleanActivity(a), phase: "think", threads: [], spotlight: null }));
    this.current = 0;
    this.className = clean(className, LIMITS.title);
    this.tutorKey = tutorKey || id(18);
    this.timerEnd = null;
    this.namesHidden = false;
    this.follow = null;
    this.students = new Map(); // id -> { id, name, num, token, connected }
    this.nextNum = 1;
    this.touched = Date.now();
  }

  get slot() { return this.slots[this.current]; }
  get activity() { return this.slot.activity; }
  get threads() { return this.slot.threads; }
  set threads(v) { this.slot.threads = v; }
  get phase() { return this.slot.phase; }
  set phase(v) { this.slot.phase = v; }
  get spotlight() { return this.slot.spotlight; }
  set spotlight(v) { this.slot.spotlight = v; }

  switchTo(i) {
    const n = Number(i);
    if (!Number.isInteger(n) || !this.slots[n]) throw new Error("That text is not in this session.");
    this.current = n;
    this.timerEnd = null;
    this.follow = null;
  }
  addActivity(a) {
    if (this.slots.length >= LIMITS.activities) throw new Error(`A session can hold up to ${LIMITS.activities} texts.`);
    this.slots.push({ activity: cleanActivity(a), phase: "think", threads: [], spotlight: null });
    return this.slots.length - 1;
  }

  // ---------- people ----------
  addStudent(name) {
    const n = clean(name, LIMITS.name);
    if (!n) throw new Error("Type your name to join.");
    const s = { id: id(6), name: n, num: this.nextNum++, token: id(16), connected: true };
    this.students.set(s.id, s);
    return s;
  }
  student(sid) { return this.students.get(sid); }
  setConnected(sid, on) { const s = this.students.get(sid); if (s) s.connected = on; }

  // ---------- helpers ----------
  thread(tid) {
    const t = this.threads.find((x) => x.id === tid);
    if (!t) throw new Error("That thread has gone.");
    return t;
  }
  span(p, start, end) {
    const para = this.activity.paragraphs[p];
    if (!Number.isInteger(p) || para === undefined) throw new Error("Select words in the text first.");
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > para.length || end <= start) throw new Error("Select words in the text first.");
    // Trim spaces at the edges of the selection.
    while (start < end && /\s/.test(para[start])) start++;
    while (end > start && /\s/.test(para[end - 1])) end--;
    if (end - start < 1) throw new Error("Select words in the text first.");
    if (end - start > LIMITS.quote) throw new Error("That selection is too long. Choose a shorter phrase.");
    return { p, start, end, quote: para.slice(start, end) };
  }
  canWrite(author) {
    if (author === "tutor") return true;
    if (this.phase === "reveal") throw new Error("The activity has ended, so comments are read-only.");
    return true;
  }

  // ---------- actions ----------
  createThread(author, { p, start, end, text }) {
    this.canWrite(author);
    const body = cleanBlock(text, LIMITS.comment);
    if (!body) throw new Error("Write a comment first.");
    const s = this.span(Number(p), Number(start), Number(end));
    const now = Date.now();
    const t = { id: id(6), ...s, author, createdAt: now, phase: this.phase, comments: [{ id: id(6), author, text: body, at: now }] };
    this.threads.push(t);
    this.touched = now;
    return t;
  }
  reply(author, threadId, text) {
    this.canWrite(author);
    const t = this.thread(threadId);
    if (author !== "tutor" && this.phase === "think" && t.author !== author) throw new Error("You can reply to classmates once Discuss starts.");
    const body = cleanBlock(text, LIMITS.comment);
    if (!body) throw new Error("Write a reply first.");
    const c = { id: id(6), author, text: body, at: Date.now() };
    t.comments.push(c);
    this.touched = c.at;
    return c;
  }
  deleteComment(author, threadId, commentId) {
    const t = this.thread(threadId);
    const i = t.comments.findIndex((c) => c.id === commentId);
    if (i < 0) return;
    if (author !== "tutor" && t.comments[i].author !== author) throw new Error("You can only delete your own comments.");
    if (author !== "tutor") this.canWrite(author);
    t.comments.splice(i, 1);
    if (!t.comments.length) this.threads = this.threads.filter((x) => x !== t);
    if (this.spotlight === threadId && !t.comments.length) this.spotlight = null;
  }
  deleteThread(threadId) {
    this.threads = this.threads.filter((x) => x.id !== threadId);
    if (this.spotlight === threadId) this.spotlight = null;
  }
  setPhase(phase) {
    if (!PHASES.includes(phase)) throw new Error("Unknown phase.");
    this.phase = phase;
    this.timerEnd = null;
    if (phase === "think") this.spotlight = null;
  }
  setTimer(minutes) {
    const m = Number(minutes);
    if (!m) { this.timerEnd = null; return; }
    if (!(m > 0 && m <= 120)) throw new Error("Choose between 1 and 120 minutes.");
    this.timerEnd = Date.now() + Math.round(m * 60000);
  }
  addTime(minutes) {
    const base = this.timerEnd && this.timerEnd > Date.now() ? this.timerEnd : Date.now();
    this.timerEnd = base + Math.round(Number(minutes || 2) * 60000);
  }
  setSpotlight(threadId) {
    if (threadId) this.thread(threadId);
    this.spotlight = threadId || null;
  }
  setFollow(p) {
    const n = Number(p);
    this.follow = Number.isInteger(n) && this.activity.paragraphs[n] !== undefined ? { p: n, at: Date.now() } : null;
  }

  // ---------- views ----------
  displayName(authorId, viewer) {
    if (authorId === "tutor") return "Tutor";
    const s = this.students.get(authorId);
    if (!s) return "A student";
    if (viewer.role === "student" && viewer.id === authorId) return "You";
    if (viewer.role === "projector") return `Student ${s.num}`;
    if (viewer.role === "student" && this.namesHidden) return `Student ${s.num}`;
    return s.name;
  }
  visibleThreads(viewer) {
    if (viewer.role === "tutor") return this.threads;
    if (viewer.role === "projector") return this.phase === "think" ? [] : this.threads;
    if (this.phase === "think") return this.threads.filter((t) => t.author === viewer.id);
    return this.threads;
  }
  view(viewer) {
    const a = this.activity;
    const showNotes = viewer.role === "tutor" || this.phase === "reveal";
    const threads = this.visibleThreads(viewer).map((t) => ({
      id: t.id, p: t.p, start: t.start, end: t.end, quote: t.quote, createdAt: t.createdAt,
      byTutor: t.author === "tutor",
      mine: viewer.role === "student" && t.author === viewer.id,
      comments: t.comments.map((c) => ({
        id: c.id, text: c.text, at: c.at,
        name: this.displayName(c.author, viewer),
        tutor: c.author === "tutor",
        mine: viewer.role === "student" && c.author === viewer.id,
        num: c.author === "tutor" ? 0 : this.students.get(c.author)?.num || 0,
      })),
    }));
    const out = {
      code: this.code,
      className: this.className,
      current: this.current,
      activities: this.slots.map((x) => ({ title: x.activity.title, phase: x.phase, threads: x.threads.length })),
      activity: { title: a.title, subject: a.subject, source: a.source, focus: a.focus, paragraphs: a.paragraphs, glossary: a.glossary, tutorNotes: showNotes ? a.tutorNotes : [] },
      phase: this.phase,
      timerEnd: this.timerEnd,
      namesHidden: this.namesHidden,
      follow: this.follow,
      spotlight: this.spotlight,
      threads,
      present: [...this.students.values()].filter((s) => s.connected).length,
      joined: this.students.size,
      withNote: new Set(this.threads.flatMap((t) => t.comments.map((c) => c.author)).filter((x) => x !== "tutor")).size,
      now: Date.now(),
    };
    if (viewer.role === "student") {
      const me = this.students.get(viewer.id);
      out.me = { id: me.id, name: me.name, num: me.num };
    }
    if (viewer.role === "tutor") {
      out.students = [...this.students.values()].map((s) => {
        let threads = 0, replies = 0;
        for (const t of this.threads) for (const [i, c] of t.comments.entries()) if (c.author === s.id) (i === 0 ? threads++ : replies++);
        return { id: s.id, name: s.name, num: s.num, connected: s.connected, threads, replies };
      });
      out.tutorKey = this.tutorKey;
    }
    return out;
  }

  // Everything needed to rebuild the room after a server restart (tutor keeps a copy).
  snapshot() {
    return {
      v: 2, code: this.code, className: this.className, current: this.current, timerEnd: this.timerEnd, namesHidden: this.namesHidden,
      slots: this.slots.map((x) => ({ activity: x.activity, phase: x.phase, threads: x.threads })),
      students: [...this.students.values()].map(({ id, name, num, token }) => ({ id, name, num, token })),
      nextNum: this.nextNum,
    };
  }
  static restore(snap, tutorKey) {
    const slots = Array.isArray(snap.slots) && snap.slots.length ? snap.slots : [{ activity: snap.activity, phase: snap.phase, threads: snap.threads }];
    const r = new Room({ code: snap.code, activities: slots.map((x) => x.activity), className: snap.className, tutorKey });
    r.timerEnd = Number(snap.timerEnd) || null;
    r.namesHidden = !!snap.namesHidden;
    for (const s of (snap.students || []).slice(0, 200)) {
      if (!s.id || !s.token) continue;
      r.students.set(String(s.id), { id: String(s.id), name: clean(s.name, LIMITS.name) || "Student", num: Number(s.num) || r.nextNum, token: String(s.token), connected: false });
    }
    r.nextNum = Math.max(Number(snap.nextNum) || 1, ...[...r.students.values()].map((s) => s.num + 1));
    const ok = new Set(["tutor", ...r.students.keys()]);
    r.slots.forEach((slot, i) => {
      r.current = i;
      const src = slots[i] || {};
      if (PHASES.includes(src.phase)) slot.phase = src.phase;
      for (const t of (src.threads || []).slice(0, 2000)) {
        try {
          if (!ok.has(t.author)) continue;
          const s = r.span(Number(t.p), Number(t.start), Number(t.end));
          const comments = (t.comments || []).filter((c) => ok.has(c.author)).map((c) => ({ id: String(c.id || id(6)), author: c.author, text: cleanBlock(c.text, LIMITS.comment), at: Number(c.at) || Date.now() })).filter((c) => c.text);
          if (comments.length) slot.threads.push({ id: String(t.id || id(6)), ...s, author: t.author, createdAt: Number(t.createdAt) || Date.now(), phase: t.phase, comments });
        } catch { /* skip a broken thread */ }
      }
    });
    r.current = Math.min(Math.max(0, Number(snap.current) || 0), r.slots.length - 1);
    return r;
  }
}
