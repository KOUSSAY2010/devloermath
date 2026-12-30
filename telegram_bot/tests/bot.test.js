import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig, DEFAULT_ADMIN_ID } from "../src/config.js";
import { isAuthorizedAdmin, verifyWebhookSecret } from "../src/auth.js";
import { handleUpdate } from "../src/handlers.js";
import { createWebhookHandler } from "../api/webhook.js";
import { createHealthHandler } from "../api/health.js";
import { dispatchWorkflow } from "../src/github.js";

function createMockTelegram() {
  const sent = [];
  const answered = [];
  return {
    sent,
    answered,
    async sendMessage(chatId, text, extra) {
      sent.push({ chatId, text, extra });
      return { ok: true };
    },
    async answerCallbackQuery(callbackQueryId, text, showAlert) {
      answered.push({ callbackQueryId, text, showAlert });
      return { ok: true };
    },
  };
}

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    end(payload) {
      this.body = payload ? JSON.parse(payload) : null;
    },
  };
}

test("config defaults strictly to admin 6382268791 and ignores non-prefixed env vars", () => {
  const cfg = loadConfig({
    TELEGRAM_BOT_TOKEN: "other-channel-token",
    ADMIN_ID: "999999999",
    GITHUB_TOKEN: "other-gh-token",
  });
  assert.equal(cfg.adminId, "6382268791");
  assert.equal(cfg.adminId, DEFAULT_ADMIN_ID);
  assert.equal(cfg.botToken, "");
  assert.equal(cfg.githubToken, "");
});

test("isAuthorizedAdmin enforces strict exact ID match", () => {
  assert.equal(isAuthorizedAdmin("6382268791", "6382268791"), true);
  assert.equal(isAuthorizedAdmin(6382268791, "6382268791"), true);
  assert.equal(isAuthorizedAdmin("1234567890", "6382268791"), false);
  assert.equal(isAuthorizedAdmin("63822687910", "6382268791"), false);
  assert.equal(isAuthorizedAdmin(null, "6382268791"), false);
  assert.equal(isAuthorizedAdmin("6382268791", ""), false);
});

test("authorized admin can run /start, /status, /render, /alerts, /help", async () => {
  const config = loadConfig({ DEVLOERMATH_BOT_TOKEN: "fake-token" });
  const telegram = createMockTelegram();

  for (const cmd of ["/start", "/status", "/render", "/alerts", "/help"]) {
    const res = await handleUpdate(
      {
        update_id: 1,
        message: {
          chat: { id: 6382268791 },
          from: { id: 6382268791, username: "admin" },
          text: cmd,
        },
      },
      { config, telegram, mode: "polling", startedAt: Date.now() - 5000 }
    );
    assert.equal(res.authorized, true);
    assert.equal(res.handled, true);
  }

  assert.equal(telegram.sent.length, 5);
  assert.match(telegram.sent[0].text, /Devloer Math/);
  assert.match(telegram.sent[0].text, /6382268791/);
  assert.match(telegram.sent[1].text, /DEVLOERMATH_BOT_TOKEN/);
  assert.ok(!telegram.sent[1].text.includes("fake-token"), "must never leak token value");
  assert.match(telegram.sent[2].text, /ربط GitHub غير مضبوط بعد/);
  assert.match(telegram.sent[3].text, /غير مضبوط بعد/);
});

