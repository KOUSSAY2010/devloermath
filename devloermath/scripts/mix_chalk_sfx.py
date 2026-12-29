"""Synthesizes subtle organic chalk-on-blackboard SFX matched to exact video duration,
muxes it onto a silent Manim MP4 using FFmpeg, extracts a thumbnail frame, and cleans up temps.
"""

from __future__ import annotations

import json
import math
import random
import shutil
import struct
import subprocess
import sys
import wave
from pathlib import Path


def _require_tool(name: str, install_hint: str) -> str:
    bin_path = shutil.which(name)
    if not bin_path:
        raise RuntimeError(f"Required tool '{name}' not found on PATH. {install_hint}")
    return bin_path


def _parse_positive_float(raw: str) -> float | None:
    text = (raw or "").strip()
    if not text or text.upper() == "N/A":
        return None
    try:
        val = float(text)
    except ValueError:
        return None
    if math.isfinite(val) and val > 0:
        return val
    return None


def probe_duration_sec(video_path: Path, fallback_duration: float | None = None) -> float:
    ffprobe = _require_tool("ffprobe", "Install FFmpeg (includes ffprobe) and retry.")

    # 1. Container format duration
    proc_fmt = subprocess.run(
        [
            ffprobe,
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(video_path),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc_fmt.returncode == 0:
        dur = _parse_positive_float(proc_fmt.stdout)
        if dur is not None:
            return dur

    # 2. Fallback: first video stream duration
    proc_stream = subprocess.run(
        [
            ffprobe,
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(video_path),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc_stream.returncode == 0:
        dur = _parse_positive_float(proc_stream.stdout)
        if dur is not None:
            return dur

    # 3. Last-resort safe fallback duration if caller provided one
    if fallback_duration is not None and math.isfinite(fallback_duration) and fallback_duration > 0:
        return float(fallback_duration)

    raise RuntimeError(f"Could not determine a valid positive duration for video: {video_path}")


def synthesize_chalk_wav(
    wav_path: Path,
    duration_sec: float,
    sample_rate: int = 44100,
    volume: float = 0.14,
    seed: int = 42,
    stroke_windows: list[tuple[float, float, float]] | None = None,
) -> Path:
    """Generates a gentle, realistic chalk-writing texture matching duration_sec.

    If `stroke_windows` is provided as [(start_sec, end_sec, intensity), ...],
    chalk friction only plays during those exact drawing intervals (and stays
    silent during pauses/holds).
    """
    safe_duration = max(0.5, float(duration_sec))
    rng = random.Random(seed)
    n_samples = max(1, int(round(safe_duration * sample_rate)))

    if stroke_windows is not None:
        strokes: list[tuple[float, float, float]] = [
            (max(0.0, float(s)), min(safe_duration, float(e)), max(0.05, min(1.5, float(w))))
            for s, e, w in sorted(stroke_windows, key=lambda x: x[0])
            if float(e) > float(s)
        ]
    else:
        # Default fallback windows if no explicit timeline is supplied
        strokes = []
        t_cursor = min(0.35, safe_duration * 0.1)
        while t_cursor < safe_duration - 0.35:
            stroke_len = rng.uniform(0.55, 2.2)
            end = min(safe_duration - 0.2, t_cursor + stroke_len)
            if end > t_cursor:
                strokes.append((t_cursor, end, 1.0))
            t_cursor = end + rng.uniform(0.25, 0.85)

    lp1 = 0.0
    lp2 = 0.0
    hp_prev_in = 0.0
    hp_prev_out = 0.0
    stroke_idx = 0

    fade_in = min(int(0.10 * sample_rate), n_samples // 4)
    fade_out = min(int(0.25 * sample_rate), n_samples // 3)
    amp = max(0.01, min(0.5, float(volume)))

    wav_path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(wav_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)

        chunk = bytearray()
        for i in range(n_samples):
            t = i / sample_rate

            while stroke_idx < len(strokes) and t > strokes[stroke_idx][1]:
                stroke_idx += 1

            env = 0.0
            if stroke_idx < len(strokes):
                s_start, s_end, weight = strokes[stroke_idx]
                if s_start <= t <= s_end:
                    attack = min(1.0, (t - s_start) / 0.06)
                    release = min(1.0, (s_end - t) / 0.10)
                    # Gentle organic pressure modulation along the stroke
                    grain = 0.65 + 0.35 * math.sin(2.0 * math.pi * 11.0 * t + math.sin(t * 5.0))
                    env = attack * release * grain * weight

            # Warm chalkboard friction (band-limited noise, softer highs)
            noise = rng.uniform(-1.0, 1.0)
            lp1 = lp1 * 0.80 + noise * 0.20
            lp2 = lp2 * 0.74 + lp1 * 0.26
            hp = 0.92 * (hp_prev_out + lp2 - hp_prev_in)
            hp_prev_in = lp2
            hp_prev_out = hp

            master = 1.0
            if fade_in > 0 and i < fade_in:
                master = i / max(1, fade_in)
            elif fade_out > 0 and i > n_samples - fade_out:
                master = max(0.0, (n_samples - i) / max(1, fade_out))

            sample = max(-0.98, min(0.98, hp * env * amp * master))
            chunk.extend(struct.pack("<h", int(sample * 32767)))

            if len(chunk) >= 8192:
                wf.writeframes(chunk)
                chunk.clear()

        if chunk:
            wf.writeframes(chunk)

    return wav_path


def mux_audio_and_extract_thumbnail(
    input_mp4: Path,
    output_mp4: Path,
    thumbnail_path: Path,
    volume: float = 0.14,
    capture_ratio: float = 0.65,
    sample_rate: int = 44100,
    fallback_duration: float = 28.0,
    keep_temp: bool = False,
) -> dict:
    ffmpeg = _require_tool("ffmpeg", "Install FFmpeg and retry.")
    if not input_mp4.exists():
        raise FileNotFoundError(f"Input video not found: {input_mp4}")

    duration_sec = probe_duration_sec(input_mp4, fallback_duration=fallback_duration)
    chalk_wav = output_mp4.with_suffix(".chalk.wav")
    output_mp4.parent.mkdir(parents=True, exist_ok=True)
    thumbnail_path.parent.mkdir(parents=True, exist_ok=True)

    try:
        synthesize_chalk_wav(
            chalk_wav,
            duration_sec=duration_sec,
            sample_rate=sample_rate,
            volume=volume,
        )

        subprocess.run(
            [
                ffmpeg,
                "-y",
                "-i",
                str(input_mp4),
                "-i",
                str(chalk_wav),
                "-map",
                "0:v:0",
                "-map",
                "1:a:0",
                "-c:v",
                "copy",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-shortest",
                "-movflags",
                "+faststart",
                str(output_mp4),
            ],
            check=True,
            capture_output=True,
            text=True,
        )

        thumb_time = max(0.25, min(max(0.25, duration_sec - 0.25), duration_sec * capture_ratio))
        subprocess.run(
            [
                ffmpeg,
                "-y",
                "-ss",
                f"{thumb_time:.3f}",
                "-i",
                str(output_mp4),
                "-frames:v",
                "1",
                "-q:v",
                "2",
                str(thumbnail_path),
            ],
            check=True,
            capture_output=True,
            text=True,
        )
    except Exception:
        # Remove incomplete artifacts on failure
        if output_mp4.exists() and output_mp4.stat().st_size == 0:
            output_mp4.unlink(missing_ok=True)
        raise
    finally:
        if not keep_temp and chalk_wav.exists():
            chalk_wav.unlink(missing_ok=True)

    return {
        "ok": True,
        "durationSec": round(duration_sec, 3),
        "tempCleaned": not keep_temp,
        "outputMp4": str(output_mp4),
        "thumbnailPath": str(thumbnail_path),
        "thumbnailTimeSec": round(thumb_time, 3),
    }


def main() -> int:
    if len(sys.argv) < 4:
        print(
            json.dumps(
                {
                    "ok": False,
                    "error": "Usage: mix_chalk_sfx.py <input.mp4> <output.mp4> <thumbnail.jpg> [volume] [capture_ratio] [--keep-temp]",
                }
            )
        )
        return 2

    args = [a for a in sys.argv[1:] if a != "--keep-temp"]
    keep_temp = "--keep-temp" in sys.argv[1:]

    input_mp4 = Path(args[0])
    output_mp4 = Path(args[1])
    thumbnail_path = Path(args[2])
    volume = float(args[3]) if len(args) > 3 else 0.14
    capture_ratio = float(args[4]) if len(args) > 4 else 0.65

    result = mux_audio_and_extract_thumbnail(
        input_mp4=input_mp4,
        output_mp4=output_mp4,
        thumbnail_path=thumbnail_path,
        volume=volume,
        capture_ratio=capture_ratio,
        keep_temp=keep_temp,
    )
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
