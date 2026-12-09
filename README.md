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
npm run test:supabase # form, sync and login against a local Supabase (see below)
npm run test:e2e      # browser tests of /beheer (local Supabase and a build, see below)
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

Production runs as **one** Node.js process (`next start`) behind Caddy with
HTTPS, on a VPS in the EU. Vercel is only used for preview deployments of
pull requests (`vercel.json` pins them to Frankfurt). The files are in
`deploy/`; the go-live order is in "Go-live checklist" below.

**Why this setup.** One small site on one server: built on the server
itself, kept as releases, run by systemd. No Docker and no image registry:
`DATA_DIR` must stay on the one host anyway (see "One instance with
`DATA_DIR`"), and `npm run supabase:sync` and `npm run supabase:schema` need
the source and the dev dependencies (`tsx`) next to the build. So no
`output: "standalone"` either: it would leave those out and save nothing
when building on the server. `next start` is what the Next.js self-hosting
guide covers for `after()`, Proxy, image optimisation and graceful
shutdown. Caddy because it gets and renews the certificate itself and
holds requests during a restart (see below).

| File                        | Goes to                             | What                                                      |
| --------------------------- | ----------------------------------- | --------------------------------------------------------- |
| `deploy/signup.service`     | `/etc/systemd/system/`              | `next start` on `127.0.0.1:3000` as user `signup`         |
| `deploy/Caddyfile`          | `/etc/caddy/Caddyfile`              | HTTPS, `X-Real-IP`, body limit, compression, no-store     |
| `deploy/deploy.sh`          | runs from `/srv/signup/repo/deploy` | build, schema check, switch, health, rollback, smoke test |
| `deploy/env-lezen.sh`       | used by `deploy.sh`                 | reads the settings exactly like systemd, without `source` |
| `deploy/migraties.sh`       | runs from a checkout                | `supabase db push` with a dry run first and a check after |
| `deploy/signup.env.example` | `/etc/signup/signup.env`            | the settings; mode `640`, owner `root`, group `signup`    |

### Server, once

Commands as root (or with `sudo`) on a Debian or Ubuntu server with
Node.js 22 or newer at `/usr/bin/node`, `git`, `curl` and Caddy 2 (its
official package):

1. **User and code:** `useradd --system --create-home --home-dir
/srv/signup --shell /bin/bash signup`, then as `signup`:
   `git clone <repository URL> /srv/signup/repo` (a private repository
   needs a read-only deploy key).
2. **Settings:** `install -d -m 750 -o root -g signup /etc/signup` and
   `install -m 640 -o root -g signup
/srv/signup/repo/deploy/signup.env.example /etc/signup/signup.env`; fill
   it in (see "Environment variables" below). Not `.env.example`: that one
   has `NODE_ENV=development`. The file is read by systemd
   (`EnvironmentFile=`) and by `deploy.sh`, so only lines both read the
   same are allowed (`deploy/env-lezen.sh`, tested in
   `tests/deploy-config.test.ts`): `NAME=value` without spaces, a value with
   spaces between double quotes (`MAIL_FROM="SignUp Reclame <offerte@sign-up.nl>"`),
   no `\`, `$` or backtick, comments and blank lines on their own line (also
   indented), and only the names
   of `deploy/signup.env.example`. `NODE_ENV` is set by the service itself
   (`/usr/bin/env NODE_ENV=production` in `ExecStart`, which the file cannot
   override); the deploy refuses any other value.
3. **Service:** copy `deploy/signup.service` to `/etc/systemd/system/`,
   `systemctl daemon-reload` and `systemctl enable signup` (it starts with
   the first deploy). systemd creates `DATA_DIR` (`/var/lib/signup`, mode
   `700`, owned by `signup`) itself (`StateDirectory`).
4. **Restart right for the deploy:** `visudo -f /etc/sudoers.d/signup` with
   the single line
   `signup ALL=(root) NOPASSWD: /usr/bin/systemctl restart signup.service`.
5. **Caddy:** copy `deploy/Caddyfile` to `/etc/caddy/Caddyfile`,
   `caddy validate --config /etc/caddy/Caddyfile` and
   `systemctl reload caddy`. Open ports 80 and 443 (and nothing for 3000).
   Caddy gets the certificate once DNS points to the server.

### Deploying a version

```bash
sudo -u signup /srv/signup/repo/deploy/deploy.sh                    # newest main
sudo -u signup /srv/signup/repo/deploy/deploy.sh origin/<branch>    # a branch on GitHub
sudo -u signup /srv/signup/repo/deploy/deploy.sh <full commit SHA>  # a given version, also to roll back
```

Only `origin/<branch>` or a full 40-character SHA: no local branches or
tags of the checkout, no short SHA.

0. **The script of the release runs.** The checkout `/srv/signup/repo` is
   never updated (only fetched). The script there fetches, extracts the
   version into `releases/<time>-<commit>` and then `exec`s
   `deploy/deploy.sh` of that release, so the deploy always runs the script
   that belongs to the code. The lock (`deploy.lock`, one deploy at a time)
   carries over.
1. **Install, then settings, then build.** `npm ci --include=dev
--ignore-scripts` runs _before_ the settings are loaded, so install
   scripts of packages never see a secret. `--ignore-scripts` as in CI,
   where build and tests pass that way. Then the settings are read with
   `deploy/env-lezen.sh` (never `source`: bash would run a value like
   `$(…)`) and `npm run build` follows. Canonical URLs, the sitemap,
   robots and noindex are fixed at build time, so the settings must be
   loaded before the build (it prints `APP_URL`).
   A production build (`APP_URL=https://www.sign-up.nl`) without
   `RESEND_API_KEY`, `MAIL_FROM`, `DATA_DIR`, `IP_HEADER`, `SUPABASE_URL`,
   `SUPABASE_PUBLISHABLE_KEY` or `SUPABASE_SECRET_KEY` fails on purpose, so
   it never goes live. `SANITY_*` is not required: without it the site
   shows the fixed texts from the code, and without the webhook secret
   Sanity content still refreshes within hours (`cacheLife("hours")`). If
   `APP_URL` at start differs from the build, the log says so.
2. **Schema check:** `npm run supabase:schema` must find at least the
   schema version of the new code (`verwachteSchemaVersie`); otherwise the
   deploy stops and the old version keeps running. Apply migrations first
   (see "Apply the migrations to the cloud project").
3. **Switch and restart:** the symlink `/srv/signup/current` moves to the
   new release and the service restarts. On `SIGTERM` Next.js finishes the
   requests in flight and pending `after()` work (the copy to Supabase, a
   click count) before it exits (code 143, which the unit treats as
   success); systemd waits up to 30 seconds (`TimeoutStopSec`). Meanwhile
   Caddy holds new requests and retries for up to 30 seconds
   (`lb_try_duration`) instead of showing an error. **Downtime:** none
   visible, only a few seconds of delay during the restart. Not a
   zero-downtime switch with two processes on purpose: the site must run
   as one process with `DATA_DIR`.
4. **Health and rollback:** it waits for `GET /api/health` on
   `127.0.0.1:3000`. Without `200` within 60 seconds it switches the
   symlink back to the previous release (only if `current` was a symlink,
   so never on the first deploy), restarts, waits for health again and says
   loudly if that fails too. If `sudo systemctl restart` itself fails
   (sudoers, unit missing), the running process was not restarted and
   still serves the previous version: the script only puts the symlink
   back and says so. A failure before the switch removes the half-built
   release; the running version is untouched. The second part only runs
   with the lock of the first (fd 9 must be `deploy.lock`) and never on the
   active release.
5. **Clean-up and smoke test:** a healthy release gets a marker
   `.deploy-ok`; the newest three healthy releases stay, anything else
   (older, or never healthy) is removed. Rolling back is a deploy of the
   SHA of an older version. Then
   `npm run rooktest` against `APP_URL` (before the DNS change:
   `SIGNUP_ROOKTEST_URL=http://127.0.0.1:3000`). A failed smoke test does
   not roll back (the cause may be elsewhere, e.g. a failed mail); the
   script says so and exits with code 2.

Logs: `journalctl -u signup` (the site, including `LET OP:` and
`Gezondheid:` lines) and `journalctl -u caddy`. Caddy writes no access log
(no `log` directive), so no visitor IP addresses are stored by the proxy.

### Environment variables

`deploy/signup.env.example` (explanation per variable in `.env.example`). On the server:

- `APP_URL`: `https://www.sign-up.nl` (only this URL is indexed);
- `RESEND_API_KEY` and `MAIL_FROM` (domain verified in Resend);
- `DATA_DIR`: `/var/lib/signup` (created by the service), with a backup.
  Every quote request is stored there first (`aanvragen/`, suspicious ones
  in `verdacht/`) and removed after 12 months;
- `IP_HEADER`: `x-real-ip`, the header Caddy always overwrites
  (`header_up X-Real-IP {remote_host}`). Without a proxy, leave it empty;
- `SANITY_PROJECT_ID`, `SANITY_DATASET`, `SANITY_WEBHOOK_SECRET`;
- `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY`
  (required in production): log-in on `/beheer`, and every request is also
  written to Supabase (see "Form to Supabase" below). The secret key stays
  on the server only.

### Reverse proxy

`deploy/Caddyfile` (`tests/deploy-config.test.ts` keeps it in line with
the code; the CI job "Deploy-bestanden" runs `caddy validate` with a fixed,
checksummed Caddy version, `shellcheck` on `deploy/*.sh` and
`systemd-analyze verify` on the unit):

- HTTPS and the redirect from http and from `sign-up.nl` to
  `www.sign-up.nl`, both by Caddy;
- `header_up X-Real-IP {remote_host}`: always overwritten, never what the
  visitor sends;
- `request_body { max_size 22MiB }`: at least the 21 MiB that Next.js
  accepts for the form (`bodySizeLimit`), so Next.js gives its own error.
  Caddy counts `MB` in thousands: `21MB` would be less than `21mb` in
  Next.js;
- `encode zstd gzip`, with `compress: false` in `next.config.ts` so Node
  does not compress as well. Brotli is not in standard Caddy;
- caching: Caddy caches nothing and leaves `Cache-Control` to Next.js
  (`immutable` for `/_next/static`, `private, no-store` for dynamic pages).
  On `/beheer` and `/api` it sets `private, no-store` and `no-store` once
  more, after the response;
- `flush_interval -1` so streamed pages are not buffered.

With nginx instead: `proxy_set_header X-Real-IP $remote_addr;`,
`client_max_body_size 22m;`, `proxy_buffering off;` and the same headers.

### Health checks

- `GET /api/health`: liveness for systemd, the deploy and a monitor
  (always `200` while the app runs);
- `GET /api/health/aanvragen`: for an uptime monitor that alerts. `503`
  when the internal mail of a stored quote request failed (marker
  `MAIL-NIET-VERSTUURD.txt` in its folder; handle it on `/beheer`); when
  the daily clean-up has not succeeded for 48 hours; and, only when
  Supabase is configured, when the last successful sync is more than 30
  minutes ago, requests are still missing there after 30 minutes, or a
  request with a failed mail exists only in Supabase. The reason is in the
  server log (`Gezondheid: …`), never in the response.

### Smoke test

`npm run rooktest -- https://www.sign-up.nl` (`scripts/rooktest.mts`,
checks in `src/lib/rooktest.ts`): home page, some service pages, `404` for
an unknown page, `robots.txt` and `sitemap.xml` (production: indexing
allowed, sitemap on `www.sign-up.nl`; any other address: a preview, so
everything `noindex`), security headers, `X-Robots-Tag` only on `/beheer`
and `/api`, compression (a warning only), `/api/health`,
`/api/health/aanvragen` (a `503` is an error, with where to find the
reason), `/beheer` redirects to log-in, `/privacy` with the KvK number,
every old URL of `src/content/redirects.ts` permanently (`301`/`308`) to a
page that answers `200`, the WhatsApp route to `wa.me`, and, for the
production site at `https://www.sign-up.nl`, that `http://` and
`sign-up.nl` without www go permanently to `https://www.sign-up.nl` with
the same path (that is Caddy's work, so at another address such as
`127.0.0.1` this is only a warning that it was not checked). Only `GET` and
`HEAD`: it sends no form, does not log in and is never counted as a click
(the WhatsApp route is asked with `HEAD`). `--productie` expects the
production site at another address, e.g. on the server before the DNS
change. Exit code `0` when nothing failed. Tests: `tests/rooktest.test.ts`
(fake fetch) and `e2e/rooktest.spec.ts` (against `next start` in CI).

### DNS

Change only the A records of `sign-up.nl` and `www`; leave the MX records
of MXroute as they are (see the checklist). In Sanity, point the webhook to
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

## Go-live checklist

In this order. Each step names where the details are. Nothing here needs a
secret in the repository: keys go into `/etc/signup/signup.env` on the
server, the Supabase dashboard or a password manager.

**DNS and mail (domain `sign-up.nl`, DNS at TransIP, see `docs/processen.md`)**

- [ ] Lower the TTL of the A records of `sign-up.nl` and `www` a day in
      advance, so the switch and a possible way back are quick.
- [ ] Resend: add the domain `sign-up.nl` and create the records **exactly
      as Resend shows them**: an MX and an SPF (TXT) record on
      `send.sign-up.nl`, and the DKIM (TXT) record
      `resend._domainkey.sign-up.nl`. Wait until Resend shows the domain as
      verified.
- [ ] Do **not** change the SPF record of `sign-up.nl` itself
      (`v=spf1 include:mxroute.com -all`) or the MX records of MXroute
      (`chocobo.mxrouting.net`, `chocobo-relay.mxrouting.net`): mail keeps
      running through MXroute.
- [ ] **Before the switch:** settle the extra MX record `10 sign-up.nl`
      with whoever manages the DNS, and most likely remove it
      (`docs/processen.md`). It points to whatever the A record of
      `sign-up.nl` points to; after the switch that is the VPS, which
      receives no mail, so part of the incoming mail would be delayed or
      lost. Only this record: the MXroute records and the SPF of
      `sign-up.nl` stay as they are.
- [ ] Check for AAAA records (IPv6) of `sign-up.nl` and `www`: point them
      to the new server, or remove them. Otherwise visitors over IPv6 still
      reach the old site.
- [ ] Check for CAA records of `sign-up.nl`: if there are any, they must
      allow the certificate authority Caddy uses (Let's Encrypt,
      `letsencrypt.org`). No CAA record means any authority may.

**Supabase (see "Apply the migrations to the cloud project" and "Supabase
Cloud settings (Auth)")**

- [ ] Project in region Frankfurt (eu-central-1).
- [ ] Migrations applied with `deploy/migraties.sh`; the check at the end
      says "Het databaseschema past bij deze code".
- [ ] Auth: sign-ups off, TOTP on, Site URL and redirect URL, password
      rules, Dutch templates, custom SMTP via Resend, rate limits raised,
      sessions time-boxed (Pro plan).
- [ ] Data processing agreements (verwerkersovereenkomsten) signed with
      Supabase, Resend and the VPS provider, before the first real request
      is stored.
- [ ] The owner has an own account with access to the Supabase project
      (dashboard), to remove the code app of an admin with a new or lost
      phone (see `/beheer/hulp`, "Nieuwe telefoon of telefoon kwijt").

**Server (see "Deploy (own server / VPS)")**

- [ ] Server, user `signup`, checkout in `/srv/signup/repo`, Node.js 22,
      Caddy.
- [ ] `/etc/signup/signup.env` filled in from `deploy/signup.env.example`
      (mode `640`, no `NODE_ENV`): `APP_URL`,
      `RESEND_API_KEY`, `MAIL_FROM`, `DATA_DIR=/var/lib/signup`,
      `IP_HEADER=x-real-ip`, the three `SUPABASE_*` and the `SANITY_*`.
- [ ] `signup.service` installed and enabled, the sudoers line, the
      Caddyfile validated and loaded; ports 80 and 443 open, 3000 closed.
- [ ] First deploy:
      `sudo -u signup env SIGNUP_ROOKTEST_URL=http://127.0.0.1:3000 /srv/signup/repo/deploy/deploy.sh`.
      It must end with "Klaar" and a smoke test without errors.
- [ ] Backup of `DATA_DIR` (`/var/lib/signup`) set up in the server's
      backup (see "Backups and recovery").

**Switch**

- [ ] Change the A records of `sign-up.nl` and `www` to the new server
      (`www` may also be a CNAME to `sign-up.nl`), plus the AAAA records
      from above. Nothing else in DNS (the extra MX record is settled
      before this step).
- [ ] Caddy has a certificate: `https://www.sign-up.nl` opens without a
      warning, and `http://` and `https://sign-up.nl` end up there.
- [ ] Smoke test: `npm run rooktest -- https://www.sign-up.nl` (on the
      server in `/srv/signup/current`, or from any checkout). No errors.
- [ ] Sanity webhook to `https://www.sign-up.nl/api/revalidate` with the
      same secret.

**By hand, once**

- [ ] First owner created (see "First owner"), logs in on
      `https://www.sign-up.nl/beheer` and links the code app. Other admins
      are invited on `/beheer/beheerders`.
- [ ] A test request on `/offerte` with an attachment (a small PDF or
      photo): the confirmation mail arrives (not in spam), the internal
      mail arrives with the attachment, and the request is in `/beheer`
      with the attachment downloadable. Then delete it as owner
      ("Verwijderen op verzoek van de klant") and delete both mails.

**Monitoring**

- [ ] An uptime monitor that alerts by mail on both
      `https://www.sign-up.nl/api/health` (the site is up) and
      `https://www.sign-up.nl/api/health/aanvragen` (`503`: a mail did not
      arrive, the copy in Supabase lags behind, or the clean-up fails; the
      reason is in `journalctl -u signup`). Which service is a choice; a
      free plan of an uptime service that checks every few minutes is
      enough. Alerts go to whoever can act on them (see `/beheer/hulp`,
      "Als de site een storing meldt").

## Admin area: database (Supabase)

Foundation for the admin dashboard for quote requests: tables, access rules
(RLS) and a private storage bucket in `supabase/migrations/` (phase 1), and
the form writing every request to Supabase as well (phase 2, see "Form to
Supabase"), and login on `/beheer` with a second step (phase 3, see "Admin
area: login"), and the dashboard with the requests (phase 4, see "Admin
area: dashboard"). The `SUPABASE_*` variables are required for the
production build (phase 7) and optional elsewhere.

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

### Apply the migrations to the cloud project

1. Create a project on supabase.com in region **Frankfurt (eu-central-1)**.
   Keep the database password in a password manager, never in the
   repository.
2. Apply `supabase/migrations/*.sql` with `deploy/migraties.sh`, on your
   own computer, from a clean checkout of exactly the version you are about
   to deploy, after `npm ci` (the check afterwards needs `tsx`; the script
   refuses without `node_modules` or with local changes in `supabase/`),
   with the [Supabase CLI](https://supabase.com/docs/guides/cli) in the same
   version as CI (`.github/workflows/ci.yml`) and after `supabase login`.
   Not a step of `deploy.sh` on purpose: it needs the Supabase CLI, a
   Supabase login and the database password, which do not belong on the
   web server.

   ```bash
   git checkout <full commit SHA> && npm ci
   SUPABASE_PROJECT_REF=<ref> deploy/migraties.sh
   ```

   `<ref>` is the part before `.supabase.co` (not a secret). The script runs
   `supabase link` (it asks for the database password, or reads
   `SUPABASE_DB_PASSWORD`), shows `supabase migration list` and
   `supabase db push --dry-run`, asks you to type `ja`, runs
   `supabase db push`, and then checks with
   `npm run supabase:schema -- --gelijk` that `schema_versie()` is exactly
   `verwachteSchemaVersie` and that every service of
   `src/content/diensten.ts` is allowed. That check reads `SUPABASE_URL`
   and `SUPABASE_SECRET_KEY` from `.env.local` (never committed) or from
   the environment. Do not type the secret key on the command line (shell
   history). If the CLI cannot reach the database
   (the direct connection can be IPv6-only), use the connection string of
   the session pooler from the dashboard (Connect) with
   `supabase db push --db-url`, then run `npm run supabase:schema -- --gelijk`
   yourself.
   **Never** run `supabase db reset`, `npm run test:db` or
   `npm run test:supabase` against the cloud project.

3. Order with a deploy: migrations first, then the code. The deploy refuses
   to switch while the database is older than the code
   (`npm run supabase:schema` in `deploy/deploy.sh`); the running version
   keeps working with a newer schema, because the start-up check accepts a
   database that is ahead.
4. Configure Auth as described in "Admin area: login" below (sign-ups off,
   MFA on, URLs, Dutch e-mails, own SMTP).

### Schema version

`schema_versie()` (server only) returns the timestamp of the newest
migration. **Every new migration must replace it** (`create or replace
function public.schema_versie()` returning its own timestamp) **and raise
`verwachteSchemaVersie`** in `src/lib/beheer/migratie.ts` to the same
number; `tests/beheer-migratie.test.ts` fails otherwise. At start-up (in
the background, never blocking) the server checks with the secret key that
the database has at least that version and that it allows every category
and service of `src/content/diensten.ts` (`toegestane_diensten()`), and
logs a clear `LET OP:` line for each problem (for example a forgotten
`supabase db push`). This replaces the earlier check on `zoek_account` only.
The same check runs by hand with `npm run supabase:schema` (read-only;
`--gelijk` requires exactly the version of the code), in `deploy/deploy.sh`
before switching and in `deploy/migraties.sh` after `supabase db push`.

### First owner

1. Authentication > Users > Add user (or invite) with the owner's e-mail.
2. In the SQL editor (runs as `postgres`, outside RLS):

   ```sql
   insert into public.beheerders (user_id, naam, rol)
   select id, 'Name of the owner', 'eigenaar'
   from auth.users
   where email = 'owner@example.com';
   ```

3. The owner then sets a password with "Wachtwoord vergeten" on
   `/beheer/inloggen` (or via the invitation mail), logs in and links a code
   app. After that, the owner invites other admins (`medewerker` or
   `eigenaar`) on `/beheer/beheerders`.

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
  away and `/api/health/aanvragen` alerts (see Health). The admin
  finds it on `/beheer` ("aanvragen waarvan de mail niet aankwam"), follows
  it up and clicks "Mail als afgehandeld markeren"** (see "Admin area:
  dashboard").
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
  safe to run any time. Afterwards it also records the monthly totals
  (`maandcijfers`, see "Admin area: figures (phase 5)").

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

- **MFA is mandatory** (done in phase 3, see "Admin area: login"): the
  database refuses everything to a session without `aal2`, and an `aal1`
  session is sent straight to setting up or confirming the code app, without
  querying `beheerders` first. New pages under `/beheer` must call
  `paginaToegang()` (or `actieBeheerder()` in a Server Action) and read data
  with the client it returns. Functions that check `is_beheerder()` (such
  as `markeer_mail_afgehandeld()`) must always be called with the admin's
  JWT, never with the secret key: as `service_role` there is no `auth.uid()`
  or `aal`, so the check fails (or, for functions without such a check,
  `wie` stays empty and RLS is bypassed).
- **Act as the admin, not as the server.** Changes made by an admin (the
  `beheerders` rows, status, `verdacht`, notes, clearing a failed mail) must
  go through Supabase with that user's own JWT, so RLS applies and `wie` in
  `logboek` is filled. Only the invitation itself in Supabase Auth uses the
  secret key.
- **One instance with `DATA_DIR`:** run the site as one process (one
  server) that has `DATA_DIR`. The marker of a failed mail, the sync lock
  and the health check all live in that folder, and the dashboard deletes
  the marker on the disk of the process that handles the click; the login
  rate limits are also per process. A second instance without the same
  `DATA_DIR` would leave markers behind (the health check keeps alerting)
  and would not see requests that exist only on the other disk.
- **Handling a failed mail (phase 4)** clears it in Supabase
  (`markeer_mail_afgehandeld()`, as the admin) _and_ deletes
  `MAIL-NIET-VERSTUURD.txt` in the request's folder on disk (the dashboard
  runs on the same server). Chosen because the disk stays the primary store
  and the source of the health check: if only Supabase were cleared,
  `/api/health/aanvragen` would keep alerting, and without Supabase the
  marker is the only signal. Until then, the sync does not undo a handled
  mail (it checks the `mail_afgehandeld` log entry). The reverse holds too: whoever
  handles it on disk (deleting the marker) must also clear `mail_mislukt`
  in Supabase, so the dashboard does not show it as open. The dashboard
  does both in one action (done in phase 4, see "Admin area: dashboard"). Requests past the retention period are not counted
  by `aantal_mail_mislukt()`, so a row waiting for the phase 6 clean-up
  never keeps the health check at 503.
- **Clean-up (phase 6, done; see "Admin area: clean-up, GDPR and
  privacy"):** first record the monthly totals
  (`legMaandcijfersVast()`, see "Monthly totals beyond 12 months"): a
  month must be in `maandcijfers` before its first request is deleted.
  **Hard requirement, enforced in the database (not only by calling order):**
  the clean-up function works per whole month, and refuses a month (or
  records it first, in the same transaction) unless
  `maandcijfers.vastgelegd` for that month lies after the end of the month
  (so the totals are final). Recorded totals must never go down because
  requests were deleted: once the clean-up of a month has started, and
  after an early deletion on request (GDPR), the stored month is not
  recalculated from the remaining rows. This is deliberately left for
  phase 6.
  Delete a request only with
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
supabase start -x realtime,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor
TEST_SUPABASE_LOKAAL=1 npm run test:supabase
supabase stop --no-backup
```

### Open points

- A data processing agreement (verwerkersovereenkomst) with Supabase is
  needed before real requests are stored there.
- The privacy statement names Supabase as a processor (done in phase 6).
- The login rate limits live in the memory of one server process (like the
  form's); with more processes they count per process (keep the site-wide
  limits divided accordingly).

## Admin area: dashboard (phase 4)

On `/beheer` an admin sees what needs attention (new requests, failed mails,
new requests marked as spam), with links to the list. Owners and
`medewerkers` have the same rights on requests; only managing admins is for
owners.

- **List** (`/beheer/aanvragen`): newest first, a large job (grote klus)
  marked, filters on status, service (category or one service), large job,
  failed mail, period (days in Dutch time) and spam (hidden by default,
  "only spam" or "all"), search on name, company, e-mail, place and request
  number, 25 per page. The filters are a GET form, so they sit in the URL
  (bookmarkable, works without JavaScript); `src/lib/beheer/filters.ts`
  reads them with zod and falls back to the default for any broken value.
  A reversed period (from after to) is swapped rather than refused: the
  intent is clear and the form then shows the swapped dates. The search
  field is always visible; the other filters sit in a `<details>` block
  (all widths, so no CSS that depends on newer `::details-content`
  support), open when one of them is active.
- **Search** uses the generated column `zoektekst` (migration
  `…_aanvragen_zoeken.sql`): id, name, company, e-mail and place in lower
  case. Each search word is one `ilike` filter on that column, so the term
  is a separate value in the query, never part of a PostgREST `or=` filter
  string; only the LIKE wildcards (`%`, `_`, `\`) are escaped, and `*` (an
  alias of `%` in PostgREST) is treated as a space. No trigram index: within
  the 12-month retention there are at most a few hundred rows.
- **Detail** (`/beheer/aanvragen/<id>`): all fields, the trade questions
  per service with the same labels as the mails (`src/lib/offerte/regels.ts`),
  received time in Europe/Amsterdam, buttons for mail, phone and WhatsApp
  (`wa.me` with the number normalised to international form,
  `src/lib/beheer/contact.ts`), attachments, status, notes, spam, a failed
  mail and a timeline from `logboek` (who = the admin's name; the log holds
  no customer data). No mail to the customer on a status change.
- **Changes** are Server Actions (`src/app/beheer/aanvragen/acties.ts`):
  `actieBeheerder()` first, then zod, then Supabase with the admin's own
  JWT (never the secret key), then a redirect with a message code
  (Post/Redirect/Get). Status and spam change only if the value is still
  the one the page showed (`.eq("status", shown)`): if a colleague changed
  it in the meantime, the admin gets a message instead of silently
  overwriting it. Choosing the shown value again only checks it is still
  current ("nothing changed", or the same conflict message). When no row is
  found, `is_beheerder()` tells "does not exist" apart from "your session
  no longer gives access" (expired after 12 hours, deactivated): the latter
  sends the admin to log in again.
- **Draft notes** are kept in `sessionStorage` of the tab by a small client
  component (`src/lib/beheer/concept.ts`), restored after a reload and
  cleared after the note was added. Only in that tab, gone when it closes;
  without JavaScript the form works as before (Post/Redirect/Get). A draft
  belongs to one admin and one request (`beheer-notitie:<user>:<request>`),
  so someone else logging in in the same tab never sees it. Logging out
  (also "on all devices") removes every draft from the tab, via a small
  client part in the log-out form: drafts only exist with JavaScript, so
  that always covers them. `Clear-Site-Data: "storage"` was not used: a
  Server Action cannot set it on its redirect, it would also wipe storage
  of the public site on the same origin, and browsers differ in whether it
  clears `sessionStorage`. When the session expires (12 hours) the draft
  stays, so the admin can continue after logging in again.
- **Attachments**: the link points to a route handler
  (`/beheer/aanvragen/<id>/bijlagen/<bijlage>`) that, only on click, checks
  the admin and asks Supabase Storage for a signed URL with the admin's
  session (so the storage policy applies), valid 60 seconds, with
  `download=<original name>`: Storage answers with `Content-Disposition:
attachment`, so a customer's file is never rendered in the browser. The
  name is added to the URL by the site, not with the `download` option of
  supabase-js, which double-encodes characters such as brackets.
- **Failed mail**: first `markeer_mail_afgehandeld()` with the admin's JWT
  (the database decides whether this admin may), then, if `DATA_DIR` is set,
  `MAIL-NIET-VERSTUURD.txt` is removed from the request's folder on disk.
  If the disk step fails, the page says so; both steps are safe to repeat.
- **No caching**: every page reads the session and is rendered per request
  (no `'use cache'`), and the proxy sets `Cache-Control: private, no-store`
  on all of `/beheer`. An id that cannot be a request id (the shared
  `aanvraagIdVorm` in `src/lib/beheer/paden.ts`) gets a real `404` from the
  proxy, after the session check, as fixed HTML in the house style
  (`src/lib/beheer/niet-gevonden.ts`, colours from `src/content/merk.ts`):
  a rewrite to an app page loses the `404` (Next.js then answers `200`). A well-formed but unknown id is answered
  by the page: with Cache Components that response starts with `200` (the
  shell is sent first, so `notFound()` cannot change the status); the page
  shows "not found" with `noindex`, and `/beheer` is never indexed anyway. The server log names only ids and
  Supabase error messages, never request data.

Tests: `npm test` (filters, escaping, phone numbers, the data layer with a
fake client, and the Server Actions and download route called directly
without a session, with `aal1`, without an admin row or as an inactive
admin: they refuse before any query on request data and never use the
secret key), `npm run test:db` (the search column), `npm run test:supabase`
(`tests/supabase/dashboard.test.ts`: list, filters and search with the
session client, status/spam/notes with the right `wie`, signed URLs for an
admin and not for `aal1` or anon, handling a failed mail in the database and
on disk) and `npm run test:e2e` (`e2e/aanvragen.spec.ts`: owner and
`medewerker` from list to failed mail, a stale status form, and filtering
and a status change without JavaScript; test requests are seeded with
`importeer_aanvraag` and the local secret key, and the test server gets its
own `DATA_DIR`, see `e2e/data.ts`).

## Admin area: figures (phase 5)

`/beheer/cijfers` shows owners and `medewerkers` (same rights) figures on
the quote requests, read-only, from the existing rows. Linked from `/beheer`
and from the admin navigation (Start, Aanvragen, Cijfers).

- **Access**: like every admin page, `paginaToegang()` first, then Supabase
  with the admin's own JWT (RLS applies: active admin, `aal2`, session at
  most 12 hours). Never the secret key. Only the columns the figures need
  are fetched (`id, ontvangen, status, verdacht, grote_klus, categorie,
dienst` and, from `logboek`, `aanvraag_id, tijd, actie`): no names or
  contact details. Fetched in blocks of 1000 rows (the PostgREST `max_rows`).
- **Period**: months in Europe/Amsterdam, chosen with a GET form
  (`?van=JJJJ-MM&tot=JJJJ-MM`, read with zod in
  `src/lib/beheer/cijfers.ts`). Default: the last 12 months including the
  current one. A broken value falls back to the default, a month out of
  range becomes the limit, a reversed period is swapped.
- **Per month**: requests (spam, i.e. `verdacht`, counted apart and not
  included), large jobs, and the target of 15 to 25 per month from
  `docs/brief.md` (`doelPerMaand`). The current month is shown as running,
  not judged against the target.
- **Per category and service**: requests, large jobs and their share.
- **Status and conversion**: the spread over the statuses; conversion =
  won / (won + lost), shown with n; requests still open (new, in progress,
  quote sent) are shown apart and are not part of the conversion.
- **Response time** ("reactie binnen 24 uur op werkdagen",
  `docs/processen.md`):
  - _First response_ = the first time an admin records contact with the
    customer after the request was received: the button **"Klant
    gecontacteerd"** on the request (see "Customer contacted" below), a
    `klant_gecontacteerd` entry in `logboek` with `wie` set. Decision of
    the owner (8 December 2026). A status change or a note does not
    count: neither means the customer heard anything. Calling or mailing
    without pressing the button is not visible, so the figure is a lower
    bound of how often the promise is kept; the page says so.
  - _Requests from before the button_ are not derived after the fact
    (there are no real requests yet): without recorded contact a request
    counts as not answered. The page shows the definition.
  - _24 hours on working days_ = 24 hours in which Saturday and Sunday (in
    Dutch time) do not count. Counted per calendar day in Europe/Amsterdam,
    so the clock change is correct (a request on Friday 20:00 is due
    Monday 20:00; one on Saturday is due Tuesday 00:00).
  - Shown: the share within 24 hours (of requests whose outcome is known),
    responded late, no response and past the deadline, and apart: no
    response yet but still within the deadline. Plus the median response
    time (working time) of requests with a response.
  - **Limitation: public holidays count as working days.** There is no
    reliable, simple source for Dutch holidays in the code yet; a fixed
    list would need yearly upkeep. Office hours (9:00 to 16:00) are not
    used either: the promise is 24 hours, not 24 office hours.
- **CSV export** (`/beheer/cijfers/export?van=…&tot=…`, a route handler):
  same access as the page (`actieBeheerder()`, the admin's JWT), otherwise
  a `303` to `/beheer?melding=geen-toegang`. `Cache-Control: private,
no-store`, `Content-Disposition: attachment`. One row per request (not a
  monthly summary: per row is what you want to filter and pivot in Excel,
  the monthly totals are on the page) with only the month, category,
  service, large job, status, response outcome and response time in working
  hours (rounded to whole hours). No request number, no exact date and
  time, no name, e-mail, phone, place or message (data minimisation). Rows
  are sorted by month, category and service (site order), then by the
  other columns, never in order of receipt. That is pseudonymisation, not
  anonymisation: someone who knows the requests can sometimes still link a
  row in a quiet month to a customer (a rare service, one request that
  month), so treat the file as confidential, like the dashboard; the page
  says so. Spam is left out. UTF-8 with a BOM (so Excel reads é and
  &), semicolons as separator and a decimal comma (Excel with Dutch
  settings opens it in columns with a double click; a comma-separated file
  ends up in one column there). Cells starting with `=`, `+`, `-`, `@`
  (also the full-width forms), also after leading whitespace (spaces, NBSP
  and other Unicode spaces, zero-width characters), or with tab or CR, get
  a leading apostrophe against formula injection, then the usual quoting.
- **Calculation**: pure TypeScript functions over the rows
  (`src/lib/beheer/cijfers.ts`), not an RPC. Within the 12-month retention
  it is at most a few hundred requests; the rules (working days, clock
  change, first response) are easier to read and test in TypeScript, and
  the page and the export share the same code.
- **Display**: from `md` up, tables with a caption and `th scope`; below
  `md`, every row is a card with a definition list (no horizontal scrolling,
  no minimum widths; at 640 px a six-column table is too cramped). The version that does not fit is `display: none`, so
  screen readers never get both. Bars in CSS with the number next to them
  (bars are hidden from screen readers), an empty state. All numbers in one
  Dutch notation (`Intl.NumberFormat` with `nl-NL`,
  `src/lib/beheer/cijfer-weergave.ts`): `1.234`, `42%`, `3 uur 25 min`.
- **Before go-live**: months before the first request or click show "geen
  gegevens" instead of 0 below the target; consecutive months like that
  are merged into one row ("januari t/m mei 2026"), in the tables and the
  cards.
- **Known categories and services only**: tables `categorieen` and
  `diensten` (migration `…_aanvragen_diensten.sql`) with foreign keys from
  `aanvragen` (`aanvragen_categorie_bekend`, and `aanvragen_dienst_bekend`
  on `(categorie, dienst)`; a request without a service skips the second)
  allow only the categories and services of `src/content/diensten.ts`, also
  through `importeer_aanvraag()`. Chosen over a check constraint with a
  list: the list lives in one place in the database and can be queried
  (`toegestane_diensten()`, server only), adding a service is one insert in
  a new migration, and a service still used by a request cannot be deleted
  (the foreign key refuses). `tests/db/diensten.test.ts` compares the
  tables after all migrations with `diensten.ts`, and the server warns at
  start-up (see "Schema version"). A request on disk with a service the
  database lacks is refused by the import.
- **Limitation: details at most 12 months back.** Requests are deleted
  after 12 months (retention period, phase 6). Per service, status,
  conversion, response time and the CSV export are therefore only for the
  months whose requests still exist. Older months show the monthly totals
  that were recorded (see "Monthly totals beyond 12 months" below).

### Customer contacted

On the request page (`/beheer/aanvragen/<id>`, section "Contact") an
admin records that the customer was contacted, with the channel:
telephone, e-mail, WhatsApp, or in person (on location or in the
workshop). Four channels, because those are the ways SignUp talks to a
customer; the list is fixed in `contactKanalen` (`src/lib/beheer/contact.ts`)
and in the migration (a test keeps them equal).

- **Database**: `markeer_klant_gecontacteerd(aanvraag_id, kanaal)`
  (migration `…_klant_gecontacteerd.sql`), security definer with
  `search_path ''`, executable only by `authenticated` and only for an
  active admin with MFA and a session of at most 12 hours
  (`is_beheerder()`); never with the secret key. It writes one `logboek`
  entry `klant_gecontacteerd` with only the channel in `details` (no
  customer data); `wie` and `tijd` come from the existing trigger. The
  request must exist. Recording again is allowed (every contact is
  logged); the first one after receipt counts for the response time.
- **Page**: "Eerste contact: <date and time>, via <channel>, door <name>"
  and every contact in the timeline. A Server Action (`actieBeheerder()`
  first, zod, the admin's JWT, Post/Redirect/Get with a message code),
  works without JavaScript.
- **No automatic marking, no pop-up after a click**: clicking "Mailen",
  "Bellen" or "WhatsApp" opens an app, which does not mean the customer was
  reached. A fixed hint under those buttons ("Gemaild, gebeld of geappt?
  Leg het contact hieronder vast") puts the form right there, without
  client JavaScript.

### Clicks on WhatsApp and phone

Counted by the site itself (decision of the owner, 8 December 2026),
**without cookies and without personal data**: table `klik_tellingen`
(migration `…_klik_tellingen.sql`) holds only a number per day (Dutch
time), kind (`whatsapp` or `telefoon`) and place on the site (a fixed list:
`kop`, `menu`, `snelle-acties`, `footer`, `contactpagina`, `dienstpagina`,
`offerte-blok`, `offertepagina`, `formulier`, `foutpagina`, `onbekend`; kept
equal to `klikPlekken` in `src/lib/klikken.ts` by a test). No IP address,
no user agent, no page address, nothing finer than the day, so no consent
is needed and no retention period applies. **The privacy statement must
mention this counter briefly** (what is counted, that it uses no cookies
and stores no personal data).

- **Counting** only through `tel_klik(soort, plek)` (security definer,
  `search_path ''`, atomic `insert … on conflict do update`, executable only
  by `service_role`). Nobody can write the table directly, not even the
  server; active admins with MFA read it (RLS, `is_beheerder()`).
- **WhatsApp**: every WhatsApp link on the public site points to
  `/contact/whatsapp?plek=…` (a route handler), which counts and answers
  `302` to the fixed `wa.me` link from `src/content/site.ts`. The
  destination never comes from the query (no open redirect); `plek` is
  read with zod and anything unknown becomes `onbekend`. Works without
  JavaScript. **Only real navigations on the site count** (the redirect
  always happens): a `GET` with `Sec-Fetch-Mode: navigate`,
  `Sec-Fetch-Dest: document` and `Sec-Fetch-Site: same-origin`. So an
  `<img>`, a `fetch` (no-cors), an iframe, a link on another site or in a
  mail, a typed address or bookmark (`none`) and `HEAD` (answered with the
  same redirect, never counted) do not count: the KPI is about clicks on
  the site. Old browsers without Fetch Metadata count only with a
  `Referer` from the site itself (the request's origin or `APP_URL`); the
  site uses the default Referrer-Policy, so a click on the site always has
  one, and without it the origin of the click is unknown (rather one click
  too few than one too many). The link is a plain `<a rel="nofollow">`, never `next/link`
  (`MerkLink` checks `isTellerLink`): the router would otherwise prefetch
  it or first try it as an RSC request. The confirmation mail still links
  to `wa.me` directly.
- **Phone**: `tel:` links keep their `href` and get `data-klik-plek`. A
  small client component (`KlikTeller`, one click listener for the page)
  sends `navigator.sendBeacon("/contact/telefoon", "plek=…")`. Without
  JavaScript a phone click is **not counted** (the call itself works).
  The POST route only counts requests from the site itself
  (`Sec-Fetch-Site: same-origin`, or without Fetch Metadata an `Origin` or
  `Referer` of the site), reads at most 200 bytes and always answers `204`.
- **Abuse**: not counted for bots and link previews (a simple user-agent
  check on word boundaries, so a Cubot phone counts; a bot posing as a
  browser is counted, a known limitation), for
  prefetches and router requests (`Next-Router-Prefetch`, `RSC`,
  `Sec-Purpose`), and after 20 counted clicks per IP address (or IPv6 /64)
  per hour. The IP comes only from `IP_HEADER` and stays in the memory of
  the process (like the form's limits); it is never stored. When
  `IP_HEADER` is set but missing (or invalid) in a request, the click is
  **not counted** (no shared key with which one script could use up the
  limit for everyone) and the log gets one warning per hour per process,
  without any IP address: the reverse proxy is then misconfigured. Only
  without `IP_HEADER` (development) do all visitors share one limit. `robots.txt` disallows both
  routes. The counting happens after the response (`after()`), so the
  visitor never waits for Supabase. Without Supabase settings nothing is
  counted and the redirect still works.
- **On `/beheer/cijfers`**: clicks per month and kind, and per place.

### Monthly totals beyond 12 months

Decision of the owner (8 December 2026): keep monthly totals longer than
the requests, **without personal data**. Table `maandcijfers` (migration
`…_maandcijfers.sql`): one row per month (`maand`, the 1st) with
`aanvragen`, `grote_klussen`, `spam`, `gewonnen`, `verloren`, `open`,
`reactie_op_tijd`, `reactie_beoordeeld`, `per_categorie` (jsonb:
category → count) and `klikken` (jsonb: kind → place → count). The jsonb
columns make it easy to add something later. No request numbers, so no
retention period. Only `service_role` writes (insert and update, no
delete); active admins with MFA read it (RLS).

- **Same calculation as the page**: `legMaandcijfersVast()`
  (`src/lib/beheer/maandcijfers.ts`) fetches the rows with
  `haalCijferGegevens()` and computes with `berekenCijfers()` and the
  click rows, exactly like `/beheer/cijfers`, then upserts on `maand`. One
  TypeScript implementation (no SQL copy that could drift apart); a test
  against the local Supabase checks that a stored month equals the live
  calculation.
- **Which months**: the closed months whose requests all still exist (the
  last 11 closed months), but only from the month of the first request,
  click or recorded month with requests (`haalStartMaand()`): no rows of
  zeros from before go-live, which would read as "below target". They are
  re-recorded every day, so later status changes and responses are
  included. A month whose clean-up has started (older than that) is never
  overwritten: it keeps its last values.
- **When**: at server start and every 24 hours (`startMaandcijfers` in
  `src/instrumentation-node.ts`, with `SUPABASE_URL` and
  `SUPABASE_SECRET_KEY`; no `DATA_DIR` needed), and by hand with
  `npm run supabase:sync` (after the sync of requests).
- **On `/beheer/cijfers`**: the period can go back to the first month
  with data. Months before the retention period come from `maandcijfers`
  (marked "vastgelegd"; "niet bewaard" when none was recorded), newer
  months live from the requests, and months before the first request or
  click show "geen gegevens". Clicks always come live from
  `klik_tellingen` (that table has no retention period and stays); the
  `klikken` column in `maandcijfers` is only a backup. Per service, status,
  response time and the CSV cover only the live months.
- **Requirement for phase 6 (clean-up)**: a month must be recorded in
  `maandcijfers` **before** the first request of that month is deleted,
  enforced in the database (see "Notes for later phases").

### Appointment requests

Appointment requests (a KPI in `docs/brief.md`) are **not** part of this
phase. They will be a separate step: a form following
`docs/processen.md` (preferred day, part of the day, on location or in the
workshop, address). The KPI follows once that form exists.

Tests: `npm test` (`tests/beheer-cijfers.test.ts`: months around month and
year boundaries and the clock change, working-day deadlines, median,
conversion at 0, the period schema, only recorded contact counts as a
response; `tests/beheer-csv.test.ts`: quoting, formula injection (also
after whitespace), BOM, sorting, whole hours;
`tests/beheer-cijfer-weergave.test.ts`: the Dutch number notation;
`tests/aanvragen-diensten.test.ts`: the database check equals
`diensten.ts`; `tests/beheer-klant-contact.test.ts` and
`tests/beheer-aanvraag-acties.test.ts`: channels, first contact, the
action refuses before any query without an admin; `tests/beheer-cijfers-toegang.test.ts`: page and
export without a session, with `aal1`, without or with an inactive admin
row, with an expired session: no query on requests or the log and never
the secret key), `npm run test:supabase` (`tests/supabase/cijfers.test.ts`:
figures from real rows and log entries with the session client; `aal1`
gets nothing, anon is refused) and `npm run test:e2e`
(`e2e/cijfers.spec.ts`: log in, figures, choose a period, download the CSV
and check it holds no personal data; "Klant gecontacteerd" on a request
shows the first contact and counts as within 24 hours). `npm run test:db`
(`tests/db/diensten.test.ts`, `tests/db/klant-contact.test.ts`: the
service check, also through the import; who may record contact).

For the clicks and the monthly totals: `npm test` (`tests/klikken.test.ts`:
fixed destination, places, bots, prefetches, only real navigations (img,
no-cors, cross-site and `HEAD` do not count), a missing IP header, the IP
limit, both routes;
`tests/beheer-maandcijfers.test.ts`: which months (from the first request
or click), the row both ways, combining stored and live months and live
clicks, "geen gegevens" before go-live, recording with a fake client),
`npm run test:db` (`tests/db/klikken.test.ts`, `tests/db/maandcijfers.test.ts`:
who may count, write and read), `npm run test:supabase`
(`tests/supabase/klikken.test.ts`, `tests/supabase/maandcijfers.test.ts`)
and `npm run test:e2e` (a WhatsApp click redirects to `wa.me` and counts,
a phone click counts with JavaScript, an old month comes from
`maandcijfers`, a month before that shows "geen gegevens"). The end-to-end
tests never use a code from the code app twice: per secret they remember
the last time step and take the next one (valid within GoTrue's skew of
one step), and only wait when that one is used too.

### Open points (phase 5)

- **Appointment requests** are a KPI but not measured yet (see above).
- **Privacy statement**: mention the click counter (no cookies, no
  personal data) and the monthly totals (done in phase 6).
- **Phone clicks without JavaScript** are not counted; bots that pose as a
  browser are.
- **Public holidays** do not count as days off in the response time (see
  above).
- **Response time needs the button**: contact without "Klant
  gecontacteerd" does not count (see above).

## Admin area: clean-up, GDPR and privacy (phase 6)

Migration `…_opruimen_avg.sql` (schema version `20261214090000`), code in
`src/lib/beheer/opruimen.ts`, `src/lib/beheer/opruim-taak.ts` and the GDPR
action in `src/app/beheer/aanvragen/acties.ts`.

### Automatic clean-up after the retention period

Once a day (5 minutes after the server starts, then every 24 hours, in the
background; `startOpruimen` in `src/instrumentation-node.ts`) and at the end
of `npm run supabase:sync`, in this order:

1. **Supabase, per whole month** (Dutch calendar).
   `op_te_ruimen_maanden()` lists the months with requests that are
   _completely_ past the retention period: the retention date of a request
   at the last moment of the month (same rule as `bewaren_tot` and
   `bewaarGrens()`) has passed. A month whose totals are not final yet is
   recorded first with `legMaandcijfersVast(client, nu, maanden)` (the same
   TypeScript calculation as the page). Then `ruim_maand_op(maand)`
   (server only) deletes the month.
   - **Guarantee in the database:** `ruim_maand_op` refuses a month that is
     not completely expired, and a month without a `maandcijfers` row whose
     `vastgelegd` lies at or after the end of the month. Chosen to refuse
     rather than record in SQL: the calculation (working days, first
     response) has one source, in TypeScript.
     The server records a missing month just before; if that fails, the
     month simply stays until the next day.
   - It locks the `maandcijfers` row and deletes every request through the
     one delete route (see below; log entry `aanvraag_opgeruimd`, no
     personal data). `maand_verlopen(maand, op)` takes the moment as a
     parameter, so the month boundary, the clock change and 29 February are
     tested in `test:db`.
   - Consequence: in Supabase a request lives at most about one month
     longer than 12 months (the month must be complete). The privacy
     statement says so.
2. **Files in the bucket** without a request: `op_te_ruimen_bestanden()`
   returns the paths in folders that have no request row and either have a
   tombstone (deleted: right away) or whose newest object is older than
   `bijlagen_marge()` (two days: a write that failed halfway; an upload
   plus import takes seconds and the sync retries every 10 minutes). The
   server deletes them through the Storage API in batches of 100 (deleting
   rows never deletes files). It stops when the same paths come back.
3. `ruim_hulptabellen_op()`: tombstones older than
   `tombstone_bewaartermijn()` (13 months) and `mislukte_codes` older than
   24 hours (they only count for one hour; `registreer_mislukte_code` only
   cleaned the user's own rows). Then `ruim_logboek_op()` (24 months).
   - **Why 13 months for tombstones:** a tombstone is only needed while the
     request can still be on disk and the sync could put it back. A request
     is always received before it is deleted, so its retention date is at
     most 12 months after the deletion; after that `importeer_aanvraag`
     refuses it as expired and the disk removes it. One month of margin for
     the daily clean-up and clock differences. A tombstone holds no personal
     data, so the margin costs nothing.
4. **Disk (`DATA_DIR`):** requests past their retention date (per request,
   as before; until now this only ran when a new request came in), and the
   copy of requests that have a tombstone in Supabase (for example a GDPR
   deletion whose disk step failed).

The disk and Supabase stay consistent: the disk removes a request on the day
its retention date passes, Supabase at the end of its month. The sync never
puts anything back (it skips expired requests on disk, and the import
refuses expired and tombstoned ids).

**One at a time:** one run per process, and with `DATA_DIR` under the same
lock file as the sync (`.supabase-sync.lock`), so the file sweep never
races with a sync that is uploading files of a request (also from another
process or `npm run supabase:sync`). When the lock is taken, one retry
follows after 10 minutes.

**Health:** each run writes `DATA_DIR/opruimen.json` (counts, months and
short error texts; no personal data). `/api/health/aanvragen` answers `503`
when no run succeeded for 48 hours (one failed day is no alarm), or none at
all 2 hours after start-up. The reason is in the server log
(`Gezondheid: Opruimen: …`), never in the response.

### One delete route, and exact monthly totals

Every deletion (`verwijder_aanvraag` for scripts and tests,
`ruim_maand_op` for the clean-up, `verwijder_aanvraag_avg` by an owner)
goes through `verwijder_aanvraag_via(aanvraag, actie, bijdrage)`: security
definer, executable by nobody directly (not even `service_role`). Under the
per-id lock and with the row locked (`select … for update`) it, in one
transaction:

1. stores the **anonymous contribution** (`bijdrage`) of the request in
   `verwijderde_bijdragen`: month, category, service, status, spam, large
   job, the response outcome and the response time in whole minutes of
   working time. No request number, no timestamp, no personal data, a
   random `uuid` as key. Only `service_role` can read it; nobody can write
   it directly;
2. marks the month in `maandcijfers` as `bevroren` (a flag: "requests were
   deleted in this month"; the server cannot set or clear it). A month that
   is recorded for the first time while contributions for it already exist
   is marked by an insert trigger;
3. writes the tombstone, deletes the request (attachments rows and notes by
   cascade) and writes the log entry.

**One source for the rules:** the site computes the contribution in
TypeScript (`berekenBijdrage()` in `src/lib/beheer/cijfers.ts`, the same
first-response and working-day rules as the page) and passes it. The
database only checks its form (known statuses and outcomes, minutes a
non-negative integer exactly when there was a response) and that it matches
the locked row (month, category, service, status, spam, large job);
otherwise it refuses (`check_violation`; the GDPR action then says the
request just changed). The contribution also carries `eerste_reactie`, the
first recorded contact the site saw (or null): only for this check, not
stored. Under the per-id lock the database compares it with the log;
`markeer_klant_gecontacteerd` takes the same lock, so a contact recorded
between reading and deleting is always detected. When is it required?

- `verwijder_aanvraag_avg`: always.
- `verwijder_aanvraag` (scripts, tests): required unless the request is
  in the running month (`maand_einde > now()`), which has never been
  recorded. The site itself never calls it.
- `ruim_maand_op`: not needed. The month is final, outside the window that
  is recorded daily, and from then on locked: a trigger refuses any change
  of the counts of a month that is expired, final and `bevroren` (it would
  go down, its requests are gone). A correction of such a month is only
  possible for a superuser who disables the trigger
  `maandcijfers_opgeruimd`.

**One snapshot:** `legMaandcijfersVast()` reads requests, responses,
contributions and clicks with one RPC, `cijfer_gegevens(van, tot, acties)`
(one SQL statement, so one snapshot), and adds the contributions to the
remaining requests (`berekenCijfers({ …, bijdragen })`, the same code as
the page). A GDPR deletion running at the same time therefore counts
exactly once, as a row or as a contribution (tested with two connections).
So a recorded month does not go down because of a deletion, and later
status changes of the remaining requests still count.

**Data minimisation:** `ruim_hulptabellen_op()` deletes contributions as
soon as their month is expired and final (nobody recalculates it after
that).

**On `/beheer/cijfers`:** a closed month that is `bevroren` is shown from
`maandcijfers` (marked "vastgelegd"), also within the retention period: the
live calculation no longer sees the deleted request, the recorded row
counts its contribution. Chosen over an aggregate of the contributions for
admins: one source for the monthly totals and no extra access to that
table. Drawback: such a month can lag one day behind status changes (it is
recorded daily). Other months stay live. Per service, status, response
time and the CSV cover only the requests that still exist.

### Deleting on request (GDPR)

On the request page an **owner** sees "Verwijderen op verzoek van de klant"
with a link to the confirmation step (`?verwijderen=bevestigen`, works
without JavaScript), which explains what is deleted and has a required
checkbox. `medewerkers` do not see it. The Server Action
`verwijderAanvraagOpVerzoek`:

1. `actieBeheerder()`; not an owner: a message, before any Supabase call;
2. zod: request id and `bevestig=ja`, otherwise back to the confirmation;
3. reads the attachment paths, then `verwijder_aanvraag_avg(aanvraag)` with
   the owner's JWT: the database checks `is_eigenaar()` (active owner, aal2,
   session at most 12 hours) and refuses anyone else; then the one delete
   route above, with log entry `aanvraag_verwijderd_avg` (`wie` = the owner,
   no personal data);
4. deletes the files in the bucket with the same JWT: the storage policy
   "eigenaar verwijdert bijlagen van verwijderde aanvragen" allows that only
   to an owner, and only for a request with a tombstone and no row;
5. deletes the copy on disk (`verwijderSchijfkopie()`: only folders named
   exactly `JJJJ-MM-DD-<id>` (or `.tmp-…`) in `aanvragen/` and `verdacht/`;
   an invalid id throws, no path is built from it);
6. back to the list with a message. If step 4 or 5 failed, or Storage
   removed fewer files than asked (it returns the removed ones), the message
   says so and the nightly clean-up removes the rest.

The secret key is never used. The internal mail in the mailbox is not
touched; the confirmation text reminds the owner to delete it.

**Finding all requests of one e-mail address** (for an access or deletion
request): the existing search on `/beheer/aanvragen` searches the e-mail
address (column `zoektekst`). Type the full address in the search field and
set the spam filter to "Alles, ook verdacht als spam" (spam is
hidden by default). Within the
retention period that lists every request of that address. Requests older
than that no longer exist. Also check the mailbox.

### Privacy statement

`/privacy`, text in `src/content/privacy.ts` (not in the page) with a date
"Laatst bijgewerkt". Only what the code and `docs/` establish: SignUp with
KvK number (`site.kvk`, supplied by the owner on 9 December 2026), the form
fields and attachments, purpose and legal basis, processors (the hosting
party with servers in the EU, Resend, MXroute, Supabase in Frankfurt;
Sanity receives no form data), retention periods, the click counter without
cookies, no tracking cookies, the rights and the Dutch DPA. Change the
date when you change the text. The 12 months are stated for the website and
the admin area; the statement also says honestly that the request arrives
by e-mail in SignUp's mailbox and that the server is backed up, outside the
automatic deletion. Their retention periods are not known yet: fill in
`mailEnBackupTermijn` in `src/content/privacy.ts` once they are.

### Backups and recovery

- **Supabase:** what the plan offers for backups (daily backups, point in
  time recovery, how long they are kept) depends on the plan and has not
  been checked yet: **open point**, check it in the Supabase dashboard
  (Database > Backups) once the project exists. Note that a restored backup
  can bring back requests that were deleted on request: after a restore,
  delete them again (their ids are in `logboek`, action
  `aanvraag_verwijderd_avg`).
- **`DATA_DIR` on the server:** the primary store. Back it up with the
  server's backup (daily, encrypted, kept no longer than needed, for
  example 30 days, so deleted requests do not live on for long). The lock
  file, `supabase-sync.json` and `opruimen.json` need no backup.
- **Restoring one request:** copy its folder `aanvragen/<datum>-<id>/` from
  the backup back into `DATA_DIR/aanvragen/`, then run
  `npm run supabase:sync`: it puts it back in Supabase with its files,
  unless it was deleted (tombstone) or is past its retention period, which
  is intended.
- **Files in the bucket:** always also on disk (`bijlage-1.pdf` etc. in the
  request's folder), so the sync can put them back. Restoring Supabase
  without its files is therefore not a problem.

### In case of a data breach

General steps, not legal advice:

1. **Contain:** change the leaked keys (`SUPABASE_SECRET_KEY` in the
   Supabase dashboard, `RESEND_API_KEY`, `SANITY_WEBHOOK_SECRET`), log out
   all admins (Supabase Auth), deactivate an account that is involved.
2. **Establish** what happened, since when, which data and how many people:
   the server log, `logboek` (who did what) and the Supabase logs.
3. **Record** the breach internally (what, when, consequences, measures),
   also when it need not be reported.
4. **Report to the Autoriteit Persoonsgegevens within 72 hours** after
   discovery, unless the breach is unlikely to pose a risk to the people
   involved (see autoriteitpersoonsgegevens.nl, "datalek melden").
5. **Inform the people involved** if the risk to them is high.
6. **Inform processors** (Supabase, Resend, the hosting party) when the
   breach is with them, or ask them for information.

### Security and maintenance

- `npm audit --omit=dev`: 0 vulnerabilities. `npm audit` (with dev):
  `cross-spawn` and `minimatch` (only ESLint tooling) fixed with
  `npm audit fix` (lock file only).
- `/beheer` and everything below: `Cache-Control: private, no-store` (proxy)
  and `X-Robots-Tag: noindex, nofollow` (next.config.ts). `/api/*` now also
  gets `X-Robots-Tag: noindex, nofollow` and `Cache-Control: no-store`
  (next.config.ts, plus in the health and revalidate responses).

Tests: `npm test` (`tests/beheer-opruimen.test.ts`: order, recording
first, errors, batches, the disk, the status, the lock and the timer;
`tests/beheer-avg.test.ts`: the action refuses without owner before
Supabase, needs the checkbox, never uses the secret key, deletes disk copy
and files, fewer removed files means "partly", path safety;
`tests/beheer-cijfers.test.ts`: contributions count like requests,
`berekenBijdrage` in minutes; `tests/beheer-maandcijfers.test.ts`: one RPC,
a frozen closed month from `maandcijfers` on the page; `tests/privacy.test.ts`; health), `npm run test:db`
(`tests/db/opruimen.test.ts`: refuses without final totals, only whole
expired months, month boundaries (clock change, 29 February), tombstones
and log, contributions checked against the row (every refusal), required
or not per route, cleaned up when expired and final, `cijfer_gegevens`,
a cleaned-up month is locked, rights (also: the server cannot
call the delete route directly), the GDPR function only for an owner with
aal2, the storage policy, tombstones and codes;
`tests/db/gelijktijdig-verwijderen.test.ts`: a GDPR deletion waits for a
running import; `cijfer_gegevens` counts a request deleted at the same time
exactly once), `npm run test:supabase` (`tests/supabase/opruimen-avg.test.ts`:
a real clean-up with files and old orphan uploads, GDPR deletion with an
owner's session, an owner cannot remove files of an existing request
through the Storage API, totals do not go down, the sync puts nothing
back; `tests/supabase/maandcijfers.test.ts`: a recorded month equals the
live calculation plus the contributions) and
`npm run test:e2e` (`e2e/avg.spec.ts`).

### Open points (phase 6)

- **Name of the hosting party** (servers in the EU): the statement says
  "onze hostingpartij (servers in de EU)" until it is known.
- **Supabase backups** of the chosen plan (see above), and the data
  processing agreements with Supabase, Resend, MXroute and the hosting
  party.
- **Where Resend and MXroute process data** (inside or outside the EU) is
  not in the docs; the statement does not mention it. Check and add.
- **Retention of e-mails in the mailbox** (MXroute), of Resend's logs and
  of the backups is not defined; the automatic clean-up does not cover
  them. Ask the owner and fill in `mailEnBackupTermijn` in
  `src/content/privacy.ts`.
- **Access logs of the reverse proxy** (IP addresses) are not part of the
  code; check what the hosting keeps and for how long, and add it to the
  statement if relevant.
- Whether a contact person or data protection officer must be named: not
  in the docs, left out.

## Admin area: help page (phase 7)

`/beheer/hulp` is a short manual in Dutch for the admins (log-in and code
app, a new phone, the list and filters, status, notes, "Klant
gecontacteerd", attachments, spam, a failed mail, figures and CSV, and for
owners: inviting admins and deleting on request; plus what to do when the
monitor reports a problem). Linked in the admin navigation (Start,
Aanvragen, Cijfers, Hulp).

- **Access** like every admin page: `paginaToegang()`, the proxy
  (`Cache-Control: private, no-store`, `X-Robots-Tag: noindex`). It reads
  no data. Owner-only topics are shown to everyone, marked "Alleen voor
  een eigenaar".
- **Text** in `src/content/beheer-hulp.ts`, so it can be changed without
  touching the page. Statuses, channels, spam choices and the monthly
  target come from the code itself.
- Tests: `tests/beheer-hulp.test.ts` (access without session, with `aal1`,
  expired, without or with an inactive admin row; every topic present;
  every button and field the text names exists in the admin code) and
  `e2e/handleiding.spec.ts`.

## Admin area: login (phase 3)

`/beheer` is only for invited admins, with e-mail + password **and** a code
from an authenticator app (TOTP). Without `SUPABASE_URL` and
`SUPABASE_PUBLISHABLE_KEY` every page under `/beheer` shows "Beheer is niet
ingesteld" (no crash; the build needs no Supabase). Inviting admins also
needs `SUPABASE_SECRET_KEY`.

**Pages:** `/beheer/inloggen`, `/beheer/mfa` (link a code app the first time,
with a small QR code (SVG) that the server makes from the key
(`src/lib/beheer/qr.ts`) and the key to type over; afterwards enter the
code), `/beheer/wachtwoord` (set after an invitation,
change or recover), `/beheer/wachtwoord-vergeten`, `/beheer/bevestigen`
(target of the links in the auth e-mails), `/beheer` (start: who is logged
in, role, log out, also on all devices) and `/beheer/beheerders` (owners
only: list, invite, change role, (de)activate; an owner who demotes or
deactivates themselves must tick a confirmation first). All forms are Server
Actions that redirect afterwards with a fixed message code
(Post/Redirect/Get, `src/lib/beheer/meldingen.ts`), so they work without
JavaScript; with Cache Components the result of `useActionState` does not
reach the HTML without JavaScript. After an error the page title starts with
"Fout:" and the field gets `aria-invalid` and `aria-describedby`. All input
is checked with zod on the server (`src/lib/beheer/schemas.ts`).

**How it is secured**

- **Server-side only** (`@supabase/ssr`, `src/lib/beheer/supabase.ts`): no
  Supabase client and no token in the browser, so the CSP stays as it was (no
  Supabase domain in `connect-src`). The session lives in cookies
  `beheer-sessie*`: `httpOnly`, `secure` in production, `sameSite=lax`,
  `path=/beheer` (the public site never receives them). The browser drops
  the cookies after 12 hours without a visit (each visit renews them).
- **Sessions end after 12 hours on the server as well:** counted from the
  log-in (the first timestamp in the `amr` claim), whatever the cookie says.
  An older session is signed out at Supabase too (`sessieUitClaims` in
  `src/lib/beheer/toegang.ts`). The database enforces the same: since
  migration `20261207090000_beheer_inloggen.sql`, `is_beheerder()` and
  `is_eigenaar()` also require that the earliest `amr` timestamp in the JWT
  is at most `sessie_maximale_duur()` (12 hours, checked by `test:db` against
  the site's constant) old, so an old token gets nothing directly from the
  database either. In Supabase Cloud (Pro plan) also set
  Authentication > Sessions: "Time-box user sessions" to 12 hours and an
  "Inactivity timeout" of for example 8 hours, so refresh tokens stop working
  too.
- **Validated sessions:** `getUser()` (asks Supabase Auth, so a session that
  was signed out elsewhere is rejected) plus `getClaims()` (signature, and the
  `aal` level). Never `getSession()` alone.
- **Two gates.** `src/proxy.ts` refreshes the session and redirects: no
  session → `/beheer/inloggen`, only a password (`aal1`) or no code app yet →
  `/beheer/mfa`, `aal2` → through. Then every page and Server Action checks
  again (`src/lib/beheer/sessie.ts`) and reads the admin's own row in
  `beheerders` with the user's JWT; no (active) admin → a refusal page with
  only a log-out button. An `aal1` session never queries `beheerders`. The
  rules are pure functions in `src/lib/beheer/toegang.ts`.
- **Password changes need the code** when a code app is linked (Supabase
  refuses it with `aal1` too), so a recovery link alone is not enough.
- **The first code app only after a mail link:** an account without a code
  app may link one only in a session that started with a link from an
  invitation or recovery mail (`amr` method `otp`), not with just a
  password. So a leaked password alone is not enough to attach an attacker's
  code app; such an admin is sent to "Wachtwoord vergeten".
- **As the admin, not as the server:** rows in `beheerders` and changes to
  them go with the owner's JWT (RLS applies, `logboek.wie` is filled). Only
  the account in Supabase Auth uses the secret key, after the action has
  checked that the caller is an active owner. An invitation goes in this
  order (`nodigBeheerderUit` in `src/lib/beheer/beheerders.ts`): create the
  (unconfirmed) account, or find the existing one that has not accepted yet
  (database function `zoek_account()`, server only: it creates nothing and
  does not invalidate an earlier invitation link);
  add the row with the owner's JWT (an existing row means a repeated or
  simultaneous invitation); only then send the mail. Only an account this
  request created itself is deleted again if the row fails, so a second
  simultaneous invitation can never remove the first one's account and row.
- **No user enumeration:** the same message for an unknown address and a
  wrong password; "Wachtwoord vergeten" always shows the same text and sends
  the mail after the response (`after()`), so timing does not tell either.
- **Rate limits** on top of Supabase's (`src/lib/beheer/limieten.ts`, in
  memory). Supabase sees only the server's IP for all visitors, so its own
  per-IP limits act as one limit for everybody together. Therefore:
  - a **site-wide** limit below Supabase's, counting every attempt that goes
    to Supabase: log-in 100 and codes 100 per 5 minutes, recovery mails 30
    per hour. Supabase itself then never refuses (and never locks everybody
    out at once);
  - per visitor, tight: per IP (IPv6 per /64) 5 failed attempts per 5
    minutes (recovery: 3 per hour), at least ten times below the site-wide
    limit in the same window, so one IP cannot fill the site-wide limit;
    per **IP + e-mail address** (or user), so whoever knows an admin's
    address cannot lock that admin out (the admin logs in from another IP);
    and a generous limit per address alone (50 failures per hour) against
    many IPs at once;
  - for log-in and codes only **failed** attempts count, and an attempt that
    is already refused counts nowhere (a blocked IP cannot push up the limit
    of an address). Recovery mails count always (each costs a mail): 3 per
    hour per IP and per IP + address, 10 per address;
  - checking and counting is one synchronous step before the first `await`
    (`reserveer`); a successful attempt is subtracted again afterwards. So
    many simultaneous requests cannot slip past the limit together (tested
    with `Promise.all` and a slow Supabase).
- **Guessing codes:** per user at most 10 failed codes per hour, counted in
  memory and **durably in the database** (`registreer_mislukte_code()`,
  table `mislukte_codes`, only through security-definer functions for the
  logged-in user; a restart of the site does not reset it, and clearing it
  needs `aal2`). From 5 failed codes within an hour the admin is signed out
  on all devices; at the fifth they get a mail (via Resend, like the quote
  mails: `src/lib/beheer/waarschuwing.ts`) that someone may know their
  password. That mail needs `RESEND_API_KEY` and `MAIL_FROM` (required at
  go-live; without them it is only logged). The counter fails closed: if
  the database cannot read or record it, the code is refused ("te vaak")
  and the reason is logged. Above 50 rows in the hour nothing more is
  recorded, so the table cannot grow without limit. At start-up the server
  checks once (in the background) that the database schema is recent
  enough (see "Schema version" under "Apply the migration") and logs a
  `LET OP:` line if not; chosen over `/api/health` because a missing
  migration does not change while the server runs, and the admin area
  itself already shows it by refusing codes.
- **Mail links** go to `/beheer/bevestigen`, a page with a button. Only that
  POST (to the route handler `/beheer/bevestigen/controle`, Origin checked)
  uses the one-time token with `verifyOtp`, so a mail scanner that opens the
  link does not burn it. Against login CSRF the page shows the address the
  link is for (from the mail) and warns when someone else is logged in in
  this browser; after `verifyOtp` the route handler checks that the session
  belongs to that address. Redirect targets are fixed or pass
  `veiligVolgende()` (only `/beheer/...` paths): no open redirects.
- **Never cached or indexed:** every page reads the session and calls
  `connection()`, so it renders per request. The layout has no Suspense
  boundary but `export const instant = false` (a "blocking route"): the
  whole page is in the first HTML response (needed without JavaScript, and
  redirects are real HTTP redirects). The proxy sets
  `Cache-Control: private, no-store`; `noindex` metadata, the header
  `X-Robots-Tag: noindex, nofollow` and `Disallow: /beheer` in robots.txt.
- CSRF: Server Actions are POST-only and Next.js compares Origin and Host;
  the route handler does the same itself (`isZelfdeHerkomst`).

### Supabase Cloud settings (Auth)

`supabase/config.toml` holds the same choices for the local stack; in the
cloud set them in the dashboard of the project:

1. **Authentication > Sign In / Providers:** turn off "Allow new users to
   sign up"; keep the Email provider on (log-in with password) and "Confirm
   email" on.
2. **Authentication > Multi-Factor:** TOTP (app authenticator) enabled for
   enrolment and verification. Phone MFA off.
3. **Authentication > URL Configuration:** Site URL
   `https://www.sign-up.nl`; Redirect URLs: only
   `https://www.sign-up.nl/beheer/bevestigen`.
4. **Authentication > Sign In / Providers > Email (password requirements):**
   minimum length 12, "Letters and digits" (the same as
   `wachtwoordSchema`). Turn on leaked password protection if the plan has
   it.
5. **Authentication > Emails > Templates:** use the Dutch templates from
   `supabase/templates/` for **Invite user** (`uitnodiging.html`, subject "Je
   uitnodiging voor het beheer van SignUp Reclame") and **Reset password**
   (`wachtwoord-herstellen.html`, subject "Nieuw wachtwoord voor het beheer
   van SignUp Reclame"). The links must stay
   `{{ .SiteURL }}/beheer/bevestigen?token_hash={{ .TokenHash }}&type=...&email={{ .Email | urlquery }}` (urlquery: a `+` in an address must become `%2B`).
   A link works once and for one hour (email OTP expiry 3600 s).
6. **Authentication > Rate Limits:** these limits count per IP, and all
   requests come from the server's IP, so they act as limits for everybody
   together. Raise them to at least: sign-ins and sign-ups 150 per 5
   minutes, token verifications 150 per 5 minutes, token refreshes 150 per 5
   minutes, e-mails sent 50 per hour (needs custom SMTP). The site's own
   site-wide limits (`src/lib/beheer/limieten.ts`, `supabaseMinimaleLimieten`;
   a test keeps the code, the README and these values together) stay well
   below them; raise both together if needed.
7. **Authentication > Sessions** (Pro plan): time-box user sessions 12 hours,
   inactivity timeout for example 8 hours (see above).
8. **Authentication > Emails > SMTP Settings:** custom SMTP via Resend
   (host `smtp.resend.com`, port 465, user `resend`, the password is a Resend
   API key), with a sender on the verified domain `sign-up.nl` (the address
   to be decided; the same domain verification as for `MAIL_FROM`). Without
   custom SMTP, Supabase only sends a few test mails per hour.
9. Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` (and
   `SUPABASE_SECRET_KEY` for inviting) on the server, then create the first
   owner (see "First owner").

A lost phone: there is no recovery code. An owner (or the developer) removes
the factor in the Supabase dashboard (Authentication > Users > the user >
MFA factors); at the next log-in the admin links a new code app.

### Test the login

- `npm test`: schemas, redirect safety, the gate logic, the 12-hour limit
  and the mail-link rule, roles, rate limits, cookies, the Origin check, the
  invitation order (with a fake `Uitnodiger`: clean-up path and two
  simultaneous invitations), and the Server Actions themselves called
  directly as a `medewerker`, with only a password or with someone else's
  factor: they refuse before any Supabase call and without the secret key
  (`tests/beheer-*.test.ts`).
- `npm run test:supabase` also runs `tests/supabase/inloggen.test.ts`
  against the local stack: password → `aal1` (the database shows nothing,
  not even the own `beheerders` row), TOTP (with the `otpauth` library) →
  `aal2` → access through RLS, refused codes, password change needs `aal2`,
  "log out on all devices" ends other sessions, inviting (mail in Mailpit,
  the link from the Dutch template, row and `logboek.wie` = the owner),
  two simultaneous invitations of the same address, an address that is
  already in use, changing role and active, and an inactive admin or a
  `medewerker` who gets nothing.
- `npm run test:e2e`: Playwright in Chromium against `next start` (build
  first) and the local stack, same safety rules (`e2e/doel.ts`): no session →
  log-in; owner log-in → code → start → admins → log out; a `medewerker`
  cannot open `/beheer/beheerders`; no admin → refusal page; the same message
  for unknown address and wrong password; with only a password first a mail
  link, then linking a code app with the QR code (error in the title and at
  the field); log-in and linking without JavaScript; an invitation from the
  form to the first log-in (mail from Mailpit, warning in a browser where
  someone else is logged in, link works once); "Wachtwoord vergeten" with
  the code; a cross-site POST to the mail-link route handler gets 403.

Both runs create their own accounts and remove them afterwards, the last
active owner included: that is done directly in the local database with the
trigger `beheerders_laatste_eigenaar` disabled only inside that transaction
(`tests/supabase/opruimen.ts`), so `test:db` (which assumes one owner) keeps
passing afterwards.

```bash
supabase start -x realtime,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor
npm run build
TEST_SUPABASE_LOKAAL=1 npm run test:supabase
TEST_SUPABASE_LOKAAL=1 npm run test:e2e
supabase stop --no-backup
```

Mailpit must run (it is no longer in the `-x` list). A freshly started local
Auth loads the templates from `supabase/templates/` in the background, so its
first mails can still use Supabase's default template; both test runs first
send trial invitations until the own template is used
(`tests/supabase/mailpit.ts`). Playwright needs
Chromium (`npx playwright install chromium`).
