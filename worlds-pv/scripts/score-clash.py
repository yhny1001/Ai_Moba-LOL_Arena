"""Score the 179 second AML VS CNL film from the selected takes and real arena events."""
import json
import math
import argparse
import tempfile
import wave
from pathlib import Path
import subprocess as sp

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
LIB = ROOT / "public/clash"
WORK = ROOT / "out/clash-work"
SOUNDS = ROOT.parent / "apps/arena-web/public/assets/audio"
OUT = ROOT / "out/clash-v8"
OUT.mkdir(exist_ok=True, parents=True)
RATE = 48000
N = 179 * RATE
DIALOGUE = json.loads((ROOT / "src/clash/lines.json").read_text())
rng = np.random.default_rng(61079)


def pcm(path, mono=False, filt=None):
    command = ["ffmpeg", "-nostdin", "-v", "error", "-i", str(path)]
    if filt:
        command += ["-af", filt]
    raw = sp.check_output(command + ["-ar", str(RATE), "-ac", "1" if mono else "2", "-f", "f32le", "-"])
    a = np.frombuffer(raw, dtype="<f4")
    return a.copy() if mono else a.reshape(-1, 2).copy()


def db(x):
    return np.power(10, np.asarray(x, dtype="f") / 20)


def level(x):
    return 20 * math.log10(max(1e-8, float(np.std(x))))


def env(n, keys):
    times, gains = zip(*keys)
    return np.interp(np.arange(n, dtype="f"), np.array(times) * RATE, gains).astype("f")


def insert(bus, at, x, gain=0, attack=.006, release=.045, pan=0):
    offset = round(at * RATE)
    if offset < 0:
        x, offset = x[-offset:], 0
    lane = bus[offset:offset + len(x)]
    n = len(lane)
    if n == 0:
        return
    ramp = np.arange(n, dtype="f")
    v = np.minimum(1, ramp / (RATE * attack)) * np.minimum(1, ramp[::-1] / (RATE * release))
    if x.ndim == 1:
        x = x[:, None]
    lane[:] += ((v * db(gain))[:, None] * x[:n]) * np.sqrt([1 - pan, 1 + pan])


def retime(samples, frames):
    # Use Rubber Band's R3 offline engine only where a phrase needs to fit a locked cut.
    if len(samples) == frames:
        return samples
    with tempfile.TemporaryDirectory(dir=WORK) as temp:
        wav_in, wav_out = (Path(temp) / f"{name}.wav" for name in ("in", "out"))
        with wave.open(str(wav_in), 'wb') as writer:
            writer.setparams((1, 4, RATE, 0, 'NONE', 'not compressed'))
            writer.writeframes((np.clip(samples.astype('d'), -1, 1) * 2147483647).astype('<i4').tobytes())
        sp.run(["rubberband", "-q", "-3", "-D", str(frames / RATE), wav_in, wav_out], check=True)
        y = pcm(wav_out, True)
    if abs(len(y) - frames) > 48:
        raise ValueError(f"Unexpected duration after retiming: {len(y)} vs {frames} samples")
    return np.pad(y[:frames], (0, max(0, frames - len(y))))


