"use strict";
/* Pikett-Planungsapp – statisch, ohne Build-Schritt, ohne externe Abhängigkeiten.
   Alle Daten werden lokal im Browser (localStorage) gespeichert. */

const STORAGE_KEY = "pikett-planungsapp-v1";
const COLORS = ["#6366f1", "#06b6d4", "#f59e0b", "#ec4899", "#10b981", "#f43f5e", "#8b5cf6", "#0ea5e9", "#84cc16", "#f97316"];

const PRESETS = [
  { id: "wochenpikett", icon: "🗓️", name: "Wochenpikett", desc: "Eine Person übernimmt jeweils eine ganze Woche (Mo–So).",
    settings: { peoplePerDay: 1, weekends: true, minRestDays: 0, blockDays: 7, onlyWeekends: false, weekdaysOnly: false } },
  { id: "tagespikett", icon: "☀️", name: "Tagespikett", desc: "Täglicher Wechsel, faire Verteilung über alle Tage.",
    settings: { peoplePerDay: 1, weekends: true, minRestDays: 2, blockDays: 1, onlyWeekends: false, weekdaysOnly: false } },
  { id: "wochenendpikett", icon: "🌄", name: "Wochenendpikett", desc: "Nur Samstag und Sonntag, mit Wochenend-Ausgleich.",
    settings: { peoplePerDay: 1, weekends: true, minRestDays: 5, blockDays: 2, onlyWeekends: true, weekdaysOnly: false } },
  { id: "werktage", icon: "💼", name: "Werktage", desc: "Nur Montag bis Freitag, Wochenenden bleiben frei.",
    settings: { peoplePerDay: 1, weekends: false, minRestDays: 1, blockDays: 1, onlyWeekends: false, weekdaysOnly: true } },
  { id: "haupt-backup", icon: "🛡️", name: "Haupt + Backup", desc: "Zwei Personen pro Tag: Hauptpikett und Backup.",
    settings: { peoplePerDay: 2, weekends: true, minRestDays: 2, blockDays: 1, onlyWeekends: false, weekdaysOnly: false } },
  { id: "rotation14", icon: "🔁", name: "14-Tage-Rotation", desc: "Zwei Wochen am Stück pro Person, danach Wechsel.",
    settings: { peoplePerDay: 1, weekends: true, minRestDays: 0, blockDays: 14, onlyWeekends: false, weekdaysOnly: false } },
];

const DEFAULT_SETTINGS = {
  preset: "wochenpikett", peoplePerDay: 1, weekends: true, minRestDays: 0,
  maxPerPerson: 0, fairness: true, weekendBalance: true, avoidConsecutive: true,
  blockDays: 7, onlyWeekends: false, weekdaysOnly: false, theme: "auto",
};

let state = loadState();
let viewMonth = startOfMonth(new Date());
let viewMode = "month";
let selectedDate = null;
let selectedPersonId = null;      // für Antippen-Zuweisen (Touch)
let selectedAssignmentId = null;  // für Antippen-Tauschen/-Verschieben (Touch)
let toastTimer = null;

function defaultState() {
  return { people: [], assignments: [], blocks: [], swaps: [], settings: { ...DEFAULT_SETTINGS } };
}
function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    const base = defaultState();
    return {
      people: Array.isArray(parsed.people) ? parsed.people : [],
      assignments: Array.isArray(parsed.assignments) ? parsed.assignments : [],
      blocks: Array.isArray(parsed.blocks) ? parsed.blocks : [],
      swaps: Array.isArray(parsed.swaps) ? parsed.swaps : [],
      settings: { ...base.settings, ...(parsed.settings || {}) },
    };
  } catch { return defaultState(); }
}
function saveState() { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }

/* ---------- Datum-Helfer (lokale Zeit, ISO yyyy-mm-dd) ---------- */
function iso(date) {
  const y = date.getFullYear(), m = String(date.getMonth() + 1).padStart(2, "0"), d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function parseISO(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); }
function addDays(date, n) { const d = new Date(date); d.setDate(d.getDate() + n); return d; }
function startOfMonth(date) { return new Date(date.getFullYear(), date.getMonth(), 1); }
function diffDays(a, b) { return Math.round((parseISO(a) - parseISO(b)) / 86400000); }
function isWeekendISO(s) { const day = parseISO(s).getDay(); return day === 0 || day === 6; }
function fmtDate(s) {
  return parseISO(s).toLocaleDateString("de-CH", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" });
}
function fmtDateLong(s) {
  return parseISO(s).toLocaleDateString("de-CH", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}
function uid() { return Math.random().toString(36).slice(2, 9) + Date.now().toString(36); }
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function initials(name) {
  return name.trim().split(/\s+/).slice(0, 2).map(p => p[0]?.toUpperCase() || "").join("") || "?";
}

/* ---------- Abfragen ---------- */
const personById = id => state.people.find(p => p.id === id) || null;
const assignmentById = id => state.assignments.find(a => a.id === id) || null;
const assignmentsOn = date => state.assignments.filter(a => a.date === date).sort((x, y) => x.slot - y.slot);
function blocksOn(date, personId = null) {
  return state.blocks.filter(b => b.start <= date && date <= b.end && (!personId || b.personId === personId));
}
const isBlocked = (personId, date) => blocksOn(date, personId).length > 0;
function slotLabel(slot) {
  if (state.settings.preset === "haupt-backup" || state.settings.peoplePerDay === 2) {
    return slot === 0 ? "Haupt" : slot === 1 ? "Backup" : `Person ${slot + 1}`;
  }
  return state.settings.peoplePerDay > 1 ? `Person ${slot + 1}` : "Pikett";
}
function hasConflict(assignment) {
  const p = personById(assignment.personId);
  if (!p) return true;
  if (isBlocked(assignment.personId, assignment.date)) return true;
  return state.assignments.some(a => a.id !== assignment.id && a.date === assignment.date && a.personId === assignment.personId);
}
function isDutyDay(dateISO) {
  const s = state.settings, day = parseISO(dateISO).getDay();
  if (s.onlyWeekends) return day === 0 || day === 6;
  if (s.weekdaysOnly || !s.weekends) return day >= 1 && day <= 5;
  return true;
}

function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3400);
}

/* ================= Rendering ================= */
function renderAll() {
  applyTheme();
  renderCalendar();
  renderPalette();
  renderDayDetail();
  renderPeople();
  renderBlocks();
  renderSwaps();
  renderStats();
  renderPresets();
  renderSettingsForm();
  renderBanners();
}

function applyTheme() {
  document.documentElement.dataset.theme = state.settings.theme || "auto";
}

