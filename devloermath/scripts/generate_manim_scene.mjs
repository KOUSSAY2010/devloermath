import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VALIDATOR_PATH = path.join(__dirname, "validate_manim_scene.py");
const FALLBACK_SCENE_PATH = path.resolve(__dirname, "..", "scenes", "fallback_scene.py");
const FALLBACK_LONG_SCENE_PATH = path.resolve(__dirname, "..", "scenes", "fallback_long_scene.py");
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

const CONCEPT_STOPWORDS = new Set([
  "a", "an", "and", "as", "at", "by", "for", "from", "how", "in", "into", "is", "it",
  "of", "on", "or", "the", "to", "with", "math", "mathematics", "visual", "visualization",
  "animation", "animated", "chalkboard", "curve", "curves", "deep", "dive", "shorts",
  "video", "explained", "explaining", "step", "beauty", "geometry", "calculus", "cs",
]);

const CONCEPT_SYNONYMS = new Map([
  ["oscillations", "oscillation"],
  ["oscillating", "oscillation"],
  ["waves", "wave"],
  ["harmonics", "harmonic"],
  ["epicycles", "epicycle"],
  ["fractals", "fractal"],
  ["derivatives", "derivative"],
  ["integrals", "integral"],
  ["spirals", "spiral"],
  ["equations", "equation"],
  ["decaying", "decay"],
  ["damping", "damped"],
  ["exponentially", "exponential"],
  ["fouriers", "fourier"],
  ["transforms", "transform"],
  ["series", "series"],
]);

export function normalizeConceptTokens(text) {
  const words = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => CONCEPT_SYNONYMS.get(w) || w)
    .filter((w) => w.length >= 2 && !CONCEPT_STOPWORDS.has(w));
  return [...new Set(words)].sort();
}

export function buildTopicFingerprint({ title = "", slug = "", equation = "", summary = "" } = {}) {
  const tokens = normalizeConceptTokens(`${title} ${slug.replace(/-/g, " ")} ${summary}`);
  const normalizedTopic = tokens.join(" ");
  const eqNorm = String(equation || "").replace(/\s+/g, "").toLowerCase();
  const hashInput = `${normalizedTopic}|${eqNorm}`;
  const topicHash = crypto.createHash("sha256").update(hashInput).digest("hex").slice(0, 16);
  return { tokens, normalizedTopic, topicHash };
}

