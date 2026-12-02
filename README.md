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
