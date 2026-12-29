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
    volume: float = 0.22,
) -> Path:
    """Synthesizes a rich, warm 4-chord science/math ambient soundtrack (Am7-Fmaj7-Cmaj7-G6)
    with gentle electric-piano arpeggio plucks and zero harsh noise.
    """
    safe_duration = max(0.5, float(duration_sec))
    n_samples = max(1, int(round(safe_duration * sample_rate)))

    fade_in = min(int(0.80 * sample_rate), n_samples // 4)
    fade_out = min(int(1.50 * sample_rate), n_samples // 3)
    amp = max(0.03, min(0.45, float(volume)))

    # 4-chord progression (8 seconds per chord = 32s loop)
    chords = [
        # Am7: A2, E3, G3, C4, E4
        (110.00, 164.81, 196.00, 261.63, 329.63),
        # Fmaj7: F2, C3, E3, A3, C4
        (87.31, 130.81, 164.81, 220.00, 261.63),
        # Cmaj7: C3, G3, B3, E4, G4
        (130.81, 196.00, 246.94, 329.63, 392.00),
        # G6: G2, D3, E3, B3, D4
        (98.00, 146.83, 164.81, 246.94, 293.66),
    ]
    chord_dur = 8.0
    arp_step = 0.80  # 75 BPM gentle pulse

    two_pi = 2.0 * math.pi
    wav_path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(wav_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)

        chunk = bytearray()
        for i in range(n_samples):
            t = i / sample_rate

            # Smooth chord crossfade over 1.6s at chord boundaries
            pos = t / chord_dur
            idx_a = int(pos) % 4
            idx_b = (idx_a + 1) % 4
            frac = pos - math.floor(pos)
            # Crossfade only in last 20% of each 8s chord
            blend = 0.0
            if frac > 0.80:
                blend = 0.5 - 0.5 * math.cos(math.pi * (frac - 0.80) / 0.20)

            ca = chords[idx_a]
            cb = chords[idx_b]

            pad_a = (
                0.34 * math.sin(two_pi * ca[1] * t)
                + 0.26 * math.sin(two_pi * ca[2] * t + 0.4)
                + 0.20 * math.sin(two_pi * ca[3] * t + 0.8)
                + 0.10 * math.sin(two_pi * ca[4] * t + 1.2)
            )
            pad_b = (
                0.34 * math.sin(two_pi * cb[1] * t)
                + 0.26 * math.sin(two_pi * cb[2] * t + 0.3)
                + 0.20 * math.sin(two_pi * cb[3] * t + 0.7)
                + 0.10 * math.sin(two_pi * cb[4] * t + 1.1)
            )
            pad = (1.0 - blend) * pad_a + blend * pad_b

            # Soft electric-piano / bell arpeggio note on each 0.8s beat
            arp_idx = int(t / arp_step)
            arp_t = t - arp_idx * arp_step
            note_freq = ca[1 + (arp_idx % 4)] * 2.0  # One octave above pad
            arp_env = math.exp(-arp_t * 3.8) * min(1.0, arp_t / 0.015)
            arp = (
                0.28 * math.sin(two_pi * note_freq * arp_t)
                + 0.08 * math.sin(two_pi * (note_freq * 2.0) * arp_t)
            ) * arp_env

            # Warm sub-bass root + slow breathing LFO
            sub = 0.20 * ((1.0 - blend) * math.sin(two_pi * ca[0] * t) + blend * math.sin(two_pi * cb[0] * t))
            lfo = 0.82 + 0.18 * math.sin(two_pi * 0.125 * t)

            master = 1.0
            if fade_in > 0 and i < fade_in:
                master = i / max(1, fade_in)
            elif fade_out > 0 and i > n_samples - fade_out:
                master = max(0.0, (n_samples - i) / max(1, fade_out))

            sample = max(-0.98, min(0.98, (pad * lfo + arp + sub) * amp * master))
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


async def _tts_to_mp3(text: str, mp3_path: Path, voice: str = "en-US-GuyNeural", rate: str = "+0%") -> None:
    import edge_tts

    comm = edge_tts.Communicate(text, voice, rate=rate)
    await comm.save(str(mp3_path))


def _split_narration_chapters(text: str, duration_sec: float) -> list[str]:
    raw = str(text or "").strip()
    if not raw:
        return []
    paras = [p.strip() for p in raw.split("\n\n") if p.strip()]
    if len(paras) > 1:
        return paras
    if duration_sec <= 90:
        return [" ".join(raw.split())]
    # Group sentences into ~5 balanced chapters for long-form videos
    import re
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", raw) if s.strip()]
    if len(sentences) <= 5:
        return sentences
    chunk_size = max(1, math.ceil(len(sentences) / 5))
    return [" ".join(sentences[i : i + chunk_size]) for i in range(0, len(sentences), chunk_size)]


def generate_voiceover_segments(
    ffmpeg_bin: str,
    text: str,
    work_dir: Path,
    duration_sec: float,
    sample_rate: int = 44100,
    voice: str = "en-US-GuyNeural",
) -> list[list[int]]:
    chapters = _split_narration_chapters(text, duration_sec)
    if not chapters:
        return []

    segments: list[list[int]] = []
    for idx, chap in enumerate(chapters):
        mp3_path = work_dir / f"_vo_seg_{idx}.mp3"
        wav_path = work_dir / f"_vo_seg_{idx}.wav"
        try:
            asyncio.run(_tts_to_mp3(chap, mp3_path, voice=voice, rate="+0%"))
            subprocess.run(
                [ffmpeg_bin, "-y", "-i", str(mp3_path), "-ac", "1", "-ar", str(sample_rate), str(wav_path)],
                check=True,
                capture_output=True,
            )
            if wav_path.exists() and wav_path.stat().st_size > 44:
                with wave.open(str(wav_path), "rb") as wf:
                    raw = wf.readframes(wf.getnframes())
                segments.append(list(struct.unpack(f"<{len(raw) // 2}h", raw)))
        except Exception as exc:
            print(f"⚠️ [Voiceover] Segment {idx + 1} failed ({exc}); skipping segment.")
        finally:
            mp3_path.unlink(missing_ok=True)
            wav_path.unlink(missing_ok=True)
    return segments


def build_mixed_audio_track(
    ffmpeg_bin: str,
    out_wav: Path,
    duration_sec: float,
    narration_text: str = "",
    music_volume: float = 0.14,
    sample_rate: int = 44100,
) -> dict:
    ambient_wav = out_wav.with_suffix(".ambient.wav")

    try:
        segments = generate_voiceover_segments(
            ffmpeg_bin,
            narration_text,
            out_wav.parent,
            duration_sec=duration_sec,
            sample_rate=sample_rate,
        )
        has_vo = len(segments) > 0
        # Raised music floor so the science soundtrack is clearly audible alongside crisp voiceover
        effective_music_vol = min(0.20, music_volume) if has_vo else music_volume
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

        # Place voiceover segments evenly across the full video timeline
        vo_track = [0.0] * n
        if has_vo:
            start_pad = int(0.6 * sample_rate)
            end_pad = int(1.5 * sample_rate)
            usable = max(1, n - start_pad - end_pad)
            total_vo_samples = sum(len(s) for s in segments)
            k = len(segments)
            if k == 1 or total_vo_samples >= usable:
                cursor = start_pad
                gap = int(0.8 * sample_rate)
                for seg in segments:
                    for j, smp in enumerate(seg):
                        idx = cursor + j
                        if idx < n:
                            vo_track[idx] += smp / 32768.0
                    cursor += len(seg) + gap
            else:
                slot = usable // k
                for i_seg, seg in enumerate(segments):
                    seg_start = start_pad + i_seg * slot
                    for j, smp in enumerate(seg):
                        idx = seg_start + j
                        if idx < n:
                            vo_track[idx] += smp / 32768.0

        out = [0] * n
        for i in range(n):
            v = vo_track[i]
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

        return {"hasVoiceover": has_vo, "voiceoverSegments": len(segments), "musicVolume": effective_music_vol}
    finally:
        ambient_wav.unlink(missing_ok=True)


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
