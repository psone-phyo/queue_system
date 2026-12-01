import http from "http";
import app from "./app";
import { env } from "./config/env";
import { logger } from "./config/logger";
import { connectDB } from "./config/db";
import { initSocket } from "./config/socket";
import { sweepNoShows } from "./services/queue.service";

const SWEEP_INTERVAL_MS = 15_000;
const server = http.createServer(app);
initSocket(server);

async function start() {
  await connectDB();
  server.listen(env.PORT, () => {
    logger.info(`Server running on http://localhost:${env.PORT}`);
  });
  // Auto-miss no-shows. Runs right away (recovers from downtime) and then on an interval.
  // Reads also trigger a sweep, so a stalled timer can't leave stale "serving" tickets.
  const sweep = () => sweepNoShows().catch((err) => logger.error(err, "No-show sweep failed"));
  void sweep();
  setInterval(sweep, SWEEP_INTERVAL_MS);
}

start().catch((err) => {
  logger.error(err, "Failed to start server");
  process.exit(1);
});
