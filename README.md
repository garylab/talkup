# TalkUp

Speech practice plus spoken-video script management. Write and refine scripts
with AI, record yourself reading them (or a random topic), and get coaching
feedback on the take.

This repo is the merge of two apps: TalkUp (practice/recording) and **koubo**
(口播视频稿管理 — script collections, AI rewriting, similarity search). Koubo's
stack won, because it was the only one of the two that could host the other:
TalkUp used to be a static export served by a hand-written Worker, which can't
run server components, auth middleware, or D1 queries.

## Stack

- **Next.js 15** (App Router) + React 19, deployed to Cloudflare Workers via
  `@opennextjs/cloudflare`
- **Cloudflare D1** + Drizzle ORM — users, script collections, scripts, recording metadata
- **Cloudflare R2** (`MEDIA`) — recording audio/video blobs
- **Cloudflare Vectorize** + Workers AI `@cf/baai/bge-m3` — script similarity
- **Cloudflare KV** (`TALKUP_CACHE`) — one-day cache for the news panel
- **Better Auth** (Google OAuth + email/password)
- **OpenAI** `gpt-4o-mini` / `gpt-5-mini` — news summaries, speech feedback, script rewriting and titles
- **RunPod Whisper** (`large-v3`) — recording transcription
- **Tailwind 4** (CSS-first; there is no `tailwind.config.js`)
- PWA: dynamic manifest + an asset-only service worker

## Routes

```
/                                  → signed in ? /daily : /login
/login, /register

# practice (was TalkUp)
/daily                             → daily practice checklist
/practice                          → recording studio (topic, news panel, recorder)
/practice?scriptId=<id>            → record a take of a script, teleprompter on screen
/recordings                        → recordings list, playback, speech analysis

# scripts (was koubo)
/scripts                           → all scripts (?c=<collectionId> filters to one collection)
/scripts/[scriptId]                → editor + AI rewrite + similar scripts + takes of this script
/scripts/new
/collections                       → manage collections (the default one can be renamed, not deleted)

/me                                → profile, password, language, news count, PWA install

# API
/api/auth/[...all]                 → Better Auth handler
/api/collections, /api/collections/[id]
/api/scripts, /api/scripts/[id], /api/scripts/inspire
/api/ai/optimize                   → streaming script rewrite
/api/recordings                    → GET list / POST create metadata row
/api/recordings/[id]               → GET / PATCH (topic, scriptId) / DELETE
/api/recordings/[id]/media         → PUT upload blob to R2 / GET stream it back (Range-aware)
/api/recordings/[id]/analyze       → transcribe + analyze from R2, persisted to D1
/api/news                          → Serper search + scrape + OpenAI summary, KV-cached
/api/transcribe                    → stateless analysis of an uploaded blob
/api/health/db
```

Everything under the authed route group is `force-dynamic`: the layout reads
the session, so none of it can be prerendered.

## How recordings are stored

Metadata in D1 (`recording`), blobs in R2 under
`recordings/<userId>/<recordingId>.<ext>`.

Saving a take is two steps on purpose — create the row, then `PUT` the blob —
so a failed upload leaves a visible row with `mediaUrl: null` rather than
silently losing the recording. The blob is *also* written to the browser's
OPFS/IndexedDB as a cache, so playback right after recording is instant and
works offline; every other device streams it from R2.

Analysis (`transcript_json`, `analysis_json`) runs server-side from the R2
object, which means re-analysing costs no upload and the result follows you
across devices.

Users who recorded before this merge still have recordings in localStorage +
OPFS. `/recordings` offers a one-time upload prompt (`useRecordingMigration`)
rather than migrating automatically, since it can be a lot of upload on a
phone. It is safe to re-run after a partial failure.

## Local development

```bash
cp .dev.vars.example .dev.vars        # Cloudflare bindings' vars
cp .env.local.example .env.local      # Better Auth vars
npm install
npm run cf-typegen                # generates cloudflare-env.d.ts (gitignored)
npm run db:migrate:local          # apply migrations to the local D1
npm run dev                       # http://localhost:3000
```

### Why two env files

They are read through different mechanisms, and mixing them up fails silently
with `CLIENT_ID_AND_SECRET_REQUIRED`:

| File | Read via | Vars |
| --- | --- | --- |
| `.dev.vars` | `getCloudflareContext().env` | `SERPER_API_KEY`, `OPENAI_API_KEY`, `RUNPOD_API_URL`, `RUNPOD_API_KEY` |
| `.env.local` | `process.env` (Next's loader) | `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |

`.dev.vars` does not populate `process.env` under `next dev`, and
`src/lib/auth.ts` reads its config from `process.env`. In production the
distinction disappears: everything is a Worker secret (or a `vars` entry) and
OpenNext exposes them both ways.

Google OAuth redirect URI for local dev:

```
http://localhost:3000/api/auth/callback/google
```

## Resources and the koubo migration

| Binding | Resource | Notes |
| --- | --- | --- |
| `DB` | D1 `talkup` | koubo's data was migrated in, ids preserved |
| `MEDIA` | R2 `talkup` | recording blobs; koubo had no bucket, nothing to migrate |
| `VECTORIZE` | Vectorize `koubo-vec` | still koubo's index — see below |
| `AI` | Workers AI | embeddings (`@cf/baai/bge-m3`) |
| `TALKUP_CACHE` | KV | news cache, carried over from TalkUp |

koubo's `koubo-db` was migrated into the new `talkup` D1 (1 user, 1 account,
7 sessions, 1 collection, 32 scripts) with **primary keys preserved**, so the
existing `koubo-vec` entries — which are keyed by script id — remain valid and
did not need reindexing. That is why the Vectorize binding still points at
`koubo-vec`.

`koubo-db` was left untouched as a fallback. Once you're happy with the new
database, it can be deleted.

The migration only moved tables that exist in both schemas; the new
`recording` table starts empty. `_script_map` (an empty leftover that
migration 0004 deliberately keeps for Vectorize reindexing) comes along with
the migration chain and is harmless.

## Deploying

### One-time setup

1. Bind secrets (CF Workers Builds does not read `.dev.vars`):
   ```bash
   npx wrangler secret put BETTER_AUTH_SECRET
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   npx wrangler secret put OPENAI_API_KEY
   npx wrangler secret put SERPER_API_KEY
   npx wrangler secret put RUNPOD_API_URL
   npx wrangler secret put RUNPOD_API_KEY
   ```
2. Google Cloud Console → OAuth Client → add the redirect URI:
   ```
   https://talkup.garymeng.com/api/auth/callback/google
   ```
3. Bind the custom domain: Workers → talkup → Settings → Domains & Routes →
   add `talkup.garymeng.com` (already declared in `wrangler.jsonc`).

### Deploy

Either `npm run deploy` locally, or via CF Workers Builds with build command
`npm run build:cf` and an empty deploy command.

### Verify

```bash
curl https://talkup.garymeng.com/api/health/db
# expect: {"ok":true, ...}
```

## Notes and known gaps

- **Dark-only.** TalkUp's UI hardcodes dark surfaces across ~2k lines, so
  rather than ship a half-working light mode the app forces `.dark` on
  `<html>` and koubo's theme switcher was removed.
- **Mixed UI language.** TalkUp's screens go through `src/i18n` (en/zh,
  selected on `/me`); koubo's script and collection screens are still
  hardcoded Chinese. Routing them through `i18n` is follow-up work.
- `/api/news` now requires a session, since every uncached call costs Serper +
  OpenAI credits.
- Some localStorage keys still use the `koubo:` prefix (script drafts, list
  filters). They were left alone deliberately — renaming them would discard
  any in-progress draft.