function renderBanners() {
  const conflicts = state.assignments.filter(hasConflict);
  const banner = document.getElementById("conflictBanner");
  if (conflicts.length) {
    banner.hidden = false;
    banner.textContent = `⚠️ ${conflicts.length} Konflikt${conflicts.length === 1 ? "" : "e"}: Dienst an einem Sperrtag, doppelt am selben Tag oder Person gelöscht. Betroffene Dienste sind rot umrandet.`;
  } else banner.hidden = true;

  const sel = document.getElementById("selectionBanner");
  if (selectedPersonId && personById(selectedPersonId)) {
    sel.hidden = false;
    sel.textContent = `👉 ${personById(selectedPersonId).name} ausgewählt – jetzt einen Tag antippen, um den Dienst zuzuweisen. Erneut antippen zum Abbrechen.`;
  } else if (selectedAssignmentId && assignmentById(selectedAssignmentId)) {
    const a = assignmentById(selectedAssignmentId), p = personById(a.personId);
    sel.hidden = false;
    sel.textContent = `👉 Dienst von ${p ? p.name : "?"} am ${fmtDate(a.date)} ausgewählt – anderen Dienst antippen zum Tauschen oder Tag antippen zum Verschieben.`;
  } else sel.hidden = true;

  const pending = state.swaps.filter(s => s.status === "pending").length;
  const badge = document.getElementById("swapBadge");
  badge.hidden = pending === 0; badge.textContent = pending;
}

function chipHTML(a) {
  const p = personById(a.personId);
  const name = p ? p.name : "(gelöscht)";
  const color = p ? p.color : "#94a3b8";
  const classes = ["chip", hasConflict(a) ? "conflict" : "", selectedAssignmentId === a.id ? "selected" : ""].join(" ");
  const title = `${name} · ${slotLabel(a.slot)} · ${fmtDate(a.date)}${a.locked ? " · fixiert" : ""}${hasConflict(a) ? " · KONFLIKT" : ""}`;
  return `<div class="${classes}" draggable="true" data-assignment-id="${a.id}" style="background:${esc(color)}" title="${esc(title)}">
    <span>${esc(name)}${state.settings.peoplePerDay > 1 ? ` · ${esc(slotLabel(a.slot))}` : ""}</span>${a.locked ? '<span class="lock">🔒</span>' : ""}
  </div>`;
}

function renderCalendar() {
  const label = viewMonth.toLocaleDateString("de-CH", { month: "long", year: "numeric" });
  document.getElementById("monthLabel").textContent = label;
  document.getElementById("emptyState").hidden = state.people.length > 0;
  document.getElementById("monthView").hidden = viewMode !== "month";
  document.getElementById("listView").hidden = viewMode !== "list";
  document.getElementById("monthViewBtn").classList.toggle("active", viewMode === "month");
  document.getElementById("listViewBtn").classList.toggle("active", viewMode === "list");
  if (viewMode === "month") renderMonth(); else renderList();
}

function renderMonth() {
  const grid = document.getElementById("calendarGrid");
  const first = startOfMonth(viewMonth);
  const offset = (first.getDay() + 6) % 7; // Montag = 0
  const start = addDays(first, -offset);
  const todayISO = iso(new Date());
  let html = "";
  for (let i = 0; i < 42; i++) {
    const date = addDays(start, i), ds = iso(date);
    const duties = assignmentsOn(ds);
    const blocks = blocksOn(ds);
    const gap = isDutyDay(ds) && duties.length < state.settings.peoplePerDay && state.people.length > 0;
    const conflict = duties.some(hasConflict);
    const classes = ["day-cell",
      date.getMonth() !== viewMonth.getMonth() ? "other-month" : "",
      ds === todayISO ? "today" : "",
      ds === selectedDate ? "selected" : "",
      isWeekendISO(ds) ? "weekend" : "",
      conflict ? "has-conflict" : ""].join(" ");
    html += `<div class="${classes}" data-date="${ds}" role="button" tabindex="0" aria-label="${esc(fmtDateLong(ds))}">
      <div class="day-num"><span>${date.getDate()}</span>${gap ? '<span class="gap-flag">unbesetzt</span>' : ""}</div>
      <div class="chips">${duties.map(chipHTML).join("")}</div>
      ${blocks.length ? `<div class="block-flags">${blocks.map(b => {
        const p = personById(b.personId);
        return `<span class="block-flag" title="${esc(p ? p.name : "?")}: ${esc(b.reason)}${b.note ? " – " + esc(b.note) : ""}">🚫 ${esc(p ? initials(p.name) : "?")}</span>`;
      }).join("")}</div>` : ""}
    </div>`;
  }
  grid.innerHTML = html;
  bindDayCells(grid);
}

function renderList() {
  const wrap = document.getElementById("listView");
  const first = startOfMonth(viewMonth);
  const daysInMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 0).getDate();
  const todayISO = iso(new Date());
  let html = "";
  for (let d = 1; d <= daysInMonth; d++) {
    const ds = iso(new Date(viewMonth.getFullYear(), viewMonth.getMonth(), d));
    const duties = assignmentsOn(ds);
    const blocks = blocksOn(ds);
    if (!isDutyDay(ds) && !duties.length && !blocks.length) continue;
    const gap = isDutyDay(ds) && duties.length < state.settings.peoplePerDay && state.people.length > 0;
    html += `<div class="list-row day-cell ${ds === todayISO ? "today" : ""} ${ds === selectedDate ? "selected" : ""}" data-date="${ds}" role="button" tabindex="0">
      <span class="date">${esc(fmtDate(ds))}</span>
      <span class="chips">${duties.length ? duties.map(chipHTML).join("") : '<span class="muted">— kein Dienst —</span>'}</span>
      ${gap ? '<span class="gap-flag" style="color:var(--warning);font-weight:700">unbesetzt</span>' : ""}
      ${blocks.map(b => { const p = personById(b.personId); return `<span class="block-flag">🚫 ${esc(p ? p.name : "?")} (${esc(b.reason)})</span>`; }).join("")}
    </div>`;
  }
  wrap.innerHTML = html || '<p class="muted">Keine Einträge in diesem Monat.</p>';
  bindDayCells(wrap);
}

function bindDayCells(root) {
  root.querySelectorAll(".day-cell").forEach(cell => {
    cell.addEventListener("click", e => onDayClick(cell.dataset.date, e));
    cell.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onDayClick(cell.dataset.date, e); } });
    cell.addEventListener("dragover", e => { e.preventDefault(); cell.classList.add("drop-target"); });
    cell.addEventListener("dragleave", () => cell.classList.remove("drop-target"));
    cell.addEventListener("drop", e => { e.preventDefault(); cell.classList.remove("drop-target"); onDrop(cell.dataset.date, e); });
  });
  root.querySelectorAll(".chip").forEach(chip => {
    chip.addEventListener("dragstart", e => {
      e.dataTransfer.setData("text/plain", JSON.stringify({ type: "assignment", id: chip.dataset.assignmentId }));
      e.dataTransfer.effectAllowed = "move";
    });
    chip.addEventListener("dragover", e => { e.preventDefault(); e.stopPropagation(); });
    chip.addEventListener("drop", e => {
      e.preventDefault(); e.stopPropagation();
      const data = readDrag(e);
      if (data?.type === "assignment" && data.id !== chip.dataset.assignmentId) {
        swapAssignments(data.id, chip.dataset.assignmentId, true);
      }
    });
  });
}
function readDrag(e) {
  try { return JSON.parse(e.dataTransfer.getData("text/plain")); } catch { return null; }
}

