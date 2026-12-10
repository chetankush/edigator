"""Tempo and beat phase of a music file: prints {"bpm": 112.2, "offsetSec": 0.04} (a beat falls at offsetSec + n * 60/bpm).
Needs numpy and scipy only. Looks at the first two minutes."""
import json, subprocess, sys
import numpy as np
from scipy.signal import stft

SR, HOP = 22050, 220
raw = subprocess.run(["ffmpeg", "-v", "error", "-t", "120", "-i", sys.argv[1], "-ac", "1", "-ar", str(SR), "-f", "s16le", "-"], capture_output=True).stdout
x = np.frombuffer(raw, "<i2") / 32768
if len(x) < SR * 5:
    print(json.dumps(None)); sys.exit()
fs, _, Z = stft(x, SR, nperseg=1024, noverlap=1024 - HOP)
M = np.log1p(50 * abs(Z))
d = np.maximum(0, np.diff(M, axis=1))
onset = d.sum(0) + 3 * d[fs < 160].sum(0)  # bass hits count triple
onset = np.maximum(onset - np.convolve(onset, np.ones(80) / 80, "same"), 0)
fr = SR / HOP
best = (0.0, 0.0, 0.0)
for bpm in np.arange(75, 180, 0.1):
    p = 60 / bpm * fr
    n = int(len(onset) / p) - 1
    for ph in np.arange(0, p, 1.0):
        s = onset[(ph + p * np.arange(n)).astype(int)].mean()
        if s > best[0]: best = (s, bpm, ph / fr)
print(json.dumps({"bpm": round(float(best[1]), 1), "offsetSec": round(float(best[2]), 3)}))
