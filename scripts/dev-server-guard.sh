#!/usr/bin/env sh
# Sandbox helper: ensure the production standalone server is listening on
# :3000 (sandboxes recycle processes between tool calls). Idempotent.
cd /home/z/my-project || exit 1
if curl -s -o /dev/null --max-time 2 http://localhost:3000/api; then
  exit 0
fi
SECRET=$(rg -o 'AUTH_SECRET="[^"]*"' .env 2>/dev/null | cut -d'"' -f2)
nohup env DEMO_AUTH=1 NODE_ENV=production PORT=3000 \
  DATABASE_URL="file:/home/z/my-project/db/custom.db" \
  AUTH_SECRET="$SECRET" \
  node .next/standalone/server.js >> server.log 2>&1 < /dev/null &
# wait until it answers
i=0
while [ $i -lt 40 ]; do
  if curl -s -o /dev/null --max-time 2 http://localhost:3000/api; then
    exit 0
  fi
  i=$((i + 1))
  sleep 0.5
done
echo "server failed to start" >&2
exit 1
