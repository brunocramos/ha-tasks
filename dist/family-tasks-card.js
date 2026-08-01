/*
 * family-tasks-card.js — a toddler-friendly family task board for Home Assistant.
 *
 * WHY THIS EXISTS (read before changing):
 *
 *  - The store is plain `local_todo` entities, one per owner, plus one list of
 *    RECURRING TEMPLATES. Nothing about a task lives in this file: it is all in
 *    Home Assistant, backed up and restorable. This card is a view.
 *
 *  - Home Assistant's todo item model has exactly four useful fields: summary,
 *    description, due, status. It has no owner, no colour, no icon, no repeat.
 *    Those are stored as a single trailing METADATA LINE in `description`,
 *    which this card parses off and hides. The native To-do panel still shows
 *    the task perfectly well, just with one ugly line at the bottom — that is
 *    the deliberate trade for not writing a custom integration (which would
 *    live in custom_components/, which is git-ignored, i.e. unversioned).
 *
 *  - CARRY-OVER IS DERIVED, NEVER WRITTEN. An incomplete task whose due date is
 *    in the past is simply rendered in today's column with a red "late" badge.
 *    Nothing mutates it at midnight, so there is no clock to corrupt and no
 *    missed run to recover from. See HA_CONTEXT.md on state machines.
 *
 *  - Dates are handled as LOCAL `YYYY-MM-DD` strings end to end. Never
 *    `new Date("2026-08-01")` — that parses as UTC midnight and shows as the
 *    previous day west of Greenwich, which is exactly where this house is.
 */

const CARD_VERSION = "1.0.0";

/* ── Pastel palette ────────────────────────────────────────────────────────
 * Chosen to stay legible on the wall iPad at reduced brightness: the tile
 * background is the pastel, the text is the deep variant of the same hue, so
 * contrast survives dimming (a pastel-on-white label does not).
 */
const PALETTE = {
  blush:  { bg: "#FFE1E6", ink: "#9B3B52", dot: "#F5A3B4" },
  peach:  { bg: "#FFE7D3", ink: "#9C5527", dot: "#FBB683" },
  butter: { bg: "#FFF4CC", ink: "#8A6B12", dot: "#F5D25B" },
  mint:   { bg: "#D8F5E3", ink: "#256B49", dot: "#7FD3A6" },
  sage:   { bg: "#E4EEDA", ink: "#4C6635", dot: "#A9C88E" },
  sky:    { bg: "#D9ECFB", ink: "#245C86", dot: "#84C0E8" },
  lilac:  { bg: "#E9E1FA", ink: "#553C8B", dot: "#B5A0E6" },
  rose:   { bg: "#FADCEF", ink: "#8C3670", dot: "#EFA4D4" },
  sand:   { bg: "#F0E6D8", ink: "#71583A", dot: "#CBB08A" },
  aqua:   { bg: "#D5F2F2", ink: "#1F6A6A", dot: "#7FD6D6" },
};
const PALETTE_KEYS = Object.keys(PALETTE);
const DEFAULT_COLOR = "sky";

/* A curated picker set. Emoji beat MDI glyphs for pre-readers — they are
 * coloured and recognisable at a glance — so the picker leads with them and
 * any `mdi:*` string still works if typed. */
const ICON_CHOICES = [
  "🪥", "🛏️", "🧦", "👕", "🧺", "🚿", "🧼", "🚽",
  "🍽️", "🥣", "🧹", "🗑️", "♻️", "🐈", "🌱", "💧",
  "📚", "✏️", "🎒", "🎹", "⚽", "🚲", "🧸", "🧩",
  "💊", "🩺", "🛒", "💌", "📦", "🚗", "🔑", "⭐",
];

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY_KEY = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

const REPEAT_CHOICES = [
  { v: "",         label: "Once" },
  { v: "daily",    label: "Every day" },
  { v: "weekdays", label: "Weekdays" },
  { v: "weekends", label: "Weekends" },
  { v: "weekly",   label: "Every week" },
  { v: "biweekly", label: "Every 2 weeks" },
  { v: "monthly",  label: "Every month" },
];

/* ── Local-date helpers ──────────────────────────────────────────────────── */

const pad = (n) => String(n).padStart(2, "0");

/** Local YYYY-MM-DD for a Date (never toISOString — that is UTC). */
function ymd(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Parse YYYY-MM-DD as a LOCAL midnight Date. */
function parseYmd(s) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function todayYmd() {
  return ymd(new Date());
}

function addDays(s, n) {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
}

/** Whole days from a to b (b - a). Both local YYYY-MM-DD. */
function daysBetween(a, b) {
  return Math.round((parseYmd(b) - parseYmd(a)) / 86400000);
}

function weekdayOf(s) {
  return parseYmd(s).getDay();
}

/** Monday-based start of the week containing `s`. */
function startOfWeek(s) {
  const dow = weekdayOf(s);
  return addDays(s, dow === 0 ? -6 : 1 - dow);
}

function humanDay(s) {
  const diff = daysBetween(todayYmd(), s);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  const d = parseYmd(s);
  return `${WEEKDAY_SHORT[d.getDay()]} ${d.getDate()}`;
}

/**
 * Next occurrence strictly after `from` for a repeat rule.
 * Mirrors the Jinja in packages/tasks.yaml — if you change one, change both.
 */
function nextOccurrence(from, rule) {
  if (!rule) return null;
  if (rule === "weekly") return addDays(from, 7);
  if (rule === "biweekly") return addDays(from, 14);
  if (rule === "monthly") {
    const d = parseYmd(from);
    const day = d.getDate();
    const n = new Date(d.getFullYear(), d.getMonth() + 1, 1);
    // Clamp: the 31st of a 30-day month lands on the last day of that month.
    const lastDay = new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate();
    n.setDate(Math.min(day, lastDay));
    return ymd(n);
  }
  let allowed;
  if (rule === "daily") allowed = WEEKDAY_KEY;
  else if (rule === "weekdays") allowed = ["mon", "tue", "wed", "thu", "fri"];
  else if (rule === "weekends") allowed = ["sat", "sun"];
  else allowed = rule.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!allowed.length) return null;
  for (let i = 1; i <= 62; i++) {
    const cand = addDays(from, i);
    if (allowed.includes(WEEKDAY_KEY[weekdayOf(cand)])) return cand;
  }
  return null;
}

