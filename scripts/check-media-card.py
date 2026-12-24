#!/usr/bin/env python3
"""Gate: link media card + static shell must be complete in src/app.html.

Born 2026-12-23 dawn sweep: OpenMovies shipped with static/og.png (1200x630,
live at /og.png) but zero og:/twitter: tags referencing it — every shared
link rendered as a bare link. Fails if any required tag is missing or the
og image file is not 1200x630.

Extended same day (GOAT batch 6): the SPA fallback also served 0 visible
words — no h1/main/noscript. The static shell in app.html (h1 + description
+ loading state, removed by +layout.svelte onMount after hydrate) is now
pinned here too, in source and, when a build exists, in build/index.html.
"""
import os, re, struct, sys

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


def visible_words(fragment):
    text = re.sub(r"<!--.*?-->", " ", fragment, flags=re.S)
    text = re.sub(r"<(script|style)\b.*?</\1>", " ", text, flags=re.S | re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = text.replace("%sveltekit.body%", " ").replace("&amp;", "&")
    return text.split()


def check_shell(doc, label, placeholder):
    """Pin the non-blank static shell in one HTML document."""
    out = []
    body_m = re.search(r"<body\b.*?</body>", doc, flags=re.S | re.I)
    if not body_m:
        return [f"{label}: no <body>"]
    body = body_m.group(0)
    shell = re.search(
        r'<main\b[^>]*\bid="static-shell"[^>]*>(.*?)</main>', body, flags=re.S | re.I
    )
    if not shell:
        out.append(f'{label}: missing <main id="static-shell">')
    else:
        h1 = re.search(r"<h1\b[^>]*>(.*?)</h1>", shell.group(1), flags=re.S | re.I)
        if not h1 or "OpenMovies" not in re.sub(r"<[^>]+>", " ", h1.group(1)):
            out.append(f"{label}: static shell h1 missing or does not name OpenMovies")
        if 'role="status"' not in shell.group(1):
            out.append(f"{label}: static shell loading state (role=status) missing")
    noscript = re.search(r"<noscript\b[^>]*>(.*?)</noscript>", body, flags=re.S | re.I)
    if not noscript or len(visible_words(noscript.group(1))) < 8:
        out.append(f"{label}: <noscript> missing or has no meaningful text")
    words = visible_words(body)
    if len(words) < 25:
        out.append(f"{label}: only {len(words)} visible words in body, need >= 25 (blank shell)")
    if placeholder and placeholder in body and shell:
        if body.index('id="static-shell"') > body.index(placeholder):
            out.append(f"{label}: static shell must precede {placeholder}")
    return out


fails += check_shell(html, "src/app.html", "%sveltekit.body%")

# The shell is a loading state, not a second page: hydrate must remove it.
layout_path = os.path.join(ROOT, "src/routes/+layout.svelte")
layout = open(layout_path, encoding="utf-8").read() if os.path.exists(layout_path) else ""
if "getElementById('static-shell')" not in layout or ".remove()" not in layout:
    fails.append("src/routes/+layout.svelte: static-shell removal onMount hook missing")

# When a build exists, the shipped fallback must carry the shell too.
built = os.path.join(ROOT, "build/index.html")
built_checked = os.path.exists(built)
if built_checked:
    fails += check_shell(open(built, encoding="utf-8").read(), "build/index.html", None)

if fails:
    print("FAIL media-card/static-shell gate:")
    for f in fails:
        print(" -", f)
    sys.exit(1)
body_words = len(visible_words(re.search(r"<body\b.*?</body>", html, flags=re.S | re.I).group(0)))
print(
    "PASS media-card/static-shell gate: og/twitter tags complete, og.png 1200x630, "
    f"static shell h1/noscript/{body_words} visible body words"
    + (", build/index.html checked" if built_checked else " (no build/ to check)")
)
