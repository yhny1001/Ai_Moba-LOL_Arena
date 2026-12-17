#!/usr/bin/env python3
"""
Builds FOUR separate, standalone, broadcast-ready 1080p60 MP4 videos in Showcase:
1. `01-intro-anon-mambo-1080p60.mp4`  (Intro: <=64.6s so 65s S16 theme plays 1 full movement with ZERO loop!)
2. `02-bp-anon-mambo-1080p60.mp4`     (BP: exact 373.40s `-c:v copy` of upgraded 60fps particle/swap BP + steady bed + 25-cue VO!)
3. `03-match-anon-mambo-1080p60.mp4`  (Match: exact 2884.25s `-c:v copy` of 47:34 raw match + 0.20x game audio + v3 conversational VO!)
4. `04-outro-anon-mambo-1080p60.mp4`  (Outro: PostGame recap & unspoiled Mid-vs-Bot MVP bet -> exact frame-synced RoyalStinger guitar drop -> Kimi MVP banter -> EndingCard 88!)
"""
import json
import os
import subprocess
import sys
import wave
from pathlib import Path
import numpy as np
from compile_and_lint import render_wav_bed, speed_adjust_wav

ROOT_DIR = Path(__file__).resolve().parents[2]
SCRATCH = Path(os.environ.get("V9_SCRATCH_DIR", str(ROOT_DIR / "tmp" / "scratch")))
SHOWCASE = Path(os.environ.get("V9_SHOWCASE_DIR", str(ROOT_DIR / "data/showcase/series/worlds-s16-v5-coach-10bo5-gen9-showcase-bo1-r4")))
EXPORTS = ROOT_DIR / "data/exports"
WORLDS_PV_AUDIO = ROOT_DIR / "worlds-pv/public/game2/audio"
BOOKENDS_DIR = SCRATCH / "bookends_v3"
BOOKENDS_DIR.mkdir(parents=True, exist_ok=True)
ADJ_DIR = SCRATCH / "tts_adjusted_v3"
ADJ_DIR.mkdir(parents=True, exist_ok=True)

BED_GAIN = 0.22


def probe_dur(p: Path) -> float:
    return float(
        subprocess.check_output(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(p)],
            text=True,
        ).strip()
    )


def extend_video_at_points(src_mp4: Path, holds: list[tuple[float, float]], out_v_mp4: Path) -> float:
    orig_dur = probe_dur(src_mp4)
    cuts = [0.0] + [t for t, _ in holds] + [orig_dur]
    hold_map = {i: h for i, (_, h) in enumerate(holds)}

    fc_parts = []
    concat_inputs = []
    for i in range(len(cuts) - 1):
        s, e = cuts[i], cuts[i + 1]
        extra = hold_map.get(i, 0.0)
        if extra > 0.01:
            fc_parts.append(f"[0:v]trim=start={s:.4f}:end={e:.4f},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration={extra:.4f}[v{i}]")
        else:
            fc_parts.append(f"[0:v]trim=start={s:.4f}:end={e:.4f},setpts=PTS-STARTPTS[v{i}]")
        concat_inputs.append(f"[v{i}]")

    fc = ";".join(fc_parts) + ";" + "".join(concat_inputs) + f"concat=n={len(concat_inputs)}:v=1:a=0,fps=60,format=yuv420p[vout]"
    subprocess.run(
        [
            "ffmpeg", "-nostdin", "-y", "-v", "error", "-i", str(src_mp4),
            "-filter_complex", fc,
            "-map", "[vout]",
            "-c:v", "libx264", "-threads", "4", "-preset", "fast", "-crf", "14",
            "-profile:v", "high", "-level:v", "4.2",
            "-video_track_timescale", "15360",
            "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv",
            str(out_v_mp4),
        ],
        check=True,
    )
    return probe_dur(out_v_mp4)


