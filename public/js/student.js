import { Reader, esc } from "./reader.js";
import { connect, toaster, fmtTime, stepsHtml, languagePanel, glossaryPanel } from "./common.js";

const $ = (id) => document.getElementById(id);
const toast = toaster();
const params = new URLSearchParams(location.search);
const urlCode = (params.get("code") || "").toUpperCase();
const KEY = "analytica-student";
let creds = null;
try { creds = JSON.parse(localStorage.getItem(KEY) || "null"); } catch {}
if (creds && urlCode && creds.code !== urlCode) creds = null;

let lastCurrent = null;
let state = null, offset = 0, reader = null, following = true, lastFollow = 0, lastSpot = null;
const lang = languagePanel((p) => { if (!reader?.insertPhrase(p)) toast("Click in a comment box first, then choose a phrase."); });
const gloss = glossaryPanel();

const net = connect(onMessage, (api) => {
  if (creds) api.send({ t: "rejoin", code: creds.code, id: creds.id, token: creds.token });
});

function showJoin(msg) {
  $("app").hidden = true;
  $("join").hidden = false;
  $("code").value = urlCode || creds?.code || "";
  $("joinerr").textContent = msg || "";
  ($("code").value ? $("name") : $("code")).focus();
}
if (!creds) showJoin();

$("joinform").addEventListener("submit", (e) => {
  e.preventDefault();
  $("joinerr").textContent = "";
  net.send({ t: "join", code: $("code").value.trim().toUpperCase(), name: $("name").value });
});

function onMessage(m) {
  if (m.t === "joined") {
    creds = { code: m.code, id: m.id, token: m.token };
    localStorage.setItem(KEY, JSON.stringify(creds));
    history.replaceState(null, "", `/join?code=${m.code}`);
    $("join").hidden = true;
    $("app").hidden = false;
    if (!reader) reader = new Reader($("stage"), { role: "student", send: (x) => net.send(x), toast });
  } else if (m.t === "gone") {
    localStorage.removeItem(KEY);
    creds = null;
    showJoin("That session has ended, or the code is not right.");
  } else if (m.t === "state") {
    state = m.state;
    offset = state.now - Date.now();
    paint();
    reader?.setState(state);
  } else if (m.t === "posted") {
    reader?.posted(m.threadId);
  } else if (m.t === "typing") {
    reader?.onTyping(m.threadId, m.name);
  } else if (m.t === "error") {
    if (!$("join").hidden) $("joinerr").textContent = m.message;
    else toast(m.message);
    if (m.ref === "pending" && reader) reader.awaiting = null;
  }
}

function paint() {
  const s = state;
  document.title = `Analytica · ${s.activity.title}`;
  $("title").textContent = s.activity.title;
  $("textof").hidden = s.activities.length < 2;
  $("textof").textContent = `Text ${s.current + 1} of ${s.activities.length}`;
  if (lastCurrent !== null && lastCurrent !== s.current) { window.scrollTo(0, 0); toast(`Your tutor moved the class to text ${s.current + 1}: ${s.activity.title}`); }
  lastCurrent = s.current;
  $("present").textContent = `Live · ${s.present} here`;
  $("you").textContent = `You: ${s.me.name}`;
  $("steps").innerHTML = stepsHtml(s.phase);
  $("focus").hidden = !s.activity.focus;
  $("focustext").textContent = s.activity.focus;
  $("glossbtn").hidden = !s.activity.glossary.length;
  gloss.fill(s.activity.glossary);
  $("langbtn").hidden = s.phase === "reveal";
  if (s.phase === "reveal") lang.hidden = true;
  tick();
  // Banners
  let b = "";
  if (s.phase === "think") b += `<div class="banner think"><b>Think alone.</b> Select any words in the text to add a note. Only you can see your notes until your tutor starts Discuss.</div>`;
  if (s.phase === "discuss") b += `<div class="banner think"><b>Discuss.</b> Everyone’s bubbles are visible. Open a bubble to reply, or select words to start a new thread.${s.namesHidden ? " Names are hidden." : ""}</div>`;
  if (s.phase === "reveal") b += `<div class="banner reveal"><span><b>The activity has ended.</b> Your tutor’s notes are now on the text. Comments are read-only.</span><span class="seg" role="group" aria-label="Show">${[["class", "Class"], ["mine", "Mine"], ["tutor", "Tutor"], ["both", "Tutor + class"]].map(([v, l]) => `<button data-view="${v}" aria-pressed="${reader?.viewMode === v}">${l}</button>`).join("")}</span></div>`;
  if (s.spotlight && s.phase !== "think") b += `<div class="banner spot"><b>Your tutor is spotlighting a thread.</b><button class="btn small ghost" id="showspot">Show me</button></div>`;
  if (s.follow && following) b += `<div class="banner follow">Following your tutor in the text.<button class="btn small ghost" id="stopfollow">Stop following</button></div>`;
  $("banners").innerHTML = b;
  $("showspot")?.addEventListener("click", showSpot);
  $("stopfollow")?.addEventListener("click", () => { following = false; paint(); });
  for (const btn of document.querySelectorAll("[data-view]")) btn.addEventListener("click", () => { reader.viewMode = btn.dataset.view; reader.open = null; reader.render(); paint(); });
  if (s.follow && following && s.follow.at !== lastFollow) {
    lastFollow = s.follow.at;
    document.getElementById("para-" + s.follow.p)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  if (s.spotlight && s.spotlight !== lastSpot && s.phase !== "think") toast("Your tutor is spotlighting a thread.");
  lastSpot = s.spotlight;
}

function showSpot() {
  const g = reader.groups().find((x) => x.threads.some((t) => t.id === state.spotlight));
  if (!g) return;
  reader.openGroup(g.key, state.spotlight);
  document.querySelector(`.hl[data-g~="${g.key}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
}

function tick() {
  if (!state) return;
  const el = $("timer");
  if (!state.timerEnd) { el.textContent = ""; return; }
  const left = state.timerEnd - (Date.now() + offset);
  el.textContent = left > 0 ? `${fmtTime(left)} left` : "Time’s up";
  el.classList.toggle("low", left < 60000);
}
setInterval(tick, 1000);

$("langbtn").addEventListener("click", () => { lang.hidden = !lang.hidden; gloss.hidden = true; });
$("glossbtn").addEventListener("click", () => { gloss.hidden = !gloss.hidden; lang.hidden = true; });
