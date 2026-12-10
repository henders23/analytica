import { Reader, esc, selectionOffsets } from "./reader.js";
import { connect, toaster, fmtTime, download } from "./common.js";
import { SAMPLE } from "./sample.js";

const $ = (id) => document.getElementById(id);
const toast = toaster();
const TOKEN_KEY = "analytica-tutor-token";
const LIB_KEY = "analytica-library";
const SESS_KEY = "analytica-sessions";
let token = localStorage.getItem(TOKEN_KEY);
let net = null, reader = null, state = null, offset = 0, liveCode = null, editing = null, pendingNote = null, followOn = false;

const views = ["login", "home", "edit", "live"];
function show(v) { for (const x of views) $("v-" + x).hidden = x !== v; window.scrollTo(0, 0); }

// ---------- storage ----------
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
function library() {
  const lib = load(LIB_KEY, null);
  if (lib) return lib;
  save(LIB_KEY, [SAMPLE]);
  return [SAMPLE];
}
function sessions() {
  const all = load(SESS_KEY, {});
  const now = Date.now();
  for (const [c, s] of Object.entries(all)) if (now - s.savedAt > 3 * 24 * 3600 * 1000) delete all[c];
  return all;
}

// ---------- login ----------
$("loginform").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("loginerr").textContent = "";
  try {
    const r = await fetch("/api/tutor/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: $("pw").value }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || "Could not log in.");
    token = j.token;
    localStorage.setItem(TOKEN_KEY, token);
    start();
  } catch (err) { $("loginerr").textContent = err.message; }
});
$("logout").addEventListener("click", () => { localStorage.removeItem(TOKEN_KEY); token = null; net?.close(); net = null; show("login"); });

function start() {
  if (!token) return show("login");
  net = connect(onMessage, (api) => {
    api.send({ t: "tutor-hello", token });
    if (liveCode) api.send({ t: "tutor-open", code: liveCode });
  });
  const code = new URLSearchParams(location.search).get("session");
  if (code) { liveCode = code.toUpperCase(); openLive(); } else home();
}

function onMessage(m) {
  if (m.t === "auth" && !m.ok) { localStorage.removeItem(TOKEN_KEY); token = null; net.close(); net = null; show("login"); $("loginerr").textContent = "Please log in again."; }
  else if (m.t === "created") { liveCode = m.code; history.replaceState(null, "", "/tutor?session=" + m.code); openLive(); }
  else if (m.t === "missing") {
    const backup = sessions()[m.code];
    if (backup) { net.send({ t: "restore", snapshot: backup.snapshot }); toast("The server restarted. Your session was restored from the backup in this browser."); }
    else { toast("That session has ended."); liveCode = null; history.replaceState(null, "", "/tutor"); home(); }
  }
  else if (m.t === "snapshot") {
    const all = sessions();
    all[m.snapshot.code] = { title: m.snapshot.activity.title, savedAt: Date.now(), snapshot: m.snapshot };
    try { save(SESS_KEY, all); } catch {}
  }
  else if (m.t === "state") { state = m.state; offset = state.now - Date.now(); if (!$("v-live").hidden) paintLive(); }
  else if (m.t === "posted") reader?.posted(m.threadId);
  else if (m.t === "typing") reader?.onTyping(m.threadId, m.name);
  else if (m.t === "gone") { toast("Session ended."); }
  else if (m.t === "error") { toast(m.message); if (m.ref === "pending" && reader) reader.awaiting = null; }
}

