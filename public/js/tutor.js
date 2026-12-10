import { Reader, esc } from "./reader.js";
import { connect, toaster, fmtTime, download } from "./common.js";
import { SAMPLE } from "./sample.js";

const $ = (id) => document.getElementById(id);
const toast = toaster();
const TOKEN_KEY = "analytica-tutor-token";
const CLASS_KEY = "analytica-classes";
const OLD_LIB_KEY = "analytica-library";
const SESS_KEY = "analytica-sessions";
let token = localStorage.getItem(TOKEN_KEY);
let net = null, reader = null, state = null, offset = 0, liveCode = null, followOn = false;
let cls = null, txt = null, prep = null; // the class and text being prepared

const views = ["login", "home", "class", "prep", "live"];
function show(v) { for (const x of views) $("v-" + x).hidden = x !== v; window.scrollTo(0, 0); if (v !== "prep" && prep) prep.sheet.hidden = true; }

// ---------- storage ----------
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function classes() {
  let all = load(CLASS_KEY, null);
  if (all) return all;
  const old = load(OLD_LIB_KEY, null); // texts saved before classes existed
  all = old && old.length
    ? [{ id: uid("c"), name: "My texts", texts: old }]
    : [{ id: uid("c"), name: "Law foundation (sample)", texts: [structuredClone(SAMPLE)] }];
  save(CLASS_KEY, all);
  return all;
}
function saveClasses(all) {
  try { save(CLASS_KEY, all); return true; } catch { toast("This browser is out of storage space. Download some texts and delete them."); return false; }
}
function sessions() {
  const all = load(SESS_KEY, {});
  const now = Date.now();
  for (const [c, s] of Object.entries(all)) if (now - s.savedAt > 3 * 24 * 3600 * 1000) delete all[c];
  return all;
}
const paras = (text) => String(text || "").replace(/\r/g, "").split(/\n\s*\n/).map((p) => p.replace(/\s*\n\s*/g, " ").replace(/[ \t]+/g, " ").trim()).filter(Boolean);
const words = (text) => String(text || "").split(/\s+/).filter(Boolean).length;
const forSession = (a) => ({ title: a.title, subject: a.subject, source: a.source, focus: a.focus, text: a.text, tutorNotes: a.tutorNotes, glossary: a.glossary });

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
    all[m.snapshot.code] = { title: m.snapshot.className || m.snapshot.slots?.[0]?.activity.title || "Session", savedAt: Date.now(), snapshot: m.snapshot };
    try { save(SESS_KEY, all); } catch {}
  }
  else if (m.t === "state") { state = m.state; offset = state.now - Date.now(); if (!$("v-live").hidden) paintLive(); }
  else if (m.t === "posted") reader?.posted(m.threadId);
  else if (m.t === "typing") reader?.onTyping(m.threadId, m.name);
  else if (m.t === "gone") { toast("Session ended."); }
  else if (m.t === "error") { toast(m.message); if (m.ref === "pending" && reader) reader.awaiting = null; }
}

// ---------- your classes ----------
function home() {
  show("home");
  liveCode = null;
  document.title = "Analytica · Tutor area";
  const all = classes();
  $("classes").innerHTML = all.map((c) => `<article class="card"><h3>${esc(c.name || "Untitled class")}</h3><p class="muted" style="margin:0;font-size:14px">${c.texts.length ? c.texts.map((t, i) => `${i + 1}. ${esc(t.title || "Untitled text")}`).join("<br>") : "No texts yet."}</p><div class="row"><button class="btn small" data-open="${c.id}">Open</button>${c.texts.length ? `<button class="btn ghost small" data-start="${c.id}">Start a live session</button>` : ""}<button class="btn danger small" data-delclass="${c.id}">Delete</button></div></article>`).join("") || `<p class="muted">No classes yet.</p>`;
  const run = Object.entries(sessions());
  $("running").hidden = !run.length;
  $("runlist").innerHTML = run.map(([c, s]) => `<article class="card"><span class="code" style="font-size:20px">${esc(c)}</span><h3>${esc(s.title)}</h3><p class="muted" style="margin:0;font-size:13px">Last saved ${new Date(s.savedAt).toLocaleString()}</p><div class="row"><button class="btn small" data-resume="${esc(c)}">Open</button><button class="btn quiet small" data-forget="${esc(c)}">Remove</button></div></article>`).join("");
}
function startSession(c) {
  if (!c.texts.length) return toast("Add a text to this class first.");
  const bad = c.texts.findIndex((t) => !paras(t.text).length);
  if (bad >= 0) return toast(`Text ${bad + 1} has no words yet. Add the text or delete it.`);
  net.send({ t: "create", className: c.name, activities: c.texts.map(forSession) });
}
$("v-home").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const all = classes();
  const c = all.find((x) => x.id === (b.dataset.open || b.dataset.start || b.dataset.delclass));
  if (b.dataset.open) openClass(c.id);
  else if (b.dataset.start) startSession(c);
  else if (b.dataset.delclass) { if (confirm(`Delete “${c.name}” and its ${c.texts.length} texts from this browser?`)) { saveClasses(all.filter((x) => x !== c)); home(); } }
  else if (b.dataset.resume) { liveCode = b.dataset.resume; history.replaceState(null, "", "/tutor?session=" + liveCode); openLive(); }
  else if (b.dataset.forget) { const s = sessions(); delete s[b.dataset.forget]; save(SESS_KEY, s); home(); }
});
$("newclass").addEventListener("click", () => {
  const all = classes();
  const c = { id: uid("c"), name: "", texts: [] };
  all.unshift(c);
  saveClasses(all);
  openClass(c.id);
  $("c-name").focus();
});

