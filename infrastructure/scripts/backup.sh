#!/bin/bash
# Backup of both databases and the plan files. Runs inside the "backup" container.
#
#   backup.sh once          one backup, now
#   backup.sh every-night   one now and then one each night, at 2:00
#   backup.sh check FILE    restores a backup in a temporary database and counts its rows
set -euo pipefail

DATABASES=(electridom electridom_plans)
FOLDER=/backups

backup() {
  local name target
  name="$(date +%Y-%m-%d-%H%M%S)"
  target="$FOLDER/.$name"
  rm -rf "$target"
  mkdir -p "$target"
  for database in "${DATABASES[@]}"; do
    pg_dump -Fc "$database" > "$target/$database.dump"
    # A file cut halfway cannot be listed
    pg_restore -l "$target/$database.dump" > /dev/null
  done
  tar -C /files -czf "$target/files.tar.gz" .
  # The name without the dot tells it is complete
  mv "$target" "$FOLDER/$name"
  echo "$(date -Is) backup ready: $name ($(du -sh "$FOLDER/$name" | cut -f1))"
  find "$FOLDER" -mindepth 1 -maxdepth 1 -type d -name '20??-??-??-??????' \
    -mtime "+${BACKUP_DAYS:-14}" -print -exec rm -rf {} +
}

check() {
  local source="$FOLDER/$1" database scratch
  for database in "${DATABASES[@]}"; do
    scratch="check_$$_$database"
    createdb "$scratch"
    if pg_restore -d "$scratch" --no-owner --exit-on-error "$source/$database.dump"; then
      echo "$database: $(psql -d "$scratch" -tAc \
        "select sum((xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', schemaname, tablename), false, true, '')))[1]::text::int) from pg_tables where schemaname = 'public' and tablename <> 'spatial_ref_sys'") rows"
      dropdb "$scratch"
    else
      dropdb "$scratch"
      echo "$database: this backup cannot be restored" >&2
      return 1
    fi
  done
  tar -tzf "$source/files.tar.gz" > /dev/null
  echo "files: ok"
}

case "${1:-}" in
  once) backup ;;
  check) check "${2:?which backup?}" ;;
  every-night)
    while true; do
      backup || echo "$(date -Is) THE BACKUP FAILED" >&2
      sleep "$(($(date -d 'tomorrow 02:00' +%s) - $(date +%s)))"
    done
    ;;
  *)
    echo "Use: backup.sh once | every-night | check FILE" >&2
    exit 1
    ;;
esac
