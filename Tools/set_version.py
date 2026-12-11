#!/usr/bin/env python3
"""Set the web app's version everywhere it appears, so updates are all-or-nothing.

Usage:  python3 Tools/set_version.py 2.0.1

Updates docs/js/version.js, docs/sw.js, docs/index.html and every relative import in docs/js
(each gets ?v=<version>). Run it whenever anything in docs/ changes, before committing.
"""
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"


def sub(path, pattern, repl, count_expected=None):
    text = path.read_text()
    new, n = re.subn(pattern, repl, text)
    if count_expected is not None and n < count_expected:
        sys.exit(f"{path}: expected to update {pattern!r}, found {n}")
    path.write_text(new)
    return n


def main():
    if len(sys.argv) != 2 or not re.fullmatch(r"\d+\.\d+\.\d+", sys.argv[1]):
        sys.exit("usage: set_version.py X.Y.Z")
    v = sys.argv[1]
    sub(DOCS / "js" / "version.js", r"BUILD = '[^']*'", f"BUILD = '{v}'", 1)
    sub(DOCS / "sw.js", r"const VERSION = '[^']*'", f"const VERSION = '{v}'", 1)
    index = DOCS / "index.html"
    sub(index, r'(<meta name="foodtally-build" content=")[^"]*"', rf'\g<1>{v}"', 1)
    sub(index, r'((?:href|src)="(?:styles\.css|js/[a-z]+\.js))(?:\?v=[^"]*)?"', rf'\g<1>?v={v}"', 2)
    total = 0
    for js in sorted((DOCS / "js").glob("*.js")):
        total += sub(js, r"""(from\s+'\./[a-z]+\.js)(?:\?v=[^']*)?'""", rf"\g<1>?v={v}'")
    print(f"Version set to {v} ({total} imports updated)")


if __name__ == "__main__":
    main()