function onDayClick(date, event) {
  const chip = event.target.closest?.(".chip");
  if (chip) {
    const id = chip.dataset.assignmentId;
    if (selectedAssignmentId && selectedAssignmentId !== id) {
      swapAssignments(selectedAssignmentId, id, true);
      selectedAssignmentId = null;
      return;
    }
    selectedAssignmentId = selectedAssignmentId === id ? null : id;
    selectedPersonId = null;
    selectedDate = date;
    renderAll();
    return;
  }
  if (selectedPersonId) {
    assignPersonToDate(selectedPersonId, date);
    selectedPersonId = null;
    selectedDate = date;
    return;
  }
  if (selectedAssignmentId) {
    moveAssignment(selectedAssignmentId, date);
    selectedAssignmentId = null;
    selectedDate = date;
    return;
  }
  selectedDate = date;
  renderCalendar(); renderDayDetail(); renderBanners();
}

function onDrop(date, event) {
  const data = readDrag(event);
  if (!data) return;
  if (data.type === "person") { assignPersonToDate(data.id, date); selectedDate = date; }
  if (data.type === "assignment") { moveAssignment(data.id, date); selectedDate = date; }
}

function renderPalette() {
  const wrap = document.getElementById("peoplePalette");
  if (!state.people.length) { wrap.innerHTML = '<p class="muted small">Noch keine Personen.</p>'; return; }
  wrap.innerHTML = state.people.map(p => `
    <button type="button" class="person-pill ${p.active ? "" : "inactive"} ${selectedPersonId === p.id ? "selected" : ""}"
      draggable="${p.active}" data-person-id="${p.id}" title="${esc(p.name)}${p.role ? " · " + esc(p.role) : ""} · Pensum ${p.weight}%">
      <span class="avatar" style="background:${esc(p.color)}">${esc(initials(p.name))}</span>
      <span>${esc(p.name)}</span><small>${p.weight}%${p.active ? "" : " · inaktiv"}</small>
    </button>`).join("");
  wrap.querySelectorAll(".person-pill").forEach(el => {
    el.addEventListener("dragstart", e => {
      e.dataTransfer.setData("text/plain", JSON.stringify({ type: "person", id: el.dataset.personId }));
      e.dataTransfer.effectAllowed = "copy";
    });
    el.addEventListener("click", () => {
      const id = el.dataset.personId;
      selectedPersonId = selectedPersonId === id ? null : id;
      selectedAssignmentId = null;
      renderAll();
    });
  });
}

function replacementSuggestions(date, excludePersonId = null) {
  const load = countLoad();
  return state.people
    .filter(p => p.active && p.id !== excludePersonId && !isBlocked(p.id, date)
      && !state.assignments.some(a => a.date === date && a.personId === p.id))
    .map(p => ({ person: p, score: (load.get(p.id)?.total || 0) / (p.weight / 100) }))
    .sort((a, b) => a.score - b.score)
    .slice(0, 4);
}

function renderDayDetail() {
  const title = document.getElementById("dayDetailTitle");
  const wrap = document.getElementById("dayDetail");
  if (!selectedDate) {
    title.textContent = "Tag auswählen";
    wrap.innerHTML = '<p class="muted">Klicke auf einen Tag, um Dienste zuzuweisen, zu fixieren oder Ersatzvorschläge zu sehen.</p>';
    return;
  }
  title.textContent = fmtDateLong(selectedDate);
  const duties = assignmentsOn(selectedDate);
  const blocks = blocksOn(selectedDate);
  const available = state.people.filter(p => p.active);
  let html = "";
  if (blocks.length) {
    html += `<p class="small">🚫 Sperrtage: ${blocks.map(b => {
      const p = personById(b.personId);
      return `<strong>${esc(p ? p.name : "?")}</strong> (${esc(b.reason)})`;
    }).join(", ")}</p>`;
  }
  if (!duties.length) html += '<p class="muted">Kein Dienst an diesem Tag.</p>';
  html += duties.map(a => {
    const p = personById(a.personId);
    return `<div class="duty-row">
      <span class="avatar" style="background:${esc(p ? p.color : "#94a3b8")}">${esc(p ? initials(p.name) : "?")}</span>
      <span class="grow" style="flex:1"><strong>${esc(p ? p.name : "(gelöscht)")}</strong><br>
      <small class="muted">${esc(slotLabel(a.slot))}${hasConflict(a) ? " · ⚠️ Konflikt" : ""}</small></span>
      <button class="btn btn-ghost btn-small" type="button" data-lock="${a.id}" title="Fixierte Dienste werden von der Auto-Planung nicht ersetzt">${a.locked ? "🔒 Fixiert" : "🔓 Fixieren"}</button>
      <button class="btn btn-ghost btn-small" type="button" data-remove="${a.id}">Entfernen</button>
    </div>`;
  }).join("");

  if (available.length) {
    html += `<label>Person zuweisen
      <select id="dayAssignSelect">
        <option value="">– Person wählen –</option>
        ${available.map(p => `<option value="${p.id}" ${isBlocked(p.id, selectedDate) ? "disabled" : ""}>${esc(p.name)}${isBlocked(p.id, selectedDate) ? " (Sperrtag)" : ""}</option>`).join("")}
      </select></label>
      <button class="btn btn-primary btn-small" type="button" id="dayAssignBtn">Dienst zuweisen</button>`;
    const sugg = replacementSuggestions(selectedDate);
    if (sugg.length) {
      html += `<h4 style="margin:.9rem 0 .3rem">Ersatzvorschläge</h4>` + sugg.map(({ person }) => `
        <div class="suggestion">
          <span><span class="avatar" style="background:${esc(person.color)};width:24px;height:24px;font-size:.7rem">${esc(initials(person.name))}</span> ${esc(person.name)}</span>
          <button class="btn btn-secondary btn-small" type="button" data-suggest="${person.id}">Zuweisen</button>
        </div>`).join("");
    }
  } else {
    html += '<p class="muted small">Keine aktive Person vorhanden. Lege zuerst im Team Personen an.</p>';
  }
  wrap.innerHTML = html;

  wrap.querySelectorAll("[data-lock]").forEach(btn => btn.addEventListener("click", () => {
    const a = assignmentById(btn.dataset.lock);
    if (a) { a.locked = !a.locked; saveState(); renderAll(); toast(a.locked ? "Dienst fixiert 🔒" : "Fixierung aufgehoben"); }
  }));
  wrap.querySelectorAll("[data-remove]").forEach(btn => btn.addEventListener("click", () => {
    state.assignments = state.assignments.filter(a => a.id !== btn.dataset.remove);
    state.swaps = state.swaps.filter(s => s.fromId !== btn.dataset.remove && s.toId !== btn.dataset.remove);
    saveState(); renderAll(); toast("Dienst entfernt");
  }));
  wrap.querySelectorAll("[data-suggest]").forEach(btn => btn.addEventListener("click", () => {
    assignPersonToDate(btn.dataset.suggest, selectedDate);
  }));
  const assignBtn = document.getElementById("dayAssignBtn");
  if (assignBtn) assignBtn.addEventListener("click", () => {
    const sel = document.getElementById("dayAssignSelect");
    if (sel.value) assignPersonToDate(sel.value, selectedDate);
    else toast("Bitte eine Person wählen");
  });
}