def build_intro_bgm_bed(total_dur: float, out_wav: Path) -> None:
    """
    Extends s16_intro_orchestral_65s.wav cleanly to `total_dur` WITHOUT ever looping back to 0.0s choir:
    - [0 .. 35s] stays 100% untouched in lockstep with the opening scrim cards & AML reveal.
    - If `total_dur > 64.8s`, seamlessly loops inside the soaring electric guitar section [38.0s .. 54.0s]
      with 2.0s equal-slope crossfades so the natural 65.0s orchestral cadence lands right at `total_dur`!
    """
    sr = 48000
    intro_48 = BOOKENDS_DIR / "tmp_intro_48k.wav"
    subprocess.run(
        ["ffmpeg", "-nostdin", "-y", "-v", "error", "-i", str(WORLDS_PV_AUDIO / "s16_intro_orchestral_65s.wav"), "-ar", "48000", "-ac", "2", str(intro_48)],
        check=True,
    )
    with wave.open(str(intro_48), "rb") as wf:
        a_intro = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).reshape(-1, 2).astype(np.float32)

    total_n = int(round(total_dur * sr))
    if total_n <= len(a_intro):
        bed = a_intro[:total_n].copy()
    else:
        xf = int(2.0 * sr)
        head = a_intro[: int(54.0 * sr)].copy()  # [0 .. 54.0s]
        loop_chunk = a_intro[int(38.0 * sr) : int(54.0 * sr)].copy()  # 16.0s pure electric guitar
        tail = a_intro[int(38.0 * sr) :].copy()  # [38.0s .. 65.0s] = 27.0s ending on natural cadence!

        def xfade_append(cur: np.ndarray, nxt: np.ndarray) -> np.ndarray:
            out = np.zeros((len(cur) + len(nxt) - xf, 2), dtype=np.float32)
            out[: len(cur) - xf] = cur[:-xf]
            fo = np.linspace(1.0, 0.0, xf, dtype=np.float32)[:, None]
            out[len(cur) - xf : len(cur)] = cur[-xf:] * fo + nxt[:xf] * (1.0 - fo)
            out[len(cur) :] = nxt[xf:]
            return out

        cur = head
        while len(cur) + len(tail) - xf < total_n:
            cur = xfade_append(cur, loop_chunk)
        # Trim `cur` slightly so `xfade_append(cur, tail)` lands right on `total_n`!
        need_cur_len = total_n - len(tail) + xf
        cur = cur[:need_cur_len]
        bed = xfade_append(cur, tail)[:total_n]

    fi_n = int(0.6 * sr)
    fo_n = int(1.2 * sr)
    bed[:fi_n] *= np.linspace(0.0, 1.0, fi_n, dtype=np.float32)[:, None]
    bed[-fo_n:] *= np.linspace(1.0, 0.0, fo_n, dtype=np.float32)[:, None]
    bed *= BED_GAIN
    pcm = np.clip(np.round(bed), -32767, 32767).astype(np.int16)
    with wave.open(str(out_wav), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())


