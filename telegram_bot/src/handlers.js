import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractSender, isAuthorizedAdmin } from "./auth.js";
import { getPublicConfigStatus } from "./config.js";
import { dispatchLongWorkflow, dispatchWorkflow, getLatestWorkflowRun } from "./github.js";
import { proposeTopicPreview } from "./gemini.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..", "..");
const LONG_CONFIRM_TTL_MS = 5 * 60 * 1000;
const pendingLongRequests = new Map();

const MAIN_KEYBOARD = {
  inline_keyboard: [
    [
      { text: "📊 الحالة", callback_data: "status" },
      { text: "🎬 رندر Shorts", callback_data: "render" },
    ],
    [
      { text: "🎥 فيديو طويل (يدوي)", callback_data: "long_prompt" },
      { text: "🔔 حالة التشغيل", callback_data: "alerts" },
    ],
    [{ text: "❓ مساعدة", callback_data: "help" }],
  ],
};

const LONG_CONFIRM_KEYBOARD = {
  inline_keyboard: [
    [
      { text: "✅ تأكيد تشغيل الفيديو الطويل", callback_data: "long_confirm" },
      { text: "❌ إلغاء", callback_data: "long_cancel" },
    ],
  ],
};

function detectArchiveFiles(rootDir = PROJECT_ROOT) {
  const targets = [
    "devloermath/config.json",
    "devloermath/scenes/fallback_scene.py",
    "devloermath/scenes/fallback_long_scene.py",
    "devloermath/scripts/validate_manim_scene.py",
    "devloermath/scripts/generate_manim_scene.mjs",
    "devloermath/scripts/mix_chalk_sfx.py",
    "devloermath/scripts/pipeline.mjs",
    "devloermath/scripts/upload_long_youtube.py",
    ".github/workflows/devloermath-video.yml",
    ".github/workflows/devloermath-long.yml",
    "auto_publish/scripts/upload_youtube.py",
  ];
  return targets.map((rel) => ({
    path: rel,
    exists: fs.existsSync(path.join(rootDir, rel)),
  }));
}

function formatStartText(config) {
  return [
    `👋 مرحباً بك في ${config.botDisplayName} (${config.botUsername})`,
    `المرحلة الحالية: ${config.stage}`,
    `الحماية: مقفول على المدير ${config.adminId} ✅`,
    "",
    "الأوامر المتاحة:",
    "/start — القائمة الرئيسية",
    "/status — فحص حالة البوت وملفات المشروع والمتغيرات المعزولة",
    "/render — تشغيل رندر Shorts على GitHub Actions (اختياري: /render الموضوع)",
    "/long — تشغيل فيديو طويل 16:9 يدوياً مع تأكيد (مثال: /long 5 Fourier)",
    "/alerts — عرض آخر حالة تشغيل لـ Workflow",
    "/help — عرض المساعدة والأوامر",
  ].join("\n");
}

function formatHelpText(config) {
  return [
    `❓ ${config.botDisplayName} (${config.botUsername}) — الأوامر`,
    "",
    "/start — شاشة الترحيب والأزرار السريعة",
    "/status — حالة البوت والبيئة وملفات المشروع",
    "/render — إطلاق رندر Shorts عبر GitHub Actions (يمكن إضافة موضوع بعد الأمر)",
    "/long [الدقائق] [الموضوع] — إطلاق فيديو طويل 16:9 يدوياً فقط (بدون جدولة تلقائية، يتطلب تأكيداً)",
    "/render_long — نفس الأمر /long",
    "/alerts — جلب آخر نتيجة وحالة تشغيل من GitHub Actions",
    "/help — عرض هذه الرسالة",
    "",
    `🔒 الوصول مقصور حصرياً على ADMIN_ID: ${config.adminId}`,
  ].join("\n");
}

function formatStatusText(config, runtimeMode, startedAt) {
  const status = getPublicConfigStatus(config);
  const uptimeSec = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  const archive = detectArchiveFiles();
  const archiveLines = archive.map((item) => `  ${item.exists ? "✅" : "⚠️"} ${item.path}`);

  return [
    `📊 ${config.botDisplayName} (${config.botUsername}) — الحالة`,
    `المرحلة: ${config.stage}`,
    `الوضع: ${runtimeMode}`,
    `قفل المدير: ${config.adminId}`,
    `Node: ${process.version} | وقت التشغيل: ${uptimeSec}ث`,
    "",
    "فحص المتغيرات المعزولة (DEVLOERMATH_*):",
    `  ${status.botTokenConfigured ? "✅" : "❌"} DEVLOERMATH_BOT_TOKEN`,
    `  ${status.webhookSecretConfigured ? "✅" : "⚠️"} DEVLOERMATH_WEBHOOK_SECRET (لوضع Vercel)`,
    `  ${status.githubHookConfigured ? "✅" : "⏸️"} ربط GitHub Actions (${status.githubRepo || "غير مضبوط بعد"})`,
    "",
    "ملفات المشروع المرصودة (للقراءة فقط):",
    ...archiveLines,
  ].join("\n");
}