// ---------- library ----------
function home() {
  show("home");
  liveCode = null;
  const lib = library();
  $("lib").innerHTML = lib.map((a, i) => `<article class="card"><span class="muted" style="font-size:13px">${esc(a.subject || "")}${a.sample ? " · sample" : ""}</span><h3>${esc(a.title)}</h3><p class="muted" style="margin:0;font-size:14px">${esc(a.focus || "No focus question yet.")}</p><p class="muted" style="margin:0;font-size:13px">${(a.text || "").split(/\s+/).filter(Boolean).length} words · ${a.tutorNotes?.length || 0} tutor notes</p><div class="row"><button class="btn small" data-start="${i}">Start a session</button><button class="btn ghost small" data-edit="${i}">Edit</button><button class="btn quiet small" data-dl="${i}">Download</button><button class="btn danger small" data-del="${i}">Delete</button></div></article>`).join("") || `<p class="muted">No texts yet.</p>`;
  const run = Object.entries(sessions());
  $("running").hidden = !run.length;
  $("runlist").innerHTML = run.map(([c, s]) => `<article class="card"><span class="code" style="font-size:20px">${esc(c)}</span><h3>${esc(s.title)}</h3><p class="muted" style="margin:0;font-size:13px">Last saved ${new Date(s.savedAt).toLocaleString()}</p><div class="row"><button class="btn small" data-resume="${esc(c)}">Open</button><button class="btn quiet small" data-forget="${esc(c)}">Remove</button></div></article>`).join("");
}
$("v-home").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const lib = library();
  if (b.dataset.start !== undefined) {
    const a = lib[+b.dataset.start];
    net.send({ t: "create", activity: { title: a.title, subject: a.subject, source: a.source, focus: a.focus, text: a.text, tutorNotes: a.tutorNotes, glossary: a.glossary } });
  } else if (b.dataset.edit !== undefined) edit(+b.dataset.edit);
  else if (b.dataset.dl !== undefined) { const a = lib[+b.dataset.dl]; download(`${a.title.replace(/[^\w]+/g, "-").slice(0, 40)}.analytica.json`, JSON.stringify(a, null, 2), "application/json"); }
  else if (b.dataset.del !== undefined) { if (confirm("Delete this text from this browser?")) { lib.splice(+b.dataset.del, 1); save(LIB_KEY, lib); home(); } }
  else if (b.dataset.resume) { liveCode = b.dataset.resume; history.replaceState(null, "", "/tutor?session=" + liveCode); openLive(); }
  else if (b.dataset.forget) { const all = sessions(); delete all[b.dataset.forget]; save(SESS_KEY, all); home(); }
});
$("newtext").addEventListener("click", () => edit(-1));
$("import").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const a = JSON.parse(await f.text());
    if (!a.text || !a.title) throw new Error();
    const lib = library();
    lib.unshift({ ...a, id: "t" + Date.now(), sample: false });
    save(LIB_KEY, lib);
    home();
    toast("Text imported.");
  } catch { toast("That file is not an Analytica text."); }
  e.target.value = "";
});

// ---------- editor ----------
const paras = (text) => text.replace(/\r/g, "").split(/\n\s*\n/).map((p) => p.replace(/\s*\n\s*/g, " ").replace(/[ \t]+/g, " ").trim()).filter(Boolean);
function edit(i) {
  const lib = library();
  editing = i >= 0 ? structuredClone(lib[i]) : { id: "t" + Date.now(), title: "", subject: "Law", source: "", focus: "", text: "", tutorNotes: [], glossary: [] };
  editing.index = i;
  $("e-title").value = editing.title;
  $("e-subject").value = editing.subject || "Other";
  $("e-focus").value = editing.focus || "";
  $("e-source").value = editing.source || "";
  $("e-text").value = editing.text || "";
  $("e-err").textContent = "";
  paintPrep();
  paintGloss();
  show("edit");
}
function paintPrep() {
  const ps = paras($("e-text").value);
  // Drop notes whose words no longer match after an edit to the text.
  editing.tutorNotes = (editing.tutorNotes || []).filter((n) => ps[n.p] && ps[n.p].slice(n.start, n.end) === (n.quote ?? ps[n.p].slice(n.start, n.end)));
  for (const n of editing.tutorNotes) n.quote = ps[n.p].slice(n.start, n.end);
  $("e-prep").innerHTML = ps.length ? ps.map((p, i) => {
    const ns = editing.tutorNotes.filter((n) => n.p === i).sort((a, b) => a.start - b.start);
    let out = "", at = 0;
    for (const n of ns) { if (n.start < at) continue; out += esc(p.slice(at, n.start)) + `<span class="hl note">${esc(p.slice(n.start, n.end))}</span>`; at = n.end; }
    return `<p data-p="${i}">${out + esc(p.slice(at))}</p>`;
  }).join("") : `<p class="muted" style="font-family:var(--sans);font-size:15px">Paste your text above, then select words here to add notes.</p>`;
  $("e-notes").innerHTML = editing.tutorNotes.map((n, i) => `<div class="noteitem"><div style="flex:1"><q>${esc(n.quote)}</q><div>${esc(n.text)}</div></div><button class="btn danger small" data-delnote="${i}">Remove</button></div>`).join("");
}
$("e-text").addEventListener("input", () => { clearTimeout(paintPrep.t); paintPrep.t = setTimeout(paintPrep, 300); });
$("e-prep").addEventListener("mouseup", () => setTimeout(pickNote, 0));
$("e-prep").addEventListener("touchend", () => setTimeout(pickNote, 300));
function pickNote() {
  const sel = selectionOffsets($("e-prep"));
  if (!sel) return;
  pendingNote = sel;
  $("e-quote").textContent = sel.quote;
  $("e-noteform").hidden = false;
  $("e-note").focus();
}
$("e-addnote").addEventListener("click", () => {
  const text = $("e-note").value.trim();
  if (!pendingNote || !text) return;
  editing.tutorNotes.push({ id: "n" + Date.now(), p: pendingNote.p, start: pendingNote.start, end: pendingNote.end, quote: pendingNote.quote, text });
  $("e-note").value = "";
  $("e-noteform").hidden = true;
  pendingNote = null;
  paintPrep();
});
$("e-cancelnote").addEventListener("click", () => { $("e-noteform").hidden = true; pendingNote = null; });
$("e-notes").addEventListener("click", (e) => { const b = e.target.closest("[data-delnote]"); if (b) { editing.tutorNotes.splice(+b.dataset.delnote, 1); paintPrep(); } });
function paintGloss() {
  $("e-gloss").innerHTML = editing.glossary.map((g, i) => `<div class="glossrow"><label class="field">Word<input data-g="${i}" data-k="term" value="${esc(g.term)}" maxlength="60"></label><label class="field">Meaning<input data-g="${i}" data-k="def" value="${esc(g.def)}" maxlength="300"></label><button class="btn danger small" data-delg="${i}">Remove</button></div>`).join("");
}
$("e-gloss").addEventListener("input", (e) => { const x = e.target.closest("[data-g]"); if (x) editing.glossary[+x.dataset.g][x.dataset.k] = x.value; });
$("e-gloss").addEventListener("click", (e) => { const b = e.target.closest("[data-delg]"); if (b) { editing.glossary.splice(+b.dataset.delg, 1); paintGloss(); } });
$("e-addgloss").addEventListener("click", () => { editing.glossary.push({ term: "", def: "" }); paintGloss(); $("e-gloss").querySelector(`[data-g="${editing.glossary.length - 1}"]`)?.focus(); });
$("cancelEdit").addEventListener("click", home);
$("saveEdit").addEventListener("click", () => {
  const a = { ...editing, title: $("e-title").value.trim(), subject: $("e-subject").value, focus: $("e-focus").value.trim(), source: $("e-source").value.trim(), text: $("e-text").value.trim(), sample: false };
  if (!a.title) return ($("e-err").textContent = "Give the text a title.");
  if (!paras(a.text).length) return ($("e-err").textContent = "Paste the text students will read.");
  a.glossary = a.glossary.filter((g) => g.term.trim() && g.def.trim());
  const lib = library();
  const i = a.index;
  delete a.index;
  if (i >= 0) lib[i] = a; else lib.unshift(a);
  save(LIB_KEY, lib);
  home();
  toast("Saved.");
});