def build_part1_intro() -> Path:
    cues = json.loads((SCRATCH / "manifests/00_intro_v3_tts.json").read_text("utf-8"))
    fac = 1.04
    durs, wavs = [], []
    for i, c in enumerate(cues):
        dst = ADJ_DIR / f"intro_v3_{i}.wav"
        d = speed_adjust_wav(Path(c["wav"]), fac, dst) if abs(fac - 1.0) > 0.015 else float(c["duration"])
        if abs(fac - 1.0) <= 0.015:
            dst = Path(c["wav"])
        durs.append(d)
        wavs.append(str(dst))

    aml_need = 0.45 + durs[0] + 0.30 + durs[1] + 0.60
    cnl_need = 0.45 + durs[2] + 0.30 + durs[3] + 1.05
    hold_aml = max(0.0, round(aml_need - 10.0, 2))
    hold_cnl = max(0.0, round(cnl_need - 10.25, 2))

    v_only = BOOKENDS_DIR / "intro_v3_v.mp4"
    new_dur = extend_video_at_points(SHOWCASE / "bo1-r4-intro-1080p60.mp4", [(35.0, hold_aml), (45.0, hold_cnl)], v_only)

    aml_start = 29.15
    cnl_start = 38.75 + hold_aml + 0.42
    placed = [
        {"placedStartSec": round(aml_start, 3), "finalWav": wavs[0]},
        {"placedStartSec": round(aml_start + durs[0] + 0.30, 3), "finalWav": wavs[1]},
        {"placedStartSec": round(cnl_start, 3), "finalWav": wavs[2]},
        {"placedStartSec": round(cnl_start + durs[2] + 0.30, 3), "finalWav": wavs[3]},
    ]
    vo_wav = BOOKENDS_DIR / "intro_v3_vo.wav"
    render_wav_bed(placed, new_dur, vo_wav)

    bed_wav = BOOKENDS_DIR / "intro_v3_bed.wav"
    build_intro_bgm_bed(new_dur, bed_wav)

    out_mp4 = SHOWCASE / "01-intro-anon-mambo-1080p60.mp4"
    fc = (
        f"[1:a]aresample=48000,atrim=0:{new_dur:.4f},asetpts=PTS-STARTPTS[bed];"
        f"[2:a]aresample=48000,atrim=0:{new_dur:.4f},asetpts=PTS-STARTPTS[vo];"
        f"[bed][vo]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.92[aout]"
    )
    subprocess.run(
        [
            "ffmpeg", "-nostdin", "-y", "-v", "error",
            "-i", str(v_only), "-i", str(bed_wav), "-i", str(vo_wav),
            "-filter_complex", fc,
            "-map", "0:v:0", "-map", "[aout]",
            "-c:v", "copy", "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-ac", "2",
            "-movflags", "+faststart", str(out_mp4),
        ],
        check=True,
    )
    print(f"BUILT Part 1 Intro: {out_mp4} ({new_dur:.2f}s)")
    return out_mp4


