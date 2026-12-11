# MVP test report — 15 November 2026

## Environment and scope

- Windows x64; AMD Ryzen 7 5800X 8-Core Processor; Chrome **157.0.8103.51**, V8 15.7.112.23; 16 logical processors reported by Chrome.
- Automated tests used isolated headless Chrome profiles, a 48,000 Hz context and the shipped WASM runtime. The extension routes to Chrome's default output; the separate worker soak uses a MediaStream destination. **No physical output device was identified or recorded.** Hardware audio-device enumeration was denied by the environment. No acoustic or display capture equipment was available.
- Build: `python tools/build.py`; offline hash verification passed. No existing repository stack or AGENTS.md was present.
- Raw rerunnable results: `tests/results/browser.json`, `quality.json`, `extension.json`, `model-failure.json`, `youtube.json`. A preserved copy is in `tests/evidence/`. Generated matched WAVs are in `tests/results/` and original/stem WAVs in `tests/generated/`.

## Quality on known stems

One 4.92-second LibriSpeech utterance, padded to 6.92 seconds, mixed with original synthesized instrumental music. The vocal condition adds a synthetic pitched-vowel voice. It is **not an actual singer**. Speech-active analysis covers 4.04 seconds. Model outputs use the production 85% processed / 15% aligned original blend; the measured 480-sample model delay is removed before scoring. The model initialization, amplitude scaling and processing function are the same ones used by the playback worker.

| Condition | Fitted music change during speech at matched dialogue | Input SI-SDR | Processed SI-SDR |
| --- | ---: | ---: | ---: |
| Clean speech | No music | Exact reference | 23.08 dB |
| Quiet instrumental | −6.60 dB | 9.97 dB | 13.78 dB |
| Loud instrumental | −6.70 dB | 0.97 dB | 5.85 dB |
| Synthetic vowel vocals + instrumental | −3.64 dB | 1.17 dB | 2.58 dB |

Music change estimates the least-squares projection onto the known background stem, normalized to fitted speech gain, on speech-active samples. About 46% of the original instrumental amplitude remains relative to dialogue in the quiet/loud tests. This measures suppression during overlapping speech rather than gating pauses. Since the enhancer is nonlinear, projection does not recover independently isolated output sources; distortion and uncorrelated music also remain. SI-SDR measures both interference and artifacts relative to clean speech, not word intelligibility. The clean input is identical to its reference, so its numerical SI-SDR is effectively infinite and is not a useful baseline score.

Clean-speech fitted gain was 0.995; quiet/loud gains were 0.977/0.961. The vocal proxy's fitted dialogue gain fell to 0.831 and its residual artifact-to-dialogue ratio was −6.53 dB, indicating a substantially worse condition. Its dialogue-matched listening WAV clips 11 samples; the other matched WAVs clip none. The production worker clamps model output to the audio range and does not apply this analysis-only dialogue gain normalization.

**Human listening and word-transcription checks are pending.** No claim is made that all words remain equally intelligible or that subjective music reduction has been verified by a listener. Actual singing, more speakers, real film soundtracks, stereo/antiphase dialogue and sound effects need the manual checks. These results support a modest experimental baseline, not a general separation-quality claim.

## Timing and continuity

| Measurement | Result | Interpretation |
| --- | --- | --- |
| Model signal delay, clean-reference cross-correlation | 480 samples / **10 ms** | Measured DSP alignment, not inference time |
| Full fixed-buffer digital I/O, impulse + one-frame-delay model | 1440 samples / **30 ms** | Input impulse at 3000 emerged at 4440 at the same amplitude |
| Offline Chrome WASM frame timing | mean **0.119–0.130 ms**, p95 **0.20 ms**, worst **0.90 ms** | 480 samples per call, 694 frames per fixture |
| 30-second real-time worklet/worker run | **0 missed deadlines**, **0 late replies**, peak **2** pending jobs | 1,440,000 audio frames; no increasing application queue |
| Forced nonresponding worker | Overload signal emitted | Three misses trigger fallback; no queue growth |
| Chrome baseLatency / outputLatency estimates | **10 ms / 0 ms** | Headless diagnostics; not measured physical latency |
| Normal playback physical A/V offset | **Pending** | Requires actual display + audio recording |
| Captured passthrough physical A/V offset | **Pending** | Capture/output overhead not established |
| Filtering physical A/V offset and added total | **Pending** | **Under-50-ms target unverified** |