async function buildRenderReply(config, topic, fetchImpl) {
  const status = getPublicConfigStatus(config);
  if (!status.githubHookConfigured) {
    return [
      "🎬 تشغيل الرندر (ربط GitHub غير مضبوط بعد)",
      "",
      "لتشغيل رندر Manim مباشرة من تيليغرام، أضف في telegram_bot/.env:",
      "• DEVLOERMATH_GITHUB_TOKEN",
      "• DEVLOERMATH_GITHUB_REPO=KOUSSAY2010/devloermath",
      `• DEVLOERMATH_GITHUB_WORKFLOW=${status.githubWorkflow}`,
    ].join("\n");
  }

  const res = await dispatchWorkflow(config, { topic, fetchImpl });
  if (res.ok) {
    return [
      "🚀 تم إرسال أمر الرندر بنجاح!",
      `المستودع: ${res.repo}`,
      `الـ Workflow: ${res.workflow} (${res.ref})`,
      res.topic ? `الموضوع: ${res.topic}` : "الموضوع: تلقائي (يختاره Gemini)",
      `الرابط: ${res.actionsUrl}`,
    ].join("\n");
  }

  return `❌ فشل تشغيل الـ Workflow:\n${res.message}`;
}

function parseLongArgs(rawArg) {
  const trimmed = String(rawArg || "").trim();
  if (!trimmed) return { durationMin: "auto", topic: "" };
  const parts = trimmed.split(/\s+/);
  if (parts[0].toLowerCase() === "auto") {
    return { durationMin: "auto", topic: parts.slice(1).join(" ").trim() };
  }
  const firstNum = Number(parts[0]);
  if (Number.isFinite(firstNum) && /^\d+$/.test(parts[0])) {
    const durationMin = Math.max(2, Math.min(10, Math.round(firstNum)));
    return { durationMin, topic: parts.slice(1).join(" ").trim() };
  }
  return { durationMin: "auto", topic: trimmed };
}

const PRIVACY_MAP = {
  pub: "public",
  sch: "scheduled",
  prv: "private",
};

const PRIVACY_LABEL_AR = {
  public: "علني 🌍",
  scheduled: "مجدول (+2 ساعة) 🕒",
  private: "خاص 🔒",
};

function buildPublishPrivacyKeyboard(mode, durationMin, topic) {
  const m = mode === "long" ? "l" : "s";
  const d = mode === "long" ? String(durationMin || "auto") : "40";
  const makeCb = (privCode) => {
    const prefix = `go:${m}:${privCode}:${d}:`;
    const maxBytes = 64 - Buffer.byteLength(prefix, "utf8");
    let safeTopic = String(topic || "").trim().replace(/\s+/g, " ");
    while (Buffer.byteLength(safeTopic, "utf8") > maxBytes) {
      safeTopic = safeTopic.slice(0, -1);
    }
    return `${prefix}${safeTopic}`;
  };

  return {
    inline_keyboard: [
      [
        { text: "🌍 علني (Public)", callback_data: makeCb("pub") },
        { text: "🕒 مجدول", callback_data: makeCb("sch") },
        { text: "🔒 خاص", callback_data: makeCb("prv") },
      ],
      [{ text: "❌ إلغاء", callback_data: "long_cancel" }],
    ],
  };
}

async function createRenderConfirmation(config, adminId, { mode, rawArg, fetchImpl }) {
  const isLong = mode === "long";
  const status = getPublicConfigStatus(config);
  if (!status.githubHookConfigured) {
    return {
      keyboard: MAIN_KEYBOARD,
      text: [
        `${isLong ? "🎥 فيديو طويل 16:9" : "🎬 فيديو Shorts 9:16"} (ربط GitHub غير مضبوط بعد)`,
        "",
        "أضف في إعدادات Vercel:",
        "• DEVLOERMATH_GITHUB_TOKEN",
        "• DEVLOERMATH_GITHUB_REPO=KOUSSAY2010/devloermath",
      ].join("\n"),
    };
  }

  const parsed = isLong ? parseLongArgs(rawArg) : { durationMin: "40", topic: String(rawArg || "").trim() };
  const preview = await proposeTopicPreview({
    apiKey: config.geminiApiKey,
    mode,
    topicHint: parsed.topic,
    durationMin: parsed.durationMin,
    fetchImpl,
  });

  pendingLongRequests.set(String(adminId), {
    mode,
    durationMin: parsed.durationMin,
    topic: preview.topic,
    createdAt: Date.now(),
  });

  return {
    keyboard: buildPublishPrivacyKeyboard(mode, parsed.durationMin, preview.topic),
    text: [
      isLong ? "🎥 إعداد فيديو طويل (16:9 3D)" : "🎬 إعداد فيديو Shorts (9:16 3D)",
      "",
      `• الموضوع المقترح: ${preview.topic}`,
      `• المدة المتوقعة: ${preview.estimatedDuration}`,
      `• الـ Workflow: ${isLong ? status.githubLongWorkflow : status.githubWorkflow}`,
      "",
      "اختر حالة النشر على يوتيوب للبدء:",
    ].join("\n"),
  };
}

