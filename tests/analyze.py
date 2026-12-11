"""Reference projection metrics on speech-active samples; no subjective-quality claims."""
from pathlib import Path
import json
import sys
import wave
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.test-browser/python'))
import numpy as np
from scipy.signal import correlate, correlation_lags
GEN = ROOT / 'tests/generated'
RESULTS = ROOT / 'tests/results'

def read(name):
    with wave.open(str(GEN / (name+'.wav'))) as f:
        return np.frombuffer(f.readframes(f.getnframes()), dtype='<i2').astype(float) / 32768

def db(x):
    return float(20*np.log10(max(abs(x), 1e-12)))

def si_sdr(y, target):
    projection = target * (target @ y) / (target @ target)
    return db(np.linalg.norm(projection) / max(np.linalg.norm(y-projection),1e-12))

def main():
    speech = read('speech')
    clean = np.fromfile(RESULTS / 'clean-model.f32', dtype='<f4').astype(float)
    corr = correlate(clean, speech, method='fft')
    lag = int(correlation_lags(len(clean), len(speech))[np.argmax(corr)])
    # Speech activity includes low-energy words; fixed 20 ms blocks, -35 dB relative to peak RMS.
    blocks = np.pad(speech, (0, (-len(speech)) % 960)).reshape(-1,960)
    rms = np.sqrt(np.mean(blocks**2,axis=1))
    mask = np.repeat(rms > rms.max()*10**(-35/20),960)[:len(speech)]
    report = {'modelDelaySamples': lag, 'modelDelayMs': lag/48, 'speechActiveSeconds': float(mask.sum()/48000), 'method': 'Least-squares projections onto known speech and background on speech-active samples. Music remaining is normalized to fitted dialogue gain; residual includes model artifacts. Nonlinear-model projection is an estimate, not isolated output stems.', 'cases': []}
    assert lag == 480, f'Unexpected model delay {lag}; dry/wet alignment needs adjustment'
    for name in ['clean','quiet','loud','vocals']:
        mixture = read(name); background = read(name+'-background')
        raw = np.fromfile(RESULTS / (name+'-model.f32'), dtype='<f4').astype(float)
        processed = 0.85*raw[lag:lag+len(speech)] + 0.15*mixture
        # Save comparable fitted-dialogue-loudness WAVs for human listening.
        refs = np.column_stack((speech[mask], background[mask]))
        gains = np.linalg.lstsq(refs, processed[mask], rcond=None)[0]
        normalized = processed / max(gains[0], 0.05)
        with wave.open(str(RESULTS / (name+'-processed-matched.wav')), 'wb') as f:
            f.setparams((1,2,48000,0,'NONE','not compressed'))
            f.writeframes((np.clip(normalized,-1,1)*32767).astype('<i2').tobytes())
        residual = processed[mask] - refs @ gains
        report['cases'].append({'name': name, 'speechGain': float(gains[0]), 'musicGain': float(gains[1]), 'musicRemainingDbAtMatchedDialogue': None if name == 'clean' else db(gains[1]/gains[0]), 'inputSiSdrDb': si_sdr(mixture[mask],speech[mask]), 'processedSiSdrDb': si_sdr(processed[mask],speech[mask]), 'artifactToDialogueDb': db(np.linalg.norm(residual)/max(np.linalg.norm(speech[mask]*gains[0]),1e-12)), 'matchedClippedSamples': int((np.abs(normalized)>1).sum())})
    (RESULTS/'quality.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps(report,indent=2))

if __name__ == '__main__': main()
