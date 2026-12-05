"""The voice of a recording, split from the band before it is transcribed (#1259).

The same model and the same windows as the editor's own separator
(public/eui-score/audio-separate.js, #1245): Meta's HT-Demucs (MIT), exported
to ONNX by StemSplit, 7.8 s of 44.1 kHz stereo in, four stems out, each
window faded into the next. Only the voice is kept.

  vocals(left, right, rate, session, on_progress) -> mono float32 at 44.1 kHz
"""
import numpy as np

SEP_RATE = 44100
SEP_WINDOW = 343980
SEP_OVERLAP = SEP_WINDOW // 4
VOCALS = 3  # drums, bass, other, vocals


def windows_of(total):
    """The starts of the windows over `total` samples, each a quarter over the next."""
    stride = SEP_WINDOW - SEP_OVERLAP
    count = max(1, -(-total // stride))
    return [i * stride for i in range(count)]


def fade_of(length=SEP_WINDOW, overlap=SEP_OVERLAP):
    """A window's weight: up over `overlap`, flat, down over `overlap`."""
    weight = np.ones(length, dtype=np.float32)
    up = np.arange(overlap, dtype=np.float32) / max(overlap - 1, 1)
    weight[:overlap] = np.minimum(weight[:overlap], up)
    weight[length - overlap:] = np.minimum(weight[length - overlap:], up[::-1])
    return weight


def resampled(channel, rate):
    """`channel` at 44.1 kHz, by linear interpolation (as the editor does)."""
    if rate == SEP_RATE:
        return channel.astype(np.float32)
    length = max(1, round(len(channel) * SEP_RATE / rate))
    at = np.arange(length) * (rate / SEP_RATE)
    return np.interp(at, np.arange(len(channel)), channel).astype(np.float32)


def vocals(left, right, rate, session, on_progress=lambda part: None):
    """The voice of the stereo pair (`left`, `right` at `rate`), mono at 44.1 kHz."""
    left, right = resampled(left, rate), resampled(right, rate)
    total = len(left)
    out = np.zeros(total, dtype=np.float32)
    weight = np.zeros(total, dtype=np.float32)
    fade = fade_of()
    starts = windows_of(total)
    mix = np.zeros((1, 2, SEP_WINDOW), dtype=np.float32)
    for number, start in enumerate(starts):
        on_progress(number / len(starts))
        length = min(SEP_WINDOW, total - start)
        mix.fill(0)
        mix[0, 0, :length] = left[start:start + length]
        mix[0, 1, :length] = right[start:start + length]
        stems = session.run(["stems"], {"mix": mix})[0]
        voice = (stems[0, VOCALS, 0, :length] + stems[0, VOCALS, 1, :length]) / 2
        out[start:start + length] += voice * fade[:length]
        weight[start:start + length] += fade[:length]
    on_progress(1.0)
    return out / np.maximum(weight, 1e-8)
