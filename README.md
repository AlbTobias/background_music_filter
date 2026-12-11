# Dialogue Focus — Chrome MVP

An installable Manifest V3 extension for local tab audio capture and experimental speech enhancement. Chrome 116+; one captured tab at a time. No server, account, audio upload, remote script, or runtime model download. The website retains control of video, seeking and fullscreen.

**Status:** RNNoise is wired into playback. On the included short speech-over-synthesized-instrumental fixtures, fitted music projection during speech fell about 6.6–6.7 dB at matched dialogue loudness. This is a speech-enhancement baseline, not reliable soundtrack separation. Real singing and human intelligibility checks are pending. The digital filtering path adds a fixed 30 ms; **under 50 ms relative to normal playback is not yet verified** because capture/output overhead and physical A/V sync have not been measured. See [TEST_REPORT.md](TEST_REPORT.md).

## Build and install

Python 3.10+ is the only build dependency. Vendored assets and their SHA-256 hashes are included; the build is offline.

```powershell
python tools/build.py
```

1. Open `chrome://extensions/` in desktop Chrome 116 or newer.
2. Enable **Developer mode**, click **Load unpacked**, and choose this repository's **dist** folder.
3. Pin **Dialogue Focus** to the toolbar. Play a YouTube video, open the toolbar popup, and click **Start on this tab**.
4. **ON / Filtering** means the local model is active on this tab. **DRY / Passthrough** means its original captured audio is playing. Badges are shown only on the captured tab. Read the explanation in the popup if filtering is unavailable.
5. Turn **Dialogue focus** off to compare captured passthrough. **Stop** releases the stream and audio context and restores normal site audio. Start again to retry a failed model or an overloaded worker.

Each toolbar popup is scoped to the tab it opens on. Other tabs show no active badge, no audio curves and no diagnostics from the captured tab. Because this MVP captures one tab at a time, their Start button explains that another tab is active; return to that tab and stop capture before starting on a different one. Controls on another tab cannot stop or change the current capture. Start capture on a normal website; Chrome internal pages and protected media may disallow capture. Changing the checkbox while stopped sets the next session's mode in that popup. Diagnostics include the captured tab ID, sample rate, buffering, inference timings and missed deadlines.

## Live audio graph (v0.2.1)

The toolbar and extension manager use the Dialogue Focus logo: a centered mint speech bubble with three waveform bars on a dark tile. Packaged PNG sizes are 16, 24, 32, 48 and 128 pixels; the popup uses the matching vector logo. Finished assets are in `src/icons/` and are copied into `dist/` by the extension build.

The toolbar popup overlays three live frequency lines on one graph: blue **Input** (original tab audio), green **Output** (the playback mix), and dashed amber **Removed / changed** (time-aligned input minus playback). The x-axis uses the same 64 logarithmic bands from 50 Hz to 16 kHz. The y-axis shows spectral level from 0 to −84 dBFS in labeled 12 dB steps. Legend readouts show overall mono RMS levels in dBFS. The visualizer downmixes to mono, so stereo phase cancellation can hide content.

The difference is computed from audio samples before taking its spectrum. In filtering mode, only the monitoring copy of the input is delayed by the known 30 ms filter-path delay to align it with output. In passthrough it uses zero alignment delay and should show a near-silent difference. This residual includes reduced music, changed speech and processing artifacts; it is not a clean music stem or a separation-quality score. Brief transitions are hidden while the views settle. The FFT has 2048 samples (about 43 ms at 48 kHz), so it summarizes a short window rather than individual transients.

**Pause view** freezes the graph while playback continues. Monitoring runs in separate Web Audio branches, with no added playback buffering. Frequency snapshots are requested only while the popup is visible and unpaused; unused analysis branches disconnect within three seconds. No waveform data is stored or sent outside the extension. Expand **How to read this** for interpretation or **Session diagnostics** for the existing engine details.

After updating, rebuild, stop any existing capture, and click **Reload** on the extension in `chrome://extensions/`. Reopen the toolbar popup to use the new UI.

## Audio design

```text
toolbar popup -> service worker -> tabCapture.getMediaStreamId()
                                      |
                               offscreen document
                                      |
                          getUserMedia(tab stream ID)
                                      |
                         AudioContext (request 48 kHz)
                                      |
           +--------------------------+----------------------+
           |                                                 |
        dry gain                                  stereo AudioWorklet I/O
           |                                      mono 480-sample frames
           |                                                 |
           |                                       MessagePort -> worker
           |                                       local RNNoise WASM
           |                                                 |
           |                                       fixed deadline output
           |                                       85% wet + 15% aligned dry
           |                                                 |
           |                                              wet gain
           +---------------- default audio output -----------+
```

