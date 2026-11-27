#!/usr/bin/env python3
"""Orchestrate one project end-to-end: narration -> music -> capture -> mux.

Usage:
    python3 engine/build.py projects/<slug> [--fps 30]
        [--skip-narrate] [--skip-music] [--skip-capture]

Each stage is independently re-runnable (narrate.py caches raw ElevenLabs
audio; music/capture are cheap to redo), so --skip-* lets you fix one layer
(e.g. edit visuals in project.json) without re-spending ElevenLabs calls.
"""
from __future__ import annotations
import argparse
import json
import subprocess
import sys
from pathlib import Path

STUDIO_ROOT = Path(__file__).resolve().parent.parent


def run(cmd, **kw):
    print(f"$ {' '.join(str(c) for c in cmd)}")
    subprocess.run(cmd, check=True, cwd=STUDIO_ROOT, **kw)


def ffprobe_json(path: Path) -> dict:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
        capture_output=True, text=True, check=True,
    )
    return json.loads(out.stdout)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("project_dir")
    ap.add_argument("--fps", type=int, default=30)
    ap.add_argument("--skip-narrate", action="store_true")
    ap.add_argument("--skip-music", action="store_true")
    ap.add_argument("--skip-capture", action="store_true")
    args = ap.parse_args()

    project_dir = Path(args.project_dir).resolve()
    rel_project_dir = project_dir.relative_to(STUDIO_ROOT)
    out_dir = project_dir / "out"
    out_dir.mkdir(parents=True, exist_ok=True)
    project = json.loads((project_dir / "project.json").read_text())
    slug = project["slug"]

    if not args.skip_narrate:
        run(["python3", "engine/narrate.py", str(rel_project_dir)])

    if not args.skip_music:
        music_raw = out_dir / "music_raw.wav"
        music_final = out_dir / "music.wav"
        run(["node", "engine/music.js", str(rel_project_dir), str(music_raw.relative_to(STUDIO_ROOT))])
        run(["ffmpeg", "-y", "-i", str(music_raw), "-af", "loudnorm=I=-31:TP=-6",
             str(music_final)])

    if not args.skip_capture:
        silent_mp4 = out_dir / "silent.mp4"
        run(["node", "engine/capture.mjs", "video", str(rel_project_dir),
             str(silent_mp4.relative_to(STUDIO_ROOT)), str(args.fps)])

    silent_mp4 = out_dir / "silent.mp4"
    voice_wav = project_dir / "audio" / "voice.wav"
    music_wav = out_dir / "music.wav"
    final_mp4 = out_dir / f"{slug}-final.mp4"

    print("[build] muxing final video...")
    run([
        "ffmpeg", "-y",
        "-i", str(silent_mp4.relative_to(STUDIO_ROOT)),
        "-i", str(music_wav.relative_to(STUDIO_ROOT)),
        "-i", str(voice_wav.relative_to(STUDIO_ROOT)),
        "-filter_complex",
        "[1:a][2:a]amix=inputs=2:normalize=0:duration=first,alimiter=limit=0.95[a]",
        "-map", "0:v", "-map", "[a]",
        "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest",
        str(final_mp4.relative_to(STUDIO_ROOT)),
    ])

    info = ffprobe_json(final_mp4)
    vstream = next(s for s in info["streams"] if s["codec_type"] == "video")
    dur = float(info["format"]["duration"])
    fps_str = vstream.get("avg_frame_rate", "?")
    print(f"\n[build] DONE: {final_mp4}")
    print(f"[build]   {vstream['width']}x{vstream['height']} @ {fps_str}, {dur:.1f}s, "
          f"{int(info['format']['size']) / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
