# Staffing module spec (scheduling, time clock, timesheets, leave, payroll)

Implementation brief for Claude Code. It describes a staffing module for
Integrio, modelled on the feature set of Findmyshift (findmyshift.com), a
hosted staff-scheduling product. The research below was read from
Findmyshift's public tour and help pages on 2026-12-19 and is written in our
own words. Build Integrio's own UI and data model; do not copy their text,
layout or branding.

Read `AGENTS.md` first: this repo runs a Next.js version with breaking
changes, so check `node_modules/next/dist/docs/` before writing routes or pages.

---

## 1. What Findmyshift does (research summary)

### 1.1 Schedule (rota)
- Grid of employees (rows) by days (columns), week view by default.
- Fast entry: click a cell, type a shift like `9-5` or `9:00am-5:00pm`, Enter.
  The text is parsed into start and end times for reminders and pay.
- Overnight shifts that cross midnight are supported everywhere (hours,
  reminders, pay).
- Drag and drop moves a shift to another person or day; a modifier key copies it.
- Multi-select cells to create or edit many shifts at once.
- Templates: save a repeating pattern (for example a standard week) and stamp
  it onto selected cells.
- "Facilities" (locations or work areas) can be attached to a shift, and pay
  rules can vary by facility. Departments can share one team.
- Comments can sit under a shift (notes, break length, pay overrides).
- Live per-employee totals on the schedule: shift count, scheduled hours,
  estimated pay.
- Publishing: edits are queued in an outbox. Nothing is sent to staff until a
  manager reviews and sends. The notice lists which dates changed and the new
  shifts.
- Optional "employees must accept shifts" setting; staff accept one shift or
  many at once.
- Export the schedule as PDF, spreadsheet or HTML; email up to four weeks of it.

### 1.2 Employee self-service
- Staff see their own past, current and future shifts (web, mobile, apps).
- Request a shift, request to cancel a shift, swap with a colleague.
- A swap is a pairing of one person's "request this shift" with another's
  "cancel this shift". If settings allow it and neither person has a
  conflicting assignment that day, the swap applies automatically; otherwise a
  manager approves both halves by hand.
- Calendar feed so staff see shifts in their phone calendar with alarms.
- Team notice board for messages and documents.

### 1.3 Time clock
- Clock in and out from a shared kiosk device, the phone app, or the website.
- Kiosk login by PIN (or account password). Kiosk can take a photo on punch to
  stop "buddy clocking".
- Records arrival, unpaid break start/end, and departure.
- Location controls: geofence around mapped sites, IP allow-list for the
  workplace network, and recording the punch location.
- Auto clock-out at a manager-set time for people who forget.
- Manager alerts for early clock-in, late clock-in, and no-show against the
  scheduled start.

### 1.4 Timesheets
- Actual hours are stored separately from scheduled hours.
- A timesheet entry can come from clock punches, from the schedule (assume
  worked as scheduled), or from the employee typing it in (if enabled).
- Entries start unapproved. A timesheet manager approves them; only approved
  hours feed reports and payroll.
- Approved entries are locked for the employee. To correct one, the employee
  submits a new entry for approval. Managers can still edit.
- Report comparing scheduled hours and cost against actual hours and cost.

### 1.5 Leave (time off)
- Employee picks dates and requests time off; can cancel their own request.
- Managers approve, or delegate approval to a "time off manager".
- Leave types are configurable (vacation, sick, maternity, paternity, ...).
- Allowance per employee: fixed days or hours per year, or accrued as a
  percentage of hours worked (for example 1% gives 1 hour per 100 worked).
- Approved and pending leave shows on the schedule. Warns if the dates
  already have shifts.
- Privacy setting: whether staff can see each other's approved or pending leave.
- Recurring unavailability (daily, weekly, monthly, yearly) marks someone off
  automatically. This is the closest thing they have to an availability feature.

### 1.6 Pay and reports
- Pay basis per employee: hourly, day rate, or salary. Overtime rate and
  holiday rate on top.
- Rate rules: change the hourly rate by day of week, time of day, facility, or
  age, either as a fixed rate or as a multiplier (for example Sunday x2).
