# Clean Bot & Auto-Publish Kit

Standalone raw source code ready to drop into any new project (no skills, no node_modules, no secrets, no media).

## Contents
- `telegram_bot/`:
  - `tgcloud/`: Telegram Serverless bot (SQLite schema, GitHub workflow trigger, YouTube stats, Gemini AI auto-reply, video management).
  - `api/webhook.js` + `vercel.json`: Vercel webhook variant with fail-closed `TELEGRAM_WEBHOOK_SECRET` check.
  - `.env.example`, `package.json`, `tgcloud.jsonc`.
- `auto_publish/`:
  - `scripts/upload_youtube.py`: Resumable YouTube Shorts uploader with emoji titles/descriptions, up to 28 hashtags, and max-reach tags (safe under 500-char limit).
  - `scripts/generate_ai_story.mjs`: Gemini API story/SEO/3D-scene JSON generator.
  - `scripts/generate_tts.py`: Edge-TTS + ambient drone + transition whoosh mixer + `words.json` generator.
  - `video/audio_validator.mjs`: Strict RIFF/WAVE chunk parser & `words.json` sync validator.
  - `video/pipeline.mjs`: Pipeline orchestrator with `usedIds` no-repeat rotation.
  - `.github/workflows/auto-video.yml`: GitHub Actions template (2x/day schedule + cache + YouTube upload).
  - `stories.example.json` & `pipeline_state.example.json`.

## Required Environment Variables / GitHub Secrets
- `YOUTUBE_CLIENT_ID`
- `YOUTUBE_CLIENT_SECRET`
- `YOUTUBE_REFRESH_TOKEN`
- `GEMINI_API_KEY` (or `AI_API_KEY`)
- `TELEGRAM_BOT_TOKEN` & `TELEGRAM_WEBHOOK_SECRET` (for Vercel webhook mode)
- `GITHUB_TOKEN` (inside Telegram bot config via `/set_github_token`)