async function executeConfirmedPublish(config, adminId, fetchImpl, callbackData) {
  const parts = String(callbackData || "").split(":");
  // Format: go:<s|l>:<pub|sch|prv>:<dur>:<topic...>
  if (parts.length < 5 || parts[0] !== "go") {
    return { keyboard: MAIN_KEYBOARD, text: "⚠️ بيانات التأكيد غير صالحة. أعد المحاولة بـ /render أو /long." };
  }

  const mode = parts[1] === "l" ? "long" : "short";
  const privacy = PRIVACY_MAP[parts[2]] || "public";
  const durRaw = parts[3];
  const embeddedTopic = parts.slice(4).join(":");

  const key = String(adminId);
  const pending = pendingLongRequests.get(key);
  const warmValid = pending && pending.mode === mode && Date.now() - pending.createdAt <= LONG_CONFIRM_TTL_MS;
  const topic = warmValid && pending.topic ? pending.topic : embeddedTopic;
  const durationMin =
    mode === "long"
      ? durRaw.toLowerCase() === "auto"
        ? "auto"
        : Math.max(2, Math.min(10, Math.round(Number(durRaw) || 4)))
      : "40";
  pendingLongRequests.delete(key);

  const res =
    mode === "long"
      ? await dispatchLongWorkflow(config, { topic, durationMin, privacy, fetchImpl })
      : await dispatchWorkflow(config, { topic, privacy, fetchImpl });

  if (res.ok) {
    return {
      keyboard: MAIN_KEYBOARD,
      text: [
        `🚀 تم بدء رندر ${mode === "long" ? "الفيديو الطويل (16:9)" : "الـ Shorts (9:16)"}!`,
        `• الموضوع: ${res.topic || "تلقائي (Gemini)"}`,
        `• الخصوصية المختارة: ${PRIVACY_LABEL_AR[privacy] || privacy}`,
        mode === "long"
          ? `• المدة: ${res.durationMin === "auto" ? "تلقائية حسب الموضوع" : `${res.durationMin} دقائق`}`
          : "• المدة: ~40 ثانية",
        `• السجلات: ${res.actionsUrl}`,
        "",
        "📩 سيصلك إشعار تلقائي بالرابط عند النشر أو سبب الخطأ إن وجد.",
      ].join("\n"),
    };
  }

  return {
    keyboard: MAIN_KEYBOARD,
    text: `❌ فشل تشغيل الـ Workflow:\n${res.message}`,
  };
}

async function buildAlertsReply(config, fetchImpl) {
  const status = getPublicConfigStatus(config);
  if (!status.githubHookConfigured) {
    return [
      "🔔 حالة التشغيل والتنبيهات",
      "",
      "ربط GitHub غير مضبوط بعد.",
      "أضف DEVLOERMATH_GITHUB_TOKEN و DEVLOERMATH_GITHUB_REPO لعرض آخر تشغيلات الـ Workflow.",
      `الـ Workflow المستهدف: ${status.githubWorkflow} (الفرع: ${status.githubRef})`,
    ].join("\n");
  }

  const res = await getLatestWorkflowRun(config, { fetchImpl });
  if (!res.ok) {
    return `❌ تعذّر جلب حالة التشغيل:\n${res.message}`;
  }
  if (res.empty) {
    return `ℹ️ لا توجد تشغيلات سابقة بعد للـ Workflow: ${status.githubWorkflow}\n${res.actionsUrl}`;
  }

  return [
    "🔔 آخر تشغيل لـ Devloer Math على GitHub Actions",
    `Run ID: ${res.id}`,
    `الحالة: ${res.status} | النتيجة: ${res.conclusion}`,
    `الحدث: ${res.event} | الفرع: ${res.branch}`,
    `الوقت: ${res.createdAt}`,
    `السجلات: ${res.htmlUrl}`,
  ].join("\n");
}

function normalizeCommand(rawText) {
  if (typeof rawText !== "string") return "";
  const trimmed = rawText.trim();
  if (!trimmed.startsWith("/")) return "";
  const firstToken = trimmed.split(/\s+/)[0];
  return firstToken.split("@")[0].toLowerCase();
}

/**
 * Single update entry point used by both Vercel webhook and local polling.
 * Enforces strict ADMIN_ID access control before any command or callback runs.
 */