def build_part2_bp() -> Path:
    src_bp = SHOWCASE / "bp-scene-1080p60.mp4"
    bp_dur = probe_dur(src_bp)  # 373.40s exact!
    cues = json.loads((SCRATCH / "manifests/01_bp_v3_tts.json").read_text("utf-8"))

    # Pack 25 BP cues onto [0.5s, 371.8s] respecting every hard anchor (`startSec`) with zero overlap!
    hard_indices = [i for i, c in enumerate(cues) if c.get("anchor") == "hard"]
    boundaries = hard_indices + [len(cues)]
    placed = []
    cursor = 0.50
    prev_h = -1

    for b_idx in boundaries:
        banter_idxs = list(range(prev_h + 1, b_idx))
        deadline = float(cues[b_idx]["startSec"]) - 0.24 if b_idx < len(cues) else (bp_dur - 1.60)
        if banter_idxs:
            raw_sum = sum(float(cues[j]["duration"]) for j in banter_idxs)
            min_gaps = 0.26 * len(banter_idxs)
            avail = max(1.0, (deadline - cursor) - min_gaps)
            fac = 1.0 if raw_sum <= avail else min(1.26, (raw_sum + 0.05) / avail)
            durs_b, wavs_b = [], []
            for j in banter_idxs:
                w = Path(cues[j]["wav"])
                d = float(cues[j]["duration"])
                if fac > 1.015:
                    dst = ADJ_DIR / f"bp_v3_b_{j}_{fac:.3f}.wav"
                    d = speed_adjust_wav(w, fac, dst)
                    w = dst
                durs_b.append(d)
                wavs_b.append(str(w))
            slack = max(0.0, (deadline - cursor) - sum(durs_b))
            gap = min(1.8, max(0.24, slack / (len(banter_idxs) + 1)))
            t_c = cursor + min(0.55, gap)
            for k_p, j in enumerate(banter_idxs):
                t_start = max(t_c, float(cues[j]["startSec"]) if slack > 3.0 else t_c)
                if t_start + sum(durs_b[k_p:]) + 0.24 * (len(banter_idxs) - 1 - k_p) > deadline:
                    t_start = t_c
                placed.append({"idx": j, "placedStartSec": round(t_start, 3), "placedEndSec": round(t_start + durs_b[k_p], 3), "finalWav": wavs_b[k_p]})
                t_c = t_start + durs_b[k_p] + gap
            cursor = placed[-1]["placedEndSec"] + 0.24

        if b_idx < len(cues):
            hc = cues[b_idx]
            target_s = max(cursor, float(hc["startSec"]))
            nxt_limit = bp_dur - 1.50
            for nx in range(b_idx + 1, len(cues)):
                if cues[nx].get("anchor") == "hard":
                    nxt_limit = min(nxt_limit, float(cues[nx]["startSec"]) - 0.25)
                    break
            w = Path(hc["wav"])
            d = float(hc["duration"])
            if target_s + d > nxt_limit:
                fac = min(1.25, (d + 0.05) / max(1.2, nxt_limit - target_s))
                if fac > 1.015:
                    dst = ADJ_DIR / f"bp_v3_h_{b_idx}_{fac:.3f}.wav"
                    d = speed_adjust_wav(w, fac, dst)
                    w = dst
            placed.append({"idx": b_idx, "placedStartSec": round(target_s, 3), "placedEndSec": round(target_s + d, 3), "finalWav": str(w)})
            cursor = target_s + d + 0.26
            prev_h = b_idx

    placed.sort(key=lambda x: x["placedStartSec"])
    print(f"BP VO placed {len(placed)}/25 cues, end={placed[-1]['placedEndSec']:.2f}s / {bp_dur:.2f}s")
    vo_wav = BOOKENDS_DIR / "bp_v3_vo.wav"
    render_wav_bed(placed, bp_dur, vo_wav)

    # Zero video re-encode (-c:v copy)!
    # Golden broadcast sweet spot (~6.3 dB VO-to-BGM ratio + vocal-pocket EQ + subtle 5% studio desk early reflection
    # so voices sit naturally inside the Worlds BP stage without dry close-mic harshness or BGM masking):
    out_mp4 = SHOWCASE / "02-bp-anon-mambo-1080p60.mp4"
    fc = (
        f"[0:a]aresample=48000,atrim=0:{bp_dur:.4f},asetpts=PTS-STARTPTS,"
        f"equalizer=f=2800:t=q:w=1.2:g=-2.4,volume=0.38[bed];"
        f"[1:a]aresample=48000,atrim=0:{bp_dur:.4f},asetpts=PTS-STARTPTS,"
        f"highpass=f=75,treble=g=-1.5:f=6000,aecho=0.8:0.88:22:0.05,volume=0.76[vo];"
        f"[bed][vo]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.90[aout]"
    )
    subprocess.run(
        [
            "ffmpeg", "-nostdin", "-y", "-v", "error",
            "-i", str(src_bp), "-i", str(vo_wav),
            "-filter_complex", fc,
            "-map", "0:v:0", "-map", "[aout]",
            "-c:v", "copy", "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-ac", "2",
            "-movflags", "+faststart", str(out_mp4),
        ],
        check=True,
    )
    print(f"BUILT Part 2 BP (ZERO video re-encode!): {out_mp4} ({bp_dur:.2f}s)")
    return out_mp4


