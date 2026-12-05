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
   - `SANITY_PROJECT_ID`, `SANITY_DATASET`, `SANITY_WEBHOOK_SECRET`.
3. **Reverse proxy**: pass the visitor IP and allow uploads up to 21 MB.
   - nginx: `proxy_set_header X-Real-IP $remote_addr;` and
     `client_max_body_size 21m;`
   - Caddy: `header_up X-Real-IP {remote_host}` and `request_body { max_size 21MB }`
4. **Health checks**:
   - `GET /api/health`: liveness for the process manager or container
     (always `200` while the app runs);
   - `GET /api/health/aanvragen`: for an uptime monitor that alerts. `503`
     when the internal mail of a stored quote request failed (marker
     `MAIL-NIET-VERSTUURD.txt` in its folder; delete it after handling).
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

Foundation for the admin dashboard for quote requests. In this phase it is
only the database: tables, access rules (RLS) and a private storage bucket in
`supabase/migrations/`. The site does not use Supabase yet: the form still
stores requests in `DATA_DIR` and the `SUPABASE_*` variables are optional.

**Hosting:** Supabase Cloud, region Frankfurt (`eu-central-1`). No
self-hosted Supabase.

**Who can do what** (details in the migration):

- `anon` (not logged in): nothing.
- Logged in, but not in `beheerders` or `actief = false`: nothing.
- Active admin (`beheerders`): read requests, attachments, notes and the log;
  change only the `status` of a request (written to `logboek` automatically);
  add notes as themselves. Only an `eigenaar` manages admins, and there is
  always at least one active `eigenaar`.
- The server (secret key, `service_role`): adds and deletes requests and
  attachments. Nobody can change or empty `logboek`.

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

After that, the owner can add other admins (`medewerker` or `eigenaar`).

### Test the access rules

`npm run test:db` applies a small imitation of Supabase
(`supabase/tests/supabase-stub.sql`: roles, `auth.uid()`, storage tables)
plus all migrations to an empty database, and tests every role
(`tests/db/`). It is separate from `npm test`, which needs no database.

- With `TEST_DATABASE_URL` (a superuser, e.g.
  `postgresql://postgres:postgres@localhost:5432/postgres`): creates and
  drops a temporary database there. CI does this with a `postgres:16`
  service.
- Without it: starts a temporary Postgres from `initdb`/`pg_ctl` (found via
  `PG_BIN`, `pg_config --bindir` or `/usr/lib/postgresql/<version>/bin`) and
  removes it afterwards. When run as root, it runs Postgres as the user
  `postgres`.

If neither works, the run fails with an explanation; the tests are never
skipped silently.

### Open points

- A data processing agreement (verwerkersovereenkomst) with Supabase is
  needed before real requests are stored there.
- The privacy statement must name Supabase as a processor.
- Linking the form (writing requests and attachments), login and the
  dashboard pages follow in later phases. Removing an attachment row does not
  yet remove its file from storage; that belongs with the clean-up after the
  12-month retention period (`bewaren_tot`).
