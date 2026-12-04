import { Worker } from 'bullmq';
import IORedis from 'ioredis';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { deliverEmail } from '../lib/emailDelivery.js';
import {
  EMAIL_QUEUE,
  SMS_INCOMING_QUEUE,
  SMS_OUTGOING_QUEUE,
  SMS_DELIVERY_QUEUE
} from '../lib/queues.js';
import { processIncomingSmsWithText, processOutgoingSms } from '../modules/sms/service.js';

await prisma.$connect();

const connection = new IORedis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
  enableReadyCheck: false
});

const workers = [
  new Worker(EMAIL_QUEUE, async (job) => {
    if (job.name !== 'send-email') return;
    await deliverEmail(job.data);
  }, { connection, concurrency: 5, lockDuration: 60000 }),

  new Worker(SMS_INCOMING_QUEUE, async (job) => {
    if (job.name !== 'process-incoming') return;
    await processIncomingSmsWithText(job.data.incomingId, job.data.messageText);
  }, { connection, concurrency: 5, lockDuration: 30000 }),

  new Worker(SMS_OUTGOING_QUEUE, async (job) => {
    if (job.name !== 'submit-outgoing') return;
    await processOutgoingSms(job.data.outgoingId);
  }, { connection, concurrency: 3, lockDuration: 60000 }),

  new Worker(SMS_DELIVERY_QUEUE, async (job) => {
    if (job.name !== 'process-delivery') return;
  }, { connection, concurrency: 3, lockDuration: 30000 })
];

for (const worker of workers) {
  worker.on('failed', (job, error) => {
    console.error('Background worker job failed', {
      queue: worker.name,
      jobId: job?.id,
      attemptsMade: job?.attemptsMade,
      error: error?.message
    });
  });
  worker.on('error', (error) => {
    console.error('Background worker error:', error.message);
  });
}

async function shutdown() {
  await Promise.allSettled(workers.map((worker) => worker.close()));
  await Promise.allSettled([prisma.$disconnect(), connection.quit()]);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
console.log('Background worker thread started');
