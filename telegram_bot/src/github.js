/**
 * Minimal zero-dependency GitHub Actions API helper for Devloer Math (@devloermathbot).
 * Uses isolated DEVLOERMATH_GITHUB_TOKEN / DEVLOERMATH_GITHUB_REPO credentials.
 * Includes timeout, retry with exponential backoff on transient 429/5xx/network errors,
 * and safe error reporting that never leaks tokens.
 */

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

function getHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json",
    "User-Agent": "devloermath-telegram-bot",
  };
}

function sanitizeErrorText(text, token) {
  let clean = String(text || "").trim().slice(0, 220);
  if (token) {
    clean = clean.split(token).join("[REDACTED]");
  }
  return clean;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(
  url,
  options,
  { fetchImpl = globalThis.fetch, retries = 2, baseDelayMs = 400, timeoutMs = 15000 } = {}
) {
  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { ...options, signal: controller.signal });
      clearTimeout(timer);

      if (RETRYABLE_STATUSES.has(res.status) && attempt < retries) {
        const delay = baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 120);
        await sleep(delay);
        continue;
      }
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      if (attempt < retries) {
        const delay = baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 120);
        await sleep(delay);
        continue;
      }
    }
  }
  throw lastError || new Error("GitHub API request failed after retries.");
}

export async function dispatchWorkflow(
  config,
  { topic = "", privacy = "public", useFallback = false, fetchImpl = globalThis.fetch, retries = 2, baseDelayMs = 400 } = {}
) {
  return _dispatchTargetWorkflow(config, {
    workflowName: config.githubWorkflow || "devloermath-video.yml",
    inputs: {
      privacy: ["public", "scheduled", "private"].includes(privacy) ? privacy : "public",
      ...(topic ? { topic: String(topic).trim().slice(0, 140) } : {}),
      ...(useFallback ? { use_fallback: true } : {}),
    },
    fetchImpl,
    retries,
    baseDelayMs,
  });
}

export async function dispatchLongWorkflow(
  config,
  { topic = "", durationMin = "auto", privacy = "public", useFallback = false, fetchImpl = globalThis.fetch, retries = 2, baseDelayMs = 400 } = {}
) {
  const isAuto = String(durationMin ?? "auto").trim().toLowerCase() === "auto" || !durationMin;
  const safeDuration = isAuto
    ? "auto"
    : String(Math.max(2, Math.min(10, Math.round(Number(durationMin) || 4))));
  return _dispatchTargetWorkflow(config, {
    workflowName: config.githubLongWorkflow || "devloermath-long.yml",
    inputs: {
      duration_min: safeDuration,
      privacy: ["public", "scheduled", "private"].includes(privacy) ? privacy : "public",
      ...(topic ? { topic: String(topic).trim().slice(0, 140) } : {}),
      ...(useFallback ? { use_fallback: true } : {}),
    },
    fetchImpl,
    retries,
    baseDelayMs,
  });
}

async function _dispatchTargetWorkflow(
  config,
  { workflowName, inputs = {}, fetchImpl = globalThis.fetch, retries = 2, baseDelayMs = 400 } = {}
) {
  if (!config.githubToken || !config.githubRepo) {
    return {
      ok: false,
      reason: "not_configured",
      message: "Set DEVLOERMATH_GITHUB_TOKEN and DEVLOERMATH_GITHUB_REPO to enable remote dispatch.",
    };
  }

  const workflow = encodeURIComponent(workflowName);
  const url = `https://api.github.com/repos/${config.githubRepo}/actions/workflows/${workflow}/dispatches`;

  let res;
  try {
    res = await fetchWithRetry(
      url,
      {
        method: "POST",
        headers: getHeaders(config.githubToken),
        body: JSON.stringify({
          ref: config.githubRef || "main",
          inputs,
        }),
      },
      { fetchImpl, retries, baseDelayMs }
    );
  } catch (err) {
    return {
      ok: false,
      reason: "network_error",
      message: `GitHub API unreachable: ${sanitizeErrorText(err?.message, config.githubToken)}`,
    };
  }

  if (res.status === 204 || res.ok) {
    return {
      ok: true,
      repo: config.githubRepo,
      workflow: workflowName,
      ref: config.githubRef || "main",
      topic: inputs.topic || "",
      privacy: inputs.privacy || "public",
      durationMin: inputs.duration_min || null,
      actionsUrl: `https://github.com/${config.githubRepo}/actions/workflows/${workflowName}`,
    };
  }

  const body = sanitizeErrorText(await res.text().catch(() => ""), config.githubToken);
  return {
    ok: false,
    reason: "github_error",
    status: res.status,
    message: `GitHub API returned HTTP ${res.status}${body ? `: ${body}` : ""}`,
  };
}

export async function getLatestWorkflowRun(
  config,
  { fetchImpl = globalThis.fetch, retries = 2, baseDelayMs = 400 } = {}
) {
  if (!config.githubToken || !config.githubRepo) {
    return {
      ok: false,
      reason: "not_configured",
      message: "Set DEVLOERMATH_GITHUB_TOKEN and DEVLOERMATH_GITHUB_REPO to query run status.",
    };
  }

  const workflow = encodeURIComponent(config.githubWorkflow || "devloermath-video.yml");
  const url = `https://api.github.com/repos/${config.githubRepo}/actions/workflows/${workflow}/runs?per_page=1`;

  let res;
  try {
    res = await fetchWithRetry(
      url,
      {
        method: "GET",
        headers: getHeaders(config.githubToken),
      },
      { fetchImpl, retries, baseDelayMs }
    );
  } catch (err) {
    return {
      ok: false,
      reason: "network_error",
      message: `GitHub API unreachable: ${sanitizeErrorText(err?.message, config.githubToken)}`,
    };
  }

  if (!res.ok) {
    const body = sanitizeErrorText(await res.text().catch(() => ""), config.githubToken);
    return {
      ok: false,
      reason: "github_error",
      status: res.status,
      message: `GitHub API returned HTTP ${res.status}${body ? `: ${body}` : ""}`,
    };
  }

  const data = await res.json();
  const run = Array.isArray(data?.workflow_runs) ? data.workflow_runs[0] : null;
  if (!run) {
    return {
      ok: true,
      empty: true,
      actionsUrl: `https://github.com/${config.githubRepo}/actions/workflows/${config.githubWorkflow}`,
    };
  }

  return {
    ok: true,
    empty: false,
    id: run.id,
    status: run.status,
    conclusion: run.conclusion || "pending",
    event: run.event,
    branch: run.head_branch,
    createdAt: run.created_at,
    htmlUrl: run.html_url,
  };
}
