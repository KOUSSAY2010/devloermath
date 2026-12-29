import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VALIDATOR_PATH = path.join(__dirname, "validate_manim_scene.py");
const FALLBACK_SCENE_PATH = path.resolve(__dirname, "..", "scenes", "fallback_scene.py");
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

function getPythonBin() {
  return process.platform === "win32" ? "python" : "python3";
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeSecret(text, secret) {
  let clean = String(text || "").trim().slice(0, 260);
  if (secret) {
    clean = clean.split(secret).join("[REDACTED]");
  }
  return clean;
}

function stripCodeFences(raw) {
  return String(raw || "")
    .trim()
    .replace(/^```(?:json|python)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
}

function parseJsonLoose(raw) {
  const cleaned = stripCodeFences(raw);
  const match = cleaned.match(/\{[\s\S]*\}/);
  return JSON.parse(match ? match[0] : cleaned);
}

export function normalizeSlug(raw) {
  return String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function ensureUniqueSlug(candidate, usedSlugs = []) {
  const base = normalizeSlug(candidate) || `math-curve-${Date.now()}`;
  const usedSet = new Set(usedSlugs.map((s) => normalizeSlug(s)));
  if (!usedSet.has(base)) return base;

  let counter = 2;
  while (usedSet.has(`${base}-${counter}`)) {
    counter++;
  }
  return `${base}-${counter}`;
}

export function normalizeMetadataPreset(raw) {
  const val = String(raw || "en").trim().toLowerCase();
  if (val === "ar" || val === "bilingual") return val;
  return "en";
}

export function sanitizeHashtags(rawTags, fallbackTags = [], maxCount = 24) {
  const out = [];
  const seen = new Set();
  for (const raw of [...(Array.isArray(rawTags) ? rawTags : []), ...fallbackTags]) {
    let t = String(raw || "").trim().replace(/\s+/g, "");
    // Keep letters (Latin + Arabic), digits, underscore, and #
    t = t.replace(/[^\p{L}\p{N}_#]/gu, "");
    if (!t) continue;
    if (!t.startsWith("#")) t = `#${t}`;
    const low = t.toLowerCase();
    if (low.length < 3 || seen.has(low)) continue;
    seen.add(low);
    out.push(t);
    if (out.length >= maxCount) break;
  }
  return out;
}

export function sanitizeYouTubeTags(rawTags, fallbackTags = [], maxTotalChars = 460) {
  const out = [];
  const seen = new Set();
  let totalChars = 0;

  for (const raw of [...(Array.isArray(rawTags) ? rawTags : []), ...fallbackTags]) {
    let t = String(raw || "")
      .trim()
      .replace(/[<>"#]/g, "")
      .replace(/\s+/g, " ");
    const low = t.toLowerCase();
    if (!t || t.length < 2 || t.length > 60 || seen.has(low)) continue;
    const cost = t.length + (t.includes(" ") ? 3 : 1);
    if (totalChars + cost > maxTotalChars) continue;
    seen.add(low);
    out.push(t);
    totalChars += cost;
    if (out.length >= 30) break;
  }
  return out;
}

async function callGeminiJson(
  apiKey,
  prompt,
  { temperature = 0.85, retries = 2, baseDelayMs = 600, timeoutMs = 45000, fetchImpl = globalThis.fetch } = {}
) {
  const models = ["gemini-2.5-flash", "gemini-2.0-flash"];
  let lastError = null;

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

    for (let attempt = 0; attempt <= retries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature,
              responseMimeType: "application/json",
            },
          }),
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (RETRYABLE_STATUSES.has(response.status) && attempt < retries) {
          const delay = baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 200);
          await sleep(delay);
          continue;
        }

        if (!response.ok) {
          const errBody = await response.text().catch(() => "");
          lastError = new Error(
            `Gemini ${model} HTTP ${response.status}: ${sanitizeSecret(errBody, apiKey)}`
          );
          break; // try next model
        }

        const json = await response.json();
        const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) {
          return parseJsonLoose(text);
        }
        lastError = new Error(
          `Gemini ${model} returned empty content.`
        );
        break;
      } catch (err) {
        clearTimeout(timer);
        lastError = new Error(
          `Gemini ${model} error: ${sanitizeSecret(err?.message, apiKey)}`
        );
        if (attempt < retries) {
          const delay = baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 200);
          await sleep(delay);
          continue;
        }
      }
    }
  }

  throw lastError || new Error("Gemini API call failed after retries.");
}