// ---------- one class ----------
const findClass = (id) => classes().find((c) => c.id === id);
function updateClass(fn) {
  const all = classes();
  const c = all.find((x) => x.id === cls);
  if (!c) return null;
  fn(c);
  saveClasses(all);
  return c;
}
function openClass(id) {
  cls = id;
  const c = findClass(id);
  if (!c) return home();
  show("class");
  document.title = `Analytica · ${c.name || "Class"}`;
  $("c-name").value = c.name || "";
  paintClass(c);
}
function paintClass(c) {
  $("c-start").disabled = !c.texts.length;
  $("c-texts").innerHTML = c.texts.map((t, i) => `<li><span class="n" aria-hidden="true">${i + 1}</span><div style="flex:1;min-width:0"><h3>${esc(t.title || "Untitled text")}</h3><p class="muted" style="margin:0;font-size:14px">${esc(t.focus || "No focus question yet.")}</p><p class="muted" style="margin:4px 0 0;font-size:13px">${esc(t.subject || "")}${t.subject ? " · " : ""}${words(t.text)} words · ${t.tutorNotes?.length || 0} notes · ${t.glossary?.length || 0} glossary words</p><div class="acts"><button class="btn small" data-prep="${i}">Annotate</button><button class="btn quiet small" data-up="${i}" ${i ? "" : "disabled"} aria-label="Move up">↑</button><button class="btn quiet small" data-down="${i}" ${i < c.texts.length - 1 ? "" : "disabled"} aria-label="Move down">↓</button><button class="btn quiet small" data-dl="${i}">Download</button><button class="btn danger small" data-del="${i}">Delete</button></div></div></li>`).join("") || `<li class="muted">No texts yet. Press <b>Add a text</b>.</li>`;
}
$("c-back").addEventListener("click", home);
$("c-name").addEventListener("input", () => updateClass((c) => { c.name = $("c-name").value.trim(); }));
$("c-start").addEventListener("click", () => startSession(findClass(cls)));
$("c-add").addEventListener("click", () => {
  const t = { id: uid("t"), title: "", subject: "Law", source: "", focus: "", text: "", tutorNotes: [], glossary: [] };
  const c = updateClass((c) => c.texts.push(t));
  openPrep(c.texts.length - 1, true);
});
$("c-texts").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset;
  if (d.prep !== undefined) return openPrep(+d.prep);
  const c = updateClass((c) => {
    const i = +(d.up ?? d.down ?? d.del ?? d.dl);
    if (d.up !== undefined) [c.texts[i - 1], c.texts[i]] = [c.texts[i], c.texts[i - 1]];
    else if (d.down !== undefined) [c.texts[i + 1], c.texts[i]] = [c.texts[i], c.texts[i + 1]];
    else if (d.del !== undefined) { if (confirm(`Delete “${c.texts[i].title || "this text"}”?`)) c.texts.splice(i, 1); }
    else if (d.dl !== undefined) { const t = c.texts[i]; download(`${(t.title || "text").replace(/[^\w]+/g, "-").slice(0, 40)}.analytica.json`, JSON.stringify(t, null, 2), "application/json"); }
  });
  paintClass(c);
});
$("import").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const a = JSON.parse(await f.text());
    if (!a.text || !a.title) throw new Error();
    paintClass(updateClass((c) => c.texts.push({ ...a, id: uid("t"), sample: false })));
    toast("Text imported.");
  } catch { toast("That file is not an Analytica text."); }
  e.target.value = "";
});