test("authorized admin /render shows topic preview & privacy buttons, then dispatches on selection", async () => {
  const requests = [];
  const mockFetch = async (url, opts) => {
    requests.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : null });
    if (opts.method === "POST") {
      return { ok: true, status: 204, text: async () => "" };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        workflow_runs: [
          {
            id: 777,
            status: "completed",
            conclusion: "success",
            event: "workflow_dispatch",
            head_branch: "main",
            created_at: "2026-12-29T12:00:00Z",
            html_url: "https://github.com/KOUSSAY2010/devloermath/actions/runs/777",
          },
        ],
      }),
    };
  };

  const config = loadConfig({
    DEVLOERMATH_BOT_TOKEN: "fake-token",
    DEVLOERMATH_GITHUB_TOKEN: "ghp-fake",
    DEVLOERMATH_GITHUB_REPO: "KOUSSAY2010/devloermath",
  });
  const telegram = createMockTelegram();

  // /render prompts with topic preview and privacy buttons without dispatching yet
  await handleUpdate(
    {
      update_id: 10,
      message: {
        chat: { id: 6382268791 },
        from: { id: 6382268791 },
        text: "/render fourier series epicycles",
      },
    },
    { config, telegram, mode: "polling", fetchImpl: mockFetch }
  );
  assert.equal(requests.length, 0);
  assert.match(telegram.sent[0].text, /الموضوع المقترح: fourier series epicycles/);
  assert.match(telegram.sent[0].text, /المدة المتوقعة/);

  // Clicking scheduled dispatches with privacy=scheduled
  await handleUpdate(
    {
      update_id: 101,
      callback_query: {
        id: "cq-sch",
        from: { id: 6382268791 },
        message: { chat: { id: 6382268791 } },
        data: "go:s:sch:40:fourier series epicycles",
      },
    },
    { config, telegram, mode: "polling", fetchImpl: mockFetch }
  );

  await handleUpdate(
    {
      update_id: 11,
      message: {
        chat: { id: 6382268791 },
        from: { id: 6382268791 },
        text: "/alerts",
      },
    },
    { config, telegram, mode: "polling", fetchImpl: mockFetch }
  );

  assert.equal(requests.length, 2);
  assert.match(requests[0].url, /actions\/workflows\/devloermath-video\.yml\/dispatches$/);
  assert.equal(requests[0].body.inputs.topic, "fourier series epicycles");
  assert.equal(requests[0].body.inputs.privacy, "scheduled");
  assert.match(telegram.sent[1].text, /مجدول/);
  assert.match(telegram.sent[2].text, /Run ID: 777/);
  assert.ok(!telegram.sent[1].text.includes("ghp-fake"), "must never leak GitHub token");
});

test("unauthorized users are strictly blocked on commands and callbacks", async () => {
  const config = loadConfig({ DEVLOERMATH_BOT_TOKEN: "fake-token" });
  const telegram = createMockTelegram();

  for (const cmd of ["/start", "/status", "/render", "/alerts", "/help"]) {
    const res = await handleUpdate(
      {
        update_id: 2,
        message: {
          chat: { id: 111222333 },
          from: { id: 111222333, username: "intruder" },
          text: cmd,
        },
      },
      { config, telegram, mode: "webhook" }
    );
    assert.equal(res.authorized, false);
    assert.equal(res.handled, false);
  }

  for (const action of ["status", "render", "alerts", "help"]) {
    const res = await handleUpdate(
      {
        update_id: 3,
        callback_query: {
          id: `cq-${action}`,
          from: { id: 111222333, username: "intruder" },
          message: { chat: { id: 111222333 } },
          data: action,
        },
      },
      { config, telegram, mode: "webhook" }
    );
    assert.equal(res.authorized, false);
    assert.equal(res.handled, false);
  }

  assert.equal(telegram.sent.length, 5);
  assert.ok(telegram.sent.every((m) => m.text.includes("غير مصرح")));
  assert.equal(telegram.answered.length, 4);
  assert.ok(telegram.answered.every((a) => a.showAlert === true && a.text.includes("غير مصرح")));
});

test("authorized admin can trigger inline callbacks", async () => {
  const config = loadConfig({ DEVLOERMATH_BOT_TOKEN: "fake-token" });
  const telegram = createMockTelegram();

  const res = await handleUpdate(
    {
      update_id: 4,
      callback_query: {
        id: "cq-ok",
        from: { id: 6382268791 },
        message: { chat: { id: 6382268791 } },
        data: "render",
      },
    },
    { config, telegram, mode: "webhook" }
  );

  assert.equal(res.authorized, true);
  assert.equal(res.action, "render");
  assert.equal(telegram.answered.length, 1);
  assert.equal(telegram.sent.length, 1);
  assert.match(telegram.sent[0].text, /غير مضبوط بعد/);
});

test("verifyWebhookSecret fails closed when missing or mismatched", () => {
  assert.equal(verifyWebhookSecret({}, "").ok, false);
  assert.equal(verifyWebhookSecret({}, "").status, 503);
  assert.equal(verifyWebhookSecret({}, "secret123").ok, false);
  assert.equal(verifyWebhookSecret({}, "secret123").status, 401);
  assert.equal(
    verifyWebhookSecret({ "x-telegram-bot-api-secret-token": "wrong" }, "secret123").status,
    403
  );
  assert.equal(
    verifyWebhookSecret({ "x-telegram-bot-api-secret-token": "secret123" }, "secret123").ok,
    true
  );
});

