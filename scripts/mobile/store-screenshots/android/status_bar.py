#!/usr/bin/env python3
"""Saves a screenshot as a JPEG with a quiet status bar: the clock it has, a
full Wi-Fi signal and a full battery. The emulator's demo mode leaves other
icons there.

    python3 status_bar.py screenshot.png picture.jpg
"""
import sys
from pathlib import Path

from PIL import Image

HEIGHT = 63  # 24 dp at 420 dpi
CLOCK_END = 145
picture = Image.open(sys.argv[1]).convert("RGB")
# Every column keeps its own background, seen below the icons.
background = picture.crop((CLOCK_END, HEIGHT - 1, picture.width, HEIGHT)).resize((picture.width - CLOCK_END, HEIGHT))
picture.paste(background, (CLOCK_END, 0))
icons = Image.open(Path(__file__).with_name("status_icons.png"))
picture.paste((102, 102, 102), (900, 0), icons)
picture.save(sys.argv[2], quality=95)
