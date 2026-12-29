"""Long-Form YouTube uploader wrapper for Devloer Math (@DevloerMath).

Reuses OAuth, description, tag, and resumable upload helpers from
auto_publish/scripts/upload_youtube.py without modifying auto_publish/
and without forcing `#Shorts` into long-form titles.
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(REPO_ROOT / "auto_publish" / "scripts"))

import upload_youtube as base_uploader  # noqa: E402


def sanitize_youtube_text(text: str, max_len: int = 5000) -> str:
    # YouTube Data API v3 rejects `<` and `>` (invalidDescription) and control chars
    import re
    cleaned = re.sub(r"[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]", "", str(text or ""))
    cleaned = cleaned.replace("<", " ").replace(">", " ")
    return cleaned.strip()[:max_len]


def build_long_title(title: str) -> str:
    final_title = sanitize_youtube_text(title or "Visual Math Deep Dive", max_len=100)
    if not base_uploader.has_emoji(final_title):
        emoji = base_uploader.pick_emoji(final_title)
        if len(final_title) <= 95:
            final_title = f"{final_title} {emoji}"
    return final_title[:100]


def main() -> int:
    metadata_path = sys.argv[1] if len(sys.argv) > 1 else "devloermath/output/latest_long_metadata.json"

    client_id = (os.environ.get("DEVLOERMATH_YOUTUBE_CLIENT_ID") or os.environ.get("YOUTUBE_CLIENT_ID", "")).strip()
    client_secret = (os.environ.get("DEVLOERMATH_YOUTUBE_CLIENT_SECRET") or os.environ.get("YOUTUBE_CLIENT_SECRET", "")).strip()
    refresh_token = (os.environ.get("DEVLOERMATH_YOUTUBE_REFRESH_TOKEN") or os.environ.get("YOUTUBE_REFRESH_TOKEN", "")).strip()
    privacy = (os.environ.get("DEVLOERMATH_YOUTUBE_PRIVACY") or os.environ.get("YOUTUBE_PRIVACY", "public")).strip() or "public"

    if not (client_id and client_secret and refresh_token):
        print("ℹ️ [Long YouTube Upload] Skipped: DEVLOERMATH_YOUTUBE_* OAuth credentials not configured.")
        return 0

    if not os.path.exists(metadata_path):
        print(f"❌ [Long YouTube Upload] Metadata file not found: {metadata_path}")
        return 1

    with open(metadata_path, "r", encoding="utf-8") as f:
        meta = json.load(f)

    video_path = meta.get("mp4Path", "")
    if not video_path or not os.path.exists(video_path):
        print(f"❌ [Long YouTube Upload] Video file not found: {video_path}")
        return 1

    raw_title = meta.get("title", "Visual Math Deep Dive")
    final_title = build_long_title(raw_title)
    description = sanitize_youtube_text(
        base_uploader.build_description(meta.get("description", ""), meta.get("hashtags", []), raw_title),
        max_len=5000,
    )
    final_tags = base_uploader.build_tags(meta.get("tags", []))
    category_id = str(meta.get("categoryId", "27"))

    print("📤 [Long YouTube Upload] Refreshing OAuth access token...")
    access_token = base_uploader.get_access_token(client_id, client_secret, refresh_token)

    print(
        f"🚀 [Long YouTube Upload] Uploading '{final_title}' "
        f"({os.path.getsize(video_path)} bytes, privacy={privacy}, tags={len(final_tags)})..."
    )
    try:
        # Temporarily bypass build_title's #Shorts suffix by calling upload_video with long title
        orig_build_title = base_uploader.build_title
        base_uploader.build_title = build_long_title
        try:
            result = base_uploader.upload_video(
                access_token,
                video_path,
                final_title,
                description,
                final_tags,
                privacy=privacy,
                category_id=category_id,
            )
        finally:
            base_uploader.build_title = orig_build_title
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="ignore")
        print(f"❌ [Long YouTube Upload] HTTP {e.code}: {body}")
        return 1

    vid_id = result.get("id", "unknown")
    print(f"✅ [Long YouTube Upload] Published successfully! https://www.youtube.com/watch?v={vid_id}")

    thumb_path = meta.get("thumbnailPath", "")
    if thumb_path and vid_id != "unknown":
        try:
            if base_uploader.upload_thumbnail(access_token, vid_id, thumb_path):
                print(f"🖼️ [Long YouTube Upload] Thumbnail uploaded: {thumb_path}")
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", errors="ignore")
            print(f"⚠️ [Long YouTube Upload] Thumbnail skipped (HTTP {e.code}): {body}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