Chrome suppresses the tab's normal local output while captured; the offscreen graph restores it. Stable playback has one selected route. A brief 5 ms gain transition bridges mode changes. Passthrough uses a direct stereo Web Audio route; its added *application buffer* is zero, but tab capture and Web Audio still add unknown physical latency.

The model consumes 48 kHz mono, 480 samples per frame, with 16-bit PCM amplitude represented as float. The worklet downmixes stereo for inference and preserves 15% aligned original stereo in filtered playback. Filtered stereo width is reduced; antiphase speech can cancel in the mono path. Chrome resamples the stream to the context rate. If the context cannot actually run at 48 kHz, the extension stays in labeled passthrough rather than misfeeding the model.

The worker was chosen to protect audio rendering from inference stalls: measured inference is small, but scheduling pauses can still occur. The worklet uses fixed rings and permits at most three outstanding jobs. A frame must arrive by its scheduled output slot, 960 samples after its input block starts. Late results are discarded. RNNoise itself contributes a verified 480-sample delay, so the aligned input-to-output delay is 1440 samples / 30 ms. A missed slot uses aligned original audio. Three consecutive deadline misses latch direct passthrough; no catch-up queue or increasing buffer is used. Restart capture to recover. Epoch changes reset recurrent model state.

The offscreen document owns the session; the service worker queries it after waking. Stop, ended tracks and tab closure clean up streams, workers and contexts. Worklet failure, suspended/closed output, or a missing I/O heartbeat releases capture. Model initialization/inference failure selects original audio. Permissions are limited to `tabCapture`, `offscreen` and `activeTab`; no host permissions, content scripts, storage or analytics. The CSP permits local WASM and only same-extension connections.

## Reproduce model and browser checks

The build has no third-party Python requirements. Optional tests use these packages, installed here only under the ignored `.test-browser/python` directory:

```powershell
python -m pip install --target .test-browser/python -r tests/requirements.txt
python tools/build.py
python tests/make_fixtures.py
python tools/browser_check.py
python tests/analyze.py
python tools/extension_check.py
python tools/extension_check.py --model-failure
python tools/extension_check.py --youtube
python tools/browser_check.py --visualizer-only
python tools/extension_check.py --visualizer
python tools/extension_check.py --visualizer --tab-scope
```

`CHROME_PATH` overrides the default Windows Chrome path. Browser checks create hidden headless Chrome processes with isolated profiles inside this workspace. They do not touch your regular profile. Extension automation uses experimental CDP extension controls available in the tested Chrome 157; those test controls are not required for normal use on Chrome 116+. Browser automation writes raw results and matched listening WAVs under `tests/results/`; generated files and test profiles are ignored by Git.

The redistributable speech clip, transcript and attribution are in `tests/assets/`. Fixtures combine it with original synthesized instrumental music and a synthetic pitched-vowel vocal proxy. The generator uses fixed seeds. **The vocal proxy is not a substitute for testing an actual sung soundtrack.** See [MODEL.md](MODEL.md) for model and fixture licenses.

For listening and sync checks:

```powershell
python -m http.server 8000 --bind 127.0.0.1
```

Open `http://127.0.0.1:8000/tests/listen.html` in normal desktop Chrome. The server serves test files only; the installed extension does not require it. Follow [MANUAL_TESTS.md](MANUAL_TESTS.md) for YouTube, listening, 10-minute stability and three-mode physical latency measurements.

## Files

The original extension source and icons use the project MIT license. Bundled third-party code/model files and the speech test fixture retain their own licenses. See [MODEL.md](MODEL.md#public-repository-review--11-december-2026) for the public-repository review, component licenses and notices to preserve when redistributing.

- `src/`: extension source, including offscreen engine, worklet and inference worker.
- `vendor/`: pinned upstream runtime, WASM with embedded weights, upstream licenses, model/reference source, download URLs and hashes.
- `dist/`: ready-to-load unpacked build.
- `tests/`: licensed speech, fixture generator, listening/sync page and objective analysis.
- `tools/`: offline build and browser verification.

References: [Chrome tabCapture](https://developer.chrome.com/docs/extensions/reference/api/tabCapture), [offscreen capture example](https://developer.chrome.com/docs/extensions/how-to/web-platform/screen-capture), [MV3 CSP](https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy), [AudioWorklet](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorklet).