def read_line(line):
    # Each edit is [dry in, dry out, film in, film out] in seconds. Captions are
    # separate, in film frames, so a new take never moves a single graphic.
    source, who, edits = line['source'], line['who'], line['edits']
    src = pcm(LIB / "voice" / (source + ".mp3"), True)
    start = round(edits[0][2] * RATE)
    x = np.zeros(round(edits[-1][3] * RATE) - start, "f")
    for a, b, t, end in edits:
        first, last = round(a * RATE), round(b * RATE)
        i, j = round(t * RATE) - start, round(end * RATE) - start
        if first < 0 or last > len(src) or last <= first or i < 0 or j <= i:
            raise ValueError(f"{source}: invalid source or destination interval")
        part = retime(src[first:last], j-i)
        part[:240] *= np.linspace(0, 1, 240)
        part[-480:] *= np.linspace(1, 0, 480)
        x[i:j] = part

    # Distinct broadcast mic profiles. The original frequencies of all voices are retained.
    cast = who == "OB"
    bright = who in ("DeepSeek", "Qwen", "Gemini", "Seed")
    filt = (
        f"highpass=f={108 if cast else 64 if who == 'VO' else 80},"
        f"equalizer=f=315:t=q:w=1:g={-0.7 if bright else -1.6},"
        f"equalizer=f=2700:t=q:w=1.25:g={-0.65 if bright else 1},"
        f"equalizer=f=7200:t=q:w=1.8:g={-3.3 if bright else -2.3},"
        "acompressor=threshold=0.09:ratio=2.45:attack=8:release=102:makeup=1.25"
    )
    raw = sp.check_output(["ffmpeg", "-nostdin", "-v", "error", "-f", "f32le", "-ar", str(RATE),
                           "-ac", "1", "-i", "-", "-af", filt, "-f", "f32le", "-"], input=x.tobytes())
    x = np.frombuffer(raw, "<f4").copy()
    blocks = x[:len(x)//960*960].reshape(-1, 960)
    energies = np.std(blocks, axis=1)
    active = blocks[energies > (.064 * energies.max())]
    target = (-15.4 if cast else -16.75 if who == "VO" else -16.45)
    x *= db(target + line.get("gain", 0) - level(active))
    return .92 * np.tanh(x / .92)


def stamp(t):
    ms = round(1000 * t)
    return f"00:{ms // 60000:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}"


def speech():
    dry = np.zeros((N, 2), "f")
    returns = np.zeros_like(dry)
    duck = np.zeros(N, "f")
    last = 0
    captions = []
    for line in DIALOGUE:
        name, who = line["cue"], line["who"]
        at, to = line["edits"][0][2], line["edits"][-1][3]
        x = read_line(line)
        if at < last:
            raise RuntimeError(f"{name}: overlap of {last-at:.3f}s")
        print(f"{name:<15} {at:7.2f} - {to:6.2f}  gap {at-last:5.2f}  {level(x):.1f} dB")
        last = to
        insert(dry, at, x, release=.018)
        if who == "OB":
            for delay, gain in ((.044,-21),(.107,-24),(.158,-28),(.23,-32),(.266,-36)):
                insert(returns, at + delay, np.stack((x, np.roll(x, 342)), axis=-1), gain)
        elif name in ("hook_c", "america", "challenge_alt"):
            for delay, gain in ((.12,-26),(.223,-30),(.323,-35)):
                insert(returns, at + delay, x, gain, pan=.3)
        elif who != "VO" and name != "bring_d":
            # Short early reflections give the portraits a common room.
            for delay, gain, pan in ((.032,-27,-.64),(.047,-29,.71),(.073,-33,-.2)):
                insert(returns, at + delay, x, gain, pan=pan)
        for _, _, begin, end in line['edits']:
            length = end - begin
            start = round((begin - .15) * RATE)
            d = duck[start:start+round((length + .47) * RATE)]
            dip = -6.4 if who == "OB" else -8.65
            d[:] = np.minimum(d, env(len(d), [(0,0), (.14,dip), (.08+length,dip), (.47+length,0)]))
        captions.extend(dict(start=a, end=b, text=text, who=who, cue=name) for a,b,text in line["captions"])
    (WORK/"captions.json").write_text(json.dumps(captions, ensure_ascii=False, indent=2))
    (OUT/"AML-VS-CNL.zh.srt").write_text("".join(
        f"{j+1}\n{stamp(c['start']/60)} --> {stamp(c['end']/60)}\n{c['text']}\n\n" for j,c in enumerate(captions)))
    sp.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "f32le", "-ar", str(RATE),
            "-ac", "1", "-i", "-", "-c:a", "flac", "-sample_fmt", "s32", str(WORK/"dialogue.flac")],
           input=dry[:, 0].tobytes(), check=True)
    return dry + returns, duck


