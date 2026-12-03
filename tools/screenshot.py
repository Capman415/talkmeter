#!/usr/bin/env python3
"""Headless screenshots of Talk Meter v0.4 screens."""
import http.server
import os
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path('/workspace/talkmeter')
OUT = Path('/workspace/previews/talkmeter/v0.4')
PORT = 8765

SHOTS = [
    ('cat-sheet', 'cat-stages-sheet.png', {'width': 1200, 'height': 760}),
    ('cat-compact-0', 'cat-compact-stage00.png', {'width': 1920, 'height': 1080}),
    ('cat-compact-3', 'cat-compact-stage03.png', {'width': 1920, 'height': 1080}),
    ('cat-compact-6', 'cat-compact-stage06.png', {'width': 1920, 'height': 1080}),
    ('cat-compact-9', 'cat-compact-stage09.png', {'width': 1920, 'height': 1080}),
    ('cat-compact-12', 'cat-compact-stage12.png', {'width': 1920, 'height': 1080}),
    ('cat-grave', 'cat-gravestone.png', {'width': 1920, 'height': 1080}),
    ('cat-revived', 'cat-revived-mark1.png', {'width': 1920, 'height': 1080}),
    ('cat-healing', 'cat-healing.png', {'width': 1920, 'height': 1080}),
    ('cat-medium', 'cat-medium-stage09.png', {'width': 1920, 'height': 1080}),
    ('cat-full', 'cat-fullscreen-stage08.png', {'width': 1920, 'height': 1080}),
    ('summary', 'report-with-cat.png', {'width': 1400, 'height': 900}),
    ('setup-enrolled', 'setup-cat-settings.png', {'width': 1400, 'height': 900}),
    ('compact-few', 'gauge-still-works.png', {'width': 1920, 'height': 1080}),
]


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    os.chdir(ROOT)
    handler = http.server.SimpleHTTPRequestHandler
    httpd = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, executable_path='/usr/bin/google-chrome', args=['--font-render-hinting=none', '--no-sandbox', '--disable-dev-shm-usage'])
            for shot, filename, size in SHOTS:
                page = browser.new_page(viewport=size, device_scale_factor=1)
                url = f'http://127.0.0.1:{PORT}/index.html?shot={shot}'
                page.goto(url, wait_until='networkidle', timeout=20000)
                page.wait_for_timeout(250 if shot == 'cat-healing' else 400)
                dest = OUT / filename
                full = shot.startswith('setup') or shot in ('summary', 'cat-sheet')
                page.screenshot(path=str(dest), full_page=full)
                print(f'wrote {dest} ({dest.stat().st_size} bytes)')
                page.close()
            browser.close()
    finally:
        httpd.shutdown()


if __name__ == '__main__':
    main()
