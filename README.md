# Training Log

A personal, mobile-first training log built with SvelteKit. Track workouts on a calendar (training-type color coding, splits, exercises/sets), body metrics and measurements, and progress photos — all scoped to a single Google-authenticated account per user.

## Stack

- SvelteKit 2, deployed as a static SPA (`ssr = false`) to Cloudflare Pages
- Svelte 5 (legacy component syntax)
- Firebase: Auth (Google Sign-In), Firestore (with offline persistence), Storage (progress photos)
- Tailwind CSS with a Gruvbox Dark/Light palette
- Chart.js for the Stats page, Vitest + @testing-library/svelte for tests

See `CLAUDE.md` for architecture notes and conventions.

## Developing

Install dependencies, then start the dev server:

```sh
npm install
npm run dev
# or: npm run dev -- --open
```

## Testing & type-checking

```sh
npm run test:run   # full test suite (or `npm test` to watch)
npm run check      # svelte-check type-checking; must be 0 errors before committing
```

## Building & deploying

```sh
npm run build     # production build (adapter-cloudflare)
npm run preview   # build, then serve via `wrangler pages dev`
npm run deploy    # build, then `wrangler pages deploy`
```

## Agent export (`GET /api/export`)

A read-only, token-protected endpoint that returns the whole training log as one JSON document (ids resolved to names, sets formatted like `60×8 DB`) for an external AI agent. Photos and UI preferences are not included.

**One-time setup**

1. In Google Cloud Console (the Firebase project) → IAM → Service Accounts, create a service account with the role **Cloud Datastore Viewer** (`roles/datastore.viewer`) and download a JSON key.
2. Find your uid in Firebase Console → Authentication → Users.
3. Set the three secrets on the Pages project:

   ```sh
   TOKEN=$(openssl rand -hex 32); echo "$TOKEN"   # save this for the agent
   echo -n "$TOKEN" | npx wrangler pages secret put EXPORT_TOKEN --project-name=training-log
   echo -n '<your uid>' | npx wrangler pages secret put EXPORT_UID --project-name=training-log
   npx wrangler pages secret put FIREBASE_SERVICE_ACCOUNT --project-name=training-log < service-account.json
   ```

   Delete the downloaded key file afterwards. Secrets take effect on the next deploy.

For local dev (`npm run preview`), put the same three values in `.dev.vars` (git-ignored).

**Agent side** (its env file):

```sh
TRAINING_LOG_URL=https://<your-pages-domain>/api/export
TRAINING_LOG_TOKEN=<the token>
```

```sh
curl -H "Authorization: Bearer $TRAINING_LOG_TOKEN" "$TRAINING_LOG_URL"
```

Responses: `200` JSON, `401` bad/missing token, `500` server secrets missing, `502` Firestore error. Rotate access by putting a new `EXPORT_TOKEN`.

## Coach chat (`/chat`)

An optional chat about your log, answered by `agent-coach`, a separate server that verifies the Firebase login and serves one uid. Set the GitHub secrets `PUBLIC_CHAT_URL` (its public URL, no trailing slash) and `PUBLIC_CHAT_UID` (the allowed uid, the same as `EXPORT_UID`); without them the chat is hidden. Your own instructions to the coach go in Settings → Coach prompt, which the export returns as `coachPrompt`.
