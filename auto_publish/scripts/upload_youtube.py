import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

VIRAL_HASHTAGS_POOL = [
    "#shorts",
    "#youtubeshorts",
    "#viral",
    "#trending",
    "#engineering",
    "#science",
    "#facts",
    "#didyouknow",
    "#mindblown",
    "#explained",
    "#animation",
    "#3danimation",
    "#educational",
    "#howitworks",
    "#funfacts",
    "#sciencefacts",
    "#tech",
    "#physics",
    "#history",
    "#interestingfacts",
    "#learnontiktok",
    "#curiosity",
    "#genius",
    "#hiddenmechanism",
    "#amazingfacts",
    "#dailyfacts",
    "#shortsexplainer",
    "#knowledge",
    "#smartdesign",
    "#foryou",
]

VIRAL_TAGS_POOL = [
    "shorts",
    "youtube shorts",
    "engineering explained",
    "science shorts",
    "did you know",
    "mind blowing facts",
    "how it works",
    "animated shorts",
    "3d animation",
    "hidden mechanism",
    "fun facts",
    "physics explained",
    "clever engineering",
    "interesting facts",
    "amazing facts",
    "science facts",
    "educational shorts",
    "viral facts",
    "smart design",
    "genius inventions",
    "history facts",
    "daily facts",
    "everyday engineering",
    "why things work",
]

TOPIC_EMOJIS = [
    (("airplane", "plane", "flight", "wing", "window"), "✈️"),
    (("railroad", "rail", "train", "track"), "🚆"),
    (("ship", "ocean", "sea", "boat", "water"), "🚢"),
    (("manhole", "city", "street", "road"), "🏙️"),
    (("desert", "wind", "sun", "heat"), "🏜️"),
    (("skyscraper", "tower", "building", "ball"), "🏗️"),
    (("roman", "concrete", "ancient", "history"), "🏛️"),
    (("power", "electric", "wire", "orange"), "⚡"),
    (("golf", "ball", "air"), "⛳"),
    (("microwave", "kitchen", "glass", "wave"), "🔬"),
]