def music(alternate):
    """Keep the pulse running beneath camera cuts, captions and whole lines of speech."""
    score = np.zeros((N, 2), "f")
    tone = "highpass=f=34,equalizer=f=2300:t=o:w=1.9:g=-2.4"
    pursuit = pcm(LIB / "music/pursuit.mp3", filt=tone)
    bar = 240 / 88
    # The downbeat that resolves the last guitar solo coincides with the triple kill.
    downbeat = 167.25 - 61 * bar
    origin = downbeat - .018

    def phrase(track, offset, start, end, fade_in, fade_out):
        # Equal-power overlaps finish on the attack. Only one kick plays on the downbeat.
        first = round(start * RATE)
        a = first - round(offset * RATE)
        n = round(end * RATE) - first
        k = track[a:a+n].copy()
        if a < 0 or len(k) != n:
            raise ValueError(f"Music source outside range at {start} - {end}")
        for edge, secs in ((k, fade_in), (k[::-1], fade_out)):
            count = round(secs * RATE)
            edge[:count] *= np.sin(np.linspace(0, np.pi/2, count, dtype="f"))[:, None]
        score[first:first+n] += k

    # Ride musical phrases, leaving the gaps in the performances intact.
    rides = [
        (0, -7.4), (6, -7.4), (9.8, -10), (11, -9), (12.2, -5.5), (20.6, -5.5),
        (24, -9.5), (32, -9.5), (35.5, -8), (38.7, -13), (45.9, -13), (48.9, -7.6),
        (55, -7.6), (58.3, -10.8), (65, -10.8), (68.6, -6.7), (77, -6.7),
        (81, -11.5), (85.5, -12.8), (90, -11), (93.8, -10.8), (96.9, -12.2),
        (101.6, -12.2), (105.2, -11.5), (108, -11.5),
    ]
    if alternate:
        # Reprise the 12-bar piano-to-strings bridge before the last refrain.
        bridge = downbeat + 41 * bar
        solo = bridge + 12 * bar
        phrase(pursuit, origin, origin, bridge, .009, .24)
        phrase(pursuit, origin + 20 * bar, bridge - .24, solo, .24, .16)
        phrase(pursuit, origin + 12 * bar, solo - .16, 172, .16, .24)
        rides += [
            (111, -11.4), (114, -9), (122, -8.6), (129, -8.8), (133.7, -11.3),
            (136.8, -7.4), (141, -7.4), (144.5, -12), (154, -11.5), (159.9, -12.7),
            (162.5, -8), (167.3, -6.8), (169.8, -4.6), (172, -4.6),
        ]
    else:
        # One handoff: the arena theme's low guitar enters on the same downbeat.
        # Let it run to the last chord. Its tail shares the piano coda with the original mix.
        worlds = pcm(ROOT / "public/game2/audio/s16_intro_orchestral_93s.wav", filt=tone)
        at = downbeat + 40 * bar
        offset = at - 28.60
        phrase(pursuit, origin, origin, at, .009, 1.52)
        phrase(worlds, offset, at - 1.52, offset + len(worlds) / RATE, 1.52, .06)
        phrase(pursuit, origin + 12 * bar, 169, 172, .84, .24)
        rides += [
            (110, -10.2), (112.7, -7.9), (117, -7.9), (121, -11.8),
            (130, -11.2), (133.8, -12.4), (136.4, -7.5), (141.6, -7.5),
            (145, -6.5), (152.7, -8.1), (159.9, -10.1), (162.8, -5.4),
            (167.1, -5.1), (168.8, -16.5), (171.5, -19), (173.1, -10.5),
            (174.5, -2), (179, -2),
        ]

    # Soften the guitar during DeepSeek's memory without cutting to another cue.
    passage = score[36*RATE:49*RATE]
    depth = env(len(passage), [(0, 0), (2.9, .81), (10.4, .81), (13, 0)])[:, None]
    muted = sp.check_output(["ffmpeg", "-nostdin", "-v", "error", "-f", "f32le", "-ar", str(RATE),
                            "-ac", "2", "-i", "-", "-af", "lowpass=f=740", "-f", "f32le", "-"],
                           input=passage.tobytes())
    passage += depth * (np.frombuffer(muted, "<f4").reshape(-1, 2) - passage)
    score -= .09 * np.mean(score, axis=1, keepdims=True)
    score *= db(env(N, rides))[:, None]

    # Close the two title cards with the final guitar chord and piano tonic from Pursuit.
    guitar = pursuit[round(133.41*RATE):round(136.30*RATE)]
    piano = pursuit[round(147.22*RATE):]
    insert(score, 172.93, guitar, -7.2 if alternate else -9.5, attack=.046, release=.42)
    insert(score, 174.96, piano, 4.5, attack=.055, release=.91)
    return score


