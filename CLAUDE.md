## Project Configuration

- **Language**: TypeScript
- **Package Manager**: npm
- **Add-ons**: none

---

# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

A personal training log — a mobile-first SvelteKit SPA for tracking workouts, body metrics/measurements, and progress photos on a calendar. Single-user per account; every Firestore/Storage path is scoped under `users/{userId}`.

## Stack

- **SvelteKit 2** (adapter-cloudflare, `ssr = false` / `prerender = false` in `src/routes/+layout.ts` — this is a pure client-side SPA)
- **Svelte 5 legacy component syntax** everywhere (`export let`, `on:click`, `$:` reactive statements, `createEventDispatcher`) — not runes mode
- **Firebase**: Auth (Google Sign-In), Firestore (with offline persistence enabled via `persistentLocalCache` in `src/lib/firebase/index.ts`), Storage (progress photos)
- **Tailwind CSS** with a Gruvbox Dark palette (`src/lib/theme/gruvbox.ts`, `text-gb-*`/`bg-gb-*` utility classes)
- **Chart.js** (via `LineChart.svelte`) for the Metrics chart
- **Vitest + @testing-library/svelte** for tests
- Deployed to **Cloudflare Pages** (`wrangler.jsonc`)

## Commands

- `npm run dev` — dev server
- `npm run check` — type-check (svelte-check); must be 0 errors before committing
- `npx vitest run` — full test suite
- `npm run build` — production build

## Architecture

### Data flow

Every Firestore-backed store in `src/lib/stores/` follows the same shape: a writable + a `*Loading` writable, an `init*(userId)` function that returns an `onSnapshot` unsubscribe, and plain async `save*`/`add*`/`delete*` functions. Stores shared across multiple pages (`tags`, `days`, `tasks`, `exercises`, `splits`, `generalRules`, plus the per-user settings stores `theme`, `restTimerSound`, `restTimerMuted`) are subscribed **once**, in `src/routes/+layout.svelte`'s `onMount`, keyed off the `user` store — not per-page. This was a deliberate fix for redundant re-reads; don't add per-page `onMount` subscriptions for these stores. Page-specific stores (`measurements`, `bodyMeasurements`) still subscribe in their own page/component.

### `src/lib/` top-level structure

`src/lib/` has no loose files at its top level — everything lives in a folder. Single-purpose foundational modules with no natural sibling get a folder of their own named after themselves, with the module at `index.ts` (`types/index.ts`, `firebase/index.ts`) — this is a plain Vite/SvelteKit directory-index resolution, so `$lib/types` and `$lib/firebase` keep working as import paths unchanged, no different from importing a file directly. Modules that do share a theme get grouped together with a barrel `index.ts` re-exporting the group, so callers import from the folder rather than reaching into a specific file: `theme/` (`gruvbox.ts`, `navColors.ts`, `icons.ts` — styling/presentation helpers used across many components) and `domain/` (`streaks.ts`, `exerciseHistory.ts`, `subscriptions.ts`, `formatMarkdown.ts` — pure calculation helpers with no UI or Firestore dependency). Prefer `import { gruvboxColors, icons } from '$lib/theme'` over reaching into `$lib/theme/gruvbox` directly; add a new file to an existing barrel's `export *` line when it belongs there, rather than deep-importing around it.

### Component folder structure

`src/lib/components/` is grouped by feature, not flat: `day-detail/` (DayDetail and everything it composes — DayDetailView, DayDetailEditForm, DayPhotos, DayTagsField, DaySplitsExercises, DayModal, ExerciseEditor, TagChip), `calendar/` (Calendar, SubscriptionReminders), `stats/`, `train/` (RestTimer), `settings/` (SubscriptionPeriods), `shared/` (FormField, MarkdownEditor, Spinner, Toast — used from multiple feature folders), `shell/` (Sidebar). No per-component subfolders — components already share a name prefix with their test/wrapper file, so a flat feature folder keeps them adjacent without adding directory depth. When adding a component, put it in the feature folder it belongs to; only promote something to `shared/` once a second, unrelated feature actually needs it.

### Component decomposition pattern

`DayDetail.svelte` (day edit/view modal content) and the Stats page were both split from large monoliths into small field-level components, each owning both its read-only and edit-mode rendering behind a `readonly: boolean` prop (see `DayPhotos.svelte`, `DayTagsField.svelte`, `DaySplitsExercises.svelte`, and `DayDetailView.svelte`/`DayDetailEditForm.svelte`; similarly `MetricsChart.svelte`/`MeasurementsTable.svelte` under `stats/+page.svelte`). Follow this pattern for new day-detail or stats fields rather than growing those files further. `FormField.svelte` is the shared label+input component — use it for new labeled text/date inputs instead of hand-rolling the label/input pair.

**Numeric text input gotcha:** Svelte's `bind:value` on `<input type="number">` silently coerces the bound value to `number | null` (never a string) via its own `to_number()` — clearing the field produces `null`, not `''`. Fields that need to distinguish "never entered" from "cleared" (like measurement/metric drafts) use `type="text" inputmode="decimal"` instead, keeping the bound value a genuine string, and guard parsed values with `Number.isFinite(...)` before saving (see `MeasurementsTable.svelte`, `MetricsChart.svelte`).

### Error handling

