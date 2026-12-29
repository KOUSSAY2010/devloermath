import { loadConfig } from "../src/config.js";
import { verifyWebhookSecret } from "../src/auth.js";
import { createTelegramClient } from "../src/telegram.js";
import { handleUpdate } from "../src/handlers.js";

const startedAt = Date.now();

function sendJson(res, statusCode, body) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") {
    return req.body;
  }
  if (typeof req.body === "string" && req.body.trim()) {
    return JSON.parse(req.body);
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  return raw ? JSON.parse(raw) : {};
}

export function createWebhookHandler({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  return async function handler(req, res) {
    if (req.method !== "POST") {
      return sendJson(res, 405, { ok: false, error: "Method Not Allowed" });
    }

    let config;
    try {
      config = loadConfig(env);
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }

    // Fail-closed secret token verification
    const secretCheck = verifyWebhookSecret(req.headers, config.webhookSecret);
    if (!secretCheck.ok) {
      return sendJson(res, secretCheck.status, { ok: false, error: secretCheck.reason });
    }

    if (!config.botToken) {
      return sendJson(res, 503, { ok: false, error: "DEVLOERMATH_BOT_TOKEN is not configured." });
    }

    let update;
    try {
      update = await readBody(req);
    } catch {
      return sendJson(res, 400, { ok: false, error: "Invalid JSON payload." });
    }

    const telegram = createTelegramClient(config.botToken, fetchImpl);

    try {
      const result = await handleUpdate(update, {
        config,
        telegram,
        mode: "webhook",
        startedAt,
      });
      return sendJson(res, 200, result);
    } catch (err) {
      console.error("Webhook handler error:", err.message);
      return sendJson(res, 500, { ok: false, error: "Internal handler error." });
    }
  };
}

export default createWebhookHandler();
