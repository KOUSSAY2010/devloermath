"""Fast zero-download local 40s multi-beat preview renderer for Devloer Math (@DevloerMath).

Features:
- Smooth male voiceover via edge-tts (en-US-GuyNeural) mixed with animation-synced chalk SFX
- 2x supersampled rendering (1440x2560 -> 720x1280 Lanczos) for crisp, anti-aliased lines
- End-of-video chalkboard CTA drawing: LIKE, COMMENT, SUBSCRIBE + clear parametric Heart ❤️
"""

from __future__ import annotations

import asyncio
import math
import shutil
import struct
import subprocess
import sys
import wave
from pathlib import Path

import edge_tts
import numpy as np
from PIL import Image, ImageDraw, ImageFont

SCRIPT_DIR = Path(__file__).resolve().parent
DEVLOERMATH_ROOT = SCRIPT_DIR.parent
OUTPUT_DIR = DEVLOERMATH_ROOT / "output"
sys.path.insert(0, str(SCRIPT_DIR))

from mix_chalk_sfx import DEFAULT_FALLBACK_NARRATION, build_mixed_audio_track  # noqa: E402

CANDIDATE_FFMPEG = [
    shutil.which("ffmpeg"),
    r"C:\Users\user\AppData\Local\CapCut\Apps\7.7.0.3143\ffmpeg.exe",
    r"C:\Users\user\AppData\Local\CentBrowser\User Data\MiscTools\ffmpeg.exe",
    r"C:\Program Files\BlueStacks_nxt\ffmpeg.exe",
]

NARRATION_SCRIPT = (
    "Look at what happens when a pure sine wave meets exponential decay. "
    "First, we set up the chalkboard axes and draw two dashed exponential boundaries. "
    "Notice the faint gray harmonic wave oscillating forever at constant height. "
    "Now watch our damped wave: as x moves away from zero, the exponential envelope squeezes every peak smaller and smaller. "
    "Tracing the tangent line shows the instantaneous slope, hitting zero right at the local peak before fading gently toward rest. "
    "If you enjoyed this visual math breakdown, hit like, leave a comment, and subscribe to Devloer Math!"
)


def find_ffmpeg() -> str:
    for cand in CANDIDATE_FFMPEG:
        if cand and Path(cand).exists():
            return str(cand)
    raise RuntimeError("No working ffmpeg.exe found on this machine.")


def pick_video_encoder(ffmpeg_bin: str) -> str:
    proc = subprocess.run(
        [ffmpeg_bin, "-hide_banner", "-encoders"],
        capture_output=True,
        text=True,
        check=False,
    )
    out = proc.stdout or ""
    for enc in ("libx264", "mpeg4", "h264_mf"):
        if enc in out:
            return enc
    return "mpeg4"


def load_font(size: int, bold: bool = False):
    candidates = [
        r"C:\Windows\Fonts\segoeui.ttf" if not bold else r"C:\Windows\Fonts\segoeuib.ttf",
        r"C:\Windows\Fonts\arial.ttf" if not bold else r"C:\Windows\Fonts\arialbd.ttf",
        r"C:\Windows\Fonts\consola.ttf",
    ]
    for p in candidates:
        if Path(p).exists():
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()


def math_f(x: float) -> float:
    return 2.15 * math.exp(-0.22 * abs(x)) * math.sin(2.4 * x)


def math_df(x: float) -> float:
    h = 1e-4
    return (math_f(x + h) - math_f(x - h)) / (2.0 * h)


def smoothstep(t: float) -> float:
    u = max(0.0, min(1.0, t))
    return u * u * (3.0 - 2.0 * u)


def build_synced_chalk_windows() -> list[tuple[float, float, float]]:
    """Exact drawing intervals matching the animation timeline."""
    windows: list[tuple[float, float, float]] = [
        (0.40, 1.35, 0.70),
        (1.80, 2.85, 0.70),
        (3.20, 4.95, 0.80),
    ]
    t = 5.0
    while t < 7.85:
        windows.append((t, min(8.0, t + 0.18), 0.60))
        t += 0.28

    windows.extend([
        (8.50, 11.40, 0.65),
        (11.20, 17.00, 0.90),
        (18.50, 25.10, 0.50),
        (25.10, 25.85, 0.75),
        (26.50, 31.90, 0.50),
        (32.00, 34.80, 0.65),
    ])
    return windows


