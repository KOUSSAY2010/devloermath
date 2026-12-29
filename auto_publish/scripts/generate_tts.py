import os
import sys
import asyncio
import json

def mix_cinematic_bed(wav_path: str, shot_count: int = 12):
    """Add a subtle dark ambient cosmic drone, soft sub-pulse, and transition whooshes under the voiceover."""
    import wave
    import struct
    import math
    import random

    try:
        with wave.open(wav_path, "rb") as wf:
            params = wf.getparams()
            raw = wf.readframes(wf.getnframes())
    except Exception as e:
        print(f"⚠️ [Audio Mix] Could not read {wav_path} for bed mixing: {e}")
        return

    if params.sampwidth != 2 or params.nchannels != 1:
        print("⚠️ [Audio Mix] Skipping bed mix (expected 16-bit mono WAV).")
        return

    sr = params.framerate
    n = len(raw) // 2
    if n < sr:
        return

    voice = struct.unpack(f"<{n}h", raw)
    total_dur = n / sr
    cut_interval = total_dur / max(1, shot_count)
    cut_times = [i * cut_interval for i in range(1, shot_count)]
    cut_samples = [int(ct * sr) for ct in cut_times]

    rng = random.Random(42)
    out = [0] * n
    fade_in = int(sr * 0.4)
    fade_out = int(sr * 0.8)
    lp = 0.0

    for i in range(n):
        t = i / sr
        v = voice[i] / 32768.0

        # Dark cosmic drone (A1=55Hz, E2=82.4Hz, A2=110Hz + subtle shimmer)
        lfo = 0.72 + 0.28 * math.sin(2.0 * math.pi * 0.14 * t)
        drone = (
            0.48 * math.sin(2.0 * math.pi * 55.0 * t)
            + 0.28 * math.sin(2.0 * math.pi * 82.41 * t + 0.5)
            + 0.16 * math.sin(2.0 * math.pi * 110.0 * t + math.sin(t * 0.5))
            + 0.08 * math.sin(2.0 * math.pi * 164.81 * t)
        ) * lfo

        # Subtle slow rhythmic pulse (feels like cinematic suspense)
        beat_phase = (t * 0.85) % 1.0
        pulse = math.exp(-beat_phase * 5.5) * math.sin(2.0 * math.pi * 48.0 * t) * 0.45

        bed = (drone * 0.095 + pulse * 0.065)

        # Master envelope for bed
        env = 1.0
        if i < fade_in:
            env = i / max(1, fade_in)
        elif i > n - fade_out:
            env = max(0.0, (n - i) / max(1, fade_out))
        bed *= env

        # Crisp filtered whoosh + low thump at shot cuts
        sfx = 0.0
        for cs in cut_samples:
            dist = i - cs
            if -int(0.28 * sr) <= dist <= int(0.32 * sr):
                u = dist / sr
                if u < 0:
                    w_env = math.exp(u * 9.0)
                else:
                    w_env = math.exp(-u * 10.0)
                noise = rng.uniform(-1.0, 1.0)
                lp = lp * 0.88 + noise * 0.12
                thump = math.sin(2.0 * math.pi * 62.0 * max(0.0, u + 0.05)) * math.exp(-abs(u) * 14.0)
                sfx += (lp * w_env * 0.16 + thump * 0.07)

        mixed = v * 0.92 + bed + sfx
        # Soft limiter to keep audio crisp with zero harsh clipping
        if mixed > 0.95:
            mixed = 0.95 + 0.05 * math.tanh((mixed - 0.95) * 4.0)
        elif mixed < -0.95:
            mixed = -0.95 + 0.05 * math.tanh((mixed + 0.95) * 4.0)
        out[i] = max(-32767, min(32767, int(mixed * 32767.0)))

    with wave.open(wav_path, "wb") as wf:
        wf.setparams(params)
        wf.writeframes(struct.pack(f"<{n}h", *out))
    print(f"🎵 [Audio Mix] Added cosmic ambient drone, pulse & {len(cut_times)} transition whooshes.")


async def main():
    text = sys.argv[1] if len(sys.argv) > 1 else "In this ancient realm, obsidian mirror is strictly forbidden."
    output_wav = sys.argv[2] if len(sys.argv) > 2 else "mix.wav"
    words_json_path = sys.argv[3] if len(sys.argv) > 3 else None
    
    print(f"🎙️ [Edge-TTS] Generating speech for text: {text[:50]}...")
    
    success = False
    try:
        import edge_tts
        voice = "en-US-ChristopherNeural"
        communicate = edge_tts.Communicate(text, voice)
        
        temp_mp3 = output_wav.replace(".wav", ".mp3")
        await communicate.save(temp_mp3)
        
        # Convert mp3 to wav using ffmpeg (strip metadata chunks for clean RIFF header)
        ret = os.system(f"ffmpeg -i \"{temp_mp3}\" -map_metadata -1 -ac 1 -ar 44100 \"{output_wav}\" -y -v quiet")
        if os.path.exists(temp_mp3):
            os.remove(temp_mp3)
            
        if ret == 0 and os.path.exists(output_wav):
            success = True
            print(f"✅ [Edge-TTS] Audio generated successfully at {output_wav}")
    except Exception as e:
        print(f"⚠️ [Edge-TTS] edge-tts python module or network error: {e}")

    if not success:
        print("⚠️ [Edge-TTS] Falling back to synthesized audio generator...")
        import wave
        import math
        sample_rate = 44100
        duration = max(5.0, len(text.split()) * 0.4)
        num_samples = int(sample_rate * duration)
        os.makedirs(os.path.dirname(os.path.abspath(output_wav)), exist_ok=True)
        with wave.open(output_wav, 'wb') as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(sample_rate)
            frames = bytearray()
            for i in range(num_samples):
                # Gentle pleasant tone or speech simulation
                val = int(32767 * 0.15 * math.sin(2 * math.pi * 330 * (i / sample_rate)))
                frames.extend(val.to_bytes(2, byteorder='little', signed=True))
            wf.writeframes(frames)
        print(f"✅ [Fallback Audio] Generated valid audio file at {output_wav}")

    # Enhance audio with subtle cosmic ambient bed & transition whooshes
    mix_cinematic_bed(output_wav, shot_count=12)

    if words_json_path:
        os.makedirs(os.path.dirname(os.path.abspath(words_json_path)), exist_ok=True)
        words = []
        tokens = text.split()
        if not tokens:
            tokens = ["Cinematic", "Story"]
        current_time = 0.1
        total_dur = 3.0
        try:
            import wave
            with wave.open(output_wav, 'rb') as wf:
                total_dur = wf.getnframes() / wf.getframerate()
        except:
            pass
            
        step = total_dur / max(1, len(tokens))
        for idx, token in enumerate(tokens):
            start = round(current_time, 3)
            end = round(min(total_dur, current_time + step - 0.05), 3)
            if end <= start:
                end = start + 0.1
            words.append({"w": token, "s": start, "e": end})
            current_time += step
            
        with open(words_json_path, "w", encoding="utf-8") as f:
            json.dump(words, f, indent=2)
        print(f"✅ [Captions] Generated words.json at {words_json_path}")

if __name__ == "__main__":
    asyncio.run(main())
