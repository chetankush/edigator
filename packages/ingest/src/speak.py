"""Narration from text with the local Kokoro model (no keys, no network). Usage: speak.py in.json out.wav
in.json: {"lines": ["sentence block", ...], "voice": "am_adam", "speed": 0.95, "gapSec": 0.7}
Each line is spoken on its own; gapSec of silence follows it. Prints {"durationSec": 12.3}."""
import json, sys, os, wave, numpy as np
from kokoro_onnx import Kokoro

a = json.load(open(sys.argv[1]))
home = os.environ.get("EDIGATOR_KOKORO", os.path.expanduser("~/.faceless-shorts/kokoro"))
k = Kokoro(os.path.join(home, "kokoro-v1.0.onnx"), os.path.join(home, "voices-v1.0.bin"))
parts, rate = [], 24000
for line in a["lines"]:
    x, rate = k.create(line, voice=a.get("voice", "am_adam"), speed=a.get("speed", 0.95), lang="en-us")
    parts += [x, np.zeros(int(rate * a.get("gapSec", 0.7)), dtype=np.float32)]
y = np.concatenate(parts)
with wave.open(sys.argv[2], "wb") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate)
    w.writeframes((np.clip(y, -1, 1) * 32767).astype("<i2").tobytes())
print(json.dumps({"durationSec": round(len(y) / rate, 2)}))