export function validateManimSceneFile(scenePath) {
  const pythonBin = getPythonBin();
  try {
    const stdout = execFileSync(pythonBin, [VALIDATOR_PATH, scenePath], {
      encoding: "utf8",
    });
    return JSON.parse(stdout.trim());
  } catch (err) {
    const out = String(err.stdout || "").trim();
    if (out) {
      try {
        return JSON.parse(out);
      } catch {
        // fall through
      }
    }
    return {
      valid: false,
      errors: [err.message || "Manim scene validation failed."],
      scene_classes: [],
    };
  }
}

export async function generateManimScene({
  apiKey,
  config,
  usedSlugs = [],
  usedTitles = [],
  topicHint = "",
  outputScenePath,
  useFallbackOnly = false,
}) {
  const sceneClass = config.video?.sceneClassName || "DevloerMathScene";
  const targetDuration = config.video?.targetDurationSec || 28;
  const fallbackConcept = {
    slug: ensureUniqueSlug("damped-wave-envelope", usedSlugs),
    title: "Damped Harmonic Wave & Exponential Envelope",
    equation: "y = e^{-0.22|x|} \\sin(2.4x)",
    summary:
      "A silent chalkboard visualization showing how an exponential decay envelope constrains a harmonic sine wave.",
    sceneClassName: "DevloerMathScene",
    source: "fallback",
  };

  if (useFallbackOnly || !apiKey) {
    fs.mkdirSync(path.dirname(outputScenePath), { recursive: true });
    fs.copyFileSync(FALLBACK_SCENE_PATH, outputScenePath);
    const validation = validateManimSceneFile(outputScenePath);
    if (!validation.valid) {
      throw new Error(`Fallback scene failed validation: ${validation.errors.join("; ")}`);
    }
    return {
      concept: fallbackConcept,
      scenePath: outputScenePath,
      sceneClassName: validation.scene_classes[0] || sceneClass,
      validation,
      usedFallback: true,
    };
  }

  const prompt = `You are a visual math & computer science animator creating vertical 9:16 silent animations in Manim Community Edition for @DevloerMath.
No voiceover! Pure chalkboard visual elegance (like 3Blue1Brown meets minimal blackboard geometry).

Create a brand-new, mathematically accurate curve/geometry/CS animation concept${topicHint ? ` focused on: "${topicHint}"` : ""}.
Avoid repeating these previous slugs: ${JSON.stringify(usedSlugs.slice(-40))}.
Avoid repeating these previous titles: ${JSON.stringify(usedTitles.slice(-40))}.

Strict Manim CE requirements:
1. Pixel size 1080x1920, frame_width=9, frame_height=16, background_color="${config.video?.backgroundColor || "#141618"}".
2. Palette: background "${config.video?.backgroundColor || "#141618"}", grid "#2E343B", primary curve "${config.video?.primaryCurveColor || "#4ECDC4"}", secondary "${config.video?.secondaryCurveColor || "#A3B18A"}", text "${config.video?.accentColor || "#F4F1DE"}".
3. Define class ${sceneClass}(Scene): with construct(self).
4. Total animation duration roughly ${targetDuration} seconds.
5. Allowed imports ONLY: manim, math, cmath, numpy, random, itertools, functools, typing, colorsys.
6. NEVER import os, sys, subprocess, pathlib, urllib, requests, or call eval/exec/open.
7. Include a clean title at top, formula via MathTex or Text, main animated curve/diagram, optional ValueTracker moving dot/tangent, and subtle "@DevloerMath" footer.
8. Avoid fragile external files/SVGs/images.

Return ONLY valid JSON with this exact shape:
{
  "slug": "short-kebab-slug",
  "title": "Concise visual concept title",
  "equation": "Key LaTeX equation string",
  "summary": "1-2 sentence explanation of what viewers see",
  "code": "Complete runnable Python Manim CE script"
}`;

  let generated = null;
  try {
    generated = await callGeminiJson(apiKey, prompt, { temperature: 0.9 });
  } catch (err) {
    console.warn(`⚠️ [Gemini Scene] Generation failed, using verified fallback: ${err.message}`);
  }

  if (generated?.code && typeof generated.code === "string") {
    fs.mkdirSync(path.dirname(outputScenePath), { recursive: true });
    fs.writeFileSync(outputScenePath, generated.code, "utf8");
    const validation = validateManimSceneFile(outputScenePath);
    if (validation.valid) {
      const uniqueSlug = ensureUniqueSlug(generated.slug || `math-curve-${Date.now()}`, usedSlugs);
      const rawTitle = String(generated.title || "Visual Math Animation").trim();
      const dupTitle = usedTitles.some((t) => String(t).trim().toLowerCase() === rawTitle.toLowerCase());
      const finalTitle = dupTitle ? `${rawTitle} (${uniqueSlug})` : rawTitle;

      return {
        concept: {
          slug: uniqueSlug,
          title: finalTitle,
          equation: String(generated.equation || "").trim(),
          summary: String(generated.summary || "").trim(),
          sceneClassName: validation.scene_classes[0] || sceneClass,
          source: "gemini",
        },
        scenePath: outputScenePath,
        sceneClassName: validation.scene_classes[0] || sceneClass,
        validation,
        usedFallback: false,
      };
    }
    console.warn(
      `⚠️ [Manim Validator] Gemini scene rejected (${validation.errors.join(" | ")}). Switching to verified fallback.`
    );
  }

  fs.mkdirSync(path.dirname(outputScenePath), { recursive: true });
  fs.copyFileSync(FALLBACK_SCENE_PATH, outputScenePath);
  const validation = validateManimSceneFile(outputScenePath);
  if (!validation.valid) {
    throw new Error(`Fallback scene failed validation: ${validation.errors.join("; ")}`);
  }
  return {
    concept: fallbackConcept,
    scenePath: outputScenePath,
    sceneClassName: validation.scene_classes[0] || sceneClass,
    validation,
    usedFallback: true,
  };
}

