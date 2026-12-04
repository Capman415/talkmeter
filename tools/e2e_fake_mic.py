#!/usr/bin/env python3
"""End-to-end check in real headless Chrome: a WAV is played into the app as a FAKE microphone
(Chrome's --use-file-for-fake-audio-capture). Loopback only: proves the browser pipeline (getUserMedia
constraints, AudioContext, both nets, debug readout, cat), NOT a real mic / Onn mic / classroom.
usage: e2e_fake_mic.py file.wav seconds seed.json [out.png]"""
import http.server, json, os, sys, threading
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path('/workspace/talkmeter'); PORT = 8766
wav, secs, seed = sys.argv[1], float(sys.argv[2]), sys.argv[3]
shot = sys.argv[4] if len(sys.argv) > 4 else None
os.chdir(ROOT)
httpd = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), http.server.SimpleHTTPRequestHandler)
threading.Thread(target=httpd.serve_forever, daemon=True).start()
seed_json = Path(seed).read_text()
with sync_playwright() as p:
    b = p.chromium.launch(headless=True, executable_path='/usr/bin/google-chrome', args=[
        '--no-sandbox', '--disable-dev-shm-usage', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
        f'--use-file-for-fake-audio-capture={wav}', '--autoplay-policy=no-user-gesture-required'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 800}, permissions=['microphone'])
    page = ctx.new_page()
    page.add_init_script("if(!localStorage.getItem('talkmeter_v1')) localStorage.setItem('talkmeter_v1', %s);" % json.dumps(seed_json))
    logs = []
    page.on('console', lambda m: logs.append(m.text))
    page.goto(f'http://127.0.0.1:{PORT}/index.html?debug=1', wait_until='networkidle')
    page.wait_for_timeout(1500)
    page.click('#btn-start')
    page.wait_for_selector('#screen-live.active, body.screen-live', timeout=10000)
    page.click('#btn-debug') if page.is_hidden('#debug-panel') else None
    t = 0
    step = 15
    while t < secs:
        page.wait_for_timeout(step * 1000); t += step
        dbg = page.inner_text('#debug-panel').replace('\n', ' | ')
        cat = page.inner_text('#cat-stage') if page.is_visible('#cat-stage') else '(gauge)'
        print(f't={t:>3}s  cat: {cat}  {dbg[:330]}')
    if shot: page.screenshot(path=shot)
    print('console:', [l for l in logs if 'fail' in l.lower() or 'error' in l.lower()][:5])
    b.close()
httpd.shutdown()
