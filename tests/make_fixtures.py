"""Known stems: CC BY speech + original synthesized music and vowel-vocal proxy."""
from pathlib import Path
import sys
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.test-browser/python'))
import json
import wave
import numpy as np
from scipy.signal import resample_poly
import soundfile as sf

RATE = 48000
OUT = ROOT / 'tests/generated'

def save(name, data):
    with wave.open(str(OUT / f'{name}.wav'), 'wb') as f:
        f.setparams((1, 2, RATE, 0, 'NONE', 'not compressed'))
        f.writeframes((np.clip(data, -1, 1) * 32767).astype('<i2').tobytes())

def main():
    OUT.mkdir(exist_ok=True)
    speech, rate = sf.read(ROOT / 'tests/assets/speech.flac')
    speech = resample_poly(speech, RATE, rate)
    speech *= 0.09 / np.sqrt(np.mean(speech ** 2))
    speech = np.pad(speech, (RATE, RATE))
    t = np.arange(len(speech)) / RATE
    music = np.zeros_like(t)
    # Original repeating chords, plucked melody, bass and percussion; not a song recording.
    chords = [(130.81, 164.81, 196), (110, 130.81, 164.81), (87.31, 110, 130.81), (98, 123.47, 146.83)]
    for start in np.arange(0, t[-1], 0.5):
        j = int(start / 2) % len(chords)
        dt = t - start
        env = np.where((dt >= 0) & (dt < 1.8), np.exp(-np.maximum(dt, 0) * 3), 0)
        for freq in chords[j]:
            music += env * (np.sin(2*np.pi*freq*dt) + 0.25*np.sin(4*np.pi*freq*dt))
        music += 0.5 * env * np.sin(2*np.pi*chords[j][0]*4*dt)
    rng = np.random.default_rng(42)
    phase = t % 0.5
    music += 0.3 * rng.standard_normal(len(t)) * np.exp(-phase * 90)
    music /= np.sqrt(np.mean(music**2))
    # A pitched /a/ formant voice with vibrato is a vocal interference proxy, not real singing.
    fundamental = 220 * 2 ** (np.array([0, 4, 7, 5])[((t // 1) % 4).astype(int)] / 12)
    angle = 2*np.pi*np.cumsum(fundamental * (1 + 0.006*np.sin(2*np.pi*5*t))) / RATE
    vocal = np.zeros_like(t)
    for h in range(1, 25):
        freq = fundamental * h
        formant = sum(np.exp(-0.5*((freq-f)/w)**2) for f,w in [(800,100),(1150,150),(2900,250)])
        vocal += np.sin(h*angle) * (0.05 + formant) / h
    vocal *= np.sin(np.pi * (t % 1))**2
    vocal /= np.sqrt(np.mean(vocal**2))
    cases = {'clean': np.zeros_like(t), 'quiet': music*0.032, 'loud': music*0.09, 'vocals': (music*0.06 + vocal*0.06)}
    save('speech', speech)
    save('instrumental', music * 0.09)
    save('vowel-vocal', vocal * 0.06)
    for name, background in cases.items():
        save(name, speech + background)
        save(name + '-background', background)
    (OUT / 'fixtures.json').write_text(json.dumps({'rate': RATE, 'seconds': len(t)/RATE, 'cases': list(cases), 'vocalCaveat': 'Synthetic pitched vowel proxy; actual sung soundtrack listening remains pending.'}, indent=2))
    print(f'Generated {len(t)/RATE:.2f} s known-stem fixtures at {OUT}')

if __name__ == '__main__':
    main()
