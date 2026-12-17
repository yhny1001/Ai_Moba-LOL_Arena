#!/usr/bin/env python3
"""
v9 Fish Audio (fish/drama-3) concurrent synthesizer, zero-early-pull frame-locked compiler,
and ear-audit reel packer.
Usage:
  FISH_AUDIO_API_KEY=... python3 v9_synth_and_compile.py synth [1 2 ...]
  python3 v9_synth_and_compile.py compile
"""
import hashlib
import json
import os
import re
import subprocess
import sys
import urllib.request
import wave
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
import numpy as np

V9_DIR = Path(os.environ.get("V9_WORK_DIR", "./tmp/v9"))
CACHE_DIR = V9_DIR / "tts_cache"
ADJ_DIR = V9_DIR / "tts_adjusted"
REEL_DIR = V9_DIR / "proof_reels"
for d in (CACHE_DIR, ADJ_DIR, REEL_DIR):
    d.mkdir(parents=True, exist_ok=True)

VOICES = {
    "anon": "c5c17c9709384ba9a4b294662a2af0b1",
    "mambo": "561fcedfdf0e4e1399d1bc4930d50c0e",
}

def wav_info(p: Path):
    with wave.open(str(p), "rb") as wf:
        sr = wf.getframerate()
        n = wf.getnframes()
        raw = wf.readframes(n)
    arr = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    dur = n / sr
    rms = 20.0 * np.log10(max(1e-7, float(np.sqrt(np.mean(arr * arr)))))
    return rms, dur

def speed_adjust_wav(src: Path, fac: float, dst: Path) -> float:
    if dst.exists():
        _, d = wav_info(dst)
        return d
    subprocess.run(
        [
            "ffmpeg", "-nostdin", "-y", "-v", "error", "-i", str(src),
            "-af", f"atempo={fac:.4f}", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(dst),
        ],
        check=True,
    )
    _, d = wav_info(dst)
    return d

def render_wav_bed(placed: list, total_sec: float, out_wav: Path) -> None:
    sr = 48000
    total_samples = int(round(total_sec * sr))
    buf = np.zeros((total_samples, 2), dtype=np.float32)
    for item in placed:
        s0 = int(round(float(item["placedStartSec"]) * sr))
        with wave.open(item["finalWav"], "rb") as wf:
            raw = wf.readframes(wf.getnframes())
        arr = np.frombuffer(raw, dtype=np.int16).reshape(-1, 2).astype(np.float32) / 32768.0
        end = min(total_samples, s0 + arr.shape[0])
        if end > s0:
            buf[s0:end] += arr[: end - s0]
    pcm = np.clip(np.round(buf * 32767.0), -32767, 32767).astype(np.int16)
    with wave.open(str(out_wav), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())

