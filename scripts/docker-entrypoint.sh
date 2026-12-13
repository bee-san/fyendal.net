#!/bin/sh
# Starts Fyendal. With no DATABASE_URL it also runs Postgres in this container
# and keeps everything in $DATA_DIR: mount a volume there, or accounts and
# decks are lost when the container is replaced.
set -eu

if [ "$(id -u)" = 0 ]; then
  AS_NODE="su-exec node:node"
else
  AS_NODE=""
fi

if [ -n "${DATABASE_URL:-}" ]; then
  exec $AS_NODE node dist/index.js
fi

DATA_DIR="${DATA_DIR:-${RAILWAY_VOLUME_MOUNT_PATH:-/data}}"
PGDATA="$DATA_DIR/postgres"
PG_BIN="${PG_BIN:?PG_BIN must name the Postgres binaries}"

mkdir -p "$DATA_DIR"
if [ "$(id -u)" = 0 ]; then chown node:node "$DATA_DIR"; fi
if ! grep -qs " $DATA_DIR " /proc/mounts; then
  echo "fyendal: $DATA_DIR is not a volume; its data is lost when this container is replaced" >&2
fi

if [ ! -s "$PGDATA/PG_VERSION" ]; then
  echo "fyendal: creating the database in $PGDATA"
  $AS_NODE "$PG_BIN/initdb" -D "$PGDATA" -U fyendal --auth=trust --encoding=UTF8 --no-locale >/dev/null
fi
# Only this container uses the data, so a lock file left by a killed one is stale.
rm -f "$PGDATA/postmaster.pid"
$AS_NODE "$PG_BIN/pg_ctl" -D "$PGDATA" -l "$DATA_DIR/postgres.log" -w \
  -o "-c listen_addresses=127.0.0.1 -k /tmp" start >/dev/null
if ! $AS_NODE "$PG_BIN/psql" -h 127.0.0.1 -U fyendal -d postgres -tAc \
  "SELECT 1 FROM pg_database WHERE datname = 'fyendal'" | grep -q 1; then
  $AS_NODE "$PG_BIN/createdb" -h 127.0.0.1 -U fyendal fyendal
fi
export DATABASE_URL="postgres://fyendal@127.0.0.1:5432/fyendal"

$AS_NODE node dist/index.js &
server=$!
trap 'kill -TERM "$server" 2>/dev/null || true' TERM INT
status=0
wait "$server" || status=$?
# A trapped signal ends the first wait early; wait for the server itself.
while kill -0 "$server" 2>/dev/null; do wait "$server" || status=$?; done
$AS_NODE "$PG_BIN/pg_ctl" -D "$PGDATA" -m fast -w stop >/dev/null || true
exit "$status"
