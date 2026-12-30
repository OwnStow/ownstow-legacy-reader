"""Puts the offline Legacy reader together: one HTML file that needs nothing else and may load nothing.
python3 build.py writes legacy-reader.html and its checksum, python3 build.py --check says whether they are up to date.
"""
import base64
import hashlib
import html
import json
import pathlib
import re
import sys

HERE = pathlib.Path(__file__).parent
VERSION = "1"
# libsodium's official build, unchanged: npm libsodium-sumo 0.9.0, dist/modules-sumo/libsodium-sumo.js. The package has the integrity
# sha512-8Q/TK6ICIeYXlB5PjUeRQSblkw8CyhKSwnf+v1+SvlVnbgJ+uALCmDGsQPOZ+yLRALrXaMCEYVum4cjxleutbQ==
SODIUM = "3d39de110d378bbe23a6301eff67c1dc67882900aed4b484c9dc42a9b583b33bdd91eb0fa1f4e61e40df43b2f0336277"


def build():
    read = lambda name: (HERE / name).read_bytes().decode("utf-8")
    parts = {"STYLE": read("page.css"), "SODIUM": read("libsodium-sumo.js"), "FORMAT": read("format.js"), "PAGE": read("page.js"), "LICENSES": html.escape(read("LICENSES.txt"), quote=False),
             "WORDS": json.dumps((HERE / "bip39-english.txt").read_text().split())}
    # libsodium's own fallback for loading its WebAssembly from a file is in there, unused. The browser's rule below stops it as well.
    for name in ("page.html", "page.css", "page.js", "format.js"):
        found = re.search(r"https?:|wss?:|fetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|import\(|innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|localStorage|window\.open|location\s*=|location\.(?:href|assign|replace)|indexedDB|console\.", read(name))
        if found: sys.exit(f"{name}: {found.group()} has no place in this page")
    if hashlib.sha384((HERE / "libsodium-sumo.js").read_bytes()).hexdigest() != SODIUM: sys.exit("libsodium-sumo.js is not the file that was pinned")
    for name, text in parts.items():
        if "</script" in text.lower() or "<!--" in text or "</style" in text.lower() or "\r" in text: sys.exit(f"{name} would end its element")
    allowed = lambda name: f"'sha256-{base64.b64encode(hashlib.sha256(parts[name].encode()).digest()).decode()}'"
    # The page can load nothing and has no connections. Going to another address is the one thing that a browser has no rule for: the words above keep it out. Only these scripts run. 'wasm-unsafe-eval' lets libsodium start, and allows no JavaScript.
    policy = "; ".join(["default-src 'none'", "connect-src 'none'", f"script-src {allowed('SODIUM')} {allowed('FORMAT')} {allowed('PAGE')} 'wasm-unsafe-eval'", f"style-src {allowed('STYLE')}",
                        "img-src blob:", "media-src blob:", "form-action 'none'", "base-uri 'none'"])
    page = read("page.html")
    for name, text in {"POLICY": policy, "VERSION": VERSION, **parts}.items():
        if page.count("{{%s}}" % name) != 1: sys.exit(f"{name} is not in the page once")
        page = page.replace("{{%s}}" % name, text)
    return page.encode("utf-8")


def main():
    page = build()
    files = {"legacy-reader.html": page, "legacy-reader.html.sha384": f"{hashlib.sha384(page).hexdigest()}  legacy-reader.html\n".encode()}
    if sys.argv[1:] == ["--check"]:
        old = [name for name, data in files.items() if not (HERE / name).exists() or (HERE / name).read_bytes() != data]
        if old: sys.exit(f"offline reader: not up to date: {', '.join(old)}. Run build.py")
        print("offline reader: up to date")
    else:
        for name, data in files.items(): (HERE / name).write_bytes(data)
        print(f"offline reader: {len(page)} bytes")


if __name__ == "__main__": main()
