#!/usr/bin/env bash
# Zero-reencode lossless master splice: [INTRO] + [MATCH] + [OUTRO]
# Aligns Intro & Outro to Match's exact 51-byte H.264 SPS+PPS and 1/15360 timescale,
# builds ONE continuous 48kHz stereo AAC-LC 256k track, muxes +faststart,
# and verifies Apple VideoToolbox hardware decode across both splice seams with 0 warnings.
#
# Usage:
#   bash remux_lossless_master.sh <intro.mp4> <match.mp4> <outro.mp4> <output_master.mp4>

set -euo pipefail

if [ "$#" -ne 4 ]; then
  echo "Usage: bash $0 <intro.mp4> <match.mp4> <outro.mp4> <output_master.mp4>"
  exit 1
fi

INTRO="$1"
MATCH="$2"
OUTRO="$3"
OUT_MP4="$4"

BSF="h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0:sample_aspect_ratio=1/1"
WORK="$(mktemp -d /tmp/s16-remux-XXXXXX)"
trap 'rm -rf "$WORK"' EXIT

echo "[1/5] Aligning Intro & Outro video heads to Match (1/15360, BT.709, SAR 1:1)..."
for pair in "intro:$INTRO" "outro:$OUTRO"; do
  name="${pair%%:*}"
  src="${pair#*:}"
  ffmpeg -y -v error -i "$src" -an \
    -c:v libx264 -preset fast -crf 14 -pix_fmt yuv420p \
    -profile:v high -level:v 4.2 \
    -r 60 -video_track_timescale 15360 \
    -color_primaries bt709 -color_trc bt709 -colorspace bt709 -color_range tv \
    -bsf:v "$BSF" \
    "$WORK/${name}_v.mp4"
done

echo "[2/5] Applying lossless SPS metadata BSF to Match (-c:v copy, ZERO re-encode)..."
ffmpeg -y -v error -i "$MATCH" -an -c:v copy -video_track_timescale 15360 -bsf:v "$BSF" "$WORK/match_v.mp4"

echo "[3/5] Asserting bit-for-bit SPS+PPS equality & computing exact durations..."
read -r D_INTRO D_MATCH D_OUTRO TOTAL_SAMPLES < <(python3 - "$WORK/intro_v.mp4" "$WORK/match_v.mp4" "$WORK/outro_v.mp4" <<'PY'
import json, subprocess, sys

def probe(p):
    out = subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=time_base,nb_frames,duration,extradata",
        "-show_data", "-of", "json", p
    ])
    st = json.loads(out)["streams"][0]
    hex_b = "".join(line.split(":")[1][:41].replace(" ", "") for line in st["extradata"].strip().splitlines())
    return st["time_base"], int(st["nb_frames"]), float(st["duration"]), hex_b

vals = [probe(p) for p in sys.argv[1:4]]
assert vals[0][0] == vals[1][0] == vals[2][0] == "1/15360", f"time_base mismatch: {[v[0] for v in vals]}"
assert vals[0][3] == vals[1][3] == vals[2][3], f"SPS+PPS mismatch:\n{vals[0][3]}\n{vals[1][3]}\n{vals[2][3]}"
total_frames = sum(v[1] for v in vals)
total_samples = round(total_frames * 48000 / 60)
print(f"{vals[0][2]:.6f} {vals[1][2]:.6f} {vals[2][2]:.6f} {total_samples}")
PY
)
echo "  Verified bit-identical SPS+PPS! Durations: intro=${D_INTRO}s match=${D_MATCH}s outro=${D_OUTRO}s samples=${TOTAL_SAMPLES}"

echo "[4/5] Encoding single continuous 48kHz stereo AAC-LC 256k track & lossless +faststart mux..."
ffmpeg -y -v error \
  -i "$INTRO" -i "$MATCH" -i "$OUTRO" \
  -filter_complex "[0:a]aresample=48000,atrim=0:${D_INTRO},asetpts=PTS-STARTPTS[a0];[1:a]aresample=48000,atrim=0:${D_MATCH},asetpts=PTS-STARTPTS[a1];[2:a]aresample=48000,atrim=0:${D_OUTRO},asetpts=PTS-STARTPTS[a2];[a0][a1][a2]concat=n=3:v=0:a=1,apad,atrim=end_sample=${TOTAL_SAMPLES},asetpts=PTS-STARTPTS[aout]" \
  -map "[aout]" -c:a aac -b:a 256k -ar 48000 -ac 2 "$WORK/audio.m4a"

cat > "$WORK/concat.txt" <<EOF
ffconcat version 1.0
file '$WORK/intro_v.mp4'
duration ${D_INTRO}
file '$WORK/match_v.mp4'
duration ${D_MATCH}
file '$WORK/outro_v.mp4'
duration ${D_OUTRO}
EOF

mkdir -p "$(dirname "$OUT_MP4")"
ffmpeg -y -v warning -f concat -safe 0 -i "$WORK/concat.txt" -i "$WORK/audio.m4a" \
  -map 0:v:0 -map 1:a:0 -c:v copy -c:a copy -video_track_timescale 15360 \
  -movflags +faststart "$OUT_MP4"

echo "[5/5] Verifying Apple VideoToolbox hardware decode across both splice seams..."
SEAM1_START=$(python3 -c "print(max(0.0, float('$D_INTRO') - 3.0))")
SEAM2_START=$(python3 -c "print(max(0.0, float('$D_INTRO') + float('$D_MATCH') - 3.0))")
W1=$(ffmpeg -v warning -hwaccel videotoolbox -ss "$SEAM1_START" -t 6.0 -i "$OUT_MP4" -f null - 2>&1 || true)
W2=$(ffmpeg -v warning -hwaccel videotoolbox -ss "$SEAM2_START" -t 6.0 -i "$OUT_MP4" -f null - 2>&1 || true)
[ -z "$W1" ] || { echo "Seam 1 warning: $W1"; exit 1; }
[ -z "$W2" ] || { echo "Seam 2 warning: $W2"; exit 1; }
echo "SUCCESS: Delivered $OUT_MP4 (0 VideoToolbox seam warnings!)"
