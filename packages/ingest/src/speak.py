"""Narration from text with the local Kokoro model (no keys, no network). Usage: speak.py in.json out.wav
in.json: {"lines": ["sentence block", ...], "voice": "am_adam", "speed": 0.95, "gapSec": 0.7, "gaps": [0.3, ...]}
Each line is spoken on its own; gapSec (or that line's entry in gaps) of silence follows it.
Prints {"durationSec": 12.3, "lines": [[start, end], ...]}: each line's spoken span in seconds."""
import json, sys, os, wave, numpy as np
from kokoro_onnx import Kokoro

a = json.load(open(sys.argv[1]))
home = os.environ.get("EDIGATOR_KOKORO", os.path.expanduser("~/.faceless-shorts/kokoro"))
k = Kokoro(os.path.join(home, "kokoro-v1.0.onnx"), os.path.join(home, "voices-v1.0.bin"))
parts, rate, spans, at = [], 24000, [], 0
gaps = a.get("gaps") or []
for i, line in enumerate(a["lines"]):
    x, rate = k.create(line, voice=a.get("voice", "am_adam"), speed=a.get("speed", 0.95), lang="en-us")
    gap = np.zeros(int(rate * (gaps[i] if i < len(gaps) else a.get("gapSec", 0.7))), dtype=np.float32)
    spans.append([round(at / rate, 3), round((at + len(x)) / rate, 3)])
    at += len(x) + len(gap)
    parts += [x, gap]
y = np.concatenate(parts)
with wave.open(sys.argv[2], "wb") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate)
    w.writeframes((np.clip(y, -1, 1) * 32767).astype("<i2").tobytes())
print(json.dumps({"durationSec": round(len(y) / rate, 2), "lines": spans}))
