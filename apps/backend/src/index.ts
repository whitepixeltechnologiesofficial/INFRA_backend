import "dotenv/config";
import { createApp } from "./app.js";
<<<<<<< HEAD
import { startPrekeyMaintenanceScheduler } from "./jobs/scheduler.js";
=======
import { assertDbTransport } from "./db/index.js";
>>>>>>> ecafbf7a2704a35352c0fa87a1cfd698291f94fb

const PORT = process.env.PORT ?? 4000;

const { httpServer } = createApp();
httpServer.listen(PORT, () => {
  console.log(`@wpt/backend listening on :${PORT}`);
});

<<<<<<< HEAD
// ENC-4.1 — expire/refill hygiene for the prekey population. Disabled with
// PREKEY_MAINTENANCE_INTERVAL_MS=0 (deployments that use an external cron).
const stopPrekeyMaintenance = startPrekeyMaintenanceScheduler();

function shutdown(signal: string): void {
  stopPrekeyMaintenance();
  httpServer.close(() => {
    console.log(`@wpt/backend stopped (${signal})`);
    process.exit(0);
  });
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
=======
assertDbTransport().catch((err) => {
  console.error(`[db] transport check failed: ${(err as Error).message}`);
  process.exit(1);
});
>>>>>>> ecafbf7a2704a35352c0fa87a1cfd698291f94fb