/* ================= Aktionen ================= */
function assignPersonToDate(personId, date) {
  const p = personById(personId);
  if (!p) return;
  if (!p.active) { toast(`${p.name} ist inaktiv und kann nicht eingeplant werden.`); return; }
  if (state.assignments.some(a => a.date === date && a.personId === personId)) {
    toast(`${p.name} hat am ${fmtDate(date)} bereits Dienst.`); renderAll(); return;
  }
  const duties = assignmentsOn(date);
  let slot = 0;
  while (duties.some(a => a.slot === slot)) slot++;
  state.assignments.push({ id: uid(), date, personId, slot, locked: false });
  saveState(); renderAll();
  toast(isBlocked(personId, date)
    ? `⚠️ ${p.name} zugewiesen – aber Achtung: Sperrtag am ${fmtDate(date)}!`
    : `${p.name} am ${fmtDate(date)} eingeteilt ✓`);
}

function moveAssignment(id, date) {
  const a = assignmentById(id);
  if (!a || a.date === date) { renderAll(); return; }
  if (state.assignments.some(x => x.id !== id && x.date === date && x.personId === a.personId)) {
    toast("Diese Person hat am Zieldatum bereits Dienst – Verschieben abgebrochen.");
    renderAll(); return;
  }
  const duties = assignmentsOn(date);
  if (!duties.some(x => x.slot === a.slot)) { /* Slot bleibt */ }
  else { let slot = 0; while (duties.some(x => x.slot === slot)) slot++; a.slot = slot; }
  a.date = date;
  saveState(); renderAll();
  const p = personById(a.personId);
  toast(isBlocked(a.personId, date)
    ? `⚠️ Dienst verschoben – aber ${p ? p.name : ""} hat an diesem Tag einen Sperrtag!`
    : `Dienst auf ${fmtDate(date)} verschoben ✓`);
}

function swapProblem(a, b) {
  // Prüft, ob ein Tausch Konflikte erzeugt; gibt Text oder null zurück.
  if (a.personId === b.personId) return "Beide Dienste gehören derselben Person.";
  const dupA = state.assignments.some(x => x.id !== a.id && x.id !== b.id && x.date === b.date && x.personId === a.personId);
  const dupB = state.assignments.some(x => x.id !== a.id && x.id !== b.id && x.date === a.date && x.personId === b.personId);
  if (dupA || dupB) return "Eine der Personen hätte danach doppelt Dienst am selben Tag.";
  const blocked = [];
  if (isBlocked(a.personId, b.date)) blocked.push(`${personById(a.personId)?.name || "?"} hat am ${fmtDate(b.date)} einen Sperrtag`);
  if (isBlocked(b.personId, a.date)) blocked.push(`${personById(b.personId)?.name || "?"} hat am ${fmtDate(a.date)} einen Sperrtag`);
  return blocked.length ? blocked.join("; ") + "." : null;
}

function swapAssignments(idA, idB, announce = false) {
  const a = assignmentById(idA), b = assignmentById(idB);
  if (!a || !b) return false;
  const problem = swapProblem(a, b);
  if (problem && !confirm(`Tausch erzeugt einen Konflikt:\n${problem}\n\nTrotzdem tauschen?`)) {
    renderAll(); return false;
  }
  [a.personId, b.personId] = [b.personId, a.personId];
  saveState(); renderAll();
  if (announce) toast("Dienste getauscht ✓");
  return true;
}

/* ================= Team ================= */
function renderPeople() {
  const wrap = document.getElementById("peopleList");
  if (!state.people.length) {
    wrap.innerHTML = '<p class="muted">Noch keine Personen. Füge oben die erste Person hinzu oder lade das Beispielteam in den Einstellungen.</p>';
    return;
  }
  const load = countLoad();
  wrap.innerHTML = state.people.map(p => `
    <article class="person-card">
      <div class="head">
        <span class="avatar" style="background:${esc(p.color)}">${esc(initials(p.name))}</span>
        <div><h3>${esc(p.name)}</h3><span class="muted small">${esc(p.role || "Ohne Rolle")}</span></div>
        <span class="tag ${p.active ? "" : "off"}" style="margin-left:auto">${p.active ? "Aktiv" : "Inaktiv"}</span>
      </div>
      <p class="meta">Pensum ${p.weight}% · ${load.get(p.id)?.total || 0} Dienste · ${state.blocks.filter(b => b.personId === p.id).length} Sperrzeiträume</p>
      <div class="row gap">
        <button class="btn btn-secondary btn-small" type="button" data-edit-person="${p.id}">Bearbeiten</button>
        <button class="btn btn-ghost btn-small" type="button" data-toggle-person="${p.id}">${p.active ? "Deaktivieren" : "Aktivieren"}</button>
        <button class="btn btn-ghost btn-small" type="button" data-delete-person="${p.id}">Löschen</button>
      </div>
    </article>`).join("");

  wrap.querySelectorAll("[data-edit-person]").forEach(btn => btn.addEventListener("click", () => {
    const p = personById(btn.dataset.editPerson); if (!p) return;
    document.getElementById("personId").value = p.id;
    document.getElementById("personName").value = p.name;
    document.getElementById("personRole").value = p.role || "";
    document.getElementById("personColor").value = p.color;
    document.getElementById("personWeight").value = p.weight;
    document.getElementById("personActive").checked = p.active;
    document.getElementById("personSubmitBtn").textContent = "Änderungen speichern";
    document.getElementById("personCancelBtn").hidden = false;
    document.getElementById("personName").focus();
  }));
  wrap.querySelectorAll("[data-toggle-person]").forEach(btn => btn.addEventListener("click", () => {
    const p = personById(btn.dataset.togglePerson); if (!p) return;
    p.active = !p.active; saveState(); renderAll();
    toast(`${p.name} ist jetzt ${p.active ? "aktiv" : "inaktiv"}`);
  }));
  wrap.querySelectorAll("[data-delete-person]").forEach(btn => btn.addEventListener("click", () => {
    const p = personById(btn.dataset.deletePerson); if (!p) return;
    if (!confirm(`${p.name} wirklich löschen?\nAlle Dienste, Sperrtage und Tauschanfragen dieser Person werden ebenfalls entfernt.`)) return;
    const removedAssignments = new Set(state.assignments.filter(a => a.personId === p.id).map(a => a.id));
    state.people = state.people.filter(x => x.id !== p.id);
    state.assignments = state.assignments.filter(a => a.personId !== p.id);
    state.blocks = state.blocks.filter(b => b.personId !== p.id);
    state.swaps = state.swaps.filter(s => !removedAssignments.has(s.fromId) && !removedAssignments.has(s.toId));
    saveState(); renderAll(); toast(`${p.name} gelöscht`);
  }));
}

