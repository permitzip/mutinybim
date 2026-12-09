# SPDX-License-Identifier: Apache-2.0
"""A crashed compile must not pass on the last run's outputs. Standard library only; needs npm ci.

  python3 benchmarks/station-9/heavy/energyplus/test-run.py        (from the repository root, about 15 s)

1. A normal `run.sh --dry-run` into a temporary out-dir: exit 0, and it leaves compile-summary.json and
   station9.epJSON behind.
2. The same out-dir again, with Node made to crash before the compile runs (an --import that throws, exit 1, the
   same code as a failed validator): run.sh must exit 3 and leave no compile summary, not pass on the stale files.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import subprocess
import sys

ROOT = Path.cwd()
RUN = ROOT / "benchmarks/station-9/heavy/energyplus/run.sh"
if not (ROOT / "node_modules").is_dir():
    sys.exit("run from the repository root after npm ci")
failures = 0


def check(name, ok, detail=""):
    global failures
    failures += not ok
    print(f"{'ok  ' if ok else 'FAIL'} {name}" + (f": {detail}" if not ok and detail else ""))


with TemporaryDirectory() as d:
    out = Path(d) / "out"
    p = subprocess.run(["bash", str(RUN), str(out), "--dry-run"], capture_output=True, text=True)
    check("a normal dry run passes and leaves its outputs", p.returncode == 0 and (out / "compile-summary.json").exists(), f"exit {p.returncode}")
    env = {**os.environ, "NODE_OPTIONS": "--import=data:text/javascript,throw new Error('compile crashed')"}
    p = subprocess.run(["bash", str(RUN), str(out), "--dry-run"], capture_output=True, text=True, env=env)
    check("a crashed compile exits 3", p.returncode == 3, f"exit {p.returncode}")
    check("the crash's reason is the missing summary", "wrote no summary" in p.stderr, p.stderr[-200:])
    check("no stale compile summary is left", not (out / "compile-summary.json").exists())

print("\nall run.sh cases behave as expected" if not failures else f"\n{failures} run.sh case(s) misbehaved")
sys.exit(1 if failures else 0)
