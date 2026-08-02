# ha-family-tasks

A family task board for Home Assistant that a four-year-old can operate.

Day and week views, one colour and one big picture per task, tap-to-tick with a
confetti puff, and a full-board celebration when a day is cleared. Built on
`local_todo`, so your tasks are ordinary Home Assistant to-do items — backed up,
restorable, and editable from the native To-do panel if the card ever breaks.

## Why this exists

Home Assistant's built-in to-do card is a list of text. Fine for a shopping
list, useless as a family chore board: nothing is colour-coded, a pre-reader
cannot tell whose task is whose, and an overdue task looks exactly like one due
next week. The commercial answer is a Skylight Calendar or a Cozi subscription.
This is the same idea, running locally, on hardware you already own.

## What it does

- **Day and week views**, one tap apart.
- **Per-person chips** with a live "how many left" count; tap to filter.
- **Carry-over with visible lateness** — an unfinished task appears in *today's*
  column with a red border and "3 days late".
- **Repeating tasks** — daily, weekdays, weekends, weekly, fortnightly, monthly,
  or an explicit set like `mon,wed,fri`.
- **Big pictures, not words.** Emoji by default; any `mdi:` icon also works.
- **Ten pastel colours**, chosen to stay legible on a dimmed wall tablet.
- **Celebrations** — confetti per task, a full-board party when a day is cleared.
- **A delete confirmation**, because a wall panel at child height is one stray
  finger away from losing a task.
- **Time-of-day bands** — Morning / Afternoon / Evening, with "now" highlighted.
  The single most useful thing for a child who cannot read a clock. Bands only
  appear once something is banded, so a simple board stays simple.
- **Routines** — a task can hold steps, added while you create it, drawn nested
  with a progress bar.
- **Rotating chores** — `rotate=` on a series rings it through people, so
  "whose turn is the dishwasher" answers itself.
- **Claimable tasks** — a task either has an assignee or it is 🙋 up for grabs;
  it is one choice in the Who? row, not a separate switch. Tap "Mine!" to take it.
- **Stars** — per task, not flat, and taken back if you un-tick.
- **Streaks** — consecutive days cleared, per person.
- **Late-task alerts** through the critical-alerts engine (optional).
- **Drag to reschedule and reorder — on iPad, iPhone and desktop.** Press and
  hold, then drag. Reorder within a day or drop onto another day; the board
  auto-scrolls at the edges.
- **Scoreboard** — stars, streaks and today's progress per person.
- **Report** — six weeks of due / done / late, completion rate, longest
  outstanding and busiest weekday.
- **Kiosk-friendly** — a sticky top bar with Home / Overview buttons and page
  tabs, since kiosk mode hides Home Assistant's own header.
- **Light, dark or automatic** — the theme follows the clock if you want, and
  the choice is saved **per Home Assistant user**, so it follows a person to
  their phone instead of belonging to the browser.
- **Date ranges** on the Scoreboard and Report, shared so both mean the same.
- **Responsive.** Verified at 390 px; the week view stacks rather than hiding
  days behind a horizontal scroll nobody discovers.

## What it deliberately does not do

- **No reward catalogue.** Stars accumulate; what they buy is between you and
  the child.
- **No cloud, no account, no subscription.**
- **The report groups by the week a task was DUE, not when it was finished.** A
  to-do item records no completion time. For a board where things are meant to
  be done on their day that is the useful reading, but it is not the same
  measurement, and the card says so on screen.

---

## How it works

```
todo.tasks_<person>     one item = one task on one day     ← instances
todo.tasks_recurring    one item = one repeating series    ← templates
```

A to-do item has exactly four usable fields: `summary`, `description`, `due`,
`status`. Owner, colour, icon and repeat rule have nowhere to live, so they ride
in a trailing metadata line on `description`:

```
Two minutes, top and bottom
::icon=🪥;color=mint;repeat=daily;key=a1b2c3
```

