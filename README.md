# statico

Upload a zip of a static site, get a live URL. That's the whole app.

statico is a small self-hosted service: drop a `.zip` (built by Vite, Hugo, Jekyll,
or just a folder of HTML/CSS/JS) into the web UI, and it's extracted and served
immediately at a URL like `https://your-host/s/<slug>/`. No build step, no CDN
account, no git push — just a file upload.

## Features

- **One-file publishing** — drag and drop a `.zip`, get a link back.
- **Custom or random slugs** — pick your own path (`/s/my-site/`) or let statico
  generate one.
- **Update in place** — re-upload with "replace" checked to overwrite an
  existing site.
- **Sandboxed hosting** — uploaded pages are served with a CSP `sandbox`
  directive by default, so their JavaScript can't reach the admin API or the
  admin's `localStorage`.
- **Username/password auth** — a single admin login protects publishing and
  deleting. The password is never stored in plaintext — only its bcrypt hash
  lives in `.env` — and the browser holds a short-lived session token instead
  of the real credentials.
- **SPA-friendly** — optional fallback to `index.html` for client-side routing.

## Requirements

- Node.js 20 or newer (for running it directly), **or**
- Docker / Docker Compose (for running it in a container).

## Quick start (local, no Docker)

```bash
npm install
cp .env.example .env
# pick a username and generate a password hash for .env:
npm run hash-password -- "your-password"
# copy the printed ADMIN_PASSWORD_HASH= line into .env, and set ADMIN_USERNAME
npm start
```

Then open `http://localhost:3000` in a browser.

If `ADMIN_USERNAME` / `ADMIN_PASSWORD_HASH` are left unset in development,
statico generates a temporary username/password and prints them to the
console on startup — use those to sign in. In production
(`NODE_ENV=production`) both are required and the server refuses to start
without them.

Use `npm run dev` instead of `npm start` to auto-restart on file changes.

## Quick start (Docker Compose)

```bash
cp .env.example .env
npm run hash-password -- "your-password"
# edit .env and set ADMIN_USERNAME + ADMIN_PASSWORD_HASH
docker compose up -d --build
```

This builds the image, starts the container, and persists uploaded sites in
the `statico-data` volume. The app listens on port `3000` (mapped to the host
in `docker-compose.yml`).

## Using the app

1. Open the app's URL in a browser. You'll be asked to **sign in** with the
   admin username and password configured for this instance. On success the
   server issues a session token, which the browser remembers via
   `localStorage` (the password itself is never stored). The session expires
   after `SESSION_TTL_HOURS` (or immediately on **Sign out**), after which
   you'll need to sign in again.
2. **Drag a `.zip` onto the dropzone**, or click it to browse for a file. The
   archive must contain an `index.html` at its top level (if everything in the
   zip is wrapped in one folder, statico automatically strips that folder).
3. Optionally set a **custom path** (2–40 characters: lowercase letters,
   numbers, and dashes). Leave it blank to get a random one.
4. If a site already exists at that path, check **"Replace if the path
   already exists"** to overwrite it, otherwise the upload is rejected.
5. Click **Publish**. When it finishes, the live URL is shown and the site
   appears in the **Published sites** list below, where you can copy its URL,
   push an update, or delete it.

Every published site is served at:

```
<PUBLIC_URL or your host>/<SITE_PREFIX>/<slug>/
```

`SITE_PREFIX` defaults to `s`, so a site with slug `demo` is served at
`/s/demo/`.

## Configuration

All configuration is via environment variables (see `.env.example`).