- Public holiday multiplier applied automatically.
- Breaks deducted globally, per employee, or from a shift comment.
- Per-shift overrides from a comment: `x1.5` multiplier, `x $10` fixed rate,
  `= $200` fixed total, or the name of a saved rule.
- Reports dashboard with many charts (hours, pay, overtime, sick days by
  person). Historical payroll stays available. Export for payroll.

### 1.7 Notifications
- Daily shift reminders; each employee picks the time and how many days ahead.
- Alerts for schedule changes, cancellations, requests and swaps.
- Group message to chosen staff by email, SMS or push, with attachments or a
  copy of the schedule.
- Welcome message with a set-password link for new staff (queued in outbox).
- Birthday reminders. Slack delivery optional.

### 1.8 Permission levels
| Findmyshift level | Can do |
|---|---|
| Administrator | Everything, including pay rates and approving leave |
| Manager | Schedule all staff; no access to profiles or pay |
| Report manager | Read-only access to schedule, reports and pay |
| Timesheet manager | Add, edit and approve all timesheets; no profiles |
| Time off manager | Book and approve leave for others |
| Self scheduler | Add and edit only their own shifts |
| Employee | View own schedule, request shifts, swaps and leave |

---

## 2. How this maps onto Integrio

### 2.1 Existing pieces to build on
- **Accounts and scoping.** Each owner account is a `"User"` row. Staff are
  `"User"` rows with `owner_id` pointing at the owner. Server routes get the
  account from `getAccount(req)` in `lib/server-session.ts`, which returns
  `{ userId, ownerId, ... }`. Every new table gets `owner_id text NOT NULL`
  and every query filters on it. Getting this wrong is a data leak across
  accounts, not a cosmetic bug.
- **Roles.** `lib/roles.ts` is the single source of truth. Owner-level roles
  are `OWNER_ADMIN`, `CO_OWNER`, `ADMIN`. Staff roles are `HOUSEKEEPING`,
  `BOOKER`, `STAFF`, `AUDITOR`. Route access is the `ROUTE_ROLES` prefix map,
  enforced by `proxy.ts` and by `requireApiRole` in API routes.
- **`"Employee"` table.** Used by `app/api/owner/expense-requests/route.ts`.
  It has `id, name, role, userId` and, per the comment in that file, may have
  no `owner_id` of its own (scoping goes `Employee.userId -> User.owner_id`).
  Before writing the migration, run
  `select column_name, data_type from information_schema.columns where table_name = 'Employee';`
  in the Supabase SQL editor and confirm which pay columns already exist.
  If `owner_id` is missing, the migration below adds and backfills it.
- **Owner employee list.** `app/owner/employees/page.tsx` and
  `OwnerDataContext.tsx` list staff from `"User"`. The staffing pages live
  alongside this under `/owner/staff/...`.
- **Housekeeping login log.** `"HousekeepingLog"` with
  `app/api/housekeeping/login-log/route.ts` already records a daily row at
  login with a late flag (after 7 AM Manila) and a fixed 5 PM time_out. The
  new time clock replaces this. Keep the old route working until the
  housekeeping dashboard is switched over, then migrate its rows into
  `"TimeEntry"`.
- **Time zone.** Use `lib/manila-time.ts` (`manilaDateString`,
  `addDaysManila`, `nowInManila`). Manila is fixed UTC+8 with no DST. Store
  timestamps as `timestamptz` (UTC) and dates as `YYYY-MM-DD` strings.
- **Account features.** Add `staffing` to `lib/account-features.ts`
  (column `staffing_enabled`, default off), same pattern as POS and banquets,
  so the platform admin switches it on per account. API routes check it with
  `isFeatureEnabled(ownerId, "staffing")`.
- **Email.** `lib/mailer.ts` (Nodemailer, Gmail SMTP) for notifications.
- **Cron.** `vercel.json` has one daily cron; the Hobby plan only allows daily
  crons, so frequent jobs (reminders, auto clock-out, no-show alerts) go
  through cron-job.org hitting `/api/cron/...` with `CRON_SECRET`, like the
  iCal sync.
- **Properties as facilities.** Integrio's `"Property"` (units 1116, 1118, ...)
  is the natural "facility": a shift can optionally name a property, e.g. a
  housekeeping shift at unit 1558.
