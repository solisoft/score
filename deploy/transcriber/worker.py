"""Score's transcriber (#1259): songs sent from the editor, written down as notes.

It runs on a machine of its own (rocky-build2), never on the site's server:
it asks Score for the next song waiting (POST /transcriber/claim), fetches
its sound, and hands back, as it goes, the notes MuScriptor (Kyutai and
Mirelo; code MIT, weights CC BY-NC 4.0) hears in it, then the whole as a MIDI
file. Score is never called from outside: nothing listens here.

  1. the band, from the recording as it is;
  2. the voice, split from the band (separate.py), then on its own;
  3. both on the recording's beat grid, with the key they sound in, as MIDI.

Its key is a file of its own (KEY_FILE, made here, never sent anywhere but in
its requests); Score keeps only its SHA-256 (Transcriber.key_ok?).

  python worker.py            # forever, one song at a time
  python worker.py --once     # the next song, if there is one, then stop
"""
import base64
import io
import json
import os
import sys
import time
import traceback
import urllib.error
import urllib.request
import wave

import mido
import numpy as np
import onnxruntime
import torch

import separate

HERE = os.path.dirname(os.path.abspath(__file__))
SCORE_URL = os.environ.get("SCORE_URL", "https://score.solisoft.net").rstrip("/")
KEY_FILE = os.environ.get("TRANSCRIBER_KEY_FILE", os.path.join(HERE, "worker.key"))
WEIGHTS = os.environ.get("TRANSCRIBER_WEIGHTS", os.path.join(HERE, "weights"))
DEMUCS = os.environ.get("TRANSCRIBER_DEMUCS", os.path.join(HERE, "htdemucs_fp16weights.onnx"))
WAIT = 5  # seconds between two asks when nothing waits
REPORT_EVERY = 2.0  # seconds between two reports of new notes

# The models each effort hears the band and the voice with, and the share of
# the work each step takes (measured on rocky-build2, Dec 2026).
EFFORTS = {
    "fast": {"band": "small", "voice": "small", "shares": (0.78, 0.12, 0.10)},
    "careful": {"band": "small", "voice": "medium", "shares": (0.66, 0.12, 0.22)},
    "finest": {"band": "large", "voice": "large", "shares": (0.72, 0.03, 0.25)},
}
# A voice track this much quieter than the recording holds no voice.
SILENT_VOICE = 0.04

MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]
KEY_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]

_models = {}
_separator = None


def log(*words):
    print(time.strftime("%Y-%m-%d %H:%M:%S"), *words, flush=True)


class Score:
    """Score's side of the work, asked over HTTPS with the key."""

    def __init__(self, url=SCORE_URL, key_file=KEY_FILE):
        self.url = url
        with open(key_file) as handle:
            self.key = handle.read().strip()

    def _ask(self, method, path, body=None, raw=False):
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(self.url + path, data=data, method=method)
        request.add_header("Authorization", "Bearer " + self.key)
        request.add_header("User-Agent", "score-transcriber")
        if data is not None:
            request.add_header("Content-Type", "application/json")
        with urllib.request.urlopen(request, timeout=120) as response:
            if response.status == 204:
                return None
            payload = response.read()
            return payload if raw else json.loads(payload or b"{}")

    def claim(self):
        return self._ask("POST", "/transcriber/claim", {})

    def part(self, job, index):
        return self._ask("GET", f"/transcriber/jobs/{job}/parts/{index}", raw=True)

    def report(self, job, stage, progress, notes):
        return self._ask("POST", f"/transcriber/jobs/{job}/progress", {
            "stage": stage, "progress": round(progress, 4), "notes": notes})

    def done(self, job, midi, details):
        return self._ask("POST", f"/transcriber/jobs/{job}/done", {
            "midi": base64.b64encode(midi).decode(), **details})

    def failed(self, job, error):
        return self._ask("POST", f"/transcriber/jobs/{job}/failed", {"error": error})