// ---------- prepare a text: the student layout, with your notes in the margins ----------
const curText = () => findClass(cls)?.texts.find((t) => t.id === txt);
function updateText(fn) {
  let out = null;
  updateClass((c) => { const t = c.texts.find((x) => x.id === txt); if (t) { fn(t); out = t; } });
  if (out) { $("p-saved").textContent = "Saved in this browser"; }
  return out;
}
function openPrep(i, openDialog) {
  const t = findClass(cls).texts[i];
  txt = t.id;
  show("prep");
  if (!prep) {
    prep = new Reader($("p-stage"), {
      role: "prep",
      toast,
      onNote: (op) => {
        updateText((t) => {
          t.tutorNotes ||= [];
          if (op.add) { const ps = paras(t.text); t.tutorNotes.push({ ...op.add, quote: ps[op.add.p].slice(op.add.start, op.add.end) }); }
          if (op.edit) { const n = t.tutorNotes.find((x) => x.id === op.edit.id); if (n) n.text = op.edit.text; }
          if (op.del) t.tutorNotes = t.tutorNotes.filter((x) => x.id !== op.del);
        });
        paintPrep();
        toast(op.add ? "Note added." : op.del ? "Note deleted." : "Note saved.");
      },
    });
  }
  prep.open = null;
  prep.pending = null;
  prep.drafts.clear();
  paintPrep();
  if (openDialog || !paras(t.text).length) openTextDialog();
}
function paintPrep() {
  const t = curText();
  if (!t) return;
  const c = findClass(cls);
  document.title = `Analytica · Prepare · ${t.title || "New text"}`;
  $("p-classname").textContent = c.name || "Class";
  $("p-title").textContent = t.title || "New text";
  $("p-focustext").textContent = t.focus || "No focus question yet. Add one with Upload or edit text.";
  $("p-focus").classList.toggle("empty", !t.focus);
  $("p-gloss").textContent = `Glossary (${t.glossary?.length || 0})`;
  const ps = paras(t.text);
  $("p-empty").hidden = !!ps.length;
  $("p-stage").hidden = !ps.length;
  if (!ps.length) { prep.sheet.hidden = true; return; }
  prep.setState({ code: "prep", current: txt, phase: "prep", threads: [], activity: { title: t.title, source: t.source, focus: t.focus, paragraphs: ps, glossary: t.glossary || [], tutorNotes: t.tutorNotes || [] } });
}
$("p-back").addEventListener("click", () => openClass(cls));

// Upload or edit the text, in a dialog so it stays apart from the annotating.
function openTextDialog() {
  const t = curText();
  $("e-title").value = t.title || "";
  $("e-subject").value = t.subject || "Other";
  $("e-focus").value = t.focus || "";
  $("e-source").value = t.source || "";
  $("e-text").value = t.text || "";
  $("e-err").textContent = "";
  wc();
  $("d-text").showModal();
  (t.title ? $("e-text") : $("e-title")).focus();
}
const wc = () => { const n = words($("e-text").value); $("e-wc").textContent = n ? `${n} words, ${paras($("e-text").value).length} paragraphs` : ""; };
$("e-text").addEventListener("input", wc);
$("p-upload").addEventListener("click", openTextDialog);
$("p-upload2").addEventListener("click", openTextDialog);
$("e-file").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  if (f.size > 200000) { $("e-err").textContent = "That file is too big. Use a shorter text."; return; }
  const text = await f.text();
  $("e-text").value = text;
  if (!$("e-title").value.trim()) $("e-title").value = f.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
  wc();
  e.target.value = "";
});
$("e-save").addEventListener("click", (e) => {
  const title = $("e-title").value.trim(), text = $("e-text").value.trim();
  if (!title) { e.preventDefault(); $("e-err").textContent = "Give the text a title."; return; }
  if (!paras(text).length) { e.preventDefault(); $("e-err").textContent = "Paste the text students will read, or upload a file."; return; }
  let lost = 0;
  updateText((t) => {
    const ps = paras(text);
    // Keep notes whose words are still in the text, wherever they moved to.
    const old = paras(t.text);
    t.tutorNotes = (t.tutorNotes || []).map((n) => {
      const quote = n.quote || old[n.p]?.slice(n.start, n.end) || "";
      if (ps[n.p]?.slice(n.start, n.end) === quote) return { ...n, quote };
      const order = [n.p, ...ps.keys()];
      for (const p of order) { const at = ps[p]?.indexOf(quote) ?? -1; if (quote && at >= 0) return { ...n, p, start: at, end: at + quote.length, quote }; }
      lost++;
      return null;
    }).filter(Boolean);
    Object.assign(t, { title, subject: $("e-subject").value, focus: $("e-focus").value.trim(), source: $("e-source").value.trim(), text });
  });
  paintPrep();
  toast(lost ? `Text saved. ${lost} note${lost === 1 ? " was" : "s were"} removed because the words changed.` : "Text saved.");
});

