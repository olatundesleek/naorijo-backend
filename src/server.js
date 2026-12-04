import { app } from './app.js';
import { env } from './config/env.js';
import { prisma } from './lib/prisma.js';
import { connectRedis, redis } from './lib/redis.js';
import { expirePrintExportPayloads } from './jobs/expirePrintExports.js';
import { expireSubscriptions } from './jobs/expireSubscriptions.js';
import { retryPendingUserSessionRevocations } from './jobs/retryUserSessionRevocations.js';
import { Worker as ThreadWorker } from 'node:worker_threads';

await connectRedis();
await prisma.$connect();
await Promise.all([expirePrintExportPayloads(), expireSubscriptions()]);
await retryPendingUserSessionRevocations().catch((error) => {
  console.error('Initial user session revocation retry failed:', error.message);
});
let backgroundWorker;
let shuttingDown = false;

function startBackgroundWorker() {
  backgroundWorker = new ThreadWorker(new URL('./jobs/backgroundWorker.js', import.meta.url));
  backgroundWorker.on('error', (error) => {
    console.error('Background worker thread error:', error.message);
  });
  backgroundWorker.on('exit', (code) => {
    if (shuttingDown) return;
    console.error(`Background worker thread exited with code ${code}; restarting in 5 seconds`);
    setTimeout(startBackgroundWorker, 5000).unref();
  });
  console.log('Background worker thread starting');
}

startBackgroundWorker();
const server = app.listen(env.PORT, () => {
  console.log(`Product verification API listening on port ${env.PORT}`);
});
const exportCleanupInterval = setInterval(() => {
  Promise.all([expirePrintExportPayloads(), expireSubscriptions()]).catch((error) => {
    console.error('Scheduled expiry cleanup failed:', error.message);
  });
}, 60 * 60 * 1000);
exportCleanupInterval.unref();
const sessionRevocationInterval = setInterval(() => {
  retryPendingUserSessionRevocations().catch((error) => {
    console.error('Scheduled user session revocation retry failed:', error.message);
  });
}, 10 * 1000);
sessionRevocationInterval.unref();

async function shutdown() {
  shuttingDown = true;
  clearInterval(exportCleanupInterval);
  clearInterval(sessionRevocationInterval);
  void backgroundWorker.terminate();
  server.close(async () => {
    await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
