import { Worker } from 'bullmq';
import IORedis from 'ioredis';
import { env } from '../../config/env.js';
import { connectRedis, redis } from '../../lib/redis.js';
import { prisma } from '../../lib/prisma.js';
import { processIncomingSmsWithText, processOutgoingSms } from './service.js';
import { SMS_INCOMING_QUEUE, SMS_OUTGOING_QUEUE, SMS_DELIVERY_QUEUE } from './queues.js';

await connectRedis();
await prisma.$connect();

const connection = new IORedis(env.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: false });

const incomingWorker = new Worker(SMS_INCOMING_QUEUE, async (job) => {
  if (job.name !== 'process-incoming') return;
  await processIncomingSmsWithText(job.data.incomingId, job.data.messageText);
}, { connection, concurrency: 5, lockDuration: 30000 });

const outgoingWorker = new Worker(SMS_OUTGOING_QUEUE, async (job) => {
  if (job.name !== 'submit-outgoing') return;
  await processOutgoingSms(job.data.outgoingId);
}, { connection, concurrency: 3, lockDuration: 60000 });

const deliveryWorker = new Worker(SMS_DELIVERY_QUEUE, async (job) => {
  if (job.name !== 'process-delivery') return;
  const outgoing = await prisma.smsOutgoingMessage.findUnique({ where: { id: job.data.outgoingId } });
  if (!outgoing) return;
}, { connection, concurrency: 3, lockDuration: 30000 });

for (const worker of [incomingWorker, outgoingWorker, deliveryWorker]) {
  worker.on('failed', (job, error) => {
    console.error('SMS worker job failed', { queue: worker.name, jobId: job?.id, error: error.message });
  });
  worker.on('error', (error) => console.error('SMS worker error', error.message));
}

async function shutdown() {
  await Promise.allSettled([incomingWorker.close(), outgoingWorker.close(), deliveryWorker.close()]);
  await Promise.allSettled([prisma.$disconnect(), redis.quit(), connection.quit()]);
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
console.log('SMS BullMQ workers started');