- **Database style.** Quoted PascalCase table names, migrations in
  `db/migrations/YYYYMMDD_name.sql`, idempotent (`IF NOT EXISTS`), run by hand
  in the Supabase SQL editor. Supabase calls return `{ data, error }`; check
  `error` every time.

### 2.2 Permission mapping
Do not add new `Role` values for this. Use the existing role plus per-user
flags on `"Employee"` (or a small `"StaffPermission"` table), because
Findmyshift's manager levels are add-ons to a person, not their main job.

| Capability | Who |
|---|---|
| Edit pay rates, approve payroll, staffing settings | Owner roles |
| Build and publish schedule | Owner roles, or `can_schedule` flag |
| Approve timesheets | Owner roles, or `can_approve_timesheets` flag |
| Approve leave and swaps | Owner roles, or `can_approve_leave` flag |
| Read-only schedule, timesheets and pay reports | `AUDITOR` |
| Own schedule, clock in/out, own timesheets, requests | Every staff role |

Pay rates are visible only to owner roles and `AUDITOR`. Never return rate
columns from staff-facing routes.

---

## 3. Data model (one migration: `db/migrations/2026XXXX_staffing.sql`)

All tables have `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`,
`owner_id text NOT NULL`, `"createdAt" timestamptz NOT NULL DEFAULT now()`,
and an index starting with `owner_id`.

- `"User"`: `staffing_enabled boolean NOT NULL DEFAULT false`.
- `"Employee"` (alter): `owner_id` (backfill from linked User), `pay_type`
  (`HOURLY | DAILY | MONTHLY`), `base_rate numeric(10,2)`, `kiosk_pin_hash text`,
  `can_schedule`, `can_approve_timesheets`, `can_approve_leave` booleans
  default false, `color text`, `is_active boolean default true`.
  Staff who never log in (no `userId`) are allowed once `owner_id` exists.
- `"ShiftTemplate"`: `name`, `start_time time`, `end_time time`,
  `break_minutes int`, `position text`, `"propertyId" text null`, `color`.
- `"Shift"`: `"employeeId" uuid null` (null = open shift), `shift_date date`
  (Manila date the shift starts), `starts_at timestamptz`, `ends_at timestamptz`
  (may be next day), `break_minutes int default 0`, `position text`,
  `"propertyId" text null`, `notes text`, `status`
  (`DRAFT | PUBLISHED | CANCELLED`), `accepted_at timestamptz null`,
  `pay_override jsonb null` (`{ "multiplier": 1.5 }` or `{ "rate": 100 }` or
  `{ "total": 800 }`), `published_at timestamptz null`.
  Constraint: `ends_at > starts_at`.
- `"ShiftRequest"`: `type` (`PICKUP | DROP | SWAP`), `"shiftId"`,
  `"requesterId"` (Employee), `"targetEmployeeId" null` (for swaps),
  `"targetShiftId" null`, `status`
  (`PENDING | ACCEPTED_BY_PEER | APPROVED | REJECTED | CANCELLED`),
  `note`, `decided_by`, `decided_at`.
- `"Availability"`: `"employeeId"`, `weekday int null` or `date date null`,
  `start_time`, `end_time`, `kind` (`AVAILABLE | UNAVAILABLE`),
  `repeat` (`NONE | WEEKLY`).
- `"TimeEntry"`: `"employeeId"`, `"shiftId" null`, `clock_in timestamptz`,
  `clock_out timestamptz null`, `break_minutes int default 0`,
  `source` (`KIOSK | WEB | MOBILE | MANUAL | AUTO`), `clock_in_lat/lng`,
  `clock_out_lat/lng`, `clock_in_ip`, `photo_url null`,
  `status` (`OPEN | SUBMITTED | APPROVED | REJECTED`),
  `approved_by`, `approved_at`, `edited_by`, `edit_reason`, `auto_closed boolean`.
  Rule: at most one `OPEN` entry per employee (partial unique index).
- `"BreakEntry"` (optional, if breaks are punched): `"timeEntryId"`,
  `started_at`, `ended_at`, `paid boolean default false`.
