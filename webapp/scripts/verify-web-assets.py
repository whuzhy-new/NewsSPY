#!/usr/bin/env python3
"""Verify HTML, Vite lazy imports, CSS, and font dependencies in a NewsSPY build."""
from argparse import ArgumentParser
from collections import deque
from pathlib import Path
import re
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ASSET = re.compile(rb"(?:/assets/|\./|[\"'](?:assets/)?)([\w-]+-[\w-]{8,12}\.(?:js|css))")
FONT = re.compile(rb"(/fonts/[\w.-]+\.woff2)")


def verify(target, expected):
    remote = target.startswith(("https://", "http://"))
    base = target.rstrip("/")
    dist = Path(target)

    def get(path, head=False):
        if not remote:
            file = dist / (path.lstrip("/") or "index.html")
            if not file.is_file() or not file.stat().st_size:
                raise FileNotFoundError(file)
            return b"" if head else file.read_bytes()
        request = Request(base + path, method="HEAD" if head else "GET",
                          headers={"Accept-Encoding": "identity"})
        try:
            with urlopen(request, timeout=12) as response:
                mime = response.headers.get_content_type()
                if path.endswith(".css") and mime != "text/css":
                    raise ValueError(f"{path} served as {mime}")
                if path.endswith(".js") and mime not in {"text/javascript", "application/javascript"}:
                    raise ValueError(f"{path} served as {mime}")
                return b"" if head else response.read()
        except HTTPError as error:
            raise ValueError(f"{request.method} {path}: HTTP {error.code}") from error

    def dependencies(code):
        return ["/assets/" + match.decode() for match in ASSET.findall(code)]

    html = get("/")
    entry = re.search(rb'<script[^>]+src="/assets/([\w-]+\.js)"', html)
    if not entry:
        raise ValueError("No Vite entry script found")
    name = entry.group(1).decode()
    if expected and name != expected:
        raise ValueError(f"Entry {name} does not match {expected}")
    files = deque(dependencies(html))
    seen = set()
    fonts = set()
    while files:
        path = files.popleft()
        if path in seen:
            continue
        content = get(path)
        seen.add(path)
        files.extend(dependencies(content))
        if path.endswith(".css"):
            fonts.update(match.decode() for match in FONT.findall(content))
    for path in sorted(fonts):
        get(path, head=True)
    print(f"Verified {name}: {len(seen)} JS/CSS dependencies, {len(fonts)} font files")


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("target", help="Dist directory or public site origin")
    parser.add_argument("--entry", help="Expected published entry filename")
    args = parser.parse_args()
    verify(args.target, args.entry)