export function isNearDuplicateTopic(
  candidate,
  { usedSlugs = [], usedTitles = [], usedTopics = [], topicHashes = [] } = {}
) {
  const candSlug = normalizeSlug(candidate?.slug || "");
  const candTitle = String(candidate?.title || "").trim().toLowerCase();
  const fp = buildTopicFingerprint(candidate);

  if (candSlug && usedSlugs.some((s) => normalizeSlug(s) === candSlug)) {
    return { duplicate: true, reason: `exact slug match (${candSlug})`, fp };
  }
  if (candTitle && usedTitles.some((t) => String(t).trim().toLowerCase() === candTitle)) {
    return { duplicate: true, reason: `exact title match`, fp };
  }
  if (fp.topicHash && topicHashes.includes(fp.topicHash)) {
    return { duplicate: true, reason: `exact topicHash match (${fp.topicHash})`, fp };
  }

  if (fp.tokens.length >= 2) {
    const candSet = new Set(fp.tokens);
    for (const prev of usedTopics) {
      const prevTokens = normalizeConceptTokens(prev);
      if (prevTokens.length < 2) continue;
      let overlap = 0;
      for (const tok of candSet) {
        if (prevTokens.includes(tok)) overlap++;
      }
      const unionSize = new Set([...candSet, ...prevTokens]).size;
      const jaccard = unionSize > 0 ? overlap / unionSize : 0;
      if (jaccard >= 0.65) {
        return {
          duplicate: true,
          reason: `near-duplicate topic (${Math.round(jaccard * 100)}% overlap with "${prev}")`,
          fp,
        };
      }
    }
  }

  return { duplicate: false, reason: null, fp };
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
  const models = ["gemini-3.8-flash", "gemini-2.5-flash", "gemini-2.5-pro"];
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
          console.warn(`⚠️ [Gemini API] ${lastError.message}`);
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

export function validateManimSceneFile(scenePath, minDurationSec = 32) {
  const pythonBin = getPythonBin();
  const args = [VALIDATOR_PATH, scenePath];
  if (minDurationSec > 0) {
    args.push("--min-duration", String(minDurationSec));
  }
  try {
    const stdout = execFileSync(pythonBin, args, {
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
      estimated_duration_sec: 0,
    };
  }
}

export async function generateManimScene({
  apiKey,
  config,
  usedSlugs = [],
  usedTitles = [],
  usedTopics = [],
  topicHashes = [],
  topicHint = "",
  outputScenePath,
  useFallbackOnly = false,
  mode = "short",
  durationMin = 5,
}) {
  const isLong = mode === "long";
  const longCfg = config.longForm || {};
  const sceneClass = isLong
    ? longCfg.sceneClassName || "DevloerMathLongScene"
    : config.video?.sceneClassName || "DevloerMathScene";
  const targetDuration = isLong
    ? Math.max(180, Math.min(720, Number(durationMin || longCfg.defaultDurationMin || 5) * 60))
    : config.video?.targetDurationSec || 40;
  const minDurationSec = isLong
    ? longCfg.minDurationSec || 180
    : config.video?.minDurationSec || 32;
  const fallbackSourcePath = isLong ? FALLBACK_LONG_SCENE_PATH : FALLBACK_SCENE_PATH;

  const baseFallback = isLong
    ? {
        baseSlug: "3d-wave-fourier-damping-deep-dive",
        title: "3D Wave Interference & Fourier Damping — 10-Minute Visual Deep Dive",
        equation: "z(x,y) = e^{-0.22\\sqrt{x^2+y^2}} \\cos(2.2\\sqrt{x^2+y^2})",
        summary:
          "A 10-minute 3D + 2D chalkboard deep dive exploring radial damped waves in 3D, Fourier square-wave harmonics, exponential envelopes, and tangent derivative slopes.",
        narration: [
          "Welcome to Devloer Math. In this ten-minute visual deep dive, we explore one of the most elegant ideas in physics, signal processing, and applied mathematics: how wave interference, Fourier harmonics, and exponential damping work together across two and three dimensions. Look closely at this three-dimensional surface. Every ripple radiates outward from the origin, governed by a cosine wave multiplied by an exponentially decaying envelope.",
          "As the camera orbits around our three-dimensional axes, notice how the central peak rises tall while each surrounding ring loses energy smoothly. Now watch this golden parametric spiral tracing directly along the surface. It shows how a moving particle experiences both radial oscillation and steady outward attenuation at the same time—just like ripples on water, acoustic vibrations in a drumhead, or electromagnetic waves in a lossy medium.",
          "Next, we flatten our perspective into a two-dimensional chalkboard cross-section so we can build the wave from pure sine components using Fourier series. Starting with N equals one, we have a single smooth sine wave. When we add the third harmonic, the peaks flatten and the sides steepen. At N equals seven and fifteen, the curve rapidly converges toward a crisp square-wave profile, revealing how sharp edges are actually built from smooth circular frequencies.",
          "Before we apply damping to this high-order Fourier wave, if you are enjoying this visual breakdown, take a moment to hit the like button, leave a comment with the next math or computer science topic you want visualized, and subscribe to Devloer Math so you never miss our daily animations.",
          "Now let us multiply our twenty-five-term Fourier sum by the exponential decay envelope e to the minus zero point one eight times the absolute value of x. Notice how the dashed green boundary curves squeeze the oscillations symmetrically toward zero as we move away from the vertical axis, taming sharp discontinuities into a localized wave packet.",
          "To understand how fast the wave changes at every point, we introduce a moving tangent line along the damped curve. Watch the live readout of d y over d x at the bottom. Whenever the point crosses a crest or trough, the derivative passes cleanly through zero, while the steepest slopes appear right between peaks where energy transfers most rapidly.",
          "Thank you for watching this deep dive on Devloer Math. Remember to hit like, share your thoughts in the comments, and subscribe for two fresh math Shorts and one full deep dive every single day!"
        ].join("\n\n"),
        sceneClassName: "DevloerMathLongScene",
      }
    : {
        baseSlug: "damped-wave-envelope",
        title: "Damped Harmonic Wave & Exponential Envelope",
        equation: "y = e^{-0.22|x|} \\sin(2.4x)",
        summary:
          "A 40-second chalkboard visualization exploring how an exponential decay envelope constrains a harmonic sine wave, complete with a moving tangent derivative readout and local peak callout.",
        narration:
          "Look at what happens when a pure sine wave meets exponential decay. First, we set up the chalkboard axes and draw two dashed exponential boundaries.\n\nNotice the faint gray harmonic wave oscillating forever at constant height. Now watch our damped wave: as x moves away from zero, the exponential envelope squeezes every peak smaller and smaller.\n\nTracing the tangent line shows the instantaneous slope, hitting zero right at the local peak before fading gently toward rest. If you enjoyed this visual math breakdown, hit like, leave a comment, and subscribe to Devloer Math!",
        sceneClassName: "DevloerMathScene",
      };

  const fallbackDup = isNearDuplicateTopic(
    { slug: baseFallback.baseSlug, ...baseFallback },
    { usedSlugs, usedTitles, usedTopics, topicHashes }
  );
  const fallbackConcept = {
    slug: ensureUniqueSlug(baseFallback.baseSlug, usedSlugs),
    title: baseFallback.title,
    equation: baseFallback.equation,
    summary: baseFallback.summary,
    sceneClassName: baseFallback.sceneClassName,
    source: "fallback",
    topicFingerprint: fallbackDup.fp,
    fallbackReused: fallbackDup.duplicate,
    fallbackNote: fallbackDup.duplicate
      ? `Built-in fallback concept already used (${fallbackDup.reason}); add GEMINI_API_KEY for fresh unique topics.`
      : null,
  };

  if (useFallbackOnly || !apiKey) {
    if (fallbackConcept.fallbackReused) {
      console.warn(`⚠️ [Deduplication] ${fallbackConcept.fallbackNote}`);
    }
    fs.mkdirSync(path.dirname(outputScenePath), { recursive: true });
    fs.copyFileSync(fallbackSourcePath, outputScenePath);
    const validation = validateManimSceneFile(outputScenePath, minDurationSec);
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

  const aspectPrompt = isLong
    ? `creating horizontal 16:9 (1920x1080) long-form 3D + 2D chalkboard deep-dive animations in Manim Community Edition for @DevloerMath.`
    : `creating vertical 9:16 animations in Manim Community Edition for @DevloerMath.`;
  const frameReq = isLong
    ? `1. Pixel size 1280x720, frame_width=16, frame_height=9, background_color="${config.video?.backgroundColor || "#141618"}". Use ThreeDScene with ThreeDAxes, Surface(resolution=(24, 24)), ParametricFunction, ambient camera rotation, and add_fixed_in_frame_mobjects for HUD/titles!`
    : `1. Pixel size 1080x1920, frame_width=9, frame_height=16, background_color="${config.video?.backgroundColor || "#141618"}".`;
  const pacingReq = isLong
    ? `4. STRICT MULTI-CHAPTER PACING: Total animation duration MUST be around ${targetDuration} seconds (~10 minutes, strictly >= ${minDurationSec}s). Use explicit numeric run_time=... on every self.play(...) and self.wait(...) across 5 rich chapters:
   - Chapter 1 (~110s): 3D surface / geometry intro with camera orbit & parametric trail
   - Chapter 2 (~150s): Step-by-step mathematical decomposition / algorithm build-up
   - Chapter 3 (~130s): Mid-video Like/Comment/Subscribe reminder + core transformation
   - Chapter 4 (~140s): Live ValueTracker tangent/derivative/parameter exploration
   - Chapter 5 (~70s): Summary + LIKE, COMMENT, SUBSCRIBE + Heart outro`
    : `4. STRICT MULTI-BEAT PACING: Total animation duration MUST be strictly between 35 and 45 seconds (target ~${targetDuration}s, NEVER a short 8s clip). Use explicit numeric run_time=... on every self.play(...) and self.wait(...) across 4 beats:
   - Beat 1 (~8s): Chalkboard grid, title, equation, axes & reference envelope/guide intro
   - Beat 2 (~10s): Main mathematical curve/algorithm trace
   - Beat 3 (~14s): Moving ValueTracker tangent/derivative/key-point callout animation
   - Beat 4 (~8s): Insight summary text, @DevloerMath footer, and calm hold/loop outro`;

  const buildPrompt = (extraExclusion = "") => `You are a visual math & computer science animator ${aspectPrompt}
No voiceover! Pure chalkboard visual elegance (like 3Blue1Brown meets minimal blackboard geometry).

Create a brand-new, mathematically accurate curve/geometry/CS animation concept${topicHint ? ` focused on: "${topicHint}"` : ""}.
STRICT DEDUPLICATION — DO NOT repeat or paraphrase any of these previously covered topics, slugs, or titles (across both Shorts and Long-Form):
- Previous slugs: ${JSON.stringify(usedSlugs.slice(-40))}
- Previous titles: ${JSON.stringify(usedTitles.slice(-40))}
- Covered concept fingerprints: ${JSON.stringify(usedTopics.slice(-40))}
${extraExclusion ? `- Rejected near-duplicate on last attempt: ${extraExclusion}. Pick a COMPLETELY different math/CS domain!` : ""}

Strict Manim CE requirements:
${frameReq}
2. Palette: background "${config.video?.backgroundColor || "#141618"}", grid "#2E343B", primary curve "${config.video?.primaryCurveColor || "#4ECDC4"}", secondary "${config.video?.secondaryCurveColor || "#A3B18A"}", text "${config.video?.accentColor || "#F4F1DE"}".
3. Define class ${sceneClass}(Scene): with construct(self).
${pacingReq}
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
  "narration": "Detailed, steady-paced English male voiceover script separated into chapters with \\n\\n (~95-110 words in 3 paragraphs for 40s Shorts; ~900-1200 words across 6-7 detailed chapters for 10-minute long-form videos) explaining EVERY visual step from start to finish, including a natural mid-video and ending call to like, comment, and subscribe to Devloer Math",
  "code": "Complete runnable Python Manim CE script"
}`;

  let accepted = null;
  let extraExclusion = "";

  for (let genAttempt = 0; genAttempt < 2; genAttempt++) {
    let generated = null;
    try {
      generated = await callGeminiJson(apiKey, buildPrompt(extraExclusion), { temperature: 0.9 });
    } catch (err) {
      console.warn(`⚠️ [Gemini Scene] Attempt ${genAttempt + 1} failed: ${err.message}`);
      break;
    }

    if (!generated?.code || typeof generated.code !== "string") {
      continue;
    }

    const dupCheck = isNearDuplicateTopic(generated, {
      usedSlugs,
      usedTitles,
      usedTopics,
      topicHashes,
    });
    if (dupCheck.duplicate && !topicHint) {
      console.warn(
        `⚠️ [Deduplication] Gemini generated near-duplicate (${dupCheck.reason}); retrying with stricter exclusion...`
      );
      extraExclusion = `${generated.title} (${dupCheck.reason})`;
      continue;
    }

    fs.mkdirSync(path.dirname(outputScenePath), { recursive: true });
    fs.writeFileSync(outputScenePath, generated.code, "utf8");
    const validation = validateManimSceneFile(outputScenePath, minDurationSec);
    if (validation.valid) {
      const uniqueSlug = ensureUniqueSlug(generated.slug || `math-curve-${Date.now()}`, usedSlugs);
      const rawTitle = String(generated.title || "Visual Math Animation").trim();
      const dupTitle = usedTitles.some((t) => String(t).trim().toLowerCase() === rawTitle.toLowerCase());
      const finalTitle = dupTitle ? `${rawTitle} (${uniqueSlug})` : rawTitle;
      const fp = buildTopicFingerprint({
        title: finalTitle,
        slug: uniqueSlug,
        equation: generated.equation || "",
        summary: generated.summary || "",
      });

      accepted = {
        concept: {
          slug: uniqueSlug,
          title: finalTitle,
          equation: String(generated.equation || "").trim(),
          summary: String(generated.summary || "").trim(),
          narration: String(generated.narration || generated.summary || "").trim(),
          sceneClassName: validation.scene_classes[0] || sceneClass,
          source: "gemini",
          topicFingerprint: fp,
          fallbackReused: false,
        },
        scenePath: outputScenePath,
        sceneClassName: validation.scene_classes[0] || sceneClass,
        validation,
        usedFallback: false,
      };
      break;
    }
    console.warn(
      `⚠️ [Manim Validator] Gemini scene rejected (${validation.errors.join(" | ")}).`
    );
  }

  if (accepted) {
    return accepted;
  }

  if (fallbackConcept.fallbackReused) {
    console.warn(`⚠️ [Deduplication] ${fallbackConcept.fallbackNote}`);
  }
  fs.mkdirSync(path.dirname(outputScenePath), { recursive: true });
  fs.copyFileSync(fallbackSourcePath, outputScenePath);
  const validation = validateManimSceneFile(outputScenePath, minDurationSec);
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
  mode = "short",
}) {
  const isLong = mode === "long";
  const preset = normalizeMetadataPreset(metadataPreset);
  const longCfg = config.longForm || {};
  const defaultEnTags = isLong
    ? longCfg.defaultTags || ["math animation", "manim", "visual math", "devloer math"]
    : config.defaultTags || ["math animation", "manim", "visual math", "devloer math"];
  const defaultArTags = config.defaultTagsAr || ["رياضيات", "رسوم متحركة رياضية", "manim", "devloer math"];
  const defaultEnHashes = isLong
    ? longCfg.defaultHashtags || ["#math", "#manim", "#visualmath", "#devloermath"]
    : config.defaultHashtags || ["#shorts", "#math", "#manim", "#visualmath", "#devloermath"];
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

  const fallbackTitle = isLong
    ? `${concept.title} 📐`.slice(0, 100)
    : preset === "ar"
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

  const formatNote = isLong
    ? `long-form 16:9 YouTube video (DO NOT add #Shorts to the title or hashtags)`
    : `YouTube Shorts`;

  const prompt = `You are writing post-render ${formatNote} metadata for ${config.channel} (${config.handle}), a chalkboard math & CS animation channel rendered in Manim.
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
    const cleanYtText = (val, maxLen) =>
      String(val || "")
        .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
        .replace(/[<>]/g, " ")
        .trim()
        .slice(0, maxLen);

    return {
      preset,
      title: cleanYtText(meta.title || fallback.title, 95),
      description: cleanYtText(meta.description || fallback.description, 4000),
      hashtags: sanitizeHashtags(meta.hashtags, fallback.hashtags),
      tags: sanitizeYouTubeTags(meta.tags, fallback.tags),
      source: "gemini",
    };
  } catch (err) {
    console.warn(`⚠️ [Gemini Metadata] Failed, using fallback metadata: ${err.message}`);
    return fallback;
  }
}