test("webhook handler rejects invalid method and secret, accepts valid admin update", async () => {
  const calls = [];
  const mockFetch = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body) });
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, result: {} }),
    };
  };

  const handler = createWebhookHandler({
    env: {
      DEVLOERMATH_BOT_TOKEN: "test-token",
      DEVLOERMATH_ADMIN_ID: "6382268791",
      DEVLOERMATH_WEBHOOK_SECRET: "top-secret-value",
    },
    fetchImpl: mockFetch,
  });

  // GET rejected
  const resGet = createMockRes();
  await handler({ method: "GET", headers: {} }, resGet);
  assert.equal(resGet.statusCode, 405);

  // Wrong secret rejected
  const resBadSecret = createMockRes();
  await handler(
    {
      method: "POST",
      headers: { "x-telegram-bot-api-secret-token": "nope" },
      body: {},
    },
    resBadSecret
  );
  assert.equal(resBadSecret.statusCode, 403);
  assert.equal(calls.length, 0);

  // Valid secret + admin /start succeeds
  const resOk = createMockRes();
  await handler(
    {
      method: "POST",
      headers: { "x-telegram-bot-api-secret-token": "top-secret-value" },
      body: {
        update_id: 99,
        message: {
          chat: { id: 6382268791 },
          from: { id: 6382268791 },
          text: "/start",
        },
      },
    },
    resOk
  );
  assert.equal(resOk.statusCode, 200);
  assert.equal(resOk.body.authorized, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].body.text, /Devloer Math/);
});

test("github dispatchWorkflow retries transient 503 and redacts token in errors", async () => {
  let attempts = 0;
  const retryFetch = async () => {
    attempts++;
    if (attempts === 1) return { ok: false, status: 503, text: async () => "temporary" };
    return { ok: true, status: 204, text: async () => "" };
  };

  const okRes = await dispatchWorkflow(
    {
      githubToken: "ghp-super-secret",
      githubRepo: "KOUSSAY2010/devloermath",
      githubWorkflow: "devloermath-video.yml",
      githubRef: "main",
    },
    { fetchImpl: retryFetch, retries: 2, baseDelayMs: 5 }
  );
  assert.equal(okRes.ok, true);
  assert.equal(attempts, 2);

  const leakFetch = async () => ({
    ok: false,
    status: 401,
    text: async () => "Bad credentials ghp-super-secret",
  });
  const errRes = await dispatchWorkflow(
    {
      githubToken: "ghp-super-secret",
      githubRepo: "KOUSSAY2010/devloermath",
      githubWorkflow: "devloermath-video.yml",
      githubRef: "main",
    },
    { fetchImpl: leakFetch, retries: 0 }
  );
  assert.equal(errRes.ok, false);
  assert.ok(!errRes.message.includes("ghp-super-secret"), "token must be redacted");
  assert.match(errRes.message, /\[REDACTED\]/);
});

