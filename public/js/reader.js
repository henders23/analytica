// The shared reading view: the text in the middle, comment bubbles in both
// margins, and a line from each highlight's underline to its bubble.

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const AV = ["#F4C7A8", "#BFE3D0", "#D8C8F0", "#CDE0F7", "#E8D7A8", "#F2C6D6", "#C9E7E3", "#E6D3C3"];
export function avatar(name, num, tutor) {
  if (tutor) return `<span class="av t" aria-hidden="true">T</span>`;
  const n = String(name || "?");
  const ini = n === "You" ? "You" : n.startsWith("Student ") ? "S" + n.slice(8) : n.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";
  return `<span class="av" aria-hidden="true" style="background:${AV[(num || 0) % AV.length]}">${esc(ini)}</span>`;
}
const LOCK = `<svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const short = (s, n = 60) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export const PHRASES = [
  ["Point to the text", ["Here the writer…", "The phrase “…” shows…", "In this sentence…"]],
  ["Explain", ["This suggests that…", "In other words,…", "This means that…"]],
  ["Ask", ["Does this mean…?", "Why does the writer…?", "What is the difference between… and…?"]],
  ["Agree or disagree", ["I agree, because…", "I see it differently:…", "That is true, but…"]],
  ["Connect", ["This links to…", "Compare this with…", "This is similar to…"]],
];

// Offsets of the current selection inside one paragraph, or null.
export function selectionOffsets(reading) {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  const startP = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement)?.closest("p[data-p]");
  if (!startP || !reading.contains(startP)) return null;
  const endP = (range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement)?.closest("p[data-p]");
  const pre = document.createRange();
  pre.selectNodeContents(startP);
  pre.setEnd(range.startContainer, range.startOffset);
  const start = pre.toString().length;
  let end;
  if (endP === startP) {
    const pre2 = document.createRange();
    pre2.selectNodeContents(startP);
    pre2.setEnd(range.endContainer, range.endOffset);
    end = pre2.toString().length;
  } else {
    end = startP.textContent.length; // a selection across paragraphs stops at the first one's end
  }
  const text = startP.textContent;
  let a = start, b = end;
  while (a < b && /\s/.test(text[a])) a++;
  while (b > a && /\s/.test(text[b - 1])) b--;
  if (b - a < 1) return null;
  return { p: Number(startP.dataset.p), start: a, end: Math.min(b, a + 600), quote: text.slice(a, Math.min(b, a + 600)) };
}

const overlaps = (a, b) => a.p === b.p && a.start < b.end && b.start < a.end;

export class Reader {
  constructor(stage, opts) {
    this.stage = stage;
    this.role = opts.role; // student | tutor | projector | prep (tutor preparing notes)
    this.opts = opts;
    this.send = opts.send || (() => {});
    this.toast = opts.toast || (() => {});
    this.big = !!opts.big;
    this.state = null;
    this.open = null; // { g: groupKey, t: threadId }
    this.pending = null;
    this.drafts = new Map();
    this.typing = new Map();
    this.viewMode = "both";
    this.showNotes = false;
    this.seen = null;
    this.textSig = "";
    this.lastTyping = 0;
    stage.innerHTML = `<svg class="lines" aria-hidden="true"></svg><div class="margin left" aria-label="Comments, left margin"></div><article class="textcol"><p class="src"></p><div class="reading" lang="en"></div></article><div class="margin right" aria-label="Comments, right margin"></div>`;
    this.svg = stage.querySelector(".lines");
    this.left = stage.querySelector(".margin.left");
    this.right = stage.querySelector(".margin.right");
    this.textcol = stage.querySelector(".textcol");
    this.reading = stage.querySelector(".reading");
    this.src = stage.querySelector(".src");
    this.sheet = document.createElement("div");
    this.sheet.className = "sheet";
    this.sheet.hidden = true;
    this.sheet.setAttribute("role", "dialog");
    this.sheet.setAttribute("aria-label", "Comments on the selected words");
    document.body.appendChild(this.sheet);
    this.fab = document.createElement("button");
    this.fab.className = "btn selfab";
    this.fab.hidden = true;
    this.fab.textContent = "Comment on the selected words";
    document.body.appendChild(this.fab);
    this.bind();
  }

  // ---------- events ----------
  bind() {
    const coarse = matchMedia("(pointer: coarse)").matches;
    this.reading.addEventListener("click", (e) => {
      const hl = e.target.closest(".hl");
      if (!hl) return;
      if (window.getSelection && !window.getSelection().isCollapsed) return;
      const keys = (hl.dataset.g || "").split(" ").filter((k) => k && k !== "pending");
      if (!keys.length) return;
      const cur = this.open?.g;
      const i = keys.indexOf(cur);
      this.openGroup(keys[(i + 1) % keys.length]);
    });
    if (!coarse) {
      this.reading.addEventListener("mouseup", () => setTimeout(() => this.trySelection(), 0));
      this.reading.addEventListener("keyup", (e) => { if (e.shiftKey) this.trySelection(); });
    }
    document.addEventListener("selectionchange", () => {
      const sel = window.getSelection();
      const inside = sel && !sel.isCollapsed && sel.rangeCount && this.reading.contains(sel.getRangeAt(0).commonAncestorContainer);
      this.fab.hidden = !(coarse && inside && this.canWrite());
      if ((!sel || sel.isCollapsed) && this.deferred) { this.deferred = false; this.render(); }
    });
    this.fab.addEventListener("mousedown", (e) => e.preventDefault());
    this.fab.addEventListener("click", () => { this.fab.hidden = true; this.trySelection(); });
    const onAct = (e) => {
      const el = e.target.closest("[data-act]");
      if (!el) return;
      const a = el.dataset.act, id = el.dataset.id, g = el.dataset.g;
      if (a === "open") this.openGroup(g, id);
      else if (a === "close") { this.open = null; this.render(); }
      else if (a === "thread") { this.open = { g, t: id }; this.render(); this.focusReply(id); }
      else if (a === "reply") this.sendReply(id);
      else if (a === "del") { if (confirmDelete()) this.send({ t: "delete", threadId: id, commentId: el.dataset.c }); }
      else if (a === "post") this.post();
      else if (a === "cancel") { this.pending = null; this.render(); }
      else if (a === "newinstead") { this.pending.showNew = true; this.render(); this.focusDraft("pending"); }
      else if (a === "join") { this.pending = null; this.openGroup(g, id); this.focusReply(id); }
      else if (a === "spotlight") this.send({ t: "spotlight", threadId: this.state.spotlight === id ? null : id });
      else if (a === "savenote") this.saveNote(id);
      else if (a === "delnote") { if (confirm("Delete this note?")) { this.open = null; this.opts.onNote?.({ del: id }); } }
      else if (a === "delthread") { if (confirm("Delete this whole thread for everyone?")) this.send({ t: "delete-thread", threadId: id }); }
    };
    const confirmDelete = () => confirm("Delete this comment?");
    this.stage.addEventListener("click", onAct);
    this.sheet.addEventListener("click", onAct);
    const onInput = (e) => {
      const ta = e.target.closest("textarea[data-draft]");
      if (!ta) return;
      this.drafts.set(ta.dataset.draft, ta.value);
      this.lastFocused = ta;
      const now = Date.now();
      if (ta.dataset.draft !== "pending" && now - this.lastTyping > 2500 && this.state?.phase === "discuss") {
        this.lastTyping = now;
        this.send({ t: "typing", threadId: ta.dataset.draft });
      }
    };
    const onKey = (e) => {
      const ta = e.target.closest("textarea[data-draft]");
      if (ta && e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        if (ta.dataset.draft === "pending") this.post();
        else if (ta.dataset.draft.startsWith("note:")) this.saveNote(ta.dataset.draft.slice(5));
        else this.sendReply(ta.dataset.draft);
      }
      if (e.key === "Escape" && (this.open || this.pending)) { this.open = null; this.pending = null; this.render(); }
    };
    for (const el of [this.stage, this.sheet]) {
      el.addEventListener("input", onInput);
      el.addEventListener("keydown", onKey);
      el.addEventListener("focusin", (e) => { if (e.target.matches("textarea[data-draft]")) this.lastFocused = e.target; });
    }
    let rt;
    window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => this.layout(), 120); });
    document.fonts?.ready.then(() => this.layout());
  }

  canWrite() {
    if (!this.state) return false;
    if (this.role === "tutor" || this.role === "prep") return true;
    if (this.role === "projector") return false;
    return this.state.phase !== "reveal";
  }
  trySelection() {
    if (!this.canWrite()) return;
    const sel = selectionOffsets(this.reading);
    if (!sel) return;
    window.getSelection().removeAllRanges();
    this.open = null;
    const sugg = this.groups().filter((g) => g.type !== "note" && g.threads.some((t) => overlaps(t, sel)));
    this.pending = { ...sel, showNew: !sugg.length, sugg: sugg.map((g) => g.key) };
    this.render();
    if (this.pending.showNew) this.focusDraft("pending");
    requestAnimationFrame(() => document.querySelector('[data-key="pending"]')?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  }
  openGroup(g, t) {
    this.pending = null;
    const grp = this.groups().find((x) => x.key === g);
    if (!grp) return;
    this.open = { g, t: t || (grp.threads.length === 1 ? grp.threads[0].id : null) };
    this.render();
    this.markSeen(grp);
  }
  focusDraft(key) {
    requestAnimationFrame(() => {
      const ta = document.querySelector(`textarea[data-draft="${CSS.escape(key)}"]`);
      ta?.focus({ preventScroll: true });
    });
  }
  focusReply(id) { this.focusDraft(id); }
  post() {
    const p = this.pending;
    const text = (this.drafts.get("pending") || "").trim();
    if (!p || !text) return this.toast(this.role === "prep" ? "Write your note first." : "Write your comment first.");
    if (this.role === "prep") {
      const id = "n" + Date.now().toString(36);
      this.opts.onNote?.({ add: { id, p: p.p, start: p.start, end: p.end, text } });
      this.drafts.delete("pending");
      this.pending = null;
      this.open = null;
      this.render();
      return;
    }
    this.send({ t: "thread", p: p.p, start: p.start, end: p.end, text, ref: "pending" });
    this.awaiting = { p: p.p, start: p.start, end: p.end };
  }
  posted(threadId) {
    this.drafts.delete("pending");
    this.pending = null;
    this.openAfter = threadId;
    this.resolveOpenAfter();
    this.render();
  }
  resolveOpenAfter() {
    if (!this.openAfter) return;
    const grp = this.groups().find((g) => g.threads.some((t) => t.id === this.openAfter));
    if (grp) { this.open = { g: grp.key, t: this.openAfter }; this.openAfter = null; this.awaiting = null; }
  }
  saveNote(id) {
    const text = (this.drafts.get("note:" + id) ?? "").trim();
    if (!text) return this.toast("Write your note first, or delete it.");
    this.drafts.delete("note:" + id);
    this.open = null;
    this.opts.onNote?.({ edit: { id, text } });
  }
  sendReply(id) {
    const text = (this.drafts.get(id) || "").trim();
    if (!text) return;
    this.send({ t: "reply", threadId: id, text });
    this.drafts.delete(id);
    const ta = document.querySelector(`textarea[data-draft="${CSS.escape(id)}"]`);
    if (ta) ta.value = "";
  }
  insertPhrase(phrase) {
    let ta = this.lastFocused && document.contains(this.lastFocused) ? this.lastFocused : null;
    if (!ta) return false;
    const s = ta.selectionStart ?? ta.value.length, e = ta.selectionEnd ?? s;
    const before = ta.value.slice(0, s), after = ta.value.slice(e);
    const piece = (before && !/\s$/.test(before) ? " " : "") + phrase.replace(/…$/, " ");
    ta.value = before + piece + after;
    const pos = (before + piece).length;
    ta.focus();
    ta.setSelectionRange(pos, pos);
    this.drafts.set(ta.dataset.draft, ta.value);
    return true;
  }
  onTyping(threadId, name) {
    this.typing.set(threadId, { name, until: Date.now() + 4000 });
    this.render();
    setTimeout(() => this.render(), 4100);
  }

  // ---------- state ----------
  setState(state) {
    const prev = this.state;
    this.state = state;
    if (!this.seen) {
      const key = "analytica-seen-" + state.code;
      try { this.seen = new Set(JSON.parse(localStorage.getItem(key) || "[]")); } catch { this.seen = new Set(); }
      this.seenKey = key;
      if (!this.seen.size) for (const t of state.threads) for (const c of t.comments) this.seen.add(c.id);
      this.saveSeen();
    } else if (prev && (prev.phase !== state.phase || prev.current !== state.current)) {
      if (prev.current !== state.current) { this.open = null; this.pending = null; this.awaiting = null; this.drafts.clear(); this.viewMode = "both"; }
      for (const t of state.threads) for (const c of t.comments) this.seen.add(c.id);
      this.saveSeen();
    } else if (prev) {
      const fresh = [];
      for (const t of state.threads) for (const [i, c] of t.comments.entries()) {
        if (this.seen.has(c.id) || c.mine) { this.seen.add(c.id); continue; }
        if (this.role === "tutor" && c.tutor) { this.seen.add(c.id); continue; }
        const was = prev.threads.find((x) => x.id === t.id)?.comments.some((x) => x.id === c.id);
        if (!was) fresh.push({ t, c, first: i === 0 });
      }
      if (this.role !== "projector" && fresh.length) {
        if (fresh.length > 2) this.toast(`${fresh.length} new comments`);
        else for (const f of fresh) this.toast(`${f.c.name} ${f.first ? "started a thread" : "replied"} on “${short(f.t.quote, 40)}”`);
      }
      if (this.role === "projector") for (const f of fresh) this.seen.add(f.c.id);
    }
    this.resolveOpenAfter();
    if (this.pending && state.phase === "reveal" && this.role === "student") this.pending = null;
    if (this.open && !this.groups().some((g) => g.key === this.open.g)) {
      const t = this.open.t && this.groups().find((g) => g.threads.some((x) => x.id === this.open.t));
      this.open = t ? { g: t.key, t: this.open.t } : null;
    }
    if (this.role === "projector") {
      const sg = state.spotlight && this.groups().find((g) => g.threads.some((t) => t.id === state.spotlight));
      this.open = sg ? { g: sg.key, t: state.spotlight } : null;
    }
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.rangeCount && this.reading.contains(sel.getRangeAt(0).commonAncestorContainer)) { this.deferred = true; return; }
    this.render();
  }
  saveSeen() {
    try { localStorage.setItem(this.seenKey, JSON.stringify([...this.seen].slice(-5000))); } catch {}
  }
  markSeen(grp) {
    let changed = false;
    for (const t of grp.threads) for (const c of t.comments) if (!this.seen.has(c.id)) { this.seen.add(c.id); changed = true; }
    if (changed) { this.saveSeen(); this.render(); }
  }

  // Which threads and notes are on show, clustered where their words overlap.
  groups() {
    const s = this.state;
    if (!s) return [];
    const reveal = s.phase === "reveal";
    let threads = s.threads;
    if (reveal && this.viewMode === "mine") threads = threads.filter((t) => t.mine || t.comments.some((c) => c.mine));
    if (reveal && this.viewMode === "tutor") threads = threads.filter((t) => t.byTutor);
    const groups = [];
    for (const t of [...threads].sort((a, b) => a.p - b.p || a.start - b.start)) {
      const g = groups.find((x) => x.type === "threads" && x.threads.some((y) => overlaps(y, t)));
      if (g) { g.threads.push(t); g.start = Math.min(g.start, t.start); g.end = Math.max(g.end, t.end); }
      else groups.push({ key: "g" + t.id, type: "threads", p: t.p, start: t.start, end: t.end, threads: [t] });
    }
    const showNotes = this.role === "prep" || (reveal && (this.viewMode === "tutor" || this.viewMode === "both")) || (this.role === "tutor" && this.showNotes && !reveal);
    if (showNotes) for (const n of s.activity.tutorNotes) groups.push({ key: "n" + n.id, type: "note", p: n.p, start: n.start, end: n.end, note: n, threads: [], found: s.threads.some((t) => !t.byTutor && overlaps(t, n)) });
    return groups;
  }

  // ---------- drawing ----------
  render() {
    if (!this.state) return;
    const s = this.state;
    const groups = this.groups();
    const spotG = s.spotlight && groups.find((g) => g.threads.some((t) => t.id === s.spotlight));
    // 1. The text, with highlights.
    const marks = [];
    for (const g of groups) {
      const kind = g.type === "note" ? "note" : g.threads.every((t) => t.byTutor) ? "tutor" : "student";
      if (g.type === "threads") for (const t of g.threads) marks.push({ g: g.key, p: t.p, start: t.start, end: t.end, kind: t.byTutor ? "tutor" : "student" });
      else marks.push({ g: g.key, p: g.p, start: g.start, end: g.end, kind });
    }
    const pend = this.pending || (this.awaiting && { ...this.awaiting });
    if (pend) marks.push({ g: "pending", p: pend.p, start: pend.start, end: pend.end, kind: "pending" });
    const openKey = this.open?.g;
    const sig = JSON.stringify([s.current, s.activity.paragraphs,  marks, openKey, spotG?.key, this.big]);
    if (sig !== this.textSig) {
      this.textSig = sig;
      this.reading.innerHTML = s.activity.paragraphs.map((para, i) => `<p data-p="${i}" id="para-${i}">${this.segments(para, marks.filter((m) => m.p === i), openKey, spotG?.key)}</p>`).join("");
    }
    this.src.textContent = s.activity.source ? s.activity.source : "";
    this.src.hidden = !s.activity.source;
    // 2. Bubbles.
    this.items = [];
    const showBubble = (g) => this.role !== "projector" || (spotG && g.key === spotG.key) || (g.type === "note" && s.phase === "reveal");
    for (const g of groups) if (showBubble(g)) this.items.push({ key: g.key, g, html: this.bubble(g) });
    if (this.pending) this.items.push({ key: "pending", pending: true, html: this.composer() });
    this.saveFocus();
    this.layout();
    this.restoreFocus();
  }

  segments(text, marks, openKey, spotKey) {
    if (!marks.length) return esc(text);
    const cuts = new Set([0, text.length]);
    for (const m of marks) { cuts.add(m.start); cuts.add(m.end); }
    const pts = [...cuts].sort((a, b) => a - b);
    let out = "";
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const on = marks.filter((m) => m.start <= a && m.end >= b);
      const piece = esc(text.slice(a, b));
      if (!on.length) { out += piece; continue; }
      const kinds = new Set(on.map((m) => m.kind));
      let cls = "hl";
      if (kinds.has("pending")) cls += " pending";
      else if (kinds.has("note") && kinds.has("student")) cls += " both";
      else if (kinds.has("note")) cls += " note";
      else if (!kinds.has("student")) cls += " tutor";
      if (openKey && on.some((m) => m.g === openKey)) cls += " active";
      if (spotKey && on.some((m) => m.g === spotKey)) cls += " spot";
      const keys = [...new Set(on.map((m) => m.g))].join(" ");
      out += `<span class="${cls}" data-g="${keys}">${piece}</span>`;
    }
    return out;
  }

  typingLine(t) {
    const x = this.typing.get(t.id);
    return x && x.until > Date.now() ? `<span class="typing">${esc(x.name)} is typing…</span>` : "";
  }
  unseenCount(threads) {
    let n = 0;
    for (const t of threads) for (const c of t.comments) if (!this.seen.has(c.id)) n++;
    return this.role === "projector" ? 0 : n;
  }
  head(c, extra = "") {
    return `<div class="head">${avatar(c.name, c.num, c.tutor)}<b class="${c.tutor ? "tutorname" : ""}">${esc(c.tutor ? "Tutor" : c.name)}</b>${extra}</div>`;
  }

  bubble(g) {
    const s = this.state;
    const isOpen = this.open?.g === g.key;
    if (g.type === "note" && this.role === "prep") {
      const quote = s.activity.paragraphs[g.p].slice(g.start, g.end);
      if (!isOpen) return `<div class="bub tutor" data-key="${g.key}"><button class="opener" data-act="open" data-g="${g.key}" aria-label="Edit your note on ${esc(short(quote, 50))}"></button><div class="head">${avatar("", 0, true)}<b class="tutorname">Your note</b></div><p class="preview" style="-webkit-line-clamp:unset">${esc(g.note.text)}</p><span class="lock">${LOCK} Students see this at Reveal</span></div>`;
      const key = "note:" + g.note.id;
      const draft = esc(this.drafts.get(key) ?? g.note.text);
      return `<section class="bub open tutor" data-key="${g.key}" aria-label="Your note on ${esc(short(quote, 50))}"><div class="head"><span class="quote">Your note on “${esc(short(quote, 48))}”</span><button class="close" data-act="close" aria-label="Close">×</button></div><label class="sr" for="ed-${g.note.id}">Your note</label><textarea id="ed-${g.note.id}" data-draft="${key}" rows="4" maxlength="800">${draft}</textarea><div class="replybox"><div class="row"><button class="btn small" data-act="savenote" data-id="${g.note.id}">Save note</button><button class="btn small danger" data-act="delnote" data-id="${g.note.id}">Delete</button></div></div></section>`;
    }
    if (g.type === "note") {
      const pill = this.role === "tutor" && s.phase !== "reveal"
        ? `<span class="lock">${LOCK} Your prepared note. Students see it at Reveal.</span>`
        : `<span class="pill ${g.found ? "found" : "missed"}">${g.found ? "Class found this too" : "Nobody marked this"}</span>`;
      return `<div class="bub tutor" data-key="${g.key}"><div class="head">${avatar("", 0, true)}<b class="tutorname">Tutor’s note</b></div><p class="preview" style="-webkit-line-clamp:unset">${esc(g.note.text)}</p>${pill}</div>`;
    }
    const n = this.unseenCount(g.threads);
    const badge = n ? `<span class="badge">${n} new</span>` : "";
    if (g.threads.length === 1) {
      const t = g.threads[0];
      if (isOpen) return this.threadOpen(t, g, true);
      const first = t.comments[0];
      const replies = t.comments.length - 1;
      const foot = replies
        ? `<span class="count">${plural(replies, "reply", "replies")}</span>`
        : s.phase === "discuss" && !t.mine && !first.tutor && this.role === "student" ? `<span class="nudge">No replies yet. Be the first?</span>` : s.phase === "think" && this.role === "student" ? `<span class="lock">${LOCK} Only you can see this</span>` : `<span class="muted">No replies</span>`;
      return `<div class="bub${t.byTutor ? " tutor" : ""}${n ? " unseen" : ""}" data-key="${g.key}"><button class="opener" data-act="open" data-g="${g.key}" aria-label="Open thread on ${esc(short(t.quote, 50))}, ${plural(t.comments.length, "comment", "comments")}"></button>${this.head(first, badge)}<p class="preview">${esc(first.text)}</p><div class="foot">${foot}${this.typingLine(t)}</div></div>`;
    }
    // Several threads on overlapping words: one stack.
    const total = g.threads.reduce((a, t) => a + t.comments.length, 0);
    const newest = [...g.threads].sort((a, b) => b.createdAt - a.createdAt)[0];
    if (!isOpen) {
      return `<div class="bub${n ? " unseen" : ""}" data-key="${g.key}"><button class="opener" data-act="open" data-g="${g.key}" aria-label="Open ${g.threads.length} threads on these words"></button><div class="head"><b>${g.threads.length} threads on these words</b>${badge}</div><p class="preview"><b>${esc(newest.comments[0].name)}:</b> ${esc(newest.comments[0].text)}</p><div class="foot"><span class="count">${plural(total, "comment", "comments")}</span>${g.threads.map((t) => this.typingLine(t)).join("")}</div></div>`;
    }
    const quote = this.state.activity.paragraphs[g.p].slice(g.start, g.end);
    const list = g.threads.map((t) => {
      if (this.open.t === t.id) return this.threadOpen(t, g, false);
      const f = t.comments[0];
      const un = this.unseenCount([t]);
      return `<button class="subitem" data-act="thread" data-g="${g.key}" data-id="${t.id}"><span><b${f.tutor ? ' class="tutorname"' : ""}>${esc(f.tutor ? "Tutor" : f.name)}</b> ${esc(short(f.text, 90))}</span><span class="muted" style="font-size:12px">${plural(t.comments.length - 1, "reply", "replies")}${un ? ` · <b style="color:var(--orange)">${un} new</b>` : ""}</span></button>`;
    }).join("");
    return `<section class="bub open" data-key="${g.key}" aria-label="Threads on ${esc(short(quote, 50))}"><div class="head"><span class="quote">${g.threads.length} threads on “${esc(short(quote, 48))}”</span><button class="close" data-act="close" aria-label="Close">×</button></div><div class="sub">${list}</div></section>`;
  }

  threadOpen(t, g, standalone) {
    const s = this.state;
    const canReply = this.role === "tutor" || (this.role === "student" && (s.phase === "discuss" || (s.phase === "think" && t.mine)));
    const msgs = t.comments.map((c) => {
      const canDel = this.role === "tutor" || (c.mine && s.phase !== "reveal");
      return `<div class="msg${c.mine ? " mine" : ""}${c.tutor ? " tutor" : ""}">${avatar(c.name, c.num, c.tutor)}<div class="body"><span class="who">${esc(c.tutor ? "Tutor" : c.name)}${canDel ? ` <button class="del" data-act="del" data-id="${t.id}" data-c="${c.id}">Delete</button>` : ""}</span><span class="txt">${esc(c.text)}</span></div></div>`;
    }).join("");
    const draft = esc(this.drafts.get(t.id) || "");
    const box = canReply
      ? `<div class="replybox"><label class="sr" for="r-${t.id}">Reply</label><textarea id="r-${t.id}" data-draft="${t.id}" rows="2" maxlength="800" placeholder="${s.phase === "think" ? "Add to your note" : "Add to this conversation"}">${draft}</textarea><div class="row"><button class="btn small" data-act="reply" data-id="${t.id}">${s.phase === "think" ? "Add" : "Reply"}</button></div></div>`
      : "";
    const tools = this.role === "tutor"
      ? `<div class="tutorbar"><button class="btn small ${s.spotlight === t.id ? "on" : "quiet"}" data-act="spotlight" data-id="${t.id}" aria-pressed="${s.spotlight === t.id}">${s.spotlight === t.id ? "Spotlight on" : "Spotlight"}</button><button class="btn small danger" data-act="delthread" data-id="${t.id}">Delete thread</button></div>`
      : "";
    const lock = this.role === "student" && s.phase === "think" ? `<span class="lock">${LOCK} Only you can see this until Discuss</span>` : "";
    const head = standalone
      ? `<div class="head"><span class="quote">on “${esc(short(t.quote, 48))}”</span><button class="close" data-act="close" aria-label="Close thread">×</button></div>`
      : `<div class="head"><button class="link" data-act="thread" data-g="${g.key}" data-id="">← All threads here</button></div>`;
    const inner = `${head}<div class="msgs">${msgs}</div>${this.typingLine(t)}${lock}${box}${tools}`;
    return standalone ? `<section class="bub open${t.byTutor ? " tutor" : ""}" data-key="${g.key}" aria-label="Thread on ${esc(short(t.quote, 50))}">${inner}</section>` : `<div style="border:2px solid var(--ink);border-radius:12px;padding:10px;display:flex;flex-direction:column;gap:8px">${inner}</div>`;
  }

  composer() {
    const p = this.pending;
    const s = this.state;
    const draft = esc(this.drafts.get("pending") || "");
    const sugg = p.sugg.map((k) => this.groups().find((g) => g.key === k)).filter(Boolean);
    let top = "";
    if (sugg.length) {
      const n = sugg.reduce((a, g) => a + g.threads.length, 0);
      const items = sugg.flatMap((g) => g.threads.map((t) => ({ g, t }))).slice(0, 3).map(({ g, t }) => {
        const f = t.comments[0];
        return `<button class="subitem" data-act="join" data-g="${g.key}" data-id="${t.id}"><span><b>${esc(f.tutor ? "Tutor" : f.name)}</b> ${esc(short(f.text, 80))}</span><span class="muted" style="font-size:12px">${t.comments.length > 1 ? plural(t.comments.length - 1, "reply", "replies") + " · Join this thread" : "No replies yet · Reply to this"}</span></button>`;
      }).join("");
      top = `<div class="suggest"><b style="font-size:14px">${n === 1 ? "There is already a thread on these words" : `There are already ${n} threads on these words`}</b>${items}${p.showNew ? "" : `<button class="btn small ghost" data-act="newinstead">Start a new thread instead</button>`}</div>`;
    }
    const who = this.role === "prep" ? "Your note (students see it when you press Reveal)" : this.role === "tutor" ? "Your comment (shown in purple as Tutor)" : s.phase === "think" ? "Your note" : "Your comment";
    const form = p.showNew
      ? `<label class="field" for="c-new">${who}<textarea id="c-new" data-draft="pending" rows="3" maxlength="800" placeholder="${this.role === "prep" ? "What should students notice here?" : "What do you notice here?"}">${draft}</textarea></label>${this.role === "student" && s.phase === "think" ? `<span class="lock">${LOCK} Only you can see your notes until Discuss</span>` : ""}<div class="replybox"><div class="row"><button class="btn small" data-act="post">${this.role === "prep" ? "Add note" : s.phase === "think" && this.role === "student" ? "Save note" : "Post"}</button><button class="btn small ghost" data-act="cancel">Cancel</button></div></div>${this.role === "student" ? `<span class="muted" style="font-size:12px">Stuck for words? Try <b>Language help</b> at the top.</span>` : ""}`
      : `<button class="btn small ghost" data-act="cancel">Cancel</button>`;
    return `<section class="bub compose" data-key="pending" aria-label="New comment"><div class="head"><span class="quote">${p.showNew ? "New thread on" : "You selected"} “${esc(short(p.quote, 60))}”</span></div>${top}${p.showNew ? form : `<div class="replybox"><div class="row">${form}</div></div>`}</section>`;
  }

  saveFocus() {
    const a = document.activeElement;
    this.focusSave = a && a.matches?.("textarea[data-draft]") ? { key: a.dataset.draft, s: a.selectionStart, e: a.selectionEnd } : null;
  }
  restoreFocus() {
    const f = this.focusSave;
    if (!f) return;
    const ta = document.querySelector(`textarea[data-draft="${CSS.escape(f.key)}"]`);
    if (ta && document.activeElement !== ta) { ta.focus({ preventScroll: true }); try { ta.setSelectionRange(f.s, f.e); } catch {} }
  }

  // Place bubbles beside their words and draw the lines.
  layout() {
    if (!this.items) return;
    const stage = this.stage;
    const wide = stage.clientWidth >= 1100;
    if (!wide) return this.layoutNarrow();
    this.sheet.hidden = true;
    this.sheet.innerHTML = "";
    const inner = stage.clientWidth - 48;
    const bw = this.big ? Math.min(520, Math.max(380, inner * 0.36)) : inner >= 1300 ? 320 : 280;
    const gap = this.big ? 56 : 44;
    const twMax = this.big ? 980 : 720;
    const hasLeft = !this.big || this.state.phase === "reveal";
    const tw = Math.max(480, Math.min(twMax, inner - (hasLeft ? 2 : 1) * (bw + gap)));
    const totalW = tw + (hasLeft ? 2 : 1) * (bw + gap);
    const x0 = 24 + Math.max(0, (inner - totalW) / 2);
    const tl = hasLeft ? x0 + bw + gap : x0;
    this.textcol.style.width = tw + "px";
    this.textcol.style.marginLeft = tl - 24 + "px";
    this.left.style.cssText = `left:${tl - gap - bw}px;width:${bw}px;top:0`;
    this.right.style.cssText = `left:${tl + tw + gap}px;width:${bw}px;top:0`;
    const sr = stage.getBoundingClientRect();
    const tr = this.textcol.getBoundingClientRect();
    const textL = tr.left - sr.left, textR = tr.right - sr.left;
    // Anchor of each item: the first or last highlighted piece of its words.
    const anchors = [];
    for (const it of this.items) {
      const spans = [...this.reading.querySelectorAll(".hl")].filter((sp) => sp.dataset.g.split(" ").includes(it.key));
      if (!spans.length) continue;
      const firstR = spans[0].getClientRects()[0] || spans[0].getBoundingClientRect();
      const lastRects = spans[spans.length - 1].getClientRects();
      const lastR = lastRects[lastRects.length - 1] || spans[spans.length - 1].getBoundingClientRect();
      const lDist = firstR.left - tr.left, rDist = tr.right - lastR.right;
      let side = lDist <= rDist ? "left" : "right";
      if (this.state.phase === "reveal" && this.viewMode === "both") side = it.g?.type === "note" ? "left" : "right";
      if (this.big && !hasLeft) side = "right";
      if (!hasLeft && side === "left") side = "right";
      const a = side === "left"
        ? { x: firstR.left - sr.left, y: firstR.bottom - sr.top }
        : { x: lastR.right - sr.left, y: lastR.bottom - sr.top };
      anchors.push({ it, side, ...a });
    }
    // Build the bubbles in their margins.
    for (const side of ["left", "right"]) {
      const col = side === "left" ? this.left : this.right;
      const list = anchors.filter((a) => a.side === side).sort((a, b) => a.y - b.y);
      col.innerHTML = list.map((a) => a.it.html).join("");
      let prev = -Infinity;
      for (const a of list) {
        const el = col.querySelector(`[data-key="${CSS.escape(a.it.key)}"]`);
        if (!el) continue;
        a.el = el;
        const h = el.offsetHeight;
        let top = Math.max(a.y - 34, prev + 12, 8);
        a.top = top;
        a.h = h;
        prev = top + h;
      }
      // If an open bubble pushes past the next ones a lot, pull it up instead.
      const open = list.find((a) => a.it.key === this.open?.g || a.it.pending);
      if (open && list.length) {
        const idx = list.indexOf(open);
        const lastAbove = idx > 0 ? list[idx - 1].top + list[idx - 1].h + 12 : 8;
        const want = Math.max(lastAbove, open.y - open.h / 2);
        if (want < open.top) {
          open.top = want;
          let p = open.top + open.h;
          for (const a of list.slice(idx + 1)) { a.top = Math.max(a.y - 34, p + 12); p = a.top + a.h; }
        }
      }
      for (const a of list) if (a.el) a.el.style.top = a.top + "px";
    }
    // Lines.
    const H = Math.max(this.textcol.offsetTop + this.textcol.offsetHeight, ...anchors.map((a) => (a.top || 0) + (a.h || 0))) + 40;
    stage.style.minHeight = H + "px";
    this.svg.setAttribute("width", stage.clientWidth);
    this.svg.setAttribute("height", H);
    this.svg.style.width = stage.clientWidth + "px";
    this.svg.style.height = H + "px";
    const cs = getComputedStyle(this.stage);
    const v = (n, d) => cs.getPropertyValue(n).trim() || d;
    const lc = { open: v("--line-open", "#1C1C1E"), tutor: v("--line-tutor", "#1F4FB8"), unseen: v("--line-unseen", "#C2410C"), quiet: v("--line-quiet", "#9C968A") };
    let paths = "";
    for (const a of anchors) {
      if (!a.el) continue;
      const g = a.it.g;
      const isOpen = a.it.pending || this.open?.g === a.it.key;
      const tutorish = g && (g.type === "note" || g.threads.every((t) => t.byTutor));
      const unseen = g && g.type === "threads" && this.unseenCount(g.threads) > 0;
      const col = isOpen ? lc.open : tutorish ? lc.tutor : unseen ? lc.unseen : lc.quiet;
      const w = isOpen ? 2.2 : 1.5;
      const dash = a.it.pending || tutorish ? ' stroke-dasharray="5 4"' : "";
      const by = a.top + 22;
      const edge = a.side === "left" ? textL : textR;
      const bx = a.side === "left" ? parseFloat(this.left.style.left) + bw : parseFloat(this.right.style.left);
      const dx = (bx - edge) / 2;
      paths += `<path d="M${a.x.toFixed(1)} ${a.y.toFixed(1)} H${edge.toFixed(1)} C${(edge + dx).toFixed(1)} ${a.y.toFixed(1)},${(bx - dx).toFixed(1)} ${by},${bx.toFixed(1)} ${by}" fill="none" stroke="${col}" stroke-width="${w}"${dash}/><circle cx="${bx.toFixed(1)}" cy="${by}" r="3.5" fill="${col}"/>`;
    }
    this.svg.innerHTML = paths;
  }

  layoutNarrow() {
    this.left.innerHTML = "";
    this.right.innerHTML = "";
    this.svg.innerHTML = "";
    this.textcol.style.width = "";
    this.textcol.style.marginLeft = "";
    this.stage.style.minHeight = "";
    const it = this.items.find((x) => x.pending) || this.items.find((x) => x.key === this.open?.g);
    if (!it || this.role === "projector") { this.sheet.hidden = true; this.sheet.innerHTML = ""; return; }
    this.sheet.innerHTML = `<div class="grab" aria-hidden="true"></div>${it.html}`;
    if (!this.sheet.querySelector('[data-act="close"],[data-act="cancel"]')) this.sheet.insertAdjacentHTML("beforeend", `<button class="btn small ghost" data-act="close" style="margin-top:8px">Close</button>`);
    this.sheet.hidden = false;
  }
}