def effects():
    bus = np.zeros((N,2),"f")
    clips = {}
    def fx(name, at, peak, pan=0):
        if name not in clips:
            x = pcm(SOUNDS / "sfx" / (name + ".mp3"))
            clips[name] = x / abs(x).max()
        insert(bus,at,clips[name],peak,pan=pan)

    def sound(name):
        src = pcm(LIB / "fx" / name,True,"highpass=f=117,lowpass=f=11300")
        return np.stack((src,np.roll(src,1187)*.9+src*.17),axis=1)

    audience, fans, clap = [sound(k) for k in ("murmur.m4a","cheer.wav","applause.m4a")]
    def crowd(src, at, dur, target, fade=.4, speed=1):
        pos = np.arange(round(RATE*dur))*speed % (len(src)-1)
        key = np.arange(len(src))
        pulse = np.stack([np.interp(pos,key,src[:,i]) for i in (0,1)],axis=1)
        insert(bus,at,pulse,target-level(pulse),fade,min(1.1,dur*.39))

    crowd(audience,.35,8.22,-33,.15)
    crowd(clap,1.15,2.84,-35,.3)
    crowd(audience,23.74,5.24,-34)
    for at, length, target, speed in [
        (11.74,3.7,-31,.90),(17.34,4.12,-31,1.01),(19.62,5.1,-25.5,.84),(25.5,2.32,-28.5,1),
        (47.80,4.37,-31,.87),(53.75,3.12,-24,1.06),(67.84,4.13,-26,.9),(76.73,2.26,-25.6,.8),
        (93.94,3.6,-29,.90),(100.70,2.32,-30,1.04),(111.34,2.37,-29,.97),
        (116.45,3.74,-31.5,1.1),(126.82,4.97,-31,1),(130.9,1.18,-26,.98),
        (135.49,3.68,-29,.92),(140.76,1.68,-26,.86),(145.38,3.15,-26.6,.99),
        (156.32,2.77,-30,1.02),(161.29,4.06,-30,1.07),(166.34,2.47,-26.4,.94),(172.93,4.16,-29.8,.82)
    ]:
        crowd(fans,at,length,target,.15,speed)
    for at in (19.98,54.06,68.04,141.16,167.31,173.31):
        crowd(clap,at,1.33 if at in (141.16,167.31) else 2.72,-36 if at == 173.31 else -32.7,.095,.92)

    def air(at,duration,gain,rev=False,direction=1):
        n = round(RATE*duration)
        t = np.arange(n)/RATE
        u = t/duration
        colors = rng.standard_normal(n)
        low = np.convolve(colors,np.hanning(48)/24,"same")
        hi = np.convolve(colors,np.hanning(9)/4,"same")
        height = (1-u) if rev else u
        raw = np.sin(2*np.pi*(44*t+42*duration*height**4))*.5 + 2.6*low + hi*(.05+.29*height)
        raw *= (u**2*(1-u))**1.3
        k = raw*db(gain-level(raw))
        if direction < 0:
            u = 1-u
        insert(bus,at-.67*duration,np.stack([(1.4-u)*k,(u+.4)*k],axis=1))

    def hit(at,gain,note=49,decay=.65):
        t = np.arange(round(RATE*decay*1.9))/RATE
        phase = 2*np.pi*(t*note+5.1*(1-np.exp(-t*33)))
        v = (np.sin(phase)+.22*np.sin(phase*2)) * np.exp(-t*3/decay)
        v += rng.normal(0,.098,len(t))*np.exp(-t*120)
        insert(bus,at,v,gain,.001,.05)

    def clack(at,low,peak,pan):
        t = np.arange(round(RATE*.077))/RATE
        n = np.diff(rng.standard_normal(len(t)+1))
        a = (n*.28 + np.sin(t*2*np.pi*low) + .43*np.sin(t*2*np.pi*low*3.78))*np.exp(-t*154)
        insert(bus,at,a,peak,.0004,.01,pan)
    for j,at in enumerate([.30,.49,3.8,4.36,5.91,6.18,7.09,7.58,24.42,24.81,25.26]):
        pan = math.sin((j+2)*2.6)*.7
        vol = -13 if j==0 else -17.8
        clack(at,780+j*15,vol,pan)
        clack(at+.043,520+j*9,vol-3,pan)
        clack(at+.115,810+j*23,vol-6,pan)
    for at in [3.1,32.18,33.20,35.52,60.88,71.0,72.53,73.90,75.27,75.64,76.15,
               146.58,146.94,147.68,148.68,148.96,149.81,150.84,151.43,153.10]:
        clack(at,356,-16.7,-.1)
        clack(at+.068,621,-19.1,.19)
    for j in range(38):
        clack(146.84 + j*.084 + rng.uniform(0,.044),rng.integers(365,830),-26+rng.uniform(-3,4),rng.uniform(-.55,.55))

    for j,at in enumerate([.38,3.84,5.81,7.73,11.96,15.39,17.17,19.65,21,24.53,27.47,31.47,34.42,36.64,38.89,
        47.98,52.43,54.03,61.05,67.98,70.88,73.30,75.33,77.00,78.99,
        81,84,85.79,89,91.29,93.97,95,96.89,101.98,103.68,106.98,108.9,111.65,113,115.97,
        115.44,117.38,119,120,121.8,124.97,126.89,129.35,131.98,134.66,135.6,142.38,144.10,147,
        148.23,150.28,151.77,154.19,156.19,158.6,161.54,164.79,167.23,168.53,171.10,173.0,176.73]):
        big = at in (11.96,21,47.98,67.98,78.99,131.98,135.6,161.54,173.0)
        air(at,.88 if big else .40, -21.7 if big else -31.0,j%4==0,(-1)**j)
    for at in [8.45,10.07,12,19.65,21,26.17,27.72,34.31,36.57,48,52.43,54.04,59.37,60.92,64.86,
               66.64,68,70.91,73.31,76.98,79,84,89,94.03,95,102,107,111.6,113,119.08,120,125,
               126.90,129.35,131.98,134.66,135.60,141.30,142.39,144.10,145.85,147,148.23,150.28,151.77,
               154.2,156.2,158.60,161.55,167.25,168.56,171.18,173,175.04,176.87]:
        hit(at,-14.2 if at in (12,21,48,68,79,131.98,135.60,161.55,167.25,173,175.04) else -22.6,55 if at<44 else 49)
    air(11.98,1.25,-26,True)
    air(67.9,2.03,-28,True)
    air(135.59,.74,-23.1,True)
    air(144.09,.41,-25.8,True)
    air(161.53,.92,-25,True)
    air(168.54,.55,-26.5,True)
    air(172.99,.23,-22.8,True)
    for at in (37.88,59.83,131.93,133.21,134.42,142.63,159.5,160.88,170.1):
        hit(at,-17.1,63,.22)
        hit(at+.18,-24,65,.18)
    for name,at,gain in [
        ("contract_ping",34.4,-15),("summoner_flash",92.683,-13),("ult_cast",67.91,-16.2),
        ("crit_impact",150.87,-19),("summoner_flash",161.39,-13.5),("ult_impact",173,-15.5)
    ]:
        fx(name,at,gain)
    # Effects follow the original tick for each captured action, independent of the local camera ramp.
    for key in sorted((WORK / "shots").glob("*.json")):
        take = json.loads(key.read_text())
        ledger = take["ledger"]
        prev,prev_r = -2,-2
        for e in take["events"]:
            if e["kind"] not in ("kill","epic_objective","cast","missile_hit"):
                continue
            f = next((j for j,entry in enumerate(ledger) if entry[0] >= e["tick"]), None)
            if f is None:
                continue
            at=(take["from"]+f)/60
            if e["kind"] == "kill":
                if at-prev_r > .06:
                    # Leave space for the live call as the last takedown lands.
                    trim = -4.6 if key.stem == "kimi" and e["tick"] == 38459 else 0
                    fx("kill_drop",at,-11.4+trim)
                    fx("crit_impact",at+.013,-12.5+trim)
                    prev_r = at
            elif e["kind"]=="epic_objective":
                fx("summoner_smite",at,-6.8)
                fx("ult_impact",at+.038,-10)
            elif at-prev>.17 and e["kind"]=="cast" and e["slot"] in ("R","Q","E","W"):
                fx("ult_cast" if e["slot"]=="R" else "skill_cast",at,-16.8 if e["slot"]=="R" else -21.7,.32 if e["seatId"][0]=="R" else -.32)
                prev = at
            elif at-prev>.15 and e["kind"]=="missile_hit" and (e.get("targetId") or " ")[0] in ("B","R"):
                fx("skill_hit",at,-18.4,.26 if e["targetId"][0]=="B" else -.26)
                prev = at
    return bus


