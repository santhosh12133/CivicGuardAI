#!/usr/bin/env bash
# Proves that the newest backup can be restored: restores it into a separate, temporary database, compares it
# with the live one, deletes it again, and records the result (portal: City records > Rules and rain). The live data is
# only read. Installed by setup-server.sh to run on the 2nd of January, April, July and October.
#   sudo /opt/civicfix/deploy/restore-test.sh [path/to/backup.dump]
set -uo pipefail

APP_DIR="${APP_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/civicfix}"
MAX_AGE_HOURS="${MAX_AGE_HOURS:-49}"   # a daily backup that is older means that the backup job stopped
TEST_DB="civicfix_restore_test"
# What must be there. Other tables are counted as well.
NEEDED="users issues issue_updates photos audit_log"
COMPOSE=(docker compose)
cd "$APP_DIR" || exit 1
exec 9> /tmp/civicfix-restore-test.lock
flock -n 9 || { echo "A restore test is already running"; exit 1; }

db() { "${COMPOSE[@]}" exec -T civicfix-db "$@"; }
sql() { db psql -U civicfix -d "$1" -v ON_ERROR_STOP=1 -tAqc "$2" < /dev/null; }
drop_test_db() { sql postgres "DROP DATABASE IF EXISTS $TEST_DB WITH (FORCE)" >/dev/null 2>&1; }

DUMP="${1:-$(ls -1t "$BACKUP_DIR"/db-*.dump 2>/dev/null | head -1)}"
STARTED=$(date +%s)
BACKUP_AT="NULL"
COUNTS='{}'

finish() {  # finish true|false MESSAGE
  local ok="$1" message="$2" name
  name=$(basename "${DUMP:-none}")
  drop_test_db
  # Passed as variables, so that nothing in them can be read as SQL.
  printf "INSERT INTO restore_tests (backup, backup_at, ok, message, counts, seconds, created_at) VALUES (:'name', %s, :ok, :'message', :'counts'::jsonb, %s, now());\n" \
    "$BACKUP_AT" "$(( $(date +%s) - STARTED ))" \
    | db psql -U civicfix -d civicfix -v ON_ERROR_STOP=1 -q -v name="$name" -v ok="$ok" -v message="$message" -v counts="$COUNTS" \
    || echo "The result could not be recorded in the database" >&2
  if [ "$ok" = true ]; then echo "Restore test passed: $name. $message"; exit 0; fi
  echo "RESTORE TEST FAILED: $name. $message" >&2
  exit 1
}

[ -n "$DUMP" ] && [ -s "$DUMP" ] || finish false "There is no backup in $BACKUP_DIR."
MADE=$(stat -c %Y "$DUMP")
BACKUP_AT="to_timestamp($MADE)"
if [ $# -eq 0 ] && [ $(( (STARTED - MADE) / 3600 )) -ge "$MAX_AGE_HOURS" ]; then
  finish false "The newest backup is $(( (STARTED - MADE) / 3600 )) hours old. The daily backup job has stopped."
fi

drop_test_db
sql postgres "CREATE DATABASE $TEST_DB" >/dev/null || finish false "Could not create the temporary database."
ERRORS=$(db pg_restore -U civicfix -d "$TEST_DB" --no-owner --exit-on-error < "$DUMP" 2>&1 >/dev/null) \
  || finish false "The backup could not be restored: $(printf '%s' "$ERRORS" | tail -1 | cut -c1-300)"

COUNT_ALL="SELECT COALESCE(json_object_agg(t, n), '{}') FROM (SELECT table_name AS t, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I', table_name), false, true, '')))[1]::text::bigint AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE') x"
COUNTS=$(sql "$TEST_DB" "$COUNT_ALL") || finish false "The restored copy could not be read."
[ -n "$COUNTS" ] || COUNTS='{}'
for table in $NEEDED; do
  [ "$(sql "$TEST_DB" "SELECT to_regclass('public.$table') IS NOT NULL")" = t ] || finish false "The table \"$table\" is missing in the backup."
done
# The live data can only have grown a little since the backup. An empty or much smaller copy is a bad backup.
LIVE=$(sql civicfix "SELECT count(*) FROM issues WHERE created_at < to_timestamp($MADE) - interval '1 minute'") || finish false "The live database could not be read."
COPY=$(sql "$TEST_DB" "SELECT count(*) FROM issues")
[ "$COPY" -ge $(( LIVE * 95 / 100 )) ] || finish false "The copy has $COPY issues, the live database had $LIVE at that time."
# Photos are the largest part: read one back in full.
[ "$(sql "$TEST_DB" "SELECT count(*) FROM (SELECT length(data) FROM photos ORDER BY created_at DESC LIMIT 20) x WHERE length IS NULL")" = 0 ] \
  || finish false "Photos in the copy could not be read."
finish true "$COPY issues and $(sql "$TEST_DB" "SELECT count(*) FROM photos") photos came back."
