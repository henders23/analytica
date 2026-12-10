import { esc, PHRASES } from "./reader.js";

export function connect(onMessage, onOpen) {
  let ws, retry = 0, closedByUs = false;
  const queue = [];
  const api = {
    send(msg) {
      if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
      else queue.push(msg);
    },
    close() { closedByUs = true; ws?.close(); },
  };
  const open = () => {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.onopen = () => {
      retry = 0;
      setStatus("");
      onOpen?.(api);
      while (queue.length) ws.send(JSON.stringify(queue.shift()));
    };
    ws.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === "ping") return;
      onMessage(m, api);
    };
    ws.onclose = () => {
      if (closedByUs) return;
      setStatus("Reconnecting…");
      setTimeout(open, Math.min(8000, 600 * 2 ** retry++));
    };
  };
  open();
  return api;
}

function setStatus(text) {
  let el = document.getElementById("netstatus");
  if (!el) {
    el = document.createElement("div");
    el.id = "netstatus";
    el.setAttribute("role", "status");
    el.style.cssText = "position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:80;background:#7C2D12;color:#fff;padding:6px 14px;border-radius:999px;font-size:13px";
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.hidden = !text;
}

export function toaster() {
  let box = document.querySelector(".toasts");
  if (!box) {
    box = document.createElement("div");
    box.className = "toasts";
    box.setAttribute("role", "status");
    box.setAttribute("aria-live", "polite");
    document.body.appendChild(box);
  }
  return (text) => {
    const t = document.createElement("div");
    t.className = "toast";
    t.textContent = text;
    box.appendChild(t);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => t.remove(), 5000);
  };
}

export function fmtTime(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export const PHASE_NAMES = { think: "Think alone", discuss: "Discuss", reveal: "Reveal" };
export function stepsHtml(phase) {
  const order = ["think", "discuss", "reveal"];
  const i = order.indexOf(phase);
  return `<ol class="steps" aria-label="Activity phases">${order.map((p, j) => `<li class="${j < i ? "done" : j === i ? "now" : ""}"${j === i ? ' aria-current="step"' : ""}>${j < i ? "✓ " : ""}${j + 1}. ${PHASE_NAMES[p]}</li>`).join("")}</ol>`;
}

// Language help: phrases students can drop into whichever comment box they are writing in.
export function languagePanel(onPick) {
  const el = document.createElement("section");
  el.className = "panel";
  el.hidden = true;
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Language help");
  el.innerHTML = `<div style="display:flex;align-items:center;gap:8px"><h2>Language help</h2><button class="close" data-close aria-label="Close language help">×</button></div><p class="hint">Click in a comment box, then tap a phrase to add it.</p>${PHRASES.map(([h, list]) => `<div class="grp"><b>${esc(h)}</b><div class="chips">${list.map((p) => `<button class="phrase" data-phrase="${esc(p)}">${esc(p)}</button>`).join("")}</div></div>`).join("")}`;
  el.addEventListener("mousedown", (e) => { if (e.target.closest("[data-phrase]")) e.preventDefault(); });
  el.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]")) { el.hidden = true; return; }
    const b = e.target.closest("[data-phrase]");
    if (b) onPick(b.dataset.phrase);
  });
  document.body.appendChild(el);
  return el;
}

export function glossaryPanel() {
  const el = document.createElement("section");
  el.className = "panel gloss";
  el.hidden = true;
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Glossary");
  el.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) el.hidden = true; });
  document.body.appendChild(el);
  el.fill = (items) => {
    el.innerHTML = `<div style="display:flex;align-items:center;gap:8px"><h2>Glossary</h2><button class="close" data-close aria-label="Close glossary">×</button></div><dl>${items.map((g) => `<div><dt>${esc(g.term)}</dt><dd>${esc(g.def)}</dd></div>`).join("")}</dl>`;
  };
  return el;
}

export function download(name, text, type = "text/markdown") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