- `"LeaveType"`: `name`, `paid boolean`, `counts_against_allowance boolean`,
  `color`. Seed per account: Vacation, Sick, Emergency, Unpaid.
- `"LeaveAllowance"`: `"employeeId"`, `"leaveTypeId"`, `year int`,
  `days numeric(5,2)`, `accrual_percent numeric(5,2) null`, `carried_over`.
- `"LeaveRequest"`: `"employeeId"`, `"leaveTypeId"`, `start_date`, `end_date`,
  `half_day boolean`, `days numeric(5,2)`, `reason`, `status`
  (`PENDING | APPROVED | REJECTED | CANCELLED`), `decided_by`, `decided_at`.
- `"PayRule"`: `name`, `kind` (`WEEKDAY | TIME_OF_DAY | HOLIDAY | PROPERTY | OVERTIME`),
  `config jsonb` (e.g. `{ "weekdays": [0] }`, `{ "from": "22:00", "to": "06:00" }`),
  `mode` (`MULTIPLIER | FIXED_RATE`), `value numeric`, `priority int`.
- `"Holiday"`: `date`, `name`, `type` (`REGULAR | SPECIAL`). Seed with the
  Philippine holiday list each year.
- `"PayPeriod"`: `start_date`, `end_date`, `status` (`OPEN | LOCKED | EXPORTED`),
  `locked_by`, `locked_at`. Default semi-monthly (1st-15th, 16th-end).
- `"PayLine"`: one computed row per employee per period, `regular_hours`,
  `overtime_hours`, `night_hours`, `holiday_hours`, `gross numeric`,
  `breakdown jsonb`. Written when a period is locked so history never changes.
- `"StaffNotification"`: `"employeeId"`, `kind`, `payload jsonb`,
  `channel` (`EMAIL | IN_APP`), `status` (`QUEUED | SENT | FAILED`), `sent_at`.
  Doubles as the outbox for schedule publishing.
- `"StaffSettings"` (one row per owner): `require_shift_acceptance`,
  `allow_self_timesheets`, `allow_auto_swaps`, `auto_clockout_time time`,
  `late_grace_minutes int default 5`, `geofence jsonb null`
  (`[{ "propertyId", "lat", "lng", "radius_m" }]`), `ip_allowlist text[]`,
  `kiosk_photo boolean`, `leave_visibility` (`OWN | APPROVED | ALL`),
  `pay_period` (`SEMI_MONTHLY | WEEKLY | MONTHLY`), `ot_daily_hours default 8`.

---

## 4. Features and flows

### 4.1 Schedule builder (`/owner/staff/schedule`)
- Week grid, employees as rows, Manila days as columns; day view for a
  single property; toggle to group by property.
- Click an empty cell to add a shift: quick-entry text box that accepts
  `9-5`, `9a-5p`, `22:00-06:00`, or a template name. Parse in a pure helper
  `lib/staffing/parseShift.ts` with unit tests; an end time before the start
  means the next day.
- Drag a shift to move it; hold Alt/Option to copy. Multi-select with
  Shift-click.
- "Copy last week" and "apply template to selection".
- Open shifts row at the top (no employee); staff can claim them (PICKUP request).
- Overlay on each cell: approved leave (blocks the cell), pending leave
  (striped), unavailability (greyed). Warn, don't block, when scheduling over
  unavailability; block over approved leave.
- Conflict check on save: same employee overlapping shift; over daily or
  weekly hour cap; less than N hours rest between shifts (setting).
- Footer per row: shifts, hours, estimated cost. Footer per day: headcount and
  cost. Cost uses the same pay engine as payroll (section 4.6) in "estimate" mode.
- Changes are `DRAFT` until **Publish**. Publish moves them to `PUBLISHED` and
  queues one summary notification per affected employee (dates changed and new
  times). Show the queue before sending.
- Bonus tie-in: suggest housekeeping shifts from `Booking.checkOut` dates per
  property (the data `app/api/housekeeping/schedule/route.ts` already reads).
- Export: printable view and CSV.

### 4.2 My schedule (staff, `/staff` or a tab on each role's dashboard)
- List and week view of own published shifts; accept button if acceptance is
  required.
