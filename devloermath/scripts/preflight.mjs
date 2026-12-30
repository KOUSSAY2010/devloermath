/**
 * Single preflight verification script for Devloer Math (@DevloerMath).
 * Checks:
 *  1. Isolated DEVLOERMATH_* env var presence (NEVER prints secret values!)
 *  2. Local tool availability (node, python, manim, ffmpeg, ffprobe)
 *  3. JS & Python syntax checks across telegram_bot/ and devloermath/
 *  4. Manim AST validator positive + negative security test
 *  5. Chalk SFX WAV synthesis smoke test
 *  6. Stage 2 pipeline dry-run + bilingual metadata preset check
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEVLOERMATH_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(DEVLOERMATH_ROOT, "..");
const PYTHON_BIN = process.platform === "win32" ? "python" : "python3";

const results = [];
let hasFailure = false;

function record(label, status, detail = "") {
  results.push({ label, status, detail });
  if (status === "FAIL") hasFailure = true;
  const icon = status === "PASS" ? "✅" : status === "WARN" ? "⚠️" : "❌";
  console.log(`${icon} [${status}] ${label}${detail ? ` — ${detail}` : ""}`);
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

function parseDotEnvKeys(filePath) {
  const map = new Map();
  if (!fs.existsSync(filePath)) return map;
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    map.set(key, val);
  }
  return map;
}

function checkEnvIsolation() {
  const botEnvPath = path.join(REPO_ROOT, "telegram_bot", ".env");
  const dotEnv = parseDotEnvKeys(botEnvPath);
  const getVal = (k) => (process.env[k] ?? dotEnv.get(k) ?? "").trim();

  record(
    "Bot .env file",
    fs.existsSync(botEnvPath) ? "PASS" : "WARN",
    fs.existsSync(botEnvPath) ? "telegram_bot/.env found" : "telegram_bot/.env missing (copy .env.example)"
  );

  // Presence flags ONLY — never log secret values!
  const checks = [
    ["DEVLOERMATH_BOT_TOKEN", true],
    ["DEVLOERMATH_ADMIN_ID", true],
    ["DEVLOERMATH_WEBHOOK_SECRET", false],
    ["DEVLOERMATH_GITHUB_TOKEN", false],
    ["DEVLOERMATH_GITHUB_REPO", false],
    ["DEVLOERMATH_GEMINI_API_KEY", false],
    ["DEVLOERMATH_YOUTUBE_CLIENT_ID", false],
    ["DEVLOERMATH_YOUTUBE_CLIENT_SECRET", false],
    ["DEVLOERMATH_YOUTUBE_REFRESH_TOKEN", false],
  ];

  for (const [key, requiredLocal] of checks) {
    const present = Boolean(getVal(key));
    if (present) {
      record(`Env ${key}`, "PASS", "set");
    } else {
      record(
        `Env ${key}`,
        requiredLocal ? "WARN" : "WARN",
        requiredLocal ? "missing locally" : "not set locally (set in GitHub Secrets or .env)"
      );
    }
  }

  const adminId = getVal("DEVLOERMATH_ADMIN_ID") || "6382268791";
  record(
    "Admin lock isolation",
    adminId === "6382268791" ? "PASS" : "WARN",
    adminId === "6382268791" ? "locked to 6382268791" : `custom numeric ID detected (${/^\d+$/.test(adminId) ? "valid" : "INVALID"})`
  );
}

function checkTools() {
  record("Node.js", "PASS", process.version);
  record("Python", commandExists(PYTHON_BIN) ? "PASS" : "FAIL", PYTHON_BIN);

  for (const optionalTool of ["manim", "ffmpeg", "ffprobe"]) {
    record(
      `Tool: ${optionalTool}`,
      commandExists(optionalTool) ? "PASS" : "WARN",
      commandExists(optionalTool)
        ? "available on PATH"
        : "not installed locally (required on GitHub Actions ubuntu-latest)"
    );
  }
}

function checkSyntax() {
  const jsFiles = [
    "devloermath/scripts/generate_manim_scene.mjs",
    "devloermath/scripts/generate_ai_thumbnail.mjs",
    "devloermath/scripts/pipeline.mjs",
    "devloermath/scripts/preflight.mjs",
    "telegram_bot/src/config.js",
    "telegram_bot/src/auth.js",
    "telegram_bot/src/github.js",
    "telegram_bot/src/gemini.js",
    "telegram_bot/src/telegram.js",
    "telegram_bot/src/handlers.js",
    "telegram_bot/api/webhook.js",
    "telegram_bot/api/health.js",
  ];
  for (const rel of jsFiles) {
    try {
      execFileSync(process.execPath, ["--check", path.join(REPO_ROOT, rel)], { stdio: "pipe" });
      record(`JS syntax: ${rel}`, "PASS");
    } catch (err) {
      record(`JS syntax: ${rel}`, "FAIL", String(err.stderr || err.message).trim().slice(0, 140));
    }
  }

  const pyFiles = [
    "devloermath/scenes/fallback_scene.py",
    "devloermath/scripts/validate_manim_scene.py",
    "devloermath/scripts/mix_chalk_sfx.py",
    "auto_publish/scripts/upload_youtube.py",
  ];
  try {
    execFileSync(
      PYTHON_BIN,
      ["-m", "py_compile", ...pyFiles.map((rel) => path.join(REPO_ROOT, rel))],
      { stdio: "pipe" }
    );
    record("Python syntax (4 scripts)", "PASS");
  } catch (err) {
    record("Python syntax", "FAIL", String(err.stderr || err.message).trim().slice(0, 140));
  }
}

function checkValidatorAndChalkSfx() {
  const fallbackScene = path.join(DEVLOERMATH_ROOT, "scenes", "fallback_scene.py");
  const validator = path.join(DEVLOERMATH_ROOT, "scripts", "validate_manim_scene.py");
  try {
    const out = execFileSync(PYTHON_BIN, [validator, fallbackScene, "--min-duration", "32"], { encoding: "utf8" });
    const parsed = JSON.parse(out.trim());
    record(
      "Manim AST validator (fallback scene)",
      parsed.valid ? "PASS" : "FAIL",
      parsed.valid
        ? `class=${parsed.scene_classes.join(",")}, est=${parsed.estimated_duration_sec}s`
        : parsed.errors.join("; ")
    );
  } catch (err) {
    record("Manim AST validator (fallback scene)", "FAIL", err.message);
  }

  // Negative security test + chalk WAV synthesis test
  const pyCheck = `
import sys, wave
from pathlib import Path
sys.path.insert(0, r"${path.join(DEVLOERMATH_ROOT, "scripts")}")
from validate_manim_scene import validate_scene_source
from mix_chalk_sfx import synthesize_chalk_wav

bad = validate_scene_source("import os\\nfrom manim import *\\nclass X(Scene):\\n    def construct(self):\\n        os.system('ls')\\n")
assert not bad["valid"], "Unsafe code was not rejected!"

tmp = Path(r"${path.join(DEVLOERMATH_ROOT, "output", "_preflight_chalk.wav")}")
synthesize_chalk_wav(tmp, 1.5)
with wave.open(str(tmp), "rb") as wf:
    dur = wf.getnframes() / wf.getframerate()
tmp.unlink(missing_ok=True)
assert abs(dur - 1.5) < 0.02, f"Unexpected WAV duration: {dur}"
print(f"ok:{dur:.2f}s")
`;
  try {
    const out = execFileSync(PYTHON_BIN, ["-c", pyCheck], { encoding: "utf8" });
    record("Validator security + chalk WAV synthesis", "PASS", out.trim());
  } catch (err) {
    record("Validator security + chalk WAV synthesis", "FAIL", String(err.stderr || err.message).trim().slice(0, 140));
  }
}

function checkDryRun() {
  const pipeline = path.join(DEVLOERMATH_ROOT, "scripts", "pipeline.mjs");
  try {
    execFileSync(process.execPath, [pipeline, "--dry-run", "--fallback", "--lang", "bilingual"], {
      stdio: "pipe",
    });
    const metaPath = path.join(DEVLOERMATH_ROOT, "output", "latest_metadata.json");
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    const tagLen = (meta.tags || []).join(",").length;
    record(
      "Pipeline dry-run (bilingual preset)",
      meta.title && tagLen <= 460 ? "PASS" : "FAIL",
      `preset=${meta.metadataPreset}, titleLen=${meta.title.length}, tagsChars=${tagLen}`
    );
  } catch (err) {
    record("Pipeline dry-run", "FAIL", String(err.stderr || err.message).trim().slice(0, 140));
  }
}

function main() {
  console.log("🔍 Devloer Math (@DevloerMath) — Stage 3 Preflight Check\n");
  checkEnvIsolation();
  checkTools();
  checkSyntax();
  checkValidatorAndChalkSfx();
  checkDryRun();

  const passed = results.filter((r) => r.status === "PASS").length;
  const warned = results.filter((r) => r.status === "WARN").length;
  const failed = results.filter((r) => r.status === "FAIL").length;
  console.log(`\nSummary: ${passed} passed, ${warned} warnings, ${failed} failed.`);
  if (hasFailure) process.exit(1);
}

main();
