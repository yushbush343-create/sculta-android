# Offline speech authoring for Gap 6

Recognition runs on a Linux workstation. Sculta imports the resulting timed mouth shapes and creates editable facial keys. After installing the external tools, neither step requires network access.

## Prepare the workstation

Use Python 3.11+ and the official [Rhubarb Lip Sync 1.14.0 Linux archive](https://github.com/DanielSWolf/rhubarb-lip-sync/releases/tag/v1.14.0). Extract into a fresh directory outside the project. Keep the executable and its sibling `res/` directory together.

```sh
tools=$(mktemp -d)
curl -fL https://github.com/DanielSWolf/rhubarb-lip-sync/releases/download/v1.14.0/Rhubarb-Lip-Sync-1.14.0-Linux.zip -o "$tools/rhubarb.zip"
echo "a9a9074862cff47b2d59b8bf399a678a3b0b74f9452ad6ad94cb292913dd8667  $tools/rhubarb.zip" | sha256sum -c - &&
  unzip -q "$tools/rhubarb.zip" -d "$tools"
rh="$tools/Rhubarb-Lip-Sync-1.14.0-Linux/rhubarb"
```

The archive checksum was measured locally. The wrapper also checks the extracted binary's SHA-256. The archive check covers model resources that the wrapper does not recheck.

## Create and import a take

From the repository root, choose a new output filename. This optional synthetic example requires FFmpeg with the Flite filter. Substitute your own authorized recording instead if desired.

```sh
ffmpeg -v error -f lavfi -i "flite=text='Please move my blue paper boat.':voice=slt" -ar 16000 -ac 1 "$tools/take.wav"
python3 scripts/gap6-lipsync.py --rhubarb "$rh" "$tools/take.wav" "$tools/take.json"
```

- Use a single speaker and uncompressed 16-bit PCM WAV, one or two channels, 8–48 kHz, up to 30 seconds and 6 MiB. The wrapper uses one worker and a 120-second timeout.
- The default PocketSphinx recognizer targets US English. Add `--dialog take.txt` with a UTF-8 transcript to guide recognition. For other languages try `--recognizer phonetic` without a transcript. Accuracy is unverified.
- Select a fitted face and a linear expression clip. Load the matching WAV guide for playback. In **Import Rhubarb mouth cues**, choose the JSON file or paste its contents and select **Create clip from pasted cues**. The paste route is available when a WebView lacks a file picker.
- Play and scrub the new Cues clip. Adjust speech weights and key the face to correct individual poses. Save the editable project and reattach the WAV after reopening. **New clip from volume** is a separate amplitude-only AA guide.
- Start with an empty linear clip if combined keys exceed 1,000. A face supports 16 clips. JSON imports are limited to 256 KiB. Split longer recordings before recognition.

## Evidence and limitations

On Debian 13 with Python 3.12.14, FFmpeg 7.1.5 and libflite 2.2-7, two default runs produced identical JSON (SHA-256 `3d0654ef10406c7b7281566ed6778bc75177e4a407966ebe3daafcaa308a334a`). Both returned 16 cues ending at 2.10 s. Sculta's bakeMouthCues produced 34 keys on an empty ten-channel clip. Reusing the output filename was rejected.

The importer approximates A–H and X with AA, EE, OH and MBP. X and gaps target rest. Adjacent poses blend for up to 40 ms on each side, capped at one third of each cue. Dedicated tongue and teeth contacts are unavailable. The synthetic take has no reference alignment. Timing accuracy, noisy or overlapping voices, close-up renders, Android playback and Studio transfer remain unverified.

## Provenance

Rhubarb [source revision 9b9573c](https://github.com/DanielSWolf/rhubarb-lip-sync/tree/9b9573cd21b253c9ba58739bbd1aa0b50b991bff) is MIT licensed. Its [license file](https://github.com/DanielSWolf/rhubarb-lip-sync/blob/9b9573cd21b253c9ba58739bbd1aa0b50b991bff/LICENSE.md) lists separate dependency notices, including a two-clause BSD variant for the CMU Sphinx US English acoustic model. The project calls an unmodified external installation. No recognizer, models, TTS voices, recordings or datasets are bundled. The example sentence is original. Check permissions for your own audio and any redistributed resources.
