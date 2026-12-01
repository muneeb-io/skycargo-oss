#!/bin/bash
# Rebuild download/ deliverables + create git patch for the user's repo
set -e
P=/home/z/my-project
DL=$P/download
AS=$P/assets-shots
SHOTS="01-login.png 02-dashboard.png 03-full-awb.png 04-flights.png 05-live-tracking.png 06-reports.png 07-awb-iata600a.png"

mkdir -p "$DL"
# 1. persistent -> download
for f in $SHOTS; do cp "$AS/$f" "$DL/$f"; done

# 2. optimize (resize 1440 + png optimize) + badge patch via existing script
cd "$P" && python3 scripts/prep_screenshots.py

# 3. quantize (256 colors)
python3 scripts/quantize_shots.py

# 4. sync quantized files into package + rebuild zips
for f in $SHOTS; do cp "$DL/$f" "$P/download/repo-update/docs/screenshots/$f"; done
cd "$DL" && rm -f repo-update-screenshots.zip skycargo-screenshots.zip
cd "$DL/repo-update" && zip -qr ../repo-update-screenshots.zip README.md docs
cd "$DL" && zip -qj skycargo-screenshots.zip $SHOTS

# 5. build patch on top of origin/main
rm -rf /tmp/patchbuild && git clone -q "$P/.git" /tmp/patchbuild
cd /tmp/patchbuild
git fetch -q https://github.com/muneeb-io/skycargo-oss.git main && git checkout -q -B build FETCH_HEAD
mkdir -p docs/screenshots
for f in $SHOTS; do cp "$DL/$f" "docs/screenshots/$f"; done
cp "$DL/repo-update/README.md" README.md
git add docs/screenshots README.md
git -c user.name="M. Muneeb" -c user.email="219243892+muneeb-io@users.noreply.github.com" \
  commit -q -m "docs: add product screenshots to README"
git format-patch --binary --stdout FETCH_HEAD..HEAD > "$DL/screenshots.patch"
echo "PATCH: $(du -h "$DL/screenshots.patch" | cut -f1)"

# 6. end-to-end test: fresh clone from GitHub + git am
rm -rf /tmp/amtest && git clone -q https://github.com/muneeb-io/skycargo-oss.git /tmp/amtest
cd /tmp/amtest
if git am "$DL/screenshots.patch" > /tmp/am.log 2>&1; then
  echo "GIT-AM: OK"
  echo "  head: $(git log --oneline -1)"
  echo "  images: $(ls docs/screenshots | wc -l) files, $(du -sh docs/screenshots | cut -f1)"
  grep -c "📸 Screenshots" README.md | xargs echo "  README section markers:"
else
  echo "GIT-AM: FAILED"; cat /tmp/am.log; exit 1
fi
echo "=== FINAL download/ ==="; ls -la "$DL"
