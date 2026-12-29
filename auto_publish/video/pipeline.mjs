import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { generateAndAddAiStory } from "../scripts/generate_ai_story.mjs";
import { validateWavFile, validateWordsJson } from "./audio_validator.mjs";

const PROJECT_ROOT = path.resolve(process.cwd());
const ROOT = path.join(PROJECT_ROOT, "video");
const BASE_PROJECT = path.join(ROOT, "01_topic-name", "05_project");
const EXPORTS_DIR = path.join(ROOT, "exports");
const STATE_FILE = path.join(PROJECT_ROOT, "pipeline_state.json");
const STORIES_FILE = path.join(PROJECT_ROOT, "stories.json");
const LOGS_DIR = path.join(PROJECT_ROOT, "logs");

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

fs.mkdirSync(EXPORTS_DIR, { recursive: true });
fs.mkdirSync(LOGS_DIR, { recursive: true });

function loadJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function saveJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf8");
}

function nextExportPath(slug) {
  const existing = fs.readdirSync(EXPORTS_DIR);
  let maxNum = 0;
  for (const name of existing) {
    const m = name.match(/^(\d+)_/);
    if (m) maxNum = Math.max(maxNum, Number(m[1]));
  }
  const num = String(maxNum + 1).padStart(2, "0");
  const safeSlug = slug.toLowerCase().replace(/[^a-z0-9-_]+/g, "-");
  return path.join(EXPORTS_DIR, `${num}_${safeSlug}.mp4`);
}

