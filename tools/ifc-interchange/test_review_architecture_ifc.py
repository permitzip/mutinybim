"""Moved to packages/bim-ifc-witness/interchange/test_review_architecture_ifc.py. This shim keeps the old command working."""
import runpy
import sys
from pathlib import Path

target = Path(__file__).resolve().parents[2] / "packages" / "bim-ifc-witness" / "interchange" / "test_review_architecture_ifc.py"
sys.path.insert(0, str(target.parent))
sys.argv[0] = str(target)
globals().update((k, v) for k, v in runpy.run_path(str(target), run_name=__name__).items() if not k.startswith("__"))