export async function generatePostRenderMetadata({
  apiKey,
  config,
  concept,
  durationSec,
  metadataPreset = "en",
}) {
  const preset = normalizeMetadataPreset(metadataPreset);
  const defaultEnTags = config.defaultTags || ["math animation", "manim", "visual math", "devloer math"];
  const defaultArTags = config.defaultTagsAr || ["رياضيات", "رسوم متحركة رياضية", "manim", "devloer math"];
  const defaultEnHashes = config.defaultHashtags || ["#shorts", "#math", "#manim", "#visualmath", "#devloermath"];
  const defaultArHashes = config.defaultHashtagsAr || ["#shorts", "#رياضيات", "#manim", "#devloermath"];

  const fallbackHashtags =
    preset === "ar"
      ? sanitizeHashtags(defaultArHashes, defaultEnHashes)
      : preset === "bilingual"
        ? sanitizeHashtags([...defaultEnHashes.slice(0, 8), ...defaultArHashes.slice(0, 8)], defaultEnHashes)
        : sanitizeHashtags(defaultEnHashes);

  const fallbackTags =
    preset === "ar"
      ? sanitizeYouTubeTags(defaultArTags, defaultEnTags)
      : preset === "bilingual"
        ? sanitizeYouTubeTags([...defaultEnTags.slice(0, 10), ...defaultArTags.slice(0, 8)], defaultEnTags)
        : sanitizeYouTubeTags(defaultEnTags);

  const fallbackTitle =
    preset === "ar"
      ? `جمال الرياضيات: ${concept.title} 📐 #Shorts`.slice(0, 100)
      : `${concept.title} 📐 #Shorts`.slice(0, 100);

  const fallbackDesc =
    preset === "ar"
      ? [
          `📐 ${concept.title}`,
          concept.summary || "رسم بصري صامت لمنحنى رياضي وهندسي بأسلوب السبورة.",
          concept.equation ? `Equation: ${concept.equation}` : "",
          "استمتع بمشاهدة الجمال الرياضي مع مؤثرات صوتية خفيفة للطبشور.",
        ]
          .filter(Boolean)
          .join("\n\n")
      : preset === "bilingual"
        ? [
            `📐 ${concept.title}`,
            concept.summary || "A silent chalkboard visualization of a classic math & CS curve.",
            "رسم بصري صامت لمنحنى رياضي وهندسي بأسلوب السبورة مع صوت طبشور خفيف.",
            concept.equation ? `Equation: ${concept.equation}` : "",
          ]
            .filter(Boolean)
            .join("\n\n")
        : [
            `📐 ${concept.title}`,
            concept.summary || "A silent chalkboard visualization of a classic math & computer science curve.",
            concept.equation ? `Equation: ${concept.equation}` : "",
            "Watch the geometry unfold with subtle chalk-writing sound effects.",
          ]
            .filter(Boolean)
            .join("\n\n");

  const fallback = {
    preset,
    title: fallbackTitle,
    description: fallbackDesc,
    hashtags: fallbackHashtags,
    tags: fallbackTags,
    source: "fallback",
  };

  if (!apiKey) {
    return fallback;
  }

  const languageInstructions =
    preset === "ar"
      ? "Write title and description in crisp, modern Arabic (keep mathematical equations/symbols and #Shorts in standard notation). Mix focused Arabic and core math/Manim hashtags."
      : preset === "bilingual"
        ? "Write a short English title (with optional concise Arabic hook) and a bilingual description (2 concise English sentences + 2 concise Arabic sentences). Mix focused English & Arabic math hashtags."
        : "Write title and description in clean, minimal English suited for a math & CS chalkboard channel.";

  const prompt = `You are writing post-render YouTube Shorts metadata for ${config.channel} (${config.handle}), a silent chalkboard math & CS animation channel rendered in Manim.
Language preset: ${preset.toUpperCase()}
${languageInstructions}

Video details:
- Concept: ${concept.title}
- Equation: ${concept.equation || "N/A"}
- Summary: ${concept.summary || "N/A"}
- Duration: ${durationSec ? `${durationSec.toFixed(1)}s` : `${config.video?.targetDurationSec || 28}s`}
- Audio: Subtle chalk-writing SFX (no voiceover)

Return ONLY valid JSON:
{
  "title": "Curiosity-driven title with 1 relevant emoji, under 85 chars",
  "description": "Concise description explaining the math/CS intuition + a short question for comments",
  "hashtags": ["10 to 16 focused lowercase math/CS hashtags starting with #, including #shorts #math #manim #devloermath"],
  "tags": ["15 to 22 focused YouTube search tags without #, total under 420 chars"]
}`;

  try {
    const meta = await callGeminiJson(apiKey, prompt, { temperature: 0.7 });
    return {
      preset,
      title: String(meta.title || fallback.title).trim().slice(0, 95),
      description: String(meta.description || fallback.description).trim().slice(0, 4000),
      hashtags: sanitizeHashtags(meta.hashtags, fallback.hashtags),
      tags: sanitizeYouTubeTags(meta.tags, fallback.tags),
      source: "gemini",
    };
  } catch (err) {
    console.warn(`⚠️ [Gemini Metadata] Failed, using fallback metadata: ${err.message}`);
    return fallback;
  }
}
