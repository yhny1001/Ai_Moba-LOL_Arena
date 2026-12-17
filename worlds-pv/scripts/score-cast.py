"""Mix a 150s live edit with previously recorded Drama-3 takes. No network calls."""

import json
from pathlib import Path
import subprocess as sp
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "out/live-work"
SOUNDS = ROOT.parent / "apps/arena-web/public/assets/audio"
PULSE = ROOT / "public/pulse"
RATE = 48000
N = RATE * 150
CAPTIONS = []
# English male sports commentator EN_A1_PIB, Fish Drama 3. All pass timings are relative to first sound.
# Name, film time, tempo, vocal emphasis (dB), caption timing and Chinese copy.
READS = [
    ("setup", 3.27, 1.00, -1.0, [(0, "盯住这条血条。")]),
    ("burst", 6.34, 1.16, 1.3, [(0, "从满血到倒下！"), (2.26, "只用了 0.25 秒！")]),
    ("code", 22.21, 1.02, -0.6, [(0, "刚才这十位选手"), (1.95, "都在自己写代码。")]),
    ("draft", 32.08, 1.02, -0.5, [(0, "教练负责选阵容。")]),
    ("alone", 37.73, 1.01, -0.6, [(0, "开局以后，就靠她们自己了。")]),
    ("jungle", 58.24, 1.06, 0.2, [(0, "打野先倒了！")]),
    ("lost", 62.05, 1.05, 0.35, [(0, "已经倒了两人！")]),
    ("look", 63.92, 1.17, 0.1, [(0, "看 DeepSeek，还在打！")]),
    ("first", 67.00, 1.04, 0.65, [(0, "收掉一个！")]),
    ("double", 68.47, 1.08, 1.15, [(0, "双杀！")]),
    ("rewind", 70.77, 1.11, -1.5, [(0.46, "等等，倒回去看。")]),
    ("learn", 74.04, 1.05, -1.25, [(0, "回到训练营，模型会复盘。")]),
    ("rewrite", 79.34, 1.03, -0.9, [(0, "然后，自己改写策略。")]),
    ("rival", 87.63, 1, -0.8, [(0, "对手也会改。")]),
    ("pit", 90.22, 1, -0.4, [(0, "两边都想拿大龙。")]),
    ("eyes", 94.05, 1.02, 0.4, [(0, "看打野 Grok 的位置！")]),
    ("nash", 96.90, 1.13, 1.5, [(0, "抢到了！"), (1.46, "Grok 惩戒抢下大龙！")]),
    ("base", 103.91, 1.08, 0.55, [(0, "攻上高地了！")]),
    ("three", 110.48, 1.11, 0.85, [(0, "两秒多，全美班连拿三人！")]),
    ("focus", 118.89, 1, -0.95, [(0, "现在，看 Kimi。")]),
    ("down", 122.21, 1.0, 0.2, [(0, "第一个！")]),
    ("another", 127.21, 1.05, 0.75, [(0, "第二个！")]),
    ("take", 129.77, 1.13, 1.30, [(0, "Kimi 收下第三个！"), (1.71, "这波打得太漂亮了！")]),
    ("ten", 134.61, 1.01, -0.55, [(0, "十个大模型，每队五人。")]),
    ("back", 141.52, 1.00, -0.45, [(0, "你站哪边？")]),
    ("brand", 145.98, 1.00, -0.1, [(0, "欢迎来到 AI MOBA 竞技场。")]),
]
loud = {"burst", "first", "double", "nash", "three", "take", "another", "down"}


def load(p, mono=False, fx=None):
    channels = 1 if mono else 2
    ff = ["ffmpeg", "-v", "error", "-nostdin", "-i", str(p)]
    if fx:
        ff += ["-af", fx]
    x = np.frombuffer(sp.check_output(ff + ["-ar", str(RATE), "-ac", str(channels), "-f", "f32le", "-"]), "<f4")
    return x.copy() if mono else x.reshape(-1, 2).copy()


def db(v):
    return np.power(10.0, np.array(v, dtype="f") / 20)


def rms(a):
    return 20 * np.log10(max(0.000001, np.sqrt(np.mean(a * a))))


def envelope(n, keys):
    x, y = zip(*keys)
    return np.interp(np.arange(n, dtype="f"), np.array(x) * RATE, y).astype("f")


def insert(buf, sec, x, level=0.0, fadein=0.007, fadeout=0.03):
    k = round(sec * RATE)
    dest = buf[k : k + len(x)]
    z = len(dest)
    if z == 0:
        return
    env = np.minimum(1, np.arange(z, dtype="f") / (RATE * fadein)) * np.minimum(
        1, np.arange(z, dtype="f")[::-1] / (RATE * fadeout)
    )
    dest[:] += x[:z] * (env * db(level))[:, None]


