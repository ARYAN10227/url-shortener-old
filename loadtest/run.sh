#!/bin/bash
# Usage: ./run.sh /path/to/url-shortener-old     Uses its own ports and a temp folder; touches no other database.
set -euo pipefail
APP=$(cd "$1" && pwd); HERE=$(cd "$(dirname "$0")" && pwd); T=$(mktemp -d); mkdir "$T/db"; PIDS=()
trap 'kill "${PIDS[@]}" 2>/dev/null || true; wait 2>/dev/null || true; rm -rf "$T"' EXIT
mongod --dbpath "$T/db" --port 27217 --bind_ip 127.0.0.1 --quiet > "$T/mongo.log" 2>&1 & PIDS+=($!)
redis-server --port 6479 --bind 127.0.0.1 --save "" --dir "$T" > "$T/redis.log" 2>&1 & PIDS+=($!)
sleep 4
(cd "$APP" && exec env PORT=3900 NODE_ENV=production JWT_SECRET=bench-only MONGODB_URI=mongodb://127.0.0.1:27217/bench REDIS_URL=redis://127.0.0.1:6479 node src/app.js) > "$T/app.log" 2>&1 & PIDS+=($!)
sleep 3
RUNS=${RUNS:-500:20 1000:20 3000:20}
for a in $RUNS; do node "$HERE/bench.mjs" "${a%:*}" "${a#*:}" || { tail "$T/app.log"; exit 1; }; done