def model(size):
    """MuScriptor at `size`, loaded once."""
    from muscriptor.transcription_model import TranscriptionModel
    if size not in _models:
        path = os.path.join(WEIGHTS, size, "model.safetensors")
        _models[size] = TranscriptionModel.load_model(weights_path=path, device="cpu")
    return _models[size]


def separator():
    global _separator
    if _separator is None:
        options = onnxruntime.SessionOptions()
        # The graph as it is, as the editor runs it: optimising it breaks it.
        options.graph_optimization_level = onnxruntime.GraphOptimizationLevel.ORT_DISABLE_ALL
        _separator = onnxruntime.InferenceSession(DEMUCS, options, providers=["CPUExecutionProvider"])
    return _separator


def read_wav(data):
    """The 16-bit PCM WAV the editor sent: (channels as float32 arrays, rate)."""
    with wave.open(io.BytesIO(data)) as reader:
        if reader.getsampwidth() != 2:
            raise ValueError("not a 16-bit WAV")
        rate, count = reader.getframerate(), reader.getnchannels()
        frames = np.frombuffer(reader.readframes(reader.getnframes()), dtype="<i2")
    samples = frames.reshape(-1, count).astype(np.float32) / 32768.0
    channels = [samples[:, 0], samples[:, 1 if count > 1 else 0]]
    return channels, rate


def key_of(notes):
    """The key `notes` ([lane, pitch, start, end], drums left out) sound in, as MIDI names it."""
    weight = [0.0] * 12
    for lane, pitch, start, end in notes:
        if lane != "drums":
            weight[pitch % 12] += max(end - start, 0.0)
    if sum(weight) == 0:
        return None

    def correlation(a, b):
        mean_a, mean_b = sum(a) / 12, sum(b) / 12
        top = sum((x - mean_a) * (y - mean_b) for x, y in zip(a, b))
        bottom = (sum((x - mean_a) ** 2 for x in a) * sum((y - mean_b) ** 2 for y in b)) ** 0.5
        return top / bottom if bottom else 0.0

    best = max((correlation(weight, profile[-k:] + profile[:-k]), k, mode)
               for k in range(12) for profile, mode in ((MAJOR, ""), (MINOR, "m")))
    return KEY_NAMES[best[1]] + best[2]


def with_key(midi_bytes, key):
    """The MIDI file with `key` written at its start (MuScriptor writes none)."""
    if key is None:
        return midi_bytes
    midi = mido.MidiFile(file=io.BytesIO(midi_bytes))
    midi.tracks[0].insert(0, mido.MetaMessage("key_signature", key=key, time=0))
    out = io.BytesIO()
    midi.save(file=out)
    return out.getvalue()