def master(alternate):
    output = "mix-alt" if alternate else "mix"
    voice, duck = speech()
    score, fx = music(alternate), effects()
    # Only game audio follows the microphone. The music never follows individual words.
    fx *= db(duck * .3)[:, None]
    for begin, end, cut in [
        (47.54, 47.91, -4), (67.24, 67.61, -6.5), (84.06, 84.96, -7.1),
        (87.37, 88.62, -5.1), (95.04, 95.71, -3.2), (97.15, 98.58, -4.8), (98.76, 100.65, -3.1),
        (100.69, 101.92, -5.4), (106.70, 107.16, -3.5), (116.88, 119.05, -3.3),
        (128.23, 128.95, -3.2), (129.88, 131.34, -4), (134.36, 135.5, -5),
        (141.26, 142.23, -3.6), (145.47, 146.64, -4.2), (157.27, 158.40, -3.8), (158.58, 159.86, -5.1),
        (161.68, 162.20, -6), (167.23, 168.20, -3), (168.57, 171.8, -6.2),
    ]:
        window = fx[round((begin - .10) * RATE):round((end + .10) * RATE)]
        length = end - begin
        window *= db(env(len(window), [(0, 0), (.1, cut), (.1 + length, cut), (.20 + length, 0)]))[:, None]
    # One breath of black before the end card, with a soft release on the last piano notes.
    score *= env(N, [(0, 1), (171.32, 1), (172, 0), (172.8, 0), (173.04, 1), (178.75, 0)])[:, None]
    name = "Original" if alternate else "Worlds"
    sp.run(["ffmpeg", "-v", "error", "-nostdin", "-y", "-f", "f32le", "-ar", str(RATE), "-ac", "2",
            "-i", "-", "-c:a", "aac", "-b:a", "320k", "-movflags", "+faststart", str(OUT / f"BGM-{name}.m4a")],
           input=score.tobytes(), check=True)
    mix = voice + score + fx
    mix *= env(N, [(0, 1), (171.94, 1), (172.01, 0), (172.80, 0), (172.94, 1), (177.81, 1), (178.74, 0)])[:, None]
    table = []
    for k in range(179):
        sl = slice(k*RATE,(k+1)*RATE)
        table.append(" ".join([str(k)]+[str(round(level(x[sl]),2)) for x in (voice,score,fx,mix)]))
    (WORK/(output+"-levels.txt")).write_text("\n".join(table))
    cmd = ["ffmpeg","-nostdin","-hide_banner","-v","info","-nostats","-f","f32le","-ac","2","-ar",str(RATE),"-i","-"]
    settings = "loudnorm=I=-16.0:TP=-2.85:LRA=12"
    data = mix.tobytes()
    stats = sp.run(cmd+["-af",settings+":print_format=json","-f","null","-"], input=data, capture_output=True,check=True)
    vals = json.JSONDecoder().raw_decode(stats.stderr.decode().split("[Parsed_loudnorm")[-1].split("]",1)[1].strip())[0]
    print(vals)
    line = settings+":measured_I={input_i}:measured_TP={input_tp}:measured_LRA={input_lra}:measured_thresh={input_thresh}:offset={target_offset}:linear=true:print_format=summary,aresample=48000".format(**vals)
    sp.run(cmd+["-af",line,"-y","-c:a","aac","-b:a","320k","-movflags","faststart",str(WORK/(output+".m4a"))],
           input=data, check=True)


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--alternate", action="store_true", help="Use only music composed for this film")
    master(parser.parse_args().alternate)
