# DLX Intelligence website

Planning and development intelligence for construction businesses. Cloudflare Pages + Pages Functions + D1, no runtime dependencies.

| Folder | Contents |
|---|---|
| `src/` | Application (pages, payments, email, admin, publishing API) |
| `public/` | Static files (the only folder served directly) |
| `functions/` | Cloudflare Pages entry point |
| `migrations/` | D1 schema |
| `cron/` | Scheduled Worker (email queue and billing reconciliation) |
| `test/` | `node --test` suite |

Nothing is on sale while the `SALES` variable is unset: every sign-up button collects an email address into `requests` (Admin, Requests, Email list). Set `SALES="open"` to restore pricing and checkout.

## Run locally (Node 24+)

    node scripts/dev.js        # http://localhost:8788, emails are never sent
    npm test

Copy `.env.example` to `.dev.vars` to set variables. The database starts empty; records arrive through the publishing API.

**Do not merge to `main` until the D1 database and secrets are configured: `main` is the live site.**

Third-party: MapLibre GL JS (`public/vendor`, licence included). No data, secrets or internal notes belong in this repository.