def build_outro_bgm_bed(stinger_cut_sec: float, total_dur: float, out_wav: Path) -> None:
    """
    Constructs a 48kHz stereo BGM bed for Outro with ZERO ugly 32s loop jumps:
    - [0 .. stinger_cut_sec]: Gentle atmospheric piano/pad from Where The Demons Hide (115.2..140.8s)
      flowing smoothly into s16_outro_mvp_32s.wav [0.0..15.5s] so the pre-reveal silence riser
      lands EXACTLY at `stinger_cut_sec - 0.8s` and the HEROIC ELECTRIC GUITAR DROP explodes right on `stinger_cut_sec`!
    - [stinger_cut_sec .. total_dur]: s16_outro_mvp_32s.wav [15.5..31.6s] (16.1s MVP guitar anthem)
      crossfading smoothly into s16_intro_orchestral_65s.wav [36.0..65.0s] soaring guitar finale + clean fade-out!
    """
    sr = 48000
    wtdh_48 = BOOKENDS_DIR / "tmp_wtdh_48k.wav"
    outro_48 = BOOKENDS_DIR / "tmp_outro_48k.wav"
    intro_48 = BOOKENDS_DIR / "tmp_intro_48k.wav"
    subprocess.run(["ffmpeg", "-nostdin", "-y", "-v", "error", "-i", str(SCRATCH / "bgm_probe/wtdh_seamless_master.wav"), "-ar", "48000", "-ac", "2", str(wtdh_48)], check=True)
    subprocess.run(["ffmpeg", "-nostdin", "-y", "-v", "error", "-i", str(WORLDS_PV_AUDIO / "s16_outro_mvp_32s.wav"), "-ar", "48000", "-ac", "2", str(outro_48)], check=True)
    subprocess.run(["ffmpeg", "-nostdin", "-y", "-v", "error", "-i", str(WORLDS_PV_AUDIO / "s16_intro_orchestral_65s.wav"), "-ar", "48000", "-ac", "2", str(intro_48)], check=True)

    def load_pcm(p: Path) -> np.ndarray:
        with wave.open(str(p), "rb") as wf:
            return np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).reshape(-1, 2).astype(np.float32)

    a_wtdh = load_pcm(wtdh_48)
    a_outro = load_pcm(outro_48)
    a_intro = load_pcm(intro_48)

    total_n = int(round(total_dur * sr))
    bed = np.zeros((total_n, 2), dtype=np.float32)

    # 1. Pre-stinger [0 .. stinger_cut_sec]:
    # Put s16_outro_mvp [0.0s .. 15.55s] ending right at stinger_cut_sec!
    pre_outro_len = int(15.55 * sr)
    cut_idx = int(round(stinger_cut_sec * sr))
    pre_start = max(0, cut_idx - pre_outro_len)
    # Fill [0 .. pre_start + 2.0s] with calm piano & atmospheric groove from wtdh [63.5s .. 63.5s + needed]
    xf1 = int(2.0 * sr)
    w_need = pre_start + xf1
    w_seg = a_wtdh[int(63.5 * sr) : int(63.5 * sr) + w_need] * 0.72
    if len(w_seg) < w_need:
        w_seg = np.pad(w_seg, ((0, w_need - len(w_seg)), (0, 0)))
    bed[:w_need] = w_seg
    # Crossfade into s16_outro_mvp [0 .. pre_outro_len]
    o_pre = a_outro[: cut_idx - pre_start]
    fo = np.linspace(1.0, 0.0, xf1, dtype=np.float32)[:, None]
    fi = 1.0 - fo
    bed[pre_start : pre_start + xf1] = bed[pre_start : pre_start + xf1] * fo + o_pre[:xf1] * fi
    bed[pre_start + xf1 : cut_idx] = o_pre[xf1:]

    # 2. Post-stinger [cut_idx .. total_n]:
    # Play s16_outro_mvp [15.55s .. 31.4s] (15.85s heroic guitar drop!), then crossfade 1.8s into s16_intro [36.0s .. 65.0s]!
    o_post = a_outro[pre_outro_len : int(31.4 * sr)]
    end_o = min(total_n, cut_idx + len(o_post))
    bed[cut_idx:end_o] = o_post[: end_o - cut_idx]

    if end_o < total_n:
        xf2 = int(1.8 * sr)
        ov_start = max(cut_idx, end_o - xf2)
        rem_need = total_n - ov_start
        # Build a continuous soaring guitar bed of >= rem_need ending on s16_intro's natural 65.0s cadence (ZERO dead-air pad!)
        g_chunk = a_intro[int(38.0 * sr) : int(54.0 * sr)].copy()
        g_fin = a_intro[int(38.0 * sr) :].copy()
        cur_g = a_intro[int(36.0 * sr) : int(54.0 * sr)].copy()

        def xf_g(c_a: np.ndarray, c_b: np.ndarray) -> np.ndarray:
            out = np.zeros((len(c_a) + len(c_b) - xf2, 2), dtype=np.float32)
            out[: len(c_a) - xf2] = c_a[:-xf2]
            fo_g = np.linspace(1.0, 0.0, xf2, dtype=np.float32)[:, None]
            out[len(c_a) - xf2 : len(c_a)] = c_a[-xf2:] * fo_g + c_b[:xf2] * (1.0 - fo_g)
            out[len(c_a) :] = c_b[xf2:]
            return out

        while len(cur_g) + len(g_fin) - xf2 < rem_need:
            cur_g = xf_g(cur_g, g_chunk)
        cur_g = cur_g[: max(xf2 + 1, rem_need - len(g_fin) + xf2)]
        i_tail = xf_g(cur_g, g_fin)[:rem_need]

        fo2 = np.linspace(1.0, 0.0, end_o - ov_start, dtype=np.float32)[:, None]
        bed[ov_start:end_o] = bed[ov_start:end_o] * fo2 + i_tail[: end_o - ov_start] * (1.0 - fo2)
        bed[end_o:total_n] = i_tail[end_o - ov_start :]

    # Fade in 0.6s, fade out last 1.6s, scale by BED_GAIN
    fi_n = int(0.6 * sr)
    fo_n = int(1.6 * sr)
    bed[:fi_n] *= np.linspace(0.0, 1.0, fi_n, dtype=np.float32)[:, None]
    bed[-fo_n:] *= np.linspace(1.0, 0.0, fo_n, dtype=np.float32)[:, None]
    bed *= BED_GAIN

    pcm = np.clip(np.round(bed), -32767, 32767).astype(np.int16)
    with wave.open(str(out_wav), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())


