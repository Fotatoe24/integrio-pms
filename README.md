# Integrio PMS

Property management for short-term rentals: bookings, calendars, housekeeping,
payments, expenses and an owner dashboard. Next.js 16 (App Router) + Supabase.

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
```

`.env.local` needs:

| Variable | Used for |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Browser Supabase client |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only Supabase client (API routes) |
| `JWT_SECRET` | Signs the `auth-token` session cookie (**set in production**) |
| `CRON_SECRET` | Protects `/api/cron/sync-ical` |
| SMTP settings in `lib/mailer.ts` | Invite and password-reset emails |

## Database changes

SQL migrations live in `db/migrations/`. Run each once in the Supabase SQL
editor, in filename order.

## Roles and areas

| Role | Home | Notes |
| --- | --- | --- |
| Platform admin (`SUPER_ADMIN`) | `/admin` | Manages every account and user. Grant only in SQL. |
| Owner (`owner`, `OWNER_ADMIN`, `ADMIN`) | `/owner` | One business account. |
| Booker / staff | `/dashboard` | |
| Auditor | `/auditor` | |
| Housekeeping | `/housekeeping` | |

Role rules live in one place, `lib/roles.ts`, and are enforced by `proxy.ts`
(pages and API routes) and `requireRole` in `lib/session.ts` (client).

## Code map

- `lib/auth.ts`: server-only password hashing and JWT
- `lib/session.ts`: browser session helpers (`useCurrentUser`, `logout`, …)
- `lib/server-session.ts`: API-route helpers (`requireApiRole`, `isIcalEnabled`, …)
- `lib/features.ts`: account feature switches (iCal on/off)
