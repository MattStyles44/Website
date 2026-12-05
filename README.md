# Next.js Foundation

A minimal, production-ready starting point: Next.js 16 (App Router), React 19,
strict TypeScript, Tailwind CSS 4, zod-validated environment variables, ESLint,
Prettier and Vitest.

## Requirements

- Node.js 22 or newer
- npm

## Install

```bash
npm ci
cp .env.example .env.local   # optional; every variable has a default
```

## Run

```bash
npm run dev     # development server on http://localhost:3000
```

Health checks:

- `GET /api/health`: liveness for the host (Docker, Coolify, load balancer). Always `200` with `{ "status": "ok" }` while the app runs.
- `GET /api/health/aanvragen`: for an uptime monitor that alerts. `503` with `{ "status": "aandacht" }` when the internal mail of a quote request failed (marker file `MAIL-NIET-VERSTUURD.txt` in its folder under `DATA_DIR/aanvragen`; delete it after handling). Do not use this one as the host health check.

## Test and check

```bash
npm run lint          # ESLint
npm run typecheck     # tsc --noEmit
npm run format:check  # Prettier (npm run format to fix)
npm test              # Vitest
npm run test:db       # database access rules (needs Postgres, see below)
```

## Build

```bash
npm run build   # next build
npm start       # serve the production build
```

## Structure

- `src/app/` - routes: `layout.tsx`, `page.tsx`, `not-found.tsx`, `error.tsx`,
  `loading.tsx`, `api/health/route.ts`
- `src/components/` - shared UI
- `src/lib/` - helpers
- `src/env.ts` - validates environment variables with zod at startup and exports
  a typed `env`. Read configuration only through `env`.
- `tests/` - Vitest tests
- `next.config.ts` - security headers (`src/lib/beveiliging.ts`: CSP, HSTS,
  Permissions-Policy and more) and the production build check

## Environment variables

See `.env.example`. Add new variables to the schema in `src/env.ts` and to
`.env.example`.

## Deploy (own server / VPS)

Production runs as one Node.js process (`npm start`) behind a reverse proxy
(nginx or Caddy) with HTTPS. Vercel is only used for preview deployments of
pull requests (`vercel.json` pins them to Frankfurt).

1. **Build per environment.** Canonical URLs, the sitemap, robots and
   noindex are fixed at build time. Set the variables below _before_
   `npm run build`. A production build (`APP_URL=https://www.sign-up.nl`)
   without `RESEND_API_KEY`, `MAIL_FROM`, `DATA_DIR` or `IP_HEADER` fails on
   purpose, so it never goes live. If `APP_URL` at start differs from the
   build, the log says so.
