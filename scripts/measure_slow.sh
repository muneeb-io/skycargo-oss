#!/usr/bin/env bash
# Slow-network first-load benchmark: downloads the page HTML and every
# referenced initial asset at a throttled 40 KB/s (typical slow 3G),
# then reports total transfer time. Usage: measure_slow.sh <port>
set -eu
PORT=${1:-3000}
BASE="http://localhost:$PORT"
RATE="--limit-rate 40K"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

t_html=$(curl -s $RATE -o "$TMP/index.html" -w "%{time_total}" "$BASE/")
# collect initial asset refs from HTML
rg -o '/_next/static/[^"]+?\.(js|css)' "$TMP/index.html" | sort -u > "$TMP/assets.txt"
total_t=0
count=0
while read -r a; do
  url="$BASE$a"
  t=$(curl -s $RATE -o /dev/null -w "%{time_total}" "$url")
  total_t=$(python3 -c "print($total_t + $t)")
  count=$((count+1))
done < "$TMP/assets.txt"
python3 -c "
print(f'port $PORT: HTML {float('$t_html'):.1f}s + $count assets -> TOTAL serial {float('$total_t'):.1f}s at 40KB/s')
"
