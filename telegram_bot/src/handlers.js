import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractSender, isAuthorizedAdmin } from "./auth.js";
import { getPublicConfigStatus } from "./config.js";
import { dispatchWorkflow, getLatestWorkflowRun } from "./github.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..", "..");

const MAIN_KEYBOARD = {
  inline_keyboard: [
    [
      { text: "📊 الحالة", callback_data: "status" },
      { text: "🎬 تشغيل الرندر", callback_data: "render" },
    ],
    [
      { text: "🔔 حالة التشغيل", callback_data: "alerts" },
      { text: "❓ مساعدة", callback_data: "help" },
    ],
  ],
};

function detectArchiveFiles(rootDir = PROJECT_ROOT) {
  const targets = [
    "devloermath/config.json",
    "devloermath/scenes/fallback_scene.py",
    "devloermath/scripts/validate_manim_scene.py",
    "devloermath/scripts/generate_manim_scene.mjs",
    "devloermath/scripts/mix_chalk_sfx.py",
    "devloermath/scripts/pipeline.mjs",
    ".github/workflows/devloermath-video.yml",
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
    "/render — تشغيل رندر Manim على GitHub Actions (اختياري: /render اسم_الموضوع)",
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
    "/render — إطلاق مهمة رندر جديدة عبر GitHub Actions (يمكن إضافة موضوع بعد الأمر)",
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
    let toast = "تم";

    switch (action) {
      case "status":
        replyText = formatStatusText(config, mode, startedAt);
        toast = "تم تحميل الحالة";
        break;
      case "render":
        replyText = await buildRenderReply(config, "", fetchImpl);
        toast = "تمت معالجة طلب الرندر";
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
        replyText = "⚠️ زر غير معروف. أرسل /help لعرض الأوامر المتاحة.";
        toast = "إجراء غير معروف";
        break;
    }

    if (sender.callbackQueryId) {
      await telegram.answerCallbackQuery(sender.callbackQueryId, toast, false);
    }
    if (sender.chatId != null) {
      await telegram.sendMessage(sender.chatId, replyText, { reply_markup: MAIN_KEYBOARD });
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
  switch (command) {
    case "/start":
      replyText = formatStartText(config);
      break;
    case "/status":
      replyText = formatStatusText(config, mode, startedAt);
      break;
    case "/render":
      replyText = await buildRenderReply(config, commandArg, fetchImpl);
      break;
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

  await telegram.sendMessage(sender.chatId, replyText, { reply_markup: MAIN_KEYBOARD });
  return { ok: true, handled: true, authorized: true, command: command || "text" };
}