function resetPersonForm() {
  document.getElementById("personForm").reset();
  document.getElementById("personId").value = "";
  document.getElementById("personColor").value = COLORS[state.people.length % COLORS.length];
  document.getElementById("personWeight").value = 100;
  document.getElementById("personActive").checked = true;
  document.getElementById("personSubmitBtn").textContent = "Person hinzufügen";
  document.getElementById("personCancelBtn").hidden = true;
}

/* ================= Sperrtage ================= */
function renderBlocks() {
  const select = document.getElementById("blockPerson");
  const current = select.value;
  select.innerHTML = state.people.length
    ? state.people.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join("")
    : '<option value="">– zuerst Personen anlegen –</option>';
  if (current) select.value = current;

  const wrap = document.getElementById("blocksList");
  if (!state.blocks.length) {
    wrap.innerHTML = '<p class="muted">Keine Sperrtage eingetragen. Trage Ferien, Krankheit oder Wunschfrei ein – die Auto-Planung respektiert sie.</p>';
    return;
  }
  const sorted = [...state.blocks].sort((a, b) => a.start.localeCompare(b.start));
  wrap.innerHTML = sorted.map(b => {
    const p = personById(b.personId);
    const days = diffDays(b.end, b.start) + 1;
    return `<div class="stack-row">
      <span class="avatar" style="background:${esc(p ? p.color : "#94a3b8")}">${esc(p ? initials(p.name) : "?")}</span>
      <span class="grow"><strong>${esc(p ? p.name : "(gelöscht)")}</strong> · ${esc(b.reason)}${b.note ? ` · ${esc(b.note)}` : ""}<br>
      <small class="muted">${fmtDate(b.start)} bis ${fmtDate(b.end)} (${days} Tag${days === 1 ? "" : "e"})</small></span>
      <button class="btn btn-ghost btn-small" type="button" data-delete-block="${b.id}">Löschen</button>
    </div>`;
  }).join("");
  wrap.querySelectorAll("[data-delete-block]").forEach(btn => btn.addEventListener("click", () => {
    state.blocks = state.blocks.filter(b => b.id !== btn.dataset.deleteBlock);
    saveState(); renderAll(); toast("Sperrzeitraum gelöscht");
  }));
}

/* ================= Tausch ================= */
function assignmentOptionLabel(a) {
  const p = personById(a.personId);
  return `${fmtDate(a.date)} · ${p ? p.name : "?"} (${slotLabel(a.slot)})${a.locked ? " 🔒" : ""}`;
}
function renderSwaps() {
  const sorted = [...state.assignments].sort((a, b) => a.date.localeCompare(b.date) || a.slot - b.slot);
  const options = sorted.length
    ? sorted.map(a => `<option value="${a.id}">${esc(assignmentOptionLabel(a))}</option>`).join("")
    : '<option value="">– keine Dienste vorhanden –</option>';
  const fromSel = document.getElementById("swapFrom"), toSel = document.getElementById("swapTo");
  const [fv, tv] = [fromSel.value, toSel.value];
  fromSel.innerHTML = options; toSel.innerHTML = options;
  if (fv) fromSel.value = fv;
  if (tv) toSel.value = tv; else if (sorted.length > 1) toSel.selectedIndex = 1;

  const wrap = document.getElementById("swapsList");
  if (!state.swaps.length) {
    wrap.innerHTML = '<p class="muted">Keine Tauschanfragen. Erstelle oben eine Anfrage oder tausche direkt im Kalender per Drag & Drop bzw. Antippen.</p>';
    return;
  }
  const statusLabel = { pending: "Offen", approved: "Genehmigt", rejected: "Abgelehnt" };
  wrap.innerHTML = [...state.swaps].reverse().map(s => {
    const a = assignmentById(s.fromId), b = assignmentById(s.toId);
    return `<div class="stack-row">
      <span class="grow"><strong>${a ? esc(assignmentOptionLabel(a)) : "(Dienst gelöscht)"}</strong>
        ⇄ <strong>${b ? esc(assignmentOptionLabel(b)) : "(Dienst gelöscht)"}</strong><br>
        <small class="muted">${s.note ? esc(s.note) + " · " : ""}erstellt am ${new Date(s.created).toLocaleDateString("de-CH")}</small></span>
      <span class="status status-${s.status}">${statusLabel[s.status] || s.status}</span>
      ${s.status === "pending" ? `
        <button class="btn btn-primary btn-small" type="button" data-approve-swap="${s.id}">Genehmigen &amp; tauschen</button>
        <button class="btn btn-ghost btn-small" type="button" data-reject-swap="${s.id}">Ablehnen</button>` : ""}
      <button class="btn btn-ghost btn-small" type="button" data-delete-swap="${s.id}">Löschen</button>
    </div>`;
  }).join("");

  wrap.querySelectorAll("[data-approve-swap]").forEach(btn => btn.addEventListener("click", () => {
    const s = state.swaps.find(x => x.id === btn.dataset.approveSwap); if (!s) return;
    if (!assignmentById(s.fromId) || !assignmentById(s.toId)) { toast("Ein Dienst existiert nicht mehr."); return; }
    if (swapAssignments(s.fromId, s.toId)) {
      s.status = "approved"; saveState(); renderAll(); toast("Tausch genehmigt und ausgeführt ✓");
    }
  }));
  wrap.querySelectorAll("[data-reject-swap]").forEach(btn => btn.addEventListener("click", () => {
    const s = state.swaps.find(x => x.id === btn.dataset.rejectSwap); if (!s) return;
    s.status = "rejected"; saveState(); renderAll(); toast("Tauschanfrage abgelehnt");
  }));
  wrap.querySelectorAll("[data-delete-swap]").forEach(btn => btn.addEventListener("click", () => {
    state.swaps = state.swaps.filter(s => s.id !== btn.dataset.deleteSwap);
    saveState(); renderAll();
  }));
}

/* ================= Statistik ================= */
function countLoad() {
  const map = new Map(state.people.map(p => [p.id, { total: 0, weekends: 0 }]));
  for (const a of state.assignments) {
    if (!map.has(a.personId)) map.set(a.personId, { total: 0, weekends: 0 });
    const entry = map.get(a.personId);
    entry.total++;
    if (isWeekendISO(a.date)) entry.weekends++;
  }
  return map;
}