async def _tts_to_mp3(text: str, mp3_path: Path) -> None:
    comm = edge_tts.Communicate(text, "en-US-GuyNeural", rate="-5%")
    await comm.save(str(mp3_path))


def build_mixed_audio_wav(
    ffmpeg_bin: str,
    mixed_wav: Path,
    duration_sec: float,
    sample_rate: int = 44100,
) -> None:
    """Generates smooth male voiceover and mixes it with synced subtle chalk SFX."""
    vo_mp3 = mixed_wav.with_suffix(".vo.mp3")
    vo_wav = mixed_wav.with_suffix(".vo.wav")
    chalk_wav = mixed_wav.with_suffix(".chalk.wav")

    try:
        asyncio.run(_tts_to_mp3(NARRATION_SCRIPT, vo_mp3))
        subprocess.run(
            [ffmpeg_bin, "-y", "-i", str(vo_mp3), "-ac", "1", "-ar", str(sample_rate), str(vo_wav)],
            check=True,
            capture_output=True,
        )
        synthesize_chalk_wav(
            chalk_wav,
            duration_sec=duration_sec,
            sample_rate=sample_rate,
            volume=0.075,  # Subtle under warm voiceover
            seed=42,
            stroke_windows=build_synced_chalk_windows(),
        )

        with wave.open(str(vo_wav), "rb") as wf_v:
            vo_raw = wf_v.readframes(wf_v.getnframes())
        with wave.open(str(chalk_wav), "rb") as wf_c:
            ch_raw = wf_c.readframes(wf_c.getnframes())
            params = wf_c.getparams()

        vo_samples = struct.unpack(f"<{len(vo_raw) // 2}h", vo_raw)
        ch_samples = struct.unpack(f"<{len(ch_raw) // 2}h", ch_raw)
        n = len(ch_samples)
        vo_offset = int(0.45 * sample_rate)  # Start voiceover gently at 0.45s

        out = [0] * n
        for i in range(n):
            v = 0.0
            vi = i - vo_offset
            if 0 <= vi < len(vo_samples):
                v = vo_samples[vi] / 32768.0
            c = ch_samples[i] / 32768.0

            val = v * 0.90 + c
            if val > 0.95:
                val = 0.95 + 0.05 * math.tanh((val - 0.95) * 4.0)
            elif val < -0.95:
                val = -0.95 + 0.05 * math.tanh((val + 0.95) * 4.0)
            out[i] = max(-32767, min(32767, int(val * 32767.0)))

        with wave.open(str(mixed_wav), "wb") as wf_out:
            wf_out.setparams(params)
            wf_out.writeframes(struct.pack(f"<{n}h", *out))
    finally:
        vo_mp3.unlink(missing_ok=True)
        vo_wav.unlink(missing_ok=True)
        chalk_wav.unlink(missing_ok=True)


def draw_heart(draw: ImageDraw.ImageDraw, cx: float, cy: float, scale: float, fill, outline, width: int) -> None:
    """Draws a crisp, clear parametric heart."""
    pts = []
    steps = 80
    for i in range(steps):
        t = (2.0 * math.pi * i) / steps
        hx = 16.0 * (math.sin(t) ** 3)
        hy = -(13.0 * math.cos(t) - 5.0 * math.cos(2 * t) - 2.0 * math.cos(3 * t) - math.cos(4 * t))
        pts.append((cx + hx * scale, cy + hy * scale))
    draw.polygon(pts, fill=fill, outline=outline, width=width)


