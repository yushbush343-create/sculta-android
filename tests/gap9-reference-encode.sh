#!/usr/bin/env bash
# Host QA only: independent FFmpeg encoding of actual Sculta raytrace PNGs.
# The Android production export path is separately tested, never inferred here.
set -euo pipefail
folder="${1:?render folder}"; fps="${2:-12}"
ffmpeg -hide_banner -loglevel error -y -framerate "$fps" -i "$folder/frame-%03d.png" -c:v libx264 -pix_fmt yuv420p -movflags +faststart "$folder/sculta-motion.mp4"
ffmpeg -hide_banner -loglevel error -y -framerate "$fps" -i "$folder/frame-%03d.png" -c:v libvpx-vp9 -pix_fmt yuv420p "$folder/sculta-motion.webm"
for f in "$folder"/sculta-motion.{mp4,webm}; do
 ffmpeg -hide_banner -loglevel error -i "$f" -f null -
 ffprobe -v error -count_frames -show_entries stream=codec_name,width,height,nb_read_frames,avg_frame_rate -show_entries format=duration -of json "$f"
done
