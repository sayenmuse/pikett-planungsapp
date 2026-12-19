"use strict";
/* Pikett-Planungsapp – statisch, ohne Build-Schritt.
   Login + gemeinsame Team-Datenbank über Supabase (config.js), Realtime-Sync.
   localStorage dient nur noch als Cache/Offline-Fallback und fürs Theme. */

const STORAGE_KEY = "pikett-planungsapp-v1";       // alter lokaler Stand (nur noch Cache-Quelle)
const CACHE_KEY = "pikett-planungsapp-cache-v1";   // letzter DB-Stand pro Team
const THEME_KEY = "pikett-planungsapp-theme";
const TEAM_KEY = "pikett-planungsapp-team";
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

let state = defaultState();
let viewMonth = startOfMonth(new Date());
let viewMode = "month";
let selectedDate = null;
let selectedPersonId = null;      // für Antippen-Zuweisen (Touch)
let selectedAssignmentId = null;  // für Antippen-Tauschen/-Verschieben (Touch)
let toastTimer = null;

function defaultState() {
  return { people: [], assignments: [], blocks: [], swaps: [], settings: { ...DEFAULT_SETTINGS } };
}
function localTheme() {
  try { return localStorage.getItem(THEME_KEY) || "auto"; } catch { return "auto"; }
}
// saveState() wird nach jeder Änderung aufgerufen: Cache schreiben und
// die Differenz zur Datenbank synchronisieren (siehe Sync-Engine unten).
function saveState() {
  try { localStorage.setItem(THEME_KEY, state.settings.theme || "auto"); } catch {}
  cacheState();
  scheduleSync();
}
function cacheState() {
  if (!currentTeam) return;
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ teamId: currentTeam.id, state })); } catch {}
}
function loadCachedState(teamId) {
  try {
    const parsed = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    if (parsed && parsed.teamId === teamId && parsed.state) return parsed.state;
  } catch {}
  return null;
}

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
function uid() {
  if (crypto?.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === "x" ? r : (r & 0x3 | 0x8)).toString(16);
  });
}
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
  renderMembers();
  applyRoleUI();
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
  return `<div class="${classes}" draggable="${isAdmin()}" data-assignment-id="${a.id}" style="background:${esc(color)}" title="${esc(title)}">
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
      draggable="${p.active && isAdmin()}" data-person-id="${p.id}" title="${esc(p.name)}${p.role ? " · " + esc(p.role) : ""} · Pensum ${p.weight}%">
      <span class="avatar" style="background:${esc(p.color)}">${esc(initials(p.name))}</span>
      <span>${esc(p.name)}</span><small>${p.weight}%${p.active ? "" : " · inaktiv"}</small>
    </button>`).join("");
  wrap.querySelectorAll(".person-pill").forEach(el => {
    el.addEventListener("dragstart", e => {
      e.dataTransfer.setData("text/plain", JSON.stringify({ type: "person", id: el.dataset.personId }));
      e.dataTransfer.effectAllowed = "copy";
    });
    el.addEventListener("click", () => {
      if (!isAdmin()) { toast("Nur Admins können Dienste zuweisen. Du kannst eigene Sperrtage und Tauschanfragen pflegen."); return; }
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
      ${isAdmin() ? `<button class="btn btn-ghost btn-small" type="button" data-lock="${a.id}" title="Fixierte Dienste werden von der Auto-Planung nicht ersetzt">${a.locked ? "🔒 Fixiert" : "🔓 Fixieren"}</button>
      <button class="btn btn-ghost btn-small" type="button" data-remove="${a.id}">Entfernen</button>` : ""}
    </div>`;
  }).join("");

  if (available.length && isAdmin()) {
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
  } else if (!isAdmin()) {
    html += '<p class="muted small">Als Mitglied kannst du den Plan ansehen, eigene Sperrtage eintragen und Tauschanfragen erstellen.</p>';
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
  if (!requireAdmin()) return;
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
  if (!requireAdmin()) return;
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

async function swapAssignments(idA, idB, announce = false) {
  if (!requireAdmin()) return false;
  const a = assignmentById(idA), b = assignmentById(idB);
  if (!a || !b) return false;
  const problem = swapProblem(a, b);
  if (problem && !confirm(`Tausch erzeugt einen Konflikt:\n${problem}\n\nTrotzdem tauschen?`)) {
    renderAll(); return false;
  }
  // Atomar in der Datenbank tauschen (RPC, siehe supabase/schema.sql),
  // damit Unique-Constraints auch bei Diensten am selben Tag nicht verletzt werden.
  const { error } = await supabaseClient.rpc("swap_assignments", { p_a: idA, p_b: idB });
  if (error) {
    // Fallback, falls die RPC noch nicht eingespielt ist:
    [a.personId, b.personId] = [b.personId, a.personId];
    saveState(); renderAll();
    toast("Tausch lokal ausgeführt – Datenbank meldet: " + translateDbError(error));
    return true;
  }
  [a.personId, b.personId] = [b.personId, a.personId];
  markSyncedAssignments([a, b]);
  cacheState(); renderAll();
  if (announce) toast("Dienste getauscht ✓");
  logActivity("swap_direct", { a: idA, b: idB });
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
      ${isAdmin() ? `<div class="row gap">
        <button class="btn btn-secondary btn-small" type="button" data-edit-person="${p.id}">Bearbeiten</button>
        <button class="btn btn-ghost btn-small" type="button" data-toggle-person="${p.id}">${p.active ? "Deaktivieren" : "Aktivieren"}</button>
        <button class="btn btn-ghost btn-small" type="button" data-delete-person="${p.id}">Löschen</button>
      </div>` : ""}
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
  const selectable = isAdmin() ? state.people : state.people.filter(p => p.id === myPersonId());
  select.innerHTML = selectable.length
    ? selectable.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join("")
    : `<option value="">${isAdmin() ? "– zuerst Personen anlegen –" : "– Login noch nicht mit einer Person verknüpft –"}</option>`;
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
      ${(isAdmin() || b.personId === myPersonId()) ? `<button class="btn btn-ghost btn-small" type="button" data-delete-block="${b.id}">Löschen</button>` : ""}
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
  const fromList = isAdmin() ? sorted : sorted.filter(a => a.personId === myPersonId());
  const options = sorted.length
    ? sorted.map(a => `<option value="${a.id}">${esc(assignmentOptionLabel(a))}</option>`).join("")
    : '<option value="">– keine Dienste vorhanden –</option>';
  const fromOptions = fromList.length
    ? fromList.map(a => `<option value="${a.id}">${esc(assignmentOptionLabel(a))}</option>`).join("")
    : `<option value="">${isAdmin() ? "– keine Dienste vorhanden –" : "– keine eigenen Dienste (Verknüpfung fehlt?) –"}</option>`;
  const fromSel = document.getElementById("swapFrom"), toSel = document.getElementById("swapTo");
  const [fv, tv] = [fromSel.value, toSel.value];
  fromSel.innerHTML = fromOptions; toSel.innerHTML = options;
  if (fv) fromSel.value = fv;
  if (tv) toSel.value = tv; else if (sorted.length > 1) toSel.selectedIndex = 1;

  const wrap = document.getElementById("swapsList");
  if (!state.swaps.length) {
    wrap.innerHTML = '<p class="muted">Keine Tauschanfragen. Erstelle oben eine Anfrage oder tausche direkt im Kalender per Drag & Drop bzw. Antippen.</p>';
    return;
  }
  const statusLabel = { pending: "Offen", approved: "Genehmigt", rejected: "Abgelehnt", cancelled: "Zurückgezogen" };
  wrap.innerHTML = [...state.swaps].reverse().map(s => {
    const a = assignmentById(s.fromId), b = assignmentById(s.toId);
    return `<div class="stack-row">
      <span class="grow"><strong>${a ? esc(assignmentOptionLabel(a)) : "(Dienst gelöscht)"}</strong>
        ⇄ <strong>${b ? esc(assignmentOptionLabel(b)) : "(Dienst gelöscht)"}</strong><br>
        <small class="muted">${s.note ? esc(s.note) + " · " : ""}erstellt am ${new Date(s.created).toLocaleDateString("de-CH")}</small></span>
      <span class="status status-${s.status}">${statusLabel[s.status] || s.status}</span>
      ${s.status === "pending" && isAdmin() ? `
        <button class="btn btn-primary btn-small" type="button" data-approve-swap="${s.id}">Genehmigen &amp; tauschen</button>
        <button class="btn btn-ghost btn-small" type="button" data-reject-swap="${s.id}">Ablehnen</button>` : ""}
      ${s.status === "pending" && !isAdmin() && s.requestedBy === currentUser?.id ? `
        <button class="btn btn-ghost btn-small" type="button" data-cancel-swap="${s.id}">Zurückziehen</button>` : ""}
      ${(isAdmin() || (s.status === "pending" && s.requestedBy === currentUser?.id)) ? `
        <button class="btn btn-ghost btn-small" type="button" data-delete-swap="${s.id}">Löschen</button>` : ""}
    </div>`;
  }).join("");

  wrap.querySelectorAll("[data-approve-swap]").forEach(btn => btn.addEventListener("click", async () => {
    const s = state.swaps.find(x => x.id === btn.dataset.approveSwap); if (!s) return;
    if (!assignmentById(s.fromId) || !assignmentById(s.toId)) { toast("Ein Dienst existiert nicht mehr."); return; }
    const a = assignmentById(s.fromId), b = assignmentById(s.toId);
    const problem = swapProblem(a, b);
    if (problem && !confirm(`Tausch erzeugt einen Konflikt:\n${problem}\n\nTrotzdem genehmigen?`)) return;
    btn.disabled = true;
    const { error } = await supabaseClient.rpc("approve_swap", { p_swap_id: s.id });
    if (error) { btn.disabled = false; toast("Genehmigung fehlgeschlagen: " + translateDbError(error)); return; }
    await reloadTeamData();
    toast("Tausch genehmigt und ausgeführt ✓");
  }));
  wrap.querySelectorAll("[data-reject-swap]").forEach(btn => btn.addEventListener("click", () => {
    const s = state.swaps.find(x => x.id === btn.dataset.rejectSwap); if (!s) return;
    s.status = "rejected"; s.decidedBy = currentUser?.id || null; s.decidedAt = new Date().toISOString();
    saveState(); renderAll(); toast("Tauschanfrage abgelehnt");
  }));
  wrap.querySelectorAll("[data-cancel-swap]").forEach(btn => btn.addEventListener("click", () => {
    const s = state.swaps.find(x => x.id === btn.dataset.cancelSwap); if (!s) return;
    s.status = "cancelled"; saveState(); renderAll(); toast("Tauschanfrage zurückgezogen");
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
    if (!requireAdmin()) return;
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
    if (!isAdmin()) { renderSettingsForm(); return; }
    const v = Math.min(max, Math.max(min, Number(e.target.value) || min));
    state.settings[key] = v; e.target.value = v; saveState(); renderAll();
  });
  const check = (id, key) => document.getElementById(id).addEventListener("change", e => {
    if (!isAdmin()) { renderSettingsForm(); return; }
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
    state.settings.theme = e.target.value;
    try { localStorage.setItem(THEME_KEY, e.target.value); } catch {}
    applyTheme();
  });
}

/* ================= Automatische Planung ================= */
function autoPlan(startISO, endISO, overwrite) {
  if (!isAdmin()) return { assigned: 0, gaps: [], conflicts: [], relaxed: 0, keptLocked: 0, removed: 0, error: "Nur Admins können die automatische Planung ausführen." };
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
  if (!requireAdmin()) return;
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
  if (!requireAdmin()) return;
  file.text().then(text => {
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed.people) || !Array.isArray(parsed.assignments)) throw new Error("Ungültiges Format");
    if (!confirm("Import ersetzt alle aktuellen Team-Daten in der Datenbank. Fortfahren?")) return;
    const base = defaultState();
    const idMap = new Map();
    const newId = old => { if (!idMap.has(old)) idMap.set(old, uid()); return idMap.get(old); };
    const people = parsed.people.map(p => ({ ...p, id: newId(p.id) }));
    const personIds = new Set(people.map(p => p.id));
    const assignments = parsed.assignments
      .map(a => ({ ...a, id: newId(a.id), personId: newId(a.personId) }))
      .filter(a => personIds.has(a.personId));
    const assignmentIds = new Set(assignments.map(a => a.id));
    state = {
      people, assignments,
      blocks: (Array.isArray(parsed.blocks) ? parsed.blocks : [])
        .map(b => ({ ...b, id: newId(b.id), personId: newId(b.personId) }))
        .filter(b => personIds.has(b.personId)),
      swaps: (Array.isArray(parsed.swaps) ? parsed.swaps : [])
        .map(sw => ({ ...sw, id: newId(sw.id), fromId: newId(sw.fromId), toId: newId(sw.toId),
                      status: "pending", decidedBy: null, decidedAt: null, // RLS: Insert nur als pending
                      created: sw.created ? new Date(sw.created).toISOString() : new Date().toISOString(),
                      requestedBy: currentUser?.id || null }))
        .filter(sw => assignmentIds.has(sw.fromId) && assignmentIds.has(sw.toId)),
      settings: { ...base.settings, ...(parsed.settings || {}), theme: state.settings.theme },
    };
    selectedDate = null; selectedPersonId = null; selectedAssignmentId = null;
    saveState(); renderAll(); toast("Backup importiert und wird synchronisiert ✓");
    logActivity("import", {});
  }).catch(() => toast("Import fehlgeschlagen: keine gültige Pikett-JSON-Datei."));
}

/* ================= Beispielteam & Reset ================= */
function loadSample() {
  if (!requireAdmin()) return;
  if ((state.people.length || state.assignments.length) &&
      !confirm("Beispielteam laden ersetzt alle aktuellen Team-Daten in der Datenbank. Fortfahren?")) return;
  const samplePeople = [
    ["Anna Beispiel", "Technik", 100], ["Ben Beispiel", "Technik", 100],
    ["Clara Beispiel", "Support", 80], ["David Beispiel", "Support", 100],
    ["Elena Beispiel", "Leitung", 60], ["Finn Beispiel", "Technik", 100],
  ].map(([name, role, weight], i) => ({
    id: uid(), name, role, weight, active: true, color: COLORS[i % COLORS.length],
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
    settings: { ...DEFAULT_SETTINGS, theme: state.settings.theme },
  };
  saveState();
  const report = autoPlan(iso(monday), iso(addDays(monday, 55)), true);
  selectedDate = iso(today); viewMonth = startOfMonth(today);
  renderAll();
  toast(`Beispielteam geladen und ${report.assigned} Diensttage automatisch geplant ✓`);
}

function resetAll() {
  if (!requireAdmin()) return;
  if (!confirm("Wirklich alle Team-Daten löschen?\nPersonen, Dienste, Sperrtage und Tauschanfragen dieses Teams werden in der Datenbank gelöscht.")) return;
  if (!confirm("Letzte Sicherheit: Alle Team-Daten unwiderruflich zurücksetzen?")) return;
  state = { ...defaultState(), settings: { ...DEFAULT_SETTINGS, theme: state.settings.theme } };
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
    state.settings.theme = next;
    try { localStorage.setItem(THEME_KEY, next); } catch {}
    applyTheme(); renderSettingsForm();
    toast(`Design: ${{ auto: "Automatisch", light: "Hell", dark: "Dunkel" }[next]}`);
  });

  ["loadSampleBtn", "loadSampleBtn2", "loadSampleBtn3"].forEach(id =>
    document.getElementById(id)?.addEventListener("click", loadSample));
  document.getElementById("resetBtn").addEventListener("click", resetAll);

  document.getElementById("personForm").addEventListener("submit", e => {
    e.preventDefault();
    if (!requireAdmin()) return;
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
    if (!personId) { toast(isAdmin() ? "Bitte zuerst eine Person anlegen." : "Dein Login ist noch nicht mit einer Person verknüpft – bitte Admin um Verknüpfung bitten."); return; }
    if (!isAdmin() && personId !== myPersonId()) { toast("Du kannst nur eigene Sperrtage eintragen."); return; }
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
    if (!isAdmin() && a.personId !== myPersonId()) {
      toast("Als Mitglied kannst du nur für deine eigenen Dienste Tauschanfragen erstellen."); return;
    }
    state.swaps.push({
      id: uid(), fromId, toId, status: "pending", created: new Date().toISOString(),
      requestedBy: currentUser?.id || null,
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
    if (!report.error) logActivity("auto_plan", { start, end, assigned: report.assigned });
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
  bindAuthUI();
  state.settings.theme = localTheme();
  applyTheme();
  initAuth();
}

document.addEventListener("DOMContentLoaded", init);

/* ================= Login, Team & Supabase-Sync ================= */
let supabaseClient = null;
let currentUser = null;
let currentProfile = null;
let memberships = [];        // [{team_id, role, person_id, teams:{id,name,invite_code}}]
let currentTeam = null;      // {id, name, invite_code, role, person_id}
let teamMembers = [];        // team_members des aktiven Teams
let profilesById = new Map();
let snapshot = null;         // letzter mit der DB abgeglichener Stand (DB-Zeilen)
let syncTimer = null, syncing = false, syncRetryTimer = null;
let realtimeChannel = null, reloadTimer = null, reloadPending = false;
let passwordRecovery = false;
let handlingSession = false;

const isAdmin = () => currentTeam?.role === "admin";
const myPersonId = () => currentTeam?.person_id || null;
function requireAdmin() {
  if (isAdmin()) return true;
  toast("Nur Admins dürfen das. Als Mitglied kannst du eigene Sperrtage und Tauschanfragen pflegen.");
  return false;
}
function appRedirectUrl() {
  return location.origin + location.pathname;
}
function configReady() {
  const c = window.PIKETT_CONFIG || {};
  return !!(c.SUPABASE_URL && c.SUPABASE_PUBLISHABLE_KEY
    && !c.SUPABASE_PUBLISHABLE_KEY.includes("HIER_")
    && !c.SUPABASE_URL.includes("DEIN-PROJEKT"));
}
function translateDbError(error) {
  const msg = String(error?.message || error || "Unbekannter Fehler");
  const map = [
    [/Invalid login credentials/i, "E-Mail oder Passwort ist falsch."],
    [/Email not confirmed/i, "Bitte bestätige zuerst deine E-Mail über den Link in der Bestätigungs-Mail."],
    [/User already registered/i, "Für diese E-Mail gibt es bereits ein Konto – bitte melde dich an."],
    [/Password should be at least/i, "Das Passwort ist zu kurz (mind. 6 Zeichen)."],
    [/rate limit|too many/i, "Zu viele Versuche – bitte warte kurz und versuche es erneut."],
    [/Ungültiger Einladungscode/i, "Ungültiger Einladungscode. Bitte prüfe den Code und versuche es erneut."],
    [/Kein Benutzer mit dieser E-Mail/i, "Kein Benutzer mit dieser E-Mail gefunden – die Person muss sich zuerst einmal in der App anmelden."],
    [/Nur Admins/i, "Nur Admins dürfen das."],
    [/row-level security|permission denied/i, "Keine Berechtigung für diese Aktion (Rollenregel der Datenbank)."],
    [/duplicate key|unique constraint/i, "Das existiert bereits (z. B. Dienst doppelt am selben Tag)."],
    [/Failed to fetch|NetworkError/i, "Keine Verbindung zur Datenbank – bist du online?"],
  ];
  for (const [re, text] of map) if (re.test(msg)) return text;
  return msg;
}
function setSyncStatus(kind, text) {
  const el = document.getElementById("syncStatus");
  if (!el) return;
  el.hidden = !currentUser;
  el.className = "sync-status " + kind;
  el.textContent = text;
}
function showView(view) {
  document.getElementById("authView").hidden = view !== "auth";
  document.getElementById("teamGateView").hidden = view !== "gate";
  document.getElementById("appView").hidden = view !== "app";
  document.getElementById("userBar").hidden = !currentUser;
  if (!currentUser) document.getElementById("syncStatus").hidden = true;
}
function authMessage(text, kind = "info") {
  const el = document.getElementById("authMessage");
  el.hidden = !text;
  el.className = "banner " + (kind === "error" ? "banner-error" : kind === "success" ? "banner-success" : "banner-info");
  el.textContent = text || "";
}
function setBusy(btnId, busy, busyText) {
  const btn = document.getElementById(btnId);
  if (!btn) return;
  if (busy) { btn.dataset.label = btn.textContent; btn.textContent = busyText; btn.disabled = true; }
  else { btn.textContent = btn.dataset.label || btn.textContent; btn.disabled = false; }
}

/* ---------- Feld-Mapping App <-> Datenbank ---------- */
const peopleToRows = () => state.people.map(p => ({
  id: p.id, team_id: currentTeam.id, name: p.name, role: p.role || "",
  weight: p.weight, active: !!p.active, color: p.color,
}));
const assignmentsToRows = () => state.assignments.map(a => ({
  id: a.id, team_id: currentTeam.id, person_id: a.personId,
  date: a.date, slot: a.slot, locked: !!a.locked,
}));
const blocksToRows = () => state.blocks.map(b => ({
  id: b.id, team_id: currentTeam.id, person_id: b.personId,
  start_date: b.start, end_date: b.end, reason: b.reason, note: b.note || "",
}));
const swapsToRows = () => state.swaps.map(s => ({
  id: s.id, team_id: currentTeam.id,
  from_assignment_id: s.fromId, to_assignment_id: s.toId,
  status: s.status, note: s.note || "",
  requested_by: s.requestedBy || currentUser?.id || null,
  decided_by: s.decidedBy || null, decided_at: s.decidedAt || null,
}));
function settingsToRow() {
  const s = state.settings;
  return {
    team_id: currentTeam.id, preset: s.preset, people_per_day: s.peoplePerDay,
    weekends: !!s.weekends, min_rest_days: s.minRestDays, max_per_person: s.maxPerPerson,
    fairness: !!s.fairness, weekend_balance: !!s.weekendBalance,
    avoid_consecutive: !!s.avoidConsecutive, block_days: s.blockDays,
    only_weekends: !!s.onlyWeekends, weekdays_only: !!s.weekdaysOnly,
    // theme bleibt lokal pro Browser/Gerät
  };
}
function currentRows() {
  return {
    people: peopleToRows(), assignments: assignmentsToRows(),
    blocks: blocksToRows(), swaps: swapsToRows(), settings: settingsToRow(),
  };
}
function rowsToState(people, assignments, blocks, swaps, settingsRow) {
  const theme = state.settings.theme || localTheme();
  return {
    people: people.map(p => ({ id: p.id, name: p.name, role: p.role || "", weight: p.weight, active: p.active, color: p.color })),
    assignments: assignments.map(a => ({ id: a.id, date: a.date, personId: a.person_id, slot: a.slot, locked: a.locked })),
    blocks: blocks.map(b => ({ id: b.id, personId: b.person_id, start: b.start_date, end: b.end_date, reason: b.reason, note: b.note || "" })),
    swaps: swaps.map(s => ({
      id: s.id, fromId: s.from_assignment_id, toId: s.to_assignment_id, status: s.status,
      note: s.note || "", created: s.created_at, requestedBy: s.requested_by,
      decidedBy: s.decided_by, decidedAt: s.decided_at,
    })),
    settings: settingsRow ? {
      preset: settingsRow.preset, peoplePerDay: settingsRow.people_per_day,
      weekends: settingsRow.weekends, minRestDays: settingsRow.min_rest_days,
      maxPerPerson: settingsRow.max_per_person, fairness: settingsRow.fairness,
      weekendBalance: settingsRow.weekend_balance, avoidConsecutive: settingsRow.avoid_consecutive,
      blockDays: settingsRow.block_days, onlyWeekends: settingsRow.only_weekends,
      weekdaysOnly: settingsRow.weekdays_only, theme,
    } : { ...DEFAULT_SETTINGS, theme },
  };
}

/* ---------- Diff-Sync: lokale Änderungen in die DB schreiben ---------- */
function diffRows(oldRows, newRows) {
  const oldMap = new Map((oldRows || []).map(r => [r.id, JSON.stringify(r)]));
  const newIds = new Set(newRows.map(r => r.id));
  return {
    upsert: newRows.filter(r => oldMap.get(r.id) !== JSON.stringify(r)),
    remove: (oldRows || []).filter(r => !newIds.has(r.id)).map(r => r.id),
  };
}
function scheduleSync() {
  if (!currentTeam || !currentUser || !snapshot) return;
  setSyncStatus("syncing", "● Synchronisieren …");
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, 400);
}
async function dbOp(promise) {
  const { error } = await promise;
  if (error) throw error;
}
async function syncNow() {
  if (!currentTeam || !currentUser || !snapshot) return;
  if (syncing) { scheduleSync(); return; }
  if (!navigator.onLine) { setSyncStatus("offline", "● Offline – Änderungen warten"); return; }
  const target = currentRows();
  const dPeople = diffRows(snapshot.people, target.people);
  const dAssign = diffRows(snapshot.assignments, target.assignments);
  const dBlocks = diffRows(snapshot.blocks, target.blocks);
  const dSwaps = diffRows(snapshot.swaps, target.swaps);
  const settingsChanged = JSON.stringify(snapshot.settings) !== JSON.stringify(target.settings);
  if (!dPeople.upsert.length && !dPeople.remove.length && !dAssign.upsert.length && !dAssign.remove.length
      && !dBlocks.upsert.length && !dBlocks.remove.length && !dSwaps.upsert.length && !dSwaps.remove.length
      && !settingsChanged) {
    setSyncStatus("online", "● Online · synchron");
    return;
  }
  syncing = true;
  syncTimer = null;
  let syncOk = false;
  setSyncStatus("syncing", "● Synchronisieren …");
  const teamId = currentTeam.id;
  try {
    // Reihenfolge: erst Abhängiges löschen, dann Stammdaten, dann Dienste usw.
    if (dSwaps.remove.length) await dbOp(supabaseClient.from("swap_requests").delete().in("id", dSwaps.remove));
    if (dAssign.remove.length) await dbOp(supabaseClient.from("assignments").delete().in("id", dAssign.remove));
    if (dBlocks.remove.length) await dbOp(supabaseClient.from("blocks").delete().in("id", dBlocks.remove));
    if (dPeople.upsert.length) await dbOp(supabaseClient.from("people").upsert(dPeople.upsert));
    if (dAssign.upsert.length) await dbOp(supabaseClient.from("assignments").upsert(dAssign.upsert));
    if (dBlocks.upsert.length) await dbOp(supabaseClient.from("blocks").upsert(dBlocks.upsert));
    if (dSwaps.upsert.length) await dbOp(supabaseClient.from("swap_requests").upsert(dSwaps.upsert));
    if (dPeople.remove.length) await dbOp(supabaseClient.from("people").delete().in("id", dPeople.remove));
    if (settingsChanged) {
      await dbOp(supabaseClient.from("team_settings").upsert(target.settings, { onConflict: "team_id" }));
    }
    syncOk = true;
    if (currentTeam?.id === teamId) {
      snapshot = target;
      setSyncStatus("online", "● Online · synchron");
    }
  } catch (error) {
    console.error("Sync-Fehler", error);
    setSyncStatus("offline", "● Sync-Fehler – erneut versuchen …");
    toast("Speichern fehlgeschlagen: " + translateDbError(error) + " Deine Änderung bleibt lokal erhalten.");
    clearTimeout(syncRetryTimer);
    syncRetryTimer = setTimeout(syncNow, 15000);
  } finally {
    syncing = false;
    if (reloadPending) { reloadPending = false; scheduleReload(); }
    else if (syncOk && JSON.stringify(currentRows()) !== JSON.stringify(snapshot)) scheduleSync();
  }
}
function markSyncedAssignments(changed) {
  if (!snapshot) return;
  const byId = new Map(snapshot.assignments.map(r => [r.id, r]));
  for (const a of changed) {
    byId.set(a.id, {
      id: a.id, team_id: currentTeam.id, person_id: a.personId,
      date: a.date, slot: a.slot, locked: !!a.locked,
    });
  }
  snapshot.assignments = [...byId.values()];
}
async function logActivity(action, details = {}) {
  if (!currentTeam || !currentUser) return;
  try {
    await supabaseClient.from("activity_log").insert({
      team_id: currentTeam.id, actor_id: currentUser.id, action, details,
    });
  } catch { /* Protokoll ist optional */ }
}

/* ---------- Team laden, Realtime, Mitglieder ---------- */
async function loadTeamData() {
  const teamId = currentTeam.id;
  const [people, assignments, blocks, swaps, settings] = await Promise.all([
    supabaseClient.from("people").select("*").eq("team_id", teamId).order("created_at"),
    supabaseClient.from("assignments").select("*").eq("team_id", teamId).order("date"),
    supabaseClient.from("blocks").select("*").eq("team_id", teamId).order("start_date"),
    supabaseClient.from("swap_requests").select("*").eq("team_id", teamId).order("created_at"),
    supabaseClient.from("team_settings").select("*").eq("team_id", teamId).maybeSingle(),
  ]);
  for (const r of [people, assignments, blocks, swaps, settings]) if (r.error) throw r.error;
  state = rowsToState(people.data, assignments.data, blocks.data, swaps.data, settings.data);
  snapshot = currentRows();
  cacheState();
}
async function reloadTeamData() {
  if (!currentTeam) return;
  if (syncing || syncTimer) { reloadPending = true; return; }
  try {
    await loadTeamData();
    await loadMembers();
    renderAll();
    setSyncStatus("online", "● Online · synchron");
  } catch (error) {
    console.error("Neuladen fehlgeschlagen", error);
    setSyncStatus("offline", "● Offline – lokaler Stand");
  }
}
function scheduleReload() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(reloadTeamData, 600);
}
function subscribeRealtime() {
  unsubscribeRealtime();
  if (!currentTeam) return;
  const teamId = currentTeam.id;
  realtimeChannel = supabaseClient.channel(`team-${teamId}`);
  for (const table of ["people", "assignments", "blocks", "swap_requests", "team_settings", "team_members"]) {
    realtimeChannel.on("postgres_changes",
      { event: "*", schema: "public", table, filter: `team_id=eq.${teamId}` },
      () => scheduleReload());
  }
  realtimeChannel.subscribe(status => {
    if (status === "SUBSCRIBED") setSyncStatus("online", "● Online · live");
    else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") setSyncStatus("offline", "● Live-Sync unterbrochen");
  });
}
function unsubscribeRealtime() {
  if (realtimeChannel) { supabaseClient?.removeChannel(realtimeChannel); realtimeChannel = null; }
}
async function loadMembers() {
  if (!currentTeam) { teamMembers = []; return; }
  const { data, error } = await supabaseClient.from("team_members")
    .select("*").eq("team_id", currentTeam.id).order("created_at");
  if (error) { console.error(error); return; }
  teamMembers = data || [];
  const mine = teamMembers.find(m => m.user_id === currentUser?.id);
  if (mine) { currentTeam.role = mine.role; currentTeam.person_id = mine.person_id; }
  const ids = [...new Set(teamMembers.map(m => m.user_id))];
  if (ids.length) {
    const { data: profiles } = await supabaseClient.from("profiles").select("*").in("id", ids);
    profilesById = new Map((profiles || []).map(p => [p.id, p]));
  }
  updateUserBar();
}
function updateUserBar() {
  const name = currentProfile?.display_name || currentUser?.user_metadata?.display_name || "";
  const email = currentUser?.email || "";
  const role = currentTeam ? (isAdmin() ? "Admin" : "Mitglied") : "";
  document.getElementById("userInfo").textContent =
    [name, email].filter(Boolean).join(" · ") + (role ? ` (${role})` : "");
  document.getElementById("teamRoleInfo").textContent = currentTeam
    ? `Du bist ${isAdmin() ? "Admin" : "Mitglied"}${myPersonId() && personById(myPersonId()) ? ` · verknüpft mit ${personById(myPersonId()).name}` : ""}`
    : "";
  document.getElementById("inviteCode").textContent = currentTeam?.invite_code || "–";
}
function renderMembers() {
  const wrap = document.getElementById("membersList");
  if (!wrap || !currentTeam) return;
  const hint = document.getElementById("myLinkHint");
  if (!isAdmin() && !myPersonId()) {
    hint.hidden = false;
    hint.textContent = "ℹ️ Dein Login ist noch nicht mit einer Person im Plan verknüpft. Bitte einen Admin, dich in der Mitgliederliste zu verknüpfen – erst dann kannst du eigene Sperrtage und Tauschanfragen pflegen.";
  } else hint.hidden = true;

  const personSelect = document.getElementById("memberPerson");
  if (personSelect) {
    const cur = personSelect.value;
    personSelect.innerHTML = '<option value="">– keine Verknüpfung –</option>'
      + state.people.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join("");
    personSelect.value = cur;
  }
  if (!teamMembers.length) { wrap.innerHTML = '<p class="muted">Keine Mitglieder geladen.</p>'; return; }
  wrap.innerHTML = teamMembers.map(m => {
    const profile = profilesById.get(m.user_id);
    const label = profile?.display_name || profile?.email || m.user_id.slice(0, 8);
    const linked = m.person_id ? personById(m.person_id) : null;
    const isMe = m.user_id === currentUser?.id;
    return `<div class="stack-row member-row">
      <span class="grow"><strong>${esc(label)}</strong>${isMe ? " (du)" : ""}<br>
      <small class="muted">${esc(profile?.email || "")} · ${m.role === "admin" ? "Admin" : "Mitglied"}${linked ? ` · verknüpft mit ${esc(linked.name)}` : " · nicht verknüpft"}</small></span>
      ${isAdmin() ? `
        <label class="small">Rolle
          <select data-member-role="${m.id}">
            <option value="member" ${m.role === "member" ? "selected" : ""}>Mitglied</option>
            <option value="admin" ${m.role === "admin" ? "selected" : ""}>Admin</option>
          </select></label>
        <label class="small">Person
          <select data-member-person="${m.id}">
            <option value="">– keine –</option>
            ${state.people.map(p => `<option value="${p.id}" ${m.person_id === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
          </select></label>
        ${isMe ? "" : `<button class="btn btn-ghost btn-small" type="button" data-member-remove="${m.id}">Entfernen</button>`}
      ` : `<span class="tag ${m.role === "admin" ? "" : "off"}">${m.role === "admin" ? "Admin" : "Mitglied"}</span>`}
    </div>`;
  }).join("");

  wrap.querySelectorAll("[data-member-role]").forEach(sel => sel.addEventListener("change", async () => {
    const { error } = await supabaseClient.from("team_members")
      .update({ role: sel.value }).eq("id", sel.dataset.memberRole);
    if (error) { toast("Rolle ändern fehlgeschlagen: " + translateDbError(error)); }
    else toast("Rolle aktualisiert ✓");
    await loadMembers(); renderAll();
  }));
  wrap.querySelectorAll("[data-member-person]").forEach(sel => sel.addEventListener("change", async () => {
    const { error } = await supabaseClient.from("team_members")
      .update({ person_id: sel.value || null }).eq("id", sel.dataset.memberPerson);
    if (error) { toast("Verknüpfung fehlgeschlagen: " + translateDbError(error)); }
    else toast("Verknüpfung aktualisiert ✓");
    await loadMembers(); renderAll();
  }));
  wrap.querySelectorAll("[data-member-remove]").forEach(btn => btn.addEventListener("click", async () => {
    if (!confirm("Dieses Mitglied aus dem Team entfernen?")) return;
    const { error } = await supabaseClient.from("team_members").delete().eq("id", btn.dataset.memberRemove);
    if (error) toast("Entfernen fehlgeschlagen: " + translateDbError(error));
    else toast("Mitglied entfernt");
    await loadMembers(); renderAll();
  }));
}
function applyRoleUI() {
  if (!currentTeam) return;
  const admin = isAdmin();
  for (const id of ["loadSampleBtn", "openAutoPlanBtn", "loadSampleBtn2", "loadSampleBtn3", "resetBtn"]) {
    const el = document.getElementById(id);
    if (el) el.hidden = !admin;
  }
  document.getElementById("personForm").hidden = !admin;
  document.getElementById("addMemberForm").hidden = !admin;
  document.querySelectorAll("#settingsForm input, #settingsForm select").forEach(el => {
    if (el.id !== "setTheme") el.disabled = !admin;
  });
  document.querySelectorAll(".preset-card").forEach(el => { el.disabled = !admin; });
  const importLabel = document.querySelector(".file-btn");
  if (importLabel) importLabel.hidden = !admin;
  updateUserBar();
}

/* ---------- Auth & Team-Gate ---------- */
function switchAuthTab(name) {
  document.querySelectorAll("[data-auth-tab]").forEach(b => b.classList.toggle("active", b.dataset.authTab === name));
  document.getElementById("loginForm").hidden = name !== "login";
  document.getElementById("registerForm").hidden = name !== "register";
  document.getElementById("magicForm").hidden = name !== "magic";
  document.getElementById("newPasswordForm").hidden = true;
  document.getElementById("authTitle").textContent =
    name === "register" ? "Konto erstellen" : name === "magic" ? "Magic Link" : "Anmelden";
}
async function afterLogin() {
  const { data: profile } = await supabaseClient.from("profiles")
    .select("*").eq("id", currentUser.id).maybeSingle();
  currentProfile = profile || null;
  await loadMemberships();
  const remembered = (() => { try { return localStorage.getItem(TEAM_KEY); } catch { return null; } })();
  const target = memberships.find(m => m.team_id === remembered) || (memberships.length === 1 ? memberships[0] : null);
  if (target) await enterTeam(target.team_id);
  else { renderTeamGate(); showView("gate"); updateUserBar(); }
}
async function loadMemberships() {
  const { data, error } = await supabaseClient.from("team_members")
    .select("team_id, role, person_id, teams(id, name, invite_code)")
    .eq("user_id", currentUser.id);
  if (error) throw error;
  memberships = data || [];
  const switcher = document.getElementById("teamSwitcher");
  switcher.innerHTML = memberships.map(m =>
    `<option value="${m.team_id}">${esc(m.teams?.name || "Team")}</option>`).join("");
  if (currentTeam) switcher.value = currentTeam.id;
}
function renderTeamGate() {
  const wrap = document.getElementById("myTeamsList");
  document.getElementById("teamGateHint").textContent = memberships.length
    ? "Wähle ein Team oder erstelle / tritt einem weiteren Team bei."
    : "Erstelle ein neues Team oder tritt mit einem Einladungscode einem bestehenden Team bei.";
  wrap.innerHTML = memberships.map(m => `
    <button type="button" class="btn btn-secondary team-choice" data-enter-team="${m.team_id}">
      <strong>${esc(m.teams?.name || "Team")}</strong>
      <span class="muted">· ${m.role === "admin" ? "Admin" : "Mitglied"} · Code ${esc(m.teams?.invite_code || "")}</span>
    </button>`).join("");
  wrap.querySelectorAll("[data-enter-team]").forEach(btn =>
    btn.addEventListener("click", () => enterTeam(btn.dataset.enterTeam)));
}
async function enterTeam(teamId) {
  const membership = memberships.find(m => m.team_id === teamId);
  if (!membership) { toast("Team nicht gefunden."); return; }
  currentTeam = {
    id: teamId, name: membership.teams?.name || "Team",
    invite_code: membership.teams?.invite_code || "",
    role: membership.role, person_id: membership.person_id,
  };
  try { localStorage.setItem(TEAM_KEY, teamId); } catch {}
  document.getElementById("teamSwitcher").value = teamId;
  setSyncStatus("syncing", "● Laden …");
  try {
    await loadTeamData();
  } catch (error) {
    console.error(error);
    const cached = loadCachedState(teamId);
    if (cached) {
      state = cached;
      snapshot = currentRows();
      toast("Datenbank nicht erreichbar – lokaler Stand wird angezeigt.");
    } else {
      toast("Team-Daten konnten nicht geladen werden: " + translateDbError(error));
      state = defaultState(); snapshot = currentRows();
    }
    setSyncStatus("offline", "● Offline – lokaler Stand");
  }
  await loadMembers();
  showView("app");
  renderAll();
  subscribeRealtime();
  if (navigator.onLine) setSyncStatus("online", "● Online · live");
}
async function handleSession(session, event) {
  currentUser = session?.user || null;
  if (event === "PASSWORD_RECOVERY") {
    passwordRecovery = true;
    showView("auth");
    document.getElementById("loginForm").hidden = true;
    document.getElementById("registerForm").hidden = true;
    document.getElementById("magicForm").hidden = true;
    document.getElementById("newPasswordForm").hidden = false;
    document.getElementById("authTitle").textContent = "Neues Passwort wählen";
    return;
  }
  if (!currentUser) {
    unsubscribeRealtime();
    currentTeam = null; memberships = []; teamMembers = []; snapshot = null;
    state = defaultState();
    showView("auth");
    return;
  }
  if (passwordRecovery) return; // erst neues Passwort speichern
  if (event === "TOKEN_REFRESHED") return;
  if (handlingSession) return;
  handlingSession = true;
  try { await afterLogin(); }
  catch (error) {
    console.error(error);
    showView("auth");
    authMessage("Anmeldung ok, aber Teams konnten nicht geladen werden: " + translateDbError(error), "error");
  } finally { handlingSession = false; }
}
async function initAuth() {
  document.getElementById("configWarning").hidden = configReady();
  if (!window.supabase?.createClient) {
    showView("auth");
    authMessage("Die Supabase-Bibliothek konnte nicht geladen werden (Netzwerk/CDN). Bitte Seite neu laden.", "error");
    return;
  }
  if (!configReady()) { showView("auth"); return; }
  const cfg = window.PIKETT_CONFIG;
  supabaseClient = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_PUBLISHABLE_KEY);
  supabaseClient.auth.onAuthStateChange((event, session) => {
    // Supabase empfiehlt, im Callback keine weiteren Calls zu blockieren:
    setTimeout(() => handleSession(session, event), 0);
  });
  const { data } = await supabaseClient.auth.getSession();
  if (!data.session) showView("auth");
  window.addEventListener("online", () => { setSyncStatus("syncing", "● Wieder online …"); syncNow(); scheduleReload(); });
  window.addEventListener("offline", () => setSyncStatus("offline", "● Offline – Änderungen warten"));
}
function bindAuthUI() {
  document.querySelectorAll("[data-auth-tab]").forEach(btn =>
    btn.addEventListener("click", () => { authMessage(""); switchAuthTab(btn.dataset.authTab); }));

  document.getElementById("loginForm").addEventListener("submit", async e => {
    e.preventDefault(); authMessage("");
    if (!supabaseClient) { authMessage("App ist noch nicht mit der Datenbank verbunden (config.js).", "error"); return; }
    setBusy("loginSubmitBtn", true, "Anmelden …");
    const { error } = await supabaseClient.auth.signInWithPassword({
      email: document.getElementById("loginEmail").value.trim(),
      password: document.getElementById("loginPassword").value,
    });
    setBusy("loginSubmitBtn", false);
    if (error) authMessage(translateDbError(error), "error");
  });
  document.getElementById("registerForm").addEventListener("submit", async e => {
    e.preventDefault(); authMessage("");
    if (!supabaseClient) { authMessage("App ist noch nicht mit der Datenbank verbunden (config.js).", "error"); return; }
    setBusy("registerSubmitBtn", true, "Konto wird erstellt …");
    const name = document.getElementById("registerName").value.trim();
    const { data, error } = await supabaseClient.auth.signUp({
      email: document.getElementById("registerEmail").value.trim(),
      password: document.getElementById("registerPassword").value,
      options: { emailRedirectTo: appRedirectUrl(), data: name ? { display_name: name } : {} },
    });
    setBusy("registerSubmitBtn", false);
    if (error) { authMessage(translateDbError(error), "error"); return; }
    if (!data.session) {
      authMessage("Fast geschafft! Wir haben dir eine Bestätigungs-Mail geschickt. Klicke auf den Link darin und melde dich danach hier an.", "success");
      switchAuthTab("login");
    }
  });
  document.getElementById("magicForm").addEventListener("submit", async e => {
    e.preventDefault(); authMessage("");
    if (!supabaseClient) { authMessage("App ist noch nicht mit der Datenbank verbunden (config.js).", "error"); return; }
    setBusy("magicSubmitBtn", true, "Link wird gesendet …");
    const { error } = await supabaseClient.auth.signInWithOtp({
      email: document.getElementById("magicEmail").value.trim(),
      options: { emailRedirectTo: appRedirectUrl() },
    });
    setBusy("magicSubmitBtn", false);
    if (error) authMessage(translateDbError(error), "error");
    else authMessage("Anmeldelink gesendet! Prüfe dein Postfach und klicke auf den Link.", "success");
  });
  document.getElementById("forgotPasswordBtn").addEventListener("click", async () => {
    const email = document.getElementById("loginEmail").value.trim();
    if (!email) { authMessage("Bitte zuerst deine E-Mail eingeben, dann „Passwort vergessen?“ klicken.", "error"); return; }
    if (!supabaseClient) { authMessage("App ist noch nicht mit der Datenbank verbunden (config.js).", "error"); return; }
    const { error } = await supabaseClient.auth.resetPasswordForEmail(email, { redirectTo: appRedirectUrl() });
    if (error) authMessage(translateDbError(error), "error");
    else authMessage("Reset-Mail gesendet! Klicke auf den Link darin, um ein neues Passwort zu wählen.", "success");
  });
  document.getElementById("newPasswordForm").addEventListener("submit", async e => {
    e.preventDefault();
    setBusy("newPasswordSubmitBtn", true, "Speichern …");
    const { error } = await supabaseClient.auth.updateUser({
      password: document.getElementById("newPassword").value,
    });
    setBusy("newPasswordSubmitBtn", false);
    if (error) { authMessage(translateDbError(error), "error"); return; }
    passwordRecovery = false;
    authMessage("Passwort gespeichert – du bist angemeldet.", "success");
    const { data } = await supabaseClient.auth.getSession();
    handleSession(data.session, "SIGNED_IN");
  });
  document.getElementById("logoutBtn").addEventListener("click", async () => {
    unsubscribeRealtime();
    await supabaseClient?.auth.signOut();
    toast("Abgemeldet. Bis bald!");
  });

  document.getElementById("createTeamForm").addEventListener("submit", async e => {
    e.preventDefault();
    const name = document.getElementById("createTeamName").value.trim();
    if (!name) return;
    setBusy("createTeamBtn", true, "Team wird erstellt …");
    const { data, error } = await supabaseClient.rpc("create_team", { team_name: name });
    setBusy("createTeamBtn", false);
    if (error) { toast("Team erstellen fehlgeschlagen: " + translateDbError(error)); return; }
    await loadMemberships();
    await enterTeam(data);
    toast(`Team „${name}“ erstellt – du bist Admin. Einladungscode: ${currentTeam.invite_code}`);
  });
  document.getElementById("joinTeamForm").addEventListener("submit", async e => {
    e.preventDefault();
    const code = document.getElementById("joinTeamCode").value.trim().toUpperCase();
    if (!code) return;
    setBusy("joinTeamBtn", true, "Beitreten …");
    const { data, error } = await supabaseClient.rpc("join_team", { code });
    setBusy("joinTeamBtn", false);
    if (error) { toast("Beitreten fehlgeschlagen: " + translateDbError(error)); return; }
    await loadMemberships();
    await enterTeam(data);
    toast("Willkommen im Team! Ein Admin kann dich noch mit einer Person im Plan verknüpfen.");
  });
  document.getElementById("teamSwitcher").addEventListener("change", async e => {
    await syncNow();
    await enterTeam(e.target.value);
  });
  document.getElementById("copyInviteBtn").addEventListener("click", async () => {
    const code = currentTeam?.invite_code || "";
    if (!code) return;
    try { await navigator.clipboard.writeText(code); toast(`Einladungscode ${code} kopiert ✓`); }
    catch { toast(`Einladungscode: ${code}`); }
  });
  document.getElementById("addMemberForm").addEventListener("submit", async e => {
    e.preventDefault();
    if (!requireAdmin()) return;
    const { error } = await supabaseClient.rpc("add_team_member_by_email", {
      p_team_id: currentTeam.id,
      p_email: document.getElementById("memberEmail").value.trim(),
      p_role: document.getElementById("memberRole").value,
      p_person_id: document.getElementById("memberPerson").value || null,
    });
    if (error) { toast("Mitglied hinzufügen fehlgeschlagen: " + translateDbError(error)); return; }
    e.target.reset();
    await loadMembers(); renderAll();
    toast("Mitglied hinzugefügt ✓");
  });
}
