# OnTour Travel Log

Travel log web app built with Vite + React + TypeScript, backed by Cloudflare Workers + D1 + R2.

## Runtime

- Node `20.18.1` (`.nvmrc` and `volta` pinned)

## Features

- Newest post highlighted at the top.
- History entries underneath with dynamic "load more".
- Post content includes location, mini-map preview, text, and optional images.
- Admin mode:
  - Create, edit, and delete posts.
  - Approve/revoke/delete friend accounts.
- Friend mode:
  - Register with nickname, password, and detailed info message.
  - Login allowed only after manual admin approval.
- API-backed persistence using Cloudflare D1 + R2.

## Local Frontend Run

```bash
npm install
npm run dev
```

Run frontend + Worker API together:

```bash
npm run dev:full
```

Build frontend:

```bash
npm run build
```

## Cloudflare API

1. Create Cloudflare resources:
- D1 database
- R2 bucket

2. Configure `wrangler.toml`:
- Replace `database_id`
- Adjust `bucket_name` if needed

3. Apply D1 migration:

```bash
npm run d1:migrate:remote
```

4. Set Worker secrets:

```bash
wrangler secret put SESSION_SECRET
wrangler secret put ADMIN_USERNAME
wrangler secret put ADMIN_PASSWORD
```

5. Deploy Worker:

```bash
npm run deploy:api
```

Local Worker dev:

```bash
cp .dev.vars.example .dev.vars
npm run d1:migrate:local
npm run dev:api
```

## Pages Deploy

Set these in your Cloudflare Pages project:

- Build command: `npm run build`
- Build output directory: `dist`
- Environment variable:
  - `VITE_API_BASE_URL=https://<your-worker-subdomain>.workers.dev`

Reference:
- `/Users/josefhilbert/Documents/XCodeProjects/ontour/cloudflare/pages-settings.md`
- `/Users/josefhilbert/Documents/XCodeProjects/ontour/wrangler.toml`
- `/Users/josefhilbert/Documents/XCodeProjects/ontour/migrations/0001_init.sql`