export async function handleUpdate(
  update,
  { config, telegram, mode = "webhook", startedAt = Date.now(), fetchImpl = globalThis.fetch }
) {
  const sender = extractSender(update);

  if (sender.kind === "unsupported" || sender.kind === "unknown") {
    return { ok: true, handled: false, reason: "unsupported_update" };
  }

  // Strict admin-only enforcement for ALL messages and callback queries
  if (!isAuthorizedAdmin(sender.userId, config.adminId)) {
    if (sender.kind === "callback_query" && sender.callbackQueryId) {
      await telegram.answerCallbackQuery(sender.callbackQueryId, "⛔ غير مصرح لك. للمدير فقط.", true);
    } else if (sender.chatId != null) {
      await telegram.sendMessage(
        sender.chatId,
        "⛔ غير مصرح لك. هذا البوت مخصص للمدير فقط."
      );
    }
    return { ok: true, handled: false, authorized: false, reason: "unauthorized_admin" };
  }

  if (sender.kind === "callback_query") {
    const action = String(update.callback_query?.data ?? "").trim().toLowerCase();
    let replyText;
    let replyMarkup = MAIN_KEYBOARD;
    let toast = "تم";

    switch (action) {
      case "status":
        replyText = formatStatusText(config, mode, startedAt);
        toast = "تم تحميل الحالة";
        break;
      case "render": {
        const promptRes = await createRenderConfirmation(config, sender.userId, {
          mode: "short",
          rawArg: "",
          fetchImpl,
        });
        replyText = promptRes.text;
        replyMarkup = promptRes.keyboard;
        toast = "اختر حالة النشر";
        break;
      }
      case "long_prompt": {
        const promptRes = await createRenderConfirmation(config, sender.userId, {
          mode: "long",
          rawArg: "",
          fetchImpl,
        });
        replyText = promptRes.text;
        replyMarkup = promptRes.keyboard;
        toast = "اختر حالة النشر";
        break;
      }
      case "long_cancel":
        pendingLongRequests.delete(String(sender.userId));
        replyText = "🛑 تم إلغاء العملية.";
        toast = "تم الإلغاء";
        break;
      case "alerts":
        replyText = await buildAlertsReply(config, fetchImpl);
        toast = "تم تحميل حالة التشغيل";
        break;
      case "help":
        replyText = formatHelpText(config);
        toast = "تم تحميل المساعدة";
        break;
      default:
        if (action.startsWith("go:")) {
          const confirmRes = await executeConfirmedPublish(config, sender.userId, fetchImpl, action);
          replyText = confirmRes.text;
          replyMarkup = confirmRes.keyboard;
          toast = "تم إرسال أمر النشر";
        } else {
          replyText = "⚠️ زر غير معروف. أرسل /help لعرض الأوامر المتاحة.";
          toast = "إجراء غير معروف";
        }
        break;
    }

    if (sender.callbackQueryId) {
      await telegram.answerCallbackQuery(sender.callbackQueryId, toast, false);
    }
    if (sender.chatId != null) {
      await telegram.sendMessage(sender.chatId, replyText, { reply_markup: replyMarkup });
    }
    return { ok: true, handled: true, authorized: true, action };
  }

  const text = update.message?.text ?? update.edited_message?.text ?? "";
  const command = normalizeCommand(text);
  const commandArg = command
    ? text.trim().split(/\s+/).slice(1).join(" ").trim()
    : "";

  if (sender.chatId == null) {
    return { ok: true, handled: false, authorized: true, reason: "missing_chat_id" };
  }

  let replyText;
  let replyMarkup = MAIN_KEYBOARD;
  switch (command) {
    case "/start":
      replyText = formatStartText(config);
      break;
    case "/status":
      replyText = formatStatusText(config, mode, startedAt);
      break;
    case "/render": {
      const promptRes = await createRenderConfirmation(config, sender.userId, {
        mode: "short",
        rawArg: commandArg,
        fetchImpl,
      });
      replyText = promptRes.text;
      replyMarkup = promptRes.keyboard;
      break;
    }
    case "/long":
    case "/render_long": {
      const promptRes = await createRenderConfirmation(config, sender.userId, {
        mode: "long",
        rawArg: commandArg,
        fetchImpl,
      });
      replyText = promptRes.text;
      replyMarkup = promptRes.keyboard;
      break;
    }
    case "/alerts":
      replyText = await buildAlertsReply(config, fetchImpl);
      break;
    case "/help":
      replyText = formatHelpText(config);
      break;
    default:
      replyText = `ℹ️ أمر غير معروف. أرسل /help لعرض أوامر ${config.botUsername}.`;
      break;
  }

  await telegram.sendMessage(sender.chatId, replyText, { reply_markup: replyMarkup });
  return { ok: true, handled: true, authorized: true, command: command || "text" };
}
