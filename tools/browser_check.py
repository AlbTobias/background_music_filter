"""Exercise actual Chrome JS/WASM/AudioWorklet. Does not claim tabCapture or acoustic sync."""
from pathlib import Path
import sys
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.test-browser/python'))
import functools
import http.server
import json
import os
import subprocess
import threading
import time
import urllib.request
import websocket

RESULTS = ROOT / 'tests/results'

class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass
    def do_POST(self):
        name = self.path.removeprefix('/result/')
        if not self.path.startswith('/result/') or '/' in name or not name.endswith('.f32'):
            self.send_error(400); return
        (RESULTS / name).write_bytes(self.rfile.read(int(self.headers['Content-Length'])))
        self.send_response(200); self.end_headers()

def main():
    RESULTS.mkdir(exist_ok=True)
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    browser = os.environ.get('CHROME_PATH', r'C:\Program Files\Google\Chrome\Application\chrome.exe')
    profile = ROOT / '.test-profile'
    profile.mkdir(exist_ok=True)
    process = subprocess.Popen([browser, '--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', '--remote-allow-origins=http://localhost', '--autoplay-policy=no-user-gesture-required', f'--user-data-dir={profile}', 'about:blank'], creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    ws = None
    try:
        active = profile / 'DevToolsActivePort'
        for _ in range(100):
            if active.exists():
                try:
                    port = int(active.read_text().splitlines()[0])
                    pages = json.load(urllib.request.urlopen(f'http://127.0.0.1:{port}/json'))
                    break
                except (ValueError, OSError): pass
            time.sleep(.1)
        else: raise RuntimeError('Chrome remote debugging did not start')
        target = next(x for x in pages if x['type'] == 'page')
        ws = websocket.create_connection(target['webSocketDebuggerUrl'], origin='http://localhost', timeout=60)
        counter = 0
        def call(method, params=None):
            nonlocal counter
            counter += 1; ident = counter
            ws.send(json.dumps({'id': ident, 'method': method, 'params': params or {}}))
            while True:
                msg = json.loads(ws.recv())
                if msg.get('id') == ident:
                    if 'error' in msg: raise RuntimeError(msg['error'])
                    return msg.get('result', {})
        def evaluate(expression):
            result = call('Runtime.evaluate', {'expression': expression, 'awaitPromise': True, 'returnByValue': True})
            if 'exceptionDetails' in result: raise RuntimeError(result['exceptionDetails'])
            return result['result'].get('value')
        call('Page.navigate', {'url': f'http://127.0.0.1:{server.server_port}/tests/harness.html'})
        for _ in range(100):
            if evaluate('window.ready === true'): break
            time.sleep(.1)
        else: raise RuntimeError('Test harness/model did not initialize')
        report = {'environment': evaluate('window.environment')}
        if '--visualizer-only' in sys.argv:
            report['spectrum'] = evaluate('window.testSpectrum()')
            checks = report['spectrum']
            for case in ['passthrough', 'delayedIdentity', 'attenuated']:
                assert checks[case]['available'], checks[case]
                assert len(checks[case]['input']['bands']) == 64
                assert checks[case]['input']['levelDb'] > -30
            assert checks['passthrough']['difference']['levelDb'] < -75, checks['passthrough']
            assert checks['delayedIdentity']['difference']['levelDb'] < -75, checks['delayedIdentity']
            half = checks['attenuated']
            assert abs(half['input']['levelDb'] - half['output']['levelDb'] - 6.02) < .2, half
            assert abs(half['output']['levelDb'] - half['difference']['levelDb']) < .2, half
            assert checks['afterDisposePeak'] > .05, checks['afterDisposePeak']
            (RESULTS / 'spectrum.json').write_text(json.dumps(report, indent=2)+'\n')
            print('Spectrum levels, passthrough cancellation, 30 ms alignment, residual subtraction and disposal: PASS')
            call('Browser.close')
            return
        report['buffer'] = evaluate('window.testBuffer()')
        assert report['buffer']['delaySamples'] == 1440, report['buffer']
        report['qualityTiming'] = evaluate('window.runQuality()')
        print('Model quality outputs and fixed-buffer alignment complete', flush=True)
        report['live'] = evaluate('window.runLive(30)')
        print('30-second real-time worker run complete', flush=True)
        report['overload'] = evaluate('window.runLive(2, true)')
        assert any(x['type'] == 'overload' for x in report['overload']['health']), report['overload']
        (RESULTS / 'browser.json').write_text(json.dumps(report, indent=2)+'\n')
        print(json.dumps({k:v for k,v in report.items() if k not in ['live','overload']}, indent=2))
        print('Live final:', report['live']['health'][-1])
        print('Overload fallback signal: PASS')
        call('Browser.close')
    finally:
        if ws: ws.close()
        try: process.wait(timeout=5)
        except subprocess.TimeoutExpired: process.terminate()
        server.shutdown()

if __name__ == '__main__':
    main()
