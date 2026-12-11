# Desktop listening and physical latency verification

These checks remain pending unless explicitly recorded in TEST_REPORT.md. Headless automation cannot establish that a human hears one copy, intelligible words, or correct physical lip sync.

## Setup

1. Record date, Chrome full version (`chrome://version`), OS, CPU, memory, selected default output device, wired/USB/Bluetooth connection, output sample rate and enhancements. Keep device, volume and processing settings fixed across all three modes. Prefer wired output for the first measurement; do not infer wired timing from Bluetooth.
2. Build and load `dist/` following README.md. Generate fixtures and processed references with the documented optional test commands. Start the loopback HTTP server, then open `http://127.0.0.1:8000/tests/listen.html`.
3. Use headphones at a comfortable volume for speech comparisons. Use speakers plus a high-frame-rate camera/recorder for the physical marker test. Record both the screen and actual output audio on the same device, preferably with audio at 48 kHz and video at 240 fps. Disable automatic audio effects where possible. Keep the camera and speaker distance fixed (sound travel adds about 2.9 ms per metre).

## Capture and YouTube lifecycle

1. With capture stopped, play the loud fixture and then a YouTube video with continuous speech/music. Start from the toolbar on the playing tab. Confirm **Filtering** and exactly one audible copy; compare with the checkbox off (**Passthrough**) and **Stop capture** (normal audio). Verify volume is reasonable; do not mistake downmix changes for isolation.
2. Repeat start, checkbox off/on, stop and restart five times. Confirm no silence after stop, doubled audio, increasing delay, lingering capture indicator or accumulated offscreen contexts. `chrome://extensions` exposes the current offscreen document under Inspect views; there should be one during capture and none after the explicit Stop button completes.
3. While capturing YouTube, pause/resume, seek forward/back, change playback speed, enter/exit fullscreen, and move to another video. These controls should remain the site's responsibility. Check for transient artifacts and whether capture survives YouTube navigation.
4. Open another tab: it must have no ON/DRY badge, no live graph and no diagnostics belonging to the captured tab. Its popup explains that another tab is being processed, with Start and Stop disabled. Changing its focus checkbox must not affect the captured tab. Return to the captured tab, stop, then start on the second tab: the badge and session should move to the second tab only. Close the captured tab: capture ends and its tab-specific badge disappears.
5. Terminate the extension service worker using `chrome://serviceworker-internals/` if available, or its debugging tools, while the offscreen document remains alive. Reopen the toolbar; status should recover without recapturing. Explicit Stop should still work.
6. Try Start on a restricted `chrome://` page. An error must leave normal browser audio available. Test an ended/revoked stream if Chrome exposes a Stop sharing/capture control.
7. With the offscreen DevTools console selected, run `queryObjects(AudioContext).forEach(c => c.suspend())`. Output suspension should release capture rather than leave the tab muted. To simulate model failure automatically, run `python tools/extension_check.py --model-failure`; it uses a separate build copy with its WASM deliberately removed. The normal build is untouched.

## Listening and words

1. Stop capture. For each fixture (clean, quiet instrumental, loud instrumental, synthetic vocals proxy), compare **Original** with **Processed, dialogue loudness matched**. These processed files have the model's 10 ms delay removed and are normalized using the fitted speech component. The vocal fixture has 11 clipped samples in the matched reference; note this limitation when judging artifacts.
2. Read the transcript: “The long drizzle had begun. Pedestrians had turned up collars and trousers at the bottom.” Listen blind if possible and transcribe before looking. Record missed/changed words, consonant clarity, word endings, pumping and musical noise. Score each condition for dialogue clarity and music loudness on a consistent 1–5 scale. This single short speaker is a smoke test, not an intelligibility study.
3. Play the **Original** file through live filtering and compare it with captured passthrough. Match dialogue loudness by ear rather than total programme loudness. Confirm that music is reduced **during words**, not only during speech pauses.
4. Repeat with several actual dialogue-over-instrumental videos and music containing an actual singer. Record URLs, segments, listening notes and rights if redistributing clips. Determine whether singing remains, competes with dialogue, or gets distorted. The synthetic proxy does not establish real singing performance.

## Three-mode A/V measurement

1. On the test page, click **Start sync marker**. A flash and click share the source AudioContext timeline; a short real speech segment follows the click by 100 ms. Flash timing uses the same source clock in all modes, without output-latency compensation. Source playback latency appears in the normal baseline. Display refresh and camera uncertainty remain.
2. Record at least 20 events in **normal playback** (capture stopped). Do not record the screen with Chrome's own tab audio capture; that would measure a different path. Record actual display and speakers together.
3. Without changing device, camera position or page, collect 20 events in **extension passthrough**, then 20 in **filtering**. Exclude the first two events after a mode change.
4. In the audio recording, check that the click survives filtering. If it does not, use the earliest reproducible speech waveform landmark and the corresponding normal-mode speech landmark; the fixed 100 ms speech scheduling offset cancels in the mode differences. Do not compare a normal-mode click against a filtering-mode syllable. If no common landmark survives reliably, the marker method is invalid: use a speech-shaped marker or another clip and document it.
5. For each event, measure `O = audio landmark time − first white-flash frame time`. Positive means audio follows video. Report median, min/max and spread for each mode. Added passthrough delay is `median(O_passthrough) − median(O_normal)`. Added total filtering delay is `median(O_filtering) − median(O_normal)`. Filtering-only addition is `median(O_filtering) − median(O_passthrough)`.
6. At 240 fps, one frame is 4.17 ms; at 60 fps, 16.67 ms. Include at least display refresh/camera quantization uncertainty, audio landmark ambiguity and trial variation. A measured median near 50 ms with broad uncertainty does not establish the target. Report **<50 ms achieved** only when the measured total and stated uncertainty support it.
7. If filtering misses 50 ms, attribute the measured passthrough excess to capture/routing/device overhead; compare the additional filtering excess with the digital 30 ms budget. Worker inference and `baseLatency`/`outputLatency` are diagnostic values, never substitutes for this measurement. The video is not delayed to compensate.

## Continuous run

Play a long YouTube speech/music video for at least 10 minutes. Copy popup diagnostics at start, 1 minute, 5 minutes and 10 minutes. Record `io.frames`, `misses`, `late`, `peakPending`, inference mean/p95/max, mode and subjective glitches. Queue depth must stay at most three; repeated misses should produce labeled passthrough. Repeat the physical sync sample near the end to check for drift. No increasing delay should appear: late results are discarded, never played later to catch up. A bounded queue alone cannot prove glitch-free output, so document what was actually heard.

Record results in TEST_REPORT.md, including any failures and limitations.
