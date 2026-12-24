#!/usr/bin/env python3
"""Gate: link media card must be complete in src/app.html (Dawn GOLD rule).

Born 2026-12-23 dawn sweep: OpenMovies shipped with static/og.png (1200x630,
live at /og.png) but zero og:/twitter: tags referencing it — every shared
link rendered as a bare link. Fails if any required tag is missing or the
og image file is not 1200x630.
"""
import os, struct, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
html = open(os.path.join(ROOT, "src/app.html"), encoding="utf-8").read()
required = [
    'rel="canonical" href="https://openmovies.dawnstudio.app/"',
    'property="og:title"', 'property="og:description"', 'property="og:type"',
    'property="og:url" content="https://openmovies.dawnstudio.app/"',
    'property="og:site_name"',
    'property="og:image" content="https://openmovies.dawnstudio.app/og.png"',
    'property="og:image:width" content="1200"',
    'property="og:image:height" content="630"',
    'property="og:image:alt"',
    'name="twitter:card" content="summary_large_image"',
    'name="description"',
]
fails = [f"missing {r}" for r in required if r not in html]
og = os.path.join(ROOT, "static/og.png")
with open(og, "rb") as f:
    head = f.read(24)
if head[:8] != b"\x89PNG\r\n\x1a\n":
    fails.append("static/og.png is not a PNG")
else:
    w, h = struct.unpack(">II", head[16:24])
    if (w, h) != (1200, 630):
        fails.append(f"static/og.png is {w}x{h}, must be 1200x630")
if fails:
    print("FAIL media-card gate:")
    for f in fails:
        print(" -", f)
    sys.exit(1)
print("PASS media-card gate: og/twitter tags complete, og.png 1200x630")
