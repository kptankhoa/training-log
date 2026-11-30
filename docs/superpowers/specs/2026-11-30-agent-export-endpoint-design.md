# Agent export endpoint — design

## Intent

A local AI agent ("agent box") should be able to pull the current state of the
training log on its own, so it can propose plan changes based on real data.
Firestore rules only allow the signed-in owner to read, so the agent needs a
server-side door that is locked to one user and one secret.

## Goals / non-goals

- **Goal:** one `GET` returning all training data as a single agent-friendly JSON.
- **Goal:** agent config is just a URL + a token in its env file.
- **Non-goal:** agent writing data back — separate feature, designed later.
- **Non-goal:** progress photos (the agent can't use Storage paths); UI preferences
  (theme, rest-timer sound) — irrelevant to planning.
- **Anti-goal:** an endpoint that can read *any* user's data, or leaks without the token.

## Approaches considered

1. **Manual export button** (download/copy JSON from Settings) — smallest, no new
   secrets, but needs a human each time. Rejected: the agent must pull unattended.
2. **Token-protected server endpoint reading Firestore with a service account** — chosen.
3. Agent calls Firestore REST directly with a user refresh token — no server code,
   but the agent gets raw Firestore wire format across ~8 collections and a
   long-lived credential with full read *and write* access. Rejected.

## Design (decided)

- **Route:** `GET /api/export` as a SvelteKit server route
  (`src/routes/api/export/+server.ts`). adapter-cloudflare deploys it as part of
  the Pages worker; `ssr = false` in the root layout affects pages only.
- **Auth:** `Authorization: Bearer <token>` compared in constant time to
  `EXPORT_TOKEN`; anything else → `401`, no body detail.
- **User pinning:** the uid comes from server env `EXPORT_UID`, never from the request.
- **Server secrets (Cloudflare Pages env):** `EXPORT_TOKEN`, `EXPORT_UID`,
  `FIREBASE_SERVICE_ACCOUNT` (the service-account JSON). Project id from the JSON.
- **Agent env:** `TRAINING_LOG_URL`, `TRAINING_LOG_TOKEN`.
- **Firestore access:** sign a service-account JWT with WebCrypto (RS256), exchange
  it at Google's OAuth token endpoint for an access token (scope `datastore`),
  then read via the Firestore REST API (paginated list). No new dependencies —
  `firebase-admin` doesn't run on Workers.
- **Response shape:** readable, ids resolved to names:
  - `exportedAt`
  - `splits` (label, color, content markdown, sortOrder)
  - `generalRules` (markdown)
  - `exercises` (active catalog: name, type, singleArm, split labels)
  - `tags` (active: name, color, subscriptionPeriods), `tasks` (active names)
  - `days`: date → tag names, label, note, completed task names, split labels,
    exercises as `{ name, sets: ["60×8 DB", …] }` via `formatSet`
  - `metrics` (weight/muscle/fat/bfp/score by date), `measurements` (by date)
  - Deleted catalog items are omitted from catalogs but still resolve by name in
    day history (history shouldn't lose meaning).
- **Errors:** Firestore/OAuth failure → `502` with a generic message.
- **Caching:** `Cache-Control: no-store`.

## Left to the builder

- Splitting the code (e.g. the Firestore REST/JWT client vs. the shaping/resolving
  function) — keep the shaping pure so it's unit-testable without network.
- Tests: shaping function with fixtures; handler auth (missing/wrong/right token).
- Setup notes for creating the service account and setting the three secrets.