// Glossary, in its own dialog.
let gloss = [];
function paintGloss() {
  $("e-gloss").innerHTML = gloss.map((g, i) => `<div class="glossrow"><label class="field">Word<input data-g="${i}" data-k="term" value="${esc(g.term)}" maxlength="60"></label><label class="field">Meaning<input data-g="${i}" data-k="def" value="${esc(g.def)}" maxlength="300"></label><button type="button" class="btn danger small" data-delg="${i}">Remove</button></div>`).join("") || `<p class="muted" style="margin:0;font-size:14px">No words yet.</p>`;
}
$("p-gloss").addEventListener("click", () => { gloss = structuredClone(curText().glossary || []); if (!gloss.length) gloss.push({ term: "", def: "" }); paintGloss(); $("d-gloss").showModal(); });
$("e-gloss").addEventListener("input", (e) => { const x = e.target.closest("[data-g]"); if (x) gloss[+x.dataset.g][x.dataset.k] = x.value; });
$("e-gloss").addEventListener("click", (e) => { const b = e.target.closest("[data-delg]"); if (b) { gloss.splice(+b.dataset.delg, 1); paintGloss(); } });
$("e-addgloss").addEventListener("click", () => { gloss.push({ term: "", def: "" }); paintGloss(); $("e-gloss").querySelector(`[data-g="${gloss.length - 1}"]`)?.focus(); });
$("d-gloss").addEventListener("close", () => {
  if ($("d-gloss").returnValue !== "save") return;
  updateText((t) => { t.glossary = gloss.map((g) => ({ term: g.term.trim(), def: g.def.trim() })).filter((g) => g.term && g.def); });
  paintPrep();
  toast("Glossary saved.");
});

// ---------- live session ----------
function openLive() {
  show("live");
  $("l-stage").innerHTML = "";
  reader = new Reader($("l-stage"), { role: "tutor", send: (x) => net.send(x), toast });
  net.send({ t: "tutor-open", code: liveCode });
}
let lastCurrent = null;
$("l-texts").addEventListener("click", (e) => {
  const b = e.target.closest("[data-text]");
  if (!b || +b.dataset.text === state.current) return;
  net.send({ t: "switch", index: +b.dataset.text });
  toast(`Everyone has moved to text ${+b.dataset.text + 1}.`);
});
$("l-addtext").addEventListener("click", () => {
  const all = classes();
  const inSession = new Set(state.activities.map((a) => a.title));
  $("d-addlist").innerHTML = all.map((c) => c.texts.length ? `<div class="stack" style="gap:8px"><b style="font-size:14px">${esc(c.name || "Untitled class")}</b>${c.texts.map((t) => `<div class="pickrow"><span>${esc(t.title || "Untitled text")}${inSession.has(t.title) ? ` <span class="muted" style="font-size:13px">(already in this session)</span>` : ""}</span><button type="button" class="btn small" data-addc="${c.id}" data-addt="${t.id}" ${paras(t.text).length ? "" : "disabled"}>Add</button></div>`).join("")}</div>` : "").join("") || `<p class="muted">No texts saved in this browser.</p>`;
  $("d-addlive").showModal();
});
$("d-addlist").addEventListener("click", (e) => {
  const b = e.target.closest("[data-addt]");
  if (!b) return;
  const t = classes().find((c) => c.id === b.dataset.addc)?.texts.find((x) => x.id === b.dataset.addt);
  if (!t) return;
  net.send({ t: "add-activity", activity: forSession(t) });
  $("d-addlive").close();
  toast(`Added “${t.title}”. Everyone has moved to it.`);
});
function paintLive() {
  const s = state;
  document.title = `Analytica · ${s.code} · ${s.activity.title}`;
  $("l-title").textContent = (s.className ? s.className + " · " : "") + s.activity.title;
  const PH = { think: "Think alone", discuss: "Discuss", reveal: "Revealed" };
  $("l-texts").innerHTML = s.activities.map((a, i) => `<button data-text="${i}" aria-pressed="${i === s.current}">${i + 1}. ${esc(a.title.length > 28 ? a.title.slice(0, 27) + "…" : a.title)}<small>${i === s.current ? "Now: " + PH[a.phase] : a.phase === "think" && !a.threads ? "Not started" : PH[a.phase] + " · " + a.threads + " threads"}</small></button>`).join("");
  if (lastCurrent !== null && lastCurrent !== s.current) window.scrollTo(0, 0);
  lastCurrent = s.current;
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
  download(`analytica-${s.code}-text${s.current + 1}.md`, md);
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