| Key | On | Meaning |
|---|---|---|
| `icon` | both | Emoji or `mdi:*` |
| `color` | both | Palette name |
| `repeat` | both | Repeat rule |
| `key` | both | Series / parent identity |
| `when` | task | `morning`, `afternoon`, `evening` (blank = anytime) |
| `stars` | task | Reward; blank means 1 |
| `claim` | task | `1` = up for grabs (lives on the shared list) |
| `order` | task | Manual position, renumbered in tens |
| `parent` | task | The `key` of the routine this is a step of |
| `owner` | template | Which list to materialise into |
| `rotate` | template | Comma-separated lists to ring through |

The card parses that line off and hides it; the native To-do panel shows it raw.
That is the honest cost of not shipping a custom integration, and it buys a
store Home Assistant already backs up and restores.

### Two decisions worth knowing

**Lateness is derived, never written.** Nothing moves a due date at midnight. An
unfinished task keeps its original date and the card draws anything with
`due < today` in today's column with a red badge. The obvious alternative — a
nightly job rolling dates forward — is a state machine, and one that mutates on
a schedule corrupts itself the first time a run is missed (HA down, host
rebooting, DST). Deriving lateness has no run to miss.

**Repeats are a template list, not a flag on the task.** Each series is one item
on the recurring list whose `due` is the *next* date to materialise. The card
creates the next instance the moment you tick a repeating task, so the UI never
waits for a job; the automation is the reconcile half, covering tasks completed
from the native To-do panel or while HA was down. A series that still has an
unfinished instance open is **not** materialised again — that is what makes a
neglected daily chore read "3 days late" instead of appearing three times.

---

## Install

### 1. Create the lists

**Settings → Devices & Services → + Add Integration → Local To-do.** Once per
person, plus one for the repeat templates (`Tasks Alice`, `Tasks Bob`,
`Tasks Family`, `Tasks Recurring`).

These are **config entries, not YAML** — `local_todo` has no YAML platform, so
the package cannot create them and restoring your config alone will not either.

### 2. Install the card

**HACS:** add this repo as a custom repository of type *Dashboard*. HACS
registers the resource for you.

**Manual:** copy `dist/family-tasks-card.js` to `config/www/my-cards/`, then
**Settings → Dashboards → ⋮ → Resources → + Add**, URL
`/local/my-cards/family-tasks-card.js`, type *JavaScript Module*.

### 3. Install the package

Copy `packages/family_tasks.yaml` into `config/packages/`, then **edit the four
marked spots at the top of the file** — chiefly the `&task_lists` block, which
everything else aliases, so it is one edit.

Restart Home Assistant. A new package needs a full restart, not a reload.

Then **turn on `input_boolean.tasks_recurrence_enabled`** — a brand-new
`input_boolean` has no state to restore and comes up `off`. It is left without
`initial:` on purpose: a kill switch that silently re-arms itself on every
restart is not a kill switch.

### 3b. Optional: stars, streaks and late alerts

Copy `packages/family_tasks_rewards.yaml` too, edit the names to match your
household, and turn on `input_boolean.tasks_streaks_enabled`. Star balances live
in `input_number.tasks_stars_<person>`, streaks in
`input_number.tasks_streak_<person>`. Without this file the card simply does not
award stars — no errors.