/* ── Metadata line ────────────────────────────────────────────────────────
 * Last line of `description`, e.g.  ::icon=🪥;color=mint;repeat=daily;key=x7f2
 * Anything before it is the user's own description text.
 */
const META_PREFIX = "::";

function splitMeta(description) {
  const text = description || "";
  const lines = text.split("\n");
  const last = lines[lines.length - 1] || "";
  if (!last.startsWith(META_PREFIX)) return { note: text.trim(), meta: {} };
  const meta = {};
  for (const part of last.slice(META_PREFIX.length).split(";")) {
    const i = part.indexOf("=");
    if (i > 0) meta[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return { note: lines.slice(0, -1).join("\n").trim(), meta };
}

function joinMeta(note, meta) {
  const parts = Object.entries(meta)
    .filter(([, v]) => v !== "" && v != null)
    .map(([k, v]) => `${k}=${v}`);
  const line = parts.length ? META_PREFIX + parts.join(";") : "";
  if (!note && !line) return "";
  return note ? `${note}\n${line}` : line;
}

function newKey() {
  return Math.random().toString(36).slice(2, 8);
}

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** Emoji vs mdi:* — rendered differently, so decide once. */
const isMdi = (icon) => typeof icon === "string" && icon.startsWith("mdi:");

function iconMarkup(icon) {
  const i = icon || "⭐";
  return isMdi(i)
    ? `<ha-icon icon="${esc(i)}"></ha-icon>`
    : `<span class="emoji">${esc(i)}</span>`;
}

/* ── The card ─────────────────────────────────────────────────────────────── */

class FamilyTasksCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._items = {};          // entity_id -> item[]
    this._loading = true;
    this._view = null;         // "day" | "week"
    this._anchor = todayYmd(); // the day (or week) being looked at
    this._filterOwner = null;  // owner id, or null for everyone
    this._busy = new Set();    // uids mid-animation, so a refetch cannot flicker them back
    this._celebrated = new Set();
    this._fetchToken = 0;
  }

  static getStubConfig() {
    return {
      type: "custom:family-tasks-card",
      title: "Family tasks",
      owners: [
        { id: "bruno", name: "Bruno", list: "todo.tasks_bruno", color: "sky", avatar: "🧔" },
        { id: "leticia", name: "Leticia", list: "todo.tasks_leticia", color: "rose", avatar: "👩" },
        { id: "family", name: "Everyone", list: "todo.tasks_family", color: "mint", avatar: "🏠" },
      ],
      recurring_list: "todo.tasks_recurring",
    };
  }

  setConfig(config) {
    if (!config.owners || !config.owners.length) {
      throw new Error("family-tasks-card: `owners` is required (id, name, list).");
    }
    for (const o of config.owners) {
      if (!o.id || !o.list) throw new Error("family-tasks-card: each owner needs `id` and `list`.");
    }
    if (!config.recurring_list) {
      throw new Error("family-tasks-card: `recurring_list` is required (a todo entity for repeat templates).");
    }
    this._config = {
      title: "Family tasks",
      default_view: "day",
      show_add: true,
      ...config,
    };
    if (this._view === null) this._view = this._config.default_view;
    this._render();
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) {
      this._fetchAll();
      return;
    }
    // Refetch when any watched list's state (its incomplete count) changes, or
    // when another client edits an item — the todo entity fires an event we get
    // for free via its `last_updated`.
    const stamp = this._lists()
      .map((e) => {
        const s = hass.states[e];
        return s ? `${s.state}@${s.last_updated}` : "?";
      })
      .join("|");
    if (stamp !== this._stamp) {
      this._stamp = stamp;
      this._fetchAll();
    }
  }

  getCardSize() {
    return 12;
  }

  _lists() {
    return [...this._config.owners.map((o) => o.list), this._config.recurring_list];
  }

  _ownerOf(listEntity) {
    return this._config.owners.find((o) => o.list === listEntity) || null;
  }

  /* ── Data ──────────────────────────────────────────────────────────────── */

  async _fetchAll() {
    if (!this._hass || !this._config) return;
    const token = ++this._fetchToken;
    const lists = this._lists();
    try {
      const results = await Promise.all(
        lists.map((entity_id) =>
          this._hass.connection
            .sendMessagePromise({ type: "todo/item/list", entity_id })
            .then((r) => r.items || [])
            .catch(() => [])
        )
      );
      if (token !== this._fetchToken) return; // a newer fetch already won
      const next = {};
      lists.forEach((e, i) => (next[e] = results[i]));
      this._items = next;
    } finally {
      if (token === this._fetchToken) {
        this._loading = false;
        this._render();
      }
    }
  }

  /** Flatten the owner lists into one decorated task array. */
  _tasks() {
    const out = [];
    for (const owner of this._config.owners) {
      for (const raw of this._items[owner.list] || []) {
        const { note, meta } = splitMeta(raw.description);
        const due = (raw.due || "").slice(0, 10) || null;
        out.push({
          uid: raw.uid,
          list: owner.list,
          owner,
          title: raw.summary || "",
          note,
          due,
          done: raw.status === "completed",
          icon: meta.icon || "⭐",
          color: PALETTE[meta.color] ? meta.color : owner.color || DEFAULT_COLOR,
          repeat: meta.repeat || "",
          key: meta.key || "",
          meta,
        });
      }
    }
    return out;
  }

  /**
   * Tasks shown for a given day.
   *  - due === day
   *  - plus, when `day` is today, everything still open from before today.
   *    That is the carry-over, and it is computed, not stored.
   */
  _tasksForDay(day, all) {
    const today = todayYmd();
    const isToday = day === today;
    return all
      .filter((t) => {
        if (this._filterOwner && t.owner.id !== this._filterOwner) return false;
        if (!t.due) return isToday && !t.done; // undated work sits on today
        if (t.due === day) return true;
        return isToday && !t.done && t.due < today;
      })
      .sort((a, b) => {
        if (a.done !== b.done) return a.done ? 1 : -1;
        const la = a.due && a.due < today ? daysBetween(a.due, today) : 0;
        const lb = b.due && b.due < today ? daysBetween(b.due, today) : 0;
        if (la !== lb) return lb - la; // most overdue first
        return a.title.localeCompare(b.title);
      });
  }

  /* ── Rendering ─────────────────────────────────────────────────────────── */

  _render() {
    if (!this._config) return;
    if (!this.shadowRoot.querySelector("ha-card")) this._scaffold();

    const all = this._tasks();
    const days =
      this._view === "week"
        ? Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(this._anchor), i))
        : [this._anchor];

    this._renderHeader(all, days);
    this._renderBoard(all, days);
  }

  _scaffold() {
    this.shadowRoot.innerHTML = `
      <style>${FamilyTasksCard.styles}</style>
      <ha-card>
        <div class="head">
          <div class="titlerow">
            <div class="title"></div>
            <div class="views">
              <button class="viewbtn" data-view="day">Day</button>
              <button class="viewbtn" data-view="week">Week</button>
            </div>
          </div>
          <div class="navrow">
            <button class="nav" data-nav="-1" aria-label="Previous">‹</button>
            <button class="nav today" data-nav="0">Today</button>
            <div class="range"></div>
            <button class="nav" data-nav="1" aria-label="Next">›</button>
          </div>
          <div class="people"></div>
        </div>
        <div class="board"></div>
        <button class="fab" title="Add a task">＋</button>
        <div class="sparkles"></div>
      </ha-card>
    `;
    const root = this.shadowRoot;
    root.querySelector(".views").addEventListener("click", (e) => {
      const b = e.target.closest(".viewbtn");
      if (!b) return;
      this._view = b.dataset.view;
      this._anchor = this._view === "week" ? startOfWeek(todayYmd()) : todayYmd();
      this._render();
    });
    root.querySelector(".navrow").addEventListener("click", (e) => {
      const b = e.target.closest(".nav");
      if (!b) return;
      const step = Number(b.dataset.nav);
      if (step === 0) this._anchor = this._view === "week" ? startOfWeek(todayYmd()) : todayYmd();
      else this._anchor = addDays(this._anchor, step * (this._view === "week" ? 7 : 1));
      this._render();
    });
    root.querySelector(".people").addEventListener("click", (e) => {
      const c = e.target.closest(".chip");
      if (!c) return;
      this._filterOwner = this._filterOwner === c.dataset.owner ? null : c.dataset.owner;
      this._render();
    });
    root.querySelector(".fab").addEventListener("click", () => this._openDialog(null));
    root.querySelector(".board").addEventListener("click", (e) => {
      const check = e.target.closest(".check");
      if (check) {
        e.stopPropagation();
        this._toggle(check.closest(".task").dataset.uid);
        return;
      }
      const add = e.target.closest(".dayadd");
      if (add) {
        this._openDialog(null, add.dataset.day);
        return;
      }
      const task = e.target.closest(".task");
      if (task) this._openDialog(task.dataset.uid);
    });
  }

  _renderHeader(all, days) {
    const root = this.shadowRoot;
    root.querySelector(".title").textContent = this._config.title;
    root.querySelectorAll(".viewbtn").forEach((b) =>
      b.classList.toggle("on", b.dataset.view === this._view)
    );

    const range =
      this._view === "week"
        ? `${humanDay(days[0])} – ${humanDay(days[6])}`
        : parseYmd(this._anchor).toLocaleDateString(undefined, {
            weekday: "long",
            month: "long",
            day: "numeric",
          });
    root.querySelector(".range").textContent = range;

    // Remaining per person, counted over exactly what is on screen — a number
    // that disagrees with the tiles under it is worse than no number.
    const visible = new Set();
    for (const day of days) for (const t of this._tasksForDay(day, all)) visible.add(t.uid);
    const remaining = {};
    for (const t of all) {
      if (!visible.has(t.uid) || t.done) continue;
      remaining[t.owner.id] = (remaining[t.owner.id] || 0) + 1;
    }

    root.querySelector(".people").innerHTML = this._config.owners
      .map((o) => {
        const n = remaining[o.id] || 0;
        const p = PALETTE[o.color] || PALETTE[DEFAULT_COLOR];
        const on = this._filterOwner === o.id;
        return `
          <button class="chip ${on ? "on" : ""} ${n === 0 ? "clear" : ""}"
                  data-owner="${esc(o.id)}"
                  style="--bg:${p.bg};--ink:${p.ink};--dot:${p.dot}">
            <span class="ava">${iconMarkup(o.avatar || "🙂")}</span>
            <span class="who">${esc(o.name || o.id)}</span>
            <span class="count">${n === 0 ? "✓" : n}</span>
          </button>`;
      })
      .join("");
  }

  _renderBoard(all, days) {
    const board = this.shadowRoot.querySelector(".board");
    board.classList.toggle("week", this._view === "week");

    if (this._loading) {
      board.innerHTML = `<div class="empty">Loading…</div>`;
      return;
    }

    board.innerHTML = days
      .map((day) => {
        const tasks = this._tasksForDay(day, all);
        const open = tasks.filter((t) => !t.done).length;
        const allDone = tasks.length > 0 && open === 0;
        const isToday = day === todayYmd();
        return `
          <section class="day ${isToday ? "istoday" : ""} ${allDone ? "alldone" : ""}" data-day="${day}">
            <header class="dayhead">
              <div class="dayname">${esc(humanDay(day))}</div>
              <div class="daycount">${open === 0 ? (tasks.length ? "all done 🎉" : "") : `${open} left`}</div>
            </header>
            <div class="tasks">
              ${tasks.map((t) => this._taskMarkup(t, day)).join("") ||
                `<div class="empty">Nothing here yet</div>`}
            </div>
            <button class="dayadd" data-day="${day}">＋ Add</button>
          </section>`;
      })
      .join("");

    // Fire the celebration once per day per transition into "all done".
    for (const day of days) {
      const tasks = this._tasksForDay(day, all);
      const allDone = tasks.length > 0 && tasks.every((t) => t.done);
      const id = `${day}:${this._filterOwner || "*"}`;
      if (allDone && !this._celebrated.has(id)) {
        this._celebrated.add(id);
        if (this._everSeenOpen) this._celebrate();
      }
      if (!allDone) {
        this._celebrated.delete(id);
        this._everSeenOpen = true;
      }
    }
  }

  _taskMarkup(t, day) {
    const p = PALETTE[t.color] || PALETTE[DEFAULT_COLOR];
    const today = todayYmd();
    const lateBy = !t.done && t.due && t.due < today ? daysBetween(t.due, today) : 0;
    const carried = lateBy > 0 && day === today;
    return `
      <article class="task ${t.done ? "done" : ""} ${lateBy ? "late" : ""} ${this._busy.has(t.uid) ? "busy" : ""}"
               data-uid="${esc(t.uid)}"
               style="--bg:${p.bg};--ink:${p.ink};--dot:${p.dot}">
        <button class="check" aria-label="${t.done ? "Mark not done" : "Mark done"}">
          <span class="tick">✓</span>
        </button>
        <div class="icon">${iconMarkup(t.icon)}</div>
        <div class="body">
          <div class="tname">${esc(t.title)}</div>
          ${t.note ? `<div class="tnote">${esc(t.note)}</div>` : ""}
          <div class="tags">
            <span class="tag who"><span class="pip"></span>${esc(t.owner.name || t.owner.id)}</span>
            ${t.repeat ? `<span class="tag rep">🔁 ${esc(this._repeatLabel(t.repeat))}</span>` : ""}
            ${carried ? `<span class="tag lateflag">⚠️ ${lateBy} day${lateBy > 1 ? "s" : ""} late</span>` : ""}
          </div>
        </div>
      </article>`;
  }

  _repeatLabel(rule) {
    const known = REPEAT_CHOICES.find((c) => c.v === rule);
    return known ? known.label : rule;
  }

  /* ── Actions ───────────────────────────────────────────────────────────── */

  async _toggle(uid) {
    const t = this._tasks().find((x) => x.uid === uid);
    if (!t || this._busy.has(uid)) return;

    const el = this.shadowRoot.querySelector(`.task[data-uid="${CSS.escape(uid)}"]`);
    this._busy.add(uid);

    if (!t.done) {
      // Optimistic: the animation must land on the tap, not on the round trip.
      if (el) {
        el.classList.add("done", "justdone");
        this._burst(el);
      }
      try {
        await this._hass.callService("todo", "update_item", {
          entity_id: t.list,
          item: uid,
          status: "completed",
        });
        // A repeating task rolls forward the moment it is ticked, so the next
        // one is visible immediately rather than at the nightly reconcile.
        if (t.repeat) await this._rollForward(t);
      } catch (err) {
        if (el) el.classList.remove("done", "justdone");
        this._toast(`Could not complete: ${err.message || err}`);
      }
    } else {
      if (el) el.classList.remove("done", "justdone");
      try {
        await this._hass.callService("todo", "update_item", {
          entity_id: t.list,
          item: uid,
          status: "needs_action",
        });
      } catch (err) {
        this._toast(`Could not reopen: ${err.message || err}`);
      }
    }

    setTimeout(() => {
      this._busy.delete(uid);
      this._fetchAll();
    }, 700);
  }

  /**
   * Create the next instance of a repeating task and advance its template.
   * Skipped if an open instance of the same series already exists — that is
   * what makes an unfinished daily chore show as "3 days late" instead of
   * breeding three copies.
   */
  async _rollForward(t) {
    const base = t.due || todayYmd();
    const next = nextOccurrence(base, t.repeat);
    if (!next) return;

    const open = this._tasks().find(
      (x) => !x.done && x.uid !== t.uid && x.key && x.key === t.key
    );
    if (open) return;

    await this._hass.callService("todo", "add_item", {
      entity_id: t.list,
      item: t.title,
      description: joinMeta(t.note, { ...t.meta, key: t.key || newKey() }),
      due_date: next,
    });
    await this._syncTemplate(t, next);
  }

  /** Point the series template at the occurrence after `next`. */
  async _syncTemplate(t, next) {
    if (!t.key) return;
    const tpl = (this._items[this._config.recurring_list] || []).find(
      (raw) => splitMeta(raw.description).meta.key === t.key
    );
    const after = nextOccurrence(next, t.repeat);
    if (!after) return;
    if (tpl) {
      await this._hass.callService("todo", "update_item", {
        entity_id: this._config.recurring_list,
        item: tpl.uid,
        due_date: after,
      });
    }
  }

  /* ── Dialog ────────────────────────────────────────────────────────────── */

  _openDialog(uid, presetDay) {
    const existing = uid ? this._tasks().find((t) => t.uid === uid) : null;
    const draft = existing || {
      title: "",
      note: "",
      due: presetDay || this._anchor,
      owner: this._config.owners[0],
      icon: "⭐",
      color: this._config.owners[0].color || DEFAULT_COLOR,
      repeat: "",
    };

    const wrap = document.createElement("div");
    wrap.className = "modal";
    wrap.innerHTML = `
      <style>${FamilyTasksCard.styles}</style>
      <div class="sheet">
        <div class="sheettitle">${existing ? "Edit task" : "New task"}</div>

        <label class="fld">
          <span>What?</span>
          <input class="f-title" type="text" placeholder="Brush teeth" value="${esc(draft.title)}">
        </label>

        <label class="fld">
          <span>Notes <em>(optional)</em></span>
          <input class="f-note" type="text" placeholder="Two minutes, top and bottom" value="${esc(draft.note)}">
        </label>

        <label class="fld">
          <span>When?</span>
          <input class="f-due" type="date" value="${esc(draft.due || todayYmd())}">
        </label>

        <div class="fld">
          <span>Who?</span>
          <div class="pickrow owners">
            ${this._config.owners
              .map((o) => {
                const p = PALETTE[o.color] || PALETTE[DEFAULT_COLOR];
                return `<button class="pick owner ${o.id === draft.owner.id ? "on" : ""}"
                          data-owner="${esc(o.id)}" style="--bg:${p.bg};--ink:${p.ink}">
                          ${iconMarkup(o.avatar || "🙂")}<span>${esc(o.name || o.id)}</span>
                        </button>`;
              })
              .join("")}
          </div>
        </div>

        <div class="fld">
          <span>Repeats?</span>
          <div class="pickrow repeats">
            ${REPEAT_CHOICES.map(
              (c) =>
                `<button class="pick rep ${c.v === draft.repeat ? "on" : ""}" data-rep="${esc(c.v)}">${esc(c.label)}</button>`
            ).join("")}
          </div>
        </div>

        <div class="fld">
          <span>Colour</span>
          <div class="pickrow colors">
            ${PALETTE_KEYS.map(
              (k) =>
                `<button class="pick swatch ${k === draft.color ? "on" : ""}" data-color="${k}"
                   style="--bg:${PALETTE[k].bg};--dot:${PALETTE[k].dot}" aria-label="${k}"></button>`
            ).join("")}
          </div>
        </div>

        <div class="fld">
          <span>Picture</span>
          <div class="pickrow icons">
            ${ICON_CHOICES.map(
              (i) =>
                `<button class="pick ico ${i === draft.icon ? "on" : ""}" data-icon="${esc(i)}">${esc(i)}</button>`
            ).join("")}
          </div>
          <input class="f-icon" type="text" placeholder="…or any emoji / mdi:icon-name" value="${esc(draft.icon)}">
        </div>

        <div class="sheetbtns">
          ${existing ? `<button class="btn danger f-del">Delete</button>` : `<span></span>`}
          <div class="right">
            <button class="btn ghost f-cancel">Cancel</button>
            <button class="btn primary f-save">${existing ? "Save" : "Add"}</button>
          </div>
        </div>
        ${existing && existing.repeat
          ? `<button class="btn linky f-stoprep">Stop this task repeating</button>`
          : ""}
      </div>`;

    const q = (s) => wrap.querySelector(s);
    const state = {
      owner: draft.owner,
      color: draft.color,
      icon: draft.icon,
      repeat: draft.repeat,
    };

    q(".owners").addEventListener("click", (e) => {
      const b = e.target.closest(".owner");
      if (!b) return;
      state.owner = this._config.owners.find((o) => o.id === b.dataset.owner);
      wrap.querySelectorAll(".owner").forEach((x) => x.classList.toggle("on", x === b));
    });
    q(".repeats").addEventListener("click", (e) => {
      const b = e.target.closest(".rep");
      if (!b) return;
      state.repeat = b.dataset.rep;
      wrap.querySelectorAll(".rep").forEach((x) => x.classList.toggle("on", x === b));
    });
    q(".colors").addEventListener("click", (e) => {
      const b = e.target.closest(".swatch");
      if (!b) return;
      state.color = b.dataset.color;
      wrap.querySelectorAll(".swatch").forEach((x) => x.classList.toggle("on", x === b));
    });
    q(".icons").addEventListener("click", (e) => {
      const b = e.target.closest(".ico");
      if (!b) return;
      state.icon = b.dataset.icon;
      q(".f-icon").value = b.dataset.icon;
      wrap.querySelectorAll(".ico").forEach((x) => x.classList.toggle("on", x === b));
    });
    q(".f-icon").addEventListener("input", (e) => (state.icon = e.target.value.trim()));

    const close = () => wrap.remove();
    q(".f-cancel").addEventListener("click", close);
    wrap.addEventListener("click", (e) => {
      if (e.target === wrap) close();
    });

    q(".f-save").addEventListener("click", async () => {
      const title = q(".f-title").value.trim();
      if (!title) {
        q(".f-title").focus();
        return;
      }
      q(".f-save").disabled = true;
      try {
        await this._save(existing, {
          title,
          note: q(".f-note").value.trim(),
          due: q(".f-due").value || todayYmd(),
          owner: state.owner,
          color: state.color,
          icon: state.icon || "⭐",
          repeat: state.repeat,
        });
        close();
      } catch (err) {
        q(".f-save").disabled = false;
        this._toast(`Could not save: ${err.message || err}`);
      }
    });

    if (existing) {
      q(".f-del").addEventListener("click", async () => {
        // Deleting is the only irreversible thing this card can do — a todo
        // item removed through the API is gone, there is no undo and no bin.
        // On a wall panel at child height, a bare Delete button is one stray
        // finger away from losing a task, so it always asks first.
        const choice = await this._confirmDelete(existing);
        if (!choice) return;
        await this._delete(existing, choice === "series");
        close();
      });
      if (existing.repeat) {
        q(".f-stoprep").addEventListener("click", async () => {
          await this._stopRepeat(existing);
          close();
        });
      }
    }

    this.shadowRoot.appendChild(wrap);
    setTimeout(() => q(".f-title").focus(), 30);
  }

  async _save(existing, v) {
    const key = (existing && existing.key) || newKey();
    const meta = { icon: v.icon, color: v.color, repeat: v.repeat, key };
    const description = joinMeta(v.note, meta);

    if (existing) {
      // Changing owner means moving lists, and todo has no move: recreate.
      if (existing.owner.id !== v.owner.id) {
        await this._hass.callService("todo", "remove_item", {
          entity_id: existing.list,
          item: existing.uid,
        });
        await this._hass.callService("todo", "add_item", {
          entity_id: v.owner.list,
          item: v.title,
          description,
          due_date: v.due,
        });
      } else {
        await this._hass.callService("todo", "update_item", {
          entity_id: existing.list,
          item: existing.uid,
          rename: v.title,
          description,
          due_date: v.due,
        });
      }
      await this._upsertTemplate(key, v);
    } else {
      await this._hass.callService("todo", "add_item", {
        entity_id: v.owner.list,
        item: v.title,
        description,
        due_date: v.due,
      });
      if (v.repeat) await this._upsertTemplate(key, v);
    }
    await this._fetchAll();
  }

  /**
   * The series template: one item on the recurring list whose `due` is the NEXT
   * date to materialise. The nightly automation reads only this list, so a task
   * completed from the native To-do panel still repeats.
   */
  async _upsertTemplate(key, v) {
    const list = this._config.recurring_list;
    const tpl = (this._items[list] || []).find(
      (raw) => splitMeta(raw.description).meta.key === key
    );
    if (!v.repeat) {
      if (tpl) {
        await this._hass.callService("todo", "remove_item", { entity_id: list, item: tpl.uid });
      }
      return;
    }
    const after = nextOccurrence(v.due, v.repeat);
    const description = joinMeta(v.note, {
      icon: v.icon,
      color: v.color,
      repeat: v.repeat,
      key,
      owner: v.owner.list,
    });
    if (tpl) {
      await this._hass.callService("todo", "update_item", {
        entity_id: list,
        item: tpl.uid,
        rename: v.title,
        description,
        due_date: after,
      });
    } else {
      await this._hass.callService("todo", "add_item", {
        entity_id: list,
        item: v.title,
        description,
        due_date: after,
      });
    }
  }

  /**
   * Ask before deleting. Resolves to "one", "series", or null for cancel.
   *
   * A repeating task gets three buttons rather than two: removing just today's
   * copy and removing the whole series are genuinely different intentions, and
   * silently picking one of them is how a daily chore quietly stops happening.
   * Cancel is the wide, friendly button; the destructive ones are not.
   */
  _confirmDelete(t) {
    return new Promise((resolve) => {
      const wrap = document.createElement("div");
      wrap.className = "modal confirm";
      wrap.innerHTML = `
        <style>${FamilyTasksCard.styles}</style>
        <div class="sheet small">
          <div class="confirmicon">${iconMarkup(t.icon)}</div>
          <div class="sheettitle">Delete “${esc(t.title)}”?</div>
          <div class="confirmnote">
            ${t.repeat
              ? `This one repeats — ${esc(this._repeatLabel(t.repeat).toLowerCase())}.`
              : "This cannot be undone."}
          </div>
          <div class="confirmbtns">
            <button class="btn ghost wide c-cancel">Keep it</button>
            ${t.repeat
              ? `<button class="btn danger c-one">Delete just this one</button>
                 <button class="btn danger c-series">Delete the whole series</button>`
              : `<button class="btn danger c-one">Delete</button>`}
          </div>
        </div>`;

      const done = (v) => {
        wrap.remove();
        resolve(v);
      };
      wrap.querySelector(".c-cancel").addEventListener("click", () => done(null));
      wrap.querySelector(".c-one").addEventListener("click", () => done("one"));
      const series = wrap.querySelector(".c-series");
      if (series) series.addEventListener("click", () => done("series"));
      // Tapping the backdrop or pressing Escape is a cancel, never a delete.
      wrap.addEventListener("click", (e) => {
        if (e.target === wrap) done(null);
      });
      wrap.addEventListener("keydown", (e) => {
        if (e.key === "Escape") done(null);
      });

      this.shadowRoot.appendChild(wrap);
      // Focus lands on Keep it, so a stray Enter is harmless.
      setTimeout(() => wrap.querySelector(".c-cancel").focus(), 30);
    });
  }

  async _delete(t, seriesToo) {
    await this._hass.callService("todo", "remove_item", { entity_id: t.list, item: t.uid });
    if (seriesToo) await this._removeTemplate(t.key);
    await this._fetchAll();
  }

  async _stopRepeat(t) {
    await this._removeTemplate(t.key);
    await this._hass.callService("todo", "update_item", {
      entity_id: t.list,
      item: t.uid,
      description: joinMeta(t.note, { ...t.meta, repeat: "" }),
    });
    await this._fetchAll();
  }

  async _removeTemplate(key) {
    if (!key) return;
    const list = this._config.recurring_list;
    const tpl = (this._items[list] || []).find(
      (raw) => splitMeta(raw.description).meta.key === key
    );
    if (tpl) {
      await this._hass.callService("todo", "remove_item", { entity_id: list, item: tpl.uid });
    }
  }

  /* ── Delight ───────────────────────────────────────────────────────────── */

  /** Small confetti puff at the tile that was just ticked. */
  _burst(el) {
    const host = this.shadowRoot.querySelector(".sparkles");
    const card = this.shadowRoot.querySelector("ha-card").getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const cx = r.left - card.left + 34;
    const cy = r.top - card.top + r.height / 2;
    const colors = PALETTE_KEYS.map((k) => PALETTE[k].dot);
    for (let i = 0; i < 14; i++) {
      const p = document.createElement("i");
      p.className = "confetti";
      const a = (Math.PI * 2 * i) / 14 + Math.random() * 0.4;
      const d = 40 + Math.random() * 45;
      p.style.cssText = `
        left:${cx}px; top:${cy}px;
        background:${colors[i % colors.length]};
        --dx:${Math.cos(a) * d}px; --dy:${Math.sin(a) * d - 20}px;
        --rot:${Math.random() * 540 - 270}deg;
        animation-delay:${Math.random() * 60}ms`;
      host.appendChild(p);
      setTimeout(() => p.remove(), 1200);
    }
  }

  /** The full-card party for finishing everything on a day. */
  _celebrate() {
    const host = this.shadowRoot.querySelector(".sparkles");
    const card = this.shadowRoot.querySelector("ha-card").getBoundingClientRect();
    const colors = PALETTE_KEYS.map((k) => PALETTE[k].dot);
    const shapes = ["", "", "", "★", "✦", "●"];
    for (let i = 0; i < 70; i++) {
      const p = document.createElement("i");
      p.className = "rain";
      p.textContent = shapes[i % shapes.length];
      p.style.cssText = `
        left:${Math.random() * card.width}px;
        background:${p.textContent ? "transparent" : colors[i % colors.length]};
        color:${colors[(i + 3) % colors.length]};
        --drift:${Math.random() * 90 - 45}px;
        --rot:${Math.random() * 900 - 450}deg;
        animation-delay:${Math.random() * 700}ms;
        animation-duration:${1500 + Math.random() * 1200}ms`;
      host.appendChild(p);
      setTimeout(() => p.remove(), 3200);
    }
    const banner = document.createElement("div");
    banner.className = "banner";
    banner.textContent = "🎉 All done! 🎉";
    host.appendChild(banner);
    setTimeout(() => banner.remove(), 2600);
  }

  _toast(msg) {
    const host = this.shadowRoot.querySelector(".sparkles");
    const t = document.createElement("div");
    t.className = "toast";
    t.textContent = msg;
    host.appendChild(t);
    setTimeout(() => t.remove(), 4000);
  }
}