// ---------- live session ----------
function openLive() {
  show("live");
  $("l-stage").innerHTML = "";
  reader = new Reader($("l-stage"), { role: "tutor", send: (x) => net.send(x), toast });
  net.send({ t: "tutor-open", code: liveCode });
}
function paintLive() {
  const s = state;
  document.title = `Analytica · ${s.code} · ${s.activity.title}`;
  $("l-title").textContent = s.activity.title;
  $("l-host").textContent = location.host + "/join";
  $("l-code").textContent = s.code;
  $("l-proj").href = "/projector?code=" + s.code;
  for (const b of $("l-phase").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.phase === s.phase));
  $("l-names").setAttribute("aria-pressed", String(s.namesHidden));
  $("l-names").textContent = s.namesHidden ? "Names: hidden" : "Names: shown";
  $("l-names").classList.toggle("on", s.namesHidden);
  $("l-focus").hidden = !s.activity.focus;
  $("l-focustext").textContent = s.activity.focus;
  const zero = s.students.filter((p) => p.threads + p.replies === 0);
  const unanswered = s.threads.filter((t) => t.comments.length === 1 && !t.byTutor);
  $("l-counts").innerHTML = `<b>${s.joined}</b> joined · <b>${s.present}</b> here now · <b>${s.withNote}</b> have posted · <b>${s.threads.length}</b> threads`;
  $("l-who").textContent = `Who hasn’t posted (${zero.length})`;
  $("l-unans").textContent = `Next unanswered thread (${unanswered.length})`;
  $("l-unans").disabled = !unanswered.length;
  $("l-people").innerHTML = s.students.length
    ? [...s.students].sort((a, b) => a.threads + a.replies - (b.threads + b.replies)).map((p) => `<span class="person${p.threads + p.replies ? "" : " zero"}${p.connected ? "" : " off"}">${esc(p.name)} · ${p.threads} new, ${p.replies} replies${p.connected ? "" : " · away"}</span>`).join("")
    : `<span class="muted" style="font-size:14px">Nobody has joined yet.</span>`;
  tick();
  reader.setState(s);
}
function tick() {
  if (!state) return;
  const el = $("l-timer");
  if (!state.timerEnd) { el.textContent = ""; return; }
  const left = state.timerEnd - (Date.now() + offset);
  el.textContent = left > 0 ? fmtTime(left) : "Time’s up";
  el.classList.toggle("low", left < 60000);
}
setInterval(tick, 1000);