- Buttons per shift: request to drop, offer swap to a named colleague.
- Open shifts list with "claim".
- Personal iCal feed `/api/ical/staff/[token]` reusing `ical-generator`,
  protected by a per-employee random token (same approach as property feeds).

### 4.3 Requests (swap, drop, pickup)
- PICKUP: staff claims an open shift -> `PENDING` -> manager approves ->
  `employeeId` set.
- DROP: staff asks to drop -> manager approves -> shift becomes open.
- SWAP: A offers shift to B (optionally for B's shift) -> B accepts
  (`ACCEPTED_BY_PEER`) -> if `allow_auto_swaps` and no conflicts for either
  person, apply immediately as `APPROVED`; otherwise manager approves.
- Every state change notifies the people involved. Managers see a single
  requests inbox (swaps, drops, pickups, leave, timesheet edits).

### 4.4 Time clock
- `POST /api/staff/clock` with `action: in | out | break_start | break_end`.
  Server takes the time (never trust a client time), records IP and optional
  lat/lng, links to the shift that covers now (within a window, e.g. 2h before
  start), and enforces one open entry.
- Checks from `StaffSettings`: geofence distance (haversine) and IP allow-list.
  Reject with a clear message; owners can mark a punch as allowed.
- Kiosk page `/kiosk` for a shared tablet: owner signs it in once (device
  cookie scoped to the owner), staff tap their name and enter a 4-6 digit PIN
  (bcrypt hash, `bcryptjs` is already a dependency), optional photo upload to
  Supabase storage. Rate-limit PIN attempts.
- Late flag: clock-in after `starts_at + late_grace_minutes`.
- Cron `/api/cron/staff-clock` (every 15 min via cron-job.org):
  - auto clock-out open entries past `auto_clockout_time` or shift end + N
    hours, set `auto_closed = true` and flag for review;
  - no-show alert to owner when a published shift started over 15 min ago with
    no entry.
- Replaces `HousekeepingLog`: the housekeeping dashboard calls the clock route
  instead of writing a login row.

### 4.5 Timesheets (`/owner/staff/timesheets`)
- Period picker (pay period). Per employee: scheduled vs actual per day,
  differences highlighted (late, early leave, missing punch, no schedule).
- Manager can edit times with a required reason (audit trail in `edited_by`,
  `edit_reason`).
- "Fill from schedule" for staff who don't clock in.
- Approve one, approve selected, approve all clean rows.
- Staff view: own entries; may add a manual entry if `allow_self_timesheets`;
  approved entries are read-only, corrections are new entries.
- Only `APPROVED` entries count toward payroll.

### 4.6 Pay engine (`lib/staffing/pay.ts`, pure and unit tested)
Input: employee pay settings, approved time entries (or shifts in estimate
mode), pay rules, holidays, settings. Output: hours by bucket and amounts,
with a line-by-line breakdown.
1. Split each entry into minutes, minus unpaid breaks.
2. Tag minutes: regular, overtime (beyond `ot_daily_hours` in a Manila day),
   night (22:00-06:00), rest day, regular holiday, special holiday.
3. Apply rules by priority; per-shift `pay_override` wins.
4. `DAILY` pay: base rate per day worked plus overtime at hourly equivalent
   (rate / 8). `MONTHLY`: fixed per period plus overtime and premiums.
Default Philippine rules to seed (have the owner confirm the current DOLE
rates before relying on them): overtime +25% of hourly rate; night
differential +10% for 10 PM-6 AM; rest day or special non-working day +30%;
regular holiday 200% when worked; overtime on those days stacks on the
holiday rate.

### 4.7 Payroll (`/owner/staff/payroll`)
- List pay periods; open one to see each employee's computed hours and gross.
- Show warnings first: unapproved entries, open entries, auto-closed punches.
- **Lock period** writes `"PayLine"` rows and freezes the period (no edits to
  its time entries afterwards without unlocking).
- Export CSV (employee, hours by bucket, gross) and a printable payslip per
  employee. Deductions (SSS, PhilHealth, Pag-IBIG, tax) are out of scope for
  v1; leave a `deductions jsonb` column for later.
- Optional: post the period total as an expense into the existing Weekly
  Expenses / Bills feature so it appears in owner financials.

### 4.8 Leave (`/owner/staff/leave`, staff "Request time off")
- Staff pick type and dates (half-day option); the form shows remaining balance.
- Manager approves or rejects in the requests inbox; warn if shifts exist in
  the range and offer to turn them into open shifts.
- Balance = allowance + accrued (`accrual_percent` x approved hours) -
  approved days. Show per employee per type for the year.
- Approved leave appears on the schedule. Visibility to other staff follows
  `leave_visibility`.
- Paid leave flows into payroll as hours at the base rate.

### 4.9 Availability
- Staff set weekly recurring availability and one-off unavailable dates.
- Managers can edit on their behalf. Shown on the schedule grid (4.1).

### 4.10 Notifications
- Channel v1: email via `lib/mailer.ts` plus an in-app list (bell) from
  `"StaffNotification"`. ManyChat or SMS can be added later.
- Events: schedule published or changed, shift reminder (each employee picks
  time and days ahead, default 8 PM the day before), request created and
  decided, leave decided, timesheet rejected, late or no-show (to owner),
  new staff welcome with set-password link (reuse the invite flow in
  `app/api/invite-employee`).
- Broadcast: owner writes one message to selected staff or all.
- Reminders are sent by the 15-minute cron reading `"StaffNotification"`
  rows with status `QUEUED` and a send time that has passed.

### 4.11 Reports (`/owner/staff/reports`)
Use `recharts` (already a dependency). Start with: scheduled vs actual hours
and cost by week; hours and pay by employee; overtime by employee; lateness
count; leave taken by type. Every report filters by period and property.

---

## 5. API routes (all check feature flag, session and `owner_id`)

| Route | Roles |
|---|---|
| `GET/POST/PATCH/DELETE /api/owner/staff/shifts` | owners, `can_schedule` |
| `POST /api/owner/staff/shifts/publish` | owners, `can_schedule` |
| `GET/POST /api/owner/staff/templates` | owners, `can_schedule` |
| `GET/PATCH /api/owner/staff/timesheets` | owners, `can_approve_timesheets` |
| `GET/POST /api/owner/staff/payroll` (compute, lock, export) | owners |
| `GET/PATCH /api/owner/staff/requests` | owners, approver flags |
| `GET/PATCH /api/owner/staff/settings` | owners |
| `GET /api/staff/me/shifts`, `/api/staff/me/timesheets` | any staff |
| `POST /api/staff/clock` | any staff, kiosk |
| `POST /api/staff/requests` (pickup, drop, swap, leave) | any staff |
| `GET/PUT /api/staff/me/availability` | any staff |
| `GET /api/ical/staff/[token]` | public, token |
| `GET /api/cron/staff-clock`, `/api/cron/staff-notify` | `CRON_SECRET` |

Add the prefixes to `ROUTE_ROLES` in `lib/roles.ts`. `/api/owner/staff/*`
is already owner-only through `/api/owner`; routes that approver-flag staff
need must live outside `/api/owner` (for example `/api/staff/manage/*`) and
check the flag in the handler.

---

## 6. Build order

1. Migration, feature flag, `Employee.owner_id` backfill, settings row.
2. Shift parser and pay engine as pure modules with tests.
3. Schedule builder (draft, publish, outbox) and My schedule.
4. Time clock (web first, then kiosk and geofence), cron auto clock-out.
5. Timesheets and approval.
6. Payroll periods, lock, CSV export.
7. Leave and availability.
8. Swaps, drops and pickups.
9. Notifications, reminders and iCal feed.
10. Reports; retire `HousekeepingLog`.

Ship each step on its own `feature/staffing-*` branch with a Vercel preview.

## 7. Out of scope for v1
SMS and push delivery, native apps, statutory deductions and payslip tax
calculation, auto-scheduling, Slack, multi-step approval chains.

## Sources (read 2026-12-19)
- https://www.findmyshift.com/tour/employee-scheduling
- https://www.findmyshift.com/tour/time-and-attendance
- https://www.findmyshift.com/tour/reporting-and-payroll
- https://www.findmyshift.com/tour/time-off-management
- https://www.findmyshift.com/tour/reminders-and-notifications
- https://www.findmyshift.com/help (permission levels, swaps, shift acceptance,
  timesheet locking, overtime overrides)
