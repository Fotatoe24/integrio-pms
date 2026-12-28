# Integrio PMS

Property management for short-term rentals: bookings, calendars, housekeeping,
payments, expenses and an owner dashboard, plus optional Restaurant POS,
Banquets and Inventory add-ons. Next.js 16 (App Router) + Supabase.

Live at https://integrio-pms.vercel.app. Vercel deploys every push to `main`
automatically (project `integrio-pms`); set the variables below in the Vercel
project settings too.

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # unit tests for the pure modules (lib/**/*.test.mjs)
npm run lint       # ESLint; should report no errors
```

`GET /api/health` answers 200 when the app is up, for uptime monitoring.

### End-to-end tests

`e2e/` holds about 900 checks that run the built app against a mock Supabase
and drive Chrome: security and data isolation, every add-on, bookings,
money totals, the calendar, iCal import and the 1000-row limit. Build against
the mock, then run them (see [e2e/README.md](e2e/README.md)):

```bash
NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=mock \
  SUPABASE_SERVICE_ROLE_KEY=mock npx next build
cd e2e && npm install && bash run.sh
```

Run them before pushing a change to a page or an API route.

`.env.local` needs:

| Variable | Used for |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Browser Supabase client |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only Supabase client (API routes) |
| `JWT_SECRET` | Signs the `auth-token` session cookie (**set in production**) |
| `CRON_SECRET` | Protects the cron routes (`/api/cron/sync-ical`, `/api/cron/staff-clock`); 16 characters or more |
| SMTP settings in `lib/mailer.ts` | Invite and password-reset emails |

## Database changes

SQL migrations live in `db/migrations/`. Run each once in the Supabase SQL
editor, in filename order. All of them are safe to run again.

| Migration | Adds |
| --- | --- |
| `20261218_platform_admin_and_ical_toggle.sql` | `SUPER_ADMIN` role, per-account iCal switch, admin audit log |
| `20261219_user_profile.sql` | Profile photo, phone, avatar colour, theme; public `avatars` storage bucket |
| `20261220_commissions.sql` | Per-account commissions switch (off by default) |
| `20261221_pos_and_banquets.sql` | Restaurant POS and Banquets switches (off by default) and their tables: `MenuItem`, `PosOrder`, `PosOrderItem`, `BanquetVenue`, `BanquetEvent`, `BanquetPayment` |
| `20261222_inventory.sql` | Inventory switch (off by default), its tables (`InventoryItem`, `InventoryLocation`, `InventoryStock`, `InventoryPar`, `InventoryMovement`, `InventoryCount`, `InventoryCountLine`) and the `inventory_move()` function that moves stock in one transaction |
| `20261223_staffing.sql` | Staffing switch (off by default); pay, PIN, permission and rest-day columns on `Employee` (backfilled `owner_id`, row-level security on); tables for settings, shifts, templates, requests, availability, time entries, breaks, kiosk devices, leave, pay rules, holidays, pay periods, pay lines and notifications |
| `20261224_invite_passwords.sql` | Clears temporary passwords left by the old invite emails (invites now send a set-your-password link) |
| `20261225_rls_lockdown.sql` | Row-level security on every table, so only the server (service role) reads and writes data |
| `20261226_auth_attempts.sql` | `AuthAttempt` table for sign-in and password-reset rate limits shared across server instances |
| `20261228_booking_clash_guard.sql` | A trigger on `Booking` that refuses a clashing save inside the database (same rule as `lib/booking-conflict.ts`, one save per unit at a time), so two people booking the same slot at once can't both get it. Airbnb imports are never refused |
| `20261229_staff_clock.sql` | Private `staff-photos` storage bucket for kiosk punch photos, and an index for the staff-clock cron |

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
| Owner (`owner`, `OWNER_ADMIN`, `ADMIN`) | `/owner` | One business account. Only owners add or delete units. |
| Booker / staff | `/dashboard` | Also `/pos`, `/banquets` and `/inventory` when those add-ons are on. Can edit units but not add or delete them. |
| Auditor | `/auditor` | |
| Housekeeping | `/housekeeping` | |

Every staff member belongs to one owner (`owner_id`), and every dashboard
read goes through server API routes that scope data to that account.

Role rules live in one place, `lib/roles.ts`, and are enforced by `proxy.ts`
(pages and API routes) and `requireRole` in `lib/session.ts` (client).
Pages read the signed-in user with `useCurrentUser()`, and `allowedUser()`
gives null for a role the page doesn't serve.

**Reading lists:** Supabase returns at most 1000 rows per request. A read that
can grow past that (payments, bookings, movements) goes through `readAll()` in
`lib/read-all.ts`, which fetches 1000 at a time in a fixed order until the
last page.

## Bookings

**One unit, one stay at a time, with one exception:** a unit can hold one
Day (Short) 8AM–8PM and one Night (Short) 9PM–7AM stay at once. Any other stay
(Day (Long), Custom, or an Airbnb import with no stay type) takes the whole
unit, two stays of the same short kind clash, and three overlapping stays
mean the unit is full. Cancelled and checked-out stays don't hold the unit.

The rule is in `lib/booking-conflict.ts` and is checked three times:

- the booking form warns while it is filled in (`/api/bookings/availability`);
- the bookings API refuses a clash with 409, also when a cancelled booking is
  brought back;
- the database refuses it too (`20261228_booking_clash_guard.sql`), one save
  per unit at a time, so two people booking the same slot at once can't both
  get it. They see "This unit was just booked for these dates by someone
  else."

Airbnb imports are never refused, because the guest has already booked. If
one lands on top of a direct booking, the Bookings page shows a red banner
(with "Show only these"), each card a Clash tag, and the calendar outlines
both stays (`lib/booking-clashes.ts`). Move or cancel one of the pair.

**Payments on the form:** downpayment, full payment and additional payment.
Setting an amount to 0 removes it. The form only changes paid payments, so a
pending one entered on Financials is never marked paid by an edit. Refunds
count against revenue everywhere.

**Night cleaning:** ticking it adds a ₱300 cleaning expense to Finances. An
edit with it ticked again doesn't add a second one.

## iCal sync

Needs the account's iCal switch (Settings, or the platform admin).

**Export:** each unit has a feed at `/api/ical/<token>` to paste into Airbnb
(Calendar → Sync → Import calendar). Stays go out as Manila dates; Airbnb's
fetches are logged and shown on the iCal page.

**Import:** paste the Airbnb (or Booking.com, Vrbo, Agoda, Expedia,
Tripadvisor, Google, Outlook) export link on the unit, then **Sync now** on
`/dashboard/ical`, or turn on Auto-sync for the nightly run
(`/api/cron/sync-ical`, needs `CRON_SECRET`). Each sync:

- adds new stays as confirmed Airbnb bookings from 2 PM check-in to 11 AM
  checkout, Manila time; "Not available" blocks are kept but don't hold the
  unit;
- moves a stay whose dates changed on the calendar site;
- cancels a stay that dropped off the calendar, with a note, if it hasn't
  started yet;
- leaves alone anything checked in, checked out or cancelled by staff here.

The server fetches only those calendar sites, over HTTPS, at public
addresses, re-checking every redirect (`lib/ical-url.ts`). A link that
returns a web page instead of a calendar fails the sync rather than
cancelling everything. A failed sync is shown on the unit with the reason.

## Account features

The platform admin switches features on or off per account on
`/admin/accounts`:

| Feature | Column | Default | When on |
| --- | --- | --- | --- |
| iCal sync | `ical_enabled` | on | Calendar import/export and the iCal menu item. Owners can also change it in Settings. |
| Commissions | `commission_enabled` | off | The owner sees their own team's commission leaderboard (₱100 per booking) on the owner overview. |
| Restaurant POS | `pos_enabled` | off | `/pos` for owners, bookers and staff: take orders, open tabs, charge, void, link an order to an in-house stay. Owners manage the menu on `/pos/menu`. |
| Banquets | `banquet_enabled` | off | `/banquets` for owners, bookers and staff: function-room events, deposits and payments, with no double-booking of a venue. Owners manage venues and can delete events and payments. |
| Inventory | `inventory_enabled` | off | `/inventory`: supplies, linens and assets in storage, units and the laundry, with par levels, a movement log and stock counts. Housekeeping gets a per-unit panel in the Checklist tab. See [Inventory](#inventory). |
| Staffing | `staffing_enabled` | off | Setup on `/staff/settings` (owners), the team schedule (`/staff/schedule`), My schedule (`/staff/me`), the time clock (`/staff/clock`) and the kiosk tablet (`/kiosk`). Timesheets, leave and payroll come next. See [Staffing](#staffing). |

Only the platform admin can switch Restaurant POS, Banquets, Inventory and
Staffing; owners can't.
When a feature is off, its menu items are hidden, its pages show a notice and
its API routes return 403. All feature definitions live in
`lib/account-features.ts`; add a new one there and every layer picks it up.

**Privacy rule:** the platform admin manages switches, accounts and users. It
never sees an account's earnings, commissions or other private business data.
Keep it that way when adding new features.

Pages read the switches through `useAccountSettings()` in `lib/features.ts`
(backed by `GET /api/account/settings`). Anything hidden by a switch stays
hidden until the setting has loaded, so it never flashes in.

## Restaurant POS and Banquets

Both add-ons need `20261221_pos_and_banquets.sql` and the account's switch on.
Their tables are only read through server API routes (row-level security is on
with no policies), and every query is scoped to the signed-in user's account.

| Path | Owner | Booker / staff | Auditor, housekeeping |
| --- | --- | --- | --- |
| `/pos`, `/api/pos` | yes | yes | no |
| `/pos/menu`, `/api/pos/menu` | yes | no | no |
| `/banquets`, `/api/banquets`, `/api/banquets/payments` | yes | yes | no |
| `/api/banquets/venues` | yes | no | no |

**Restaurant POS**

- Orders are numbered #1, #2, … per account.
- An order is `OPEN` (an unpaid tab), `PAID` or `VOID`. Items can be added
  only while it is open.
- The server prices every order from `MenuItem`; prices sent by the browser
  are ignored. Each order line copies the item's name and price, so editing or
  deleting a menu item never changes past orders.
- Payment methods: cash, GCash, Maya, bank transfer, card, with an optional
  receiver (from Receivers).
- Voiding needs a reason. Bookers and staff can void only open orders; owners
  can also void paid ones.
- An order can be linked to an in-house stay, which fills in the guest and
  unit. Saving it unpaid ("Charge to room") puts it on that booking: the
  booking card shows the open restaurant charges, and **Settle** pays them all
  at once with one method and receiver. Checking a guest out with open charges
  asks first.

**Banquets**

- Owners set up venues (capacity, base rate). A venue with events can't be
  deleted; deactivate it instead.
- Events are `INQUIRY`, `CONFIRMED`, `COMPLETED` or `CANCELLED`, on one day
  (start and end time, Manila time).
- A venue can't hold two confirmed or completed events at overlapping times:
  the API answers 409 and names the other event. An overlapping inquiry saves
  with a warning but can't be confirmed while the clash stands. Back-to-back
  events (one ends at 22:00, the next starts at 22:00) are fine.
- Payments are deposits, payments or refunds; the balance is the fee minus
  deposits and payments plus refunds. Only owners can delete events and
  payments.

**Where add-on money shows up** (only while the feature is on):

| Page | Shows |
| --- | --- |
| Financials | Income by source (rooms, restaurant, banquets) for this month, last month or the last 12 months |
| Reports | Monthly revenue stacked by source |
| Receivers | Collections: what each receiver took in per source, less refunds they paid out |
| Bookings | Open restaurant charges on each stay, with Settle |
| Calendar | A Venues section with each banquet event (inquiries dashed). Owners, bookers and staff only, and without fees |

Income counts paid money by the Manila day it was paid: paid POS orders,
paid room payments, and banquet deposits and payments, with refunds
subtracted. Open tabs and room charges count once they are settled. All of it
is owner-only and never reaches the platform admin.

Not built yet: kitchen display, receipt printing, a table map and overnight
events.

## Inventory

Needs `20261222_inventory.sql` and the account's Inventory switch on. Like the
other add-ons, its tables are read only through server API routes, scoped to
the signed-in user's account, and the platform admin sees nothing of it but
the switch.

**Concepts**

- **Items** are `CONSUMABLE` (used up: shampoo, coffee), `LINEN` (goes round
  the laundry: towels, sheets) or `ASSET` (stays put: TV remotes, kettles),
  each with a unit of measure, cost per unit and reorder level.
- **Locations** are storerooms (`STORAGE`), laundries (`LAUNDRY`) and every
  unit (`UNIT`). An account starts with "Main storage" and "Laundry".
- **Stock** is a quantity per item per location, never below zero.
- **Par levels** say how many of an item a unit should hold. **Restock to
  par** moves the shortfall from storage in one tap.
- Every change is a **movement** in the log. Stock only changes through
  `inventory_move()`, which checks there is enough and writes the movement
  in the same transaction (and can't be called with the anon key).
- **Counts** record what is really on the shelf. The counter doesn't see the
  expected numbers (a blind count); the owner reviews the differences and
  applies them as count adjustments, or discards the count.

**Movement rules**

| Movement | From | To | Notes |
| --- | --- | --- | --- |
| Received | | Storage | Owners only. Sets the item's cost; can also record a "supplies" expense. |
| Transfer | Anywhere | Anywhere | Not to the same place. |
| Used | Unit or storage | | |
| Damaged | Anywhere | | Needs a reason; can name a stay. |
| Missing | Unit | | Needs a reason; can name a stay. |
| Count adjustment | | | Only by applying a count. |

Moving more than a location holds is refused with 409 and what's there
("Only 16 pcs of Bath towel at Main storage.").

**Who can do what**

| | Owner | Booker / staff | Housekeeping | Auditor |
| --- | --- | --- | --- | --- |
| Overview `/inventory`, movement log | yes | yes | no | yes |
| Items, par levels, locations `/inventory/items` | yes | no | no | no |
| Receive stock | yes | no | no | no |
| Transfer, use, damaged, missing | yes | yes | yes | no |
| Unit panel in `/housekeeping` | | | yes | |
| Costs, inventory value, usage, CSV export | yes | no | no | yes |
| Stock counts `/inventory/count` | yes | no | yes | yes |
| Apply or discard a count | yes | no | no | no |

**Red flags** (owner, while the switch is on): stock at or below its reorder
level, units below par with a check-in today, items reported
missing in the last 7 days, and counts waiting for review.

## Staffing

Scheduling, time clock, timesheets, leave and payroll for the team, built in
steps (see the staffing spec). Needs `20261223_staffing.sql` and the
account's Staffing switch on.

**Built so far: setup** (`/staff/settings`, owners only)

- **People**: every staff login gets an `Employee` row on first use (an
  existing row for that login is claimed, not duplicated). Owners can add
  people who never sign in. Per person: paid by the hour, day or month, the
  rate, rest days, a kiosk PIN (stored as a bcrypt hash; the API only says
  whether one is set), and extra permissions: build the schedule, approve
  timesheets, approve leave and swaps.
- **Pay rules** start from Philippine rules: overtime +25% (+30% on holidays
  and rest days), night differential +10% from 10 PM to 6 AM, rest day +30%,
  regular holiday 200%, special day 130% (150% on a rest day). Owners must
  confirm them against current DOLE rules. A calculator on the page shows what
  a shift pays with the current rules.
- **Holidays**: the year's Philippine holidays fixed by law, with Holy Week
  computed from Easter. Proclaimed days (Eid'l Fitr, Eid'l Adha, Chinese New
  Year, extra special days) are added by hand each year.
- **Leave types** (Vacation, Sick, Emergency, Unpaid to start) and the
  account's settings: shift acceptance, swaps, hour caps, rest between
  shifts, late grace, auto clock-out, allowed networks, pay period, overtime
  threshold.

**Schedule** (`/staff/schedule`): a Monday-to-Sunday week, one row per
person plus open shifts. Owners and people allowed to build the schedule add
a shift by typing it ("9-5", "10pm-6am") or from a saved template; shifts are
drafts until the week is published, and "Copy last week" brings last week's
shifts over as drafts. Shifts that overlap, leave less rest than the setting,
go over the daily or weekly hour cap, or fall on a rest day get a warning.
Owners also see the week's estimated pay. Deleting a published shift cancels
it, so the person sees it was taken off. Everyone else sees the published
schedule, without pay.

**My schedule** (`/staff/me`): your published shifts from last week to six
weeks ahead. When the owner turns on "Staff must accept their shifts", each
one has an Accept button; changing a shift's person or time needs accepting
again.

**Time clock** (`/staff/clock`): clock in, start and end breaks, clock out,
and this week's punches. The server takes the time. A clock-in links to the
person's published shift that has started or starts within 2 hours, and is
late past the late grace minutes; the owner is told about late and very early
(over 15 minutes) clock-ins. Optional checks in Staff setup: **allowed
networks** (IP addresses or ranges, also for the kiosk) and **allowed areas**
(a point and radius, optionally for one unit; web clock-ins share the phone's
location, and a shift at a unit with its own area must be clocked there).
Owners and timesheet approvers also see who's on the clock now.

**Kiosk** (`/kiosk`): a shared tablet. The owner signs in on it once, opens
`/kiosk` and names it; it gets a year-long kiosk cookie (only its hash is
stored) and works signed out from then on. Staff tap their name and enter
their PIN. Five wrong PINs lock that person out for 15 minutes (twenty on
one account lock the kiosk). With "Kiosk takes a photo" on, clock-ins and
clock-outs take a small photo into the private `staff-photos` bucket. Owners
stop a kiosk in Staff setup → Settings → Kiosk tablets.

**Cron** (`/api/cron/staff-clock`): call it every 15 minutes with
`Authorization: Bearer $CRON_SECRET` (Vercel's Hobby plan allows only daily
crons, so use cron-job.org or similar, like the iCal sync). It closes punches
left open at the owner's auto clock-out time, 4 hours after the shift ends,
or 16 hours after clock-in, whichever comes first, flags them for review and
tells the person; and it tells the owner once about each published shift
nobody clocked into 15 minutes after its start. Notifications are queued in
`StaffNotification` for now; sending them comes with the notifications step.

**How pay is worked out** (`lib/staffing/pay.ts`, shared by schedule
estimates and payroll): each entry is split into minutes less its unpaid
break. Overtime is past the daily threshold within a workday (the Manila date
the entry started, so an overnight shift is one workday); holidays and rest
days go by each minute's own date. In each kind of rule the highest priority
wins; multipliers multiply, a fixed rate replaces the hourly rate. A per-shift
override (multiplier, rate or fixed total) replaces the rules. Daily rates pay
the day rate per workday plus premiums; monthly salaries pay their share of
the period plus premiums, with hourly = salary × 12 ÷ working days a year ÷
the overtime threshold.

**Who sees pay:** owners (and, later, the auditor read-only). Staff-facing
routes never return rates or PIN hashes, and the platform admin sees only the
switch.

## Profile

Every role has `/profile`: name, phone, photo (stored in the `avatars`
bucket, max 1 MB), avatar colour, theme and password change.

## Code map

- `lib/auth.ts`: server-only password hashing and JWT
- `lib/session.ts`: browser session helpers (`useCurrentUser`, `logout`, …)
- `lib/server-session.ts`: API-route helpers (`requireApiRole`, `requireFeature`, `isFeatureEnabled`, …)
- `lib/account-features.ts`: the list of account features (column, label,
  default, migration), shared by the client, the API and the admin page
- `lib/features.ts`: `useAccountSettings()`, the client side of the feature
  switches (`isOn(feature)`)
- `lib/addon-server.ts`: shared helpers for the POS and Banquets API routes
  (input parsing, money, receivers, Manila dates, missing-migration errors)
- `lib/income.ts`: one shape for income from every source, with the period,
  per-source, per-receiver and per-month totals (client and server)
- `lib/staffing/parseShift.ts`: quick shift entry ("9-5", "9a-5p",
  "22:00-06:00") to start and end times
- `lib/staffing/pay.ts` + `lib/staffing/holidays.ts`: the pay engine,
  default Philippine rules and holidays (pure, unit tested)
- `lib/staffing/server.ts`: first-use staffing setup and the shapes its API
  routes return
- `lib/staffing/schedule.ts`: week dates and the schedule warnings (overlap,
  rest, hour caps, rest days); pure, unit tested
- `lib/staffing/clock.ts`: time clock rules (allowed areas, networks, which
  shift a punch belongs to, late, breaks, auto clock-out, no-shows); pure,
  unit tested. `lib/staffing/clock-server.ts` records punches for the web
  clock and the kiosk
- `lib/addon-money.ts`: server reads of add-on money for the rest of the app
  (income rows, room charges, calendar events), skipped when a feature is off
- `lib/inventory.ts`: inventory kinds, movement rules, who may move what and
  see costs, quantity formatting (client and server)
- `lib/inventory-server.ts`: loading an account's items, locations and stock,
  location checks, and `runMove()` around `inventory_move()`
- `lib/roles.ts`: role names, `normalizeRole`, which roles may open which paths
- `lib/booking-conflict.ts`: the one-stay-per-unit rule (pure, used by the
  form and the API); `lib/booking-clashes.ts`: finds clashing pairs for the
  warnings; `lib/booking-rates.ts`: stay types, rates and Manila times
- `lib/icalSync.ts` + `lib/ical-url.ts`: iCal import and the safe fetch
- `lib/read-all.ts`: `readAll()`, every row past Supabase's 1000-row limit
- `lib/cache.ts`: per-user client cache (memory + sessionStorage, cleared on
  logout) used for stale-while-revalidate dashboard loading
- `lib/dashboard-queries.ts` + `app/api/dashboard/[query]`: account-scoped
  dashboard reads, with pagination
- `components/AppShell.tsx` + `components/app-nav.ts`: the shared sidebar
  layout and each role's menu. The owner menu's groups (Bookings, Income,
  Expenses, Add-ons, Setup) are dropdowns: the one holding the current page
  opens by itself, and the others stay as the user left them (saved per browser)
- `components/Avatar.tsx`: profile photo or initials
- `components/IncomeBySource.tsx`, `components/ReceiverCollections.tsx`,
  `components/RoomCharges.tsx`: the add-on money on Financials, Receivers and
  booking cards
- `components/addon-ui.tsx`: building blocks for the add-on pages
  (`AddonPage` with its turned-off notice, cards, stats, pills, modal,
  `formatPeso`)
- `components/inventory-ui.tsx`: the receive, transfer, use and
  damaged/missing dialogs, steppers and location pickers
- `components/UnitInventoryPanel.tsx`: housekeeping's per-unit inventory
- `app/globals.css`: colour tokens (navy + teal); use the tokens, not hex values
