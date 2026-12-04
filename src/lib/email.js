import { createHash } from 'node:crypto';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import { emailQueue } from './queues.js';

export async function sendEmail({ to, subject, text }) {
  const payloadHash = createHash('sha256')
    .update(JSON.stringify({ from: env.EMAIL_FROM, to, subject, text }))
    .digest('hex');
  try {
    await emailQueue.add('send-email', { to, subject, text }, {
      jobId: `email:${payloadHash}`,
      attempts: 5,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: 1000,
      removeOnFail: 5000
    });
  } catch (error) {
    console.error('Email queue enqueue failed:', error?.code ?? 'REDIS_ERROR');
    throw new AppError(503, 'EMAIL_DELIVERY_FAILED', 'Email delivery could not be queued');
  }
}

