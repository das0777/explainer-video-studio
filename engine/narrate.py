#!/usr/bin/env python3
"""Generate narration for one video project and write timings.json.

Standard library only (requests not required). Reads ELEVENLABS_API_KEY from
the environment or a .env file at the studio root.

Usage:
    python3 engine/narrate.py projects/<slug>

For each scene in <slug>/project.json:
  1. Calls ElevenLabs TTS (one request per line, passing the previous/next
     line as context so delivery flows across cuts) -> audio/raw/<id>.mp3
  2. ffmpeg: trims leading/trailing silence, applies atempo, normalises to
     -16 LUFS -> audio/processed/<id>.wav
  3. ffprobe each processed clip for its real duration
  4. Lays clips end-to-end with a fixed gap to get each scene's start/end,
     writes <slug>/timings.json, and mixes every clip into <slug>/audio/voice.wav
     via per-line `adelay`, so film.html and capture.mjs never touch ElevenLabs
     or ffmpeg directly — they only read timings.json and voice.wav.

Re-run is cheap: existing raw/<id>.mp3 files are reused unless --force is passed,
so editing one line's text only costs one API call.
"""
from __future__ import annotations
import argparse
import json
import os
import subprocess
import sys
import urllib.request
import urllib.error
from pathlib import Path

STUDIO_ROOT = Path(__file__).resolve().parent.parent
GAP = 0.35  # seconds of silence between scenes


def load_env():
    env_path = STUDIO_ROOT / ".env"
    if not env_path.exists():
        return
    for line in env_path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip())


def tts(text: str, voice_id: str, api_key: str, *, previous_text: str = "", next_text: str = "",
        stability: float = 0.6, similarity: float = 0.75, style: float = 0.1,
        model_id: str = "eleven_multilingual_v2") -> bytes:
    url = f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}"
    body = {
        "text": text,
        "model_id": model_id,
        "voice_settings": {"stability": stability, "similarity_boost": similarity, "style": style},
    }
    if previous_text:
        body["previous_text"] = previous_text
    if next_text:
        body["next_text"] = next_text
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode(),
        headers={"xi-api-key": api_key, "Content-Type": "application/json", "Accept": "audio/mpeg"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.read()
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")
        raise RuntimeError(f"ElevenLabs HTTP {e.code}: {detail}") from None


def ffprobe_duration(path: Path) -> float:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=noprint_wrappers=1:nokey=1", str(path)],
        capture_output=True, text=True, check=True,
    )
    return float(out.stdout.strip())


def process_line(raw_mp3: Path, out_wav: Path, atempo: float):
    # Trim leading+trailing silence (areverse trick trims both ends),
    # then speed up, then let the final mix do loudness normalisation.
    af = (
        "silenceremove=start_periods=1:start_threshold=-45dB,"
        "areverse,"
        "silenceremove=start_periods=1:start_threshold=-45dB,"
        "areverse"
    )
    if atempo and abs(atempo - 1.0) > 1e-6:
        af += f",atempo={atempo}"
    subprocess.run(
        ["ffmpeg", "-y", "-i", str(raw_mp3), "-af", af, str(out_wav)],
        capture_output=True, text=True, check=True,
    )


def mix_voice(processed: list[tuple[str, Path, float]], out_path: Path):
    """processed: list of (scene_id, wav_path, start_seconds), already in order."""
    inputs = []
    filters = []
    for i, (_id, path, start) in enumerate(processed):
        inputs += ["-i", str(path)]
        delay_ms = int(round(start * 1000))
        filters.append(f"[{i}:a]adelay={delay_ms}|{delay_ms}[a{i}]")
    mix_inputs = "".join(f"[a{i}]" for i in range(len(processed)))
    filters.append(f"{mix_inputs}amix=inputs={len(processed)}:normalize=0:duration=longest[mixed]")
    filters.append("[mixed]loudnorm=I=-16:TP=-1.5[out]")
    filter_complex = ";".join(filters)
    cmd = ["ffmpeg", "-y", *inputs, "-filter_complex", filter_complex, "-map", "[out]", str(out_path)]
    subprocess.run(cmd, capture_output=True, text=True, check=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("project_dir")
    ap.add_argument("--force", action="store_true", help="regenerate every line even if raw mp3 exists")
    args = ap.parse_args()

    load_env()
    api_key = os.environ.get("ELEVENLABS_API_KEY")
    if not api_key:
        sys.exit("ELEVENLABS_API_KEY not set (export it, or put it in .env at the studio root)")

    project_dir = Path(args.project_dir).resolve()
    project = json.loads((project_dir / "project.json").read_text())
    voice_id = project.get("voice_id", "JBFqnCBsd6RMkjVDRZzb")  # George (free tier)
    atempo = project.get("atempo", 1.0)
    settings = project.get("voice_settings", {})

    raw_dir = project_dir / "audio" / "raw"
    proc_dir = project_dir / "audio" / "processed"
    raw_dir.mkdir(parents=True, exist_ok=True)
    proc_dir.mkdir(parents=True, exist_ok=True)

    scenes = project["scenes"]
    processed = []
    cursor = 0.0
    scene_timings = []

    for i, scene in enumerate(scenes):
        sid = scene["id"]
        text = scene["narration"]
        raw_path = raw_dir / f"{sid}.mp3"
        proc_path = proc_dir / f"{sid}.wav"

        if args.force or not raw_path.exists():
            prev_text = scenes[i - 1]["narration"] if i > 0 else ""
            next_text = scenes[i + 1]["narration"] if i < len(scenes) - 1 else ""
            print(f"[narrate] {sid}: calling ElevenLabs...")
            audio = tts(text, voice_id, api_key, previous_text=prev_text, next_text=next_text, **settings)
            raw_path.write_bytes(audio)
        else:
            print(f"[narrate] {sid}: reusing cached raw mp3")

        process_line(raw_path, proc_path, atempo)
        dur = ffprobe_duration(proc_path)

        start = cursor
        end = start + dur
        scene_timings.append({"id": sid, "start": round(start, 3), "end": round(end, 3), "duration": round(dur, 3)})
        processed.append((sid, proc_path, start))
        cursor = end + GAP

    out_timings = {"scenes": scene_timings, "totalDuration": round(cursor - GAP, 3)}
    (project_dir / "timings.json").write_text(json.dumps(out_timings, indent=2))
    print(f"[narrate] wrote {project_dir / 'timings.json'} — total {out_timings['totalDuration']}s")

    voice_out = project_dir / "audio" / "voice.wav"
    mix_voice(processed, voice_out)
    print(f"[narrate] wrote {voice_out}")


if __name__ == "__main__":
    main()
