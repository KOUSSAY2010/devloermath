export const BOT_DISPLAY_NAME = "Devloer Math";
export const BOT_USERNAME = "@devloermathbot";
export const DEFAULT_ADMIN_ID = "6382268791";
export const STAGE_LABEL = "Stage 2 (Manim + Chalk SFX + Public YouTube)";

/**
 * Loads isolated configuration exclusively from DEVLOERMATH_* env vars
 * so other Telegram bots/channels on the same machine or account are untouched.
 */
export function loadConfig(env = process.env) {
  const rawAdminId = String(env.DEVLOERMATH_ADMIN_ID ?? DEFAULT_ADMIN_ID).trim();
  if (!/^\d+$/.test(rawAdminId)) {
    throw new Error(
      `Invalid DEVLOERMATH_ADMIN_ID: expected a numeric Telegram user ID.`
    );
  }

  return {
    botDisplayName: BOT_DISPLAY_NAME,
    botUsername: BOT_USERNAME,
    stage: STAGE_LABEL,
    botToken: String(env.DEVLOERMATH_BOT_TOKEN ?? "").trim(),
    adminId: rawAdminId,
    webhookSecret: String(env.DEVLOERMATH_WEBHOOK_SECRET ?? "").trim(),
    geminiApiKey: String(env.DEVLOERMATH_GEMINI_API_KEY ?? env.GEMINI_API_KEY ?? "").trim(),
    // Stage 2 hook placeholders (read-only in Stage 1; never invoked automatically)
    githubToken: String(env.DEVLOERMATH_GITHUB_TOKEN ?? "").trim(),
    githubRepo: String(env.DEVLOERMATH_GITHUB_REPO ?? "").trim(),
    githubWorkflow: String(env.DEVLOERMATH_GITHUB_WORKFLOW ?? "devloermath-video.yml").trim(),
    githubLongWorkflow: String(env.DEVLOERMATH_GITHUB_LONG_WORKFLOW ?? "devloermath-long.yml").trim(),
    githubRef: String(env.DEVLOERMATH_GITHUB_REF ?? "main").trim(),
  };
}

/**
 * Safe non-secret summary for /status output. Never exposes raw tokens or secrets.
 */
export function getPublicConfigStatus(config) {
  return {
    botTokenConfigured: Boolean(config.botToken),
    webhookSecretConfigured: Boolean(config.webhookSecret),
    githubHookConfigured: Boolean(config.githubToken && config.githubRepo),
    githubRepo: config.githubRepo || null,
    githubWorkflow: config.githubWorkflow,
    githubLongWorkflow: config.githubLongWorkflow,
    githubRef: config.githubRef,
  };
}