function renderStats() {
  const total = state.assignments.length;
  const conflicts = state.assignments.filter(hasConflict).length;
  const activePeople = state.people.filter(p => p.active).length;
  const pending = state.swaps.filter(s => s.status === "pending").length;
  document.getElementById("statsSummary").innerHTML = `
    <div class="stat-card"><div class="value">${total}</div><div class="label">Dienste gesamt</div></div>
    <div class="stat-card"><div class="value">${activePeople}</div><div class="label">Aktive Personen</div></div>
    <div class="stat-card"><div class="value">${conflicts}</div><div class="label">Konflikte</div></div>
    <div class="stat-card"><div class="value">${pending}</div><div class="label">Offene Tauschanfragen</div></div>`;

  const load = countLoad();
  const weightSum = state.people.filter(p => p.active).reduce((sum, p) => sum + p.weight, 0) || 1;
  const maxTotal = Math.max(1, ...state.people.map(p => load.get(p.id)?.total || 0));
  const body = document.getElementById("statsBody");
  if (!state.people.length) {
    body.innerHTML = '<tr><td colspan="6" class="muted">Noch keine Personen angelegt.</td></tr>';
    return;
  }
  body.innerHTML = state.people.map(p => {
    const entry = load.get(p.id) || { total: 0, weekends: 0 };
    const share = total ? Math.round(entry.total / total * 100) : 0;
    const target = p.active ? Math.round(p.weight / weightSum * 100) : 0;
    return `<tr>
      <td><span class="avatar" style="background:${esc(p.color)};width:26px;height:26px;font-size:.72rem">${esc(initials(p.name))}</span> <strong>${esc(p.name)}</strong>${p.active ? "" : ' <span class="muted">(inaktiv)</span>'}</td>
      <td>${entry.total}</td><td>${entry.weekends}</td><td>${share}%</td><td>${target}%</td>
      <td><div class="bar"><i style="width:${Math.round(entry.total / maxTotal * 100)}%;background:${esc(p.color)}"></i></div></td>
    </tr>`;
  }).join("");
}

/* ================= Einstellungen & Presets ================= */
function renderPresets() {
  const wrap = document.getElementById("presetGrid");
  wrap.innerHTML = PRESETS.map(p => `
    <button type="button" class="preset-card ${state.settings.preset === p.id ? "active" : ""}" data-preset="${p.id}">
      <span class="icon" aria-hidden="true">${p.icon}</span>
      <h4>${esc(p.name)}</h4><p>${esc(p.desc)}</p>
    </button>`).join("");
  wrap.querySelectorAll("[data-preset]").forEach(btn => btn.addEventListener("click", () => {
    const preset = PRESETS.find(p => p.id === btn.dataset.preset); if (!preset) return;
    state.settings = { ...state.settings, ...preset.settings, preset: preset.id };
    saveState(); renderAll();
    toast(`Preset „${preset.name}“ übernommen`);
  }));
}

function renderSettingsForm() {
  const s = state.settings;
  const set = (id, value) => { const el = document.getElementById(id); if (document.activeElement !== el) el.value = value; };
  const setCheck = (id, value) => { document.getElementById(id).checked = !!value; };
  set("setPeoplePerDay", s.peoplePerDay);
  set("setMinRest", s.minRestDays);
  set("setMaxPerPerson", s.maxPerPerson);
  set("setTheme", s.theme);
  setCheck("setWeekends", s.weekends);
  setCheck("setFairness", s.fairness);
  setCheck("setWeekendBalance", s.weekendBalance);
  setCheck("setAvoidConsecutive", s.avoidConsecutive);
}

function bindSettings() {
  const num = (id, key, min, max) => document.getElementById(id).addEventListener("change", e => {
    const v = Math.min(max, Math.max(min, Number(e.target.value) || min));
    state.settings[key] = v; e.target.value = v; saveState(); renderAll();
  });
  const check = (id, key) => document.getElementById(id).addEventListener("change", e => {
    state.settings[key] = e.target.checked; saveState(); renderAll();
  });
  num("setPeoplePerDay", "peoplePerDay", 1, 6);
  num("setMinRest", "minRestDays", 0, 14);
  num("setMaxPerPerson", "maxPerPerson", 0, 366);
  check("setWeekends", "weekends");
  check("setFairness", "fairness");
  check("setWeekendBalance", "weekendBalance");
  check("setAvoidConsecutive", "avoidConsecutive");
  document.getElementById("setTheme").addEventListener("change", e => {
    state.settings.theme = e.target.value; saveState(); applyTheme();
  });
}

/* ================= Automatische Planung ================= */
function autoPlan(startISO, endISO, overwrite) {
  const s = state.settings;
  const report = { assigned: 0, gaps: [], conflicts: [], relaxed: 0, keptLocked: 0, removed: 0 };
  const active = state.people.filter(p => p.active);
  if (!active.length) return { ...report, error: "Keine aktive Person vorhanden. Lege zuerst ein Team an." };
  if (endISO < startISO) return { ...report, error: "Das Enddatum liegt vor dem Startdatum." };

  if (overwrite) {
    const before = state.assignments.length;
    state.assignments = state.assignments.filter(a => a.locked || a.date < startISO || a.date > endISO);
    report.removed = before - state.assignments.length;
  }
  report.keptLocked = state.assignments.filter(a => a.locked && a.date >= startISO && a.date <= endISO).length;

  // Ausgangslast ausserhalb + fixierte Dienste einbeziehen (Fairness über den Zeitraum hinaus)
  const load = countLoad();
  const lastDuty = new Map();
  for (const a of state.assignments) {
    if (!lastDuty.has(a.personId) || a.date > lastDuty.get(a.personId)) lastDuty.set(a.personId, a.date);
  }
  const periodCount = new Map();
  for (const a of state.assignments) {
    if (a.date >= startISO && a.date <= endISO) periodCount.set(a.personId, (periodCount.get(a.personId) || 0) + 1);
  }

  const blockDays = Math.max(1, s.blockDays || 1);
  let blockPersonBySlot = new Map(); // slot -> personId für laufende Rotation
  let dayIndex = 0;

  for (let d = parseISO(startISO); iso(d) <= endISO; d = addDays(d, 1), dayIndex++) {
    const ds = iso(d);
    if (!isDutyDay(ds)) continue;
    if (dayIndex % blockDays === 0) blockPersonBySlot = new Map();

    for (let slot = 0; slot < s.peoplePerDay; slot++) {
      const existing = assignmentsOn(ds);
      if (existing.some(a => a.slot === slot)) continue;
      if (existing.length >= s.peoplePerDay) continue;
      const takenToday = new Set(existing.map(a => a.personId));

      const eligible = (respectRest, respectMax) => active.filter(p => {
        if (takenToday.has(p.id) || isBlocked(p.id, ds)) return false;
        if (respectMax && s.maxPerPerson > 0 && (periodCount.get(p.id) || 0) >= s.maxPerPerson) return false;
        if (respectRest && s.minRestDays > 0) {
          const last = lastDuty.get(p.id);
          // Innerhalb einer Rotation (Block) sind Folgetage erlaubt.
          const inBlock = blockDays > 1 && blockPersonBySlot.get(slot) === p.id;
          if (last && !inBlock && diffDays(ds, last) <= s.minRestDays && last < ds) return false;
        }
        return true;
      });

      let candidates = eligible(true, true);
      let relaxed = false;
      if (!candidates.length) { candidates = eligible(false, true); relaxed = true; }
      if (!candidates.length) { candidates = eligible(false, false); relaxed = true; }
      if (!candidates.length) { report.gaps.push(ds); continue; }
      if (relaxed) report.relaxed++;

      const score = p => {
        const entry = load.get(p.id) || { total: 0, weekends: 0 };
        let value = s.fairness ? entry.total / (p.weight / 100) : entry.total;
        if (s.weekendBalance && isWeekendISO(ds)) value += entry.weekends * 1.5 / (p.weight / 100);
        if (blockDays > 1 && blockPersonBySlot.get(slot) === p.id) value -= 1000; // Rotation fortsetzen
        if (s.avoidConsecutive && blockDays === 1) {
          const last = lastDuty.get(p.id);
          if (last && diffDays(ds, last) === 1) value += 3;
        }
        return value + Math.random() * 0.01; // Gleichstände leicht mischen
      };
      candidates.sort((a, b) => score(a) - score(b));
      const chosen = candidates[0];

      state.assignments.push({ id: uid(), date: ds, personId: chosen.id, slot, locked: false });
      takenToday.add(chosen.id);
      if (blockDays > 1) blockPersonBySlot.set(slot, chosen.id);
      const entry = load.get(chosen.id) || { total: 0, weekends: 0 };
      entry.total++; if (isWeekendISO(ds)) entry.weekends++;
      load.set(chosen.id, entry);
      lastDuty.set(chosen.id, ds);
      periodCount.set(chosen.id, (periodCount.get(chosen.id) || 0) + 1);
      report.assigned++;
    }
  }

  report.conflicts = state.assignments
    .filter(a => a.date >= startISO && a.date <= endISO && hasConflict(a))
    .map(a => `${fmtDate(a.date)}: ${personById(a.personId)?.name || "?"} (Sperrtag/doppelt)`);
  saveState();
  return report;
}