FamilyTasksCard.styles = `
:host { --r: 22px; }
ha-card {
  position: relative;
  overflow: hidden;
  padding: 14px 14px 18px;
  border-radius: var(--r);
  background: var(--ft-bg, #FCFAF7);
  font-family: var(--paper-font-body1_-_font-family, system-ui, sans-serif);
}

/* ── Header ── */
.head { display: flex; flex-direction: column; gap: 10px; }
.titlerow { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.title {
  flex: 1 1 auto; min-width: 0;
  font-size: 26px; font-weight: 800; letter-spacing: -0.4px;
  color: var(--primary-text-color, #333);
}
.views { display: flex; background: rgba(0,0,0,.05); border-radius: 999px; padding: 3px; }
.viewbtn {
  border: 0; background: transparent; cursor: pointer;
  padding: 7px 16px; border-radius: 999px;
  font-size: 15px; font-weight: 700; color: var(--secondary-text-color, #777);
}
.viewbtn.on { background: #fff; color: var(--primary-text-color, #333); box-shadow: 0 1px 4px rgba(0,0,0,.12); }

.navrow { display: flex; align-items: center; gap: 8px; }
.nav {
  border: 0; cursor: pointer; background: rgba(0,0,0,.05);
  width: 38px; height: 38px; border-radius: 50%;
  font-size: 22px; line-height: 1; color: var(--primary-text-color, #444);
}
.nav.today { width: auto; padding: 0 16px; border-radius: 999px; font-size: 14px; font-weight: 700; }
.range {
  flex: 1 1 auto; text-align: center; min-width: 0;
  font-size: 16px; font-weight: 700; color: var(--secondary-text-color, #666);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}

.people { display: flex; gap: 8px; flex-wrap: wrap; }
.chip {
  display: flex; align-items: center; gap: 8px; cursor: pointer;
  border: 3px solid transparent; border-radius: 999px;
  padding: 6px 14px 6px 8px; background: var(--bg); color: var(--ink);
  font-size: 15px; font-weight: 700;
  transition: transform .15s ease, border-color .15s ease;
}
.chip:hover { transform: translateY(-1px); }
.chip.on { border-color: var(--dot); }
.chip .ava { font-size: 22px; line-height: 1; }
.chip .count {
  min-width: 24px; height: 24px; padding: 0 6px;
  display: inline-flex; align-items: center; justify-content: center;
  background: #fff; border-radius: 999px; font-size: 14px; font-weight: 800;
}
.chip.clear .count { background: rgba(255,255,255,.7); }

/* ── Board ── */
.board { margin-top: 14px; display: grid; gap: 12px; }
.board.week { grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); }

.day {
  background: rgba(0,0,0,.028);
  border-radius: 20px; padding: 12px;
  display: flex; flex-direction: column; gap: 9px;
}
.day.istoday { background: rgba(255,214,120,.20); box-shadow: inset 0 0 0 2px rgba(245,210,91,.55); }
.day.alldone { background: rgba(127,211,166,.18); box-shadow: inset 0 0 0 2px rgba(127,211,166,.5); }
.dayhead { display: flex; align-items: baseline; gap: 8px; }
.dayname { font-size: 17px; font-weight: 800; color: var(--primary-text-color, #333); }
.daycount { margin-left: auto; font-size: 13px; font-weight: 700; color: var(--secondary-text-color, #888); }
.tasks { display: flex; flex-direction: column; gap: 9px; }
.empty { padding: 14px 4px; font-size: 14px; color: var(--secondary-text-color, #999); text-align: center; }

.dayadd {
  border: 2px dashed rgba(0,0,0,.14); background: transparent; cursor: pointer;
  border-radius: 14px; padding: 9px; font-size: 14px; font-weight: 700;
  color: var(--secondary-text-color, #999);
}
.dayadd:hover { border-color: rgba(0,0,0,.3); color: var(--primary-text-color, #555); }

/* ── Task tile ── */
.task {
  display: flex; align-items: center; gap: 11px; cursor: pointer;
  background: var(--bg); color: var(--ink);
  border-radius: 18px; padding: 11px 13px 11px 11px;
  box-shadow: 0 1px 3px rgba(0,0,0,.07);
  transition: transform .18s cubic-bezier(.34,1.56,.64,1), opacity .3s ease, box-shadow .18s ease;
}
.task:hover { transform: translateY(-2px); box-shadow: 0 4px 12px rgba(0,0,0,.10); }
.task.late { box-shadow: 0 0 0 3px #E4572E, 0 1px 3px rgba(0,0,0,.07); }
.task.done { opacity: .5; }
.task.done .tname { text-decoration: line-through; }
.task.done .icon { filter: grayscale(1); }
.task.justdone { animation: pop .45s cubic-bezier(.34,1.56,.64,1); }
@keyframes pop { 0% { transform: scale(1); } 45% { transform: scale(1.06) rotate(-1.2deg); } 100% { transform: scale(1); } }

.check {
  flex: 0 0 auto; cursor: pointer;
  width: 42px; height: 42px; border-radius: 50%;
  border: 3px solid var(--dot); background: rgba(255,255,255,.65);
  display: flex; align-items: center; justify-content: center;
  transition: background .18s ease, transform .18s ease;
}
.check:hover { transform: scale(1.08); }
.check .tick { font-size: 22px; font-weight: 900; color: var(--ink); opacity: 0; transform: scale(.4); transition: all .25s cubic-bezier(.34,1.56,.64,1); }
.task.done .check { background: var(--dot); }
.task.done .check .tick { opacity: 1; transform: scale(1); }

.icon { flex: 0 0 auto; font-size: 30px; line-height: 1; width: 36px; text-align: center; }
.icon .emoji { font-size: 30px; }
.icon ha-icon { --mdc-icon-size: 30px; color: var(--ink); }

.body { min-width: 0; flex: 1 1 auto; }
.tname { font-size: 17px; font-weight: 800; line-height: 1.25; overflow-wrap: anywhere; }
.tnote { font-size: 13px; opacity: .8; margin-top: 2px; overflow-wrap: anywhere; }
.tags { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
.tag {
  display: inline-flex; align-items: center; gap: 4px;
  font-size: 11.5px; font-weight: 700;
  background: rgba(255,255,255,.65); border-radius: 999px; padding: 2px 8px;
}
.tag .pip { width: 8px; height: 8px; border-radius: 50%; background: var(--dot); }
.tag.lateflag { background: #E4572E; color: #fff; }

/* ── FAB ── */
.fab {
  position: absolute; right: 16px; bottom: 16px; cursor: pointer;
  width: 58px; height: 58px; border-radius: 50%; border: 0;
  background: var(--ft-accent, #7FD3A6); color: #17402F;
  font-size: 30px; font-weight: 700; line-height: 1;
  box-shadow: 0 6px 18px rgba(0,0,0,.20);
  transition: transform .18s cubic-bezier(.34,1.56,.64,1);
}
.fab:hover { transform: scale(1.08) rotate(90deg); }

/* ── Effects layer ── */
.sparkles { position: absolute; inset: 0; pointer-events: none; overflow: hidden; z-index: 5; }
.confetti {
  position: absolute; width: 9px; height: 9px; border-radius: 2px;
  animation: fly .95s cubic-bezier(.15,.7,.4,1) forwards;
}
@keyframes fly {
  0% { transform: translate(0,0) rotate(0); opacity: 1; }
  100% { transform: translate(var(--dx), calc(var(--dy) + 60px)) rotate(var(--rot)); opacity: 0; }
}
.rain {
  position: absolute; top: -24px; width: 11px; height: 11px; border-radius: 3px;
  font-size: 16px; font-style: normal; line-height: 11px; text-align: center;
  animation-name: fall; animation-timing-function: linear; animation-fill-mode: forwards;
}
@keyframes fall {
  0% { transform: translate(0,-24px) rotate(0); opacity: 1; }
  100% { transform: translate(var(--drift), 420px) rotate(var(--rot)); opacity: .1; }
}
.banner {
  position: absolute; left: 50%; top: 42%; transform: translate(-50%,-50%);
  font-size: clamp(26px, 7vw, 44px); font-weight: 900; white-space: nowrap;
  color: #2F7A57; text-shadow: 0 3px 0 #fff, 0 6px 18px rgba(0,0,0,.18);
  animation: cheer 2.6s cubic-bezier(.34,1.56,.64,1) forwards;
}
@keyframes cheer {
  0% { transform: translate(-50%,-50%) scale(.3); opacity: 0; }
  20% { transform: translate(-50%,-50%) scale(1.12); opacity: 1; }
  35% { transform: translate(-50%,-50%) scale(1); }
  80% { opacity: 1; }
  100% { transform: translate(-50%,-70%) scale(.95); opacity: 0; }
}
.toast {
  position: absolute; left: 50%; bottom: 20px; transform: translateX(-50%);
  background: #E4572E; color: #fff; border-radius: 12px; padding: 10px 16px;
  font-size: 14px; font-weight: 700; max-width: 90%; text-align: center;
  pointer-events: none;
}

/* ── Dialog ── */
.modal {
  position: fixed; inset: 0; z-index: 20;
  background: rgba(30,26,22,.42); backdrop-filter: blur(3px);
  display: flex; align-items: center; justify-content: center; padding: 16px;
  animation: fade .18s ease;
}
@keyframes fade { from { opacity: 0; } to { opacity: 1; } }
.sheet {
  background: #FCFAF7; border-radius: 26px; padding: 20px;
  width: min(520px, 100%); max-height: 88vh; overflow: auto;
  box-shadow: 0 20px 60px rgba(0,0,0,.3);
  display: flex; flex-direction: column; gap: 14px;
  animation: rise .25s cubic-bezier(.34,1.56,.64,1);
  font-family: system-ui, sans-serif; color: #333;
}
@keyframes rise { from { transform: translateY(24px) scale(.97); opacity: 0; } to { transform: none; opacity: 1; } }
.sheettitle { font-size: 22px; font-weight: 800; }
.fld { display: flex; flex-direction: column; gap: 6px; }
.fld > span { font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: .6px; color: #8A8078; }
.fld em { font-style: normal; font-weight: 600; text-transform: none; letter-spacing: 0; }
.fld input {
  border: 2px solid rgba(0,0,0,.10); border-radius: 14px;
  padding: 12px 14px; font-size: 16px; font-family: inherit; background: #fff; color: #333;
}
.fld input:focus { outline: none; border-color: #7FD3A6; }
.pickrow { display: flex; gap: 7px; flex-wrap: wrap; }
.pick {
  cursor: pointer; border: 3px solid transparent; border-radius: 14px;
  background: rgba(0,0,0,.05); padding: 8px 12px;
  font-size: 14px; font-weight: 700; font-family: inherit; color: #444;
  display: inline-flex; align-items: center; gap: 6px;
}
.pick.on { border-color: #7FD3A6; background: #fff; }
.pick.owner { background: var(--bg); color: var(--ink); }
.pick.ico { font-size: 24px; padding: 6px 9px; }
.pick.swatch { width: 40px; height: 40px; padding: 0; border-radius: 50%; background: var(--bg); box-shadow: inset 0 0 0 4px var(--dot); }
.pick.swatch.on { border-color: #333; }
.sheetbtns { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 4px; }
.sheetbtns .right { display: flex; gap: 10px; margin-left: auto; }
.btn {
  cursor: pointer; border: 0; border-radius: 14px; padding: 12px 20px;
  font-size: 15px; font-weight: 800; font-family: inherit;
}
.btn.primary { background: #7FD3A6; color: #17402F; }
.btn.ghost { background: rgba(0,0,0,.06); color: #555; }
.btn.danger { background: #FFE1E6; color: #9B3B52; }
.btn.linky { background: transparent; color: #8A8078; text-decoration: underline; padding: 4px; font-weight: 600; font-size: 13px; }
.btn:disabled { opacity: .5; cursor: default; }

/* ── Delete confirmation ──
 * Ordered so the safe choice is first, biggest and focused. The destructive
 * buttons are deliberately narrower and quieter than "Keep it". */
.modal.confirm .sheet.small { width: min(400px, 100%); text-align: center; align-items: stretch; }
.confirmicon { font-size: 46px; line-height: 1; }
.confirmicon ha-icon { --mdc-icon-size: 46px; }
.confirmnote { font-size: 14px; color: #8A8078; line-height: 1.45; }
.confirmbtns { display: flex; flex-direction: column; gap: 8px; margin-top: 6px; }
.btn.wide { padding: 15px 20px; font-size: 16px; }
.confirmbtns .btn.danger { font-size: 14px; padding: 10px 16px; }
.confirmbtns .btn.danger:hover { background: #F7C5CF; }

/* ── Narrow (phone, 390px) ──
 * Week view stacks rather than scrolling sideways: a horizontal scroller hides
 * days behind a gesture nobody discovers on a wall panel. */
@media (max-width: 560px) {
  .board.week { grid-template-columns: 1fr; }
  .title { font-size: 22px; }
  .task { padding: 10px; gap: 9px; }
  .check { width: 38px; height: 38px; }
  .icon, .icon .emoji { font-size: 26px; }
  .tname { font-size: 16px; }
  .fab { width: 52px; height: 52px; right: 12px; bottom: 12px; }
  .sheet { padding: 16px; border-radius: 20px; }
}

@media (prefers-reduced-motion: reduce) {
  .confetti, .rain, .banner { display: none; }
  .task, .check, .fab, .chip { transition: none; }
  .task.justdone { animation: none; }
}
`;

customElements.define("family-tasks-card", FamilyTasksCard);

window.customCards = window.customCards || [];
window.customCards.push({
  type: "family-tasks-card",
  name: "Family Tasks",
  description: "A friendly day/week task board backed by local_todo lists.",
  preview: false,
});

console.info(`%c FAMILY-TASKS-CARD %c ${CARD_VERSION} `,
  "background:#7FD3A6;color:#17402F;font-weight:700;border-radius:4px 0 0 4px",
  "background:#333;color:#fff;border-radius:0 4px 4px 0");