For late alerts, this pairs with
[ha-critical-alerts](https://github.com/brunocramos/ha-critical-alerts); the
alert block is in `docs/late-alert.jinja`. It thresholds on how late the *worst*
task is rather than how many are late, because "six things are due today" is an
ordinary Tuesday and would fire every morning.

### 4. Add the card

```yaml
type: custom:family-tasks-card
title: Family tasks
default_view: day          # or "week"
recurring_list: todo.tasks_recurring
owners:
  - id: alice
    name: Alice
    list: todo.tasks_alice
    color: sky
    avatar: "👧"
  - id: bob
    name: Bob
    list: todo.tasks_bob
    color: peach
    avatar: "🧒"
  - id: family
    name: Everyone
    list: todo.tasks_family
    color: mint
    avatar: "🏠"
```

`dashboards/example.yaml` is a complete working dashboard.

| Option | Default | Notes |
|---|---|---|
| `title` | `Family tasks` | Heading |
| `default_view` | `day` | `day` or `week` |
| `recurring_list` | — | **Required.** The templates list |
| `owners` | — | **Required.** `id`, `name`, `list`, `color`, `avatar` |
| `first_weekday` | `auto` | `auto` follows HA's locale; or name a day |
| `home_path` | `/lovelace/0` | Where the 🏠 button goes |
| `overview_path` | `/lovelace/0` | Where the ☰ button goes |

Mark one owner `shared: true` — that is where 🙋 up-for-grabs work parks. It must
not be a person's list, or unassigned tasks would count toward their total. With
no `shared` owner the last one is used, and with a single owner the option is
hidden rather than offering somewhere meaningless to put it.

**Palette:** `blush` `peach` `butter` `mint` `sage` `sky` `lilac` `rose` `sand`
`aqua`.

---

## Repeat rules

| Rule | Meaning |
|---|---|
| `daily` | Every day |
| `weekdays` | Mon–Fri |
| `weekends` | Sat–Sun |
| `weekly` | Every 7 days |
| `biweekly` | Every 14 days |
| `monthly` | Same day next month, clamped (31 Jan → 28/29 Feb) |
| `mon,wed,fri` | An explicit weekday set |

> `nextOccurrence()` in the card and the `due_date:` Jinja in the package
> implement the same rules. **Change one, change both.**

## Sensors

Optional, and not used by the card — it counts its own tiles, because a number
that disagrees with the tiles under it is worse than no number. They exist so
you can build notifications.

| Entity | State | Attributes |
|---|---|---|
| `sensor.tasks_open_<person>` | Due today or earlier | `overdue`, `overdue_titles`, `total_open`, `list` |
| `sensor.tasks_overdue_total` | Overdue across everyone | `by_list` |

---

## Gotchas

**Trigger-based template entities need singular `trigger:` / `action:`.** The
plural aliases automations have taken since 2024.10 are *not* accepted by the
template platform, and it fails silently in the worst way: `check_config`
returns valid, the entities are created, nothing is logged, and they sit at
`unknown` forever. This cost a full restart cycle to find.

**Never `new Date("2026-08-01")` in a fork of the card.** It parses as UTC
midnight and renders as the previous day anywhere west of Greenwich. The card
uses local `YYYY-MM-DD` strings and `parseYmd()` throughout.

**Do not borrow Home Assistant's text colours.** The card paints its own
background, so `--primary-text-color` (near-white under a dark theme) is close
to invisible on it. All text resolves to the card's own `--ink1` / `--ink2`,
which is also where dark mode is defined. `tools/check_card_contrast.mjs`
measures all 17 pairs against WCAG AA — run it after changing any colour.

**A todo entity's state is its count of INCOMPLETE items.** Anything that does
not change that count — deleting a completed task, renaming, recolouring,
reordering — fires no state event at all. Do not "optimise" the
`todo/item/subscribe` subscriptions into state watching; that bug shipped once
and made half the edits invisible across devices.

**Do not add `touch-action: none` to the task tiles.** It is the tempting
one-line "fix" for touch drag and it breaks scrolling: a finger starting on a
task could no longer scroll the board, and the board is mostly tasks. Drag is
gated on a 200 ms long press instead — the browser has not committed to a scroll
while the finger is still, so `preventDefault()` on a non-passive `touchmove`
still works from that moment on. Same approach as Trello and SortableJS.

**Hard-refresh after updating the card.** Lovelace caches resources
aggressively; bump `?v=` on the resource URL if it will not budge.

---

## Ideas, not yet built

Ranked roughly by value over effort. PRs welcome.

1. **A reward catalogue** — spend stars on things, with a redemption log.
3. **Photo-proof completion.**
4. **Sound on completion** through a media player, or in-card on tap.
5. **Kiosk-safe mode** — destructive controls behind a PIN. UI-only: Lovelace
   has no per-card auth, so treat it as a speed bump, not security.
6. **Per-person presence** — dim a chip when that person is away.

## Licence

MIT. See [LICENSE](LICENSE).