function openAutoPlan() {
  const preset = PRESETS.find(p => p.id === state.settings.preset);
  document.getElementById("autoPlanPresetInfo").textContent =
    `Aktives Preset: ${preset ? preset.name : "Benutzerdefiniert"} · ${state.settings.peoplePerDay} Person(en) pro Tag · Ruhezeit ${state.settings.minRestDays} Tag(e)`;
  const today = new Date();
  const start = document.getElementById("autoStart"), end = document.getElementById("autoEnd");
  if (!start.value) start.value = iso(startOfMonth(today));
  if (!end.value) end.value = iso(addDays(startOfMonth(today), 55)); // ca. 8 Wochen
  document.getElementById("autoReport").hidden = true;
  document.getElementById("autoPlanDialog").showModal();
}

/* ================= Export / Import ================= */
function download(filename, content, type = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const sortedAssignments = () => [...state.assignments].sort((a, b) => a.date.localeCompare(b.date) || a.slot - b.slot);

function exportCSV() {
  const rows = [["Datum", "Wochentag", "Person", "Rolle", "Dienst", "Fixiert", "Konflikt"]];
  for (const a of sortedAssignments()) {
    const p = personById(a.personId);
    rows.push([a.date, parseISO(a.date).toLocaleDateString("de-CH", { weekday: "long" }),
      p ? p.name : "", p?.role || "", slotLabel(a.slot), a.locked ? "ja" : "nein", hasConflict(a) ? "ja" : "nein"]);
  }
  const csv = "﻿" + rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\r\n");
  download("pikett-plan.csv", csv, "text/csv;charset=utf-8");
}
function exportICS() {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Pikett-Planungsapp//DE", "CALSCALE:GREGORIAN"];
  for (const a of sortedAssignments()) {
    const p = personById(a.personId);
    const start = a.date.replace(/-/g, "");
    const end = iso(addDays(parseISO(a.date), 1)).replace(/-/g, "");
    lines.push("BEGIN:VEVENT", `UID:${a.id}@pikett-planungsapp`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${end}`,
      `SUMMARY:Pikett: ${p ? p.name : "?"} (${slotLabel(a.slot)})`, "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  download("pikett-plan.ics", lines.join("\r\n"), "text/calendar;charset=utf-8");
}
function exportText() {
  const lines = ["Pikett-Plan", "===========", ""];
  let current = "";
  for (const a of sortedAssignments()) {
    if (a.date !== current) { current = a.date; lines.push("", fmtDateLong(a.date)); }
    const p = personById(a.personId);
    lines.push(`  - ${slotLabel(a.slot)}: ${p ? p.name : "?"}${a.locked ? " (fixiert)" : ""}${hasConflict(a) ? "  ⚠️ Konflikt" : ""}`);
  }
  if (!state.assignments.length) lines.push("Keine Dienste geplant.");
  download("pikett-plan.txt", lines.join("\n"));
}
function exportJSON() {
  download("pikett-backup.json", JSON.stringify(state, null, 2), "application/json;charset=utf-8");
}
function importJSON(file) {
  file.text().then(text => {
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed.people) || !Array.isArray(parsed.assignments)) throw new Error("Ungültiges Format");
    if (!confirm("Import ersetzt alle aktuellen Daten. Fortfahren?")) return;
    const base = defaultState();
    state = {
      people: parsed.people, assignments: parsed.assignments,
      blocks: Array.isArray(parsed.blocks) ? parsed.blocks : [],
      swaps: Array.isArray(parsed.swaps) ? parsed.swaps : [],
      settings: { ...base.settings, ...(parsed.settings || {}) },
    };
    selectedDate = null; selectedPersonId = null; selectedAssignmentId = null;
    saveState(); renderAll(); toast("Backup importiert ✓");
  }).catch(() => toast("Import fehlgeschlagen: keine gültige Pikett-JSON-Datei."));
}

/* ================= Beispielteam & Reset ================= */
function loadSample() {
  if ((state.people.length || state.assignments.length) &&
      !confirm("Beispielteam laden ersetzt alle aktuellen Daten. Fortfahren?")) return;
  const samplePeople = [
    ["Anna Beispiel", "Technik", 100], ["Ben Beispiel", "Technik", 100],
    ["Clara Beispiel", "Support", 80], ["David Beispiel", "Support", 100],
    ["Elena Beispiel", "Leitung", 60], ["Finn Beispiel", "Technik", 100],
  ].map(([name, role, weight], i) => ({
    id: uid() + i, name, role, weight, active: true, color: COLORS[i % COLORS.length],
  }));
  const today = new Date();
  const monday = addDays(today, -((today.getDay() + 6) % 7));
  state = {
    people: samplePeople,
    assignments: [],
    blocks: [
      { id: uid(), personId: samplePeople[0].id, start: iso(addDays(monday, 14)), end: iso(addDays(monday, 20)), reason: "Ferien", note: "Beispiel" },
      { id: uid(), personId: samplePeople[3].id, start: iso(addDays(monday, 7)), end: iso(addDays(monday, 8)), reason: "Wunschfrei", note: "Beispiel" },
    ],
    swaps: [],
    settings: { ...DEFAULT_SETTINGS },
  };
  saveState();
  const report = autoPlan(iso(monday), iso(addDays(monday, 55)), true);
  selectedDate = iso(today); viewMonth = startOfMonth(today);
  renderAll();
  toast(`Beispielteam geladen und ${report.assigned} Diensttage automatisch geplant ✓`);
}

function resetAll() {
  if (!confirm("Wirklich alle Daten löschen?\nPersonen, Dienste, Sperrtage, Tauschanfragen und Einstellungen gehen verloren.")) return;
  if (!confirm("Letzte Sicherheit: Alle Daten unwiderruflich zurücksetzen?")) return;
  state = defaultState();
  selectedDate = null; selectedPersonId = null; selectedAssignmentId = null;
  saveState(); renderAll(); toast("Alle Daten zurückgesetzt");
}

/* ================= Initialisierung ================= */
function switchTab(name) {
  document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t.dataset.tab === name));
  document.querySelectorAll(".tab-panel").forEach(p => p.classList.toggle("active", p.id === `panel-${name}`));
}

function init() {
  document.querySelectorAll(".tab").forEach(t => t.addEventListener("click", () => switchTab(t.dataset.tab)));
  document.querySelectorAll("[data-goto]").forEach(btn => btn.addEventListener("click", () => switchTab(btn.dataset.goto)));

  document.getElementById("prevMonthBtn").addEventListener("click", () => {
    viewMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() - 1, 1); renderCalendar();
  });
  document.getElementById("nextMonthBtn").addEventListener("click", () => {
    viewMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 1); renderCalendar();
  });
  document.getElementById("todayBtn").addEventListener("click", () => {
    viewMonth = startOfMonth(new Date()); selectedDate = iso(new Date()); renderAll();
  });
  document.getElementById("monthViewBtn").addEventListener("click", () => { viewMode = "month"; renderCalendar(); });
  document.getElementById("listViewBtn").addEventListener("click", () => { viewMode = "list"; renderCalendar(); });

  document.getElementById("themeToggle").addEventListener("click", () => {
    const order = ["auto", "light", "dark"];
    const next = order[(order.indexOf(state.settings.theme) + 1) % order.length];
    state.settings.theme = next; saveState(); applyTheme(); renderSettingsForm();
    toast(`Design: ${{ auto: "Automatisch", light: "Hell", dark: "Dunkel" }[next]}`);
  });

  ["loadSampleBtn", "loadSampleBtn2", "loadSampleBtn3"].forEach(id =>
    document.getElementById(id)?.addEventListener("click", loadSample));
  document.getElementById("resetBtn").addEventListener("click", resetAll);

  document.getElementById("personForm").addEventListener("submit", e => {
    e.preventDefault();
    const id = document.getElementById("personId").value;
    const data = {
      name: document.getElementById("personName").value.trim(),
      role: document.getElementById("personRole").value.trim(),
      color: document.getElementById("personColor").value,
      weight: Math.min(200, Math.max(10, Number(document.getElementById("personWeight").value) || 100)),
      active: document.getElementById("personActive").checked,
    };
    if (!data.name) return;
    if (id) { Object.assign(personById(id), data); toast(`${data.name} aktualisiert ✓`); }
    else { state.people.push({ id: uid(), ...data }); toast(`${data.name} hinzugefügt ✓`); }
    saveState(); resetPersonForm(); renderAll();
  });
  document.getElementById("personCancelBtn").addEventListener("click", resetPersonForm);

  document.getElementById("blockForm").addEventListener("submit", e => {
    e.preventDefault();
    const personId = document.getElementById("blockPerson").value;
    const start = document.getElementById("blockStart").value;
    const end = document.getElementById("blockEnd").value;
    if (!personId) { toast("Bitte zuerst eine Person anlegen."); return; }
    if (!start || !end || end < start) { toast("Bitte gültigen Zeitraum wählen (Von ≤ Bis)."); return; }
    state.blocks.push({
      id: uid(), personId, start, end,
      reason: document.getElementById("blockReason").value,
      note: document.getElementById("blockNote").value.trim(),
    });
    saveState(); e.target.reset(); renderAll();
    toast(`Sperrtage für ${personById(personId)?.name || ""} gespeichert ✓`);
  });

  document.getElementById("swapForm").addEventListener("submit", e => {
    e.preventDefault();
    const fromId = document.getElementById("swapFrom").value;
    const toId = document.getElementById("swapTo").value;
    if (!fromId || !toId) { toast("Es braucht zwei Dienste für einen Tausch."); return; }
    if (fromId === toId) { toast("Bitte zwei verschiedene Dienste wählen."); return; }
    const a = assignmentById(fromId), b = assignmentById(toId);
    if (a.personId === b.personId) { toast("Beide Dienste gehören derselben Person."); return; }
    state.swaps.push({
      id: uid(), fromId, toId, status: "pending", created: Date.now(),
      note: document.getElementById("swapNote").value.trim(),
    });
    saveState(); document.getElementById("swapNote").value = ""; renderAll();
    toast("Tauschanfrage erstellt ✓");
  });

  document.querySelectorAll("[data-export]").forEach(btn => btn.addEventListener("click", () => {
    ({ csv: exportCSV, ics: exportICS, txt: exportText, json: exportJSON })[btn.dataset.export]?.();
    toast("Export heruntergeladen ✓");
  }));
  document.getElementById("importJsonInput").addEventListener("change", e => {
    if (e.target.files[0]) importJSON(e.target.files[0]);
    e.target.value = "";
  });

  const dialog = document.getElementById("autoPlanDialog");
  document.getElementById("openAutoPlanBtn").addEventListener("click", openAutoPlan);
  document.getElementById("closeAutoPlanBtn").addEventListener("click", () => dialog.close());
  document.getElementById("cancelAutoPlanBtn").addEventListener("click", () => dialog.close());
  document.getElementById("autoPlanForm").addEventListener("submit", e => {
    e.preventDefault();
    const start = document.getElementById("autoStart").value;
    const end = document.getElementById("autoEnd").value;
    const overwrite = document.getElementById("autoOverwrite").checked;
    const report = autoPlan(start, end, overwrite);
    const box = document.getElementById("autoReport");
    box.hidden = false;
    if (report.error) { box.innerHTML = `⚠️ ${esc(report.error)}`; return; }
    const uniqueGaps = [...new Set(report.gaps)];
    box.innerHTML = `<strong>Ergebnis:</strong> ${report.assigned} Dienste geplant
      ${report.removed ? `· ${report.removed} alte ersetzt` : ""}
      ${report.keptLocked ? `· ${report.keptLocked} fixierte respektiert` : ""}
      ${report.relaxed ? `· ${report.relaxed}× Regeln gelockert (Ruhezeit/Maximum)` : ""}
      ${uniqueGaps.length ? `<br>⚠️ Unbesetzt an ${uniqueGaps.length} Tag(en): ${uniqueGaps.slice(0, 10).map(fmtDate).join(", ")}${uniqueGaps.length > 10 ? " …" : ""}` : "<br>✅ Alle Diensttage besetzt."}
      ${report.conflicts.length ? `<br>⚠️ Konflikte:<ul>${report.conflicts.slice(0, 10).map(c => `<li>${esc(c)}</li>`).join("")}</ul>` : ""}`;
    renderAll();
    toast(`Auto-Planung fertig: ${report.assigned} Dienste ✓`);
  });

  bindSettings();
  resetPersonForm();
  renderAll();
}

document.addEventListener("DOMContentLoaded", init);