def build_part4_outro() -> Path:
    cues = json.loads((SCRATCH / "manifests/06_outro_v3_tts.json").read_text("utf-8"))
    # Clips 0..4: PostGame (recap + unspoiled Mid-vs-Bot MVP bet)
    # Clips 5..8: MVP Reveal (natural chatty banter right after RoyalStinger!)
    # Clips 9..10: EndingCard (warm bye-bye / 88)
    durs, wavs = [], []
    for i, c in enumerate(cues):
        fac = 1.05 if i in (0, 1, 2, 3) else 1.02
        dst = ADJ_DIR / f"outro_v3_{i}.wav"
        d = speed_adjust_wav(Path(c["wav"]), fac, dst)
        durs.append(d)
        wavs.append(str(dst))

    # Native Outro.tsx (32.00s = 1920f @ 60fps):
    # - PostGame before RoyalStinger (745f = 12.4167s, cut=775f = 12.9167s), settled cleanly at t=10.5s
    # - MVP screen [775f..1485f] = [12.9167s..24.7500s] (11.8333s native), settled cleanly at t=20.0s
    # - EndingCard [1485f..1920f] = [24.7500s..32.0000s] (7.2500s native), settled cleanly at t=28.5s
    pg_gaps = [0.36, 0.42, 0.28, 0.24]  # tight snappy debate gaps on clips 2->3->4!
    pg_speech = sum(durs[0:5]) + sum(pg_gaps)
    # Clip #4 ("诶等等画面闪金光要开奖了，快看快看给谁！！") finishes right at RoyalStinger start (12.42s + hold_pg - 0.15s)!
    pg_pre_stinger_need = 0.65 + pg_speech + 0.18
    hold_pg = max(0.0, round(pg_pre_stinger_need - 12.42, 2))
    stinger_cut_sec = 12.9167 + hold_pg  # exact frame 775f where Kimi MVP appears!

    mvp_gaps = [0.26, 0.34, 0.28]
    mvp_speech = sum(durs[5:9]) + sum(mvp_gaps)
    mvp_need = 0.48 + mvp_speech + 0.85
    hold_mvp = max(0.0, round(mvp_need - 11.8333, 2))
    end_card_sec = stinger_cut_sec + 11.8333 + hold_mvp

    end_speech = durs[9] + 0.38 + durs[10]
    end_need = 0.55 + end_speech + 1.85
    hold_end = max(0.0, round(end_need - 7.25, 2))

    v_only = BOOKENDS_DIR / "outro_v3_v.mp4"
    new_dur = extend_video_at_points(
        SHOWCASE / "bo1-r4-outro-1080p60.mp4",
        [(10.5, hold_pg), (20.0, hold_mvp), (28.5, hold_end)],
        v_only,
    )

    placed = []
    t = 0.65
    for idx_pos, ci in enumerate(range(0, 5)):
        placed.append({"placedStartSec": round(t, 3), "finalWav": wavs[ci]})
        t += durs[ci] + (pg_gaps[idx_pos] if idx_pos < len(pg_gaps) else 0.0)

    t = stinger_cut_sec + 0.45
    for idx_pos, ci in enumerate(range(5, 9)):
        placed.append({"placedStartSec": round(t, 3), "finalWav": wavs[ci]})
        t += durs[ci] + (mvp_gaps[idx_pos] if idx_pos < len(mvp_gaps) else 0.0)

    t = end_card_sec + 0.55
    placed.append({"placedStartSec": round(t, 3), "finalWav": wavs[9]})
    t += durs[9] + 0.38
    placed.append({"placedStartSec": round(t, 3), "finalWav": wavs[10]})

    vo_wav = BOOKENDS_DIR / "outro_v3_vo.wav"
    render_wav_bed(placed, new_dur, vo_wav)

    bed_wav = BOOKENDS_DIR / "outro_v3_bed.wav"
    build_outro_bgm_bed(stinger_cut_sec, new_dur, bed_wav)

    out_mp4 = SHOWCASE / "04-outro-anon-mambo-1080p60.mp4"
    fc = (
        f"[1:a]aresample=48000,atrim=0:{new_dur:.4f},asetpts=PTS-STARTPTS[bed];"
        f"[2:a]aresample=48000,atrim=0:{new_dur:.4f},asetpts=PTS-STARTPTS[vo];"
        f"[bed][vo]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.92[aout]"
    )
    subprocess.run(
        [
            "ffmpeg", "-nostdin", "-y", "-v", "error",
            "-i", str(v_only), "-i", str(bed_wav), "-i", str(vo_wav),
            "-filter_complex", fc,
            "-map", "0:v:0", "-map", "[aout]",
            "-c:v", "copy", "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-ac", "2",
            "-movflags", "+faststart", str(out_mp4),
        ],
        check=True,
    )
    print(f"BUILT Part 4 Outro: {out_mp4} ({new_dur:.2f}s, RoyalStinger cut={stinger_cut_sec:.2f}s, EndingCard={end_card_sec:.2f}s)")
    return out_mp4


