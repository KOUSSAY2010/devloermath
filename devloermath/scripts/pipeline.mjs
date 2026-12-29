import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  generateManimScene,
  generatePostRenderMetadata,
  normalizeMetadataPreset,
} from "./generate_manim_scene.mjs";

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
  const topicHint = parseArgValue("--topic") || process.env.DEVLOERMATH_TOPIC || "";

  const config = loadJson(CONFIG_PATH, null);
  if (!config) {
    throw new Error(`Missing config file: ${CONFIG_PATH}`);
  }

  const metadataPreset = normalizeMetadataPreset(
    parseArgValue("--lang") ||
      process.env.DEVLOERMATH_METADATA_LANG ||
      config.youtube?.metadataPreset ||
      "en"
  );

  if (!dryRun) {
    assertRenderDependencies();
  }

  const state = loadJson(STATE_PATH, {
    usedSlugs: [],
    usedTitles: [],
    runCount: 0,
    lastRunAt: null,
    lastOutput: null,
    lastThumbnail: null,
    lastTitle: null,
  });

  // Strictly prefer isolated DEVLOERMATH_GEMINI_API_KEY
  const geminiKey = String(
    process.env.DEVLOERMATH_GEMINI_API_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.AI_API_KEY ||
      ""
  ).trim();

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const generatedScenePath = path.join(OUTPUT_DIR, "generated_scene.py");

  console.log(
    `🧠 [Stage 2/3] Preparing Manim scene for ${config.channel} (${config.handle}) | metadata=${metadataPreset}...`
  );
  const sceneResult = await generateManimScene({
    apiKey: geminiKey,
    config,
    usedSlugs: Array.isArray(state.usedSlugs) ? state.usedSlugs : [],
    usedTitles: Array.isArray(state.usedTitles) ? state.usedTitles : [],
    topicHint,
    outputScenePath: generatedScenePath,
    useFallbackOnly: useFallback,
  });

  console.log(
    `✅ [Scene Validated] class=${sceneResult.sceneClassName} slug=${sceneResult.concept.slug} source=${sceneResult.concept.source}`
  );

  const safeSlug = sceneResult.concept.slug.replace(/[^a-z0-9-]+/g, "-") || "math-short";
  const rawMp4Name = `${safeSlug}_silent.mp4`;
  const finalMp4Path = path.join(OUTPUT_DIR, `${safeSlug}_final.mp4`);
  const thumbnailPath = path.join(OUTPUT_DIR, config.thumbnail?.filename || "thumbnail.jpg");

  let durationSec = config.video?.targetDurationSec || 28;
  let chalkResult = null;

  if (dryRun) {
    console.log("ℹ️ [Dry Run] Skipping Manim render and FFmpeg chalk SFX mux.");
  } else {
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    let silentMp4Path = "";
    try {
      console.log(
        `🎬 [Manim Render] Rendering ${sceneResult.sceneClassName} (${config.video.width}x${config.video.height} @ ${config.video.fps}fps)...`
      );

      const manimArgs = [
        "render",
        "--format=mp4",
        "--resolution",
        `${config.video.width},${config.video.height}`,
        "--fps",
        String(config.video.fps),
        "--media_dir",
        MEDIA_DIR,
        "-o",
        rawMp4Name,
        sceneResult.scenePath,
        sceneResult.sceneClassName,
      ];

      execFileSync("manim", manimArgs, { stdio: "inherit" });
      silentMp4Path = findRenderedMp4(MEDIA_DIR, rawMp4Name);
      console.log(`🎞️ [Manim Render] Silent MP4 ready: ${silentMp4Path}`);

      console.log("🎧 [Chalk SFX & Thumbnail] Mixing chalk-writing SFX synced to exact video duration...");
      const pythonBin = getPythonBin();
      const mixArgs = [
        MIX_SCRIPT,
        silentMp4Path,
        finalMp4Path,
        thumbnailPath,
        String(config.audio?.chalkVolume ?? 0.14),
        String(config.thumbnail?.captureRatio ?? 0.65),
      ];
      if (keepTemp) mixArgs.push("--keep-temp");

      const mixStdout = execFileSync(pythonBin, mixArgs, { encoding: "utf8" });
      chalkResult = JSON.parse(mixStdout.trim());
      durationSec = chalkResult.durationSec || durationSec;
      console.log(
        `✅ [Mux Complete] ${chalkResult.outputMp4} (${durationSec}s) | thumbnail=${chalkResult.thumbnailPath}`
      );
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
  });

  const metadataPath = path.join(OUTPUT_DIR, "latest_metadata.json");
  const payload = {
    channel: config.channel,
    handle: config.handle,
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
    chalkSfx: chalkResult,
    generatedAt: new Date().toISOString(),
  };

  saveJson(metadataPath, payload);
  console.log(`💾 [Metadata Saved] ${metadataPath}`);

  if (!dryRun) {
    if (!Array.isArray(state.usedSlugs)) state.usedSlugs = [];
    if (!Array.isArray(state.usedTitles)) state.usedTitles = [];
    if (!state.usedSlugs.includes(sceneResult.concept.slug)) {
      state.usedSlugs.push(sceneResult.concept.slug);
    }
    if (
      sceneResult.concept.title &&
      !state.usedTitles.some((t) => String(t).toLowerCase() === sceneResult.concept.title.toLowerCase())
    ) {
      state.usedTitles.push(sceneResult.concept.title);
    }
    state.runCount = (state.runCount || 0) + 1;
    state.lastRunAt = payload.generatedAt;
    state.lastOutput = finalMp4Path;
    state.lastThumbnail = thumbnailPath;
    state.lastTitle = payload.title;
    saveJson(STATE_PATH, state);
    console.log(`📌 [State Updated] ${STATE_PATH}`);
  }
}

main().catch((err) => {
  console.error("❌ [Devloer Math Pipeline Error]", err.message);
  process.exit(1);
});