2. **Environment variables** (see `.env.example`):
   - `APP_URL`: `https://www.sign-up.nl` (only this URL is indexed);
   - `RESEND_API_KEY` and `MAIL_FROM` (domain verified in Resend);
   - `DATA_DIR`: absolute path outside the app, with a backup. Every quote
     request is stored there first (`aanvragen/`, suspicious ones in
     `verdacht/`) and removed after 12 months;
   - `IP_HEADER`: the header your proxy sets and always overwrites, e.g.
     `x-real-ip`. Without a proxy, leave it empty;
   - `SANITY_PROJECT_ID`, `SANITY_DATASET`, `SANITY_WEBHOOK_SECRET`;
   - optional for now: `SUPABASE_URL` and `SUPABASE_SECRET_KEY`, so every
     request is also written to Supabase for the admin area (see "Form to
     Supabase" below). The secret key stays on the server only.
3. **Reverse proxy**: pass the visitor IP and allow uploads up to 21 MB.
   - nginx: `proxy_set_header X-Real-IP $remote_addr;` and
     `client_max_body_size 21m;`
   - Caddy: `header_up X-Real-IP {remote_host}` and `request_body { max_size 21MB }`
4. **Health checks**:
   - `GET /api/health`: liveness for the process manager or container
     (always `200` while the app runs);
   - `GET /api/health/aanvragen`: for an uptime monitor that alerts. `503`
     when the internal mail of a stored quote request failed (marker
     `MAIL-NIET-VERSTUURD.txt` in its folder; delete it after handling),
     and, only when Supabase is configured, when the last successful sync
     is more than 30 minutes ago, requests are still missing there after 30
     minutes, or a request with a failed mail exists only in Supabase. The
     reason is in the server log (`Gezondheid: …`), never in the response.
5. **DNS**: change only the A and `www` records; leave the MX records of
   MXroute as they are. In Sanity, point the webhook to
   `https://www.sign-up.nl/api/revalidate` with the same secret.

Limits of the quote form:

- At most 20 MiB of files in total; large photos are resized in the browser
  first (`src/lib/offerte/uploads.ts`, `src/components/offerte/verkleinen.ts`).
  On Vercel previews the platform limit of 4.5 MB per request still applies.
  Previews have no mail or storage configured, so sending a request there
  shows the message with WhatsApp and phone instead.
- At most 5 valid requests per hour per IP address (IPv6 per /64) and per
  e-mail address, kept in memory of the single server process (reset on
  restart). The honeypot and the fill-in time stop simple bots.

## Admin area: database (Supabase)

Foundation for the admin dashboard for quote requests: tables, access rules
(RLS) and a private storage bucket in `supabase/migrations/` (phase 1), and
the form writing every request to Supabase as well (phase 2, see "Form to
Supabase"). Login and the dashboard pages follow later. The `SUPABASE_*`
variables are still optional.

**Hosting:** Supabase Cloud, region Frankfurt (`eu-central-1`), Postgres 17.
No self-hosted Supabase.

**Who can do what** (details in the migration):

- `anon` (not logged in): nothing.
- Logged in, but not in `beheerders`, `actief = false`, or **without MFA**
  (the JWT must have `aal = aal2`): nothing.
- Active admin with MFA: read requests, attachments, notes and the log;
  change only `status` and `verdacht` of a request; clear a failed internal
  mail with `markeer_mail_afgehandeld(id)` (only the server sets
  `mail_mislukt`); add notes as themselves. Only an `eigenaar` manages
  admins, and there is always at least one active `eigenaar` (also when two
  owners change at the same time).
- The server (secret key, `service_role`): adds and deletes requests and
  attachments, sets `mail_mislukt`, and removes log entries older than 24
  months with `ruim_logboek_op()`.
- `logboek` is append-only for everyone: changes of status, `verdacht`,
  `mail_mislukt`, new notes and changes to admins are logged automatically
  by triggers, with who and when set by the database.

### Apply the migration

1. Create a project on supabase.com in region **Frankfurt (eu-central-1)**.
2. Apply `supabase/migrations/*.sql`, either:
   - with the [Supabase CLI](https://supabase.com/docs/guides/cli):
     `supabase link --project-ref <ref>` and then `supabase db push`; or
   - by pasting each migration, in order, into the SQL editor of the
     dashboard.
3. Under Authentication, turn off "Allow new users to sign up". Admins are
   invited by an owner; a sign-up without a `beheerders` row sees nothing
   anyway.

### First owner

1. Authentication > Users > Add user (or invite) with the owner's e-mail.
2. In the SQL editor (runs as `postgres`, outside RLS):

   ```sql
   insert into public.beheerders (user_id, naam, rol)
   select id, 'Name of the owner', 'eigenaar'
   from auth.users
   where email = 'owner@example.com';
   ```

After that, the owner can add other admins (`medewerker` or `eigenaar`),
once logged in with MFA.

### Form to Supabase (phase 2)

`DATA_DIR` stays the primary, reliable store and backup; Supabase is a copy
for the dashboard. The form never fails because of Supabase.

| `DATA_DIR` | `SUPABASE_URL` + `SUPABASE_SECRET_KEY` | What happens                                                     |
| ---------- | -------------------------------------- | ---------------------------------------------------------------- |
| set        | set                                    | Disk, mail, answer; then a copy in Supabase, plus a sync         |
| set        | missing                                | Disk only; one log line at start                                 |
| missing    | any                                    | As before: nothing stored in development, an error in production |

- **Order** (`src/lib/offerte/verwerk.ts`): disk first, then the internal
  mail, then the answer to the visitor. Only after the answer (Next.js
  `after()`) is the request written to Supabase, together with the outcome
  of the internal mail (`mail_mislukt`). The visitor never waits for
  Supabase. If the disk failed, the copy is still tried with the same id.
  Only in the emergency where both the disk and the internal mail failed
  does the form wait for the copy (at most 15 seconds): if it succeeds, the
  request counts as stored and the visitor is told not to send it again
  (no duplicate request); otherwise they get the error message. Such a
  request is only in Supabase and nobody got a mail, so a sync runs right
  away and `/api/health/aanvragen` alerts (see Health). **Until the
  dashboard exists (phase 4), the admin finds it in the Supabase dashboard
  (Table Editor, table `aanvragen`, `mail_mislukt = true`), follows it up,
  and then clears it with `select markeer_mail_afgehandeld('<id>')`** (as an
  admin with MFA; in the SQL editor, which runs as `postgres`, use
  `update public.aanvragen set mail_mislukt = false where id = '<id>'`; the
  trigger logs it either way).
- **Per request** (`src/lib/offerte/supabase-opslag.ts`): first the files go
  into the bucket `bijlagen` under `<id>/<bestand>` (content type from
  `opslagTypen`, not the browser's type), then one call to
  `importeer_aanvraag()` writes the request and its `bijlagen` rows in one
  transaction. A request in the table therefore always has its files and
  rows; a failure halfway leaves at most files without a request, which the
  next attempt overwrites. Everything is idempotent and leaves changes made
  by admins (status, `verdacht`, a handled mail) alone.
- **Deleted and expired requests never come back.** Deleting goes only
  through `verwijder_aanvraag(id)` (server only), which writes the id to
  `verwijderde_aanvragen` (a tombstone table: only id and time, no personal
  data, RLS on, server only) and deletes the request in one transaction.
  `importeer_aanvraag()` refuses a tombstoned id and a request past its
  retention date, but an existing request always wins (`bestond`, nothing
  removed). Both take the same per-id lock, so an import cannot overtake a
  deletion that is not committed yet (tested with two connections). The
  retention date follows the rule of `bewaren_tot`: received + 12 months in
  UTC, 29 February becomes 28 February. The site uses the identical rule
  (`bewaarGrens()` in `src/lib/offerte/opslag.ts`, checked against Postgres
  by `test:db`) for clean-up on disk and in the sync. Uploaded files of a
  refused request are removed again.
- **When Supabase fails**, the request is still stored and mailed; the log
  names its id, and a sync is planned a minute later.
- **Sync** (`src/lib/offerte/supabase-sync.ts`): first checks that the
  database and the storage are reachable (also with nothing to do), then
  puts every request on disk (`aanvragen/` and `verdacht/`, within the
  retention period) that is not in Supabase yet into Supabase, and sets
  `mail_mislukt` where the disk has `MAIL-NIET-VERSTUURD.txt`, unless it is
  already set or an admin handled it before. It runs at server start and
  every 10 minutes (`src/instrumentation.ts`, in the background), after a
  failed write, and by hand:

  ```bash
  npm run supabase:sync   # on the server, with DATA_DIR and SUPABASE_* set
  ```

  Use the same command once for the requests stored before phase 2. It is
  safe to run any time.

- **One sync at a time:** one per process, and a lock file
  `DATA_DIR/.supabase-sync.lock` between processes (also on other hosts
  sharing `DATA_DIR`). The lock holds a random token, the host and the pid;
  the holder touches it every minute. A lock not touched for 5 minutes is
  abandoned, as is one on the same host whose process is gone or whose pid
  is this process's own while this process does not hold it (pid reuse after
  a container restart). Only the holder (matching token) releases it. The
  sync is idempotent, so the lock saves work but correctness does not
  depend on it.
- **Health:** each sync writes `DATA_DIR/supabase-sync.json` (ids only, no
  personal data), which `/api/health/aanvragen` reads. It alerts only when
  the last _successful_ sync is more than 30 minutes ago (one failed run is
  no alarm), a request is still missing 30 minutes after it arrived, or
  there are requests with a failed, unhandled internal mail that exist
  **only** in Supabase (`aantal_mail_mislukt()`, a count only). Requests on
  disk are left out of that count on purpose: they already have their
  marker `MAIL-NIET-VERSTUURD.txt`, which stays the one signal for them (so
  handling one does not need two different actions to silence the alarm
  before phase 4). The Supabase count only covers the emergency case
  without a disk copy.
- **The secret key** is read only by `src/lib/supabase/server.ts`, which
  imports `server-only`: the build fails if it ends up in browser code.

### Notes for later phases

- **Login (phase 3) must make MFA mandatory** (TOTP enrolment and a step-up
  to `aal2`). The database already refuses everything to a session without
  `aal2`, so without MFA in the login flow an admin sees nothing. An `aal1`
  session cannot even read its own `beheerders` row: send every `aal1`
  session straight to setting up or confirming MFA, without querying
  `beheerders` first.
- **Act as the admin, not as the server.** Changes made by an admin (the
  `beheerders` rows, status, `verdacht`, notes, clearing a failed mail) must
  go through Supabase with that user's own JWT, so RLS applies and `wie` in
  `logboek` is filled. Only the invitation itself in Supabase Auth uses the
  secret key.
- **Handling a failed mail (phase 4)** clears it in Supabase
  (`markeer_mail_afgehandeld()`, as the admin) _and_ deletes
  `MAIL-NIET-VERSTUURD.txt` in the request's folder on disk (the dashboard
  runs on the same server). Chosen because the disk stays the primary store
  and the source of the health check: if only Supabase were cleared,
  `/api/health/aanvragen` would keep alerting, and without Supabase the
  marker is the only signal. Until then, the sync does not undo a handled
  mail (it checks the `mail_afgehandeld` log entry). The reverse holds too: whoever
  handles it on disk (deleting the marker) must also clear `mail_mislukt`
  in Supabase, so the dashboard does not show it as open. Phase 4 should do
  both in one action. Requests past the retention period are not counted
  by `aantal_mail_mislukt()`, so a row waiting for the phase 6 clean-up
  never keeps the health check at 503.
- **Clean-up (phase 6):** delete a request only with
  `verwijder_aanvraag(id)` (also for an early deletion on request, e.g.
  under the GDPR): it writes the tombstone and deletes the request (and its
  `bijlagen` rows and notes, by cascade) in one transaction, so the sync
  never puts it back from disk. **Then** delete its files under
  `<aanvraag_id>/` through the Storage API (deleting rows does not delete
  files). A late upload of the same id (a form or sync that was still
  running) is removed again by the `verwijderd` route in
  `supabaseOpslag.zet`. Delete the request from disk too. Tombstones may go once the retention period plus
  a margin has passed (the request cannot be on disk anymore). Also remove
  folders in the bucket without a request (left by a write that failed
  halfway) once they are past the retention period. Call
  `ruim_logboek_op()` from the same scheduled job. The retention period of
  the log is 24 months (`logboek_bewaartermijn()`, see `docs/processen.md`).
- The bucket `bijlagen` accepts at most 20 MiB per file and only the types in
  `opslagTypen` (`src/lib/offerte/uploads.ts`); the server sets the content
  type from the checked extension. A test keeps the migration and
  `uploads.ts` in sync.

### Test the access rules

`npm run test:db` tests every role against a real Postgres (`tests/db/`).
It is separate from `npm test`, which needs no database.

> **Never run `test:db` against a real Supabase project.** Most test files
> run in a transaction that is rolled back, but `gelijktijdig.test.ts` needs
> two connections and therefore commits: it creates owners, briefly disables
> the trigger `beheerders_laatste_eigenaar`, and leaves log entries that
> cannot be removed. Other tests take table locks. `test:db` therefore always
> refuses hosted Supabase addresses (`*.supabase.co`, `*.supabase.com`), and
> any other database with the `auth` and `storage` schemas unless you opt in
> and it runs on this machine (rules in `tests/db/doel.ts`, tested by
> `npm test`).

- **Local Supabase** (needs Docker): only with `TEST_SUPABASE_LOKAAL=1` and
  a loopback address (`127.0.0.1`, `localhost`, `::1` or a unix socket).
  Uses the database as it is, after checking that all migrations are
  applied:

  ```bash
  supabase db start   # Postgres 17 with the migrations
  TEST_SUPABASE_LOKAAL=1 \
  TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
    npm run test:db
  supabase stop --no-backup
  ```

- With `TEST_DATABASE_URL` pointing to a **plain Postgres** (a superuser,
  without Supabase schemas): creates a temporary database, applies a small imitation of Supabase
  (`supabase/tests/supabase-stub.sql`: roles, `auth.uid()`, `auth.jwt()`,
  storage tables) plus all migrations, and drops it afterwards.
- Without it: starts a temporary Postgres from `initdb`/`pg_ctl` (found via
  `PG_BIN`, `pg_config --bindir` or `/usr/lib/postgresql/<version>/bin`) and
  removes it afterwards. When run as root, it runs Postgres as the user
  `postgres`.

If none of these works, the run fails with an explanation; the tests are
never skipped silently. CI runs both: a `postgres:17` service with the
imitation, and a real local Supabase started with the Supabase CLI.

### Test the form against Supabase

`npm run test:supabase` (`tests/supabase/`) writes requests with files to a
real local Supabase (database, API and Storage) and runs the sync. Same
safety rules as `test:db`: only with `TEST_SUPABASE_LOKAAL=1`, only on a
loopback address, never hosted Supabase. On top of that, the address and the
secret key are taken from `supabase status` (the local stack the CLI
manages); `TEST_SUPABASE_URL` and `TEST_SUPABASE_SECRET_KEY`, if set, must
match them exactly. So a port-forward of a hosted project to `127.0.0.1` is
refused, and no key is stored in the repository. Set `SUPABASE_CLI` if the
CLI is not on the `PATH`. It removes its requests and files
afterwards; log entries stay (the log is append-only).

```bash
supabase start -x realtime,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor
TEST_SUPABASE_LOKAAL=1 npm run test:supabase
supabase stop --no-backup
```

### Open points

- A data processing agreement (verwerkersovereenkomst) with Supabase is
  needed before real requests are stored there.
- The privacy statement must name Supabase as a processor.
- Login with MFA and the dashboard pages follow in later phases.
- `SUPABASE_URL` and `SUPABASE_SECRET_KEY` become required for production at
  go-live (phase 7).