bed = load(PULSE / "theme.m4a")[:N]
# Keep the championship guitar entrances. Drop to the in-game underscore in the strategy room
# and the late-game cue on the first reversal, opening space before the next orchestral hit.
for a, b, p, seek, target in [(21.9, 37.5, "bgm_mid", 0.12, -17.75), (56.44, 70.52, "bgm_fight", 10.82, -16.3)]:
    hits = load(SOUNDS / "bgm" / (p + ".mp3"))[round(seek * RATE) :][: round((b - a) * RATE)]
    w = bed[round(a * RATE) : round(b * RATE)]
    c = envelope(len(w), [(0, 0), (0.55, 1), (b - a - 0.42, 1), (b - a, 0)])
    w[:] = np.sqrt(1 - c)[:, None] * w + np.sqrt(c)[:, None] * hits * db(target - rms(hits))
# Strip away the band for the last fraction of a second before the steal, then bring it back.
bed *= db(
    envelope(
        N,
        [
            (0, 0),
            (2.65, 0),
            (2.98, -3),
            (5.45, -3),
            (5.93, -10),
            (6.07, -1),
            (10.8, -0.7),
            (11, 0),
            (55.5, 0),
            (56.45, -0.8),
            (70.19, 0),
            (70.49, -9),
            (73.15, -7),
            (75, 0),
            (88.8, 0),
            (90, -1),
            (94.65, -1.5),
            (95.72, -4),
            (96.32, -12),
            (96.61, -12),
            (96.79, 1),
            (100.41, 0.6),
            (101, 0),
            (116.8, 0),
            (118.1, -1.3),
            (121.73, -3),
            (121.96, 0.6),
            (126, -1),
            (129.33, -5),
            (129.53, 0.2),
            (136, 0),
            (143.7, 0),
            (149, -1),
            (149.91, -80),
        ],
    )
)[:, None]
bus = np.zeros((N, 2), dtype="f")
game = np.zeros_like(bus)
gain = np.zeros(N, dtype="f")
last = 0
for idx, (name, at, tempo, emphasis, phrases) in enumerate(READS):
    src = PULSE / "calls" / (name + ".mp3")
    # Gentle broadcast EQ and variable phrasing. No shift of pitch during retiming.
    x = load(
        src,
        True,
        (
            "highpass=f=87,equalizer=f=300:t=q:w=1.1:g=-1.4,"
            + "equalizer=f=3500:t=q:w=1.25:g=1.0,equalizer=f=7150:t=q:w=2.0:g=-2,"
            + "acompressor=threshold=0.09:ratio=2.45:attack=9:release=93:makeup=1.4,"
            + "atempo="
            + str(tempo)
        ),
    )
    audible = np.where(abs(x) > max(0.00055, np.max(abs(x)) * 0.0075))[0]
    x = x[max(0, audible[0] - round(0.036 * RATE)) : min(len(x), audible[-1] + round(0.079 * RATE))]
    n = len(x)
    dur = n / RATE
    if at < last:
        raise RuntimeError((name, at, last))
    last = at + dur
    print(name, round(at, 2), round(last, 3), round(dur, 2), flush=True)
    x *= db(-15.45 + emphasis - rms(x))
    x = 0.93 * np.tanh(x / 0.93)
    insert(bus, at, np.stack([x, x], 1), fadein=0.005, fadeout=0.031)
    if name in loud or name in {"base", "brand"}:
        for t, l in [(0.059, -22), (0.121, -26), (0.175, -31)]:
            insert(bus, at + t, np.stack([x, np.roll(x, 312)], 1), l)
    for j, (pos, phrase) in enumerate(phrases):
        onset = at + pos / tempo
        out = (
            at + phrases[j + 1][0] / tempo
            if j + 1 < len(phrases)
            else min(at + max(1.03, dur + 0.13), (READS[idx + 1][1] - 0.05) if name != "brand" else 148.96)
        )
        CAPTIONS.append(
            dict(
                fromTime=onset,
                toTime=out,
                line=phrase,
                excited=name in loud,
                up=name in {"ten", "brand"},
                printed=name == "back",
            )
        )
    d = round((at - 0.18) * RATE)
    level = -8.6 if name in loud else -10.3
    dler = envelope(
        round((dur + 0.61) * RATE), [(0, 0), (0.165, level), (0.18 + dur - 0.05, level), (0.18 + dur + 0.43, 0)]
    )
    gain[d : d + len(dler)] = np.minimum(gain[d : d + len(dler)], dler)
# The live montage uses the arena's own sounds at the corresponding cast, hit and kill frames.
cache = {}


def effect(name, t, volume, pan=0.0):
    if name not in cache:
        x = load(SOUNDS / "sfx" / (name + ".mp3"))
        cache[name] = x / max(0.001, np.max(abs(x)))
    x = cache[name] * np.array([1 - max(0, pan), 1 + min(0, pan)], dtype="f")
    insert(game, t, x, volume, fadein=0.0006, fadeout=0.06)


