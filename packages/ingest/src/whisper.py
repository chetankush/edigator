"""Word timings with faster-whisper, on this machine. Usage: whisper.py <media> <model>. Prints {"words": [...]}."""
import json, sys
from faster_whisper import WhisperModel

# local_files_only: never download a model behind the user's back
model = WhisperModel(sys.argv[2], device="cpu", compute_type="int8", local_files_only=True)
# the prompt makes Whisper write fillers and false starts down instead of tidying them away
segments, _ = model.transcribe(sys.argv[1], word_timestamps=True, vad_filter=True, condition_on_previous_text=False,
                               initial_prompt="Um, so, uh, like, I was, I was going to say, um, this is, uh, word for word.")
words = []
for w in (w for s in segments for w in s.words):
    if words and not w.word.startswith(" "):  # "$1" + ",200", "30" + "%": one word in pieces
        words[-1]["text"] += w.word.strip()
        words[-1]["end"] = float(w.end)
    else:
        words.append({"text": w.word.strip(), "start": float(w.start), "end": float(w.end)})
json.dump({"words": words}, sys.stdout)