def get_access_token(client_id: str, client_secret: str, refresh_token: str) -> str:
    data = urllib.parse.urlencode(
        {
            "client_id": client_id,
            "client_secret": client_secret,
            "refresh_token": refresh_token,
            "grant_type": "refresh_token",
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        "https://oauth2.googleapis.com/token",
        data=data,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
    token = payload.get("access_token")
    if not token:
        raise RuntimeError(f"OAuth token missing in response: {payload}")
    return token


def has_emoji(text: str) -> bool:
    return bool(re.search(r"[\U0001F300-\U0001FAFF\u2600-\u27BF]", text or ""))


def pick_emoji(title: str) -> str:
    low = (title or "").lower()
    for keywords, emoji in TOPIC_EMOJIS:
        if any(k in low for k in keywords):
            return emoji
    return "🤯"


def build_title(title: str) -> str:
    final_title = (title or "Mind-Blowing Engineering Secret").strip()
    if not has_emoji(final_title):
        emoji = pick_emoji(final_title)
        if len(final_title) <= 86:
            final_title = f"{final_title} {emoji}🔥"
        elif len(final_title) <= 95:
            final_title = f"{final_title} {emoji}"
    if "#short" not in final_title.lower() and len(final_title) <= 91:
        final_title = f"{final_title} #Shorts"
    return final_title[:100]


def build_description(base_desc: str, hashtags: list[str], title: str = "") -> str:
    clean_tags = []
    seen = set()
    for tag in list(hashtags or []) + VIRAL_HASHTAGS_POOL:
        t = str(tag).strip()
        if not t:
            continue
        t = re.sub(r"[^A-Za-z0-9_#]", "", t.replace(" ", ""))
        if not t:
            continue
        if not t.startswith("#"):
            t = "#" + t
        low = t.lower()
        if len(low) < 3 or low in seen:
            continue
        seen.add(low)
        clean_tags.append(t)
        if len(clean_tags) >= 28:
            break

    desc = (base_desc or "").strip()
    if desc and not has_emoji(desc):
        emoji = pick_emoji(title or desc)
        desc = f"{emoji} {desc}"

    cta = "💬 What surprised you the most? Drop a comment below!\n👍 Like & 🔔 Subscribe for daily mind-blowing stories!"
    tag_line = " ".join(clean_tags)
    parts = [p for p in [desc, cta, tag_line] if p]
    return "\n\n".join(parts)[:5000]


def build_tags(tags: list[str]) -> list[str]:
    """Build as many relevant YouTube tags as safely fit inside YouTube API's 500-char total limit."""
    out = []
    seen = set()
    total_chars = 0
    max_total = 485

    for raw in list(tags or []) + VIRAL_TAGS_POOL:
        t = str(raw).strip().replace("<", "").replace(">", "").replace("#", "")
        t = re.sub(r"\s+", " ", t)
        low = t.lower()
        if not t or len(t) < 2 or len(t) > 60 or low in seen:
            continue
        # YouTube counts comma separators + quotes for multi-word tags conservatively
        cost = len(t) + (3 if " " in t else 1)
        if total_chars + cost > max_total:
            continue
        seen.add(low)
        out.append(t)
        total_chars += cost
        if len(out) >= 35:
            break

    return out


def upload_video(
    access_token: str,
    video_path: str,
    title: str,
    description: str,
    tags: list[str],
    privacy: str = "public",
    category_id: str = "27",
) -> dict:
    file_size = os.path.getsize(video_path)
    final_title = build_title(title)
    final_tags = build_tags(tags)

    metadata = {
        "snippet": {
            "title": final_title,
            "description": description[:5000],
            "tags": final_tags,
            "categoryId": category_id,
        },
        "status": {
            "privacyStatus": privacy,
            "selfDeclaredMadeForKids": False,
        },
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


def upload_thumbnail(access_token: str, video_id: str, thumbnail_path: str) -> bool:
    if not thumbnail_path or not os.path.exists(thumbnail_path):
        return False
    ext = os.path.splitext(thumbnail_path)[1].lower()
    content_type = "image/png" if ext == ".png" else "image/jpeg"
    with open(thumbnail_path, "rb") as tf:
        thumb_bytes = tf.read()
    req = urllib.request.Request(
        f"https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId={urllib.parse.quote(video_id)}",
        data=thumb_bytes,
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": content_type,
            "Content-Length": str(len(thumb_bytes)),
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60):
        return True


def main():
    metadata_path = sys.argv[1] if len(sys.argv) > 1 else "video/exports/latest_metadata.json"

    # Prefer isolated DEVLOERMATH_YOUTUBE_* credentials so other channels stay untouched
    client_id = (os.environ.get("DEVLOERMATH_YOUTUBE_CLIENT_ID") or os.environ.get("YOUTUBE_CLIENT_ID", "")).strip()
    client_secret = (os.environ.get("DEVLOERMATH_YOUTUBE_CLIENT_SECRET") or os.environ.get("YOUTUBE_CLIENT_SECRET", "")).strip()
    refresh_token = (os.environ.get("DEVLOERMATH_YOUTUBE_REFRESH_TOKEN") or os.environ.get("YOUTUBE_REFRESH_TOKEN", "")).strip()
    privacy = (os.environ.get("DEVLOERMATH_YOUTUBE_PRIVACY") or os.environ.get("YOUTUBE_PRIVACY", "public")).strip() or "public"

    if not (client_id and client_secret and refresh_token):
        print("ℹ️ [YouTube Upload] Skipped: DEVLOERMATH_YOUTUBE_* / YOUTUBE_* OAuth credentials not configured.")
        return

    if not os.path.exists(metadata_path):
        print(f"❌ [YouTube Upload] Metadata file not found: {metadata_path}")
        sys.exit(1)

    with open(metadata_path, "r", encoding="utf-8") as f:
        meta = json.load(f)

    video_path = meta.get("mp4Path", "")
    if not video_path or not os.path.exists(video_path):
        print(f"❌ [YouTube Upload] Video file not found: {video_path}")
        sys.exit(1)

    raw_title = meta.get("title", "Animated Short")
    final_title = build_title(raw_title)
    description = build_description(meta.get("description", ""), meta.get("hashtags", []), raw_title)
    final_tags = build_tags(meta.get("tags", []))
    category_id = str(meta.get("categoryId", "27"))

    print("📤 [YouTube Upload] Refreshing OAuth access token...")
    access_token = get_access_token(client_id, client_secret, refresh_token)

    print(
        f"🚀 [YouTube Upload] Uploading '{final_title}' "
        f"({os.path.getsize(video_path)} bytes, privacy={privacy}, tags={len(final_tags)})..."
    )
    try:
        result = upload_video(
            access_token,
            video_path,
            raw_title,
            description,
            final_tags,
            privacy=privacy,
            category_id=category_id,
        )
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="ignore")
        print(f"❌ [YouTube Upload] HTTP {e.code}: {body}")
        sys.exit(1)

    vid_id = result.get("id", "unknown")
    print(f"✅ [YouTube Upload] Published successfully! https://youtube.com/shorts/{vid_id}")

    thumb_path = meta.get("thumbnailPath", "")
    if thumb_path and vid_id != "unknown":
        try:
            if upload_thumbnail(access_token, vid_id, thumb_path):
                print(f"🖼️ [YouTube Upload] Thumbnail uploaded: {thumb_path}")
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", errors="ignore")
            print(f"⚠️ [YouTube Upload] Thumbnail skipped (HTTP {e.code}): {body}")


if __name__ == "__main__":
    main()
