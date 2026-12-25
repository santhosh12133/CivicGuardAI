#!/usr/bin/env bash
# Packs all records in open formats (CSV, JPEG, text) for the city: at the end of a contract, or on request.
# CivicFix keeps running, and nothing is changed or deleted. Who made a copy and when is in the activity log.
#   sudo /opt/civicfix/deploy/hand-over-data.sh [folder for the archive, default: /var/backups/civicfix]
# The archive has addresses and photos: hand it over in person or over an encrypted connection, then delete it here.
set -euo pipefail
umask 077

APP_DIR="${APP_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
TARGET="$(realpath -m "${1:-/var/backups/civicfix}")"
NAME="civicfix-records-$(date +%Y-%m-%d-%H%M)"
cd "$APP_DIR"
mkdir -p "$TARGET"
WORK=$(mktemp -d "$TARGET/.hand-over-XXXXXX")
trap 'rm -rf "$WORK"' EXIT
mkdir "$WORK/$NAME"
docker compose run --rm -T --no-deps --user 0:0 -v "$WORK/$NAME:/out" civicfix-api node scripts/hand-over-data.js /out < /dev/null
tar -C "$WORK" -czf "$TARGET/$NAME.tar.gz" "$NAME"
echo "Written: $TARGET/$NAME.tar.gz ($(du -h "$TARGET/$NAME.tar.gz" | cut -f1))"
