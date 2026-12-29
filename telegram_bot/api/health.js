import { loadConfig, getPublicConfigStatus } from "../src/config.js";

/**
 * Minimal non-secret health endpoint for Vercel deployment verification.
 * Never exposes tokens, secrets, or raw environment variables.
 */
export function createHealthHandler({ env = process.env } = {}) {
  return function handler(req, res) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.statusCode = 405;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ ok: false, error: "Method Not Allowed" }));
      return;
    }

    let config;
    try {
      config = loadConfig(env);
    } catch (err) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ ok: false, error: err.message }));
      return;
    }

    const status = getPublicConfigStatus(config);
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(
      JSON.stringify({
        ok: true,
        bot: config.botUsername,
        mode: "vercel-webhook",
        adminLocked: true,
        botTokenConfigured: status.botTokenConfigured,
        webhookSecretConfigured: status.webhookSecretConfigured,
        githubHookConfigured: status.githubHookConfigured,
        timestamp: new Date().toISOString(),
      })
    );
  };
}

export default createHealthHandler();
