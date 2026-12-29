"""One-time helper to obtain DEVLOERMATH_YOUTUBE_REFRESH_TOKEN for @DevloerMath.

Uses the Installed/Desktop OAuth client (`http://localhost:<port>`), opens the
Google consent page in the user's browser, receives the authorization code, and
writes `DEVLOERMATH_YOUTUBE_REFRESH_TOKEN` into `devloermath/.env` without
printing secrets to stdout.
"""

from __future__ import annotations

import http.server
import json
import os
import threading
import urllib.parse
import urllib.request
import webbrowser
from pathlib import Path

ENV_PATH = Path(__file__).resolve().parent.parent / ".env"
SCOPES = "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly"


def load_env_file(path: Path) -> dict[str, str]:
    data: dict[str, str] = {}
    if not path.exists():
        return data
    for line in path.read_text(encoding="utf-8").splitlines():
        s = line.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        data[k.strip()] = v.strip()
    return data


def update_env_refresh_token(path: Path, refresh_token: str) -> None:
    lines = path.read_text(encoding="utf-8").splitlines() if path.exists() else []
    updated = False
    new_lines: list[str] = []
    for line in lines:
        if line.strip().startswith("DEVLOERMATH_YOUTUBE_REFRESH_TOKEN="):
            new_lines.append(f"DEVLOERMATH_YOUTUBE_REFRESH_TOKEN={refresh_token}")
            updated = True
        else:
            new_lines.append(line)
    if not updated:
        new_lines.append(f"DEVLOERMATH_YOUTUBE_REFRESH_TOKEN={refresh_token}")
    path.write_text("\n".join(new_lines) + "\n", encoding="utf-8")


def main() -> int:
    file_env = load_env_file(ENV_PATH)
    client_id = (
        os.environ.get("DEVLOERMATH_YOUTUBE_CLIENT_ID")
        or file_env.get("DEVLOERMATH_YOUTUBE_CLIENT_ID", "")
    ).strip()
    client_secret = (
        os.environ.get("DEVLOERMATH_YOUTUBE_CLIENT_SECRET")
        or file_env.get("DEVLOERMATH_YOUTUBE_CLIENT_SECRET", "")
    ).strip()

    if not client_id or not client_secret:
        print("❌ Missing DEVLOERMATH_YOUTUBE_CLIENT_ID or DEVLOERMATH_YOUTUBE_CLIENT_SECRET in devloermath/.env")
        return 1

    auth_code_holder: dict[str, str] = {}
    done_event = threading.Event()

    class CallbackHandler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            parsed = urllib.parse.urlparse(self.path)
            qs = urllib.parse.parse_qs(parsed.query)
            if "code" in qs:
                auth_code_holder["code"] = qs["code"][0]
                body = (
                    "<html><body style='font-family:sans-serif;text-align:center;padding:40px'>"
                    "<h2>Authorization received for @DevloerMath!</h2>"
                    "<p>You can close this tab and return to your terminal.</p>"
                    "</body></html>"
                )
                self.send_response(200)
            else:
                auth_code_holder["error"] = qs.get("error", ["unknown_error"])[0]
                body = (
                    "<html><body style='font-family:sans-serif;text-align:center;padding:40px'>"
                    f"<h2>Authorization failed: {auth_code_holder['error']}</h2>"
                    "</body></html>"
                )
                self.send_response(400)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(body.encode("utf-8"))
            done_event.set()

        def log_message(self, format, *args):
            return

    server = http.server.HTTPServer(("127.0.0.1", 0), CallbackHandler)
    port = server.server_address[1]
    redirect_uri = f"http://localhost:{port}"

    params = urllib.parse.urlencode(
        {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": SCOPES,
            "access_type": "offline",
            "prompt": "consent",
        }
    )
    auth_url = f"https://accounts.google.com/o/oauth2/v2/auth?{params}"

    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    print(f"🌐 Opening Google OAuth consent screen (callback on {redirect_uri})...")
    print(f"If the browser does not open automatically, visit:\n{auth_url}\n")
    webbrowser.open(auth_url)

    if not done_event.wait(timeout=180):
        server.shutdown()
        print("❌ Timed out waiting for Google OAuth authorization (180s).")
        return 1

    server.shutdown()

    if "error" in auth_code_holder:
        print(f"❌ Google OAuth error: {auth_code_holder['error']}")
        return 1

    token_data = urllib.parse.urlencode(
        {
            "code": auth_code_holder["code"],
            "client_id": client_id,
            "client_secret": client_secret,
            "redirect_uri": redirect_uri,
            "grant_type": "authorization_code",
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        "https://oauth2.googleapis.com/token",
        data=token_data,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        payload = json.loads(resp.read().decode("utf-8"))

    refresh_token = payload.get("refresh_token", "").strip()
    if not refresh_token:
        print("❌ No refresh_token returned. Revoke app access in Google Account permissions and retry.")
        return 1

    update_env_refresh_token(ENV_PATH, refresh_token)
    print(f"✅ Refresh token saved securely to {ENV_PATH} (never printed to console).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
