#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Station 9 heavy tier: compile the public export to epJSON, size it with EnergyPlus 26.1, check against expected.json.
#
#   bash benchmarks/station-9/heavy/energyplus/run.sh [out-dir] [--dry-run]
#
# Run from the repository root, with node_modules installed (npm ci) and Node 22.
# --dry-run compiles and checks the epJSON only: no download, no EnergyPlus. It works on any OS.
# A full run needs Linux x86_64. It downloads the pinned EnergyPlus release once (about 200 MB) into
# $EPLUS_DIR (default .cache/eplus-26.1.0 in the home folder) and checks its sha256 first. Outputs go to out-dir
# (default $TMPDIR/station9-heavy).
# Writes out-dir/results.json. Exit codes: as check.py (0 ok or as recorded, 1 fail, 2 known gap now passes, 3 setup error).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"
OUT=""
DRY=0
for a in "$@"; do
  case "$a" in
    --dry-run) DRY=1 ;;
    *) OUT="$a" ;;
  esac
done
OUT="${OUT:-${TMPDIR:-/tmp}/station9-heavy}"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"

cd "$ROOT"
[ -d node_modules ] || { echo "SETUP ERROR: node_modules missing; run npm ci first" >&2; exit 3; }
node --version
echo "== compile"
# Clear this job's outputs first: a compile that crashes (Node exits 1 on an uncaught error, the same code as a failed
# validator) must leave nothing for check.py to pass on. Only these names are removed from out-dir.
rm -f "$OUT/compile-summary.json" "$OUT/station9.epJSON" "$OUT/results.json"
node node_modules/tsx/dist/cli.mjs "$HERE/compile.mts" "$OUT" || { rc=$?; [ $rc -eq 1 ] || exit 3; }
[ -f "$OUT/compile-summary.json" ] && [ -f "$OUT/station9.epJSON" ] || { echo "SETUP ERROR: the compile wrote no summary or epJSON" >&2; exit 3; }

if [ $DRY -eq 1 ]; then
  python3 "$HERE/check.py" "$OUT" --compile-only --json "$OUT/results.json"
  exit $?
fi

if [ "$(uname -s)-$(uname -m)" != "Linux-x86_64" ]; then
  echo "SETUP ERROR: the EnergyPlus step needs Linux x86_64 (this is $(uname -s)-$(uname -m)); use --dry-run here" >&2
  exit 3
fi

read_version() { python3 -c "import json,sys;print(json.load(open('$HERE/versions.json'))['energyplus'][sys.argv[1]])" "$1"; }
URL="$(read_version url)"
SHA="$(read_version sha256)"
LINE="$(read_version versionLine)"
EPLUS_DIR="${EPLUS_DIR:-$HOME/.cache/eplus-26.1.0}"
if [ ! -x "$EPLUS_DIR/energyplus" ]; then
  echo "== fetch EnergyPlus (pinned)"
  mkdir -p "$EPLUS_DIR"
  curl -fsSL -o "$EPLUS_DIR/ep.tgz" "$URL"
  echo "$SHA  $EPLUS_DIR/ep.tgz" | sha256sum -c - || { echo "SETUP ERROR: EnergyPlus sha256 mismatch" >&2; exit 3; }
  tar -xzf "$EPLUS_DIR/ep.tgz" -C "$EPLUS_DIR" --strip-components=1
  rm "$EPLUS_DIR/ep.tgz"
fi
"$EPLUS_DIR/energyplus" --version | grep -qF "${LINE#EnergyPlus, }" || { echo "SETUP ERROR: not the pinned EnergyPlus" >&2; exit 3; }

echo "== EnergyPlus sizing run (-D)"
rm -f "$OUT"/eplusout.* "$OUT/eplus.log"
( cd "$OUT" && timeout 3600 "$EPLUS_DIR/energyplus" -D -d "$OUT" "$OUT/station9.epJSON" > "$OUT/eplus.log" 2>&1 ) || true
tail -1 "$OUT/eplusout.end" 2>/dev/null || true
python3 "$HERE/check.py" "$OUT" --json "$OUT/results.json"