Firestore writes are fire-and-forget from the UI's perspective (offline persistence means most succeed eventually even without awaiting), but real failures (e.g. permissions, quota) were previously silent. `src/lib/stores/toast.ts` exports `showError(message?)` / `dismissToast(id)` backed by a simple auto-dismissing (5s) writable array, rendered by `src/lib/components/shared/Toast.svelte` (mounted once in `+layout.svelte`). Call sites that `await` a store write wrap it in `.catch(() => showError())` (default message covers the common "probably offline" case); don't add per-call-site custom copy unless the failure mode is actually distinguishable to the user.

### Agent export endpoint

`GET /api/export` (`src/routes/api/export/+server.ts`) is the app's only server route: a read-only JSON export for an external AI agent, guarded by a bearer token (`EXPORT_TOKEN`) and pinned to one user (`EXPORT_UID`) via Cloudflare Pages secrets — the uid is never taken from the request. It reads Firestore over REST as a service account (`FIREBASE_SERVICE_ACCOUNT`), signing the JWT with WebCrypto because `firebase-admin` doesn't run on Workers. Code lives in `src/lib/server/export/`: `firestore.ts` (auth + REST + value decoding) and `buildExport.ts` (pure shaping, ids → names). Agent write-back is deliberately out of scope; setup steps are in the README.

### Coach chat

`/chat` talks to `agent-coach`, a server outside this repo reached at `PUBLIC_CHAT_URL`; it verifies the Firebase ID token and enforces the allowed uid itself. `canChat(uid)` (`src/lib/chat/`) only hides the UI. Chats are saved by the browser in `users/{uid}/chats` (`stores/chats.ts`, one doc per chat with its messages), and a streaming reply lives in that store so leaving the page doesn't lose it. The personal prompt is `meta/coachPrompt`, edited in Settings and included in the export; keep personal details out of this public repo. The coach answers from its own saved copy of the export, which it refetches only when the page's Fetch log button calls `POST /log` (so a changed coach prompt also needs a fetch). Replies are model output: render them with `renderReply`, never plain `marked`.

### Exercise types

`Exercise` has an optional `type?: ExerciseType` (`'weight' | 'bodyweight' | 'time'`, undefined = legacy/`'weight'`), plus `singleArm?: boolean` (only meaningful when type is `'weight'`). Equipment (`'barbell' | 'dumbbell' | 'cable' | 'machine'`) is **per set**, not per exercise: an optional `equipment?: Equipment` on the weight variant of `ExerciseSet`, picked in `ExerciseEditor.svelte` (defaulting to the last-logged set's equipment) and shown by `formatSet` as a suffix (`60×8 DB`). `ExerciseSet` (`src/lib/types/index.ts`) is a discriminated union on `type`, deliberately optional **only** on the `weight` variant (`{ type?: 'weight'; weight: number; reps: number; equipment?: Equipment } | { type: 'bodyweight'; reps: number } | { type: 'time'; seconds: number }`) so every pre-existing bare `{weight, reps}` literal across the codebase (including test fixtures — `svelte-check` type-checks `.test.ts` files too) remains valid without edits. Use `resolveSetType(set)` / `formatSet(set)` from `$lib/types` rather than reading `set.type` or a numeric field directly — `formatSet` renders `20×8` (weight/legacy), `×20` (bodyweight), `45s` (time), with no unit suffix.

A set's type is fixed forever once logged (no in-place editing — delete and re-log to change it); changing an exercise's *current* type in Settings only affects sets logged after the change, since the logging UI (`ExerciseEditor.svelte`) always reads the exercise's type from the catalog, never from an already-logged set. There is no Firestore migration for legacy data — everything resolves via `?? 'weight'` fallbacks at read time.

### Terminology note

"Splits" (a training split like Push/Pull/Legs) were originally modeled as generic "plan notes" — the type is now `Split` and the store is `src/lib/stores/splits.ts`, but the underlying Firestore collection is still literally named `notes` (a deferred migration, tracked via a comment in `splits.ts`). Don't be surprised by `'notes'` string literals inside `splits.ts` — that's intentional, not a bug.

Similarly, the Stats page's "Metrics" pill (weight/muscle/fat/BFP/score) reads from a Firestore collection named `metrics`, while the separate "Measurements" pill (tape-measure body circumference tracking) reads from a collection named `measurements` — these swapped names during a rename; see `docs/superpowers/specs/2026-07-02-body-measurements-table-design.md` if the history is confusing.

## Testing conventions

- Every store and component gets a co-located `*.test.ts`.
- Components using Svelte's two-way `bind:` props or `createEventDispatcher` events need a thin `*Test.svelte` wrapper component to observe them from a test (`component.$on(...)` is not reliable here) — see `DayModalTest.svelte`, `TagChipTest.svelte`, `DayDetailViewTest.svelte` for the pattern.
- jsdom lacks the Web Animations API and `Element.animate` — `src/test-setup.ts` stubs it so components using Svelte transitions (`transition:slide`, etc.) don't crash in tests.
- Mock Firebase modules (`$lib/firebase`, `firebase/firestore`, `firebase/storage`) at the top of store tests; don't hit real Firebase in tests.

## Requirements (original brief)

- Calendar view where a day can be highlighted with custom colors for different training types (e.g. blue = weight-lifting, red = boxing), multiple colors per day.
- A markdown text area for training schedules/quotes/notes on the main view.
- Clicking a day opens a detail view to log training types, splits, exercises/sets, daily tasks, a freeform note (bodyweight, PRs, etc.), and progress photos.
- Left nav (desktop) / bottom tab bar (mobile); more screens added over time (Stats, Split Design, Settings, Train — a rest-timer + quick exercise log page).
- Mobile-first — primary usage is logging from a phone during/after a workout.
- Google Sign-In required to access the app.
