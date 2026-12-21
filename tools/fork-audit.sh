#!/bin/bash
# game-fx: fork conflict-surface audit.
#
# Metric per FORK-ROADMAP upgrade discipline: after each upgrade, the number
# of files where fork commits and upstream changes overlap must stay within
# 5% of the files the fork's engine commits touch. Over budget means the
# scattered in-place customizations must converge into src/fork/.
#
# Usage: tools/fork-audit.sh [upstream-ref]   (default: v1.3.18.7, i.e. a
# no-op baseline check that reports the fork's own footprint)
set -euo pipefail

cd "$(dirname "$0")/.."
BASE_TAG="v1.3.18.7"
UPSTREAM="${1:-$BASE_TAG}"

# Fork engine commits: those touching engine paths since the fork point.
# data/ is included: pref.xml defaults and shipped extensions are fork
# customizations on upstream-active files and real rebase conflict sources.
FORK_FILES=$(git diff --name-only "$BASE_TAG"...HEAD -- src laf data cmake CMakeLists.txt |
  grep -v '^src/fork/' | sort -u || true)
FORK_COUNT=$(printf '%s' "$FORK_FILES" | grep -c . || true)

# Upstream delta since the fork point.
UP_FILES=$(git diff --name-only "$BASE_TAG"..."$UPSTREAM" -- src laf data cmake CMakeLists.txt |
  sort -u || true)
UP_COUNT=$(printf '%s' "$UP_FILES" | grep -c . || true)

# Conflict surface: files touched by both sides.
OVERLAP=$(printf '%s\n%s\n' "$FORK_FILES" "$UP_FILES" | sort | uniq -d || true)
OVERLAP_COUNT=$(printf '%s' "$OVERLAP" | grep -c . || true)

# Budget: 5% of the fork's own engine footprint, at least 1 file of slack.
BUDGET=$(( FORK_COUNT / 20 + 1 ))

echo "fork engine files touched : $FORK_COUNT"
echo "upstream files changed    : $UP_COUNT  (vs $UPSTREAM)"
echo "conflict surface          : $OVERLAP_COUNT  (budget <= $BUDGET)"
[ -n "$OVERLAP" ] && printf '%s\n' "$OVERLAP" | sed 's/^/  conflict: /'

if [ "$OVERLAP_COUNT" -le "$BUDGET" ]; then
  echo "PASS"
else
  echo "FAIL: converge scattered customizations into src/fork/ before the next upgrade"
  exit 1
fi