def build_part3_match(match_vo_wav: Path) -> Path:
    raw_match = EXPORTS / "worlds-s16-v5-coach-10bo5-gen9-showcase-bo1-r4-game-1-full-1080p-60fps-bo1r4h10.mp4"
    match_dur = probe_dur(raw_match)  # 2884.25s
    out_mp4 = SHOWCASE / "03-match-anon-mambo-1080p60.mp4"
    fc = (
        f"[0:a]aresample=48000,atrim=0:{match_dur:.4f},asetpts=PTS-STARTPTS,volume=0.20[mbed];"
        f"[1:a]aresample=48000,apad,atrim=0:{match_dur:.4f},asetpts=PTS-STARTPTS[mvo];"
        f"[mbed][mvo]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.93[maout]"
    )
    subprocess.run(
        [
            "ffmpeg", "-nostdin", "-y", "-v", "error",
            "-i", str(raw_match), "-i", str(match_vo_wav),
            "-filter_complex", fc,
            "-map", "0:v:0", "-map", "[maout]",
            "-c:v", "copy", "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-ac", "2",
            "-movflags", "+faststart", str(out_mp4),
        ],
        check=True,
    )
    print(f"BUILT Part 3 Match (ZERO video re-encode!): {out_mp4} ({match_dur:.2f}s)")
    return out_mp4


if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else "bookends"
    if target in ("bookends", "all"):
        build_part1_intro()
        build_part2_bp()
        build_part4_outro()
    if target in ("match", "all"):
        vo_path = Path(sys.argv[2]) if len(sys.argv) > 2 else (BOOKENDS_DIR / "match_v3_vo.wav")
        build_part3_match(vo_path)
