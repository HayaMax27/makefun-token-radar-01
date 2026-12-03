#!/usr/bin/env python3
"""Take the four token-radar dashboard screenshots (v2).

Serves out/ on localhost, captures each ?shot= mode with the Chromium
headless shell at 1440x900, converts to JPEG quality 45, and writes the
files into screenshots/ (the repo source main.ts copies into out/).

Usage: python3 tools/shoot.py [outDir] [port]
"""
import http.server
import functools
import os
import subprocess
import sys
import threading

SHELL = "/home/hatch/.cache/ms-playwright/chromium_headless_shell-1148/chrome-linux/headless_shell"
SHOTS = [
    ("board", "1-board.jpg"),
    ("detail", "2-detail.jpg"),
    ("filtered", "3-filtered.jpg"),
    ("validation", "4-validation.jpg"),
]

def main():
    repo = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out_dir = sys.argv[1] if len(sys.argv) > 1 else os.path.join(repo, "out")
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 8131
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=out_dir)
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    tmp = "/tmp/token-radar-shots"
    os.makedirs(tmp, exist_ok=True)
    try:
        for mode, name in SHOTS:
            png = os.path.join(tmp, mode + ".png")
            url = "http://127.0.0.1:%d/dashboard/index.html?shot=%s" % (port, mode)
            subprocess.run(
                [SHELL, "--headless", "--disable-gpu", "--no-sandbox",
                 "--hide-scrollbars", "--virtual-time-budget=5000",
                 "--window-size=1440,900", "--screenshot=" + png, url],
                check=True, capture_output=True, text=True, timeout=120)
            subprocess.run(
                [sys.executable, "-c",
                 "from PIL import Image; import sys; "
                 "im = Image.open(sys.argv[1]).convert('RGB'); "
                 "im.save(sys.argv[2], 'JPEG', quality=45)",
                 png, os.path.join(repo, "screenshots", name)],
                check=True, timeout=60)
            size = os.path.getsize(os.path.join(repo, "screenshots", name))
            print("shot %-10s -> screenshots/%s (%d bytes)" % (mode, name, size))
    finally:
        httpd.shutdown()
    print("done: 4 screenshots in screenshots/")

if __name__ == "__main__":
    main()
