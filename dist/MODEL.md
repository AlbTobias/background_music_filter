# Model and asset provenance

## Shipped baseline: RNNoise

- Algorithm and weights: [Xiph RNNoise](https://github.com/xiph/rnnoise), **historical** default small GRU model from source revision `9acc1e5a633e0961a5895a73204df24744f199b6`, not the much larger current RNNoise model.
- Browser runtime: [Jitsi rnnoise-wasm](https://github.com/jitsi/rnnoise-wasm), files fetched from `cb529a59a8478fe604e57986fc96afdaecfa6fb7`. The async WASM blob was last changed at `76193e87d99f1ae45b81ba2ba351ea6aa3c56b22`; that commit's RNNoise submodule points to the historical source revision above. Current Jitsi master points at a different RNNoise revision; using its current submodule would misidentify the shipped async binary. The sync bundle is not used.
- Runtime files, unmodified: `vendor/rnnoise.js` (12,265 bytes), `vendor/rnnoise.wasm` (112,141 bytes). The binary embeds the default quantized model. `rnnoise_create(0)` selects it; no external weights download is needed.
- Exact fetch URLs, sizes and SHA-256 checksums: `vendor/lock.json`, checked by every build. `vendor/model-source.c` contains the matching upstream weight arrays; `vendor/rnnoise-source.c` is the matching processing source for reference. The model is present and ran successfully in Chrome.
- Wrapper license: Apache-2.0, full text in `vendor/LICENSE-JITSI`.
- RNNoise code and distributed default weight arrays: upstream BSD-3-Clause terms, full text in `vendor/LICENSE-RNNOISE`; the weight arrays are distributed as part of the RNNoise source under this project license, with no separate weight license declared in that revision. Notices are included in the unpacked build. No training datasets are redistributed with the extension.
- Per-file RNNoise notices also apply: `vendor/rnnoise-source.c` retains the Gregor Richards/Mozilla BSD-2-Clause-style notice in the original processing source. The root project license does not replace those notices.
- Emscripten runtime and allocator: the binary's upstream build recipe pins `emscripten/emsdk:3.1.14`. Supplemental notices are in `vendor/NOTICE-RUNTIME.txt`, with complete upstream license texts in `LICENSE-EMSCRIPTEN`, `LICENSE-MUSL` and `LICENSE-COMPILER-RT`. The Emscripten MIT option is used; musl's Sun math notices are preserved separately in the notice file. The compiler-rt license is retained conservatively as part of the toolchain notice bundle; this is not a claim that every toolchain component is linked into the binary.
- Interface: 48 kHz mono; 480 samples / 10 ms per inference; float values in the approximate signed-16-bit amplitude range. Measured overlap/add delay: 480 samples / 10 ms. The application worker adds a fixed scheduling budget, yielding 30 ms total digital filter-path delay.
- Packaging: ESM glue plus local WASM, no remote code or `eval` in the runtime. MV3 uses `script-src 'self' 'wasm-unsafe-eval'` and `connect-src 'self'`. An actual unpacked-extension capture test loaded and ran this runtime under that CSP.

This model is a general speech enhancer, not a model trained specifically for dialogue/music separation. The short included instrumental tests show moderate music attenuation while speech overlaps, but do not establish performance on arbitrary films, speakers, sound effects or music. Singing can be retained as speech, suppressed inconsistently, or interfere with the dialogue estimate. Stereo is downmixed for inference. Quiet syllables can be changed; the default 15% aligned dry blend limits but does not eliminate this risk.

## Other candidate considered

[DeepFilterNet](https://github.com/Rikorose/DeepFilterNet) publishes pretrained models and a real-time full-band speech-enhancement implementation. Its code offers MIT or Apache-2.0 licensing, and its documented command-line implementation operates at 48 kHz. It was reviewed as a future candidate, **not downloaded, packaged, benchmarked or quality-tested here**. A verified streaming browser port, stateful inference graph, weight-specific license audit and measured lookahead would be required before selection. RNNoise was chosen for this build because a small, already compiled, redistributable browser runtime and matching default weights could be obtained and executed locally. Only RNNoise was empirically evaluated.

## Test assets

- `tests/assets/speech.flac`: unmodified `LibriSpeech/dev-clean/2277/149896/2277-149896-0026.flac`, extracted from the [OpenSLR LibriSpeech dev-clean archive](https://www.openslr.org/resources/12/dev-clean.tar.gz). Attribution: LibriSpeech, Vassil Panayotov, Guoguo Chen, Daniel Povey, Sanjeev Khudanpur (2015), derived from LibriVox recordings. [Dataset license: CC BY 4.0](https://openslr.org/12/); [license terms](https://creativecommons.org/licenses/by/4.0/). Filename, hash and transcript are in `tests/assets/speech.json`. Fixture transformations: resampled from 16 kHz to 48 kHz, loudness normalized, silence padded and mixed with known background stems.
- Instrumental accompaniment and synthetic pitched-vowel vocal proxy: generated by the original code in `tests/make_fixtures.py`; provided under this project's MIT license. No third-party songs or singers are used. The proxy is labeled in the UI, metrics and report.
- Generated listening files contain the transformed CC BY 4.0 speech; retain the attribution above and indicate processing/mixing when sharing them. Test assets are not shipped in the extension.

Extension source is MIT licensed; vendored assets retain their respective licenses.

## Public-repository review — 11 December 2026

The upstream licenses reviewed permit public redistribution of the identified code, embedded historical RNNoise model and speech fixture, subject to retaining their notices and attribution. This assessment concerns this pinned artifact set. It is not a legal guarantee, trademark clearance, an independent training-data-rights investigation or a certification of a complete binary SBOM.

| Material | Distribution terms | What must remain with it |
| --- | --- | --- |
| Original extension source and icon assets | Project MIT license | Root `LICENSE` and its notices |
| Jitsi Emscripten wrapper | [Upstream Apache-2.0 plus preserved historical MIT notice](https://github.com/jitsi/rnnoise-wasm/blob/cb529a59a8478fe604e57986fc96afdaecfa6fb7/LICENSE) | `vendor/LICENSE-JITSI`; its source revision has no separate NOTICE file |
| Historical RNNoise implementation and embedded C weight arrays | [Project BSD-3-Clause](https://github.com/xiph/rnnoise/blob/9acc1e5a633e0961a5895a73204df24744f199b6/COPYING), with per-file notices | `vendor/LICENSE-RNNOISE` and the existing notice in `rnnoise-source.c`; no separate research-only or non-commercial model restriction was found in that source revision |
| Emscripten JS runtime and emmalloc | [MIT option of the upstream dual license](https://github.com/emscripten-core/emscripten/blob/3.1.14/LICENSE) | `vendor/LICENSE-EMSCRIPTEN` and `vendor/NOTICE-RUNTIME.txt`, including allocator copyright |
| musl C/math routines | [MIT with additional permissive per-file math notices](https://github.com/emscripten-core/emscripten/blob/3.1.14/system/lib/libc/musl/COPYRIGHT) | `vendor/LICENSE-MUSL` and the preserved Sun notices in `vendor/NOTICE-RUNTIME.txt` |
| Toolchain compiler-rt notices | [Apache-2.0 with LLVM exceptions and legacy notices](https://github.com/emscripten-core/emscripten/blob/3.1.14/system/lib/compiler-rt/LICENSE.TXT) | `vendor/LICENSE-COMPILER-RT`, included conservatively; exceptions apply as written |
| LibriSpeech audio fixture | [CC BY 4.0 as declared by OpenSLR](https://openslr.org/12/) | `tests/assets/README.md` and `speech.json`, source/license links, and disclosure of transformations when sharing generated variants |

The six original vendor files were checked against the exact upstream Git blob IDs, rather than relying only on the local checksum manifest. The model bytes and executable files were not changed during the review. Added runtime notices are pinned by SHA-256 in `vendor/lock.json` and copied into the unpacked distribution by the ordinary build.

The model-license assessment relies on the project license applying to the published `src/rnn_data.c` weight arrays at the pinned revision; no separate weight license is declared there. Training datasets themselves are not included. DeepFilterNet was considered in documentation only and is not distributed.

The optional Python test dependencies in `tests/requirements.txt` are installed locally; their source, wheels and environments are not part of this repository or extension. No downloaded songs, YouTube video/audio files, third-party logos or font files are tracked. Screenshots are of the extension's own test UI. The current YouTube test evidence retains structured player diagnostics and a source URL; an unnecessary page-body text excerpt was removed, and future test logging no longer copies it. Older reachable commits still contain the original excerpt: no history rewriting was performed.

The baseline review examined 79 tracked files and 82 historical blob versions across four reachable commits. A targeted scan found no matches for common private-key/API-token patterns and no tracked browser profiles, local icon generator, credentials-file paths or installed dependency directories. This is a limited publication check, not a comprehensive security audit. Making the repository public also makes its existing Git author/committer metadata public; review that separately if you want to use a private/noreply email.

Keep the third-party licenses distinct from the project MIT license. When copying the extension or publishing a release, include `dist/vendor/` notices and `dist/MODEL.md`. When sharing the speech fixture or generated listening files separately, include their CC BY attribution and modification information. These licenses do not imply endorsement by Jitsi, Xiph, Mozilla, LibriSpeech or the other credited parties.
