import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  generateManimScene,
  generatePostRenderMetadata,
  normalizeMetadataPreset,
} from "./generate_manim_scene.mjs";
import { generateAiLongThumbnail } from "./generate_ai_thumbnail.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEVLOERMATH_ROOT = path.resolve(__dirname, "..");
const CONFIG_PATH = path.join(DEVLOERMATH_ROOT, "config.json");
const STATE_PATH = path.join(DEVLOERMATH_ROOT, "pipeline_state.json");
const OUTPUT_DIR = path.join(DEVLOERMATH_ROOT, "output");
const MEDIA_DIR = path.join(DEVLOERMATH_ROOT, "media");
const MIX_SCRIPT = path.join(__dirname, "mix_chalk_sfx.py");

function getPythonBin() {
  return process.platform === "win32" ? "python" : "python3";
}

function commandExists(cmd) {
  const probe = process.platform === "win32" ? "where" : "which";
  try {
    execFileSync(probe, [cmd], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function assertRenderDependencies() {
  const missing = [];
  if (!commandExists("manim")) {
    missing.push("manim (install with: pip install manim)");
  }
  if (!commandExists("ffmpeg")) {
    missing.push("ffmpeg (required for chalk SFX mux & thumbnail extraction)");
  }
  if (!commandExists("ffprobe")) {
    missing.push("ffprobe (included with FFmpeg; required for exact duration probing)");
  }
  if (missing.length) {
    throw new Error(
      `Missing required render dependencies:\n  - ${missing.join("\n  - ")}\nUse --dry-run to validate locally without rendering.`
    );
  }
}

function loadJson(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function saveJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
}

function findRenderedMp4(mediaDir, outputName) {
  const results = [];
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".mp4")) results.push(full);
    }
  }
  walk(mediaDir);
  if (!results.length) {
    throw new Error(`No rendered MP4 found inside ${mediaDir}`);
  }
  const exact = results.find((p) => path.basename(p) === outputName);
  if (exact) return exact;
  results.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return results[0];
}

