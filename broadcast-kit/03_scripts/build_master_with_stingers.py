#!/usr/bin/env python3
"""
Builds the complete 4-part AI MOBA S16 BO1-R4 Master Video (`full-master-anon-mambo-1080p60.mp4`)
with authentic S16 Royal Cobalt `CobaltBlades` (`RoyalStinger`) broadcast transitions while keeping
99.77% (`2,877.70s` = `172,662` frames) of the 48-minute Match 100% `-c:v copy` ZERO RE-ENCODE!

Leaves all 4 standalone showcase MP4s (`01-intro`..`04-outro`) 100% untouched.
"""
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import wave
from pathlib import Path
import numpy as np
from PIL import Image

ROOT_DIR = Path(__file__).resolve().parents[2]
SHOWCASE = Path(os.environ.get("V9_SHOWCASE_DIR", str(ROOT_DIR / "data/showcase/series/worlds-s16-v5-coach-10bo5-gen9-showcase-bo1-r4")))
SCRATCH = Path(os.environ.get("V9_SCRATCH_DIR", str(ROOT_DIR / "tmp" / "scratch")))
WORK_PERSIST = SCRATCH / "master_stinger_work"
WORK_PERSIST.mkdir(parents=True, exist_ok=True)

P1_INTRO = SHOWCASE / "01-intro-anon-mambo-1080p60.mp4"
P2_BP = SHOWCASE / "02-bp-anon-mambo-1080p60.mp4"
P3_MATCH = SHOWCASE / "03-match-anon-mambo-1080p60.mp4"
P4_OUTRO = SHOWCASE / "04-outro-anon-mambo-1080p60.mp4"
OUT_MASTER = SHOWCASE / "full-master-anon-mambo-1080p60.mp4"

BSF = "h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0:sample_aspect_ratio=1/1:chroma_sample_loc_type=0"
X264_COMMON = [
    "-c:v", "libx264", "-threads", "8", "-preset", "fast", "-crf", "14",
    "-pix_fmt", "yuv420p", "-profile:v", "high", "-level:v", "4.2",
    "-r", "60", "-video_track_timescale", "15360",
    "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv",
    "-bsf:v", BSF,
]