for p in sorted((WORK / "shots").glob("*.json")):
    s = json.loads(p.read_text())
    ticks = np.array([r[0] for r in s["ledger"]])
    prev = -1.0
    for e in s["events"]:
        f = np.searchsorted(ticks, e["tick"])
        if f >= len(ticks):
            continue
        at = (s["from"] + f) / 60
        kind = e["kind"]
        if kind == "kill":
            effect("kill_drop", at, -10.9)
            effect("crit_impact", at + 0.017, -13)
        elif kind == "epic_objective":
            effect("summoner_smite", at, -7.3)
            effect("ult_impact", at + 0.048, -9.8)
        elif kind == "cast" and e["slot"] == "R":
            effect("ult_impact", at, -17, 0.22 if e["seatId"].startswith("R") else -0.22)
        elif kind == "missile_hit" and at - prev > 0.195:
            target = e.get("targetId", "")
            if not target or target[0] not in ("R", "B"):
                continue
            prev = at
            effect("skill_hit", at, -19, 0.28 if target[0] == "B" else -0.28)


# Short filtered tails, rather than an additional voice, bridge the cuts.
def sweep(start, length, level, down=False):
    t = np.arange(round(length * RATE), dtype="f") / RATE
    u = t / length
    rng = np.random.default_rng(int(start * 600))
    w = rng.standard_normal(len(t))
    noise = np.convolve(w, np.hanning(18) / 18, "same")
    u2 = 1 - u if down else u
    x = np.sin(2 * np.pi * (44 * t + 106 * length * u2**3)) * 0.11 + noise * 0.51
    x *= np.sin(u * np.pi) ** 1.5
    insert(game, start, np.stack([(1.2 - u) * x, (0.25 + u) * x], 1), level)


for k in [
    2.77,
    11,
    16.48,
    22,
    27.5,
    31.5,
    37.5,
    40.5,
    43.7,
    46.9,
    50.1,
    53.3,
    56.5,
    70.5,
    73,
    77.48,
    84.54,
    89.9,
    96.6,
    103.4,
    113.5,
    132,
    134.15,
    139.62,
    145.1,
]:
    sweep(k - 0.32, 0.53, -6 if k in (70.5, 96.6, 132) else -9)
sweep(72.94, 4.48, -12, True)
bed *= db(gain)[:, None]
game *= db(gain * 0.27)[:, None]
mix = bus + game + 0.91 * bed
mix *= envelope(N, [(0, 0), (0.012, 1), (149.36, 1), (149.94, 0)])[:, None]
# Two passes produce a stereo AAC master and a measured caption track.
ff = ["ffmpeg", "-nostdin", "-hide_banner", "-nostats", "-f", "f32le", "-ac", "2", "-ar", "48000", "-i", "-"]
norm = "loudnorm=I=-16.05:TP=-2.65:LRA=12"
proc = sp.run(
    ff + ["-af", norm + ":print_format=json", "-f", "null", "-"],
    input=mix.tobytes(),
    capture_output=True,
    check=True,
)
stats = json.JSONDecoder().raw_decode(proc.stderr.decode().split("[Parsed_loudnorm")[-1].split("]", 1)[1].strip())[
    0
]
print(stats)
filt = (
    norm
    + ":measured_I="
    + stats["input_i"]
    + ":measured_LRA="
    + stats["input_lra"]
    + ":measured_tp="
    + stats["input_tp"]
    + ":measured_thresh="
    + stats["input_thresh"]
    + ":offset="
    + stats["target_offset"]
    + ":linear=true,aresample=48000"
)
sp.run(
    ff
    + [
        "-v",
        "error",
        "-af",
        filt,
        "-c:a",
        "aac",
        "-b:a",
        "288k",
        "-movflags",
        "faststart",
        "-y",
        WORK / "mix.m4a",
    ],
    input=mix.tobytes(),
    check=True,
)


def stamp(f):
    ms = round(f * 1000 / 60)
    return f"00:{ms // 60000:02d}:{(ms // 1000) % 60:02d},{ms % 1000:03d}"


listing = ""
for j, c in enumerate(CAPTIONS):
    c["from"] = round(c.pop("fromTime") * 60)
    c["to"] = round(c.pop("toTime") * 60)
    listing += f"{j + 1}\n{stamp(c['from'])} --> {stamp(c['to'])}\n{c['line']}\n\n"
(WORK / "calls.json").write_text(json.dumps(CAPTIONS, ensure_ascii=False, indent=2) + "\n")
out = ROOT / "out/cast"
out.mkdir(parents=True, exist_ok=True)
(out / "AI-MOBA-Cast.zh-CN.srt").write_text(listing, encoding="utf8")
