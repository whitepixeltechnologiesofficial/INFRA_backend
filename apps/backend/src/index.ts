import "dotenv/config";
import { createApp } from "./app.js";
import { assertDbTransport } from "./db/index.js";
import { startScheduler } from "./services/scheduler.js";

const PORT = process.env.PORT ?? 4000;

const { httpServer, io } = createApp();
// "off" only for tests that look at rows the cleanup would remove.
const stopJobs = process.env.BACKGROUND_JOBS === "off" ? () => undefined : startScheduler();
httpServer.listen(PORT, () => {
  console.log(`@wpt/backend listening on :${PORT}`);
});

assertDbTransport().catch((err) => {
  console.error(`[db] transport check failed: ${(err as Error).message}`);
  process.exit(1);
});

// Deploys: stop taking connections, let running requests finish, then leave.
let closing = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    if (closing) return;
    closing = true;
    stopJobs();
    void io.close();
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}
