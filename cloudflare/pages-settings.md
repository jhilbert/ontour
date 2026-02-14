# Cloudflare Pages Settings

Use these settings in your Cloudflare Pages project:

- Framework preset: `Vite`
- Build command: `npm run build`
- Build output directory: `dist`
- Root directory: `/`
- Environment variable:
  - `VITE_API_BASE_URL=https://<your-worker-subdomain>.workers.dev`
    - Leave unset when serving API on the same origin behind a reverse proxy.

## API/Auth Requirements

The Worker must have secrets:

```bash
wrangler secret put SESSION_SECRET
wrangler secret put ADMIN_USERNAME
wrangler secret put ADMIN_PASSWORD
```

Optional vars from `wrangler.toml`:

- `ALLOWED_ORIGIN`: set to your Pages domain when frontend and API are on different origins.
- `R2_PUBLIC_BASE_URL`: set when using public R2 domain URLs.

## Deploy Order

1. Create D1 DB and update `database_id` in `wrangler.toml`.
2. Create R2 bucket named `ontour-images` (or change config).
3. Run migrations: `npm run d1:migrate:remote`
4. Deploy Worker: `npm run deploy:api`
5. Deploy Pages site with `VITE_API_BASE_URL` set.