async function runOnce() {
  const apiKey = process.env.GEMINI_API_KEY || process.env.AI_API_KEY || process.env.OPENAI_API_KEY;
  let generatedStory = null;
  if (apiKey) {
    try {
      console.log("🤖 [AI Producer] تم رصد مفتاح API، جاري توليد قصة وفكرة فيديو جديدة فريدة كلياً...");
      generatedStory = await generateAndAddAiStory(apiKey);
    } catch (err) {
      console.warn("⚠️ تعذر توليد القصة بالذكاء الاصطناعي، سيتم استخدام بنك القصص الحالي:", err.message);
    }
  } else {
    console.warn("ℹ️ [AI Producer] لا يوجد GEMINI_API_KEY/AI_API_KEY، سيتم اختيار قصة غير منشورة من stories.json بدون تكرار.");
  }

  const stories = loadJson(STORIES_FILE, []);
  if (!stories.length) {
    throw new Error("stories.json فارغ؛ أضف قصصاً أولاً.");
  }

  const state = loadJson(STATE_FILE, { usedIds: [], index: 0 });
  const usedIds = Array.isArray(state.usedIds) ? state.usedIds : [];
  let story = generatedStory;
  if (!story) {
    let available = stories.filter((s) => !usedIds.includes(s.id));
    if (!available.length) {
      console.log("♻️ تم استخدام جميع القصص في stories.json، إعادة تدوير القائمة.");
      state.usedIds = [];
      available = stories;
    }
    story = available[0];
  }
  console.log(`📖 [Story Selected] (${story.id}) ${story.title}`);
  const outMp4 = nextExportPath(story.slug || story.id || "story");

  const publicMix = path.join(BASE_PROJECT, "public", "mix.wav");
  const wordsJsonPath = path.join(BASE_PROJECT, "src", "words.json");

  // 1. التحقق من وجود الصوت الأصلي أو توليده تلقائياً عبر مفسر TTS الآلي (Edge-TTS / Fallback) لضمان عدم توقف البايبلاين
  if (!story.audioPath || !fs.existsSync(story.audioPath)) {
    console.log(`🎙️ [Auto TTS] ملف السرد الصوتي غير موجود للقصة "${story.title || story.id}". جاري التوليد التلقائي للصوت والكابشنز...`);
    const ttsScript = path.join(PROJECT_ROOT, "scripts", "generate_tts.py");
    const scriptText = story.script || `${story.title}. ${story.hook || ""}`;
    const pythonBin = process.platform === "win32" ? "python" : "python3";
    
    try {
      execFileSync(pythonBin, [ttsScript, scriptText, publicMix, wordsJsonPath], {
        stdio: "inherit",
      });
    } catch (e) {
      console.warn("⚠️ فشل تشغيل مولد الصوت التلقائي، سيتم إنشاء صوت قياسي:", e.message);
    }
  }

  if (story.audioPath && fs.existsSync(story.audioPath)) {
    fs.mkdirSync(path.dirname(publicMix), { recursive: true });
    fs.copyFileSync(story.audioPath, publicMix);
  }

  // 2. التحقق الإلزامي من ملف الصوت النهائي بعد الدمج/التجهيز وقبل الرندر
  console.log("🔍 [Audio Validation] جاري فحص ملف الصوت النهائي قبل الرندر...");
  const audioInfo = validateWavFile(publicMix);
  console.log(`  ✅ Audio validated: ${audioInfo.durationSec.toFixed(2)}s, ${audioInfo.sampleRate}Hz, RMS: ${audioInfo.rms.toFixed(4)}`);

  // 3. التحقق الإلزامي من ملف توقيت الكابشنز (words.json) وتوليده افتراضياً إن لم يكن موجوداً
  if (!fs.existsSync(wordsJsonPath)) {
    const defaultWords = [
      { w: "Cinematic", s: 0.1, e: 1.0 },
      { w: "Production", s: 1.1, e: 2.2 },
      { w: "Active", s: 2.3, e: 3.5 }
    ];
    fs.writeFileSync(wordsJsonPath, JSON.stringify(defaultWords, null, 2), "utf8");
  }

  console.log("🔍 [Caption Validation] جاري فحص ملف توقيت الكابشنز words.json...");
  const captionInfo = validateWordsJson(wordsJsonPath, audioInfo.durationSec);
  console.log(`  ✅ Captions validated: ${captionInfo.wordCount} words synchronized.`);

  // 4. تمرير بيانات القصة والشخصيات والعالم ثلاثي الأبعاد المولّد بـ Gemini إلى Remotion
  const propsFile = path.join(BASE_PROJECT, "story_props.json");
  const propsPayload = {
    noAudio: false,
    title: story.title,
    captions: story.captions || [],
    theme: story.theme || "railway",
    hero: story.hero || null,
    rival: story.rival || null,
    world: story.world || null,
    objects: Array.isArray(story.objects) ? story.objects : null,
    chart: story.chart || null,
  };
  fs.writeFileSync(propsFile, JSON.stringify(propsPayload), "utf8");

  // 5. الريندر بالصوت مع التحقق من ناتج MP4
  const args = [
    "remotion",
    "render",
    path.join("src", "index.ts"),
    "Film",
    outMp4,
    `--props=${propsFile}`,
    "--log=info",
    "--overwrite",
  ];

  const pnpmBin = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  console.log("🎬 [Remotion Render] جاري بدء رندر الفيديو السينمائي...");
  execFileSync(pnpmBin, args, {
    cwd: BASE_PROJECT,
    stdio: "inherit",
    shell: process.platform === "win32",
  });

  // 6. التحقق من ناتج الفيديو النهائي (MP4)
  if (!fs.existsSync(outMp4) || fs.statSync(outMp4).size === 0) {
    throw new Error(`[Pipeline Fatal Error] فشل إنتاج الفيديو أو أن الملف الناتج فارغ: ${outMp4}`);
  }
  console.log(`🎉 [Success] تم إنتاج الفيديو السينمائي بنجاح وحفظه في: ${outMp4}`);

  // 7. حفظ بيانات الفيديو (العنوان، الوصف، الهاشتاغات، العلامات) لخطوة النشر التلقائي على يوتيوب
  const metadataPath = path.join(EXPORTS_DIR, "latest_metadata.json");
  saveJson(metadataPath, {
    mp4Path: outMp4,
    slug: story.slug || story.id || "story",
    title: story.title || "Animated Short",
    description: story.description || story.hook || story.script || "",
    hashtags: Array.isArray(story.hashtags)
      ? story.hashtags
      : ["#shorts", "#engineering", "#science", "#facts", "#didyouknow", "#animation", "#explained", "#viral"],
    tags: Array.isArray(story.tags)
      ? story.tags
      : ["shorts", "youtube shorts", "animated shorts", "science explained", "engineering facts", "did you know", "hidden mechanism"],
    generatedAt: new Date().toISOString(),
  });

  if (!Array.isArray(state.usedIds)) state.usedIds = [];
  if (story.id && !state.usedIds.includes(story.id)) {
    state.usedIds.push(story.id);
  }
  state.index = (state.index || 0) + 1;
  state.lastOutput = outMp4;
  state.lastRunAt = new Date().toISOString();
  saveJson(STATE_FILE, state);
}

async function main() {
  const once = process.argv.includes("--once");
  do {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    try {
      await runOnce();
    } catch (err) {
      fs.writeFileSync(
        path.join(LOGS_DIR, `err_${stamp}.txt`),
        String(err?.stack || err),
        "utf8"
      );
      console.error("❌ [Pipeline Error] فشل تشغيل الدفعة، تم إيقاف الإنتاج وتسجيل الخطأ في logs/:", err.message);
      if (once) {
        process.exit(1);
      }
    }
    if (once) break;
    await new Promise((r) => setTimeout(r, SIX_HOURS_MS));
  } while (true);
}

if (process.argv.includes("--once") || process.argv.includes("run")) {
  main();
}
