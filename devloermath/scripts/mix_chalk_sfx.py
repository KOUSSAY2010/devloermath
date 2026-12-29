"""Audio mixer & thumbnail extractor for Devloer Math (@DevloerMath).

- Generates smooth male voiceover via edge-tts (`en-US-GuyNeural`) when narration text is provided.
- Synthesizes a soft, warm science/math-inspired ambient pad (no harsh chalk/static bursts).
- Mixes voiceover + ambient music matched to exact video duration, muxes onto MP4, and extracts thumbnail.
"""

from __future__ import annotations

import asyncio
import json
import math
import shutil
import struct
import subprocess
import sys
import wave
from pathlib import Path

DEFAULT_FALLBACK_NARRATION = (
    "Look at what happens when a pure sine wave meets exponential decay. "
    "First, we set up the chalkboard axes and draw two dashed exponential boundaries. "
    "Notice the faint gray harmonic wave oscillating forever at constant height. "
    "Now watch our damped wave: as x moves away from zero, the exponential envelope squeezes every peak smaller and smaller. "
    "Tracing the tangent line shows the instantaneous slope, hitting zero right at the local peak before fading gently toward rest. "
    "If you enjoyed this visual math breakdown, hit like, leave a comment, and subscribe to Devloer Math!"
)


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

    if fallback_duration is not None and math.isfinite(fallback_duration) and fallback_duration > 0:
        return float(fallback_duration)

    raise RuntimeError(f"Could not determine a valid positive duration for video: {video_path}")


