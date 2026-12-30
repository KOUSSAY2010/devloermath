"""Unified YouTube publisher for Devloer Math (@DevloerMath) Shorts & Long-Form.

Supports:
- privacy modes: `public`, `private`, and `scheduled` (sets `privacyStatus: "private"` + `publishAt` ISO UTC)
- Shorts (`#Shorts` title suffix) and Long-Form (no `#Shorts` suffix)
- Persists `devloermath/output/publish_result.json` so GitHub Actions can report the exact YouTube URL
  or exact error message back to @devloermathbot admin (6382268791).
"""

from __future__ import annotations

import datetime as dt
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(REPO_ROOT / "auto_publish" / "scripts"))

import upload_youtube as base_uploader  # noqa: E402


def sanitize_youtube_text(text: str, max_len: int = 5000) -> str:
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


def build_short_title(title: str) -> str:
    clean = sanitize_youtube_text(title or "Mind-Blowing Math Visual", max_len=100)
    return base_uploader.build_title(clean)


def resolve_publish_status(privacy_mode: str, schedule_hours: float = 2.0) -> tuple[str, str | None]:
    mode = (privacy_mode or "public").strip().lower()
    if mode == "private":
        return "private", None
    if mode == "scheduled":
        publish_dt = dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=max(0.5, schedule_hours))
        return "private", publish_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    return "public", None


def upload_video_with_schedule(
    access_token: str,
    video_path: str,
    title: str,
    description: str,
    tags: list[str],
    privacy_status: str,
    publish_at: str | None,
    category_id: str,
) -> dict:
    file_size = os.path.getsize(video_path)
    status_obj: dict = {
        "privacyStatus": privacy_status,
        "selfDeclaredMadeForKids": False,
    }
    if publish_at and privacy_status == "private":
        status_obj["publishAt"] = publish_at

    metadata = {
        "snippet": {
            "title": title[:100],
            "description": description[:5000],
            "tags": tags,
            "categoryId": category_id,
        },
        "status": status_obj,
    }

    init_req = urllib.request.Request(
        "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
        data=json.dumps(metadata).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json; charset=UTF-8",
            "X-Upload-Content-Length": str(file_size),
            "X-Upload-Content-Type": "video/mp4",
        },
        method="POST",
    )
    with urllib.request.urlopen(init_req, timeout=60) as resp:
        upload_url = resp.headers.get("Location")
    if not upload_url:
        raise RuntimeError("Missing resumable upload Location header from YouTube API.")

    with open(video_path, "rb") as vf:
        video_bytes = vf.read()

    put_req = urllib.request.Request(
        upload_url,
        data=video_bytes,
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "video/mp4",
            "Content-Length": str(file_size),
        },
        method="PUT",
    )
    with urllib.request.urlopen(put_req, timeout=300) as resp:
        return json.loads(resp.read().decode("utf-8"))


def save_result(result_path: Path, payload: dict) -> None:
    result_path.parent.mkdir(parents=True, exist_ok=True)
    result_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def main() -> int:
    metadata_path = Path(sys.argv[1] if len(sys.argv) > 1 else "devloermath/output/latest_metadata.json")
    result_path = metadata_path.parent / "publish_result.json"

    client_id = (os.environ.get("DEVLOERMATH_YOUTUBE_CLIENT_ID") or os.environ.get("YOUTUBE_CLIENT_ID", "")).strip()
    client_secret = (os.environ.get("DEVLOERMATH_YOUTUBE_CLIENT_SECRET") or os.environ.get("YOUTUBE_CLIENT_SECRET", "")).strip()
    refresh_token = (os.environ.get("DEVLOERMATH_YOUTUBE_REFRESH_TOKEN") or os.environ.get("YOUTUBE_REFRESH_TOKEN", "")).strip()
    privacy_mode = (os.environ.get("DEVLOERMATH_YOUTUBE_PRIVACY") or os.environ.get("YOUTUBE_PRIVACY", "public")).strip().lower() or "public"
    schedule_hours = float(os.environ.get("DEVLOERMATH_SCHEDULE_HOURS", "2") or "2")

    if not (client_id and client_secret and refresh_token):
        msg = "Missing YouTube OAuth credentials in GitHub Secrets."
        save_result(result_path, {"ok": False, "error": msg})
        print(f"❌ [YouTube Upload] {msg}")
        return 1

    if not metadata_path.exists():
        msg = f"Metadata file not found: {metadata_path}"
        save_result(result_path, {"ok": False, "error": msg})
        print(f"❌ [YouTube Upload] {msg}")
        return 1

    meta = json.loads(metadata_path.read_text(encoding="utf-8"))
    video_path = meta.get("mp4Path", "")
    if not video_path or not os.path.exists(video_path):
        msg = f"Video file not found: {video_path}"
        save_result(result_path, {"ok": False, "error": msg})
        print(f"❌ [YouTube Upload] {msg}")
        return 1

    is_long = str(meta.get("mode", "short")).lower() == "long"
    raw_title = meta.get("title", "Visual Math")
    final_title = build_long_title(raw_title) if is_long else build_short_title(raw_title)
    description = sanitize_youtube_text(
        base_uploader.build_description(meta.get("description", ""), meta.get("hashtags", []), raw_title),
        max_len=5000,
    )
    final_tags = base_uploader.build_tags(meta.get("tags", []))
    category_id = str(meta.get("categoryId", "27"))
    privacy_status, publish_at = resolve_publish_status(privacy_mode, schedule_hours=schedule_hours)

    print("📤 [YouTube Upload] Refreshing OAuth access token...")
    try:
        access_token = base_uploader.get_access_token(client_id, client_secret, refresh_token)
        print(
            f"🚀 [YouTube Upload] Uploading '{final_title}' "
            f"(mode={'long' if is_long else 'short'}, privacy={privacy_mode}, publishAt={publish_at or 'now'})..."
        )
        result = upload_video_with_schedule(
            access_token=access_token,
            video_path=video_path,
            title=final_title,
            description=description,
            tags=final_tags,
            privacy_status=privacy_status,
            publish_at=publish_at,
            category_id=category_id,
        )
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="ignore")
        msg = f"YouTube HTTP {e.code}: {body[:400]}"
        save_result(result_path, {"ok": False, "title": final_title, "error": msg})
        print(f"❌ [YouTube Upload] {msg}")
        return 1
    except Exception as e:
        msg = str(e)
        save_result(result_path, {"ok": False, "title": final_title, "error": msg})
        print(f"❌ [YouTube Upload] {msg}")
        return 1

    vid_id = result.get("id", "unknown")
    watch_url = (
        f"https://www.youtube.com/watch?v={vid_id}"
        if is_long
        else f"https://youtube.com/shorts/{vid_id}"
    )

    thumb_path = meta.get("thumbnailPath", "")
    if thumb_path and vid_id != "unknown":
        try:
            if base_uploader.upload_thumbnail(access_token, vid_id, thumb_path):
                print(f"🖼️ [YouTube Upload] Thumbnail uploaded: {thumb_path}")
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", errors="ignore")
            print(f"⚠️ [YouTube Upload] Thumbnail skipped (HTTP {e.code}): {body}")

    save_result(
        result_path,
        {
            "ok": True,
            "videoId": vid_id,
            "url": watch_url,
            "title": final_title,
            "mode": "long" if is_long else "short",
            "privacyMode": privacy_mode,
            "publishAt": publish_at,
            "durationSec": meta.get("durationSec"),
        },
    )
    print(f"✅ [YouTube Upload] Published successfully! {watch_url}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