def ease_in_out_cubic(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return 4.0 * t * t * t if t < 0.5 else 1.0 - ((-2.0 * t + 2.0) ** 3) / 2.0


def lerp_stops(stops: list[tuple[float, tuple[int, int, int]]], pos: np.ndarray) -> np.ndarray:
    """Vectorized piecewise-linear RGB stop interpolation on pos in [0, 1]. Returns float32 (..., 3)."""
    p = np.clip(pos, 0.0, 1.0)
    out = np.zeros(p.shape + (3,), dtype=np.float32)
    xs = [s[0] for s in stops]
    cs = [np.array(s[1], dtype=np.float32) for s in stops]
    for c in range(3):
        out[..., c] = np.interp(p, xs, [col[c] for col in cs])
    return out


def render_cobalt_stinger_pngs(out_dir: Path) -> None:
    """
    Renders exact 54-frame (0.90s @ 60fps) 1920x1080 RGBA sequence of S16 `CobaltBlades`
    ported 1:1 from `worlds-pv/src/game2/graphics.tsx`:
      - Frames 0..26  (27 frames = 0.45s): Cover sweep (`front` sweeps left->right; at f=26 screen is 100% covered!)
      - Frames 27..53 (27 frames = 0.45s): Reveal sweep (`beat=29`, `tail` sweeps left->right unveiling next scene; at f=53 alpha=0!)
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    if (out_dir / "stinger_053.png").exists():
        return

    W, H = 1920, 1080
    cut_f = 26.0
    beat_f = 29.0
    end_f = 52.0

    yy = np.arange(H, dtype=np.float32)[:, None]
    xx = np.arange(W, dtype=np.float32)[None, :]
    # CSS transform: skewX(-21deg) around center y=540 -> x_screen = x_local - (y - 540)*tan(21deg) -> x_local = x + (y-540)*tan(21deg)
    tan21 = math.tan(math.radians(21.0))
    u = xx + (yy - 540.0) * tan21  # shape (H, W)

    body_stops = [
        (0.00, (0x06, 0x0E, 0x40)),
        (0.24, (0x15, 0x3C, 0xCC)),
        (0.53, (0x24, 0x4F, 0xF4)),
        (0.83, (0x10, 0x34, 0xC1)),
        (0.99, (0x46, 0x8A, 0xFF)),
        (1.00, (0xC0, 0xEA, 0xFF)),
    ]
    sub_stops = [
        (0.00, (0x14, 0x34, 0x9B)),
        (0.65, (0x15, 0x37, 0xA5)),
        (1.00, (0x37, 0x8B, 0xFF)),
    ]
    trail_stops = [
        (0.00, (0xE7, 0xF8, 0xFF)),
        (0.18, (0x4E, 0x9B, 0xFF)),
        (0.65, (0x24, 0x4B, 0xD5)),
    ]

    for f in range(54):
        if f == 53:
            rgba = np.zeros((H, W, 4), dtype=np.uint8)
            Image.fromarray(rgba, mode="RGBA").save(out_dir / f"stinger_{f:03d}.png")
            continue

        front = -370.0 + 2760.0 * ease_in_out_cubic(f / cut_f)
        tail = -410.0 + 2760.0 * ease_in_out_cubic((f - beat_f) / (end_f - beat_f))
        width = max(1.0, front - tail)

        # Subpixel 2.2px anti-aliased alpha at leading & trailing diagonal blade edges
        a_left = np.clip((u - tail + 1.1) / 2.2, 0.0, 1.0)
        a_right = np.clip((front - u + 1.1) / 2.2, 0.0, 1.0)
        # Guarantee 100.0% opacity across entire 1920x1080 frame on cut..beat (frames 26..29)!
        if 26 <= f <= 29:
            alpha = np.ones((H, W), dtype=np.float32)
        else:
            alpha = a_left * a_right

        rel = np.clip((u - tail + (yy - 540.0) * 0.07) / width, 0.0, 1.0)
        rgb = lerp_stops(body_stops, rel)

        # Right 19% sub-band (`inset: 0 0 0 81%`, `borderLeft: 2px solid #75a5ff`)
        sub_pos = ((u - tail) / width - 0.81) / 0.19
        in_sub = np.clip(((u - tail) - 0.81 * width + 1.0) / 2.0, 0.0, 1.0)
        sub_rgb = lerp_stops(sub_stops, sub_pos)
        rgb = rgb * (1.0 - in_sub[..., None]) + sub_rgb * in_sub[..., None]

        border_mask = np.clip(1.2 - np.abs((u - tail) - 0.81 * width), 0.0, 1.0)
        border_col = np.array([0x75, 0xA5, 0xFF], dtype=np.float32)
        rgb = rgb * (1.0 - border_mask[..., None]) + border_col * border_mask[..., None]

        # Trailing 20px ice-blue rim (`left 0..20px`)
        tr_pos = np.clip((u - tail) / 20.0, 0.0, 1.0)
        tr_wt = (1.0 - tr_pos) * (u >= tail - 1.5) * (u <= tail + 20.0)
        tr_rgb = lerp_stops(trail_stops, tr_pos)
        rgb = rgb * (1.0 - tr_wt[..., None]) + tr_rgb * tr_wt[..., None]

        # Leading crisp 6px ice-white edge near `front`
        ld_wt = np.clip(1.0 - np.abs(front - u) / 5.5, 0.0, 1.0) * 0.85
        ld_col = np.array([0xE6, 0xF6, 0xFF], dtype=np.float32)
        rgb = rgb * (1.0 - ld_wt[..., None]) + ld_col * ld_wt[..., None]

        # Specular travelling glint (`width = 740px`)
        shine = max(0.0, 1.0 - abs(f - beat_f) / 9.0)
        if f <= beat_f:
            glint = -1250.0 + (940.0 - (-1250.0)) * (f / beat_f)
        else:
            glint = 940.0 + (2950.0 - 940.0) * ((f - beat_f) / (end_f - beat_f))
        g_pos = (u - (glint - 370.0)) / 740.0
        g_tri = np.clip(1.0 - np.abs(g_pos - 0.5) / 0.14, 0.0, 1.0)
        g_soft = np.clip(1.0 - np.abs(g_pos - 0.5) / 0.45, 0.0, 1.0) * 0.35
        g_op = (g_tri * 0.72 + g_soft) * (0.38 + shine * 0.60)
        g_col = np.array([0xDC, 0xF4, 0xFF], dtype=np.float32)
        rgb = rgb * (1.0 - g_op[..., None]) + g_col * g_op[..., None]

        rgba = np.zeros((H, W, 4), dtype=np.uint8)
        rgba[..., :3] = np.clip(np.round(rgb), 0, 255).astype(np.uint8)
        rgba[..., 3] = np.clip(np.round(alpha * 255.0), 0, 255).astype(np.uint8)
        Image.fromarray(rgba, mode="RGBA").save(out_dir / f"stinger_{f:03d}.png")

    print(f"Rendered 54-frame RGBA S16 CobaltBlades stinger in {out_dir}", flush=True)


def synth_stinger_whoosh(sr: int = 48000, dur_sec: float = 0.80, peak_gain: float = 0.055) -> np.ndarray:
    """
    Synthesizes a warm, broadcast-grade S16 stereo velvet air-whoosh + gentle 58Hz sub-thump
    (`dur_sec = 0.80s`, centered at `0.40s` = exact `cut` frame) so transitions feel tactile yet never harsh.
    Returns float32 shape (N, 2) in int16 scale (-32768..32767).
    """
    n = int(round(dur_sec * sr))
    t = np.linspace(0.0, dur_sec, n, endpoint=False, dtype=np.float32)
    rng = np.random.default_rng(20261205)

    # Smooth stereo filtered air whoosh (deterministic seed)
    env = np.sin(np.pi * (t / dur_sec)) ** 2.4
    # Subtle stereo sweep using 1-pole time-varying lowpass + highpass
    out = np.zeros((n, 2), dtype=np.float32)
    for ch in range(2):
        wn = rng.standard_normal(n).astype(np.float32)
        # Moving resonant air band via windowed sinc-like multi-sine shimmer + smoothed noise
        # Fast vectorized IIR sweep:
        lp1 = np.zeros(n, dtype=np.float32)
        lp2 = np.zeros(n, dtype=np.float32)
        pan_shift = -0.04 if ch == 0 else 0.04
        fc_curve = 240.0 + 980.0 * (np.sin(np.pi * np.clip((t + pan_shift) / dur_sec, 0.0, 1.0)) ** 2.0)
        alphas = np.clip(2.0 * np.pi * fc_curve / sr, 0.01, 0.45)
        y1 = 0.0
        y2 = 0.0
        for i in range(n):
            a = float(alphas[i])
            y1 += a * (float(wn[i]) - y1)
            y2 += 0.045 * (y1 - y2)
            lp1[i] = y1 - y2  # bandpass!
        out[:, ch] = lp1 * env * 0.55

    # Warm sub-thump centered at t = 0.40s (`cut`)
    sub_env = np.exp(-(((t - 0.40) / 0.11) ** 2))
    phase = 2.0 * np.pi * (68.0 * t - 14.0 * (t ** 2))
    sub = np.sin(phase) * sub_env * 0.75
    # Delicate crystal harmonic chord (C#m9 / E6 royal S16 shimmer, very subtle)
    shim_env = np.exp(-(((t - 0.43) / 0.19) ** 2)) * (t >= 0.30)
    shim_l = (0.5 * np.sin(2 * np.pi * 329.63 * t) + 0.35 * np.sin(2 * np.pi * 493.88 * t)) * shim_env * 0.18
    shim_r = (0.5 * np.sin(2 * np.pi * 415.30 * t) + 0.35 * np.sin(2 * np.pi * 659.25 * t)) * shim_env * 0.18

    out[:, 0] += sub + shim_l
    out[:, 1] += sub + shim_r
    mx = float(np.max(np.abs(out)) + 1e-6)
    out = (out / mx) * (32767.0 * peak_gain)
    return out


def probe_video_stream(p: Path) -> tuple[str, int, float, str]:
    st = json.loads(
        subprocess.check_output(
            [
                "ffprobe", "-v", "error", "-select_streams", "v:0",
                "-show_entries", "stream=time_base,nb_frames,duration,extradata",
                "-show_data", "-of", "json", str(p),
            ],
            text=True,
        )
    )["streams"][0]
    hx = "".join(line.split(":")[1][:41].replace(" ", "") for line in st["extradata"].strip().splitlines())
    return st["time_base"], int(st["nb_frames"]), float(st["duration"]), hx


def extract_pcm_exact(src: Path, target_samples: int, tmp_wav: Path, start_sec: float | None = None, dur_sec: float | None = None) -> np.ndarray:
    cmd = ["ffmpeg", "-nostdin", "-y", "-v", "error"]
    if start_sec is not None:
        cmd += ["-ss", f"{start_sec:.6f}"]
    if dur_sec is not None:
        cmd += ["-t", f"{dur_sec:.6f}"]
    cmd += ["-i", str(src), "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(tmp_wav)]
    subprocess.run(cmd, check=True)
    with wave.open(str(tmp_wav), "rb") as wf:
        arr = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).reshape(-1, 2).astype(np.float32)
    tmp_wav.unlink(missing_ok=True)
    if len(arr) >= target_samples:
        return arr[:target_samples].copy()
    pad = np.zeros((target_samples - len(arr), 2), dtype=np.float32)
    return np.vstack([arr, pad])


def preview_seams() -> None:
    stinger_dir = WORK_PERSIST / "stinger_rgba"
    render_cobalt_stinger_pngs(stinger_dir)
    # Build a quick 2.0s preview of Seam 2 (BP [372.4..373.4] -> Match [0.0..1.0]) and Seam 3 (Match [2883.7..2884.25+0.55] -> Outro [0.0..1.0])
    s2_mp4 = WORK_PERSIST / "preview_seam2.mp4"
    subprocess.run([
        "ffmpeg", "-nostdin", "-y", "-v", "error",
        "-ss", "372.4000", "-t", "1.0000", "-i", str(P2_BP),
        "-ss", "0.0000", "-t", "1.0000", "-i", str(P3_MATCH),
        "-framerate", "60", "-i", str(stinger_dir / "stinger_%03d.png"),
        "-filter_complex",
        "[0:v]fps=60,setpts=PTS-STARTPTS[v0];"
        "[1:v]fps=60,setpts=PTS-STARTPTS[v1];"
        "[v0][v1]concat=n=2:v=1:a=0[base];"
        "[2:v]setpts=PTS-STARTPTS+0.55/TB[st];"
        "[base][st]overlay=0:0:eof_action=pass,format=yuv420p[out]",
        "-map", "[out]", *X264_COMMON, str(s2_mp4),
    ], check=True)

    s3_mp4 = WORK_PERSIST / "preview_seam3.mp4"
    subprocess.run([
        "ffmpeg", "-nostdin", "-y", "-v", "error",
        "-ss", "2883.8000", "-i", str(P3_MATCH),
        "-ss", "0.0000", "-t", "1.0000", "-i", str(P4_OUTRO),
        "-framerate", "60", "-i", str(stinger_dir / "stinger_%03d.png"),
        "-filter_complex",
        "[0:v]fps=60,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=0.55[v0];"
        "color=c=#050b24:s=1920x1080:r=60:d=1.0[bg];"
        "[1:v]fps=60,setpts=PTS-STARTPTS[vo_raw];"
        "[bg][vo_raw]blend=all_expr='max(A,B)'[v1];"
        "[v0][v1]concat=n=2:v=1:a=0[base];"
        "[2:v]setpts=PTS-STARTPTS+0.55/TB[st];"
        "[base][st]overlay=0:0:eof_action=pass,format=yuv420p[out]",
        "-map", "[out]", *X264_COMMON, str(s3_mp4),
    ], check=True)

    # Extract 6 frames from each preview into a 6x2 contact sheet!
    ts = [0.40, 0.72, 0.99, 1.15, 1.32, 1.65]
    ins = []
    lbls = []
    for tag, mp in [("Seam2_BP_to_Match", s2_mp4), ("Seam3_Match_to_Outro", s3_mp4)]:
        for idx_t, t in enumerate(ts):
            jp = WORK_PERSIST / f"pv_{tag}_{idx_t}.jpg"
            subprocess.run(["ffmpeg", "-nostdin", "-y", "-v", "error", "-ss", f"{t:.3f}", "-i", str(mp), "-frames:v", "1", "-q:v", "3", str(jp)], check=True)
            ins.extend(["-i", str(jp)])
            lbls.append(f"{tag}_{t:.2f}s")
    fc = "".join(f"[{i}:v]scale=320:180,drawtext=text='{lbls[i]}':fontcolor=white:fontsize=14:box=1:boxcolor=black@0.65:x=6:y=6[v{i}];" for i in range(12))
    layout = "|".join(f"{(i%6)*320}_{(i//6)*180}" for i in range(12))
    fc += "".join(f"[v{i}]" for i in range(12)) + f"xstack=inputs=12:layout={layout}[out]"
    sheet = WORK_PERSIST / "stinger_preview_6x2.jpg"
    subprocess.run(["ffmpeg", "-nostdin", "-y", "-v", "error", *ins, "-filter_complex", fc, "-map", "[out]", "-q:v", "2", str(sheet)], check=True)
    print(f"PREVIEW READY: {sheet}", flush=True)


def build_full_master() -> None:
    stinger_dir = WORK_PERSIST / "stinger_rgba"
    render_cobalt_stinger_pngs(stinger_dir)

    work = Path(tempfile.mkdtemp(prefix="s16-full-master-"))
    try:
        print("[1/6] Encoding Seg 1 Intro (5,592f = 93.20s, built-in RoyalStinger tail)...", flush=True)
        seg1 = work / "seg1_intro.mp4"
        subprocess.run([
            "ffmpeg", "-nostdin", "-y", "-v", "error",
            "-i", str(P1_INTRO), "-frames:v", "5592", "-an",
            *X264_COMMON, str(seg1),
        ], check=True)

        print("[2/6] Encoding Seg 2 BP (22,404f = 373.40s, smooth 0.42s stage fade-in + Seam 2 CobaltBlades cover)...", flush=True)
        seg2 = work / "seg2_bp.mp4"
        # Cover frames 0..26 (27 frames = 0.450s) placed at t = 373.400 - 0.450 = 372.950s (frames 22377..22403)
        subprocess.run([
            "ffmpeg", "-nostdin", "-y", "-v", "error",
            "-i", str(P2_BP),
            "-framerate", "60", "-start_number", "0", "-i", str(stinger_dir / "stinger_%03d.png"),
            "-filter_complex",
            "[0:v]fade=t=in:st=0:d=0.42,setpts=PTS-STARTPTS[bpv];"
            "[1:v]trim=start_frame=0:end_frame=27,setpts=PTS-STARTPTS+372.950/TB[st_cov];"
            "[bpv][st_cov]overlay=0:0:eof_action=pass,format=yuv420p[vout]",
            "-map", "[vout]", "-frames:v", "22404", "-an",
            *X264_COMMON, str(seg2),
        ], check=True)

        print("[3/6] Encoding Seg 3 Match Head (120f = 2.00s, Seam 2 CobaltBlades reveal before 0.50s VO)...", flush=True)
        seg3 = work / "seg3_match_head.mp4"
        subprocess.run([
            "ffmpeg", "-nostdin", "-y", "-v", "error",
            "-t", "2.05", "-i", str(P3_MATCH),
            "-framerate", "60", "-start_number", "27", "-i", str(stinger_dir / "stinger_%03d.png"),
            "-filter_complex",
            "[0:v]trim=start_frame=0:end_frame=120,setpts=PTS-STARTPTS[mh];"
            "[1:v]trim=start_frame=0:end_frame=27,setpts=PTS-STARTPTS[st_rev];"
            "[mh][st_rev]overlay=0:0:eof_action=pass,format=yuv420p[vout]",
            "-map", "[vout]", "-frames:v", "120", "-an",
            *X264_COMMON, str(seg3),
        ], check=True)

        print("[4/6] Slicing Seg 4 Match Core [2.00s..2879.70s] (172,662f = 2877.70s, -c:v copy ZERO RE-ENCODE!)...", flush=True)
        seg4 = work / "seg4_match_core.mp4"
        subprocess.run([
            "ffmpeg", "-nostdin", "-y", "-v", "error",
            "-ss", "2.000000", "-i", str(P3_MATCH),
            "-frames:v", "172662", "-an",
            "-c:v", "copy", "-video_track_timescale", "15360", "-bsf:v", BSF,
            str(seg4),
        ], check=True)

        print("[5/6] Encoding Seg 5 Match Tail + Victory Hold (306f = 5.10s, Seam 3 CobaltBlades cover) & Seg 6 Outro (10,207f = 170.1167s)...", flush=True)
        seg5 = work / "seg5_match_tail.mp4"
        # P3_MATCH [2879.70s..2884.25s] = 273 frames + 33 frames (0.55s) Victory hold = 306 frames (5.100s)
        # Seam 3 cover frames 0..26 placed at t = 5.100 - 0.450 = 4.650s (frames 279..305)
        subprocess.run([
            "ffmpeg", "-nostdin", "-y", "-v", "error",
            "-ss", "2879.700000", "-i", str(P3_MATCH),
            "-framerate", "60", "-start_number", "0", "-i", str(stinger_dir / "stinger_%03d.png"),
            "-filter_complex",
            "[0:v]setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=0.550[mt];"
            "[1:v]trim=start_frame=0:end_frame=27,setpts=PTS-STARTPTS+4.650/TB[st_cov];"
            "[mt][st_cov]overlay=0:0:eof_action=pass,format=yuv420p[vout]",
            "-map", "[vout]", "-frames:v", "306", "-an",
            *X264_COMMON, str(seg5),
        ], check=True)

        seg6 = work / "seg6_outro.mp4"
        # Seam 3 reveal frames 27..53 placed on frames 0..26 (0.000s..0.450s) of P4_OUTRO, lifting initial 0.35s black fade to midnight royal #050b24
        subprocess.run([
            "ffmpeg", "-nostdin", "-y", "-v", "error",
            "-i", str(P4_OUTRO),
            "-framerate", "60", "-start_number", "27", "-i", str(stinger_dir / "stinger_%03d.png"),
            "-filter_complex",
            "color=c=#050b24:s=1920x1080:r=60:d=0.50[bg];"
            "[0:v]trim=start_frame=0:end_frame=30,setpts=PTS-STARTPTS[oh];"
            "[bg][oh]blend=all_expr='max(A,B)'[oh_lift];"
            "[0:v]trim=start_frame=30,setpts=PTS-STARTPTS[ot];"
            "[oh_lift][ot]concat=n=2:v=1:a=0[ov_lifted];"
            "[1:v]trim=start_frame=0:end_frame=27,setpts=PTS-STARTPTS[st_rev];"
            "[ov_lifted][st_rev]overlay=0:0:eof_action=pass,format=yuv420p[vout]",
            "-map", "[vout]", "-frames:v", "10207", "-an",
            *X264_COMMON, str(seg6),
        ], check=True)

        segs = [
            ("seg1_intro", seg1, 5592),
            ("seg2_bp", seg2, 22404),
            ("seg3_match_head", seg3, 120),
            ("seg4_match_core", seg4, 172662),
            ("seg5_match_tail", seg5, 306),
            ("seg6_outro", seg6, 10207),
        ]
        print("[5.5/6] Verifying bit-identical SPS+PPS & exact frame counts across all 6 segments...", flush=True)
        probed = []
        for name, sp, exp_f in segs:
            tb, nbf, dur, hx = probe_video_stream(sp)
            print(f"  {name}: frames={nbf} (exp={exp_f}) dur={dur:.6f}s tb={tb} sps={len(hx)//2}B", flush=True)
            assert tb == "1/15360", f"{name} time_base={tb}"
            assert nbf == exp_f, f"{name} nb_frames={nbf} != {exp_f}"
            probed.append((name, sp, nbf, dur, hx))
        sps_set = {x[4] for x in probed}
        assert len(sps_set) == 1, f"SPS+PPS mismatch across segments: {sps_set}"
        total_frames = sum(x[2] for x in probed)
        total_samples = total_frames * 800  # 48000 / 60 = 800 exact samples per frame!
        print(f"  ALL 6 SEGMENTS SHARE IDENTICAL {len(next(iter(sps_set)))//2}-BYTE SPS+PPS! total_frames={total_frames} ({total_frames/60:.4f}s)", flush=True)

        print("[6/6] Streaming sample-exact 48kHz master audio with S16 stinger whooshes & lossless +faststart mux...", flush=True)
        whoosh = synth_stinger_whoosh(sr=48000, dur_sec=0.80, peak_gain=0.052)  # 38,400 samples: [0..19200) cover, [19200..38400) reveal
        w_cov = whoosh[:19200]
        w_rev = whoosh[19200:]
        swell_s1 = synth_stinger_whoosh(sr=48000, dur_sec=0.50, peak_gain=0.032)  # gentle Seam 1 stage light-up air swell

        master_wav = work / "audio_master.wav"
        with wave.open(str(master_wav), "wb") as out_wf:
            out_wf.setnchannels(2)
            out_wf.setsampwidth(2)
            out_wf.setframerate(48000)

            # 1) Intro: 5,592 * 800 = 4,473,600 samples
            a_intro = extract_pcm_exact(P1_INTRO, 5592 * 800, work / "tmp_a1.wav")
            fo1 = 720
            a_intro[-fo1:] *= np.linspace(1.0, 0.0, fo1, dtype=np.float32)[:, None]
            out_wf.writeframes(np.clip(np.round(a_intro), -32767, 32767).astype(np.int16).tobytes())
            del a_intro

            # 2) BP: 22,404 * 800 = 17,923,200 samples
            a_bp = extract_pcm_exact(P2_BP, 22404 * 800, work / "tmp_a2.wav")
            fi2 = int(0.22 * 48000)
            a_bp[:fi2] *= np.linspace(0.0, 1.0, fi2, dtype=np.float32)[:, None]
            a_bp[:len(swell_s1)] += swell_s1
            a_bp[-19200:] += w_cov  # Seam 2 cover whoosh
            out_wf.writeframes(np.clip(np.round(a_bp), -32767, 32767).astype(np.int16).tobytes())
            del a_bp

            # 3) Match + 0.55s Victory hold: (173,055 + 33) * 800 = 138,470,400 samples streamed in chunks!
            m_tmp = work / "tmp_a3_full.wav"
            subprocess.run(["ffmpeg", "-nostdin", "-y", "-v", "error", "-i", str(P3_MATCH), "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(m_tmp)], check=True)
            need_m_raw = 173055 * 800
            hold_samples = 33 * 800  # 26,400 samples (0.55s)
            with wave.open(str(m_tmp), "rb") as mwf:
                # First 1.0s (48,000 samples): smooth 0.20s ambient fade-in + Seam 2 reveal whoosh [0..19200) (finishes at 0.40s before 0.50s VO!)
                head_m = np.frombuffer(mwf.readframes(48000), dtype=np.int16).reshape(-1, 2).astype(np.float32)
                if len(head_m) < 48000:
                    head_m = np.vstack([head_m, np.zeros((48000 - len(head_m), 2), dtype=np.float32)])
                fi3 = int(0.20 * 48000)
                head_m[:fi3] *= np.linspace(0.0, 1.0, fi3, dtype=np.float32)[:, None]
                head_m[:19200] += w_rev
                out_wf.writeframes(np.clip(np.round(head_m), -32767, 32767).astype(np.int16).tobytes())

                # Middle untouched bulk up to last 1.0s (need_m_raw - 96000 samples)
                mid_rem = need_m_raw - 96000
                chunk_n = 48000 * 30
                while mid_rem > 0:
                    take = min(chunk_n, mid_rem)
                    raw_b = mwf.readframes(take)
                    got = len(raw_b) // 4
                    if got > 0:
                        out_wf.writeframes(raw_b)
                        mid_rem -= got
                    else:
                        out_wf.writeframes(b"\x00" * (mid_rem * 4))
                        mid_rem = 0

                # Last 1.0s of P3_MATCH (48,000 samples = [2883.25s..2884.25s]) + 0.55s hold (26,400 samples) = 74,400 samples
                # Note: Mambo speech finishes by 2883.45s (sample 9,600 of this tail)! Fade ambient cleanly over [14,400..74,400) + Seam 3 cover whoosh at end!
                tail_raw = np.frombuffer(mwf.readframes(48000), dtype=np.int16).reshape(-1, 2).astype(np.float32)
                if len(tail_raw) < 48000:
                    tail_raw = np.vstack([tail_raw, np.zeros((48000 - len(tail_raw), 2), dtype=np.float32)])
                tail_ext = np.vstack([tail_raw, np.zeros((hold_samples, 2), dtype=np.float32)])
                fade_s = 31200  # 2883.90s (0.05s after Mambo's last syllable at 2883.85s, leaving 0.90s smooth fade into Seam 3!)
                fade_len = len(tail_ext) - fade_s
                tail_ext[fade_s:] *= (np.linspace(1.0, 0.0, fade_len, dtype=np.float32) ** 1.5)[:, None]
                tail_ext[-19200:] += w_cov  # Seam 3 cover whoosh
                out_wf.writeframes(np.clip(np.round(tail_ext), -32767, 32767).astype(np.int16).tobytes())
            m_tmp.unlink(missing_ok=True)

            # 4) Outro: 10,207 * 800 = 8,165,600 samples
            a_outro = extract_pcm_exact(P4_OUTRO, 10207 * 800, work / "tmp_a4.wav")
            a_outro[:19200] += w_rev  # Seam 3 reveal whoosh (finishes at 0.40s before 0.65s VO!)
            out_wf.writeframes(np.clip(np.round(a_outro), -32767, 32767).astype(np.int16).tobytes())
            del a_outro

        with wave.open(str(master_wav), "rb") as cwf:
            written_samples = cwf.getnframes()
        print(f"  Master WAV written: {written_samples} samples (expected {total_samples})", flush=True)
        assert written_samples == total_samples, f"{written_samples} != {total_samples}"

        audio_m4a = work / "audio_master.m4a"
        subprocess.run([
            "ffmpeg", "-nostdin", "-y", "-v", "error",
            "-i", str(master_wav),
            "-af", f"atrim=end_sample={total_samples},asetpts=PTS-STARTPTS",
            "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-ac", "2",
            str(audio_m4a),
        ], check=True)
        master_wav.unlink(missing_ok=True)

        concat_txt = work / "concat.txt"
        clines = ["ffconcat version 1.0"]
        for name, sp, nbf, dur, hx in probed:
            clines.append(f"file '{sp}'")
            clines.append(f"duration {nbf / 60.0:.6f}")
        concat_txt.write_text("\n".join(clines) + "\n", "utf-8")

        mux_res = subprocess.run([
            "ffmpeg", "-nostdin", "-y", "-v", "warning",
            "-f", "concat", "-safe", "0", "-i", str(concat_txt),
            "-i", str(audio_m4a),
            "-map", "0:v:0", "-map", "1:a:0",
            "-c:v", "copy", "-c:a", "copy", "-video_track_timescale", "15360",
            "-movflags", "+faststart", str(OUT_MASTER),
        ], capture_output=True, text=True, check=True)
        mux_warns = (mux_res.stdout + mux_res.stderr).strip()
        print(f"  MUX COMPLETE -> {OUT_MASTER} (mux_warnings={repr(mux_warns)})", flush=True)
        assert not mux_warns, f"Mux warnings: {mux_warns}"

        # Verify Apple VideoToolbox hardware decode across ALL 5 splice boundaries + EOF!
        # Cumulative times:
        # Seam 1 (Intro->BP): 93.20s
        # Seam 2A (BP->MatchHead): 93.20 + 373.40 = 466.60s
        # Seam 2B (MatchHead->MatchCore): 468.60s
        # Seam 3A (MatchCore->MatchTail): 468.60 + 2877.70 = 3346.30s
        # Seam 3B (MatchTail->Outro): 3346.30 + 5.10 = 3351.40s
        # EOF: 3521.52s
        seam_windows = [
            ("Seam1_Intro_BP", 90.0, 7.0),
            ("Seam2_BP_MatchCore", 463.5, 8.5),
            ("Seam3_MatchCore_Outro", 3344.0, 11.0),
            ("Outro_Stinger_103s", 3452.0, 7.0),
            ("Outro_EOF", 3516.0, 6.0),
        ]
        for lbl, ss, ln in seam_windows:
            hw = subprocess.run(
                ["ffmpeg", "-nostdin", "-v", "warning", "-hwaccel", "videotoolbox", "-ss", f"{ss:.2f}", "-t", f"{ln:.2f}", "-i", str(OUT_MASTER), "-f", "null", "-"],
                capture_output=True, text=True, check=True,
            )
            w_str = (hw.stdout + hw.stderr).strip()
            print(f"  VIDEOTOOLBOX [{lbl} @ {ss}s..+{ln}s]: warnings={0 if not w_str else w_str}", flush=True)
            assert not w_str, f"VideoToolbox warning on {lbl}: {w_str}"

        print("ALL MASTER CHECKS PASSED 100%!", flush=True)
    finally:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--preview":
        preview_seams()
    else:
        build_full_master()
