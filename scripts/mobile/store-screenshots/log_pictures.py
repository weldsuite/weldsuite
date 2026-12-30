#!/usr/bin/env python3
"""Prints a run's pictures in its log as base64, for a checkout that can't
download the run's artifact:

    python3 log_pictures.py out [device]    # prints them
    python3 log_pictures.py --read log dir  # saves them from a downloaded log
"""
import base64
import re
import sys
from pathlib import Path

if sys.argv[1] == "--read":
    parts = {}
    for line in Path(sys.argv[2]).read_text(errors="replace").splitlines():
        if match := re.search(r"PICTURE (\S+) ([A-Za-z0-9+/=]+)$", line):
            parts.setdefault(match[1], []).append(match[2])
    for name, lines in parts.items():
        path = Path(sys.argv[3]) / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(base64.b64decode("".join(lines)))
        print(path)
else:
    out = Path(sys.argv[1])
    for path in sorted(out.rglob("*.jpg")):
        name = path.relative_to(out).as_posix()
        if len(sys.argv) > 2 and sys.argv[2] not in name:
            continue
        text = base64.b64encode(path.read_bytes()).decode()
        for start in range(0, len(text), 8000):
            print(f"PICTURE {name} {text[start:start + 8000]}")