The 30 ms digital budget comprises fixed worker scheduling/frame buffering plus RNNoise's 10 ms signal delay. Inference runs off the audio thread even though its measured CPU cost is small, so a slow frame cannot directly stall rendering. The queue is capped at three in-flight frames and results past their slot are discarded. The live captured-fixture run recorded no counted deadline misses, one late warm-up reply and peak queue depth two; startup misses are intentionally excluded during priming. A missing processed slot plays delayed original audio, so a successful queue bound does not by itself prove inaudible glitches.

No physical end-to-end number is claimed by adding 30 ms to Chrome's latency estimates. Capture, output buffering, source resampling and the device can make the total exceed 50 ms. Normal/passthrough/filtering measurements on the same actual output are required to locate that overhead. The 10-minute stability/listening and end-of-run physical drift checks are pending; a 30-second digital run is a smoke test only.

## Integration and failure checks

Automated unpacked-extension tests used actual `tabCapture.getMediaStreamId()`, an offscreen document, the production AudioWorklet, a worker and MV3 CSP, rather than mocked capture APIs.

- **Passed:** capture and model startup on the loopback fixture page; nonzero input RMS verified captured audio reaches the worklet; filtering → passthrough → filtering; explicit stop and restart; tab closure releases capture.
- **Passed:** service-worker stop and subsequent wake return the active offscreen session. The test checks that the service-worker target ID actually changed, not only that the badge stayed on.
- **Passed:** a separate unpacked build with its WASM removed reports **“Passthrough — Filtering unavailable: Failed to fetch”** and can be stopped. The normal build retains its assets.
- **Passed:** forced stalled inference emits the bounded-buffer overload signal. Code switches to direct dry playback on that signal; model initialization failure was also exercised end to end.
- **Passed:** suspending the actual offscreen AudioContext released capture and reported an error; an invalid tab capture request cleaned up; capture could restart after both failures.
- **Pending:** human confirmation of one audible copy, normal output restoration, no audible clicks/dropouts, denied/revoked capture, repeated rapid start/stop and the longer YouTube interaction/listening checklist. A suspended context was tested; physical device loss and a crashing worklet were not.

**YouTube playback remains pending.** The page and video loaded, but the player repeatedly became paused at approximately one second and the captured input RMS was zero, including after foregrounding and resuming it. Capture/model initialization succeeded, but that does not establish YouTube audio processing. The cause of the headless player pause was not resolved. The rejected run and its playback state are recorded in `tests/evidence/youtube.json`. Follow the desktop manual steps for actual YouTube start/stop/restart, seeking, speed changes, fullscreen, navigation, speech-over-music listening and physical lip sync.

## Reproduction and remaining acceptance checks

Run the commands in README.md. `tests/analyze.py` reproduces reference projection and SI-SDR values and saves dialogue-matched WAVs. `tests/listen.html` provides all four listening conditions and a synchronized flash/click/speech marker. [MANUAL_TESTS.md](MANUAL_TESTS.md) gives the exact three-mode recording method, marker-survival validation, uncertainty calculation, YouTube checklist and continuous-run procedure.

There is no missing-model blocker: the packaged model runs. Remaining blockers to claiming the full requested outcome are physical A/V measurement, subjective intelligibility/music-reduction verification, actual sung-soundtrack testing and longer desktop playback validation. The installable build remains useful for collecting those measurements.

## UI and visualizer update — 17 November 2026

Version 0.2 adds a redesigned dark popup and three real audio spectra, with shared frequency/level scales, mono level readouts, pause/resume, stopped/quiet states and interpretation help. No fake or prerecorded visualization data is used.

Verified in isolated Chrome 157.0.8103.79 on the same Windows machine:

