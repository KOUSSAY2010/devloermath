/**
 * Minimal zero-dependency Telegram Bot API client using Node native fetch.
 */
export function createTelegramClient(botToken, fetchImpl = globalThis.fetch) {
  if (!botToken) {
    throw new Error("DEVLOERMATH_BOT_TOKEN is required to initialize Telegram client.");
  }

  const baseUrl = `https://api.telegram.org/bot${botToken}`;

  async function callApi(method, payload = {}) {
    const res = await fetchImpl(`${baseUrl}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      const desc = data?.description || `HTTP ${res.status}`;
      throw new Error(`Telegram API ${method} failed: ${desc}`);
    }
    return data.result;
  }

  return {
    callApi,
    getMe() {
      return callApi("getMe");
    },
    getUpdates({ offset, timeout = 25, allowedUpdates = ["message", "edited_message", "callback_query"] } = {}) {
      return callApi("getUpdates", {
        offset,
        timeout,
        allowed_updates: allowedUpdates,
      });
    },
    sendMessage(chatId, text, extra = {}) {
      return callApi("sendMessage", {
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
        ...extra,
      });
    },
    answerCallbackQuery(callbackQueryId, text, showAlert = false) {
      return callApi("answerCallbackQuery", {
        callback_query_id: callbackQueryId,
        text,
        show_alert: showAlert,
      });
    },
    setWebhook(url, secretToken) {
      return callApi("setWebhook", {
        url,
        secret_token: secretToken,
        allowed_updates: ["message", "edited_message", "callback_query"],
      });
    },
  };
}