function parseArgValue(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return "";
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const useFallback = process.argv.includes("--fallback");
  const keepTemp = process.argv.includes("--keep-temp");
  const modeArg = (parseArgValue("--mode") || process.env.DEVLOERMATH_MODE || "short").trim().toLowerCase();
  const mode = modeArg === "long" ? "long" : "short";
  const isLong = mode === "long";
  const rawDurationMin =
    parseArgValue("--duration-min") || process.env.DEVLOERMATH_LONG_DURATION_MIN || "auto";
  const isAutoDuration =
    isLong && String(rawDurationMin).trim().toLowerCase() === "auto";
  const durationMin = isAutoDuration ? "auto" : Number(rawDurationMin) || 4;
  const topicHint =
    parseArgValue("--topic") ||
    (isLong ? process.env.DEVLOERMATH_LONG_TOPIC : process.env.DEVLOERMATH_TOPIC) ||
    "";

  const config = loadJson(CONFIG_PATH, null);
  if (!config) {
    throw new Error(`Missing config file: ${CONFIG_PATH}`);
  }

  const stateFile = isLong
    ? path.join(DEVLOERMATH_ROOT, "long_pipeline_state.json")
    : STATE_PATH;
  const otherStateFile = isLong
    ? STATE_PATH
    : path.join(DEVLOERMATH_ROOT, "long_pipeline_state.json");

  const metadataPreset = normalizeMetadataPreset(
    parseArgValue("--lang") ||
      process.env.DEVLOERMATH_METADATA_LANG ||
      config.youtube?.metadataPreset ||
      "en"
  );

  if (!dryRun) {
    assertRenderDependencies();
  }

  const defaultState = {
    usedSlugs: [],
    usedTitles: [],
    usedTopics: [],
    topicHashes: [],
    runCount: 0,
    lastRunAt: null,
    lastOutput: null,
    lastThumbnail: null,
    lastTitle: null,
  };
  const state = loadJson(stateFile, { ...defaultState });
  const otherState = loadJson(otherStateFile, { ...defaultState });

  // Merge history across Shorts + Long-Form so concepts don't repeat across modes
  const mergedUsedSlugs = [...new Set([...(state.usedSlugs || []), ...(otherState.usedSlugs || [])])];
  const mergedUsedTitles = [...new Set([...(state.usedTitles || []), ...(otherState.usedTitles || [])])];
  const mergedUsedTopics = [...new Set([...(state.usedTopics || []), ...(otherState.usedTopics || [])])];
  const mergedTopicHashes = [...new Set([...(state.topicHashes || []), ...(otherState.topicHashes || [])])];

  // Strictly prefer isolated DEVLOERMATH_GEMINI_API_KEY
  const geminiKey = String(
    process.env.DEVLOERMATH_GEMINI_API_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.AI_API_KEY ||
      ""
  ).trim();

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const generatedScenePath = path.join(
    OUTPUT_DIR,
    isLong ? "generated_long_scene.py" : "generated_scene.py"
  );

  console.log(
    `🧠 [Stage 2/3] Preparing ${isLong ? "LONG-FORM 16:9" : "SHORTS 9:16"} Manim scene for ${config.channel} (${config.handle}) | metadata=${metadataPreset}...`
  );
  const sceneResult = await generateManimScene({
    apiKey: geminiKey,
    config,
    usedSlugs: mergedUsedSlugs,
    usedTitles: mergedUsedTitles,
    usedTopics: mergedUsedTopics,
    topicHashes: mergedTopicHashes,
    topicHint,
    outputScenePath: generatedScenePath,
    useFallbackOnly: useFallback,
    mode,
    durationMin,
  });

  console.log(
    `✅ [Scene Validated] class=${sceneResult.sceneClassName} slug=${sceneResult.concept.slug} source=${sceneResult.concept.source}`
  );

  // Strict no-duplicate guard: never auto-publish a repeated fallback video
  if (
    !dryRun &&
    !useFallback &&
    sceneResult.concept.fallbackReused &&
    process.env.DEVLOERMATH_ALLOW_DUPLICATE_FALLBACK !== "true"
  ) {
    throw new Error(
      `Duplicate prevention triggered: ${sceneResult.concept.fallbackNote || "Fallback topic already published."} Refusing to upload a duplicate video.`
    );
  }

  const safeSlug = sceneResult.concept.slug.replace(/[^a-z0-9-]+/g, "-") || "math-video";
  const rawMp4Name = `${safeSlug}_${isLong ? "long_" : ""}silent.mp4`;
  const finalMp4Path = path.join(OUTPUT_DIR, `${safeSlug}_${isLong ? "long_" : ""}final.mp4`);
  const thumbnailPath = path.join(
    OUTPUT_DIR,
    isLong ? "long_thumbnail.jpg" : config.thumbnail?.filename || "thumbnail.jpg"
  );

  const renderCfg = isLong ? config.longForm || {} : config.video || {};
  const renderWidth = Number(renderCfg.width || (isLong ? 1280 : 1080));
  const renderHeight = Number(renderCfg.height || (isLong ? 720 : 1920));
  const renderFps = Number(renderCfg.fps || (isLong ? 24 : 30));
  const minDurationSec = Number(
    isLong ? renderCfg.minDurationSec ?? 90 : renderCfg.minDurationSec ?? 32
  );
  const targetDurationSec = Number(
    isLong
      ? isAutoDuration
        ? sceneResult.validation?.estimated_duration_sec || 135
        : Math.max(90, Number(durationMin) * 60)
      : renderCfg.targetDurationSec ?? 40
  );
  let durationSec = targetDurationSec;
  let chalkResult = null;

  if (dryRun) {
    durationSec = Math.max(
      minDurationSec,
      Number(sceneResult.validation?.estimated_duration_sec || targetDurationSec)
    );
    console.log(
      `ℹ️ [Dry Run] Skipping Manim render and FFmpeg chalk SFX mux (estimated scene duration: ${sceneResult.validation?.estimated_duration_sec ?? targetDurationSec}s, min required: ${minDurationSec}s).`
    );
  } else {
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    let silentMp4Path = "";
    try {
      const renderAndMix = (sceneFile, className, label) => {
        console.log(
          `🎬 [Manim Render] (${label}) Rendering ${className} (${renderWidth}x${renderHeight} @ ${renderFps}fps)...`
        );
        const manimArgs = [
          "render",
          "--format=mp4",
          "--resolution",
          `${renderWidth},${renderHeight}`,
          "--fps",
          String(renderFps),
          "--media_dir",
          MEDIA_DIR,
          "-o",
          rawMp4Name,
          sceneFile,
          className,
        ];
        execFileSync("manim", manimArgs, { stdio: "inherit" });
        const renderedPath = findRenderedMp4(MEDIA_DIR, rawMp4Name);
        console.log(`🎞️ [Manim Render] Silent MP4 ready: ${renderedPath}`);

        console.log("🎧 [Voiceover & Science Music] Generating male voiceover + light science ambient music...");
        const pythonBin = getPythonBin();
        const narrationFile = path.join(OUTPUT_DIR, isLong ? "narration_long.txt" : "narration.txt");
        const narrationText =
          sceneResult.concept.narration ||
          sceneResult.concept.summary ||
          "Explore the beauty of mathematics and computer science with Devloer Math.";
        fs.writeFileSync(narrationFile, narrationText, "utf8");

        const mixArgs = [
          MIX_SCRIPT,
          renderedPath,
          finalMp4Path,
          thumbnailPath,
          String(config.audio?.chalkVolume ?? 0.14),
          String(config.thumbnail?.captureRatio ?? 0.65),
          "--narration-file",
          narrationFile,
        ];
        if (keepTemp) mixArgs.push("--keep-temp");

        const mixStdout = execFileSync(pythonBin, mixArgs, { encoding: "utf8" });
        if (!keepTemp) {
          try {
            fs.unlinkSync(narrationFile);
          } catch {
            // ignore
          }
        }
        const res = JSON.parse(mixStdout.trim());
        return { renderedPath, res };
      };

      let out = renderAndMix(
        sceneResult.scenePath,
        sceneResult.sceneClassName,
        sceneResult.concept.source
      );
      silentMp4Path = out.renderedPath;
      chalkResult = out.res;
      durationSec = Number(chalkResult.durationSec || 0);

      // Strict minimum duration guard
      if (durationSec < minDurationSec) {
        console.warn(
          `⚠️ [Duration Guard] Rendered video is too short (${durationSec.toFixed(2)}s < ${minDurationSec}s).`
        );
        if (!sceneResult.usedFallback) {
          console.warn("🔁 [Duration Guard] Re-rendering with verified fallback scene...");
          const fallbackPath = path.join(
            DEVLOERMATH_ROOT,
            "scenes",
            isLong ? "fallback_long_scene.py" : "fallback_scene.py"
          );
          const fallbackClass = isLong ? "DevloerMathLongScene" : "DevloerMathScene";
          out = renderAndMix(fallbackPath, fallbackClass, "fallback-duration-guard");
          silentMp4Path = out.renderedPath;
          chalkResult = out.res;
          durationSec = Number(chalkResult.durationSec || 0);
        }
      }

      if (durationSec < Math.max(isLong ? 90 : 30, minDurationSec)) {
        throw new Error(
          `Rendered video duration (${durationSec.toFixed(2)}s) failed strict minimum duration guard (${minDurationSec}s). Refusing to publish.`
        );
      }

      console.log(
        `✅ [Mux Complete] ${chalkResult.outputMp4} (${durationSec}s >= ${minDurationSec}s) | thumbnail=${chalkResult.thumbnailPath}`
      );

      if (isLong && renderCfg.aiThumbnail !== false) {
        console.log("🎨 [AI Thumbnail] Generating 16:9 AI thumbnail for long-form video...");
        const aiThumb = await generateAiLongThumbnail({
          apiKey: geminiKey,
          concept: sceneResult.concept,
          outputPath: thumbnailPath,
        });
        if (aiThumb.ok) {
          console.log(`✅ [AI Thumbnail] Generated (${aiThumb.source}): ${thumbnailPath}`);
        } else {
          console.warn(`⚠️ [AI Thumbnail] Falling back to video frame (${aiThumb.reason})`);
        }
      }
    } finally {
      if (!keepTemp && silentMp4Path && fs.existsSync(silentMp4Path)) {
        try {
          fs.unlinkSync(silentMp4Path);
        } catch {
          // non-fatal cleanup
        }
      }
    }
  }

  console.log("📝 [Metadata] Generating post-render YouTube metadata...");
  const metadata = await generatePostRenderMetadata({
    apiKey: geminiKey,
    config,
    concept: sceneResult.concept,
    durationSec,
    metadataPreset,
    mode,
  });

  const metadataPath = path.join(
    OUTPUT_DIR,
    isLong ? "latest_long_metadata.json" : "latest_metadata.json"
  );
  const payload = {
    channel: config.channel,
    handle: config.handle,
    mode,
    slug: sceneResult.concept.slug,
    mp4Path: dryRun ? "" : finalMp4Path,
    thumbnailPath: dryRun ? "" : thumbnailPath,
    durationSec,
    privacy: config.youtube?.privacyStatus || "public",
    categoryId: config.youtube?.categoryId || "27",
    metadataPreset: metadata.preset,
    title: metadata.title,
    description: metadata.description,
    hashtags: metadata.hashtags,
    tags: metadata.tags,
    sceneSource: sceneResult.concept.source,
    metadataSource: metadata.source,
    topicFingerprint: sceneResult.concept.topicFingerprint || null,
    fallbackReused: Boolean(sceneResult.concept.fallbackReused),
    fallbackNote: sceneResult.concept.fallbackNote || null,
    chalkSfx: chalkResult,
    generatedAt: new Date().toISOString(),
  };

  saveJson(metadataPath, payload);
  console.log(`💾 [Metadata Saved] ${metadataPath}`);

  if (!dryRun) {
    if (!Array.isArray(state.usedSlugs)) state.usedSlugs = [];
    if (!Array.isArray(state.usedTitles)) state.usedTitles = [];
    if (!Array.isArray(state.usedTopics)) state.usedTopics = [];
    if (!Array.isArray(state.topicHashes)) state.topicHashes = [];

    if (!state.usedSlugs.includes(sceneResult.concept.slug)) {
      state.usedSlugs.push(sceneResult.concept.slug);
    }
    if (
      sceneResult.concept.title &&
      !state.usedTitles.some((t) => String(t).toLowerCase() === sceneResult.concept.title.toLowerCase())
    ) {
      state.usedTitles.push(sceneResult.concept.title);
    }
    const fp = sceneResult.concept.topicFingerprint;
    if (fp?.normalizedTopic && !state.usedTopics.includes(fp.normalizedTopic)) {
      state.usedTopics.push(fp.normalizedTopic);
    }
    if (fp?.topicHash && !state.topicHashes.includes(fp.topicHash)) {
      state.topicHashes.push(fp.topicHash);
    }
    state.runCount = (state.runCount || 0) + 1;
    state.lastRunAt = payload.generatedAt;
    state.lastOutput = finalMp4Path;
    state.lastThumbnail = thumbnailPath;
    state.lastTitle = payload.title;
    saveJson(stateFile, state);
    console.log(`📌 [State Updated] ${stateFile}`);
  }
}

main().catch((err) => {
  console.error("❌ [Devloer Math Pipeline Error]", err.message);
  process.exit(1);
});
