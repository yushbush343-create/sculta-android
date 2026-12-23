"""Convert one short PCM WAV to Sculta mouth cues using an external Rhubarb."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import wave

# Measured from the official v1.14.0 Linux release. Keep res/ beside rhubarb.
LINUX_SHA256 = "d9aefa0627f843cd306333cc761368c4750ceddfa43236f0e607fa074249390c"


def convert(args):
    if args.output.exists():
        raise ValueError("Output already exists. Choose a new filename.")
    if args.wav.stat().st_size > 6 * 1024**2:
        raise ValueError("WAV exceeds 6 MiB.")
    with wave.open(str(args.wav), "rb") as audio:
        channels, width, rate, frames = audio.getparams()[:4]
        if channels not in (1, 2) or width != 2 or not 8000 <= rate <= 48000:
            raise ValueError("Use 16-bit mono or stereo PCM at 8–48 kHz.")
        if not 0 < frames <= rate * 30 or len(audio.readframes(frames)) != frames * channels * width:
            raise ValueError("Use an intact, nonempty WAV of at most 30 seconds.")

    exe = args.rhubarb.resolve()
    with exe.open("rb") as binary:
        if hashlib.file_digest(binary, "sha256").hexdigest() != LINUX_SHA256:
            raise ValueError("Expected the official Rhubarb 1.14.0 Linux executable.")
    cmd = [exe, "--quiet", "--threads", "1", "-f", "json", "-r", args.recognizer]
    if args.dialog:
        cmd.extend(["-d", args.dialog.resolve()])
    result = subprocess.run([*cmd, args.wav.resolve()], capture_output=True, timeout=120)
    if result.returncode:
        raise ValueError(result.stderr.decode(errors="replace")[-500:] or "Rhubarb failed.")
    cues = json.loads(result.stdout).get("mouthCues")
    if not isinstance(cues, list) or not cues:
        raise ValueError("No cues returned.")
    end = 0
    segments = 0
    for cue in cues:
        a, b, shape = cue["start"], cue["end"], cue["value"]
        if not end <= a < b <= 30 or shape not in tuple("ABCDEFGHX"):
            raise ValueError("Unsupported Rhubarb cue.")
        segments += 1 + (a > end)
        end = b
    if 2 * segments + 2 > 1000:
        raise ValueError("Too many keys. Split the recording.")
    # Omit Rhubarb's absolute source path from portable JSON.
    payload = json.dumps({"mouthCues": cues}, indent=2) + "\n"
    with args.output.open("x", encoding="utf-8") as output:
        output.write(payload)
    print(f"{len(cues)} cues through {end:.2f} s in {args.output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rhubarb", type=Path, required=True)
    parser.add_argument("--recognizer", choices=["pocketSphinx", "phonetic"], default="pocketSphinx")
    parser.add_argument("--dialog", type=Path, help="UTF-8 transcript for English speech")
    parser.add_argument("wav", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.dialog and args.recognizer != "pocketSphinx":
        parser.error("--dialog requires pocketSphinx")
    try:
        convert(args)
    except (OSError, EOFError, wave.Error, ValueError, subprocess.TimeoutExpired) as error:
        parser.error(str(error) or "Invalid WAV.")
