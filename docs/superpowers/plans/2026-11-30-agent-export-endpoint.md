# Agent Export Endpoint Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A token-protected `GET /api/export` that returns one user's whole training log as agent-readable JSON.

**Architecture:** A SvelteKit server route reads secrets from `platform.env`, gets a Google access token by signing a service-account JWT with WebCrypto, lists the user's Firestore collections over the REST API, and passes the decoded raw data to a pure `buildExport` function that resolves ids to names.

**Tech Stack:** SvelteKit 2 + adapter-cloudflare (server route on Pages), WebCrypto, Firestore REST v1, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-30-agent-export-endpoint-design.md`

## Global Constraints

- No new dependencies (no `firebase-admin`, no JWT library).
- Secrets come from `platform.env`: `EXPORT_TOKEN`, `EXPORT_UID`, `FIREBASE_SERVICE_ACCOUNT` (the service-account JSON as a string). The uid is **never** read from the request.
- Auth header: `Authorization: Bearer <token>`; mismatch/missing → `401`, body `Unauthorized`.
- Firestore/OAuth failure → `502`, body `Upstream error`. Missing server config → `500`, body `Server misconfigured`.
- Every response sets `Cache-Control: no-store`.
- OAuth scope `https://www.googleapis.com/auth/datastore`, token URL `https://oauth2.googleapis.com/token`.
- Exclude photos and `meta/preferences` from the export.
- Server code lives under `src/lib/server/export/` (SvelteKit's server-only folder; CLAUDE.md forbids loose files in `src/lib/`).
- Collection-name gotcha: `metrics` holds `BodyMeasurement` (weight/muscleMass/fatMass/bfp/score); `measurements` holds `BodyMeasurementEntry` (tape measurements); splits live in `notes`; general rules are `meta/generalRules` field `content`.
- Server test files start with `// @vitest-environment node` (the default env is jsdom).
- `npm run check` 0 errors and `npx vitest run` green before each commit. Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A day referencing a soft-deleted exercise/tag/task → still shown by name (Task 1 test).
2. A day referencing an id that no longer exists anywhere (splits are hard-deleted with `deleteDoc`) → falls back to the raw id, no crash (Task 1 test).
3. Legacy sets with no `type` → formatted `60×8` (Task 1 test).
4. A collection with more than one page of documents → all pages fetched via `nextPageToken` (Task 2 test).
5. Service-account `private_key` pasted into an env var with literal `\n` sequences → still imports (Task 2 test); missing/short/wrong token → 401 without throwing (Task 3 test).

---

### Task 1: Pure export shaping

**Files:**
- Create: `src/lib/server/export/buildExport.ts`
- Test: `src/lib/server/export/buildExport.test.ts`

**Interfaces:**
- Consumes: `DayEntry`, `Exercise`, `TrainingTag`, `DailyTask`, `Split`, `BodyMeasurement`, `BodyMeasurementEntry`, `formatSet` from `$lib/types`.
- Produces:
```ts
export interface RawData {
  days: Record<string, DayEntry>;        // key = YYYY-MM-DD
  exercises: Exercise[];
  tags: TrainingTag[];
  tasks: DailyTask[];
  splits: Split[];
  generalRules: string;
  metrics: BodyMeasurement[];            // from 'metrics'
  measurements: BodyMeasurementEntry[];  // from 'measurements'
}
export interface AgentExport {
  exportedAt: string;  // ISO
  generalRules: string;
  splits: { label: string; color: string; content: string }[];        // sorted by sortOrder
  exercises: { name: string; type: ExerciseType; singleArm: boolean; splits: string[] }[]; // non-deleted, by name
  tags: { name: string; color: string; subscriptionPeriods: SubscriptionPeriod[] }[];    // non-deleted
  tasks: string[];     // non-deleted names
  days: { date: string; tags: string[]; label: string; note: string; tasksDone: string[];
          splits: string[]; exercises: { name: string; sets: string[] }[] }[];          // date ascending
  metrics: BodyMeasurement[];            // date ascending (id = date)
  measurements: BodyMeasurementEntry[];  // date ascending
}
export function buildExport(raw: RawData, now: Date): AgentExport;
```

- [ ] **Step 1: Write the failing tests** in `buildExport.test.ts`:
  - `resolves ids to names in day history`: day `2026-11-01` with `tags:['t1']`, `tasks:['k1']`, `splitIds:['s1']`, `exercises:[{exerciseId:'e1', sets:[{type:'weight',weight:60,reps:8,equipment:'dumbbell'}]}]` → `days[0]` equals `{ date:'2026-11-01', tags:['Lifting'], label:'', note:'', tasksDone:['Stretch'], splits:['Push'], exercises:[{name:'Bench', sets:['60×8 DB']}] }`.
  - `keeps names of soft-deleted catalog items in history but drops them from catalogs`: exercise `e2` with `deleted:true` referenced by a day → day shows its name; `exports.exercises` doesn't contain it. Same for a deleted tag.
  - `falls back to raw id for unknown references`: `splitIds:['gone']` → `splits:['gone']`.
  - `formats legacy and non-weight sets`: `{weight:60,reps:8}` → `'60×8'`, `{type:'bodyweight',reps:20}` → `'×20'`, `{type:'time',seconds:45}` → `'45s'`.
  - `sorts days, metrics and measurements by date and splits by sortOrder`; `exportedAt` equals `now.toISOString()`.
  - `defaults missing optional fields`: exercise without `type`/`singleArm` → `type:'weight', singleArm:false`; day without tasks/exercises/splitIds → empty arrays; tag without periods → `[]`.

- [ ] **Step 2:** Run `npx vitest run src/lib/server/export/buildExport.test.ts` — expect FAIL (module not found).
- [ ] **Step 3:** Implement `buildExport` with name lookup maps built from the full (including deleted) catalogs; lookup miss returns the id.
- [ ] **Step 4:** Run the same command — expect PASS. Run `npm run check` — 0 errors.
- [ ] **Step 5: Commit** `feat(export): shape training data for agent export`

---

### Task 2: Firestore REST client with service-account auth

**Files:**
- Create: `src/lib/server/export/firestore.ts`
- Test: `src/lib/server/export/firestore.test.ts`

**Interfaces:**
- Consumes: `RawData` from Task 1.
- Produces:
```ts
export interface ServiceAccount { project_id: string; client_email: string; private_key: string }
export function decodeFields(fields: Record<string, unknown> | undefined): Record<string, unknown>;
export function getAccessToken(sa: ServiceAccount, fetchFn?: typeof fetch, now?: Date): Promise<string>;
export function fetchRawData(sa: ServiceAccount, uid: string, fetchFn?: typeof fetch): Promise<RawData>;
```
Throws on any non-OK upstream response (except a `404` for `meta/generalRules`, which means `''`).

- [ ] **Step 1: Write the failing tests:**
  - `decodeFields decodes every Firestore value kind`: `stringValue`, `integerValue:'8'`→`8`, `doubleValue`, `booleanValue`, `nullValue`→`null`, `arrayValue:{}`→`[]`, nested `arrayValue` of `mapValue`, `timestampValue` → the ISO string.
  - `getAccessToken signs a valid RS256 JWT`: generate an RSA key with `crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5', modulusLength:2048, publicExponent:new Uint8Array([1,0,1]), hash:'SHA-256'}, true, ['sign','verify'])`, export pkcs8 to PEM; mock fetch captures the form body; assert POST to `https://oauth2.googleapis.com/token`, `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`, the assertion's payload has `iss`=client_email, `scope`=`https://www.googleapis.com/auth/datastore`, `aud`=token URL, `exp - iat === 3600`, and its signature verifies with the public key; returns the mocked `access_token`.
  - `getAccessToken accepts a private_key with literal \n escapes`: same PEM with real newlines replaced by `\\n` → still succeeds.
  - `fetchRawData follows nextPageToken`: mocked `days` list returns two pages → both pages' docs present in `raw.days`; second request URL contains `pageToken=`.
  - `fetchRawData reads the right paths with a bearer token`: request URLs under `projects/p1/databases/(default)/documents/users/u1/` for `days, exercises, tags, tasks, notes, metrics, measurements` and `meta/generalRules`; every request has `Authorization: Bearer <token>`; doc id = last segment of `name`.
  - `fetchRawData treats missing generalRules as empty` (404 → `''`) and `throws on upstream 500`.

- [ ] **Step 2:** Run `npx vitest run src/lib/server/export/firestore.test.ts` — expect FAIL.
- [ ] **Step 3:** Implement. Base URL `https://firestore.googleapis.com/v1/projects/{project_id}/databases/(default)/documents/users/{uid}`; list with `pageSize=300`; base64url-encode JWT parts; import key via `crypto.subtle.importKey('pkcs8', …, {name:'RSASSA-PKCS1-v1_5', hash:'SHA-256'}, false, ['sign'])` after stripping PEM armour/whitespace and normalising `\\n`. Fetch the 8 sources in parallel.
- [ ] **Step 4:** Run the same command — expect PASS; `npm run check` — 0 errors.
- [ ] **Step 5: Commit** `feat(export): Firestore REST client with service-account auth`

---

### Task 3: `/api/export` route, setup docs

**Files:**
- Create: `src/routes/api/export/+server.ts`
- Test: `src/routes/api/export/server.test.ts`
- Modify: `README.md` (add an "Agent export" setup section), `CLAUDE.md` (one paragraph under Architecture), `.gitignore` (ensure `.dev.vars` is ignored)

**Interfaces:**
- Consumes: `fetchRawData`, `getAccessToken`, `ServiceAccount` (Task 2); `buildExport` (Task 1).
- Produces: `export const GET: RequestHandler` — reads `platform.env`; returns `json(buildExport(raw, new Date()))`.

- [ ] **Step 1: Write the failing tests** (mock `$lib/server/export/firestore` with `vi.mock`; call `GET({ request, platform: { env } } as any)`):
  - `401 without Authorization header`, `401 with wrong token`, `401 with a token of different length` — body `Unauthorized`, `fetchRawData` not called.
  - `200 with correct token`: JSON body has `exportedAt` and `days`; `fetchRawData` called with uid from `env.EXPORT_UID` (request carries `?uid=other` to prove it's ignored).
  - `500 Server misconfigured` when any of the three env vars is missing or `FIREBASE_SERVICE_ACCOUNT` isn't valid JSON.
  - `502 Upstream error` when `fetchRawData` rejects.
  - every response has `Cache-Control: no-store`.

- [ ] **Step 2:** Run `npx vitest run src/routes/api/export/server.test.ts` — expect FAIL.
- [ ] **Step 3:** Implement. Constant-time token check: SHA-256 both strings with `crypto.subtle.digest`, compare the 32-byte digests with an XOR-accumulate loop (equal length by construction; Node has no `crypto.subtle.timingSafeEqual`).
- [ ] **Step 4:** Run the test file — PASS. Full `npx vitest run` and `npm run check` — green / 0 errors. `npm run build` succeeds.
- [ ] **Step 5: Docs.** README section covers: create a service account in Google Cloud for the Firebase project with role **Cloud Datastore Viewer** (`roles/datastore.viewer` — read-only; write-back would need a broader role later), download its JSON key; `wrangler pages secret put EXPORT_TOKEN|EXPORT_UID|FIREBASE_SERVICE_ACCOUNT --project-name=training-log` (token from `openssl rand -hex 32`, uid from Firebase Console → Authentication); local dev via `.dev.vars`; agent env `TRAINING_LOG_URL` / `TRAINING_LOG_TOKEN` and a `curl -H "Authorization: Bearer $TRAINING_LOG_TOKEN" $TRAINING_LOG_URL` example. CLAUDE.md: one paragraph naming the route, the `src/lib/server/export/` split, and that agent write-back is deliberately out of scope.
- [ ] **Step 6: Commit** `feat(export): token-protected /api/export endpoint for agents`
