# Explainer Video Studio

Topic + research material → a vertical (9:16) explainer video, built entirely
from code: ElevenLabs narration, animated HTML/CSS scenes captured
frame-by-frame via headless Chrome, generative ambient music, muxed with
ffmpeg. Pairs with the `linkedin-skills` studio for the companion LinkedIn
post from the same material.

Full workflow, project schema, and template reference:
[`.claude/skills/explainer-video/SKILL.md`](.claude/skills/explainer-video/SKILL.md)

## Quick start

```bash
cp .env.example .env   # add your ELEVENLABS_API_KEY
python3 engine/build.py projects/smoketest   # validates the whole pipeline
```

Each real video gets its own folder under `projects/<slug>/` with one
`project.json` — see the skill doc for the schema and the scene-template
reference.
