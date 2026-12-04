import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { env } from '../config/env.js';

export const EMAIL_QUEUE = 'email';
export const SMS_INCOMING_QUEUE = 'sms-incoming';
export const SMS_OUTGOING_QUEUE = 'sms-outgoing';
export const SMS_DELIVERY_QUEUE = 'sms-delivery';

const connection = new IORedis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
  enableReadyCheck: false
});

export const emailQueue = new Queue(EMAIL_QUEUE, { connection });
export const smsIncomingQueue = new Queue(SMS_INCOMING_QUEUE, { connection });
export const smsOutgoingQueue = new Queue(SMS_OUTGOING_QUEUE, { connection });
export const smsDeliveryQueue = new Queue(SMS_DELIVERY_QUEUE, { connection });
