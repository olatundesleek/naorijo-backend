import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import { emailQueue, smsIncomingQueue, smsOutgoingQueue, smsDeliveryQueue } from '../../lib/queues.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePlatformAccess, requirePlatformRole } from '../../middleware/platformAccess.js';

const serverAdapter = new ExpressAdapter();
serverAdapter.setBasePath('/api/v1/platform-admin/queues');

createBullBoard({
  queues: [
    new BullMQAdapter(emailQueue),
    new BullMQAdapter(smsIncomingQueue),
    new BullMQAdapter(smsOutgoingQueue),
    new BullMQAdapter(smsDeliveryQueue)
  ],
  serverAdapter
});

export const bullBoardPath = '/api/v1/platform-admin/queues';
export const bullBoardMiddleware = [
  authenticate,
  requirePlatformAccess('audit:read'),
  requirePlatformRole('PLATFORM_ADMIN', 'SUPER_ADMIN'),
  serverAdapter.getRouter()
];