| Variable | Default | Description |
|---|---|---|
| `ADMIN_USERNAME` | *(required in production)* | Username needed to sign in, publish, and delete sites. |
| `ADMIN_PASSWORD_HASH` | *(required in production)* | Bcrypt hash of the admin password — generate with `npm run hash-password -- "your-password"`. The plaintext password is never stored, so it can't be recovered even if this file or the repo leaks. |
| `SESSION_TTL_HOURS` | `168` | How long a signed-in session stays valid before re-login is required. |
| `PUBLIC_URL` | *(falls back to request host)* | Absolute base URL used when building the links shown in the UI, e.g. `https://statico.example.com`. |
| `DATA_DIR` | `./data` | Where uploaded sites and the site database are stored. Mount as a persistent volume in production. |
| `PORT` | `3000` | Port the server listens on. |
| `HOST` | `0.0.0.0` | Host/interface the server binds to. |
| `SITE_PREFIX` | `s` | Path prefix sites are served under (`/s/<slug>/`). |
| `MAX_UPLOAD_MB` | `50` | Max size of the uploaded `.zip` itself. |
| `MAX_EXTRACTED_MB` | `200` | Max total size of the archive's uncompressed contents. |
| `MAX_FILES` | `2000` | Max number of files allowed in one archive. |
| `SANDBOX_SITES` | `true` | Serve uploaded pages inside a CSP sandbox so their JS can't reach the admin origin. Recommended to leave on. |
| `SPA_FALLBACK` | `false` | Serve each site's entry file for unknown paths inside it, for client-side routed apps. |

## Authentication & security

- The password itself is **never** written to `.env`, logged, or stored
  anywhere on disk — only its bcrypt hash (`ADMIN_PASSWORD_HASH`) is. Even if
  `.env` or the repo were exposed, the original password can't be recovered
  from the hash.
- Signing in (`POST /api/login`) exchanges the username/password for a
  random session token; that token — not the password — is what the browser
  keeps in `localStorage` and sends on subsequent requests.
- Sessions are held in server memory and expire after `SESSION_TTL_HOURS`
  (default 7 days), or immediately on **Sign out**. Restarting the server
  invalidates all existing sessions.
- Repeated failed logins from the same IP are locked out for 15 minutes.

## API

Sign in first to get a session token, then send it on every other request
(other than `/api/config`, `/health`, and `/api/login` itself) as either
header:

```
x-session-token: <token>
Authorization: Bearer <token>
```

| Method | Path | Description |
|---|---|---|
| `GET` | `/health` | Liveness check; returns `{ ok, sites }`. |
| `GET` | `/api/config` | Public config the UI needs (prefix, limits). No auth. |
| `POST` | `/api/login` | Body `{ "username", "password" }`. Returns `{ "token" }` on success. Locks out an IP for 15 minutes after repeated failures. |
| `POST` | `/api/logout` | Invalidates the current session token. |
| `GET` | `/api/session` | Validates the current session token. |
| `GET` | `/api/sites` | Lists all published sites. |
| `POST` | `/api/sites` | Publishes a site. Multipart form fields: `archive` (the `.zip`), `slug` (optional), `overwrite` (`"true"` to replace an existing slug). |
| `DELETE` | `/api/sites/:slug` | Deletes a published site and its files. |

Example via `curl` (requires `jq`):

```bash
TOKEN=$(curl -s -X POST http://localhost:3000/api/login \
  -H "content-type: application/json" \
  -d '{"username":"admin","password":"your-password"}' | jq -r .token)

curl -X POST http://localhost:3000/api/sites \
  -H "x-session-token: $TOKEN" \
  -F "archive=@site.zip" \
  -F "slug=my-site" \
  -F "overwrite=true"
```

## Data & persistence

Uploaded sites and their metadata live under `DATA_DIR` (default `./data`):

- `data/sites/<slug>/` — extracted site files.
- `data/sites.json` — the site index (slug, entry file, sizes, timestamps).

Back up or persist this directory (or the `statico-data` Docker volume) to
keep published sites across restarts/redeploys.

## Deploying

The included `Dockerfile` and `docker-compose.yml` are ready to deploy behind
a reverse proxy that terminates TLS (the app trusts `X-Forwarded-*` headers).
It also works out of the box with [Coolify](https://coolify.io) or any
platform that runs a `docker-compose.yml` — set `ADMIN_USERNAME` and
`ADMIN_PASSWORD_HASH` (and optionally `PUBLIC_URL`) as environment variables
there and mount a persistent volume at `/app/data`.

## Notes on theming

The admin UI ships with a single light/white theme (`public/styles.css`) —
there is no dark mode toggle or `prefers-color-scheme` variant.
