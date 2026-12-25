#!/usr/bin/env bash
# Run every suite in scripts/ci/suites.tsv, keep one log each in reports/, and fail if any failed.
# A failing suite never hides the ones after it. CI_JOBS sets how many run at once (default 1).
set -uo pipefail
cd "$(dirname "$0")/../.."
mkdir -p reports
rm -f reports/failed-suites.txt

run_one() {
  local name="${1%%$'\t'*}" command="${1#*$'\t'}" started=$SECONDS
  if bash -c "$command" >"reports/$name.log" 2>&1; then
    echo "ok   $name ($((SECONDS - started))s)"
  else
    echo "FAIL $name ($((SECONDS - started))s)"
    echo "$name" >>reports/failed-suites.txt
  fi
}
export -f run_one

grep -v '^[[:space:]]*$' scripts/ci/suites.tsv | tr '\n' '\0' |
  xargs -0 -n 1 -P "${CI_JOBS:-1}" bash -c 'run_one "$1"' _

if [ -s reports/failed-suites.txt ]; then
  while read -r name; do
    echo "===== $name"
    # In a long TAP log the failing test is far above the end: show it first.
    grep -nE '^ *not ok ' -A 40 "reports/$name.log" | head -n 400
    echo "----- end of the log"
    tail -n 60 "reports/$name.log"
  done <reports/failed-suites.txt
  echo "Test suites failed: $(sort reports/failed-suites.txt | paste -sd ' ')"
  exit 1
fi