- A seeded broadband signal cancels below −75 dBFS in passthrough and when both reference/output are delayed by 30 ms. This checks phase/time alignment using a broadband signal rather than a periodic tone that could accidentally cancel at a wrong delay.
- With the delayed output gain at 0.5, its level is 6.02 dB below input and the residual matches the output level within 0.2 dB. Each returned spectrum has 64 finite bands. Disposing the monitor preserves the audible graph.
- Real captured speech/music reaches all three plots. Filter mode uses 30 ms input alignment; passthrough uses zero and its difference reaches the −84 dBFS display floor.
- Pausing freezes the canvas and leaves filtering running. Idle analysis nodes are disposed and recreated on demand. Stop clears the plotted levels. The existing lifecycle, service-worker replacement, output-suspension and invalid-capture recovery checks still pass with the visualizer present.
- The default popup fits within 440 × 600 CSS pixels, without horizontal overflow. Filtering/stopped screenshots were inspected; expanding help or diagnostics can scroll. Display updates are capped at one in-flight request every 80 ms and stop when the popup is hidden.

Reproduce with `python tools/browser_check.py --visualizer-only` and `python tools/extension_check.py --visualizer`. Preserved results: `tests/evidence/spectrum.json` and `tests/evidence/visualizer-extension.json`; UI preview: `docs/popup-preview.png`. These tests validate the visualization and graph behavior, not physical A/V latency or improved model separation quality. The original quality and physical-sync limitations still apply.

## Shared line graph update — 11 December 2026

Version 0.2.1 replaces the three bar charts with one overlaid line graph. Input is blue, output green, and removed/changed audio dashed amber. The frequency axis remains logarithmic, 50 Hz–16 kHz. A labeled dBFS y-axis spans 0 to −84 in 12 dB steps. Spectral band values and overall RMS legend readouts retain their existing meanings; audio processing and residual alignment are unchanged.

`python tools/extension_check.py --visualizer` passed with real captured fixture audio: one shared canvas, live readouts, pause/resume, idle cleanup, passthrough cancellation, stop clearing, and capture/recovery checks. The default UI fits 440 × 600 CSS pixels. Filtering and stopped screenshots were reviewed. Results are preserved in `tests/evidence/overlay-extension.json`; `docs/popup-preview.png` shows the updated graph.

## Tab ownership fix — 11 December 2026

Version 0.2.2 scopes badges, popup status, capture controls and spectrum requests to a tab ID. The global badge default is cleared; ON/DRY is applied only to the captured tab. Other tabs receive a stopped state and an explanation of the one-capture limit, with no captured-tab diagnostics or graph values. Their controls cannot stop, change or replace another tab's session. Closing or stopping a session retains its tab ID long enough to clean up its badge. Service-worker badge notifications re-read the current offscreen state to avoid restoring an outdated ON badge after stop.

`python tools/extension_check.py --visualizer --tab-scope` passed in a fresh isolated Chrome profile. The test opens two real fixture tabs and checks owner/other/global badge text, separate popup state, blank other-tab levels, rejected wrong-tab and unscoped spectrum requests, and unchanged owner filtering after other-tab Start/Stop/mode requests. It also verifies correct ownership and badges across actual service-worker replacement, explicit stop followed by capture on the second tab, restart, tab closure and output-suspension recovery. `python tools/extension_check.py --model-failure` also passed against the final build. Each extension test now uses a fresh temporary profile to avoid stale service-worker registrations from a previously installed unpacked build.

Preserved results: `tests/evidence/tab-scope-extension.json` and `tests/evidence/tab-scope-model-failure.json`. The reviewed other-tab UI screenshot is `docs/popup-other-tab.png`. This remains one captured tab at a time; simultaneous independent captures were not added.

## Extension icon update — 11 December 2026

Version 0.2.3 adds a speech-bubble/waveform logo. The manifest references PNG assets for both the toolbar action and extension identity; the popup uses the matching SVG. The 16, 24, 32, 48 and 128 pixel PNGs were checked for correct dimensions and alpha channels. The icon was visually reviewed, and all manifest paths and source/build parity checks passed. This asset-only update did not change audio processing.

Version 0.2.4 removes the two background bars and centers the speech bubble and its three internal bars. The final PNG and SVG assets were visually reviewed, and manifest assets and source/build parity were checked again.
