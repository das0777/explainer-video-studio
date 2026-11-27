#!/usr/bin/env bash
# Save the ElevenLabs API key currently on the clipboard into .env, without
# ever printing it to the terminal or anywhere else.
set -euo pipefail
cd "$(dirname "$0")/.."

KEY="$(pbpaste | tr -d '[:space:]')"
if [ -z "$KEY" ]; then
  echo "Clipboard is empty — copy your ElevenLabs API key first, then rerun." >&2
  exit 1
fi

[ -f .env ] || cp .env.example .env

if grep -q '^ELEVENLABS_API_KEY=' .env; then
  sed -i '' "s|^ELEVENLABS_API_KEY=.*|ELEVENLABS_API_KEY=${KEY}|" .env
else
  echo "ELEVENLABS_API_KEY=${KEY}" >> .env
fi

grep -q '^ELEVENLABS_VOICE_ID=' .env || echo "ELEVENLABS_VOICE_ID=JBFqnCBsd6RMkjVDRZzb" >> .env

echo "Saved. .env now has $(grep -c '^ELEVENLABS_' .env) ElevenLabs var(s) (value not shown)."
