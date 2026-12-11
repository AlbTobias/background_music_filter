"""Isolated Chrome integration checks using experimental CDP extension controls."""
from pathlib import Path
import sys
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.test-browser/python'))
import json, os, subprocess, time, urllib.request, threading, functools, http.server, shutil
import websocket

def main():
    broken = '--model-failure' in sys.argv
    youtube = '--youtube' in sys.argv
    profile = ROOT / '.test-browser/extension-profile'
    profile.mkdir(parents=True, exist_ok=True)
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    browser = os.environ.get('CHROME_PATH', r'C:\Program Files\Google\Chrome\Application\chrome.exe')
    proc = subprocess.Popen([browser, '--headless=new', '--no-first-run', '--no-default-browser-check', '--enable-unsafe-extension-debugging', '--remote-debugging-port=0', '--remote-allow-origins=http://localhost', '--autoplay-policy=no-user-gesture-required', f'--user-data-dir={profile}', 'about:blank'], creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    ws = None
    try:
        for _ in range(100):
            try:
                port = int((profile/'DevToolsActivePort').read_text().splitlines()[0])
                info = json.load(urllib.request.urlopen(f'http://127.0.0.1:{port}/json/version'))
                break
            except (OSError,ValueError): time.sleep(.1)
        else: raise RuntimeError('Chrome did not start')
        protocol = json.load(urllib.request.urlopen(f'http://127.0.0.1:{port}/json/protocol'))
        ext = next(x for x in protocol['domains'] if x['domain']=='Extensions')
        print('Extension controls:',[(x['name'],x.get('parameters')) for x in ext['commands'] if x['name'] in ['triggerAction','loadUnpacked']], flush=True)
        ws = websocket.create_connection(info['webSocketDebuggerUrl'],origin='http://localhost',timeout=30)
        counter = 0
        def call(method, params=None, session=None):
            nonlocal counter
            counter+=1; ident=counter
            msg={'id':ident,'method':method,'params':params or {}}
            if session: msg['sessionId']=session
            ws.send(json.dumps(msg))
            while True:
                reply=json.loads(ws.recv())
                if reply.get('id')==ident:
                    if 'error' in reply: raise RuntimeError(reply['error'])
                    return reply.get('result',{})
        def attach(target): return call('Target.attachToTarget',{'targetId':target,'flatten':True})['sessionId']
        def evaluate(session,expr):
            r=call('Runtime.evaluate',{'expression':expr,'awaitPromise':True,'returnByValue':True,'userGesture':True},session)
            if 'exceptionDetails' in r: raise RuntimeError(r['exceptionDetails'])
            return r['result'].get('value')
        build_path = ROOT/'dist'
        if broken:
            build_path = ROOT/'.test-browser/broken-dist'
            shutil.copytree(ROOT/'dist',build_path,dirs_exist_ok=True)
            (build_path/'vendor/rnnoise.wasm').unlink(missing_ok=True)
        extension = call('Extensions.loadUnpacked',{'path':str(build_path)})['id']
        print('Loaded extension:',extension,flush=True)
        # A real page provides audio and receives the extension action gesture.
        source_url = 'https://www.youtube.com/watch?v=jNQXAC9IVRw' if youtube else f'http://127.0.0.1:{server.server_port}/tests/listen.html'
        tab = call('Target.createTarget',{'url':source_url})['targetId']
        page = attach(tab)
        time.sleep(1)
        if youtube:
            for _ in range(30):
                if evaluate(page,"!!document.querySelector('video')"): break
                time.sleep(.5)
            else:
                detail = evaluate(page,"({url:location.href,title:document.title,text:document.body.innerText.slice(0,800)})")
                (ROOT/'tests/results/youtube.json').write_text(json.dumps({'status':'pending','reason':'YouTube player unavailable in isolated headless environment','page':detail},indent=2)+'\n')
                print('YouTube check pending:',detail,flush=True)
                return
        evaluate(page,"document.querySelector('audio,video').play()")
        playback_start = evaluate(page,"({time:document.querySelector('audio,video').currentTime,readyState:document.querySelector('audio,video').readyState,paused:document.querySelector('audio,video').paused,title:document.title})")
        tabs = call('Target.getTargets', {'filter': [{'type':'tab', 'exclude':False}]})['targetInfos']
        action_tab = next((x['targetId'] for x in tabs if x['url'] == source_url), tab)
        print('Action tab target:',action_tab,flush=True)
        call('Extensions.triggerAction',{'id':extension,'targetId':action_tab})
        time.sleep(.5)
        # A persistent extension page survives closure of the captured tab.
        popup={'targetId':call('Target.createTarget',{'url':f'chrome-extension://{extension}/popup.html'})['targetId']}
        ui=attach(popup['targetId'])
        time.sleep(.3)
        tab_id=evaluate(ui,"chrome.tabs.query({}).then(t=>t.find(x=>x.url === "+json.dumps(source_url)+").id)")
        def command(kind,**data):
            payload={'target':'background','type':kind,**data}
            return evaluate(ui,'chrome.runtime.sendMessage('+json.dumps(payload)+')')
        report={'chrome':info,'source':source_url,'playbackStart':playback_start,'checks':{}}
        state=command('start',tabId=tab_id,filter=True)
        for _ in range(100):
            state=command('status')
            if state['mode']=='filtering' or state['mode']=='error' or 'unavailable' in state.get('reason',''): break
            time.sleep(.1)
        print('Capture status:',state,flush=True)
        report['checks']['capture']=state
        if broken:
            assert state['mode']=='passthrough' and 'unavailable' in state.get('reason',''),state
            report['checks']['stop']=command('stop')
            (ROOT/'tests/results/model-failure.json').write_text(json.dumps(report,indent=2)+'\n')
            print('Missing model => original-audio passthrough: PASS',flush=True)
            return
        assert state['mode']=='filtering',state
        # Opening the persistent control tab can pause a background YouTube
        # player in this headless environment. Return focus and resume it.
        call('Page.bringToFront',session=page)
        evaluate(page,"document.querySelector('audio,video').play()")
        time.sleep(5)
        report['checks']['running']=command('status')
        assert report['checks']['running']['mode']=='filtering', report['checks']['running']
        report['playbackAfter'] = evaluate(page,"({time:document.querySelector('audio,video').currentTime,readyState:document.querySelector('audio,video').readyState,paused:document.querySelector('audio,video').paused,title:document.title})")
        if youtube and report['checks']['running']['io']['inputRms'] == 0:
            report['status']='pending'
            report['reason']='YouTube player exists but the captured stream was silent; this is not a playback pass.'
            report['pageText']=evaluate(page,'document.body.innerText.slice(0,1500)')
            report['checks']['stop']=command('stop')
            (ROOT/'tests/results/youtube.json').write_text(json.dumps(report,indent=2)+'\n')
            print('YouTube audio check pending:',json.dumps(report['playbackAfter']),json.dumps(report['pageText'][:600]),flush=True)
            return
        assert report['checks']['running']['io']['inputRms'] > 0, 'No audio reached the worklet'
        if '--visualizer' in sys.argv:
            call('Page.bringToFront',session=ui)
            call('Emulation.setDeviceMetricsOverride',{'width':440,'height':600,'deviceScaleFactor':2,'mobile':False},ui)
            time.sleep(.4)
            def spectrum():
                return evaluate(ui,"chrome.runtime.sendMessage({target:'audio',type:'spectrum'})")
            for _ in range(20):
                data=spectrum()
                if data.get('available'): break
                time.sleep(.1)
            assert data['available'],data
            assert data['input']['levelDb'] > -70,data
            assert data['difference']['levelDb'] > -80,data
            assert data['alignmentMs']==30,data
            report['spectrumFiltering']=data
            time.sleep(.3)
            ui_info=evaluate(ui,"({title:document.querySelector('#status').textContent,width:document.body.scrollWidth,height:document.body.scrollHeight,levels:[...document.querySelectorAll('.level')].map(e=>e.textContent),status:document.querySelector('#viz-status').textContent})")
            report['popup']=ui_info
            assert ui_info['width']==440,ui_info
            assert ui_info['height'] <= 600,ui_info
            assert all('—' not in text for text in ui_info['levels']),ui_info
            assert evaluate(ui,"document.querySelectorAll('canvas').length") == 1
            import base64
            shot=call('Page.captureScreenshot',{'format':'png','captureBeyondViewport':True},ui)
            (ROOT/'tests/results/popup-filtering.png').write_bytes(base64.b64decode(shot['data']))
            evaluate(ui,"document.querySelector('#pause-viz').click()")
            time.sleep(.1)
            assert evaluate(ui,"document.querySelector('#pause-viz').getAttribute('aria-pressed')")=='true'
            frozen=evaluate(ui,"document.querySelector('#spectrum').toDataURL()")
            time.sleep(.2)
            assert frozen==evaluate(ui,"document.querySelector('#spectrum').toDataURL()")
            assert command('status')['mode']=='filtering'
            command('mode',filter=False)
            # The frozen UI makes no spectrum requests: analysis should detach.
            time.sleep(3.2)
            sample=spectrum()
            assert sample.get('settling'), 'Idle monitor was not disposed and recreated'
            time.sleep(.3)
            data=spectrum()
            assert data['available'] and data['alignmentMs']==0,data
            assert data['difference']['levelDb'] < -75,data
            report['spectrumPassthrough']=data
            evaluate(ui,"document.querySelector('#pause-viz').click()")
            command('stop')
            time.sleep(1.1)
            assert evaluate(ui,"document.querySelector('#input-level').textContent")=='— dBFS'
            shot=call('Page.captureScreenshot',{'format':'png','captureBeyondViewport':True},ui)
            (ROOT/'tests/results/popup-stopped.png').write_bytes(base64.b64decode(shot['data']))
            report['visualizerChecks']='Live spectra, pause/resume, idle disposal, passthrough cancellation, stop clears charts: PASS'
            print(report['visualizerChecks'],flush=True)
            command('start',tabId=tab_id,filter=True)
            for _ in range(100):
                if command('status')['mode']=='filtering': break
                time.sleep(.1)
        workers_before=[t['targetId'] for t in call('Target.getTargets')['targetInfos'] if t['type']=='service_worker' and extension in t['url']]
        call('ServiceWorker.enable',session=page)
        call('ServiceWorker.stopAllWorkers',session=page)
        report['checks']['serviceWorkerRestart']=command('status')
        assert report['checks']['serviceWorkerRestart']['mode']=='filtering'
        workers_after=[t['targetId'] for t in call('Target.getTargets')['targetInfos'] if t['type']=='service_worker' and extension in t['url']]
        report['workerTargets']={'before':workers_before,'after':workers_after}
        assert workers_before != workers_after, 'Worker restart was not observed'
        report['checks']['passthrough']=command('mode',filter=False)
        assert report['checks']['passthrough']['mode']=='passthrough'
        report['checks']['reenable']=command('mode',filter=True)
        assert report['checks']['reenable']['mode']=='filtering'
        report['checks']['stop']=command('stop')
        assert report['checks']['stop']['mode']=='stopped'
        report['checks']['restart']=command('start',tabId=tab_id,filter=False)
        assert report['checks']['restart']['mode']=='passthrough',report['checks']['restart']
        offscreen = next(t for t in call('Target.getTargets')['targetInfos'] if t['url']==f'chrome-extension://{extension}/offscreen.html')
        audio_session = attach(offscreen['targetId'])
        prototype = call('Runtime.evaluate',{'expression':'AudioContext.prototype'},audio_session)['result']['objectId']
        contexts = call('Runtime.queryObjects',{'prototypeObjectId':prototype},audio_session)['objects']['objectId']
        call('Runtime.callFunctionOn',{'objectId':contexts,'functionDeclaration':'function(){ return Promise.all(this.map(c => c.suspend())); }','awaitPromise':True},audio_session)
        time.sleep(.2)
        report['checks']['outputSuspension']=command('status')
        assert report['checks']['outputSuspension']['mode']=='error',report['checks']['outputSuspension']
        report['checks']['invalidCapture']=command('start',tabId=2147483647,filter=False)
        assert report['checks']['invalidCapture']['mode']=='error'
        report['checks']['restartAfterFailure']=command('start',tabId=tab_id,filter=False)
        assert report['checks']['restartAfterFailure']['mode']=='passthrough'
        call('Target.closeTarget',{'targetId':tab})
        time.sleep(1)
        report['checks']['tabClosure']=command('status')
        assert report['checks']['tabClosure']['mode'] in ['stopped','error'],report['checks']['tabClosure']
        filename='youtube.json' if youtube else 'visualizer-extension.json' if '--visualizer' in sys.argv else 'extension.json'
        (ROOT/'tests/results'/filename).write_text(json.dumps(report,indent=2)+'\n')
        print('Capture / filtering / passthrough / stop / restart / tab closure: PASS',flush=True)
    finally:
        if ws:
            try: call('Browser.close')
            except Exception: pass
            ws.close()
        try: proc.wait(timeout=5)
        except subprocess.TimeoutExpired: proc.terminate()
        server.shutdown()

if __name__=='__main__': main()
