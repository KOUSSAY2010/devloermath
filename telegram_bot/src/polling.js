import { loadConfig } from "./config.js";
import { createTelegramClient } from "./telegram.js";
import { handleUpdate } from "./handlers.js";

const startedAt = Date.now();
const config = loadConfig();

if (!config.botToken) {
  console.error(
    "❌ Missing DEVLOERMATH_BOT_TOKEN. Copy .env.example to .env and set your @devloermathbot token."
  );
  process.exit(1);
}

const telegram = createTelegramClient(config.botToken);

async function run() {
  const me = await telegram.getMe();
  console.log(
    `✅ ${config.botDisplayName} online as @${me.username} (polling mode) | ADMIN_ID locked to ${config.adminId}`
  );

  let offset = undefined;
  let running = true;

  const stop = () => {
    running = false;
    console.log("\n🛑 Stopping polling loop...");
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  while (running) {
    try {
      const updates = await telegram.getUpdates({ offset, timeout: 25 });
      for (const update of updates) {
        offset = update.update_id + 1;
        await handleUpdate(update, {
          config,
          telegram,
          mode: "polling",
          startedAt,
        });
      }
    } catch (err) {
      console.error("⚠️ Polling error:", err.message);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

run().catch((err) => {
  console.error("❌ Fatal polling error:", err.message);
  process.exit(1);
});
