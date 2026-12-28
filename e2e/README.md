# End-to-end suites

Plain Node scripts that run the **built** app against a mock Supabase
(`mock-supabase.mjs`, port 54321) and drive Chrome with Playwright. Each check
prints `PASS` or `FAIL`; `run.sh` runs every suite with the mock settings it
needs and prints a count per suite.

## Run

```bash
# 1. Build the app against the mock (from the repo root)
NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=mock \
  SUPABASE_SERVICE_ROLE_KEY=mock npx next build

# 2. Run the suites (Git Bash on Windows, or any bash)
cd e2e && npm install && bash run.sh
```

Chrome is expected at `C:/Program Files/Google/Chrome/Application/chrome.exe`;
set `CHROME_PATH` for another location. The app runs on port 3917.

The secrets in `run.sh` (`integrio-dev-secret`, the bot and cron keys) are
test-only values. In production the app refuses to start without its own
`JWT_SECRET`.

## Mock settings

| Variable | Effect |
| --- | --- |
| `ADDON=1` | Add-on tables present; filters (`gte`, `not` …) applied |
| `NOTABLES=1` | Add-on tables missing (migration not run) |
| `NOCOLS=1` | Feature columns missing on `User` |
| `CAL=1` | Extra same-day and night stays for the calendar suite |
| `MAXROWS=n` | A read returns at most n rows, like PostgREST's max-rows |
| `MANY=n` | n extra ₱1 payments, to go past the 1000-row limit |

`icalsync.mjs` runs with `icalpre.mjs` preloaded into the app, which routes
`https://www.airbnb.com/calendar/ical/itest-*` to a local feed server; every
other check in the iCal fetch (allowed hosts, public addresses, redirects) is
the real one.

## Suites

| Suite | Covers |
| --- | --- |
| `sec-p1`, `sec-data`, `sec-invite` | Auth, data isolation between accounts, invites |
| `adminux` | Platform admin pages |
| `addons`, `money`, `addons-nomigration` | POS and banquets, money totals, setup without the migration |
| `inventory`, `inventory-nomigration` | Inventory add-on |
| `staffing`, `staffing-nomigration` | Staffing add-on |
| `bookform`, `clashui`, `core`, `nightclean` | Booking form, clash warnings, clash rule, payments, night cleaning |
| `loaderr`, `look`, `feat`, `nav` | Load errors, layout, skeletons and pagination, navigation |
| `props`, `profile`, `commtoggle`, `icalflash` | Units, profile, commission toggle, iCal switch |
| `cal` | Calendar month and week views |
| `rowcap` | Lists past Supabase's 1000-row limit |
| `icalsync` | iCal import end to end |
