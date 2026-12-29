import crypto from "node:crypto";

/**
 * Extracts the acting Telegram user ID from any supported update type.
 * Returns null if no user identity is present (fail-closed).
 */
export function extractSender(update) {
  if (!update || typeof update !== "object") {
    return { userId: null, chatId: null, username: null, kind: "unknown" };
  }

  if (update.callback_query) {
    const cq = update.callback_query;
    return {
      userId: cq.from?.id != null ? String(cq.from.id) : null,
      chatId: cq.message?.chat?.id ?? cq.from?.id ?? null,
      username: cq.from?.username ?? null,
      callbackQueryId: cq.id ?? null,
      kind: "callback_query",
    };
  }

  const msg = update.message || update.edited_message;
  if (msg) {
    return {
      userId: msg.from?.id != null ? String(msg.from.id) : null,
      chatId: msg.chat?.id ?? null,
      username: msg.from?.username ?? null,
      callbackQueryId: null,
      kind: update.message ? "message" : "edited_message",
    };
  }

  return { userId: null, chatId: null, username: null, callbackQueryId: null, kind: "unsupported" };
}

/**
 * Strict admin check. Fails closed if sender ID or adminId is missing.
 */
export function isAuthorizedAdmin(userId, adminId) {
  if (!userId || !adminId) return false;
  const a = Buffer.from(String(userId).trim(), "utf8");
  const b = Buffer.from(String(adminId).trim(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Fail-closed webhook secret verification for Telegram's
 * `x-telegram-bot-api-secret-token` header.
 */
export function verifyWebhookSecret(headers, expectedSecret) {
  if (!expectedSecret || typeof expectedSecret !== "string" || !expectedSecret.trim()) {
    return { ok: false, status: 503, reason: "DEVLOERMATH_WEBHOOK_SECRET is not configured." };
  }

  const headerValue =
    headers?.["x-telegram-bot-api-secret-token"] ??
    headers?.["X-Telegram-Bot-Api-Secret-Token"] ??
    (typeof headers?.get === "function" ? headers.get("x-telegram-bot-api-secret-token") : undefined);

  if (typeof headerValue !== "string" || !headerValue) {
    return { ok: false, status: 401, reason: "Missing Telegram webhook secret header." };
  }

  const provided = Buffer.from(headerValue, "utf8");
  const expected = Buffer.from(expectedSecret.trim(), "utf8");
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
    return { ok: false, status: 403, reason: "Invalid Telegram webhook secret token." };
  }

  return { ok: true, status: 200, reason: null };
}
