#!/usr/bin/env python3
"""Prints a small JPEG overview of a run's pictures as base64."""
import base64
import io
import sys
from pathlib import Path

from PIL import Image

out = Path(sys.argv[1])
pictures = sorted((out / "phone").glob("*.png")) + sorted(out.glob("*last.png"))
sheet = Image.new("RGB", (366 * max(len(pictures), 1), 640), "white")
for index, path in enumerate(pictures):
    sheet.paste(Image.open(path).convert("RGB").resize((360, 640), Image.LANCZOS), (366 * index, 0))
buffer = io.BytesIO()
sheet.save(buffer, "JPEG", quality=72)
text = base64.b64encode(buffer.getvalue()).decode()
for start in range(0, len(text), 4000):
    print("OVERVIEW " + text[start:start + 4000])
