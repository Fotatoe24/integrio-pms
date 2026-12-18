# Integrio PMS

Property management for short-term rentals: bookings, calendars, housekeeping,
payments, expenses and an owner dashboard. Next.js 16 (App Router) + Supabase.

Live at https://integrio-pms.vercel.app. Vercel deploys every push to `main`
automatically (project `integrio-pms`); set the variables below in the Vercel
project settings too.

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
editor, in filename order. All of them are safe to run again.

| Migration | Adds |
| --- | --- |
| `20261218_platform_admin_and_ical_toggle.sql` | `SUPER_ADMIN` role, per-account iCal switch, admin audit log |
| `20261219_user_profile.sql` | Profile photo, phone, avatar colour, theme; public `avatars` storage bucket |
| `20261220_commissions.sql` | Per-account commissions switch (off by default) |

## Creating accounts

- **Platform admin**: SQL only. Insert a `User` row with `role = 'SUPER_ADMIN'`
  and a bcrypt password (`crypt('…', gen_salt('bf'))` from `pgcrypto`), or
  change an existing user's role. Set `"mustChangePassword" = true` so they
  pick their own password at first sign-in.
- **Owners**: sign up at `/signup`. There is no open endpoint that creates
  owner accounts.
- **Staff** (booker, auditor, housekeeping): the owner invites them, which
  emails a sign-up link and ties them to the owner's account.

## Roles and areas

| Role | Home | Notes |
| --- | --- | --- |
| Platform admin (`SUPER_ADMIN`) | `/admin` | Manages every account and user. Grant only in SQL. |
| Owner (`owner`, `OWNER_ADMIN`, `ADMIN`) | `/owner` | One business account. |
| Booker / staff | `/dashboard` | |
| Auditor | `/auditor` | |
| Housekeeping | `/housekeeping` | |

Every staff member belongs to one owner (`owner_id`), and every dashboard
read goes through server API routes that scope data to that account.

Role rules live in one place, `lib/roles.ts`, and are enforced by `proxy.ts`
(pages and API routes) and `requireRole` in `lib/session.ts` (client).

## Account features

The platform admin switches features on or off per account on
`/admin/accounts`:

| Feature | Column | Default | When on |
| --- | --- | --- | --- |
| iCal sync | `ical_enabled` | on | Calendar import/export and the iCal menu item. Owners can also change it in Settings. |
| Commissions | `commission_enabled` | off | The owner sees their own team's commission leaderboard (₱100 per booking) on the owner overview. |

**Privacy rule:** the platform admin manages switches, accounts and users. It
never sees an account's earnings, commissions or other private business data.
Keep it that way when adding new features.

Pages read the switches through `useAccountSettings()` in `lib/features.ts`
(backed by `GET /api/account/settings`). Anything hidden by a switch stays
hidden until the setting has loaded, so it never flashes in.

## Profile

Every role has `/profile`: name, phone, photo (stored in the `avatars`
bucket, max 1 MB), avatar colour, theme and password change.

## Code map

- `lib/auth.ts`: server-only password hashing and JWT
- `lib/session.ts`: browser session helpers (`useCurrentUser`, `logout`, …)
- `lib/server-session.ts`: API-route helpers (`requireApiRole`, `isIcalEnabled`, …)
- `lib/features.ts`: account feature switches (iCal, commissions)
- `lib/roles.ts`: role names, `normalizeRole`, which roles may open which paths
- `lib/cache.ts`: per-user client cache (memory + sessionStorage, cleared on
  logout) used for stale-while-revalidate dashboard loading
- `lib/dashboard-queries.ts` + `app/api/dashboard/[query]`: account-scoped
  dashboard reads, with pagination
- `components/AppShell.tsx` + `components/app-nav.ts`: the shared sidebar
  layout and each role's menu
- `components/Avatar.tsx`: profile photo or initials
- `app/globals.css`: colour tokens (navy + teal); use the tokens, not hex values
