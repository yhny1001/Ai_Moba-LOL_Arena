"""Mix the instrumental edit and derive frame-synchronous lighting from its transients."""

from pathlib import Path
import json
import subprocess
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
AUDIO = PUBLIC / "game2/audio"
SR = 48000
LENGTH = 150
N = LENGTH * SR
dest = PUBLIC / "pulse"
dest.mkdir(exist_ok=True)
out = np.zeros((N, 2), dtype="float32")


def track(name):
    data = subprocess.check_output(
        ["ffmpeg", "-v", "error", "-i", AUDIO / name, "-ar", str(SR), "-ac", "2", "-f", "f32le", "-"]
    )
    return np.frombuffer(data, "<f4").reshape(-1, 2)


def lay(at, audio, level=1, start=0, end=None, attack=0.012, release=0.1):
    a = audio[round(start * SR) : None if end is None else round(end * SR)]
    t = np.arange(len(a)) / SR
    env = np.sqrt(np.clip(t / attack, 0, 1) * np.clip((len(a) / SR - t) / release, 0, 1))
    i = round(at * SR)
    out[i : i + len(a)] += (a * (level * env)[:, None])[: N - i]


main = track("s16_intro_orchestral_93s.wav")
bridge = track("s16_outro_mvp_32s.wav")
# The opening previews the guitar break. Leave the full 93.2-second movement intact.
lay(0, main, 0.91, 39.695, 65.02, 0.018, 1.75)
lay(24.6, bridge, 1.04, attack=0.25, release=1.25)
lay(56, main, 1, release=0.28)
# Short, original low-frequency impacts. No speech, chants or voice-over stems.
for at, gain in [
    (0, 0.23),
    (5.52, 0.12),
    (21.99, 0.12),
    (34.67, 0.15),
    (37.59, 0.17),
    (56, 0.22),
    (64, 0.25),
    (72, 0.26),
    (84.48, 0.19),
    (95.76, 0.17),
    (117.65, 0.18),
    (123.15, 0.14),
    (143.79, 0.16),
    (148.05, 0.2),
]:
    t = np.arange(int(SR * 1.8)) / SR
    thud = np.sin(2 * np.pi * (41 * t + 2.5 * (1 - np.exp(-44 * t)))) * np.exp(-3.8 * t) * np.minimum(1, t * 420)
    lay(at, np.stack([thud, thud], 1), gain)
for k in range(1, 9):
    lay(148.4 + 0.145 * k, main, 0.13 * 0.73**k, 92.4, 93.2, 0.09, 0.19)

# A single gain change preserves the large quiet/loud contrast at the break.
ff = ["ffmpeg", "-nostdin", "-hide_banner", "-nostats", "-f", "f32le", "-ac", "2", "-ar", str(SR), "-i", "pipe:0"]
meter = subprocess.run(
    ff + ["-af", "loudnorm=I=-16.05:TP=-2.4:LRA=14:print_format=json", "-f", "null", "-"],
    input=out.tobytes(),
    capture_output=True,
    check=True,
)
meter = json.JSONDecoder().raw_decode(
    meter.stderr.decode().split("[Parsed_loudnorm")[-1].split("]", 1)[1].strip()
)[0]
gain = min(-16.05 - float(meter["input_i"]), -2.42 - float(meter["input_tp"]))
print("gain", gain, "input", meter["input_i"], meter["input_tp"])
subprocess.run(
    ff
    + [
        "-v",
        "error",
        "-af",
        f"volume={gain}dB",
        "-c:a",
        "aac",
        "-b:a",
        "288k",
        "-movflags",
        "+faststart",
        "-y",
        dest / "theme.m4a",
    ],
    input=out.tobytes(),
    check=True,
)

a = np.pad(out.mean(axis=1), (1200, 1200))
frames = np.lib.stride_tricks.sliding_window_view(a, 2400)[::800][:9000]
fft = np.abs(np.fft.rfft(frames * np.hanning(2400)))[:, :440]
flux = np.maximum(0, np.diff(np.log(1 + fft), axis=0, prepend=0)).mean(axis=1)
low = np.linalg.norm(fft[:, 1:8], axis=1)
volume = np.sqrt(np.mean(frames**2, axis=1))


def follow(x, quantile, decay):
    x = np.clip(x / np.percentile(x, quantile), 0, 1)
    for i in range(1, len(x)):
        x[i] = max(x[i], decay * x[i - 1])
    return np.rint(99 * x).astype(int)


values = np.stack(
    [follow(np.maximum(0, flux - 0.11), 99.6, 0.82), follow(low, 99, 0.88), follow(volume, 97, 0.94)], axis=1
)
(ROOT / "src/pulse/sound.json").write_text(json.dumps(values.reshape(-1).tolist(), separators=(",", ":")) + "\n")
