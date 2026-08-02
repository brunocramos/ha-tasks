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

const CARD_VERSION = "1.7.0";

/* ── Pastel palette ────────────────────────────────────────────────────────
 * Chosen to stay legible on the wall iPad at reduced brightness: the tile
 * background is the pastel, the text is the deep variant of the same hue, so
 * contrast survives dimming (a pastel-on-white label does not).
 */
/* Each colour carries a full DARK pair, not just a dimmed version of the light
 * one. Dimming a pastel gives you a slightly grubby pastel — still a light tile
 * glowing on a dark page, which is what makes a dark theme tiring to look at.
 * `nbg` is a genuinely dark tint of the same hue and `nink` a light one, so the
 * tile inverts while staying recognisably "the mint one". `dot` is shared: it
 * reads as an accent against both. */
const PALETTE = {
  blush:  { bg: "#FFE1E6", ink: "#9B3B52", dot: "#F5A3B4", nbg: "#43222B", nink: "#FFD1DA" },
  peach:  { bg: "#FFE7D3", ink: "#9C5527", dot: "#FBB683", nbg: "#452A19", nink: "#FFDABC" },
  butter: { bg: "#FFF4CC", ink: "#8A6B12", dot: "#F5D25B", nbg: "#3F3313", nink: "#FFECB3" },
  mint:   { bg: "#D8F5E3", ink: "#256B49", dot: "#7FD3A6", nbg: "#193A2A", nink: "#C2EED2" },
  sage:   { bg: "#E4EEDA", ink: "#4C6635", dot: "#A9C88E", nbg: "#2E3B26", nink: "#D9E8CA" },
  sky:    { bg: "#D9ECFB", ink: "#245C86", dot: "#84C0E8", nbg: "#183044", nink: "#CBE4F8" },
  lilac:  { bg: "#E9E1FA", ink: "#553C8B", dot: "#B5A0E6", nbg: "#2E2343", nink: "#DBCFF5" },
  rose:   { bg: "#FADCEF", ink: "#8C3670", dot: "#EFA4D4", nbg: "#3F1E35", nink: "#F6CFEA" },
  sand:   { bg: "#F0E6D8", ink: "#71583A", dot: "#CBB08A", nbg: "#382D21", nink: "#E8DAC7" },
  aqua:   { bg: "#D5F2F2", ink: "#1F6A6A", dot: "#7FD6D6", nbg: "#143A39", nink: "#C2ECEC" },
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

/* Parts of the day. Skylight groups tasks this way and it is the single most
 * useful thing for a child who cannot read a clock: "what do I do NOW" becomes
 * answerable without an adult. `anytime` renders unbanded. */
const BANDS = [
  { v: "morning",   label: "Morning",   icon: "🌅", from: 0,  to: 11 },
  { v: "afternoon", label: "Afternoon", icon: "☀️", from: 12, to: 16 },
  { v: "evening",   label: "Evening",   icon: "🌙", from: 17, to: 23 },
  { v: "anytime",   label: "Anytime",   icon: "🕒", from: 0,  to: 23 },
];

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

/**
 * Start of the week containing `s`, honouring where the week actually begins.
 *
 * `firstDay` is 0=Sunday … 6=Saturday. Home Assistant carries the user's own
 * setting in `hass.locale.first_weekday` ("sunday", "monday", … or "language",
 * meaning "ask the locale"), so this is not a constant: a US household starts
 * Sunday and a UK one starts Monday, and a week grid that disagrees with the
 * wall calendar next to it is quietly wrong every single day.
 */
function startOfWeek(s, firstDay = 1) {
  const dow = weekdayOf(s);
  return addDays(s, -((dow - firstDay + 7) % 7));
}

const DAY_INDEX = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };

/** Resolve hass.locale.first_weekday to 0–6, falling back to the language. */
function firstWeekday(hass) {
  const pref = hass && hass.locale && hass.locale.first_weekday;
  if (pref && pref !== "language" && pref in DAY_INDEX) return DAY_INDEX[pref];
  // "language" (or no preference): ask Intl, which knows per-region rules.
  try {
    const lang = (hass && hass.locale && hass.locale.language) || navigator.language;
    const info = new Intl.Locale(lang).weekInfo || new Intl.Locale(lang).getWeekInfo();
    // Intl reports 1=Monday … 7=Sunday; this file uses 0=Sunday … 6=Saturday.
    if (info && info.firstDay) return info.firstDay % 7;
  } catch (e) {
    /* Intl.Locale.weekInfo is not everywhere yet — Monday is the safe default. */
  }
  return 1;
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

/**
 * Inline custom properties for a tinted element.
 *
 * Emits both pairs and lets CSS choose, so switching mode is one class on the
 * host: no re-render, nothing to keep in sync.
 *
 * CRITICALLY it does NOT emit --bg or --ink. An inline custom-property
 * declaration beats every stylesheet rule for that same property on that same
 * element, so a night rule saying `--bg: var(--bg-d)` silently lost to the
 * inline `--bg` and tiles stayed pastel however dark the page got. --bg and
 * --ink are resolved from these in the stylesheet instead, where the night
 * rule can win normally.
 */
const tint = (p) =>
  `--bg-l:${p.bg};--ink-l:${p.ink};--bg-d:${p.nbg || p.bg};--ink-d:${p.nink || p.ink};--dot:${p.dot}`;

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
    this._seenOpen = new Set(); // scopes actually observed with open work
    this._page = "tasks";       // tasks | score | report
    this._fetchToken = 0;
  }

  static getStubConfig() {
    return {
      type: "custom:family-tasks-card",
      title: "Family tasks",
      owners: [
        { id: "alice", name: "Alice", list: "todo.tasks_alice", color: "sky", avatar: "👧" },
        { id: "bob", name: "Bob", list: "todo.tasks_bob", color: "rose", avatar: "🧒" },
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
      this._loadPrefs();
      this._subscribe();
      return;
    }
    // Reward helpers are NOT todo entities, so nothing else here notices them.
    // The scoreboard is made of these numbers; without this it sits stale until
    // something unrelated forces a render.
    const stamp = this._rewardEntities()
      .map((e) => {
        const s = hass.states[e];
        return s ? s.state : "?";
      })
      .join("|");
    if (stamp !== this._rewardStamp) {
      this._rewardStamp = stamp;
      if (!this._loading) this._render();
    }
  }

  /**
   * Live item updates.
   *
   * REPLACES a "watch the entity's state for changes" scheme, which was subtly
   * and badly broken: a todo entity's state is its count of INCOMPLETE items,
   * so anything that does not change that count fires no state event at all.
   * Verified against the live API — deleting a *completed* task left both
   * `state` and `last_updated` untouched. So deleting, renaming, recolouring,
   * restarring and reordering were all invisible to every other client, and to
   * this one whenever the change came from elsewhere.
   *
   * `todo/item/subscribe` is what Home Assistant's own To-do panel uses: it
   * pushes the whole list on every change, whatever changed. One subscription
   * per list, torn down on disconnect.
   */
  async _subscribe() {
    if (!this._hass || !this._config || this._subs) return;
    this._subs = [];
    for (const entity_id of this._lists()) {
      try {
        const unsub = await this._hass.connection.subscribeMessage(
          (msg) => {
            this._items = { ...this._items, [entity_id]: (msg && msg.items) || [] };
            this._loading = false;
            this._render();
          },
          { type: "todo/item/subscribe", entity_id }
        );
        this._subs.push(unsub);
      } catch (err) {
        // Older cores, or a list that vanished: fall back to a one-shot read so
        // the board still works, just without live updates from other devices.
        this._fetchAll();
      }
    }
  }

  /* ── Theme ───────────────────────────────────────────────────────────────
   * Stored with `frontend/set_user_data`, which is Home Assistant's own
   * per-user store: it is keyed to the logged-in account, not the browser, so
   * the choice follows a person to their phone instead of being a localStorage
   * setting each device learns separately. (localStorage would also be shared
   * by everyone on the wall tablet, which is the opposite of "per user".)
   */
  async _loadPrefs() {
    const fallback = { mode: "auto", dayStart: 7, nightStart: 19 };
    try {
      const r = await this._hass.callWS({ type: "frontend/get_user_data", key: "family_tasks" });
      this._prefs = { ...fallback, ...((r && r.value) || {}) };
    } catch (e) {
      this._prefs = fallback;
    }
    this._applyTheme();
    this._render();
  }

  async _savePrefs(patch) {
    this._prefs = { ...(this._prefs || {}), ...patch };
    this._applyTheme();
    this._render();
    try {
      await this._hass.callWS({
        type: "frontend/set_user_data",
        key: "family_tasks",
        value: this._prefs,
      });
    } catch (e) {
      this._toast("Could not save the setting for next time.");
    }
  }

  /** Is the board dark right now? */
  _isNight() {
    const p = this._prefs || { mode: "auto" };
    if (p.mode === "dark") return true;
    if (p.mode === "light") return false;
    const h = new Date().getHours();
    const day = Number(p.dayStart ?? 7);
    const night = Number(p.nightStart ?? 19);
    // Handles a night window that wraps past midnight (e.g. 22:00 → 06:00).
    return day <= night ? h < day || h >= night : h < day && h >= night;
  }

  _applyTheme() {
    // The class goes on the HOST, not on ha-card: the colour tokens live in
    // :host so that modals — appended as siblings of ha-card in the shadow
    // root — inherit them. Putting it on ha-card left every dialog with an
    // undefined --surface, i.e. no background and unstyled text.
    this.classList.toggle("night", this._isNight());
    // In auto mode the board must cross over on its own — nobody reopens a wall
    // panel at sunset. Checked once a minute; cheap, and only re-renders on a change.
    if (this._themeTimer) clearInterval(this._themeTimer);
    this._themeTimer = setInterval(() => {
      const want = this._isNight();
      if (want !== this._wasNight) {
        this._wasNight = want;
        this.classList.toggle("night", want);
      }
    }, 60000);
    this._wasNight = this._isNight();
  }

  _rewardEntities() {
    return this._config.owners.flatMap((o) => [
      `input_number.tasks_stars_${o.id}`,
      `input_number.tasks_streak_${o.id}`,
    ]);
  }

  getCardSize() {
    return 12;
  }

  _lists() {
    return [...this._config.owners.map((o) => o.list), this._config.recurring_list];
  }

  /** Where the week starts: card config wins, then HA's locale, then Monday. */
  _firstDay() {
    const c = this._config && this._config.first_weekday;
    if (c != null && c !== "" && c !== "auto") {
      if (typeof c === "number") return ((c % 7) + 7) % 7;
      const k = String(c).toLowerCase();
      if (k in DAY_INDEX) return DAY_INDEX[k];
    }
    return firstWeekday(this._hass);
  }

  /**
   * The owner that unassigned work parks on.
   *
   * An "up for grabs" task cannot sit on a person's list — it would count
   * toward their remaining total, which is exactly what it is not. Mark one
   * owner `shared: true` in the card config; otherwise the last owner is used,
   * since that is conventionally the household/"Everyone" entry. Returns null
   * when there is only one owner, and the picker then hides the option rather
   * than offering somewhere meaningless to put it.
   */
  _sharedOwner() {
    const owners = this._config.owners;
    if (owners.length < 2) return null;
    return owners.find((o) => o.shared) || owners[owners.length - 1];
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
          // Part of day. Pre-readers cannot read a clock, so "when do I do
          // this" has to be a band, not a time. `anytime` is the default and
          // renders unbanded so simple boards stay simple.
          band: BANDS.some((b) => b.v === meta.when) ? meta.when : "anytime",
          // Stars are per task on purpose: if putting shoes away is worth the
          // same as mowing the lawn, the whole scheme stops meaning anything.
          stars: meta.stars == null || meta.stars === "" ? 1 : Math.max(0, parseInt(meta.stars, 10) || 0),
          // Claimable work sits on a shared list until somebody takes it.
          claim: meta.claim === "1",
          // Manual sort position within its day. Blank sorts after numbered.
          order: meta.order === "" || meta.order == null ? null : parseInt(meta.order, 10),
          // Subtask of a routine, referencing the parent's series key.
          parent: meta.parent || "",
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
  _tasksForDay(day, all, ignoreFilter) {
    const today = todayYmd();
    const isToday = day === today;
    return all
      .filter((t) => {
        if (!ignoreFilter && this._filterOwner && t.owner.id !== this._filterOwner) return false;
        if (!t.due) return isToday && !t.done; // undated work sits on today
        if (t.due === day) return true;
        return isToday && !t.done && t.due < today;
      })
      .sort((a, b) => this._compare(a, b, today));
  }

  /**
   * Sort order within a day.
   *
   * A MANUAL position beats everything except "done sinks to the bottom" —
   * if somebody dragged a task to the top, an overdue one arriving later must
   * not silently steal that slot. Unordered tasks keep the old behaviour and
   * sort after the ordered ones, so a board nobody has ever dragged looks
   * exactly as it did before.
   */
  _compare(a, b, today) {
    if (a.done !== b.done) return a.done ? 1 : -1;
    const oa = a.order == null || Number.isNaN(a.order) ? null : a.order;
    const ob = b.order == null || Number.isNaN(b.order) ? null : b.order;
    if (oa !== null || ob !== null) {
      if (oa === null) return 1;
      if (ob === null) return -1;
      if (oa !== ob) return oa - ob;
    }
    const la = a.due && a.due < today ? daysBetween(a.due, today) : 0;
    const lb = b.due && b.due < today ? daysBetween(b.due, today) : 0;
    if (la !== lb) return lb - la; // most overdue first
    return a.title.localeCompare(b.title);
  }

  /* ── Rendering ─────────────────────────────────────────────────────────── */

  _render() {
    if (!this._config) return;
    if (!this.shadowRoot.querySelector("ha-card")) this._scaffold();

    const root = this.shadowRoot;
    const page = this._page || "tasks";
    root.querySelectorAll(".tab").forEach((b) => b.classList.toggle("on", b.dataset.page === page));
    // The board's own chrome belongs to the board; the other pages get the
    // whole area, so hide rather than reflow.
    const onTasks = page === "tasks";
    root.querySelector(".head").style.display = onTasks ? "" : "none";
    root.querySelector(".board").style.display = onTasks ? "" : "none";
    root.querySelector(".fab").style.display = onTasks ? "" : "none";
    root.querySelector(".panel").style.display = onTasks ? "none" : "";

    const themeBtn = root.querySelector(".themebtn");
    if (themeBtn) {
      const night = this._isNight();
      const auto = (this._prefs || {}).mode === "auto";
      themeBtn.textContent = night ? "🌙" : "☀️";
      themeBtn.title = auto ? "Auto — tap to override" : night ? "Dark" : "Light";
      themeBtn.classList.toggle("auto", auto);
    }

    const all = this._tasks();
    if (!onTasks) {
      const panel = root.querySelector(".panel");
      panel.innerHTML =
        page === "score"
          ? this._scoreboardMarkup(all)
          : page === "report"
          ? this._reportMarkup(all)
          : this._settingsMarkup();
      this._wirePanel(panel);
      return;
    }

    const days =
      this._view === "week"
        ? Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(this._anchor, this._firstDay()), i))
        : [this._anchor];

    this._renderHeader(all, days);
    this._renderBoard(all, days);
  }

  _scaffold() {
    this.shadowRoot.innerHTML = `
      <style>${FamilyTasksCard.styles}</style>
      <ha-card>
        <div class="topbar">
          <div class="navbtns">
            <button class="navto" data-to="home" title="Home dashboard">🏠<span>Home</span></button>
            <button class="navto" data-to="overview" title="Overview">☰<span>Overview</span></button>
          </div>
          <div class="tabs">
            <button class="tab" data-page="tasks">🧸<span>Tasks</span></button>
            <button class="tab" data-page="score">⭐<span>Scoreboard</span></button>
            <button class="tab" data-page="report">📊<span>Report</span></button>
          </div>
          <div class="navbtns right">
            <button class="navto themebtn" title="Light / dark"></button>
            <button class="navto" data-page="settings" title="Settings">⚙️</button>
          </div>
        </div>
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
          <div class="people" role="radiogroup" aria-label="Filter by person"></div>
        </div>
        <div class="board"></div>
        <div class="panel"></div>
        <button class="fab" title="Add a task">＋</button>
        <div class="sparkles"></div>
      </ha-card>
    `;
    const root = this.shadowRoot;
    root.querySelector(".tabs").addEventListener("click", (e) => {
      const b = e.target.closest(".tab");
      if (!b) return;
      this._page = b.dataset.page;
      this._render();
    });
    root.querySelector(".topbar").addEventListener("click", (e) => {
      const nav = e.target.closest(".navto");
      if (!nav) return;
      if (nav.dataset.page) {
        this._page = nav.dataset.page;
        this._render();
        return;
      }
      if (nav.classList.contains("themebtn")) {
        // The top-bar button is a manual override. Cycling back to auto lives
        // in Settings, so a tap here is never ambiguous — it just flips.
        this._savePrefs({ mode: this._isNight() ? "light" : "dark" });
        return;
      }
      // Navigate rather than history.back(): on a kiosk the board is often the
      // first page loaded, so there is no history to go back to.
      const path =
        nav.dataset.to === "home"
          ? this._config.home_path || "/home-dashboard/home"
          : this._config.overview_path || "/lovelace/0";
      history.pushState(null, "", path);
      window.dispatchEvent(new CustomEvent("location-changed", { bubbles: true, composed: true }));
    });
    root.querySelector(".views").addEventListener("click", (e) => {
      const b = e.target.closest(".viewbtn");
      if (!b) return;
      this._view = b.dataset.view;
      this._anchor = this._view === "week" ? startOfWeek(todayYmd(), this._firstDay()) : todayYmd();
      this._render();
    });
    root.querySelector(".navrow").addEventListener("click", (e) => {
      const b = e.target.closest(".nav");
      if (!b) return;
      const step = Number(b.dataset.nav);
      if (step === 0) this._anchor = this._view === "week" ? startOfWeek(todayYmd(), this._firstDay()) : todayYmd();
      else this._anchor = addDays(this._anchor, step * (this._view === "week" ? 7 : 1));
      this._render();
    });
    root.querySelector(".people").addEventListener("click", (e) => {
      const c = e.target.closest(".chip");
      if (!c) return;
      this._filterOwner =
        c.dataset.owner === "__all__" || this._filterOwner === c.dataset.owner
          ? null
          : c.dataset.owner;
      this._render();
    });
    root.querySelector(".fab").addEventListener("click", () => this._openDialog(null));
    root.querySelector(".board").addEventListener("click", (e) => {
      // A drag that ends on the tile it started on still fires a click; without
      // this the drop would immediately reopen the edit sheet.
      if (this._justDragged) {
        this._justDragged = false;
        return;
      }
      const claim = e.target.closest(".claim");
      if (claim) {
        e.stopPropagation();
        this._openClaim(claim.closest(".task").dataset.uid);
        return;
      }
      const subcheck = e.target.closest(".subcheck");
      if (subcheck) {
        e.stopPropagation();
        this._toggle(subcheck.closest(".sub").dataset.uid);
        return;
      }
      const check = e.target.closest(".check");
      if (check) {
        e.stopPropagation();
        this._toggle(check.closest(".task").dataset.uid);
        return;
      }
      const sub = e.target.closest(".sub");
      if (sub) {
        this._openDialog(sub.dataset.uid);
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
    this._wireDrag(root.querySelector(".board"));
  }

  /**
   * Drag to reschedule and reorder — working on iPad, iPhone and desktop.
   *
   * WHY NOT HTML5 DRAG-AND-DROP: iOS Safari never fires it from a plain touch,
   * which made the whole feature invisible on the surface this board actually
   * lives on. It is gone; this is the only drag path, so behaviour is identical
   * everywhere rather than "desktop gets the good one".
   *
   * THE ONE TRICK THAT MAKES TOUCH WORK — press and hold first.
   * A browser decides "this gesture is a scroll" on the first move, and once it
   * has started scrolling, `preventDefault()` on touchmove is ignored. So we
   * wait: LONG_PRESS ms with the finger essentially still. During that time
   * nothing has moved, so the browser has not committed to a scroll, and from
   * the moment the press promotes to a drag every touchmove is cancelled. Move
   * before the timer and it was a scroll all along — we cancel and never
   * interfere. This is exactly the Trello / SortableJS behaviour, and it is why
   * `touch-action: none` is NOT set on the tiles: doing that would kill
   * scrolling the board with a finger that happens to start on a task, which on
   * a full screen of tasks means killing scrolling entirely.
   *
   * The listener must be non-passive (`{passive: false}`) or preventDefault is
   * a no-op and the page scrolls out from under the drag.
   */
  _wireDrag(board) {
    const LONG_PRESS = 200; // ms of stillness that turns a press into a drag
    const SLOP = 12;        // px of movement before then = it was a scroll

    const press = { timer: null, x: 0, y: 0, uid: null, el: null };
    this._drag = null;

    const clearPress = () => {
      if (press.timer) clearTimeout(press.timer);
      press.timer = null;
      press.uid = null;
      press.el = null;
    };

    const begin = (pt, el) => {
      const r = el.getBoundingClientRect();
      const ghost = el.cloneNode(true);
      ghost.classList.add("ghost");
      ghost.style.width = `${r.width}px`;
      ghost.style.left = `${r.left}px`;
      ghost.style.top = `${r.top}px`;
      this.shadowRoot.querySelector(".sparkles").appendChild(ghost);
      el.classList.add("dragging");
      this._drag = {
        uid: press.uid,
        el,
        ghost,
        dx: pt.clientX - r.left,
        dy: pt.clientY - r.top,
        moved: false,
      };
      // A short buzz is the only "you picked it up" signal a finger gets.
      if (navigator.vibrate) navigator.vibrate(15);
    };

    const moveTo = (pt) => {
      const d = this._drag;
      if (!d) return;
      d.ghost.style.left = `${pt.clientX - d.dx}px`;
      d.ghost.style.top = `${pt.clientY - d.dy}px`;

      // The ghost sits under the finger, so it must not be hit-testable or it
      // would always be its own drop target.
      const under = this.shadowRoot.elementFromPoint(pt.clientX, pt.clientY);
      const overTask = under && under.closest ? under.closest(".task:not(.ghost)") : null;
      const overDay = under && under.closest ? under.closest(".day") : null;

      board.querySelectorAll(".dropinto, .dropday")
        .forEach((el) => el.classList.remove("dropinto", "dropday"));
      if (overTask && overTask.dataset.uid !== d.uid) overTask.classList.add("dropinto");
      else if (overDay) overDay.classList.add("dropday");
      d.overTask = overTask && overTask.dataset.uid !== d.uid ? overTask : null;
      d.overDay = overDay;

      // Auto-scroll near the edges: in week view on a phone the target day is
      // usually off-screen, and a drag you cannot complete is worse than none.
      const M = 70;
      if (pt.clientY < M) this._autoScroll(-1);
      else if (pt.clientY > window.innerHeight - M) this._autoScroll(1);
      else this._autoScroll(0);
    };

    const finish = async () => {
      const d = this._drag;
      this._drag = null;
      this._autoScroll(0);
      if (!d) return;
      d.ghost.remove();
      d.el.classList.remove("dragging");
      board.querySelectorAll(".dropinto, .dropday")
        .forEach((el) => el.classList.remove("dropinto", "dropday"));
      // Suppress the click the browser synthesises at the end of the gesture,
      // which would otherwise open the edit sheet on every drop.
      this._justDragged = true;
      setTimeout(() => (this._justDragged = false), 350);

      if (d.overTask) {
        await this._reorder(d.uid, d.overTask.dataset.uid, d.overTask.dataset.day);
      } else if (d.overDay) {
        await this._reschedule(d.uid, d.overDay.dataset.day);
      }
    };

    const down = (pt, target) => {
      // Steps are not draggable — reordering inside a routine is a different
      // gesture from moving the routine, and conflating them loses tasks.
      const el = target.closest && target.closest(".task");
      if (!el || target.closest(".check") || target.closest(".claim") || target.closest(".sub")) {
        return;
      }
      press.x = pt.clientX;
      press.y = pt.clientY;
      press.uid = el.dataset.uid;
      press.el = el;
      el.classList.add("pressing");
      press.timer = setTimeout(() => {
        press.timer = null;
        el.classList.remove("pressing");
        begin(pt, el);
      }, LONG_PRESS);
    };

    const move = (pt, ev) => {
      if (this._drag) {
        // Committed to a drag: stop the page moving with it.
        if (ev.cancelable) ev.preventDefault();
        moveTo(pt);
        return;
      }
      if (!press.timer) return;
      if (Math.abs(pt.clientX - press.x) > SLOP || Math.abs(pt.clientY - press.y) > SLOP) {
        if (press.el) press.el.classList.remove("pressing");
        clearPress(); // it was a scroll
      }
    };

    const up = () => {
      if (press.el) press.el.classList.remove("pressing");
      clearPress();
      if (this._drag) finish();
    };

    /* Touch. touchmove MUST be non-passive — see the comment above. */
    board.addEventListener("touchstart", (e) => {
      if (e.touches.length !== 1) return; // two fingers is a pinch or a scroll
      down(e.touches[0], e.target);
    }, { passive: true });
    board.addEventListener("touchmove", (e) => move(e.touches[0], e), { passive: false });
    board.addEventListener("touchend", up, { passive: true });
    board.addEventListener("touchcancel", up, { passive: true });

    /* Mouse. Same core, same long press, so the two behave identically. */
    board.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      down(e, e.target);
    });
    this._onWinMove = (e) => move(e, e);
    this._onWinUp = () => up();
    window.addEventListener("mousemove", this._onWinMove);
    window.addEventListener("mouseup", this._onWinUp);
  }

  /** Edge auto-scroll while dragging. dir: -1 up, 1 down, 0 stop. */
  _autoScroll(dir) {
    if (dir === 0) {
      if (this._scrollTimer) clearInterval(this._scrollTimer);
      this._scrollTimer = null;
      return;
    }
    if (this._scrollTimer) return;
    this._scrollTimer = setInterval(() => {
      // The scroller is HA's view container, not the window, in panel mode —
      // scrolling both is harmless and covers either layout.
      const el = this.closest("hui-view") || document.scrollingElement;
      if (el && el.scrollBy) el.scrollBy(0, dir * 14);
      window.scrollBy(0, dir * 14);
    }, 16);
  }

  disconnectedCallback() {
    // Window listeners and websocket subscriptions outlive the card otherwise,
    // and a dashboard that switches views repeatedly would stack a set per visit.
    if (this._onWinMove) window.removeEventListener("mousemove", this._onWinMove);
    if (this._onWinUp) window.removeEventListener("mouseup", this._onWinUp);
    if (this._subs) {
      for (const unsub of this._subs) {
        try {
          unsub();
        } catch (e) {
          /* already gone */
        }
      }
      this._subs = null;
    }
    this._autoScroll(0);
  }

  connectedCallback() {
    // Re-subscribe after the card is moved or the view is revisited.
    if (this._hass && !this._subs) this._subscribe();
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

    // Counted over the visible DAYS but ignoring the owner filter: how much
    // somebody has left is a fact about them, not about who the board is
    // filtered to. Counting the filtered set made every other chip fall to
    // zero — and a zero renders as a tick, so filtering to one person made
    // everyone ELSE look ticked and nothing ever appeared to un-tick.
    const visible = new Set();
    for (const day of days) for (const t of this._tasksForDay(day, all, true)) visible.add(t.uid);
    const remaining = {};
    for (const t of all) {
      // `!t.parent`: a routine counts once, not once per step — otherwise the
      // chip disagrees with the day header, which counts the same way.
      if (!visible.has(t.uid) || t.done || t.parent) continue;
      remaining[t.owner.id] = (remaining[t.owner.id] || 0) + 1;
    }

    // A single-select filter, so it is built as a real radio group.
    //
    // TWO THINGS WERE WRONG BEFORE. A count of zero rendered as "✓", which read
    // as a ticked checkbox and competed with the actual selection state for the
    // same visual — hence "I can't tell which one is selected". And with no
    // filter applied NOTHING was selected, so the control had a state with no
    // visible answer to "which is on?". There is now an explicit All chip, so
    // exactly one chip is always selected, and the count is always a number.
    const total = Object.values(remaining).reduce((a, b) => a + b, 0);
    const chip = (id, cls, avatar, label, n, on) => `
      <button class="chip ${cls} ${on ? "on" : ""}" data-owner="${esc(id)}"
              role="radio" aria-checked="${on}">
        <span class="ava">${avatar}</span>
        <span class="who">${esc(label)}</span>
        <span class="count">${n}</span>
      </button>`;

    root.querySelector(".people").innerHTML =
      chip("__all__", "allchip", "👥", "All", total, !this._filterOwner) +
      this._config.owners
        .map((o) => {
          const p = PALETTE[o.color] || PALETTE[DEFAULT_COLOR];
          return `<span class="chipwrap" style="${tint(p)}">${chip(
            o.id,
            "",
            iconMarkup(o.avatar || "🙂"),
            o.name || o.id,
            remaining[o.id] || 0,
            this._filterOwner === o.id
          )}</span>`;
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
        // Steps do not add to the count: "get ready for bed" is one thing to
        // do, and counting its four steps separately makes a tidy day look
        // like a mountain.
        const open = tasks.filter((t) => !t.done && !t.parent).length;
        const allDone = tasks.length > 0 && open === 0;
        const isToday = day === todayYmd();
        return `
          <section class="day ${isToday ? "istoday" : ""} ${allDone ? "alldone" : ""}" data-day="${day}">
            <header class="dayhead">
              <div class="dayname">${esc(humanDay(day))}</div>
              <div class="daycount">${open === 0 ? (tasks.length ? "all done 🎉" : "") : `${open} left`}</div>
            </header>
            <div class="tasks">
              ${this._tasksMarkup(tasks, day) ||
                `<div class="empty">Nothing here yet</div>`}
            </div>
            <button class="dayadd" data-day="${day}">＋ Add</button>
          </section>`;
      })
      .join("");

    // Celebrate a genuine TRANSITION into "all done", never merely arriving at
    // a scope that was already clear.
    //
    // The gate is per scope (day + owner filter), because a single global "have
    // I ever seen open work" flag fires a party the moment you filter to
    // somebody who happens to be finished — which is not an achievement, it is
    // a tap. `_seenOpen` records the scopes this card has actually watched be
    // unfinished, so only those can graduate.
    let partied = false;
    for (const day of days) {
      const tasks = this._tasksForDay(day, all);
      const allDone = tasks.length > 0 && tasks.every((t) => t.done);
      const id = `${day}:${this._filterOwner || "*"}`;
      if (!allDone) {
        this._seenOpen.add(id);
        this._celebrated.delete(id);
        continue;
      }
      if (this._seenOpen.has(id) && !this._celebrated.has(id)) {
        this._celebrated.add(id);
        // At most one party per render: clearing the last task of a week view
        // must not stack seven overlapping confetti storms.
        if (!partied) {
          partied = true;
          this._celebrate();
        }
      }
    }
  }

  /**
   * A day's tasks, grouped into parts of the day and with routine subtasks
   * nested under their parent.
   *
   * Banding only appears once something is actually banded — a board where
   * everything is "anytime" renders as a plain list, so the feature costs
   * nothing to households that ignore it.
   */
  _tasksMarkup(tasks, day) {
    // Subtasks are drawn inside their parent, never as siblings.
    const children = new Map();
    for (const t of tasks) {
      if (!t.parent) continue;
      if (!children.has(t.parent)) children.set(t.parent, []);
      children.get(t.parent).push(t);
    }
    const isChild = new Set([].concat(...[...children.values()]).map((t) => t.uid));
    const top = tasks.filter((t) => !isChild.has(t.uid));

    const banded = top.some((t) => t.band !== "anytime");
    if (!banded) return top.map((t) => this._taskMarkup(t, day, children)).join("");

    return BANDS.map((b) => {
      const inBand = top.filter((t) => t.band === b.v);
      if (!inBand.length) return "";
      const left = inBand.filter((t) => !t.done).length;
      const now = this._currentBand();
      return `
        <div class="band ${b.v === now ? "nowband" : ""}">
          <div class="bandhead">
            <span class="bandicon">${b.icon}</span>
            <span class="bandname">${b.label}</span>
            ${b.v === now ? `<span class="bandnow">now</span>` : ""}
            <span class="bandcount">${left === 0 ? "✓" : left}</span>
          </div>
          ${inBand.map((t) => this._taskMarkup(t, day, children)).join("")}
        </div>`;
    }).join("");
  }

  /** Which band the clock is in, so "now" can be highlighted. */
  _currentBand() {
    const h = new Date().getHours();
    const b = BANDS.find((x) => x.v !== "anytime" && h >= x.from && h <= x.to);
    return b ? b.v : "anytime";
  }

  _taskMarkup(t, day, children) {
    const p = PALETTE[t.color] || PALETTE[DEFAULT_COLOR];
    const today = todayYmd();
    const lateBy = !t.done && t.due && t.due < today ? daysBetween(t.due, today) : 0;
    const carried = lateBy > 0 && day === today;
    const kids = (children && t.key && children.get(t.key)) || [];
    const kidsDone = kids.filter((k) => k.done).length;
    // A claimable task is only offerable while it is unclaimed, open, and
    // sitting on a shared list — claiming your own task is meaningless.
    const claimable = t.claim && !t.done && this._config.owners.length > 1;

    return `
      <article class="task ${t.done ? "done" : ""} ${lateBy ? "late" : ""} ${this._busy.has(t.uid) ? "busy" : ""}"
               data-uid="${esc(t.uid)}" data-day="${esc(day)}"
               style="${tint(p)}">
        <button class="check" aria-label="${t.done ? "Mark not done" : "Mark done"}">
          <span class="tick">✓</span>
        </button>
        <div class="icon">${iconMarkup(t.icon)}</div>
        <div class="body">
          <div class="tname">${esc(t.title)}</div>
          ${t.note ? `<div class="tnote">${esc(t.note)}</div>` : ""}
          ${kids.length
            ? `<div class="subprogress">
                 <div class="subbar"><i style="width:${Math.round((kidsDone / kids.length) * 100)}%"></i></div>
                 <span>${kidsDone}/${kids.length}</span>
               </div>`
            : ""}
          <div class="tags">
            ${t.claim
              ? `<span class="tag who grabs">🙋 Up for grabs</span>`
              : `<span class="tag who"><span class="pip"></span>${esc(t.owner.name || t.owner.id)}</span>`}
            ${t.stars > 0 ? `<span class="tag star">⭐ ${t.stars}</span>` : ""}
            ${t.repeat ? `<span class="tag rep">🔁 ${esc(this._repeatLabel(t.repeat))}</span>` : ""}
            ${carried ? `<span class="tag lateflag">⚠️ ${lateBy} day${lateBy > 1 ? "s" : ""} late</span>` : ""}
            ${claimable ? `<button class="tag claim">🙋 Mine!</button>` : ""}
          </div>
        </div>
        ${kids.length
          ? `<div class="subs">${kids.map((k) => this._subMarkup(k)).join("")}</div>`
          : ""}
      </article>`;
  }

  /** A routine step: same tick affordance, smaller, no tags. */
  _subMarkup(k) {
    const p = PALETTE[k.color] || PALETTE[DEFAULT_COLOR];
    return `
      <div class="sub ${k.done ? "done" : ""}" data-uid="${esc(k.uid)}"
           style="--dot:${p.dot};--ink:${p.ink}">
        <button class="check subcheck" aria-label="${k.done ? "Mark not done" : "Mark done"}">
          <span class="tick">✓</span>
        </button>
        <span class="subicon">${iconMarkup(k.icon)}</span>
        <span class="subname">${esc(k.title)}</span>
      </div>`;
  }

  _repeatLabel(rule) {
    const known = REPEAT_CHOICES.find((c) => c.v === rule);
    return known ? known.label : rule;
  }

  /* ── Date range ─────────────────────────────────────────────────────────
   * Shared by the Scoreboard and the Report so "this month" means the same
   * thing on both. Kept as a named preset plus an optional custom pair, rather
   * than only two date inputs: on a wall tablet nobody types dates, and "last
   * 4 weeks" is what people actually want to ask for.
   */
  _ranges() {
    const today = todayYmd();
    const fd = this._firstDay();
    return [
      { v: "week", label: "This week", from: startOfWeek(today, fd), to: addDays(startOfWeek(today, fd), 6) },
      { v: "4w", label: "Last 4 weeks", from: addDays(startOfWeek(today, fd), -21), to: addDays(startOfWeek(today, fd), 6) },
      { v: "month", label: "This month", from: today.slice(0, 8) + "01", to: today },
      { v: "12w", label: "Last 12 weeks", from: addDays(startOfWeek(today, fd), -77), to: addDays(startOfWeek(today, fd), 6) },
      { v: "all", label: "All time", from: null, to: null },
      { v: "custom", label: "Custom", from: null, to: null },
    ];
  }

  /** The active {from, to} — nulls mean unbounded. */
  _range() {
    const key = this._rangeKey || "4w";
    if (key === "custom") {
      return { key, from: this._customFrom || null, to: this._customTo || null };
    }
    const r = this._ranges().find((x) => x.v === key) || this._ranges()[1];
    return { key, from: r.from, to: r.to };
  }

  _inRange(due, r) {
    if (!due) return false;
    if (r.from && due < r.from) return false;
    if (r.to && due > r.to) return false;
    return true;
  }

  _rangeBarMarkup() {
    const r = this._range();
    return `
      <div class="rangebar">
        ${this._ranges()
          .map(
            (x) =>
              `<button class="pick rng ${x.v === r.key ? "on" : ""}" data-range="${x.v}">${esc(x.label)}</button>`
          )
          .join("")}
        ${r.key === "custom"
          ? `<span class="customdates">
               <input class="r-from" type="date" value="${esc(r.from || "")}">
               <em>to</em>
               <input class="r-to" type="date" value="${esc(r.to || "")}">
             </span>`
          : ""}
      </div>`;
  }

  /* ── Settings ─────────────────────────────────────────────────────────── */

  _settingsMarkup() {
    const p = this._prefs || { mode: "auto", dayStart: 7, nightStart: 19 };
    const hours = Array.from({ length: 24 }, (_, i) => i);
    const sel = (name, val, cls) =>
      `<select class="${cls}">${hours
        .map((h) => `<option value="${h}" ${h === Number(val) ? "selected" : ""}>${pad(h)}:00</option>`)
        .join("")}</select>`;

    return `
      <div class="pagehead"><h2>⚙️ Settings</h2>
        <p>Saved to your Home Assistant account, so this follows you to your
           phone. Everyone in the house keeps their own choice — including on
           the shared wall tablet, where it belongs to whoever is signed in.</p></div>

      <div class="chartwrap">
        <div class="charttitle">Appearance</div>
        <div class="pickrow modes">
          <button class="pick mde ${p.mode === "light" ? "on" : ""}" data-mode="light">☀️ Always light</button>
          <button class="pick mde ${p.mode === "dark" ? "on" : ""}" data-mode="dark">🌙 Always dark</button>
          <button class="pick mde ${p.mode === "auto" ? "on" : ""}" data-mode="auto">🕰️ Follow the clock</button>
        </div>
        <div class="autotimes ${p.mode === "auto" ? "" : "off"}">
          <label>Light from ${sel("dayStart", p.dayStart, "s-day")}</label>
          <label>Dark from ${sel("nightStart", p.nightStart, "s-night")}</label>
          <p class="hint">Right now this board is
             <b>${this._isNight() ? "dark" : "light"}</b>.
             A night window that runs past midnight works — set dark from 22:00
             and light from 06:00.</p>
        </div>
      </div>

      <div class="note quiet">
        The ☀️/🌙 button in the top bar is a manual override — tapping it switches
        to Always light or Always dark. Come back here to return to the clock.
      </div>

      <div class="chartwrap">
        <div class="charttitle">Stars</div>
        <p class="hint">A star balance is a running total, so it can drift out of
           step with reality — deleting an already-completed task used to leave
           its stars behind. This recounts every balance from the tasks that
           are actually still on the lists.</p>
        <div class="recalcrow">
          <button class="btn ghost f-recalc">Recalculate star balances</button>
          <span class="recalcnote"></span>
        </div>
        <p class="hint">Spent stars are not recorded anywhere, so if you are
           redeeming rewards this will undo those deductions. Only worth running
           if a balance looks wrong.</p>
      </div>`;
  }

  /** Wire whichever panel page is showing. */
  _wirePanel(panel) {
    const rangebar = panel.querySelector(".rangebar");
    if (rangebar) {
      rangebar.addEventListener("click", (e) => {
        const b = e.target.closest(".rng");
        if (!b) return;
        this._rangeKey = b.dataset.range;
        this._render();
      });
      const from = panel.querySelector(".r-from");
      const to = panel.querySelector(".r-to");
      if (from) from.addEventListener("change", (e) => { this._customFrom = e.target.value; this._render(); });
      if (to) to.addEventListener("change", (e) => { this._customTo = e.target.value; this._render(); });
    }

    const modes = panel.querySelector(".modes");
    if (modes) {
      modes.addEventListener("click", (e) => {
        const b = e.target.closest(".mde");
        if (b) this._savePrefs({ mode: b.dataset.mode });
      });
      const d = panel.querySelector(".s-day");
      const n = panel.querySelector(".s-night");
      if (d) d.addEventListener("change", (e) => this._savePrefs({ dayStart: Number(e.target.value) }));
      if (n) n.addEventListener("change", (e) => this._savePrefs({ nightStart: Number(e.target.value) }));
    }

    const recalc = panel.querySelector(".f-recalc");
    if (recalc) {
      recalc.addEventListener("click", async () => {
        recalc.disabled = true;
        const note = panel.querySelector(".recalcnote");
        const changes = await this._recalcStars();
        recalc.disabled = false;
        note.textContent = changes.length
          ? changes.map((c) => `${c.name}: ${c.was} → ${c.now}`).join(" · ")
          : "Every balance already matched.";
      });
    }
  }

  /**
   * Recount each balance from the completed tasks still on the lists.
   *
   * The store keeps no ledger — a balance is just a number that was incremented
   * — so this is the only way to repair drift, and it is why it is a deliberate
   * button rather than something that runs quietly: it cannot tell a star that
   * was spent on a reward from one that leaked, and it would silently refund
   * the former. Returns what it changed so the UI can say so.
   */
  async _recalcStars() {
    const all = this._tasks();
    const changed = [];
    for (const o of this._config.owners) {
      const entity = `input_number.tasks_stars_${o.id}`;
      const st = this._hass.states[entity];
      if (!st) continue;
      const earned = all
        .filter((t) => t.owner.id === o.id && t.done)
        .reduce((n, t) => n + (t.stars || 0), 0);
      const was = Math.round(parseFloat(st.state) || 0);
      if (was === earned) continue;
      try {
        await this._hass.callService("input_number", "set_value", {
          entity_id: entity,
          value: earned,
        });
        changed.push({ name: o.name || o.id, was, now: earned });
      } catch (e) {
        this._toast(`Could not update ${o.name || o.id}'s stars.`);
      }
    }
    return changed;
  }

  /* ── Scoreboard ─────────────────────────────────────────────────────────
   * Stars had nowhere to be seen, which made them pointless — a reward you
   * cannot look at is not a reward. Reads the helpers from tasks_rewards.yaml
   * and degrades to a plain "not installed" note rather than showing zeros
   * that look like a child has earned nothing.
   */
  _scoreboardMarkup(all) {
    const today = todayYmd();
    const num = (e) => {
      const s = this._hass && this._hass.states[e];
      return s ? Math.round(parseFloat(s.state) || 0) : null;
    };
    const r = this._range();
    const rows = this._config.owners.map((o) => {
      const mine = all.filter((t) => t.owner.id === o.id && !t.parent);
      const inR = mine.filter((t) => this._inRange(t.due, r));
      return {
        o,
        // Stars and streaks are BALANCES, not events — they have no date and
        // are deliberately not filtered. Showing "stars earned this week" would
        // need a ledger the store does not keep, and inventing one from the
        // current balance would simply be wrong.
        stars: num(`input_number.tasks_stars_${o.id}`),
        streak: num(`input_number.tasks_streak_${o.id}`),
        openToday: mine.filter((t) => !t.done && (!t.due || t.due <= today)).length,
        doneToday: mine.filter((t) => t.done && t.due === today).length,
        overdue: mine.filter((t) => !t.done && t.due && t.due < today).length,
        rangeDone: inR.filter((t) => t.done).length,
        rangeTotal: inR.length,
      };
    });
    const installed = rows.some((r) => r.stars !== null);
    const best = Math.max(0, ...rows.map((r) => r.stars || 0));

    return `
      <div class="pagehead"><h2>⭐ Scoreboard</h2>
        <p>Stars are earned by ticking tasks and handed back if you un-tick them.
           Star and streak totals are running balances, so they ignore the date
           range; the task counts below them follow it.</p></div>
      ${this._rangeBarMarkup()}
      ${!installed
        ? `<div class="note">Stars and streaks need <code>packages/tasks_rewards.yaml</code>
             installed and Home Assistant restarted. The board works fine without it —
             tasks just do not score.</div>`
        : ""}
      <div class="scoregrid">
        ${rows
          .map((r) => {
            const p = PALETTE[r.o.color] || PALETTE[DEFAULT_COLOR];
            const lead = installed && r.stars === best && best > 0;
            return `
              <div class="scorecard ${lead ? "lead" : ""}"
                   style="${tint(p)}">
                ${lead ? `<div class="crown">👑</div>` : ""}
                <div class="scoreava">${iconMarkup(r.o.avatar || "🙂")}</div>
                <div class="scorename">${esc(r.o.name || r.o.id)}</div>
                <div class="scorestars">${r.stars === null ? "–" : r.stars}<span>⭐</span></div>
                <div class="scorebits">
                  <span class="bit">🔥 ${r.streak === null ? "–" : r.streak} day${r.streak === 1 ? "" : "s"}</span>
                  <span class="bit">${r.openToday} left today</span>
                  <span class="bit">${r.doneToday} done today</span>
                  ${r.overdue ? `<span class="bit bad">${r.overdue} overdue</span>` : ""}
                  <span class="bit">${r.rangeDone}/${r.rangeTotal} in range</span>
                </div>
              </div>`;
          })
          .join("")}
      </div>`;
  }

  /* ── Report ─────────────────────────────────────────────────────────────
   * Everything here is derived from the to-do items themselves, so it needs no
   * extra storage and no recorder queries.
   *
   * THE HONEST LIMITATION, stated in the UI too: a to-do item records no
   * COMPLETION time, only a due date. So "done" is grouped by the week a task
   * was DUE, not the week it was finished. For a board where things are meant
   * to be done on their day that is the useful reading anyway, but it is not
   * the same measurement, and a chart that quietly pretended otherwise would be
   * worse than one that says so.
   */
  _reportMarkup(all) {
    const today = todayYmd();
    const fd = this._firstDay();
    const rng = this._range();
    // Routines count once, and only tasks inside the chosen range count at all.
    const real = all.filter((t) => !t.parent && (rng.key === "all" || this._inRange(t.due, rng)));

    // Enough week buckets to span the range, capped so the chart stays legible.
    const spanDays = rng.from
      ? Math.max(7, daysBetween(rng.from, rng.to || todayYmd()) + 1)
      : Math.max(7, (() => {
          const dues = real.map((t) => t.due).filter(Boolean).sort();
          return dues.length ? daysBetween(dues[0], todayYmd()) + 1 : 7;
        })());
    const nWeeks = Math.min(12, Math.max(1, Math.ceil(spanDays / 7)));

    const weeks = [];
    for (let i = nWeeks - 1; i >= 0; i--) {
      const start = addDays(startOfWeek(today, fd), -7 * i);
      const end = addDays(start, 6);
      const inWeek = real.filter((t) => t.due && t.due >= start && t.due <= end);
      weeks.push({
        start,
        end,
        label: `${parseYmd(start).getDate()}/${parseYmd(start).getMonth() + 1}`,
        total: inWeek.length,
        done: inWeek.filter((t) => t.done).length,
        open: inWeek.filter((t) => !t.done).length,
        late: inWeek.filter((t) => !t.done && t.due < today).length,
        current: start <= today && today <= end,
      });
    }
    const peak = Math.max(1, ...weeks.map((w) => w.total));

    const scored = real.filter((t) => t.due);
    const done = scored.filter((t) => t.done).length;
    const overdue = real.filter((t) => !t.done && t.due && t.due < today);
    const rate = scored.length ? Math.round((done / scored.length) * 100) : 0;
    const worst = overdue.reduce((m, t) => Math.max(m, daysBetween(t.due, today)), 0);

    // Which weekday carries the load — useful for spotting the day nobody can
    // realistically finish, which is usually why things slip.
    const byDow = [0, 0, 0, 0, 0, 0, 0];
    for (const t of scored) byDow[weekdayOf(t.due)]++;
    const busiest = byDow.indexOf(Math.max(...byDow));

    const perPerson = this._config.owners.map((o) => {
      const mine = real.filter((t) => t.owner.id === o.id && t.due);
      const md = mine.filter((t) => t.done).length;
      return {
        o,
        total: mine.length,
        done: md,
        late: mine.filter((t) => !t.done && t.due < today).length,
        rate: mine.length ? Math.round((md / mine.length) * 100) : null,
      };
    });

    const stat = (v, label, tone = "") =>
      `<div class="stat ${tone}"><b>${v}</b><span>${label}</span></div>`;

    return `
      <div class="pagehead"><h2>📊 Report</h2>
        <p>Grouped by the week each task was <em>due</em> — a to-do item records no
           completion time, so this is not the same as when it was finished.</p></div>
      ${this._rangeBarMarkup()}

      <div class="statrow">
        ${stat(`${rate}%`, "completed overall")}
        ${stat(overdue.length, "overdue now", overdue.length ? "bad" : "good")}
        ${stat(worst ? `${worst}d` : "–", "longest outstanding", worst >= 3 ? "bad" : "")}
        ${stat(WEEKDAY_SHORT[busiest], "busiest day")}
      </div>

      <div class="chartwrap">
        <div class="charttitle">By week${rng.key === "all" ? "" : " — " + (this._ranges().find((x) => x.v === rng.key) || {}).label}</div>
        <div class="chart">
          ${weeks
            .map(
              (w) => `
            <div class="col ${w.current ? "now" : ""}">
              <div class="bars" title="${w.total} due, ${w.done} done, ${w.late} late">
                <div class="bar done" style="height:${(w.done / peak) * 100}%"></div>
                <div class="bar open" style="height:${((w.open - w.late) / peak) * 100}%"></div>
                <div class="bar late" style="height:${(w.late / peak) * 100}%"></div>
              </div>
              <div class="collabel">${w.label}</div>
              <div class="coltotal">${w.total || ""}</div>
            </div>`
            )
            .join("")}
        </div>
        <div class="legend">
          <span><i class="sw done"></i>done</span>
          <span><i class="sw open"></i>still open</span>
          <span><i class="sw late"></i>late</span>
        </div>
      </div>

      <div class="chartwrap">
        <div class="charttitle">By person</div>
        <table class="ptable">
          <tr><th>Who</th><th>Due</th><th>Done</th><th>Late</th><th>Rate</th></tr>
          ${perPerson
            .map(
              (r) => `
            <tr>
              <td>${iconMarkup(r.o.avatar || "🙂")} ${esc(r.o.name || r.o.id)}</td>
              <td>${r.total}</td><td>${r.done}</td>
              <td class="${r.late ? "bad" : ""}">${r.late}</td>
              <td>${r.rate === null ? "–" : r.rate + "%"}</td>
            </tr>`
            )
            .join("")}
        </table>
      </div>

      ${real.length === 0
        ? `<div class="note">No tasks yet — the report fills in as the board is used.</div>`
        : ""}
      <div class="note quiet">Completed tasks stay on their list, which is what makes
        this history possible. Running <code>todo.remove_completed_items</code> empties it.</div>`;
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
        await this._awardStars(t, +1);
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
        // Un-ticking takes the stars back, or the balance is a tap-farm.
        await this._awardStars(t, -1);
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
      // A new task defaults to the band you are actually in, so adding one at
      // breakfast lands under Morning without anyone choosing.
      band: this._currentBand(),
      stars: 1,
      claim: false,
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
                const on = !draft.claim && o.id === draft.owner.id;
                return `<button class="pick owner ${on ? "on" : ""}"
                          data-owner="${esc(o.id)}" style="${tint(p)}">
                          ${iconMarkup(o.avatar || "🙂")}<span>${esc(o.name || o.id)}</span>
                        </button>`;
              })
              .join("")}
            ${this._sharedOwner()
              ? `<button class="pick owner grabs ${draft.claim ? "on" : ""}" data-owner="__grabs__">
                   🙋<span>Up for grabs</span>
                 </button>`
              : ""}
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
          <span>What part of the day?</span>
          <div class="pickrow bands">
            ${BANDS.map(
              (b) =>
                `<button class="pick bnd ${b.v === draft.band ? "on" : ""}" data-band="${esc(b.v)}">${b.icon} ${esc(b.label)}</button>`
            ).join("")}
          </div>
        </div>

        <div class="fld">
          <span>Worth</span>
          <div class="pickrow stars">
            ${[0, 1, 2, 3, 5, 10].map(
              (n) =>
                `<button class="pick str ${n === draft.stars ? "on" : ""}" data-stars="${n}">${n === 0 ? "no stars" : "⭐".repeat(Math.min(n, 3)) + (n > 3 ? ` ${n}` : "")}</button>`
            ).join("")}
          </div>
        </div>

        <div class="fld">
          <span>Colour</span>
          <div class="pickrow colors">
            ${PALETTE_KEYS.map(
              (k) =>
                `<button class="pick swatch ${k === draft.color ? "on" : ""}" data-color="${k}"
                   style="--bg:${PALETTE[k].bg};--dot:${PALETTE[k].dot};--ink-l:${PALETTE[k].ink}" aria-label="${k}"></button>`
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

        ${draft.parent
          ? ""
          : `<div class="fld">
               <span>Steps <em>(optional)</em></span>
               <div class="steplist"></div>
               <div class="steprow">
                 <input class="f-step" type="text" placeholder="e.g. Brush teeth">
                 <button class="btn ghost f-stepadd" type="button">Add</button>
               </div>
             </div>`}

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
      band: draft.band,
      stars: draft.stars,
      claim: draft.claim,
    };

    // The three single-choice rows behave identically; one helper beats three
    // near-identical listeners drifting apart.
    const pickRow = (sel, itemSel, apply) =>
      q(sel).addEventListener("click", (e) => {
        const b = e.target.closest(itemSel);
        if (!b) return;
        apply(b);
        wrap.querySelectorAll(itemSel).forEach((x) => x.classList.toggle("on", x === b));
      });
    pickRow(".bands", ".bnd", (b) => (state.band = b.dataset.band));
    pickRow(".stars", ".str", (b) => (state.stars = parseInt(b.dataset.stars, 10)));

    // Assignment and "up for grabs" are the same choice, so they are one row:
    // a task either has an assignee or it does not. "Up for grabs" parks it on
    // the shared list with the claim flag set.
    pickRow(".owners", ".owner", (b) => {
      if (b.dataset.owner === "__grabs__") {
        state.claim = true;
        state.owner = this._sharedOwner();
      } else {
        state.claim = false;
        state.owner = this._config.owners.find((o) => o.id === b.dataset.owner);
      }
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

    /* ── Steps ──
     * Editable while creating, not only afterwards. Existing steps are listed
     * so the dialog shows the whole routine; new ones are staged locally and
     * only written when Save succeeds, so cancelling a new task cannot leave
     * orphaned steps behind on the list. */
    if (!draft.parent) {
      state.newSteps = [];
      state.dropSteps = [];
      const existingSteps = existing
        ? this._tasks().filter((t) => t.parent && t.parent === existing.key)
        : [];

      const drawSteps = () => {
        const rows = [
          ...existingSteps
            .filter((s) => !state.dropSteps.includes(s.uid))
            .map((s) => `<span class="chip-step" data-uid="${esc(s.uid)}">
                           ${s.done ? "✓ " : ""}${esc(s.title)}<b>×</b></span>`),
          ...state.newSteps.map(
            (t, i) => `<span class="chip-step new" data-idx="${i}">${esc(t)}<b>×</b></span>`
          ),
        ];
        q(".steplist").innerHTML = rows.join("") ||
          `<span class="stepnone">No steps — this is a plain task.</span>`;
      };
      drawSteps();

      const addStep = () => {
        const v = q(".f-step").value.trim();
        if (!v) return;
        state.newSteps.push(v);
        q(".f-step").value = "";
        drawSteps();
        q(".f-step").focus();
      };
      q(".f-stepadd").addEventListener("click", addStep);
      q(".f-step").addEventListener("keydown", (e) => {
        // Enter adds a step rather than submitting — typing three steps in a
        // row is the common case and should not need the mouse.
        if (e.key === "Enter") {
          e.preventDefault();
          addStep();
        }
      });
      q(".steplist").addEventListener("click", (e) => {
        const chip = e.target.closest(".chip-step");
        if (!chip) return;
        if (chip.dataset.idx != null) state.newSteps.splice(Number(chip.dataset.idx), 1);
        else state.dropSteps.push(chip.dataset.uid);
        drawSteps();
      });
    }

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
          band: state.band,
          stars: state.stars,
          claim: state.claim,
          newSteps: state.newSteps || [],
          dropSteps: state.dropSteps || [],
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
    // Carry forward anything the dialog does not manage — `order` from a drag,
    // `parent` from a routine — instead of silently dropping it on every save.
    const carried = existing ? { order: existing.meta.order, parent: existing.meta.parent } : {};
    const meta = {
      ...carried,
      icon: v.icon,
      color: v.color,
      repeat: v.repeat,
      when: v.band && v.band !== "anytime" ? v.band : "",
      stars: v.stars === 1 ? "" : String(v.stars), // 1 is the default; omit it
      claim: v.claim ? "1" : "",
      key,
    };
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
    await this._syncSteps(existing, key, v);
    await this._fetchAll();
  }

  /**
   * Write the step edits staged by the dialog.
   *
   * Runs only after the parent itself saved, so a failure creating the parent
   * cannot leave steps pointing at a task that does not exist. Removals happen
   * before additions purely so a rename-and-replace does not briefly show both.
   */
  async _syncSteps(existing, key, v) {
    const drop = v.dropSteps || [];
    const add = v.newSteps || [];
    if (!drop.length && !add.length) return;

    const byUid = new Map(this._tasks().map((t) => [t.uid, t]));
    for (const uid of drop) {
      const s = byUid.get(uid);
      if (!s) continue;
      await this._hass.callService("todo", "remove_item", { entity_id: s.list, item: uid });
    }
    for (const title of add) {
      await this._hass.callService("todo", "add_item", {
        entity_id: v.owner.list,
        item: title,
        description: joinMeta("", {
          icon: "▫️",
          color: v.color,
          parent: key,
          when: v.band && v.band !== "anytime" ? v.band : "",
          stars: "0", // the routine carries the reward, not each step
          key: newKey(),
        }),
        due_date: v.due,
      });
    }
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

  /** Move a task to another day. */
  async _reschedule(uid, day) {
    const t = this._tasks().find((x) => x.uid === uid);
    if (!t || !day || t.due === day) return;
    try {
      await this._hass.callService("todo", "update_item", {
        entity_id: t.list,
        item: uid,
        due_date: day,
      });
      await this._fetchAll();
    } catch (err) {
      this._toast(`Could not move: ${err.message || err}`);
    }
  }

  /**
   * Drop `uid` immediately before `targetUid` in that day's list.
   *
   * Positions are renumbered from scratch in tens. Tens rather than ones so a
   * future "insert between" has room, and a full renumber rather than a clever
   * fractional index because the list is a dozen items long and a rewrite that
   * anyone can read beats an ordering scheme that needs explaining.
   */
  async _reorder(uid, targetUid, day) {
    const all = this._tasks();
    const moving = all.find((x) => x.uid === uid);
    if (!moving) return;
    if (moving.due !== day) await this._reschedule(uid, day);

    const list = this._tasksForDay(day, this._tasks()).filter((t) => !t.parent);
    const without = list.filter((t) => t.uid !== uid);
    const at = without.findIndex((t) => t.uid === targetUid);
    const ordered = without.slice();
    ordered.splice(at < 0 ? ordered.length : at, 0, all.find((x) => x.uid === uid));

    try {
      for (let i = 0; i < ordered.length; i++) {
        const t = ordered[i];
        const want = (i + 1) * 10;
        if (t.order === want) continue; // do not rewrite what already agrees
        await this._hass.callService("todo", "update_item", {
          entity_id: t.list,
          item: t.uid,
          description: joinMeta(t.note, { ...t.meta, order: want }),
        });
      }
      await this._fetchAll();
    } catch (err) {
      this._toast(`Could not reorder: ${err.message || err}`);
    }
  }

  /** "Mine!" — pick who takes a shared task. */
  _openClaim(uid) {
    const t = this._tasks().find((x) => x.uid === uid);
    if (!t) return;
    const wrap = document.createElement("div");
    wrap.className = "modal confirm";
    wrap.innerHTML = `
      <style>${FamilyTasksCard.styles}</style>
      <div class="sheet small">
        <div class="confirmicon">${iconMarkup(t.icon)}</div>
        <div class="sheettitle">Who's doing “${esc(t.title)}”?</div>
        <div class="pickrow owners claimrow">
          ${this._config.owners
            .filter((o) => o.list !== t.list)
            .map((o) => {
              const p = PALETTE[o.color] || PALETTE[DEFAULT_COLOR];
              return `<button class="pick owner" data-owner="${esc(o.id)}"
                        style="${tint(p)}">
                        ${iconMarkup(o.avatar || "🙂")}<span>${esc(o.name || o.id)}</span>
                      </button>`;
            })
            .join("")}
        </div>
        <button class="btn ghost wide c-cancel">Never mind</button>
      </div>`;
    const close = () => wrap.remove();
    wrap.querySelector(".c-cancel").addEventListener("click", close);
    wrap.addEventListener("click", (e) => {
      if (e.target === wrap) close();
    });
    wrap.querySelector(".claimrow").addEventListener("click", async (e) => {
      const b = e.target.closest(".owner");
      if (!b) return;
      close();
      const owner = this._config.owners.find((o) => o.id === b.dataset.owner);
      // Claiming moves the task to that person's list and drops the flag, so
      // it stops being offered. todo has no move, hence remove + add.
      try {
        await this._hass.callService("todo", "remove_item", {
          entity_id: t.list,
          item: t.uid,
        });
        await this._hass.callService("todo", "add_item", {
          entity_id: owner.list,
          item: t.title,
          description: joinMeta(t.note, { ...t.meta, claim: "" }),
          due_date: t.due || todayYmd(),
        });
        await this._fetchAll();
      } catch (err) {
        this._toast(`Could not claim: ${err.message || err}`);
      }
    });
    this.shadowRoot.appendChild(wrap);
  }

  /**
   * Add (or take back) stars for a task.
   *
   * The balance is an `input_number` read-modify-written rather than a counter,
   * because `counter.increment` only ever adds its fixed step and tasks are
   * worth different amounts. Silent no-op when the helper is absent: stars are
   * optional, and a household that never installed tasks_rewards.yaml must not
   * see an error every time a child ticks something.
   */
  async _awardStars(t, sign) {
    if (!t.stars || !this._hass) return;
    const entity = `input_number.tasks_stars_${t.owner.id}`;
    const st = this._hass.states[entity];
    if (!st) return;
    const next = Math.max(0, (parseFloat(st.state) || 0) + sign * t.stars);
    try {
      await this._hass.callService("input_number", "set_value", {
        entity_id: entity,
        value: next,
      });
    } catch (err) {
      /* Never let a rewards failure block completing a task. */
    }
  }

  async _delete(t, seriesToo) {
    // Stars are awarded on completion, so deleting an ALREADY-COMPLETED task
    // would leave its stars in the balance forever — points for work that no
    // longer exists. Refund first: after the item is gone there is nothing left
    // to read the star value from.
    if (t.done) await this._awardStars(t, -1);

    // A routine's steps are separate items; removing only the parent would
    // strand them as orphan top-level tasks on the board.
    const steps = t.key ? this._tasks().filter((x) => x.parent === t.key) : [];
    for (const s of steps) {
      if (s.done) await this._awardStars(s, -1);
      await this._hass.callService("todo", "remove_item", { entity_id: s.list, item: s.uid });
    }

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

/* ── Colour tokens ──
 * The card paints its OWN background, so it must not borrow Home Assistant's
 * text colours: under the graphite theme --primary-text-color is near-white,
 * which on a pastel card is close to invisible. That was the real cause of the
 * unreadable labels — every one of them came from a theme variable written for
 * a dark background. All twelve now resolve here, and here is also where dark
 * mode is defined, so the two can never drift apart.
 *
 * Contrast against the lightest background pixel (#FDFBF7):
 *   --ink1 #2B2621 → 14.5:1   --ink2 #6B6158 → 5.9:1   (WCAG AA needs 4.5:1)
 * and against the darkest night pixel (#171A21):
 *   --ink1 #EDEAE5 → 14.5:1   --ink2 #A8A29B →  6.9:1
 * Measured, not estimated: tools/check_card_contrast.mjs checks all 17 pairs
 * (both inks on both backgrounds, plus every pastel tile ink) against AA.
 */
:host {
  --ink1: #2B2621;
  --ink2: #6B6158;
  --surface: #ffffff;
  --surface2: rgba(0,0,0,.05);
  --hair: rgba(0,0,0,.08);
  --barbg: rgba(253,251,247,.82);
}
:host(.night) {
  --ink1: #EDEAE5;
  --ink2: #A8A29B;
  --surface: #212630;
  --surface2: rgba(255,255,255,.07);
  --hair: rgba(255,255,255,.10);
  --barbg: rgba(23,26,33,.85);
  color-scheme: dark;
}
:host(.night) ha-card {
  background:
    radial-gradient(ellipse 70% 55% at 8% 0%,    rgba(92,70,86,0.55), transparent 62%),
    radial-gradient(ellipse 65% 50% at 95% 8%,   rgba(52,74,102,0.55), transparent 62%),
    radial-gradient(ellipse 80% 50% at 50% 102%, rgba(50,86,74,0.45), transparent 62%),
    linear-gradient(165deg, #1C202A 0%, #171A21 55%, #14171D 100%) !important;
}
/* Tiles genuinely invert: a dark tint of their own hue with light text, rather
 * than a dimmed pastel still glowing on a dark page. One class, no re-render —
 * every tinted element already carries both pairs. */
.task, .scorecard, .chip, .pick.owner { --bg: var(--bg-l); --ink: var(--ink-l); }
:host(.night) .task,
:host(.night) .scorecard,
:host(.night) .chip,
:host(.night) .pick.owner { --bg: var(--bg-d); --ink: var(--ink-d); }
:host(.night) .task { box-shadow: 0 1px 3px rgba(0,0,0,.45); }
:host(.night) .task:hover { box-shadow: 0 4px 14px rgba(0,0,0,.55); }
:host(.night) .scorecard { box-shadow: 0 2px 10px rgba(0,0,0,.45); }
/* White-ish overlays inside a tile have to become dark overlays, or they are
 * bright patches on an otherwise dark tile. */
:host(.night) .tag,
:host(.night) .chip .count,
:host(.night) .bit,
:host(.night) .check { background: rgba(0,0,0,.30); }
:host(.night) .task.done .check { background: var(--dot); }
:host(.night) .sub { background: rgba(0,0,0,.28); }
:host(.night) .subbar { background: rgba(0,0,0,.35); }
:host(.night) .tag.who.grabs { background: rgba(0,0,0,.25); }
:host(.night) .tag.star { background: rgba(245,210,91,.20); color: #F5D25B; }
:host(.night) .day { background: rgba(255,255,255,.045); }
:host(.night) .day.istoday { background: rgba(245,210,91,.10); box-shadow: inset 0 0 0 2px rgba(245,210,91,.35); }
:host(.night) .day.alldone { background: rgba(127,211,166,.10); box-shadow: inset 0 0 0 2px rgba(127,211,166,.35); }
:host(.night) .dayadd { border-color: rgba(255,255,255,.16); }
:host(.night) .dayadd:hover { border-color: rgba(255,255,255,.34); color: var(--ink1); }

/* ── Dialogs in the dark ──
 * These live OUTSIDE ha-card (appended to the shadow root), which is exactly
 * why the tokens above are declared on :host. Anything here that still names a
 * literal light colour has to be answered, or it stays a bright patch. */
:host(.night) .modal { background: rgba(0,0,0,.62); }
:host(.night) .sheet { box-shadow: 0 20px 60px rgba(0,0,0,.65); }
:host(.night) .chip-step { background: rgba(255,255,255,.09); }
:host(.night) .chip-step.new { background: rgba(127,211,166,.22); color: #C2EED2; }
:host(.night) .chip-step b { background: rgba(255,255,255,.16); }
:host(.night) .btn.danger { background: rgba(228,87,46,.22); color: #FFB4A0; }
:host(.night) .confirmbtns .btn.danger:hover { background: rgba(228,87,46,.38); }
:host(.night) .pick.owner.grabs { background: rgba(255,255,255,.06); color: var(--ink2); border-color: rgba(255,255,255,.18); }
:host(.night) .pick.owner.grabs.on { border-color: #7FD3A6; }
:host(.night) .note { background: rgba(245,210,91,.13); color: #F2DFA6; }
:host(.night) .toast { background: #8E3418; }
/* A translucent-white pill sits on a now-dark chip; and the celebration text
   was dark green with a white shadow, which inverts to mud on a dark page.
   (.fab and .btn.primary set their own background, so they are fine as-is.) */
:host(.night) .chip.clear .count { background: rgba(0,0,0,.22); }
:host(.night) .banner { color: #9FE8C2; text-shadow: 0 3px 0 rgba(0,0,0,.55), 0 6px 20px rgba(0,0,0,.6); }
:host(.night) .stat,
:host(.night) .chartwrap,
:host(.night) .sheet { background: var(--surface); color: var(--ink1); }
:host(.night) .fld input,
:host(.night) .fld select { background: #2B313D; color: var(--ink1); border-color: rgba(255,255,255,.14); }
:host(.night) .pick { background: rgba(255,255,255,.08); color: var(--ink1); }
:host(.night) .pick.on { background: #2B313D; }
:host(.night) .btn.ghost { background: rgba(255,255,255,.10); color: var(--ink1); }
:host(.night) .note.quiet { background: rgba(255,255,255,.05); color: var(--ink2); }
:host(.night) .bar.open { background: #4A515C; }
:host(.night) .sw.open { background: #4A515C; }

ha-card {
  position: relative;
  overflow: hidden;
  padding: 0 14px 18px;
  border-radius: var(--r);
  color: var(--ink1);
  /* A soft pastel wash rather than the dark dashboard theme. The colour has to
     live HERE, on the card, not on the view's #root: card-mod on a dashboard's
     root card does not reliably apply (verified — zero style tags injected),
     while nested cards style normally. */
  background:
    radial-gradient(ellipse 70% 55% at 8% 0%,    rgba(255,225,230,0.85), transparent 62%),
    radial-gradient(ellipse 65% 50% at 95% 8%,   rgba(217,236,251,0.85), transparent 62%),
    radial-gradient(ellipse 80% 50% at 50% 102%, rgba(216,245,227,0.75), transparent 62%),
    linear-gradient(165deg, #FDFBF7 0%, #FBF6EF 55%, #F7F2EA 100%);
  color: var(--ink1);
  font-family: var(--paper-font-body1_-_font-family, system-ui, sans-serif);
  /* Panel view: fill the screen so the pastel reaches every edge. */
  min-height: var(--ft-min-height, 100vh);
  box-sizing: border-box;
}

/* ── Top bar ──
 * A kiosk hides HA's own header, so without this there is no way back to the
 * overview and no way to reach the other pages. It is sticky because the board
 * scrolls and "how do I get out of here" must never be scrolled off. */
.topbar {
  position: sticky; top: 0; z-index: 8;
  display: flex; align-items: center; gap: 10px;
  margin: 0 -14px 10px; padding: 10px 14px;
  background: var(--barbg);
  backdrop-filter: blur(10px);
  border-bottom: 1px solid var(--hair);
}
.back, .tab, .navto {
  border: 0; cursor: pointer; font-family: inherit;
  display: inline-flex; align-items: center; gap: 6px;
  border-radius: 999px; padding: 9px 15px;
  font-size: 15px; font-weight: 700; color: var(--ink2);
  background: var(--surface2);
}
.back { font-size: 19px; }
.back span { font-size: 14px; }
.back:hover, .tab:hover, .navto:hover { filter: brightness(.94); }
.tabs { display: flex; gap: 6px; margin: 0 auto; }
.tab.on { background: var(--surface); color: var(--ink1); box-shadow: 0 2px 8px rgba(0,0,0,.12); }
.topspacer { width: 76px; }
@media (max-width: 620px) {
  .tab span { display: none; }         /* icons only when it gets tight */
  .tab { padding: 9px 13px; font-size: 17px; }
  .topspacer { display: none; }
}

/* ── Scoreboard & report shell ── */
.panel { padding-top: 4px; }
.pagehead h2 { margin: 6px 0 2px; font-size: 24px; font-weight: 800; letter-spacing: -.3px; }
.pagehead p { margin: 0 0 16px; font-size: 13.5px; color: var(--ink2); line-height: 1.5; }
.note {
  background: rgba(255,244,204,.75); border-radius: 14px;
  padding: 12px 14px; font-size: 13px; line-height: 1.5; color: #6B5A22;
  margin-bottom: 14px;
}
.note.quiet { background: rgba(0,0,0,.035); color: #857B72; }
.note code { background: rgba(0,0,0,.07); border-radius: 5px; padding: 1px 5px; }

.scoregrid { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); }
.scorecard {
  position: relative; background: var(--bg); color: var(--ink);
  border-radius: 22px; padding: 18px 16px; text-align: center;
  box-shadow: 0 2px 8px rgba(0,0,0,.07);
}
.scorecard.lead { box-shadow: 0 0 0 3px #F5D25B, 0 6px 18px rgba(0,0,0,.12); }
.crown { position: absolute; top: -12px; left: 50%; transform: translateX(-50%); font-size: 26px; }
.scoreava { font-size: 40px; line-height: 1; }
.scoreava ha-icon { --mdc-icon-size: 40px; }
.scorename { font-size: 17px; font-weight: 800; margin-top: 4px; }
.scorestars { font-size: 44px; font-weight: 900; line-height: 1.1; letter-spacing: -1px; }
.scorestars span { font-size: 20px; margin-left: 4px; }
.scorebits { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; margin-top: 8px; }
.bit { background: rgba(255,255,255,.7); border-radius: 999px; padding: 3px 10px; font-size: 12px; font-weight: 700; }
.bit.bad { background: #E4572E; color: #fff; }

.statrow { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); margin-bottom: 18px; }
.stat { background: var(--surface); border-radius: 18px; padding: 14px; text-align: center; box-shadow: 0 1px 4px rgba(0,0,0,.07); }
.stat b { display: block; font-size: 30px; font-weight: 900; letter-spacing: -1px; color: var(--ink1); }
.stat span { font-size: 12px; font-weight: 700; color: var(--ink2); }
.stat.bad b { color: #C4441F; }
.stat.good b { color: #2F7A57; }

.chartwrap { background: var(--surface); border-radius: 20px; padding: 16px; margin-bottom: 14px; box-shadow: 0 1px 4px rgba(0,0,0,.07); }
.charttitle { font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: .06em; color: var(--ink2); margin-bottom: 12px; }
.chart { display: flex; align-items: flex-end; gap: 8px; height: 170px; }
.col { flex: 1 1 0; display: flex; flex-direction: column; align-items: center; height: 100%; }
.bars { flex: 1 1 auto; width: 100%; max-width: 46px; display: flex; flex-direction: column-reverse; justify-content: flex-start; }
.bar { width: 100%; border-radius: 4px; margin-top: 2px; min-height: 0; transition: height .4s cubic-bezier(.34,1.56,.64,1); }
.bar.done { background: #7FD3A6; }
.bar.open { background: #D9DCE1; }
.bar.late { background: #E4572E; }
.col.now .collabel { color: var(--ink1); font-weight: 900; }
.collabel { font-size: 11.5px; font-weight: 700; color: var(--ink2); margin-top: 6px; }
.coltotal { font-size: 12px; font-weight: 800; color: var(--ink2); }
.legend { display: flex; gap: 14px; margin-top: 12px; font-size: 12px; font-weight: 700; color: var(--ink2); }
.legend span { display: inline-flex; align-items: center; gap: 5px; }
.sw { width: 11px; height: 11px; border-radius: 3px; display: inline-block; }
.sw.done { background: #7FD3A6; } .sw.open { background: #D9DCE1; } .sw.late { background: #E4572E; }

.ptable { width: 100%; border-collapse: collapse; font-size: 14px; }
.ptable th { text-align: left; font-size: 11.5px; text-transform: uppercase; letter-spacing: .06em; color: var(--ink2); padding-bottom: 6px; }
.ptable td { padding: 9px 0; border-top: 1px solid var(--hair); font-weight: 700; color: var(--ink1); }
.ptable td:first-child { display: flex; align-items: center; gap: 7px; }
.ptable td.bad { color: #C4441F; }
:host(.night) .ptable td.bad, :host(.night) .stat.bad b { color: #FF8A66; }
:host(.night) .stat.good b { color: #7FD3A6; }

/* ── Top-bar nav & theme button ── */
.navbtns { display: flex; gap: 6px; }
.navto { font-size: 16px; }
.navto span { font-size: 14px; }
.themebtn.auto { box-shadow: inset 0 0 0 2px rgba(127,211,166,.75); }
@media (max-width: 780px) { .navto span { display: none; } }

/* ── Range bar ── */
.rangebar {
  display: flex; flex-wrap: wrap; gap: 6px; align-items: center;
  margin-bottom: 16px;
}
.pick.rng { padding: 7px 13px; font-size: 13.5px; }
.customdates { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.customdates em { font-style: normal; font-size: 13px; color: var(--ink2); }
.customdates input {
  border: 2px solid var(--hair); border-radius: 12px; padding: 7px 10px;
  font-family: inherit; font-size: 13.5px; background: var(--surface); color: var(--ink1);
}

/* ── Settings ── */
.autotimes { margin-top: 14px; display: flex; flex-wrap: wrap; gap: 14px; align-items: center; }
.autotimes.off { opacity: .4; pointer-events: none; }
.autotimes label { display: inline-flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 700; color: var(--ink1); }
.autotimes select {
  border: 2px solid var(--hair); border-radius: 12px; padding: 8px 10px;
  font-family: inherit; font-size: 14px; background: var(--surface); color: var(--ink1);
}
.autotimes .hint { flex: 1 0 100%; margin: 4px 0 0; font-size: 13px; line-height: 1.5; color: var(--ink2); }
.pick.mde { padding: 10px 15px; }
.chartwrap .hint { margin: 0 0 10px; font-size: 13px; line-height: 1.5; color: var(--ink2); }
.recalcrow { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 10px; }
.recalcnote { font-size: 13px; font-weight: 700; color: var(--ink2); }

/* ── Header ── */
.head { display: flex; flex-direction: column; gap: 10px; }
.titlerow { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.title {
  flex: 1 1 auto; min-width: 0;
  font-size: 26px; font-weight: 800; letter-spacing: -0.4px;
  color: var(--ink1);
}
.views { display: flex; background: var(--surface2); border-radius: 999px; padding: 3px; }
.viewbtn {
  border: 0; background: transparent; cursor: pointer;
  padding: 7px 16px; border-radius: 999px;
  font-size: 15px; font-weight: 700; color: var(--ink2);
}
.viewbtn.on { background: var(--surface); color: var(--ink1); box-shadow: 0 1px 4px rgba(0,0,0,.22); }

.navrow { display: flex; align-items: center; gap: 8px; }
.nav {
  border: 0; cursor: pointer; background: var(--surface2);
  width: 38px; height: 38px; border-radius: 50%;
  font-size: 22px; line-height: 1; color: var(--ink1);
}
.nav.today { width: auto; padding: 0 16px; border-radius: 999px; font-size: 14px; font-weight: 700; }
.range {
  flex: 1 1 auto; text-align: center; min-width: 0;
  font-size: 16px; font-weight: 700; color: var(--ink2);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}

/* ── Person filter ──
 * Selection is a full INVERSION — the pastel and its deep ink swap places —
 * not a border tint. A 3px border in the pastel accent was too close to the
 * pastel chip behind it to read at a glance on a dimmed wall panel, and it is
 * the sort of difference that vanishes entirely for anyone with reduced colour
 * vision. Inverting changes the whole shape's weight, so it survives both.
 *
 * The contrast is free: --ink on --bg is already the AA-verified tile pair, and
 * swapping fg/bg gives an identical ratio. */
.people { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.chipwrap { display: contents; }
.chip {
  display: flex; align-items: center; gap: 8px; cursor: pointer;
  border: 2px solid transparent; border-radius: 999px;
  padding: 7px 14px 7px 9px;
  background: var(--bg); color: var(--ink);
  font-size: 15px; font-weight: 700;
  transition: transform .16s cubic-bezier(.34,1.56,.64,1),
              box-shadow .16s ease, background .16s ease, color .16s ease;
}
.chip:hover { transform: translateY(-1px); }
.chip.on {
  background: var(--ink); color: var(--bg);
  transform: translateY(-1px);
  box-shadow: 0 0 0 3px var(--surface), 0 0 0 5px var(--ink), 0 4px 12px rgba(0,0,0,.22);
}
.chip:focus-visible { outline: 3px solid var(--ink1); outline-offset: 3px; }
.chip .ava { font-size: 21px; line-height: 1; }
.chip.on .ava { filter: brightness(1.25) saturate(1.1); }
.chip .count {
  min-width: 24px; height: 24px; padding: 0 7px;
  display: inline-flex; align-items: center; justify-content: center;
  border-radius: 999px; font-size: 14px; font-weight: 800;
  /* Translucent so it reads on both the pastel and the inverted deep fill,
     without needing a second colour pair. */
  background: rgba(255,255,255,.62); color: var(--ink);
}
.chip.on .count { background: rgba(0,0,0,.28); color: var(--bg); }
:host(.night) .chip .count { background: rgba(0,0,0,.30); }
:host(.night) .chip.on .count { background: rgba(255,255,255,.22); }

/* The All chip is neutral — it is not a person, and giving it somebody's
   palette would imply it was. */
.allchip { --bg: var(--surface); --ink: var(--ink1); box-shadow: inset 0 0 0 1px var(--hair); }
.allchip.on { box-shadow: 0 0 0 3px var(--surface), 0 0 0 5px var(--ink1), 0 4px 12px rgba(0,0,0,.22); }

/* ── Board ── */
.board { margin-top: 14px; display: grid; gap: 12px; }
.board.week { grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); }

.day {
  background: rgba(0,0,0,.035);
  border-radius: 20px; padding: 12px;
  display: flex; flex-direction: column; gap: 9px;
}
.day.istoday { background: rgba(255,214,120,.20); box-shadow: inset 0 0 0 2px rgba(245,210,91,.55); }
.day.alldone { background: rgba(127,211,166,.18); box-shadow: inset 0 0 0 2px rgba(127,211,166,.5); }
.dayhead { display: flex; align-items: baseline; gap: 8px; }
.dayname { font-size: 17px; font-weight: 800; color: var(--ink1); }
.daycount { margin-left: auto; font-size: 13px; font-weight: 700; color: var(--ink2); }
.tasks { display: flex; flex-direction: column; gap: 9px; }
.empty { padding: 14px 4px; font-size: 14px; color: var(--ink2); text-align: center; }

.dayadd {
  border: 2px dashed rgba(0,0,0,.16); background: transparent; cursor: pointer;
  border-radius: 14px; padding: 9px; font-size: 14px; font-weight: 700;
  color: var(--ink2);
}
.dayadd:hover { border-color: rgba(0,0,0,.3); color: var(--ink1); }

/* ── Task tile ── */
.task {
  /* --checkw is the check button plus the gap. The subtask list is indented by
     exactly that, so steps line up under the title rather than under the tick.
     It shrinks with the check on narrow screens — at 390px a fixed 52px indent
     left the steps about 40% of the tile wide. */
  --checkw: 53px;
  display: flex; align-items: center; gap: 11px; cursor: pointer;
  /* MUST wrap: .subs is a flex child at 100% width and without this it stays
     on the same line as the icon and body, squashing both to nothing. */
  flex-wrap: wrap;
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

/* ── Time-of-day bands ── */
.band { display: flex; flex-direction: column; gap: 9px; }
.band + .band { margin-top: 4px; }
.bandhead {
  display: flex; align-items: center; gap: 7px;
  padding: 2px 2px 0; font-size: 13px; font-weight: 800;
  letter-spacing: .06em; text-transform: uppercase;
  color: var(--ink2);
}
.bandicon { font-size: 15px; }
.bandnow {
  background: #F5D25B; color: #6B5410; border-radius: 999px;
  padding: 1px 7px; font-size: 10.5px; letter-spacing: .04em;
}
.bandcount { margin-left: auto; font-weight: 800; }
.band.nowband .bandhead { color: var(--ink1); }

/* ── Routine subtasks ── */
.subs {
  flex: 1 0 100%; min-width: 0;
  display: flex; flex-direction: column; gap: 5px;
  margin: 9px 0 0 var(--checkw);
}
.sub {
  display: flex; align-items: center; gap: 8px; cursor: pointer; min-width: 0;
  background: rgba(255,255,255,.55); border-radius: 12px; padding: 6px 10px;
  color: var(--ink);
}
.sub .check { width: 26px; height: 26px; border-width: 2px; }
.sub .check .tick { font-size: 14px; }
.sub.done .check { background: var(--dot); }
.sub.done .check .tick { opacity: 1; transform: scale(1); }
.sub.done .subname { text-decoration: line-through; opacity: .55; }
.subicon { font-size: 17px; }
.subname { font-size: 14px; font-weight: 700; overflow-wrap: anywhere; }
.subprogress { display: flex; align-items: center; gap: 7px; margin-top: 6px; font-size: 11.5px; font-weight: 800; }
.subbar { flex: 1 1 auto; height: 6px; border-radius: 999px; background: rgba(255,255,255,.7); overflow: hidden; }
.subbar i { display: block; height: 100%; background: var(--dot); transition: width .35s cubic-bezier(.34,1.56,.64,1); }

/* ── Stars & claim ── */
.tag.star { background: #FFF4CC; color: #8A6B12; }
.tag.who.grabs { background: rgba(255,255,255,.9); border: 1px dashed currentColor; }
button.tag.claim {
  border: 0; cursor: pointer; font-family: inherit;
  background: var(--ink); color: #fff;
}
button.tag.claim:hover { filter: brightness(1.15); }

/* ── Drag ──
 * No touch-action:none on tiles: that would stop a finger starting on a
 * task from scrolling the board, and on a full screen of tasks that means no
 * scrolling at all. The long-press gate does the job instead. */
.task.pressing { transform: scale(.97); transition: transform .18s ease; }
.task.dragging { opacity: .25; }
.task.dropinto { box-shadow: 0 -4px 0 -1px #7FD3A6, 0 1px 3px rgba(0,0,0,.07); }
.day.dropday { outline: 3px dashed rgba(127,211,166,.85); outline-offset: -3px; }
.task.ghost {
  position: fixed; z-index: 60; margin: 0;
  pointer-events: none;            /* or it hit-tests as its own drop target */
  transform: scale(1.04) rotate(-1.5deg);
  box-shadow: 0 14px 34px rgba(0,0,0,.28);
  opacity: .96;
}
.task.ghost .subs { display: none; }  /* keep the carried tile small */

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
  background: var(--surface); border-radius: 26px; padding: 20px;
  width: min(520px, 100%); max-height: 88vh; overflow: auto;
  box-shadow: 0 20px 60px rgba(0,0,0,.3);
  display: flex; flex-direction: column; gap: 14px;
  animation: rise .25s cubic-bezier(.34,1.56,.64,1);
  font-family: system-ui, sans-serif; color: var(--ink1);
}
@keyframes rise { from { transform: translateY(24px) scale(.97); opacity: 0; } to { transform: none; opacity: 1; } }
.sheettitle { font-size: 22px; font-weight: 800; }
.fld { display: flex; flex-direction: column; gap: 6px; }
.fld > span { font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: .6px; color: var(--ink2); }
.fld em { font-style: normal; font-weight: 600; text-transform: none; letter-spacing: 0; }
.fld input {
  border: 2px solid rgba(0,0,0,.10); border-radius: 14px;
  padding: 12px 14px; font-size: 16px; font-family: inherit; background: var(--surface); color: var(--ink1);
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
/* Swatches keep their LIGHT colours in both themes — this is a colour picker,
 * and a swatch that changed with the theme would stop naming the colour being
 * chosen. That means the selection ring cannot be a colour either: it has to
 * read against ten different pastels and both page backgrounds, so it is a
 * ring drawn OUTSIDE the swatch plus a tick, not a border tint. The previous
 * The previous border-color:#333 was invisible on a dark sheet and easy
 * to miss on a light one. */
.pick.swatch {
  position: relative;
  width: 42px; height: 42px; padding: 0; border-radius: 50%;
  border-color: transparent;
  background: var(--bg); box-shadow: inset 0 0 0 4px var(--dot);
  transition: transform .16s cubic-bezier(.34,1.56,.64,1);
}
.pick.swatch:hover { transform: scale(1.1); }
.pick.swatch.on {
  transform: scale(1.12);
  border-color: transparent;
  box-shadow:
    inset 0 0 0 4px var(--dot),
    0 0 0 3px var(--surface),        /* gap, so the ring never touches the dot */
    0 0 0 6px var(--ink1);           /* the ring itself, always high contrast */
}
.pick.swatch.on::after {
  content: "✓";
  position: absolute; inset: 0;
  display: flex; align-items: center; justify-content: center;
  font-size: 19px; font-weight: 900;
  /* Deep ink of the swatch's own hue, so it is legible on every pastel. */
  color: var(--ink-l, #2B2621);
}
.colors { gap: 12px; padding: 4px 0; }
.pick.owner.grabs { background: #fff; color: #6B6158; border-style: dashed; border-color: #CFC7BE; }
.pick.owner.grabs.on { border-style: solid; border-color: #7FD3A6; }

/* ── Steps editor ── */
.steprow { display: flex; gap: 8px; }
.steprow input { flex: 1 1 auto; min-width: 0; }
.steprow .btn { padding: 12px 18px; white-space: nowrap; }
.steplist { display: flex; flex-wrap: wrap; gap: 6px; }
.steplist:empty { display: none; }
.chip-step {
  display: inline-flex; align-items: center; gap: 7px;
  background: rgba(0,0,0,.05); border-radius: 999px; padding: 7px 8px 7px 13px;
  font-size: 14px; font-weight: 700; color: var(--ink1); max-width: 100%;
  overflow-wrap: anywhere;
}
.chip-step.new { background: #D8F5E3; color: #256B49; }
.chip-step b {
  cursor: pointer; font-weight: 800; font-size: 15px; line-height: 1;
  width: 22px; height: 22px; flex: 0 0 auto;
  display: inline-flex; align-items: center; justify-content: center;
  border-radius: 50%; background: rgba(0,0,0,.10);
}
.chip-step b:hover { background: #E4572E; color: #fff; }
.stepnone { font-size: 13px; color: var(--ink2); }
.sheetbtns { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 4px; }
.sheetbtns .right { display: flex; gap: 10px; margin-left: auto; }
.btn {
  cursor: pointer; border: 0; border-radius: 14px; padding: 12px 20px;
  font-size: 15px; font-weight: 800; font-family: inherit;
}
.btn.primary { background: #7FD3A6; color: #17402F; }
.btn.ghost { background: var(--surface2); color: var(--ink1); }
.btn.danger { background: #FFE1E6; color: #9B3B52; }
.btn.linky { background: transparent; color: var(--ink2); text-decoration: underline; padding: 4px; font-weight: 600; font-size: 13px; }
.btn:disabled { opacity: .5; cursor: default; }

/* ── Delete confirmation ──
 * Ordered so the safe choice is first, biggest and focused. The destructive
 * buttons are deliberately narrower and quieter than "Keep it". */
.modal.confirm .sheet.small { width: min(400px, 100%); text-align: center; align-items: stretch; }
.confirmicon { font-size: 46px; line-height: 1; }
.confirmicon ha-icon { --mdc-icon-size: 46px; }
.confirmnote { font-size: 14px; color: var(--ink2); line-height: 1.45; }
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
  .task { padding: 10px; gap: 9px; --checkw: 47px; }
  .check { width: 38px; height: 38px; }
  /* The body must be allowed to be narrow, or a long title forces the tile
     wider than the column and the whole row overflows. */
  .body { flex-basis: 0; }
  .subs { margin-top: 8px; }
  .sub { padding: 6px 8px; gap: 7px; }
  .subname { font-size: 13.5px; }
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