def synthesize_science_ambient_wav(
    wav_path: Path,
    duration_sec: float,
    sample_rate: int = 44100,
    volume: float = 0.14,
) -> Path:
    """Synthesizes a calm, warm science/math ambient pad (pure harmonics, zero harsh noise)."""
    safe_duration = max(0.5, float(duration_sec))
    n_samples = max(1, int(round(safe_duration * sample_rate)))

    fade_in = min(int(0.60 * sample_rate), n_samples // 4)
    fade_out = min(int(1.20 * sample_rate), n_samples // 3)
    amp = max(0.02, min(0.45, float(volume)))

    # Two warm suspended chords alternating smoothly every 10 seconds (D-sus2 <-> A-sus2 feel)
    two_pi = 2.0 * math.pi
    wav_path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(wav_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)

        chunk = bytearray()
        for i in range(n_samples):
            t = i / sample_rate

            # Smooth crossfade between chord A and chord B over a 20s cycle
            blend = 0.5 - 0.5 * math.cos(two_pi * 0.05 * t)

            # Chord A: D3 (146.83), A3 (220.0), E4 (329.63), A4 (440.0)
            chord_a = (
                0.38 * math.sin(two_pi * 146.83 * t)
                + 0.28 * math.sin(two_pi * 220.00 * t + 0.4)
                + 0.18 * math.sin(two_pi * 329.63 * t + 0.9)
                + 0.08 * math.sin(two_pi * 440.00 * t + 1.3)
            )
            # Chord B: C3 (130.81), G3 (196.0), D4 (293.66), G4 (392.0)
            chord_b = (
                0.38 * math.sin(two_pi * 130.81 * t)
                + 0.28 * math.sin(two_pi * 196.00 * t + 0.3)
                + 0.18 * math.sin(two_pi * 293.66 * t + 0.8)
                + 0.08 * math.sin(two_pi * 392.00 * t + 1.1)
            )

            pad = (1.0 - blend) * chord_a + blend * chord_b
            # Gentle breathing LFO + subtle warm sub-bass
            lfo = 0.78 + 0.22 * math.sin(two_pi * 0.12 * t)
            sub = 0.18 * math.sin(two_pi * 73.42 * t)

            master = 1.0
            if fade_in > 0 and i < fade_in:
                master = i / max(1, fade_in)
            elif fade_out > 0 and i > n_samples - fade_out:
                master = max(0.0, (n_samples - i) / max(1, fade_out))

            sample = max(-0.98, min(0.98, (pad * lfo + sub) * amp * master))
            chunk.extend(struct.pack("<h", int(sample * 32767)))

            if len(chunk) >= 8192:
                wf.writeframes(chunk)
                chunk.clear()

        if chunk:
            wf.writeframes(chunk)

    return wav_path


# Backwards-compatible alias for preflight/tests
def synthesize_chalk_wav(
    wav_path: Path,
    duration_sec: float,
    sample_rate: int = 44100,
    volume: float = 0.14,
    seed: int = 42,
    stroke_windows=None,
) -> Path:
    return synthesize_science_ambient_wav(
        wav_path=wav_path,
        duration_sec=duration_sec,
        sample_rate=sample_rate,
        volume=volume,
    )


async def _tts_to_mp3(text: str, mp3_path: Path, voice: str = "en-US-GuyNeural") -> None:
    import edge_tts

    comm = edge_tts.Communicate(text, voice, rate="-5%")
    await comm.save(str(mp3_path))


def generate_voiceover_wav(
    ffmpeg_bin: str,
    text: str,
    vo_wav_path: Path,
    sample_rate: int = 44100,
    voice: str = "en-US-GuyNeural",
) -> bool:
    clean_text = " ".join(str(text or "").split()).strip()
    if not clean_text:
        return False

    mp3_path = vo_wav_path.with_suffix(".mp3")
    try:
        asyncio.run(_tts_to_mp3(clean_text, mp3_path, voice=voice))
        subprocess.run(
            [ffmpeg_bin, "-y", "-i", str(mp3_path), "-ac", "1", "-ar", str(sample_rate), str(vo_wav_path)],
            check=True,
            capture_output=True,
        )
        return vo_wav_path.exists() and vo_wav_path.stat().st_size > 44
    except Exception as exc:
        print(f"⚠️ [Voiceover] edge-tts failed ({exc}); falling back to ambient music only.")
        return False
    finally:
        mp3_path.unlink(missing_ok=True)


def build_mixed_audio_track(
    ffmpeg_bin: str,
    out_wav: Path,
    duration_sec: float,
    narration_text: str = "",
    music_volume: float = 0.14,
    sample_rate: int = 44100,
) -> dict:
    ambient_wav = out_wav.with_suffix(".ambient.wav")
    vo_wav = out_wav.with_suffix(".vo.wav")

    try:
        has_vo = generate_voiceover_wav(ffmpeg_bin, narration_text, vo_wav, sample_rate=sample_rate)
        # Keep music softer when voiceover is active
        effective_music_vol = min(0.11, music_volume) if has_vo else music_volume
        synthesize_science_ambient_wav(
            ambient_wav,
            duration_sec=duration_sec,
            sample_rate=sample_rate,
            volume=effective_music_vol,
        )

        with wave.open(str(ambient_wav), "rb") as wf_m:
            m_raw = wf_m.readframes(wf_m.getnframes())
            params = wf_m.getparams()

        m_samples = struct.unpack(f"<{len(m_raw) // 2}h", m_raw)
        n = len(m_samples)

        if has_vo:
            with wave.open(str(vo_wav), "rb") as wf_v:
                v_raw = wf_v.readframes(wf_v.getnframes())
            v_samples = struct.unpack(f"<{len(v_raw) // 2}h", v_raw)
            vo_offset = int(0.45 * sample_rate)
        else:
            v_samples = ()
            vo_offset = 0

        out = [0] * n
        for i in range(n):
            v = 0.0
            if has_vo:
                vi = i - vo_offset
                if 0 <= vi < len(v_samples):
                    v = v_samples[vi] / 32768.0
            m = m_samples[i] / 32768.0

            val = v * 0.90 + m
            if val > 0.95:
                val = 0.95 + 0.05 * math.tanh((val - 0.95) * 4.0)
            elif val < -0.95:
                val = -0.95 + 0.05 * math.tanh((val + 0.95) * 4.0)
            out[i] = max(-32767, min(32767, int(val * 32767.0)))

        with wave.open(str(out_wav), "wb") as wf_out:
            wf_out.setparams(params)
            wf_out.writeframes(struct.pack(f"<{n}h", *out))

        return {"hasVoiceover": has_vo, "musicVolume": effective_music_vol}
    finally:
        ambient_wav.unlink(missing_ok=True)
        vo_wav.unlink(missing_ok=True)


def mux_audio_and_extract_thumbnail(
    input_mp4: Path,
    output_mp4: Path,
    thumbnail_path: Path,
    volume: float = 0.14,
    capture_ratio: float = 0.65,
    sample_rate: int = 44100,
    fallback_duration: float = 40.0,
    keep_temp: bool = False,
    narration_text: str = "",
) -> dict:
    ffmpeg = _require_tool("ffmpeg", "Install FFmpeg and retry.")
    if not input_mp4.exists():
        raise FileNotFoundError(f"Input video not found: {input_mp4}")

    duration_sec = probe_duration_sec(input_mp4, fallback_duration=fallback_duration)
    mix_wav = output_mp4.with_suffix(".mix.wav")
    output_mp4.parent.mkdir(parents=True, exist_ok=True)
    thumbnail_path.parent.mkdir(parents=True, exist_ok=True)

    try:
        audio_info = build_mixed_audio_track(
            ffmpeg_bin=ffmpeg,
            out_wav=mix_wav,
            duration_sec=duration_sec,
            narration_text=narration_text,
            music_volume=volume,
            sample_rate=sample_rate,
        )

        subprocess.run(
            [
                ffmpeg,
                "-y",
                "-i",
                str(input_mp4),
                "-i",
                str(mix_wav),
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
        if output_mp4.exists() and output_mp4.stat().st_size == 0:
            output_mp4.unlink(missing_ok=True)
        raise
    finally:
        if not keep_temp and mix_wav.exists():
            mix_wav.unlink(missing_ok=True)

    return {
        "ok": True,
        "durationSec": round(duration_sec, 3),
        "hasVoiceover": audio_info["hasVoiceover"],
        "musicVolume": audio_info["musicVolume"],
        "tempCleaned": not keep_temp,
        "outputMp4": str(output_mp4),
        "thumbnailPath": str(thumbnail_path),
        "thumbnailTimeSec": round(thumb_time, 3),
    }


def main() -> int:
    args = list(sys.argv[1:])
    keep_temp = "--keep-temp" in args
    args = [a for a in args if a != "--keep-temp"]

    narration_text = ""
    if "--narration-file" in args:
        idx = args.index("--narration-file")
        if idx + 1 < len(args):
            npath = Path(args[idx + 1])
            if npath.exists():
                narration_text = npath.read_text(encoding="utf-8").strip()
            del args[idx : idx + 2]

    if len(args) < 3:
        print(
            json.dumps(
                {
                    "ok": False,
                    "error": "Usage: mix_chalk_sfx.py <input.mp4> <output.mp4> <thumbnail.jpg> [volume] [capture_ratio] [--narration-file path] [--keep-temp]",
                }
            )
        )
        return 2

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
        narration_text=narration_text,
    )
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