class Job:
    """One song: its notes reported as they come, its MIDI at the end."""

    def __init__(self, score, claim):
        self.score = score
        self.id = claim["id"]
        self.effort = EFFORTS.get(claim.get("effort"), EFFORTS["fast"])
        self.parts = int(claim["parts"])
        self.pending = []
        self.stage = "band"
        self.progress = 0.0
        self.last_report = 0.0

    def report(self, stage, progress, force=False):
        self.stage, self.progress = stage, progress
        if not force and time.time() - self.last_report < REPORT_EVERY:
            return
        self.score.report(self.id, stage, progress, self.pending)
        self.pending = []
        self.last_report = time.time()

    def hear(self, size, audio, instruments, keep, stage, base, share):
        """The note events of `audio` heard by MuScriptor `size`, those `keep` accepts, reported as they end."""
        from muscriptor.events import NoteEndEvent, NoteStartEvent, ProgressEvent
        kept = []
        for event in model(size).transcribe(audio, instruments=instruments):
            if isinstance(event, ProgressEvent):
                part = event.completed / max(event.total, 1)
                self.report(stage, base + share * part)
            elif isinstance(event, NoteStartEvent) and keep(event.instrument):
                kept.append(event)
            elif isinstance(event, NoteEndEvent) and keep(event.start_event.instrument):
                kept.append(event)
                start = event.start_event
                self.pending.append([start.instrument, start.pitch, round(start.start_time, 3),
                                     round(event.end_time, 3)])
        return kept

    def run(self):
        from muscriptor.events import NoteStartEvent
        from muscriptor.utils.midi import ExportOptions
        data = b"".join(self.score.part(self.id, index) for index in range(self.parts))
        channels, rate = read_wav(data)
        stereo = torch.from_numpy(np.stack(channels))
        band_share, split_share, voice_share = self.effort["shares"]
        self.report("band", 0.0, force=True)
        band = self.hear(self.effort["band"], (stereo, rate), None, lambda name: name != "voice",
                         "band", 0.0, band_share)
        self.report("split", band_share, force=True)
        voice = separate.vocals(channels[0], channels[1], rate, separator(),
                                lambda part: self.report("split", band_share + split_share * part))
        loudness = float(np.sqrt(np.mean(np.square(np.mean(np.stack(channels), axis=0))))) or 1e-9
        heard = []
        level = float(np.sqrt(np.mean(np.square(voice)))) / loudness
        found = sorted({e.instrument for e in band if isinstance(e, NoteStartEvent)})
        log(f"song {self.id}: the band heard as {', '.join(found) or 'nothing'}; the voice set apart at {level:.3f}"
            f" of the song's loudness ({'heard' if level >= SILENT_VOICE else 'taken as silent'})")
        if level >= SILENT_VOICE:
            self.report("voice", band_share + split_share, force=True)
            heard = self.hear(self.effort["voice"], (torch.from_numpy(voice), separate.SEP_RATE), ["voice"],
                              lambda name: name == "voice", "voice", band_share + split_share, voice_share)
        log(f"song {self.id}: {sum(isinstance(e, NoteStartEvent) for e in heard)} notes of voice")
        self.report("writing", 0.99, force=True)
        # One numbering for the starts: the voice's follow the band's.
        offset = 1 + max((e.index for e in band if isinstance(e, NoteStartEvent)), default=0)
        for event in heard:
            if isinstance(event, NoteStartEvent):
                event.index += offset
        events = sorted(band + heard,
                        key=lambda e: e.start_time if isinstance(e, NoteStartEvent) else e.end_time)
        transcriber = model(self.effort["band"])
        grid = transcriber.detect_beat_grid_for((stereo, rate), "best-effort")
        if grid is not None:
            grid = grid.with_onset_delay([e.start_time for e in events if isinstance(e, NoteStartEvent)])
        # Where each note truly starts, on the tracked beats: Score reads the rhythm from it (straight,
        # triplets, swung) and keeps how far the notes stray from their places (#1266).
        midi = transcriber.events_to_midi_bytes(iter(events), beat_grid=grid, export=ExportOptions(quantize=False))
        notes = [[e.start_event.instrument, e.start_event.pitch, e.start_event.start_time, e.end_time]
                 for e in events if not isinstance(e, NoteStartEvent)]
        key = key_of(notes)
        self.score.done(self.id, with_key(midi, key), {"key": key, "notes": len(notes)})


def once(score):
    """The next song, if one waits: True when there was one."""
    claim = score.claim()
    if not claim:
        return False
    log("song", claim["id"], claim.get("effort"), f"{claim.get('duration', 0):.0f} s")
    started = time.time()
    job = Job(score, claim)
    try:
        job.run()
        log("song", job.id, "written in", f"{time.time() - started:.0f} s")
    except Exception:
        traceback.print_exc()
        try:
            score.failed(job.id, "went_wrong")
        except Exception:
            traceback.print_exc()
    return True


def main():
    torch.set_num_threads(max(1, (os.cpu_count() or 2) // 2))
    score = Score()
    if "--once" in sys.argv:
        once(score)
        return
    log("waiting for songs from", score.url)
    while True:
        try:
            if not once(score):
                time.sleep(WAIT)
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            log("Score not reached:", error)
            time.sleep(30)


if __name__ == "__main__":
    main()