test("manual /long requires explicit admin confirmation before dispatching devloermath-long.yml", async () => {
  const requests = [];
  const mockFetch = async (url, opts) => {
    requests.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : null });
    return { ok: true, status: 204, text: async () => "" };
  };

  const config = loadConfig({
    DEVLOERMATH_BOT_TOKEN: "fake-token",
    DEVLOERMATH_GITHUB_TOKEN: "ghp-fake",
    DEVLOERMATH_GITHUB_REPO: "KOUSSAY2010/devloermath",
  });
  const telegram = createMockTelegram();

  // Unauthorized user blocked from /long and long_confirm
  await handleUpdate(
    {
      update_id: 20,
      message: { chat: { id: 999999 }, from: { id: 999999 }, text: "/long 6 fourier" },
    },
    { config, telegram, mode: "polling", fetchImpl: mockFetch }
  );
  await handleUpdate(
    {
      update_id: 21,
      callback_query: {
        id: "cq-unauth-long",
        from: { id: 999999 },
        message: { chat: { id: 999999 } },
        data: "long_confirm",
      },
    },
    { config, telegram, mode: "polling", fetchImpl: mockFetch }
  );
  assert.equal(requests.length, 0);

  // Admin /long prompts topic preview & privacy buttons without dispatching yet
  await handleUpdate(
    {
      update_id: 22,
      message: { chat: { id: 6382268791 }, from: { id: 6382268791 }, text: "/long fourier epicycles" },
    },
    { config, telegram, mode: "polling", fetchImpl: mockFetch }
  );
  assert.equal(requests.length, 0, "/long must not dispatch before privacy choice");
  assert.match(telegram.sent.at(-1).text, /إعداد فيديو طويل/);
  assert.match(telegram.sent.at(-1).text, /الموضوع المقترح: fourier epicycles/);

  // Cancel clears pending request without dispatching
  await handleUpdate(
    {
      update_id: 23,
      callback_query: {
        id: "cq-cancel",
        from: { id: 6382268791 },
        message: { chat: { id: 6382268791 } },
        data: "long_cancel",
      },
    },
    { config, telegram, mode: "polling", fetchImpl: mockFetch }
  );
  assert.equal(requests.length, 0);
  assert.match(telegram.sent.at(-1).text, /تم إلغاء/);

  // Re-prompt via /render_long with explicit duration and choose private
  await handleUpdate(
    {
      update_id: 24,
      message: { chat: { id: 6382268791 }, from: { id: 6382268791 }, text: "/render_long 4 laplace transform" },
    },
    { config, telegram, mode: "polling", fetchImpl: mockFetch }
  );
  await handleUpdate(
    {
      update_id: 25,
      callback_query: {
        id: "cq-confirm",
        from: { id: 6382268791 },
        message: { chat: { id: 6382268791 } },
        data: "go:l:prv:4:laplace transform",
      },
    },
    { config, telegram, mode: "polling", fetchImpl: mockFetch }
  );

  assert.equal(requests.length, 1);
  assert.match(requests[0].url, /actions\/workflows\/devloermath-long\.yml\/dispatches$/);
  assert.equal(requests[0].body.inputs.duration_min, "4");
  assert.equal(requests[0].body.inputs.privacy, "private");
  assert.equal(requests[0].body.inputs.topic, "laplace transform");
  assert.match(telegram.sent.at(-1).text, /تم بدء رندر الفيديو الطويل/);
});

test("stateless go: callback works across Vercel cold-starts and /api/health leaks no secrets", async () => {
  const requests = [];
  const mockFetch = async (url, opts) => {
    requests.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : null });
    return { ok: true, status: 204, text: async () => "" };
  };

  const config = loadConfig({
    DEVLOERMATH_BOT_TOKEN: "secret-bot-token",
    DEVLOERMATH_WEBHOOK_SECRET: "secret-wh-token",
    DEVLOERMATH_GITHUB_TOKEN: "secret-gh-token",
    DEVLOERMATH_GITHUB_REPO: "KOUSSAY2010/devloermath",
  });
  const telegram = createMockTelegram();

  // Simulate cold-start: no prior /long in memory, direct go:l:pub:auto:eigenvalues callback from admin
  await handleUpdate(
    {
      update_id: 30,
      callback_query: {
        id: "cq-cold",
        from: { id: 6382268791 },
        message: { chat: { id: 6382268791 } },
        data: "go:l:pub:auto:eigenvalues",
      },
    },
    { config, telegram, mode: "webhook", fetchImpl: mockFetch }
  );

  assert.equal(requests.length, 1);
  assert.equal(requests[0].body.inputs.duration_min, "auto");
  assert.equal(requests[0].body.inputs.privacy, "public");
  assert.equal(requests[0].body.inputs.topic, "eigenvalues");

  // Health route check
  const healthHandler = createHealthHandler({
    env: {
      DEVLOERMATH_BOT_TOKEN: "secret-bot-token",
      DEVLOERMATH_WEBHOOK_SECRET: "secret-wh-token",
      DEVLOERMATH_GITHUB_TOKEN: "secret-gh-token",
      DEVLOERMATH_GITHUB_REPO: "KOUSSAY2010/devloermath",
    },
  });
  const resHealth = createMockRes();
  healthHandler({ method: "GET" }, resHealth);
  assert.equal(resHealth.statusCode, 200);
  assert.equal(resHealth.body.ok, true);
  assert.equal(resHealth.body.mode, "vercel-webhook");
  assert.equal(resHealth.body.adminLocked, true);
  const rawJson = JSON.stringify(resHealth.body);
  assert.ok(!rawJson.includes("secret-bot-token"));
  assert.ok(!rawJson.includes("secret-wh-token"));
  assert.ok(!rawJson.includes("secret-gh-token"));
});
