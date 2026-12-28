#!/bin/bash
# End-to-end suites: builds nothing; starts the built app (npx next build first) against the
# mock Supabase in this folder and runs every suite with its mock settings.
#   cd e2e && npm install && bash run.sh          (Chrome at CHROME_PATH, default Windows path)
H="$(cd "$(dirname "$0")" && pwd)"; P="$(cd "$H/.." && pwd)"
HW="$(cd "$H" && (pwd -W 2>/dev/null || pwd))"; HURL="file://$([[ $HW == /* ]] || echo /)$HW"
kill_ports() { for port in ${1//,/ }; do
  if command -v powershell >/dev/null 2>&1; then powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id \$_.OwningProcess -Force -Confirm:\$false }";
  else lsof -ti tcp:$port | xargs -r kill -9; fi; done; }
start_app() { kill_ports 3917; (cd "$P" && env JWT_SECRET=integrio-dev-secret MAIL_LOG_FILE=$H/mail.log NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=mock SUPABASE_SERVICE_ROLE_KEY=mock "$@" npx next start -p 3917 > $H/next.log 2>&1 &); sleep 8; }
run() { kill_ports 54321; (cd $H && env $1 node mock-supabase.mjs > $H/m.log 2>&1 &); sleep 1.5; out=$(cd $H && MAIL_LOG=$H/mail.log MAIL_LOG_FILE=$H/mail.log node $2 $3 2>&1); p=$(echo "$out" | grep -c "^PASS"); f=$(echo "$out" | grep -c "^FAIL"); echo "$2 $3: $p pass, $f fail"; echo "$out" | grep "^FAIL"; [ $p -eq 0 ] && echo "$out" | tail -4; }
start_app BOT_SERVICE_KEY=bot-key-for-tests-0123456789 BOT_OWNER_ID=owner-1 CRON_SECRET=cron-secret-for-tests
run "ADDON=1" sec-p1.mjs
run "ADDON=1" sec-data.mjs
run "X=1" sec-invite.mjs
run "ADDON=1" adminux.mjs
run "ADDON=1" addons.mjs
run "ADDON=1" money.mjs
run "ADDON=1" inventory.mjs
run "ADDON=1" staffing.mjs
run "ADDON=1 NOTABLES=1" inventory-nomigration.mjs
run "ADDON=1 NOTABLES=1" addons-nomigration.mjs
run "ADDON=1 NOTABLES=1" staffing-nomigration.mjs
run "ADDON=1 NOCOLS=1" adminux.mjs nocols
run "ADDON=1 NOCOLS=1" staffing-nomigration.mjs nocols
run "ADDON=1 NOCOLS=1" inventory-nomigration.mjs nocols
run "ADDON=1 NOCOLS=1" addons-nomigration.mjs nocols
run "ADDON=1" bookform.mjs
run "ADDON=1" loaderr.mjs
run "ADDON=1" look.mjs
run "ADDON=1" clashui.mjs
run "X=1" nav.mjs
run "X=1" commtoggle.mjs
run "X=1" feat.mjs
run "X=1" icalflash.mjs
run "X=1" props.mjs
run "X=1" profile.mjs
run "CAL=1" cal.mjs
start_app CRON_SECRET=
export MODE=nokeys; run "ADDON=1" sec-p1.mjs
kill_ports 3917,54321
start_app TZ=UTC BOT_SERVICE_KEY=bot-key-for-tests-0123456789 BOT_OWNER_ID=owner-1 CRON_SECRET=cron-secret-for-tests
run "ADDON=1" core.mjs
run "ADDON=1" nightclean.mjs
run "ADDON=1" schedule.mjs
run "ADDON=1" clock.mjs
run "ADDON=1 MAXROWS=1000 MANY=1500" rowcap.mjs
start_app CRON_SECRET=cron-secret-for-tests NODE_OPTIONS=--import=$HURL/icalpre.mjs
run "ADDON=1" icalsync.mjs
kill_ports 3917; kill_ports 54321
