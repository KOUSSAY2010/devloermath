"""Sends final GitHub Actions status (YouTube URL on success or exact error on failure)
to @devloermathbot admin (ADMIN_ID = 6382268791).
"""

from __future__ import annotations

import json
import os
import urllib.request
from pathlib import Path


def main() -> int:
    token = os.environ.get("DEVLOERMATH_BOT_TOKEN", "").strip()
    admin_id = os.environ.get("DEVLOERMATH_ADMIN_ID", "6382268791").strip() or "6382268791"
    job_status = os.environ.get("JOB_STATUS", "unknown").strip().lower()
    run_url = os.environ.get("GITHUB_RUN_URL", "").strip()
    mode_label = os.environ.get("VIDEO_MODE_LABEL", "Video").strip()
    result_file = Path(os.environ.get("PUBLISH_RESULT_FILE", "devloermath/output/publish_result.json"))

    if not token:
        print("ℹ️ [Telegram Notify] Skipped: DEVLOERMATH_BOT_TOKEN not configured in GitHub Secrets.")
        return 0

    pub = {}
    if result_file.exists():
        try:
            pub = json.loads(result_file.read_text(encoding="utf-8"))
        except Exception:
            pub = {}

    if job_status == "success" and pub.get("ok"):
        priv = pub.get("privacyMode", "public")
        priv_ar = {"public": "علني 🌍", "scheduled": f"مجدول 🕒 ({pub.get('publishAt')})", "private": "خاص 🔒"}.get(priv, priv)
        dur = pub.get("durationSec")
        dur_str = f"{round(float(dur))} ثانية" if dur else "—"
        lines = [
            f"✅ تم نشر فيديو {mode_label} بنجاح!",
            f"📌 العنوان: {pub.get('title', '—')}",
            f"⏱️ المدة: {dur_str}",
            f"🔐 الخصوصية: {priv_ar}",
            f"🔗 الرابط: {pub.get('url')}",
        ]
    else:
        err = pub.get("error") or f"فشل التشغيل في GitHub Actions (الحالة: {job_status})."
        lines = [
            f"❌ فشل نشر فيديو {mode_label}",
            f"⚠️ السبب: {err}",
            f"📋 السجلات: {run_url}" if run_url else "",
        ]

    text = "\n".join(line for line in lines if line)
    payload = json.dumps(
        {
            "chat_id": admin_id,
            "text": text,
            "disable_web_page_preview": False,
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        f"https://api.telegram.org/bot{token}/sendMessage",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=20):
            print("✅ [Telegram Notify] Sent status update to admin.")
    except Exception as exc:
        print(f"⚠️ [Telegram Notify] Failed to send notification: {exc}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