def run_synth(target_chs: list[int]) -> None:
    base_url = os.environ.get("FISH_AUDIO_BASE_URL", os.environ.get("TTS_BASE_URL", "https://api.fish.audio/v1")).rstrip("/")
    api_key = os.environ.get("FISH_AUDIO_API_KEY") or os.environ["TTS_API_KEY"]

    jobs = []
    ch_rows = {}
    for ch in target_chs:
        src = V9_DIR / f"v9_ch{ch}.json"
        rows = json.loads(src.read_text("utf-8"))
        rows.sort(key=lambda r: float(r["startSec"]))
        tts_out = V9_DIR / f"v9_ch{ch}_tts.json"
        old_map = {}
        if tts_out.exists():
            for o in json.loads(tts_out.read_text("utf-8")):
                k = (round(float(o["startSec"]), 2), o["speaker"], o["text"], o.get("emotion"), o.get("targetSpeed"), o.get("reroll_salt", "v9a"))
                old_map[k] = o
        for idx, r in enumerate(rows):
            r["ch"] = ch
            r["idx"] = idx
            k = (round(float(r["startSec"]), 2), r["speaker"], r["text"], r.get("emotion"), r.get("targetSpeed"), r.get("reroll_salt", "v9a"))
            if k in old_map and old_map[k].get("wav") and Path(old_map[k]["wav"]).exists() and not r.get("force_reroll"):
                r["wav"] = old_map[k]["wav"]
                r["duration"] = old_map[k]["duration"]
                r["rmsDb"] = old_map[k]["rmsDb"]
            else:
                jobs.append((ch, idx, r))
        ch_rows[ch] = rows

    print(f"V9 SYNTH: {len(jobs)} clips to synthesize across chapters {target_chs}...", flush=True)

    def synth_one(item):
        ch, idx, r = item
        voice = VOICES[r["speaker"]]
        # Unlock dynamic speed 1.00 .. 1.48!
        spd = round(min(1.48, max(1.00, float(r.get("targetSpeed", 1.14)))), 4)
        emo = r.get("emotion", "clear energetic live esports play-by-play host")
        txt = r["text"].strip()
        salt = r.get("reroll_salt", "v9a")
        prompt_input = f"[{emo}] {txt}"

        for attempt in range(5):
            ck = hashlib.sha256(f"v9|{salt}|{attempt}|{voice}|{spd}|{prompt_input}".encode("utf-8")).hexdigest()[:20]
            raw_mp3 = CACHE_DIR / f"{ck}_raw.mp3"
            final_wav = CACHE_DIR / f"{ck}.wav"
            if not final_wav.exists():
                req = urllib.request.Request(
                    f"{base_url}/audio/speech",
                    data=json.dumps(
                        {
                            "model": "fish/drama-3",
                            "voice": voice,
                            "input": prompt_input,
                            "speed": 1.0,
                            "response_format": "mp3",
                        },
                        ensure_ascii=False,
                    ).encode("utf-8"),
                    headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=75) as resp:
                    raw_mp3.write_bytes(resp.read())
                af = ["silenceremove=start_periods=1:start_duration=0.02:start_threshold=-68dB"]
                if abs(spd - 1.0) > 0.015:
                    af.append(f"atempo={spd:.4f}")
                af.extend(["apad=pad_dur=0.06", "loudnorm=I=-15.5:TP=-1.5:LRA=9"])
                subprocess.run(
                    [
                        "ffmpeg", "-nostdin", "-y", "-v", "error", "-i", str(raw_mp3),
                        "-af", ",".join(af), "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(final_wav),
                    ],
                    check=True,
                )
                raw_mp3.unlink(missing_ok=True)
            rms, dur = wav_info(final_wav)
            cn_chars = sum(1 for c in txt if "\u4e00" <= c <= "\u9fff")
            min_dur = max(0.55, cn_chars / (spd * 6.8))
            if rms >= -42.0 and dur >= min_dur:
                return ch, idx, str(final_wav), round(dur, 3), round(rms, 2)
            final_wav.unlink(missing_ok=True)
        raise RuntimeError(f"Failed synth ch{ch}#{idx}: {txt}")

    done_n = 0
    if jobs:
        with ThreadPoolExecutor(max_workers=12) as ex:
            futs = [ex.submit(synth_one, jb) for jb in jobs]
            for f in as_completed(futs):
                ch, idx, wav_s, dur_s, rms_s = f.result()
                row = ch_rows[ch][idx]
                row["wav"], row["duration"], row["rmsDb"] = wav_s, dur_s, rms_s
                row.pop("force_reroll", None)
                done_n += 1
                if done_n % 25 == 0 or done_n == len(jobs):
                    print(f"  [{done_n}/{len(jobs)}] synthesized...", flush=True)

    for ch, rows in ch_rows.items():
        (V9_DIR / f"v9_ch{ch}_tts.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2), "utf-8")

    # Pack 4 paired ear-audit reels
    sr = 48000
    gap_pcm = b"\x00" * (int(0.24 * sr) * 4)
    for gname, pair in [("v9_reel_12", [1, 2]), ("v9_reel_34", [3, 4]), ("v9_reel_56", [5, 6]), ("v9_reel_78", [7, 8])]:
        if not all((V9_DIR / f"v9_ch{c}_tts.json").exists() for c in pair):
            continue
        if not any(c in target_chs for c in pair):
            continue
        items = []
        for c in pair:
            items.extend(json.loads((V9_DIR / f"v9_ch{c}_tts.json").read_text("utf-8")))
        rw = REEL_DIR / f"{gname}.wav"
        rm = REEL_DIR / f"{gname}.mp3"
        rt = REEL_DIR / f"{gname}.txt"
        cur_t = 0.0
        lines = [f"=== {gname} ({len(items)} clips) ==="]
        with wave.open(str(rw), "wb") as ow:
            ow.setnchannels(2)
            ow.setsampwidth(2)
            ow.setframerate(sr)
            for r in items:
                with wave.open(r["wav"], "rb") as wf:
                    frames = wf.readframes(wf.getnframes())
                    d = wf.getnframes() / sr
                ow.writeframes(frames)
                ow.writeframes(gap_pcm)
                lines.append(f"ch{r['ch']}#{int(r['idx']):03d} [reel {cur_t:6.2f}s..{cur_t+d:6.2f}s | V={float(r['startSec']):7.2f}s] ({r['speaker']}/{r['role']}, {d:.2f}s, spd={r['targetSpeed']}) {r['text']}")
                cur_t += d + 0.24
        subprocess.run(["ffmpeg", "-nostdin", "-y", "-v", "error", "-i", str(rw), "-b:a", "128k", str(rm)], check=True)
        rw.unlink(missing_ok=True)
        rt.write_text("\n".join(lines) + "\n", "utf-8")
        print(f"PACKED {gname}.mp3 ({len(items)} clips, {cur_t:.1f}s)", flush=True)

def run_compile() -> None:
    cues = []
    for ch in range(1, 9):
        cues.extend(json.loads((V9_DIR / f"v9_ch{ch}_tts.json").read_text("utf-8")))
    cues.sort(key=lambda r: float(r["startSec"]))

    total_sec = 2884.25
    placed = []
    cursor = 0.35
    accel_cnt = 0

    for i, c in enumerate(cues):
        nom_s = float(c["startSec"])
        # ZERO EARLY PULL! Strictly >= startSec!
        target_s = max(cursor, nom_s)
        nxt_nom = float(cues[i + 1]["startSec"]) - 0.16 if i + 1 < len(cues) else (total_sec - 0.20)
        w = Path(c["wav"])
        d = float(c["duration"])

        avail = max(0.85, min(nxt_nom, total_sec - 0.20) - target_s)
        if d > avail:
            fac = min(1.22, (d + 0.02) / avail)
            if fac > 1.015:
                dst = ADJ_DIR / f"v9_c{c['ch']}_{c['idx']}_{fac:.3f}.wav"
                d = speed_adjust_wav(w, fac, dst)
                w = dst
                accel_cnt += 1

        row = dict(c)
        row["placedStartSec"] = round(target_s, 3)
        row["placedEndSec"] = round(target_s + d, 3)
        row["driftSec"] = round(target_s - nom_s, 3)
        row["finalWav"] = str(w)
        row["finalDur"] = round(d, 3)
        placed.append(row)
        cursor = row["placedEndSec"] + 0.16

    drifts = [p["driftSec"] for p in placed]
    total_speech = sum(p["finalDur"] for p in placed)
    spks = [p["speaker"] for p in placed]
    alt = sum(1 for a, b in zip(spks, spks[1:]) if a != b) / max(1, len(spks) - 1)

    assert min(drifts) >= -0.001, f"Early pull detected: {min(drifts)}"

    out_plan = V9_DIR / "match_v9_plan.json"
    out_wav = V9_DIR / "match_v9_vo.wav"
    summary = {
        "placedCount": len(placed),
        "anonCount": spks.count("anon"),
        "mamboCount": spks.count("mambo"),
        "anonPct": round(spks.count("anon") / len(spks) * 100, 1),
        "alternationPct": round(alt * 100, 1),
        "acceleratedClips": accel_cnt,
        "totalSpeechSec": round(total_speech, 2),
        "coveragePct": round(total_speech / total_sec * 100, 1),
        "minDriftSec": min(drifts),
        "medianDriftSec": round(float(np.median(drifts)), 3),
        "p95DriftSec": round(float(np.percentile(drifts, 95)), 3),
        "maxDriftSec": max(drifts),
        "lastEndSec": placed[-1]["placedEndSec"],
        "placed": placed,
    }
    out_plan.write_text(json.dumps(summary, ensure_ascii=False, indent=2), "utf-8")
    render_wav_bed(placed, total_sec, out_wav)
    print("V9 COMPILE DONE:", json.dumps({k: v for k, v in summary.items() if k != "placed"}, ensure_ascii=False))

if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "compile"
    if cmd == "synth":
        chs = [int(x) for x in sys.argv[2:]] if len(sys.argv) > 2 else list(range(1, 9))
        run_synth(chs)
    elif cmd == "compile":
        run_compile()
    else:
        print("Usage: v9_synth_and_compile.py [synth [chs...]|compile]")
        sys.exit(2)