def draw_cta_outro(
    draw: ImageDraw.ImageDraw,
    width: int,
    height: int,
    ss: int,
    t: float,
    font_cta,
    font_label,
    font_footer,
) -> None:
    """Draws LIKE, COMMENT, SUBSCRIBE buttons + a clear pulsing Heart at the end."""
    # Summary note (32.0s+)
    draw.text(
        (width // 2, height - 305 * ss),
        "Amplitude decays exponentially as |x| grows",
        fill=(244, 241, 222),
        font=font_label,
        anchor="mm",
    )

    if t < 33.0:
        return

    # Row 1: LIKE & COMMENT pills
    row1_y = height - 225 * ss
    pill_h = 54 * ss
    like_w = 180 * ss
    comm_w = 225 * ss
    gap = 26 * ss
    total_row1 = like_w + gap + comm_w
    left_x = (width - total_row1) // 2

    # LIKE pill + thumbs-up icon
    lx0, ly0 = left_x, row1_y - pill_h // 2
    draw.rounded_rectangle(
        [lx0, ly0, lx0 + like_w, ly0 + pill_h],
        radius=27 * ss,
        fill=(26, 48, 50),
        outline=(78, 205, 196),
        width=3 * ss,
    )
    # Simple geometric thumbs-up
    tx, ty = lx0 + 38 * ss, row1_y
    draw.rounded_rectangle([tx - 10 * ss, ty - 4 * ss, tx + 10 * ss, ty + 11 * ss], radius=3 * ss, fill=(78, 205, 196))
    draw.polygon([(tx - 3 * ss, ty - 4 * ss), (tx + 2 * ss, ty - 16 * ss), (tx + 7 * ss, ty - 14 * ss), (tx + 6 * ss, ty - 4 * ss)], fill=(78, 205, 196))
    draw.text((lx0 + 110 * ss, row1_y), "LIKE", fill=(244, 241, 222), font=font_cta, anchor="mm")

    # COMMENT pill + speech bubble icon
    cx0 = lx0 + like_w + gap
    draw.rounded_rectangle(
        [cx0, ly0, cx0 + comm_w, ly0 + pill_h],
        radius=27 * ss,
        fill=(34, 42, 36),
        outline=(163, 177, 138),
        width=3 * ss,
    )
    bx, by = cx0 + 38 * ss, row1_y - 2 * ss
    draw.rounded_rectangle([bx - 12 * ss, by - 9 * ss, bx + 12 * ss, by + 8 * ss], radius=5 * ss, fill=(163, 177, 138))
    draw.polygon([(bx - 6 * ss, by + 8 * ss), (bx - 10 * ss, by + 15 * ss), (bx + 1 * ss, by + 8 * ss)], fill=(163, 177, 138))
    draw.text((cx0 + 132 * ss, row1_y), "COMMENT", fill=(244, 241, 222), font=font_cta, anchor="mm")

    # Row 2: SUBSCRIBE pill + clear red Heart
    row2_y = height - 142 * ss
    sub_w = 270 * ss
    sub_h = 60 * ss
    sx0 = (width - (sub_w + 76 * ss)) // 2
    sy0 = row2_y - sub_h // 2

    draw.rounded_rectangle(
        [sx0, sy0, sx0 + sub_w, sy0 + sub_h],
        radius=30 * ss,
        fill=(185, 36, 48),
        outline=(255, 110, 125),
        width=3 * ss,
    )
    draw.text((sx0 + sub_w // 2, row2_y), "SUBSCRIBE", fill=(255, 250, 245), font=font_cta, anchor="mm")

    # Clear pulsing Heart beside SUBSCRIBE
    pulse = 1.0 + 0.12 * abs(math.sin((t - 33.0) * 3.2))
    heart_cx = sx0 + sub_w + 46 * ss
    draw_heart(
        draw,
        cx=heart_cx,
        cy=row2_y,
        scale=1.55 * ss * pulse,
        fill=(255, 65, 95),
        outline=(255, 210, 218),
        width=2 * ss,
    )

    draw.text((width // 2, height - 62 * ss), "@DevloerMath", fill=(141, 153, 174), font=font_footer, anchor="mm")


def main() -> int:
    ffmpeg = find_ffmpeg()
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    out_w, out_h = 720, 1280
    ss = 2
    width, height = out_w * ss, out_h * ss
    fps = 30
    duration_sec = 40.0
    total_frames = int(fps * duration_sec)

    out_mp4 = OUTPUT_DIR / "damped_wave_40s_test.mp4"
    thumb_jpg = OUTPUT_DIR / "thumbnail.jpg"
    mixed_wav = OUTPUT_DIR / "_local_test_40s_mix.wav"

    print("🎙️ Generating smooth male voiceover (en-US-GuyNeural) + light science ambient music...")
    build_mixed_audio_track(
        ffmpeg_bin=ffmpeg,
        out_wav=mixed_wav,
        duration_sec=duration_sec,
        narration_text=DEFAULT_FALLBACK_NARRATION,
        music_volume=0.12,
    )

    bg_color = (20, 22, 24)
    grid_color = (46, 52, 59)
    axis_color = (224, 228, 226)
    curve_color = (78, 205, 196)
    env_color = (163, 177, 138)
    harm_color = (244, 241, 222)
    gold_color = (233, 196, 106)

    font_title = load_font(42 * ss, bold=True)
    font_formula = load_font(34 * ss, bold=False)
    font_label = load_font(23 * ss, bold=False)
    font_readout = load_font(30 * ss, bold=True)
    font_cta = load_font(24 * ss, bold=True)
    font_footer = load_font(24 * ss, bold=False)

    grid_base = Image.new("RGB", (width, height), bg_color)
    gdraw = ImageDraw.Draw(grid_base)
    grid_step = 60 * ss
    for gx in range(0, width, grid_step):
        gdraw.line([(gx, 0), (gx, height)], fill=grid_color, width=1 * ss)
    for gy in range(0, height, grid_step):
        gdraw.line([(0, gy), (width, gy)], fill=grid_color, width=1 * ss)

    cx, cy = width // 2, int(height * 0.46)
    x_span = width - 104 * ss
    y_scale = 128.0 * ss

    def to_px(x: float, y: float) -> tuple[float, float]:
        return (cx + (x / 3.9) * (x_span / 2.0), cy - y * y_scale)

    n_pts = 1400
    xs = np.linspace(-3.9, 3.9, n_pts)
    env_up = [to_px(float(x), 2.15 * math.exp(-0.22 * abs(float(x)))) for x in xs]
    env_lo = [to_px(float(x), -2.15 * math.exp(-0.22 * abs(float(x)))) for x in xs]
    harm = [to_px(float(x), 1.25 * math.sin(2.4 * float(x) - 0.5)) for x in xs]
    wave = [to_px(float(x), math_f(float(x))) for x in xs]

    peak_x = 0.62
    peak_y = math_f(peak_x)
    peak_px = to_px(peak_x, peak_y)

    vcodec = pick_video_encoder(ffmpeg)
    print(f"Using video encoder: {vcodec} | 2x supersampled ({width}x{height} -> {out_w}x{out_h})")

    cmd = [
        ffmpeg,
        "-y",
        "-f",
        "rawvideo",
        "-vcodec",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        f"{out_w}x{out_h}",
        "-r",
        str(fps),
        "-i",
        "-",
        "-i",
        str(mixed_wav),
        "-c:v",
        vcodec,
        "-pix_fmt",
        "yuv420p",
    ]
    if vcodec == "libx264":
        cmd.extend(["-preset", "fast", "-crf", "18"])
    elif vcodec == "h264_mf":
        cmd.extend(["-b:v", "4500k"])
    else:
        cmd.extend(["-q:v", "2"])
    cmd.extend([
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-shortest",
        "-movflags",
        "+faststart",
        str(out_mp4),
    ])

    print(f"🎬 Rendering {total_frames} frames ({duration_sec:.1f}s, {out_w}x{out_h} @ {fps}fps)...")
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdin is not None

    thumb_frame_idx = int(total_frames * 0.68)

    try:
        for f in range(total_frames):
            t = f / fps
            frame = grid_base.copy()
            draw = ImageDraw.Draw(frame)

            # Beat 1 (0 - 8.5s)
            if t >= 0.4:
                draw.text((width // 2, 105 * ss), "Damped Wave & Envelope", fill=harm_color, font=font_title, anchor="mm")
            if t >= 1.8:
                draw.text((width // 2, 168 * ss), "y = e^(-0.22|x|) * sin(2.4x)", fill=curve_color, font=font_formula, anchor="mm")

            if t >= 3.2:
                p_ax = smoothstep((t - 3.2) / 1.8)
                half_x = int((width // 2 - 52 * ss) * p_ax)
                half_y = int(325 * ss * p_ax)
                draw.line([(cx - half_x, cy), (cx + half_x, cy)], fill=axis_color, width=2 * ss)
                draw.line([(cx, cy - half_y), (cx, cy + half_y)], fill=axis_color, width=2 * ss)

            if t >= 5.0:
                p_env = smoothstep((t - 5.0) / 3.0)
                cnt_env = max(2, int(p_env * n_pts))
                dash_on, dash_step = 18, 32
                for i in range(0, cnt_env - 2, dash_step):
                    j = min(i + dash_on, cnt_env - 1)
                    if j > i:
                        draw.line(env_up[i:j + 1], fill=env_color, width=2 * ss, joint="curve")
                        draw.line(env_lo[i:j + 1], fill=env_color, width=2 * ss, joint="curve")
                if t >= 7.2:
                    ex, ey = to_px(2.4, 1.48)
                    draw.text((ex, ey - 26 * ss), "± e^(-0.22|x|)", fill=env_color, font=font_label, anchor="mm")

            # Beat 2 (8.5 - 18.5s)
            if t >= 8.5:
                p_harm = smoothstep((t - 8.5) / 2.9)
                cnt_harm = max(2, int(p_harm * n_pts))
                draw.line(harm[:cnt_harm], fill=(115, 122, 128), width=2 * ss, joint="curve")

            if t >= 11.2:
                p_wave = smoothstep((t - 11.2) / 5.8)
                cnt_wave = max(2, int(p_wave * n_pts))
                draw.line(wave[:cnt_wave], fill=curve_color, width=4 * ss, joint="curve")

            # Beat 3 (18.5 - 32.0s)
            if 18.5 <= t <= 32.0:
                if t < 25.1:
                    x0 = -3.6 + (peak_x - (-3.6)) * smoothstep((t - 18.5) / 6.6)
                else:
                    x0 = peak_x + (3.6 - peak_x) * smoothstep((t - 26.5) / 5.4)

                y0 = math_f(x0)
                slope = math_df(x0)
                hx, hy = to_px(x0, y0)
                dx = 0.72
                t1 = to_px(x0 - dx, y0 - slope * dx)
                t2 = to_px(x0 + dx, y0 + slope * dx)

                draw.line([(hx, cy), (hx, hy)], fill=env_color, width=2 * ss)
                draw.line([t1, t2], fill=gold_color, width=3 * ss)
                r = 8 * ss
                draw.ellipse([hx - r, hy - r, hx + r, hy + r], fill=harm_color)
                draw.text(
                    (width // 2, cy + 355 * ss),
                    f"dy/dx = {slope:+.2f}",
                    fill=gold_color,
                    font=font_readout,
                    anchor="mm",
                )

            if t >= 25.1:
                pr = 10 * ss
                draw.ellipse([peak_px[0] - pr, peak_px[1] - pr, peak_px[0] + pr, peak_px[1] + pr], fill=gold_color)
                draw.text(
                    (peak_px[0], peak_px[1] - 40 * ss),
                    "Local Peak (dy/dx ≈ 0)",
                    fill=gold_color,
                    font=font_label,
                    anchor="mm",
                )

            # Beat 4 (32.0 - 40.0s): Summary + LIKE / COMMENT / SUBSCRIBE + Clear Heart
            if t >= 32.0:
                draw_cta_outro(draw, width, height, ss, t, font_cta, font_label, font_footer)

            out_frame = frame.resize((out_w, out_h), Image.Resampling.LANCZOS)

            if f == thumb_frame_idx:
                out_frame.save(thumb_jpg, quality=95)

            try:
                proc.stdin.write(out_frame.tobytes())
            except BrokenPipeError:
                break
    finally:
        try:
            proc.stdin.close()
        except OSError:
            pass
        stderr_out = proc.stderr.read().decode("utf-8", errors="ignore") if proc.stderr else ""
        rc = proc.wait()
        mixed_wav.unlink(missing_ok=True)

    if rc != 0:
        raise RuntimeError(f"FFmpeg failed (code {rc}): {stderr_out[-400:]}")

    print(f"✅ Voiced 40s test video saved: {out_mp4} ({out_mp4.stat().st_size} bytes)")
    print(f"🖼️ Thumbnail saved: {thumb_jpg} ({thumb_jpg.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
