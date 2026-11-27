# Explainer Video Studio

Topic + research material → a vertical (9:16) explainer video, built entirely
from code: ElevenLabs narration, animated HTML/CSS/SVG scenes captured
frame-by-frame via headless Chrome, generative ambient music, muxed with
ffmpeg. No stock footage, no video editor, no npm-heavy build chain.

Works as a [Claude Code](https://claude.com/claude-code) skill — open this
folder as your working directory and ask Claude to turn a topic into a video —
or run the engine scripts directly yourself; nothing here is Claude-specific
except the `SKILL.md` instructions.

## What you need

- Node.js 18+, Python 3, ffmpeg, and Google Chrome installed locally
- An [ElevenLabs](https://elevenlabs.io) account — free tier works (the
  premade voice "George" is **not licensed for commercial use** on the free
  tier; fine for personal projects, upgrade if you're publishing commercially)

## Setup

```bash
git clone https://github.com/das0777/explainer-video-studio.git
cd explainer-video-studio
npm install
cp .env.example .env
```

Get your ElevenLabs API key (Profile → API Keys → create/rotate — the real
`sk_...` secret is only shown once, the dashboard's list view afterward shows
an ID, not the key), then either paste it into `.env` directly, or use the
clipboard helper:

```bash
# copy your sk_... key to the clipboard first, then (macOS):
bash engine/save_key_from_clipboard.sh
```

## Validate the install

```bash
python3 engine/build.py projects/smoketest
```

This runs the full pipeline end to end on a tiny 3-scene test project and
writes `projects/smoketest/out/smoketest-final.mp4`. If that file plays with
narration, music, and animated scenes, everything is wired correctly.

## Make your own video

Full workflow, the `project.json` schema, and the scene-template reference
live in [`.claude/skills/explainer-video/SKILL.md`](.claude/skills/explainer-video/SKILL.md) —
read that first. Short version:

1. Create `projects/<your-slug>/project.json` — a title, a style, and a list
   of scenes (narration + which template + what content)
2. `python3 engine/narrate.py projects/<your-slug>` — generates narration and
   timings (the only step that calls ElevenLabs)
3. `node engine/capture.mjs preview projects/<your-slug> projects/<your-slug>/out/preview <timestamps...>` —
   spot-check a few frames before the full render
4. `python3 engine/build.py projects/<your-slug>` — full render, ffprobe-verified output

## Restyling

The visual style is a single CSS token file, not hardcoded into the engine.
Add `styles/<your-style>.css` with the same custom-property names as
`styles/steel-blue-quant.css`, reference it by name in your `project.json`'s
`"style"` field — nothing else changes.

## Adding a new scene type

Add one function to the `TEMPLATES` object in `engine/film.html`. See
`SKILL.md` for the contract (what it receives, how reveal timing works).

## License

MIT — see [LICENSE](LICENSE).
