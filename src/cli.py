#!/usr/bin/env python3
"""
ReceiptFlow Reconcile CLI
Cloud Dynasty — Beyond Boundaries. Beyond Time.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

# Ensure package import when run as script
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.engine import load_demo_expenses, load_demo_projects, process_file, run_demo
from src.normalizer import normalize_receipt


def main() -> int:
    parser = argparse.ArgumentParser(
        description="ReceiptFlow Reconcile — Cross-channel receipt normalization & matching (Cloud Dynasty)"
    )
    sub = parser.add_subparsers(dest="cmd", required=True)

    demo = sub.add_parser("demo", help="Run end-to-end demo with sample multi-channel receipts")
    demo.add_argument("--out", type=Path, default=None, help="Output directory")

    norm = sub.add_parser("normalize", help="Normalize a single receipt file")
    norm.add_argument("path", type=Path)

    match = sub.add_parser("match", help="Normalize + match a receipt against demo expenses")
    match.add_argument("path", type=Path)

    args = parser.parse_args()

    if args.cmd == "demo":
        summary = run_demo(args.out)
        print(json.dumps(summary, indent=2, default=str))
        return 0

    if args.cmd == "normalize":
        rec = normalize_receipt(args.path)
        print(rec.model_dump_json(indent=2))
        return 0

    if args.cmd == "match":
        expenses = load_demo_expenses()
        projects = load_demo_projects()
        rec = process_file(args.path, expenses, projects)
        print(rec.model_dump_json(indent=2))
        return 0

    return 1


if __name__ == "__main__":
    raise SystemExit(main())