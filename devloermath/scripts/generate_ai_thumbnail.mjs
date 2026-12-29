import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const IMAGE_MODELS = [
  "gemini-2.5-flash-image",
  "gemini-2.0-flash-exp-image-generation",
];

function sanitizeSecret(text, secret) {
  let clean = String(text || "").trim().slice(0, 220);
  if (secret) clean = clean.split(secret).join("[REDACTED]");
  return clean;
}

function buildThumbnailPrompt(concept) {
  const shortTitle = String(concept?.title || "Visual Mathematics")
    .replace(/[^\p{L}\p{N}\s:\-—]/gu, "")
    .trim()
    .split(/\s+/)
    .slice(0, 5)
    .join(" ")
    .toUpperCase();

  return `Create a high-CTR 16:9 widescreen YouTube thumbnail (1280x720) for a mathematics & computer science video on the channel "Devloer Math".

Topic: ${concept?.title || "Visual Math Deep Dive"}
Equation: ${concept?.equation || ""}
Concept summary: ${concept?.summary || ""}

Visual style & composition:
- Dark matte chalkboard / deep slate background (#141618) with subtle faint mathematical coordinate grid lines.
- Centerpiece on the right: breathtaking, luminous 3D mathematical geometry representing "${concept?.title || "this concept"}" in vibrant cyan (#4ECDC4), warm gold (#E9C46A), and ivory (#F4F1DE) with soft volumetric glow.
- On the left: crisp, bold, high-contrast modern sans-serif text "${shortTitle}" in off-white (#F4F1DE) with a small glowing cyan badge "VISUAL MATH". Keep text minimal and uncluttered.
- Subtle faint handwritten chalk math notation in the background for academic elegance.`;
}

/**
 * Generates a 16:9 AI thumbnail via Gemini Image Generation using DEVLOERMATH_GEMINI_API_KEY.
 * Safely falls back to the FFmpeg-extracted video frame if image generation fails.
 */
export async function generateAiLongThumbnail({
  apiKey,
  concept,
  outputPath,
  timeoutMs = 45000,
  fetchImpl = globalThis.fetch,
}) {
  if (!apiKey) {
    return { ok: false, source: "ffmpeg-fallback", reason: "No Gemini API key configured." };
  }

  const prompt = buildThumbnailPrompt(concept);
  let lastError = null;

  for (const model of IMAGE_MODELS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseModalities: ["IMAGE", "TEXT"],
          },
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        const body = await res.text().catch(() => "");
        lastError = `${model} HTTP ${res.status}: ${sanitizeSecret(body, apiKey)}`;
        continue;
      }

      const json = await res.json();
      const parts = json?.candidates?.[0]?.content?.parts || [];
      const imgPart = parts.find((p) => p?.inlineData?.data);
      if (!imgPart?.inlineData?.data) {
        lastError = `${model} returned no inline image data.`;
        continue;
      }

      const rawBuf = Buffer.from(imgPart.inlineData.data, "base64");
      if (rawBuf.length < 1024) {
        lastError = `${model} returned an empty/tiny image.`;
        continue;
      }

      fs.mkdirSync(path.dirname(outputPath), { recursive: true });
      const tempRaw = `${outputPath}.raw`;
      fs.writeFileSync(tempRaw, rawBuf);

      // Normalize to 1280x720 JPEG under YouTube's 2MB thumbnail limit using FFmpeg
      try {
        execFileSync(
          "ffmpeg",
          [
            "-y",
            "-i",
            tempRaw,
            "-vf",
            "scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720",
            "-q:v",
            "2",
            outputPath,
          ],
          { stdio: "pipe" }
        );
      } finally {
        if (fs.existsSync(tempRaw)) fs.unlinkSync(tempRaw);
      }

      if (fs.existsSync(outputPath) && fs.statSync(outputPath).size > 0) {
        return { ok: true, source: `ai:${model}`, path: outputPath };
      }
    } catch (err) {
      clearTimeout(timer);
      lastError = `${model} error: ${sanitizeSecret(err?.message, apiKey)}`;
    }
  }

  return {
    ok: false,
    source: "ffmpeg-fallback",
    reason: lastError || "AI thumbnail generation failed.",
  };
}
