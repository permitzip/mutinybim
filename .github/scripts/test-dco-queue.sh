#!/usr/bin/env bash
# Synthetic snapshots from before and after listing the commits of one PR.
set -euo pipefail
before='{"total":2,"head":"b"}'
one='{"sha":"a","parents":[{}],"commit":{"author":{"email":"x@example.org"},"message":"Example"}}'
merge='{"sha":"b","parents":[{},{}]}'
both="[$one,$merge]"

filter() {
  jq -ce --argjson before "$before" --argjson after "$2" -f .github/scripts/dco-queue.jq <<< "$1"
}
refuse() {
  if filter "$2" "$3" >/dev/null 2>&1; then
    echo "Expected the sign-off check to refuse $1." >&2
    exit 1
  fi
}

# An unsigned merge is included for completeness, then excluded from DCO.
test "$(filter "$both" "$before")" = "[$one]"
refuse "an empty list" '[]' "$before"
refuse "a short page that includes the head" "[$merge]" "$before"
refuse "a repeated page" "[$merge,$merge]" "$before"
refuse "missing author details" "[{\"sha\":\"a\",\"parents\":[]},$merge]" "$before"
refuse "a missing head" "[$one,{\"sha\":\"c\",\"parents\":[]}]" "$before"
refuse "a changed head with the same count" "$both" '{"total":2,"head":"c"}'
refuse "a changed count" "$both" '{"total":3,"head":"b"}'