$("l-phase").addEventListener("click", (e) => {
  const b = e.target.closest("[data-phase]");
  if (!b || b.dataset.phase === state?.phase) return;
  if (b.dataset.phase === "reveal" && !confirm("Reveal your annotated version and end the discussion? Comments become read-only for students.")) return;
  net.send({ t: "phase", phase: b.dataset.phase });
});
$("l-start").addEventListener("click", () => net.send({ t: "timer", minutes: +$("l-mins").value }));
$("l-add").addEventListener("click", () => net.send({ t: "addtime", minutes: 2 }));
$("l-names").addEventListener("click", () => net.send({ t: "names", hidden: !state.namesHidden }));
$("l-notes").addEventListener("click", () => {
  reader.showNotes = !reader.showNotes;
  $("l-notes").textContent = reader.showNotes ? "My notes: shown to me" : "My notes: hidden";
  $("l-notes").setAttribute("aria-pressed", String(reader.showNotes));
  $("l-notes").classList.toggle("on", reader.showNotes);
  reader.open = null;
  reader.render();
});
$("l-follow").addEventListener("click", () => {
  followOn = !followOn;
  $("l-follow").textContent = followOn ? "Follow me: on" : "Follow me: off";
  $("l-follow").setAttribute("aria-pressed", String(followOn));
  $("l-follow").classList.toggle("on", followOn);
  if (followOn) sendFollow(true); else net.send({ t: "follow", p: null });
});
let lastP = -1, ft;
function sendFollow(force) {
  const header = document.querySelector("#v-live .top").getBoundingClientRect().bottom;
  const ps = [...document.querySelectorAll("#l-stage p[data-p]")];
  const cur = ps.find((p) => p.getBoundingClientRect().bottom > header + 40) || ps[0];
  if (!cur) return;
  const p = +cur.dataset.p;
  if (p !== lastP || force) { lastP = p; net.send({ t: "follow", p }); }
}
window.addEventListener("scroll", () => { if (!followOn) return; clearTimeout(ft); ft = setTimeout(() => sendFollow(false), 500); }, { passive: true });
$("l-who").addEventListener("click", () => {
  const p = $("l-people");
  p.hidden = !p.hidden;
  $("l-who").setAttribute("aria-expanded", String(!p.hidden));
});
let unIdx = 0;
$("l-unans").addEventListener("click", () => {
  const list = state.threads.filter((t) => t.comments.length === 1 && !t.byTutor);
  if (!list.length) return;
  const t = list[unIdx++ % list.length];
  const g = reader.groups().find((x) => x.threads.some((y) => y.id === t.id));
  if (!g) return;
  reader.openGroup(g.key, t.id);
  document.querySelector(`#l-stage .hl[data-g~="${g.key}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
});
$("l-export").addEventListener("click", () => {
  const s = state;
  let md = `# ${s.activity.title}\n\n`;
  if (s.activity.source) md += `Source: ${s.activity.source}\n\n`;
  if (s.activity.focus) md += `**Focus question:** ${s.activity.focus}\n\n`;
  md += `Session ${s.code}, ${new Date().toLocaleString()}. ${s.joined} students, ${s.threads.length} threads.\n\n`;
  s.activity.paragraphs.forEach((p, i) => {
    md += `---\n\n## Paragraph ${i + 1}\n\n> ${p}\n\n`;
    for (const t of s.threads.filter((x) => x.p === i).sort((a, b) => a.start - b.start)) {
      md += `### “${t.quote}”\n\n`;
      for (const c of t.comments) md += `- **${c.tutor ? "Tutor" : c.name}:** ${c.text.replace(/\n/g, " ")}\n`;
      md += "\n";
    }
    for (const n of s.activity.tutorNotes.filter((x) => x.p === i)) md += `**Tutor note on “${s.activity.paragraphs[i].slice(n.start, n.end)}”:** ${n.text}\n\n`;
  });
  download(`analytica-${s.code}.md`, md);
});
$("l-end").addEventListener("click", () => {
  if (!confirm("End this session for everyone? Download the comments first if you want to keep them.")) return;
  net.send({ t: "end" });
  const all = sessions(); delete all[liveCode]; save(SESS_KEY, all);
  liveCode = null;
  history.replaceState(null, "", "/tutor");
  home();
});
$("tohome").addEventListener("click", (e) => { e.preventDefault(); history.replaceState(null, "", "/tutor"); home(); });

start();
